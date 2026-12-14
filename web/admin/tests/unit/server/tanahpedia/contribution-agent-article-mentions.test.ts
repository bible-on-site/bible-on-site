import { createHash } from "node:crypto";
import type { PoolConnection } from "mysql2/promise";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { validateContributionAgentToolArguments } from "~/lib/tanahpedia/contribution-agent-tool-arguments";
import type { ArticleMentionChangeInput } from "~/lib/tanahpedia/contribution-article-mentions";
import type { Contribution } from "~/lib/tanahpedia/contributions";
import { validateEvidence } from "~/lib/tanahpedia/contributions";
import {
	agentArticleMentionVariants,
	appendAgentArticleMentionEvidence,
	assertAgentArticleMentionReferences,
	materializeAgentArticleMentionChanges,
	readAgentArticleMentionCandidates,
} from "~/server/tanahpedia/contribution-agent-article-mentions.server";
import type { ModelCatalogue } from "~/server/tanahpedia/contribution-llm.server";

const mocks = vi.hoisted(() => ({ query: vi.fn(), one: vi.fn() }));
vi.mock("~/server/db", () => ({ txQuery: mocks.query, txQueryOne: mocks.one }));

const conn = {} as PoolConnection;
const entryId = "00000000-0000-0000-0000-000000000001";
const alternateId = "00000000-0000-0000-0000-000000000002";
const contentHash = "a".repeat(64);
const link = {
	entryId,
	spanStart: 9,
	spanEnd: 14,
	quote: "מצרים",
	prefix: "ארץ ",
	suffix: " מוזכרת.",
};
const source = {
	articleId: "27",
	contentHash,
	title: "יציאת מצרים",
	perekId: 52,
	authorId: 3,
	html: "<p>ארץ מצרים מוזכרת. מצרים יצאו בעקבותיהם. <a href='/pedia/מצרים'>מצרים</a></p>",
	existing: [],
};
const change: ArticleMentionChangeInput = {
	kind: "article_mentions",
	targetId: "27",
	after: { contentHash, links: [link] },
};
const catalogue: ModelCatalogue = {
	people: [],
	places: [],
	entities: [],
	targets: [{ kind: "article_mentions", id: "27", current: { contentHash } }],
	references: { entry: [{ id: entryId, name: "מצרים" }] },
	articleMentionGroundings: [{ articleId: "27", contentHash, links: [link] }],
};

beforeEach(() => {
	mocks.query.mockReset().mockResolvedValue([]);
	mocks.one.mockReset();
});

describe("agent article mention candidates", () => {
	it("returns exact occurrences and disambiguation data with deterministic pagination", async () => {
		mocks.query.mockResolvedValue([
			{
				entryId,
				title: "מצרים",
				uniqueName: "מצרים",
				matchedName: "מצרים",
				disambiguation: null,
				entityTypes: "PLACE",
			},
			{
				entryId,
				title: "מצרים",
				uniqueName: "מצרים",
				matchedName: "ארץ מצרים",
				disambiguation: "הארץ",
				entityTypes: "PLACE",
			},
			{
				entryId: alternateId,
				title: "מצרים (עם)",
				uniqueName: "מצרים-עם",
				matchedName: "מצרים",
				disambiguation: "העם",
				entityTypes: "NATION",
			},
		]);
		const first = await readAgentArticleMentionCandidates(
			conn,
			source,
			"מצרים",
			0,
			1,
		);
		expect(first).toMatchObject({
			articleId: "27",
			contentHash,
			nextCursor: 1,
			total: 2,
			entries: [
				{
					entryId,
					entityTypes: ["PLACE"],
					matches: [
						{ matchedName: "מצרים", disambiguation: null },
						{ matchedName: "ארץ מצרים", disambiguation: "הארץ" },
					],
				},
				{
					entryId: alternateId,
					entityTypes: ["NATION"],
					matches: [{ disambiguation: "העם" }],
				},
			],
		});
		expect(first.occurrences).toEqual([
			expect.objectContaining({
				spanStart: source.html.indexOf("מצרים"),
				quote: "מצרים",
				prefix: expect.stringContaining("ארץ"),
			}),
		]);
		const second = await readAgentArticleMentionCandidates(
			conn,
			source,
			"מצרים",
			1,
			1,
		);
		expect(second.nextCursor).toBeNull();
		expect(second.occurrences).toEqual([
			expect.objectContaining({
				spanStart: source.html.indexOf("מצרים", first.occurrences[0].spanEnd),
				suffix: expect.stringContaining("יצאו"),
			}),
		]);
	});

	it("filters published spans and uses normalized lookup forms without changing the exact anchor", async () => {
		const quote = "ובמִצְרַיִם";
		const html = "<p>היה שם ובמִצְרַיִם לפני יציאתם.</p>";
		const spanStart = html.indexOf(quote);
		const spanEnd = spanStart + quote.length;
		mocks.query.mockResolvedValue([]);
		const matches = await readAgentArticleMentionCandidates(
			conn,
			{ ...source, html },
			quote,
			0,
			8,
		);
		expect(matches.occurrences[0]).toMatchObject({ quote, spanStart, spanEnd });
		expect(mocks.query).toHaveBeenCalledWith(
			conn,
			expect.stringContaining("tanahpedia_entry_synonym_disambiguation"),
			expect.arrayContaining([quote, "מצרים"]),
		);
		mocks.query.mockClear();
		const published = {
			...source,
			html,
			existing: [{ entryId, spanStart, spanEnd }],
		};
		expect(
			(await readAgentArticleMentionCandidates(conn, published, quote, 0, 8))
				.total,
		).toBe(0);
		expect(mocks.query).not.toHaveBeenCalled();
	});

	it("classifies the full occurrence and narrows only the selected entry's matching alias", async () => {
		const quote = "מִמֹשֶׁה";
		const name = "מֹשֶׁה";
		const html = "<p>שמעו מִמֹשֶׁה קודם.</p><p>קיבלו &#x5de;ִמֹשֶׁה תשובה.</p>";
		mocks.query.mockResolvedValue([
			{
				entryId,
				title: "משה רבנו",
				uniqueName: "משה-רבנו",
				matchedName: "משה",
				disambiguation: null,
				entityTypes: "PERSON",
			},
			{
				entryId: alternateId,
				title: "ממשה",
				uniqueName: "ממשה",
				matchedName: "ממשה",
				disambiguation: null,
				entityTypes: "PLACE",
			},
		]);
		const results = await readAgentArticleMentionCandidates(
			conn,
			{ ...source, html },
			quote,
			1,
			1,
		);
		const [occurrence] = results.occurrences;
		const full = { ...occurrence, entryId };
		const preservedFull = { ...occurrence, entryId: alternateId };
		const narrowed = {
			...full,
			quote: name,
			spanStart: html.lastIndexOf(name),
			prefix: "קיבלו מִ",
		};
		expect(occurrence).toEqual({
			quote,
			prefix: "קיבלו ",
			suffix: " תשובה.",
			spanStart: html.indexOf("&#x5de;"),
			spanEnd: html.lastIndexOf(name) + name.length,
		});
		expect(results.narrowedLinks).toEqual([
			{ classified: full, link: narrowed },
		]);
		const grounded = {
			...catalogue,
			articleMentionGroundings: [
				{
					articleId: source.articleId,
					contentHash,
					links: [full, preservedFull],
					narrowedLinks: results.narrowedLinks,
				},
			],
		};
		const selected = {
			...change,
			after: { contentHash, links: [full] },
		};
		expect(() =>
			assertAgentArticleMentionReferences(selected, grounded, []),
		).not.toThrow();
		expect(() =>
			assertAgentArticleMentionReferences(
				{ ...selected, after: { contentHash, links: [narrowed] } },
				grounded,
				[],
			),
		).toThrow("must match an exact occurrence");
		expect(materializeAgentArticleMentionChanges([selected], grounded)).toEqual(
			[{ ...selected, after: { contentHash, links: [narrowed] } }],
		);

		const wholeAlias = [
			{ ...selected, after: { contentHash, links: [preservedFull] } },
		];
		expect(materializeAgentArticleMentionChanges(wholeAlias, grounded)).toBe(
			wholeAlias,
		);
		const existing = [
			{ ...selected, before: null, labels: {} },
		] as Contribution["changes"];
		const prior = [selected];
		expect(
			materializeAgentArticleMentionChanges(prior, grounded, existing),
		).toBe(prior);
		const stale = [
			{
				...selected,
				after: { ...selected.after, contentHash: "b".repeat(64) },
			},
		];
		expect(materializeAgentArticleMentionChanges(stale, grounded)).toBe(stale);
	});

	it("grounds an abbreviated title with its attached prefix and proposes the actual suffix", async () => {
		const quote = "וּר׳ יצחק הקלמן";
		const title = "ר' יצחק הקלמן";
		const html = "<p>ועוד כתב וּר׳ יצחק הקלמן.</p>";
		mocks.query.mockResolvedValue([
			{
				entryId,
				title,
				uniqueName: "יצחק-הקלמן",
				matchedName: title,
				disambiguation: null,
				entityTypes: "PERSON",
			},
		]);
		const result = await readAgentArticleMentionCandidates(
			conn,
			{ ...source, html },
			quote,
			0,
			1,
		);
		expect(mocks.query).toHaveBeenCalledWith(
			conn,
			expect.stringContaining("WITH matches"),
			expect.arrayContaining([title]),
		);
		expect(result.occurrences).toEqual([
			expect.objectContaining({ quote, prefix: "ועוד כתב " }),
		]);
		expect(result.narrowedLinks).toEqual([
			{
				classified: expect.objectContaining({ entryId, quote }),
				link: expect.objectContaining({
					entryId,
					quote: "ר׳ יצחק הקלמן",
					spanStart: html.indexOf("ר׳"),
					prefix: "ועוד כתב וּ",
				}),
			},
		]);
	});

	it("withholds classification candidates for a fragment ending at a joining apostrophe", async () => {
		const html = "<p>וג'ורג'יה מוזכרת.</p>";
		const result = await readAgentArticleMentionCandidates(
			conn,
			{ ...source, html },
			"וג'ורג'",
			0,
			1,
		);
		expect(result).toMatchObject({ occurrences: [], entries: [], total: 0 });
		expect(mocks.query).not.toHaveBeenCalled();
	});

	it("handles selected marks that have no normalized spelling", async () => {
		const mark = "ְ";
		const result = await readAgentArticleMentionCandidates(
			conn,
			{ ...source, html: "<p>ְ</p>" },
			mark,
			0,
			8,
		);
		expect(result.entries).toEqual([]);
		expect(result.tooManyMatches).toBe(false);
	});
	it("holds names whose catalogue matches cannot be shown completely", async () => {
		mocks.query.mockResolvedValue(
			Array.from({ length: 21 }, (_, index) => ({
				entryId: String(index),
				title: "מצרים",
				uniqueName: "מצרים",
				matchedName: "מצרים",
				disambiguation: null,
				entityTypes: null,
			})),
		);
		const result = await readAgentArticleMentionCandidates(
			conn,
			source,
			"מצרים",
			0,
			8,
		);
		expect(result).toMatchObject({
			entries: [],
			tooManyMatches: true,
			total: 2,
		});
	});

	it.each([
		{ id: entryId, quote: "מצרים" },
		{ id: "27", quote: "" },
		{ id: "27", quote: "מצרים", limit: 26 },
		{ id: "27", quote: "מצרים", entryId },
	])("rejects invalid read arguments", (args) => {
		expect(() =>
			validateContributionAgentToolArguments(
				"article_mention_candidates",
				args,
			),
		).toThrow();
	});

	it("accepts the exact name quote and decimal article ID", () => {
		const args = { id: "27", quote: "מצרים", cursor: 1, limit: 5 };
		expect(
			validateContributionAgentToolArguments(
				"article_mention_candidates",
				args,
			),
		).toEqual(args);
	});
});

describe("agent article mention output", () => {
	it("constrains the schema and validation to the exact article revision and reviewed tuple", () => {
		expect(agentArticleMentionVariants(catalogue, [])).toEqual([
			expect.objectContaining({
				properties: expect.objectContaining({
					targetId: { type: "string", enum: ["27"] },
					after: expect.objectContaining({
						properties: expect.objectContaining({
							contentHash: { const: contentHash },
							links: expect.objectContaining({ items: { enum: [link] } }),
						}),
					}),
				}),
			}),
		]);
		expect(() =>
			assertAgentArticleMentionReferences(change, catalogue, []),
		).not.toThrow();
		for (const changed of [
			{ ...change, targetId: "28" },
			{ ...change, after: { ...change.after, contentHash: "b".repeat(64) } },
			{
				...change,
				after: { contentHash, links: [{ ...link, entryId: alternateId }] },
			},
			{
				...change,
				after: { contentHash, links: [{ ...link, prefix: "שונה" }] },
			},
		])
			expect(() =>
				assertAgentArticleMentionReferences(changed, catalogue, []),
			).toThrow(/exact occurrence and entry/);
	});

	it("rejects revisions that switch articles even when the replacement has its own receipt", () => {
		const differentArticle = { ...change, targetId: "28" };
		const receipts = {
			...catalogue,
			articleMentionGroundings: [
				{ articleId: "28", contentHash, links: [link] },
			],
		};
		expect(() =>
			assertAgentArticleMentionReferences(differentArticle, receipts, [
				{
					...change,
					before: null,
					labels: {},
					after: { contentHash, links: [link] },
				},
			]),
		).toThrow("An agent revision must retain the original article");
	});
	it("can retain the previous operation only while its source and entry are current", () => {
		const preserved = [{ ...change }] as unknown as Contribution["changes"];
		const current = { ...catalogue, articleMentionGroundings: [] };
		expect(() =>
			assertAgentArticleMentionReferences(change, current, preserved),
		).not.toThrow();
		expect(
			agentArticleMentionVariants({ ...current, targets: [] }, preserved),
		).toEqual([]);
		expect(
			agentArticleMentionVariants({ ...current, references: {} }, preserved),
		).toEqual([]);
	});
	it("synthesizes exact cited article evidence without replacing reviewers' manually attached sources", async () => {
		mocks.one.mockResolvedValue({
			title: source.title,
			perekId: source.perekId,
			authorId: source.authorId,
			content: source.html,
		});
		mocks.query.mockResolvedValue([]);
		const prepared = {
			...change,
			after: {
				...change.after,
				contentHash: createHash("sha256").update(source.html).digest("hex"),
			},
		};
		const [evidence] = await appendAgentArticleMentionEvidence(
			conn,
			[prepared],
			[],
		);
		expect(evidence).toMatchObject({
			citation: source.title,
			quote: "ארץ מצרים מוזכרת.",
			url: expect.stringMatching(/\/929\/52\/27#article-view$/),
		});
		const manual = { ...evidence, note: "הערת עורך", quote: "הערה עצמאית" };
		expect(
			await appendAgentArticleMentionEvidence(
				conn,
				[prepared],
				[manual, evidence],
			),
		).toEqual([manual, evidence]);
		await expect(
			appendAgentArticleMentionEvidence(conn, [change], []),
		).rejects.toThrow(/changed before/);
	});

	it("replaces generated evidence when the article moves and keeps manual and other article sources", async () => {
		const article = {
			title: source.title,
			perekId: source.perekId,
			authorId: source.authorId,
			content: source.html,
		};
		mocks.one.mockResolvedValue(article);
		const prepared = {
			...change,
			after: {
				...change.after,
				contentHash: createHash("sha256").update(source.html).digest("hex"),
			},
		};
		const [old] = await appendAgentArticleMentionEvidence(conn, [prepared], []);
		const manual = { ...old, note: "מקור ידני" };
		const other = { ...old, url: old.url?.replace("/27#", "/127#") ?? null };
		mocks.one.mockResolvedValue({ ...article, perekId: 68 });

		const updated = await appendAgentArticleMentionEvidence(
			conn,
			[prepared],
			[old, manual, other],
		);
		expect(updated).toEqual([
			manual,
			other,
			{ ...old, url: expect.stringMatching(/\/929\/68\/27#article-view$/) },
		]);
	});

	it("keeps all attached sources when their quota is already full", async () => {
		mocks.one.mockResolvedValue({
			title: source.title,
			perekId: source.perekId,
			authorId: source.authorId,
			content: source.html,
		});
		const prepared = {
			...change,
			after: {
				...change.after,
				contentHash: createHash("sha256").update(source.html).digest("hex"),
			},
		};
		const attached = Array.from({ length: 30 }, (_, index) => ({
			citation: String(index),
			url: null,
			quote: "",
			note: "",
		}));
		expect(
			await appendAgentArticleMentionEvidence(conn, [prepared], attached),
		).toBe(attached);
	});

	it("truncates large evidence at complete excerpt boundaries", async () => {
		const prefix = "א".repeat(80);
		const suffix = "ב".repeat(80);
		let content = "<p>";
		const excerpts: string[] = [];
		const links = Array.from({ length: 25 }, (_, index) => {
			const quote = `מקום ${String(index).padStart(2, "0")}${"ג".repeat(200)}`;
			const spanStart = content.length + prefix.length;
			const excerpt = prefix + quote + suffix;
			excerpts.push(excerpt);
			content += [excerpt, " "].join("");
			return {
				...link,
				spanStart,
				spanEnd: spanStart + quote.length,
				quote,
				prefix,
				suffix,
			};
		});
		content += "</p>";
		mocks.one.mockResolvedValue({
			title: source.title,
			perekId: source.perekId,
			authorId: source.authorId,
			content,
		});
		const [evidence] = validateEvidence(
			await appendAgentArticleMentionEvidence(
				conn,
				[
					{
						...change,
						after: {
							links,
							contentHash: createHash("sha256").update(content).digest("hex"),
						},
					},
				],
				[],
			),
		);
		expect(evidence.quote).toBe(excerpts.slice(0, 21).join("\n\n"));
		expect(evidence.quote.length).toBeLessThanOrEqual(8000);
	});
	it("builds a valid citation for long and empty article titles", async () => {
		const article = {
			perekId: source.perekId,
			authorId: source.authorId,
			content: source.html,
		};
		const prepared = {
			...change,
			after: {
				...change.after,
				contentHash: createHash("sha256").update(source.html).digest("hex"),
			},
		};
		mocks.one.mockResolvedValueOnce({
			...article,
			title: `${"א".repeat(498)}😀${"ב".repeat(3)}`,
		});
		const [shortened] = validateEvidence(
			await appendAgentArticleMentionEvidence(conn, [prepared], []),
		);
		expect(shortened.citation).toBe(`${"א".repeat(498)}…`);
		mocks.one.mockResolvedValueOnce({ ...article, title: "  " });
		const [fallback] = validateEvidence(
			await appendAgentArticleMentionEvidence(conn, [prepared], []),
		);
		expect(fallback.citation).toBe("מאמר 27");
	});
});

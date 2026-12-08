import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
	createScriptureOccurrenceIndex,
	packScriptureCorpus,
	readScriptureChapter,
	readScriptureOccurrenceContexts,
	searchScriptureOccurrences,
	validateScriptureOccurrences,
} from "~/server/tanahpedia/contribution-scripture-occurrences.server";

vi.mock("node:fs/promises", async (importOriginal) => ({
	...(await importOriginal<typeof import("node:fs/promises")>()),
	readFile: vi.fn(),
}));

const qri = (value: string) => ({ type: "qri", value });
const ktiv = (value: string, qriOffset = 1, qriSpan?: number) => ({
	type: "ktiv",
	value,
	qriOffset,
	qriSpan,
});
const perek = (...verses: ReturnType<typeof qri>[][]) => ({
	pesukim: verses.map((segments) => ({ segments })),
});

const chapters = packScriptureCorpus([
	{
		name: "שמות",
		perekFrom: 51,
		perakim: [
			perek(
				[
					qri("וַיָּבֹאוּ"),
					qri("מִצְרַיִם"),
					{ type: "stuma", value: "{ס}" },
					qri("מִצְרַיִם"),
				],
				[qri("בְּיַם־"), qri("סוּף"), qri("עַל־"), qri("יָם"), qri("סוּף")],
				[ktiv("מצרים"), qri("מִצְרַיִם"), qri("מִצְרָיְמָה")],
			),
		],
	},
	{
		name: "מלכים",
		perekFrom: 288,
		perakim: [],
		additionals: [
			{ name: "מלכים ב", perekFrom: 310, perakim: [perek([qri("וּבְמִצְרַיִם")])] },
		],
	},
]);
const index = createScriptureOccurrenceIndex(chapters);

describe("canonical scripture occurrence candidates", () => {
	it("keeps the raw indices, all distinct spellings, and the canonical split-book citation", () => {
		const first = index.search({
			spellings: ["מצרים", "מִצְרַיִם", "מצרימה"],
			limit: 2,
		});
		expect(first).toMatchObject({
			total: 6,
			nextCursor: 2,
			items: [
				{
					perekId: 51,
					pasukNumber: 1,
					segmentStart: 1,
					segmentEnd: 1,
					text: "מִצְרַיִם",
				},
				{
					perekId: 51,
					pasukNumber: 1,
					segmentStart: 3,
					segmentEnd: 3,
					text: "מִצְרַיִם",
				},
			],
		});
		const last = index.search({ spellings: ["מצרים", "מצרימה"], cursor: 5 });
		expect(last).toEqual({
			total: 6,
			nextCursor: null,
			items: [
				{
					perekId: 310,
					pasukNumber: 1,
					segmentStart: 0,
					segmentEnd: 0,
					text: "וּבְמִצְרַיִם",
					citation: "מלכים ב א א",
					verseText: "וּבְמִצְרַיִם",
				},
			],
		});
		expect(
			index.search({ spellings: ["מצרים", "מצרימה"], book: "שמות" }).total,
		).toBe(5);
		expect(index.search({ spellings: ["מצרים"], cursor: 100 }).items).toEqual(
			[],
		);
		expect(index.search({ spellings: ["כנען"] }).total).toBe(0);
	});

	it("normalizes Hebrew presentation forms through the compatibility path", () => {
		const compatibilityIndex = createScriptureOccurrenceIndex(
			packScriptureCorpus([
				{
					name: "בראשית",
					perekFrom: 1,
					perakim: [perek([qri("\u2135ְ"), qri("\ufb2aָלוֹם")])],
				},
			]),
		);
		expect(
			compatibilityIndex
				.search({ spellings: ["א"] })
				.items.map(({ text }) => text),
		).toEqual(["\u2135ְ"]);
		expect(
			compatibilityIndex
				.search({ spellings: ["שלום"] })
				.items.map(({ text }) => text),
		).toEqual(["\ufb2aָלוֹם"]);
	});

	it("deduplicates phrase variants while respecting maqaf and structural segments", () => {
		const page = index.search({ spellings: ["ים סוף", "ים-סוף", "ים־סוף"] });
		expect(
			page.items.map(({ segmentStart, segmentEnd, text }) => [
				segmentStart,
				segmentEnd,
				text,
			]),
		).toEqual([
			[0, 1, "בְּיַם־סוּף"],
			[3, 4, "יָם סוּף"],
		]);
		expect(index.search({ spellings: ["מצרים מצרים"] }).total).toBe(0);
	});

	it("orders alternative spans at the same starting segment by their ending segment", () => {
		const search = { spellings: ["ים סוף", "ים"], limit: 1 };
		const first = index.search(search);
		expect(first).toMatchObject({
			items: [{ segmentStart: 0, segmentEnd: 0, text: "בְּיַם־" }],
			total: 4,
			nextCursor: 1,
		});
		expect(index.search({ ...search, cursor: 1 })).toMatchObject({
			items: [{ segmentStart: 0, segmentEnd: 1, text: "בְּיַם־סוּף" }],
			total: 4,
			nextCursor: 2,
		});
	});

	it("evicts the oldest cached search beyond capacity and recomputes it correctly", () => {
		const evictionIndex = createScriptureOccurrenceIndex(
			packScriptureCorpus([
				{
					name: "בראשית",
					perekFrom: 1,
					perakim: [perek([qri("א")])],
				},
			]),
		);
		const first = evictionIndex.search({ spellings: ["א"] });
		for (let letter = 1; letter <= 16; letter++)
			evictionIndex.search({
				spellings: [String.fromCharCode(0x05d0 + letter)],
			});
		expect(evictionIndex.search({ spellings: ["א"] })).toEqual(first);
	});

	it("rejects unsupported filters and malformed requests", () => {
		expect(() => index.search({ spellings: [] })).toThrow(/1-16/);
		expect(() => index.search({ spellings: ["Egypt"] })).toThrow(
			/Hebrew words/,
		);
		expect(() => index.search({ spellings: ["-"] })).toThrow(/1-8/);
		expect(() =>
			index.search({ spellings: ["מצרים"], book: "לא קיים" }),
		).toThrow(/arguments are invalid/);
		expect(() => index.search({ spellings: ["מצרים"], limit: 0 })).toThrow(
			/page/,
		);
		expect(() => index.search({ spellings: ["מצרים"], cursor: -1 })).toThrow(
			/page/,
		);
	});

	it("uses canonical parent and volume names while preserving Ezra as an exact volume", () => {
		const source = [perek([qri("מִצְרַיִם")])];
		const named = createScriptureOccurrenceIndex(
			packScriptureCorpus([
				{
					name: "מלכים",
					perekFrom: 288,
					perakim: [],
					additionals: [
						{ name: "מלכים א", perekFrom: 288, perakim: source },
						{ name: "מלכים ב", perekFrom: 310, perakim: source },
					],
				},
				{
					name: "עזרא",
					perekFrom: 896,
					perakim: [],
					additionals: [
						{ name: "עזרא", perekFrom: 896, perakim: source },
						{ name: "נחמיה", perekFrom: 906, perakim: source },
					],
				},
			]),
		);
		const citations = (book: string) =>
			named
				.search({ spellings: ["מצרים"], book })
				.items.map((item) => item.citation);
		expect(citations("מלכים")).toEqual(["מלכים א א א", "מלכים ב א א"]);
		expect(citations("מלכים ב")).toEqual(["מלכים ב א א"]);
		expect(citations("עזרא")).toEqual(["עזרא א א"]);
		expect(citations("נחמיה")).toEqual(["נחמיה א א"]);
	});
});

describe("reviewed scripture anchor validation", () => {
	const occurrence = {
		perekId: 51,
		pasukNumber: 1,
		segmentStart: 1,
		segmentEnd: 1,
		text: "מִצְרַיִם",
	};

	it("recomputes the citation from the canonical location and preserves the exact text", () => {
		expect(index.validate([occurrence])).toEqual([
			{ ...occurrence, citation: "שמות א א" },
		]);
	});

	it("keeps distinct offsets for repeated words and skips stale anchors", () => {
		expect(
			index.contexts([
				occurrence,
				{ ...occurrence, segmentStart: 3, segmentEnd: 3 },
				{ ...occurrence, text: "מצרים" },
				{ ...occurrence, perekId: 999 },
			]),
		).toEqual({
			"51:1:1:1": { before: "וַיָּבֹאוּ ", after: " מִצְרַיִם" },
			"51:1:3:3": { before: "וַיָּבֹאוּ מִצְרַיִם ", after: "" },
		});
	});

	it("preserves maqaf and spaces across the highlighted word boundaries", () => {
		expect(
			index.contexts([
				{
					...occurrence,
					pasukNumber: 2,
					segmentStart: 0,
					segmentEnd: 0,
					text: "בְּיַם־",
				},
				{
					...occurrence,
					pasukNumber: 2,
					segmentStart: 3,
					segmentEnd: 4,
					text: "יָם סוּף",
				},
			]),
		).toEqual({
			"51:2:0:0": { before: "", after: "סוּף עַל־יָם סוּף" },
			"51:2:3:4": { before: "בְּיַם־סוּף עַל־", after: "" },
		});
	});

	it("uses the exact selected ktiv or qri and includes unpaired written words", () => {
		const contextIndex = createScriptureOccurrenceIndex(
			packScriptureCorpus([
				{
					name: "שמות",
					perekFrom: 51,
					perakim: [
						perek([ktiv("מלה", 0), ktiv("מצרים"), qri("מִצְרַיִם"), qri("מִצְרָיְמָה")]),
					],
				},
			]),
		);
		expect(
			contextIndex.contexts([
				{ ...occurrence, text: "מצרים" },
				{ ...occurrence, segmentStart: 2, segmentEnd: 2 },
			]),
		).toEqual({
			"51:1:1:1": { before: "מלה ", after: " מִצְרָיְמָה" },
			"51:1:2:2": { before: "מלה ", after: " מִצְרָיְמָה" },
		});
	});

	it("infers the adjacent reading of a legacy packed ktiv without offsets", () => {
		const legacyIndex = createScriptureOccurrenceIndex([
			{
				perekId: 51,
				book: "שמות",
				chapter: 1,
				verses: [["וַיָּבֹאוּ", ["מצרים"], "מִצְרַיִם", "מִצְרָיְמָה"]],
			},
		]);
		expect(legacyIndex.contexts([{ ...occurrence, text: "מצרים" }])).toEqual({
			"51:1:1:1": { before: "וַיָּבֹאוּ ", after: " מִצְרָיְמָה" },
		});
	});

	it("replaces every word of a multi-segment qri when the ktiv is selected", () => {
		const contextIndex = createScriptureOccurrenceIndex(
			packScriptureCorpus([
				{
					name: "שמות",
					perekFrom: 51,
					perakim: [
						perek([
							qri("וַיָּבֹאוּ"),
							ktiv("יםסוף", 1, 2),
							qri("יָם־"),
							qri("סוּף"),
							qri("לַיְלָה׃"),
						]),
					],
				},
			]),
		);
		expect(
			contextIndex.contexts([
				{ ...occurrence, text: "יםסוף" },
				{ ...occurrence, segmentStart: 2, segmentEnd: 3, text: "יָם־סוּף" },
			]),
		).toEqual({
			"51:1:1:1": { before: "וַיָּבֹאוּ ", after: " לַיְלָה׃" },
			"51:1:2:3": { before: "וַיָּבֹאוּ ", after: " לַיְלָה׃" },
		});
	});

	it("uses all qri backreferences in the shipped corpus even when ktiv has no qriSpan", () => {
		const corpus = JSON.parse(
			readFileSync(
				resolve(
					"../bible-on-site/src/data/db/sefaria-dump-5784-sivan-4.tanah_view.json",
				),
				"utf8",
			),
		) as Parameters<typeof packScriptureCorpus>[0];
		const contextIndex = createScriptureOccurrenceIndex(
			packScriptureCorpus(corpus.filter((book) => book.name === "שמואל")),
		);
		expect(
			contextIndex.contexts([
				{
					perekId: 284,
					pasukNumber: 12,
					segmentStart: 24,
					segmentEnd: 24,
					text: "הפלשתים",
				},
			]),
		).toEqual({
			"284:12:24:24": {
				before: expect.stringMatching(/אֲשֶׁ֨ר תְּלָא֥וּם שם $/u),
				after: expect.stringMatching(/^ בְּי֨וֹם הַכּ֧וֹת פְּלִשְׁתִּ֛ים אֶת־/u),
			},
		});
	});

	it("rejects out of bounds anchors, stale text, invalid spans, and duplicates", () => {
		for (const change of [
			{ perekId: 999 },
			{ pasukNumber: 0 },
			{ pasukNumber: 11 },
			{ segmentStart: -1 },
			{ segmentStart: 1.5 },
			{ segmentEnd: 0 },
			{ segmentEnd: 2 },
			{ segmentEnd: 98 },
			{ segmentEnd: Infinity },
			{ text: "" },
			{ text: "מצרים" },
			{ text: "מִצְרַיִם " },
		]) {
			expect(() => index.validate([{ ...occurrence, ...change }])).toThrow(
				/canonical word span/,
			);
		}
		expect(() => index.validate([occurrence, occurrence])).toThrow(/Duplicate/);
		expect(() => index.validate(Array(1601).fill(occurrence))).toThrow(/1600/);
		expect(() =>
			index.validate([
				{
					...occurrence,
					pasukNumber: 3,
					segmentStart: 0,
					segmentEnd: 1,
					text: "מצרים מִצְרַיִם",
				},
			]),
		).toThrow(/canonical word span/);
	});
});

it("pages canonical pointed chapter text by verse without rewriting maqaf or adding ktiv alternatives", () => {
	expect(index.readChapter(51, 1, 1)).toEqual({
		perekId: 51,
		book: "שמות",
		chapter: 1,
		citation: "שמות א",
		items: [
			{ pasukNumber: 2, citation: "שמות א ב", text: "בְּיַם־סוּף עַל־יָם סוּף" },
		],
		total: 3,
		nextCursor: 2,
	});
	expect(index.readChapter(51, 2)).toMatchObject({
		items: [{ pasukNumber: 3, text: "מִצְרַיִם מִצְרָיְמָה" }],
		nextCursor: null,
	});
	expect(() => index.readChapter(999)).toThrow(/canonical Scripture chapter/);
	expect(() => index.readChapter(51, 0, 26)).toThrow(/page/);
});

it("retries a damaged packed corpus and shares the repaired index across reads and validation", async () => {
	const corpusRead = vi.mocked(readFile);
	corpusRead
		.mockResolvedValueOnce("{")
		.mockResolvedValueOnce(JSON.stringify(chapters));
	const search = { spellings: ["ים סוף"] };
	await expect(searchScriptureOccurrences(search)).rejects.toBeInstanceOf(
		SyntaxError,
	);

	const candidates = await searchScriptureOccurrences(search);
	expect(candidates.items.map(({ text }) => text)).toEqual([
		"בְּיַם־סוּף",
		"יָם סוּף",
	]);
	const { verseText, ...word } = candidates.items[0];
	expect(verseText).toContain(word.text);
	await expect(validateScriptureOccurrences([word])).resolves.toEqual([word]);
	await expect(readScriptureOccurrenceContexts([word])).resolves.toEqual({
		"51:2:0:1": { before: "", after: " עַל־יָם סוּף" },
	});
	await expect(readScriptureChapter(word.perekId)).resolves.toMatchObject({
		book: "שמות",
	});
	expect(corpusRead.mock.calls).toEqual(
		Array.from({ length: 2 }, () => [
			expect.stringMatching(/scripture-occurrences\.json$/u),
			"utf8",
		]),
	);
});

/**
 * @jest-environment node
 *
 * The dependency index is the correctness core of entity-scoped ISR: an
 * admin change must expire every route that renders the entity — its own
 * page, the hosting perek lists, the division units reached through
 * covering sources, and the destroyed side of renames/deletes — without
 * resorting to whole-site invalidation.
 */
jest.mock("../../../../src/lib/api-client", () => ({
	query: jest.fn(),
}));
jest.mock("node:fs/promises", () => ({
	...jest.requireActual("node:fs/promises"),
	readFile: jest.fn(),
}));

// Closed fixture: parasha unit 1 covers perek 5 (torah) and perek 6
// (haftara); unit 2 has no auxiliary ranges; masora unit 1 covers perek 9.
// rangesPerekSlices is the identity here because the fixture ranges are
// already perek slices.
jest.mock("../../../../src/data/parasha/parasha-units", () => ({
	getAllParashaUnits: () => [
		{ unitId: 1, ranges: [{ perekId: 5, startPasuk: 1, endPasuk: 10 }] },
		{ unitId: 2, ranges: [{ perekId: 500, startPasuk: 1, endPasuk: 10 }] },
	],
	parashaAuxiliaryRanges: (unit: { unitId: number }) =>
		unit.unitId === 1 ? [{ perekId: 6, startPasuk: 1, endPasuk: 8 }] : [],
}));
jest.mock("../../../../src/data/masora/masora-units", () => ({
	getAllMasoraUnits: () => [
		{ unitId: 1, ranges: [{ perekId: 9, startPasuk: 1, endPasuk: 10 }] },
	],
}));
jest.mock("../../../../src/lib/reading/ranges", () => ({
	rangesPerekSlices: (ranges: unknown[]) => ranges,
}));
jest.mock("../../../../src/lib/reading/queries", () => ({
	canonicalPasukCount: () => 999,
}));
jest.mock("../../../../src/lib/authors", () => ({
	authorNameToSlug: (name: string) => `slug:${name}`,
	normalizeAuthorName: (name: string) => name.trim(),
}));

import { readFile } from "node:fs/promises";
import { decodePathParams } from "next/dist/server/lib/router-utils/decode-path-params";
import { query } from "../../../../src/lib/api-client";
import { SEFER_NAME_BY_ID } from "../../../../src/lib/dedications/service";
import { resolveEntityChanges } from "../../../../src/lib/revalidate/dependencies";
import {
	isIndexedWarmTarget,
	resolveWarmTargets,
} from "../../../../src/lib/revalidate/warm-targets";

const mockQuery = query as jest.MockedFunction<typeof query>;

/** Dispatch the resolver's post-commit reads by SQL shape. */
function stubDb(handlers: {
	authorName?: string | null;
	authorArticles?: { id: number; perek_id: number }[];
	articleCovering?: { perek_id: number; pasuk: number }[];
	authorCovering?: { perek_id: number; pasuk: number }[];
	entryId?: string | null;
	entryEntityTypes?: string[];
	entrySynonyms?: string[];
	entryRefPereks?: number[];
	entityEntries?: string[];
	entityRefPereks?: number[];
	entityTypes?: string[];
	linkedSynonyms?: string[];
	moedRanges?: {
		moed_id: number;
		slug: string;
		perek_id_start: number;
		pasuk_start: number;
		perek_id_end: number;
		pasuk_end: number;
	}[];
	linkedMoedSlugs?: string[];
	moedNames?: { name: string; slug: string }[];
}) {
	mockQuery.mockImplementation(async (sql: string) => {
		if (/FROM tanah_author/.test(sql))
			return handlers.authorName ? [{ name: handlers.authorName }] : [];
		if (/covering_source cs/.test(sql)) return handlers.authorCovering ?? [];
		if (/FROM tanah_article_covering_source/.test(sql))
			return handlers.articleCovering ?? [];
		if (/FROM tanah_article\s/.test(sql)) return handlers.authorArticles ?? [];
		if (/FROM tanahpedia_entry e\s+JOIN tanahpedia_entry_entity/.test(sql))
			return (handlers.entityEntries ?? []).map((unique_name) => ({
				unique_name,
			}));
		if (/FROM tanahpedia_entry\s+WHERE unique_name/.test(sql))
			return handlers.entryId ? [{ id: handlers.entryId }] : [];
		if (/tanahpedia_entry_entity ee\s+JOIN tanahpedia_entity/.test(sql))
			return (handlers.entryEntityTypes ?? []).map((entity_type) => ({
				entity_type,
			}));
		if (/FROM tanahpedia_entry_synonym WHERE/.test(sql))
			return (handlers.entrySynonyms ?? []).map((name) => ({ name }));
		if (/tanahpedia_entity_tanah_source ets/.test(sql))
			return (handlers.entryRefPereks ?? []).map((perek_id) => ({
				perek_id,
			}));
		if (/FROM tanahpedia_entity_tanah_source/.test(sql))
			return (handlers.entityRefPereks ?? []).map((perek_id) => ({
				perek_id,
			}));
		if (/entity_type FROM tanahpedia_entity/.test(sql))
			return (handlers.entityTypes ?? []).map((entity_type) => ({
				entity_type,
			}));
		if (/FROM tanahpedia_entry_synonym s/.test(sql))
			return (handlers.linkedSynonyms ?? []).map((name) => ({ name }));
		if (/FROM tanah_moed m\s+JOIN tanah_moed_section/.test(sql))
			return handlers.moedRanges ?? [];
		if (/FROM tanah_article_moed am\s+JOIN tanah_moed/.test(sql))
			return (handlers.linkedMoedSlugs ?? []).map((slug) => ({ slug }));
		if (/FROM tanah_moed WHERE published/.test(sql))
			return handlers.moedNames ?? [];
		throw new Error(`unstubbed SQL: ${sql}`);
	});
}

describe("resolveEntityChanges", () => {
	beforeEach(() => jest.clearAllMocks());

	it("resolves an article change to its page, perek, author and covering units", async () => {
		stubDb({
			authorName: "רשי",
			articleCovering: [{ perek_id: 9, pasuk: 3 }],
		});
		const out = await resolveEntityChanges([
			{
				kind: "article",
				id: 12,
				perekIds: [5, 7],
				authorIds: [3],
				coveringSpans: [{ perekId: 9, pasukFrom: 2, pasukTo: 4 }],
			},
		]);
		expect(out.tags).toEqual(
			expect.arrayContaining([
				"article:12",
				"perek:5:articles",
				"perek:7:articles",
				"author:3:articles",
				"author:רשי",
				"parasha:1:torah:articles",
				"masora:1:articles",
			]),
		);
		expect(out.paths).toEqual(
			expect.arrayContaining([
				"/929/5",
				"/929/5/12",
				"/929/7",
				"/929/7/12",
				"/929/authors/slug:רשי",
				"/parasha/בראשית",
				"/masora/1",
				"/sitemap.xml",
			]),
		);
		expect(out.urls).toEqual(out.paths);
	});

	it("expires the covered perek's לקריאה נוספת surface on an article change (#3752)", async () => {
		stubDb({
			articleCovering: [
				{ perek_id: 9, pasuk: 3 },
				{ perek_id: 9, pasuk: 4 },
			],
		});
		const out = await resolveEntityChanges([
			{
				kind: "article",
				id: 12,
				perekIds: [5],
				authorIds: [],
				coveringSpans: [],
			},
		]);
		// Perek 9's recommendation section lists article 12 — its tag and
		// flat route expire, but NOT a bogus /929/9/12 detail route: the
		// article's own page lives under its primary perek only.
		expect(out.tags).toContain("perek:9:articles");
		expect(out.paths).toContain("/929/9");
		expect(out.paths).not.toContain("/929/9/12");
		// Multiple covered pesukim of the same perek stay one invalidation.
		expect(out.tags.filter((t) => t === "perek:9:articles")).toHaveLength(1);
	});

	it("skips further-reading deps for spans on the article's own primary perek (#3752)", async () => {
		// A covering row can cite a pasuk of the article's primary perek —
		// that perek's invalidation already comes from the primary loop, so
		// addFurtherReadingDeps must not re-add it.
		stubDb({
			articleCovering: [
				{ perek_id: 5, pasuk: 3 },
				{ perek_id: 9, pasuk: 3 },
			],
		});
		const out = await resolveEntityChanges([
			{
				kind: "article",
				id: 12,
				perekIds: [5],
				authorIds: [],
				coveringSpans: [],
			},
		]);
		expect(out.tags.filter((t) => t === "perek:5:articles")).toHaveLength(1);
		expect(out.paths.filter((p) => p === "/929/5")).toHaveLength(1);
		expect(out.tags).toContain("perek:9:articles");
	});

	it("expires covered pereks from destroyed covering rows the live rows no longer show", async () => {
		// Coverage removed pre-commit: the live lookup returns nothing, the
		// event's destroyed spans still expire perek 9's recommendations.
		stubDb({ articleCovering: [] });
		const out = await resolveEntityChanges([
			{
				kind: "article",
				id: 12,
				perekIds: [5],
				authorIds: [],
				coveringSpans: [{ perekId: 9, pasukFrom: 2, pasukTo: 4 }],
			},
		]);
		expect(out.tags).toContain("perek:9:articles");
		expect(out.paths).toContain("/929/9");
	});

	it("expires covered pereks on an author change — names render on recommendation cards", async () => {
		stubDb({
			authorName: "רשי",
			authorArticles: [{ id: 7, perek_id: 5 }],
			authorCovering: [{ perek_id: 9, pasuk: 3 }],
		});
		const out = await resolveEntityChanges([
			{ kind: "author", id: 3, name: "רשי" },
		]);
		expect(out.tags).toContain("perek:9:articles");
		expect(out.paths).toContain("/929/9");
		expect(out.paths).not.toContain("/929/9/7");
	});

	it("expires a moed's detail and the wheel on a moed change, including the old slug", async () => {
		const out = await resolveEntityChanges([
			{ kind: "moed", id: 3, slug: "חנוכה", oldSlug: "חנוכה-ישן" },
		]);
		expect(out.tags).toEqual(
			expect.arrayContaining(["moadim", "moed:חנוכה", "moed:חנוכה-ישן"]),
		);
		expect(out.paths).toEqual(
			expect.arrayContaining(["/מועדים", "/מועדים/חנוכה", "/מועדים/חנוכה-ישן"]),
		);
	});

	it("expires the moeds whose ranges an article's coverage intersects", async () => {
		stubDb({
			moedRanges: [
				{
					moed_id: 1,
					slug: "פסח",
					perek_id_start: 9,
					pasuk_start: 1,
					perek_id_end: 9,
					pasuk_end: 5,
				},
				{
					moed_id: 2,
					slug: "סוכות",
					perek_id_start: 400,
					pasuk_start: 1,
					perek_id_end: 401,
					pasuk_end: 10,
				},
			],
		});
		const out = await resolveEntityChanges([
			{
				kind: "article",
				id: 12,
				perekIds: [5],
				authorIds: [],
				coveringSpans: [{ perekId: 9, pasukFrom: 2, pasukTo: 4 }],
			},
		]);
		expect(out.tags).toEqual(expect.arrayContaining(["moed:פסח"]));
		expect(out.tags).not.toContain("moed:סוכות");
		expect(out.paths).toContain("/מועדים/פסח");
	});

	it("expires the moeds explicitly linked to a changed article", async () => {
		stubDb({ linkedMoedSlugs: ["חנוכה"] });
		const out = await resolveEntityChanges([
			{
				kind: "article",
				id: 12,
				perekIds: [5],
				authorIds: [],
				coveringSpans: [],
			},
		]);
		expect(out.tags).toContain("moed:חנוכה");
		expect(out.paths).toContain("/מועדים/חנוכה");
	});

	it("expires moeds reached through an author's articles", async () => {
		stubDb({
			authorArticles: [{ id: 7, perek_id: 9 }],
			moedRanges: [
				{
					moed_id: 1,
					slug: "פסח",
					perek_id_start: 9,
					pasuk_start: 1,
					perek_id_end: 9,
					pasuk_end: 20,
				},
			],
		});
		const out = await resolveEntityChanges([
			{ kind: "author", id: 3, name: "רשי" },
		]);
		expect(out.tags).toContain("moed:פסח");
	});

	it("skips moed invalidation while the moed schema is not deployed", async () => {
		stubDb({ authorName: "רשי" });
		const inner = mockQuery.getMockImplementation();
		if (inner == null) throw new Error("stubDb must run first");
		const missing = Object.assign(new Error("no table"), {
			code: "ER_NO_SUCH_TABLE",
		});
		mockQuery.mockImplementation(async (sql: string) => {
			if (/tanah_moed/.test(sql)) throw missing;
			return inner(sql);
		});
		const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
		const out = await resolveEntityChanges([
			{
				kind: "article",
				id: 12,
				perekIds: [5],
				authorIds: [3],
				coveringSpans: [{ perekId: 9, pasukFrom: 2, pasukTo: 4 }],
			},
		]);
		// The article's own deps still resolve; only the moed side degrades.
		expect(out.tags).toContain("article:12");
		expect(out.tags.some((tag) => tag.startsWith("moed:"))).toBe(false);
		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining("Moed schema is not deployed"),
		);
		warn.mockRestore();
	});

	it("propagates a moed lookup failure instead of under-invalidating", async () => {
		stubDb({});
		const inner = mockQuery.getMockImplementation();
		if (inner == null) throw new Error("stubDb must run first");
		mockQuery.mockImplementation(async (sql: string) => {
			if (/FROM tanah_moed m\s+JOIN/.test(sql))
				throw new Error("connection lost");
			return inner(sql);
		});
		await expect(
			resolveEntityChanges([
				{
					kind: "article",
					id: 12,
					perekIds: [5],
					authorIds: [],
					coveringSpans: [],
				},
			]),
		).rejects.toThrow("connection lost");
	});

	it("matches an interior perek of a multi-perek range and dedupes the moed", async () => {
		stubDb({
			moedRanges: [
				// Two stored ranges of one moed — the first matches through an
				// interior perek's full width, the second matches too but the
				// moed still lists once.
				{
					moed_id: 1,
					slug: "סליחות",
					perek_id_start: 9,
					pasuk_start: 10,
					perek_id_end: 11,
					pasuk_end: 4,
				},
				{
					moed_id: 1,
					slug: "סליחות",
					perek_id_start: 10,
					pasuk_start: 1,
					perek_id_end: 10,
					pasuk_end: 3,
				},
			],
		});
		const out = await resolveEntityChanges([
			{
				kind: "article",
				id: 12,
				perekIds: [],
				authorIds: [],
				coveringSpans: [{ perekId: 10, pasukFrom: 1, pasukTo: 1 }],
			},
		]);
		expect(out.tags.filter((tag) => tag === "moed:סליחות")).toHaveLength(1);
	});

	it("resolves an author with no articles without touching the link read", async () => {
		stubDb({});
		const out = await resolveEntityChanges([
			{ kind: "author", id: 3, name: "רשי" },
		]);
		expect(out.tags).toContain("author:3:articles");
		expect(
			mockQuery.mock.calls.some(([sql]) => /FROM tanah_article_moed/.test(sql)),
		).toBe(false);
	});

	it("expires the articles collection for an unlocatable article", async () => {
		stubDb({});
		const out = await resolveEntityChanges([
			{ kind: "article", id: 99, perekIds: [] },
		]);
		expect(out.tags).toContain("articles");
		expect(out.tags).toContain("article:99");
	});

	it("propagates a transient DB error instead of under-invalidating", async () => {
		mockQuery.mockRejectedValueOnce(new Error("conn reset"));
		await expect(
			resolveEntityChanges([
				{ kind: "article", id: 12, perekIds: [5], authorIds: [3] },
			]),
		).rejects.toThrow("conn reset");
	});

	it("degrades article covering to primary-perek matching while the covering-source schema is absent", async () => {
		mockQuery.mockImplementation(async (sql: string) => {
			if (/covering_source/.test(sql))
				throw Object.assign(new Error("missing table"), {
					code: "ER_NO_SUCH_TABLE",
				});
			return [];
		});
		const out = await resolveEntityChanges([
			{ kind: "article", id: 7, perekIds: [5] },
		]);
		expect(out.tags).toEqual(
			expect.arrayContaining([
				"article:7",
				"perek:5:articles",
				"parasha:1:torah:articles",
			]),
		);
	});

	it("degrades the author covering lookup the same way", async () => {
		mockQuery.mockImplementation(async (sql: string) => {
			if (/covering_source cs/.test(sql))
				throw Object.assign(new Error("missing table"), {
					code: "ER_NO_SUCH_TABLE",
				});
			if (/FROM tanah_article\s/.test(sql)) return [{ id: 12, perek_id: 5 }];
			return [];
		});
		const out = await resolveEntityChanges([
			{ kind: "author", id: 3, name: "רשי" },
		]);
		expect(out.tags).toEqual(
			expect.arrayContaining([
				"author:רשי",
				"article:12",
				"perek:5:articles",
				"parasha:1:torah:articles",
			]),
		);
	});

	it.each(["article", "author"] as const)(
		"propagates a non-schema %s covering lookup failure instead of acknowledging incomplete invalidation",
		async (kind) => {
			const failure = Object.assign(new Error("covering lookup unavailable"), {
				code: "ER_CONNECTION_LOST",
			});
			mockQuery.mockImplementation(async (sql: string) => {
				if (sql.includes("covering_source")) throw failure;
				return [];
			});
			const change =
				kind === "article"
					? { kind, id: 12, perekIds: [5] }
					: { kind, id: 3, name: "רשי" };
			await expect(resolveEntityChanges([change])).rejects.toBe(failure);
			expect(
				mockQuery.mock.calls.some(([sql]) => sql.includes("covering_source")),
			).toBe(true);
		},
	);

	it("skips author page deps when the author row no longer exists", async () => {
		stubDb({ authorName: null });
		const out = await resolveEntityChanges([
			{ kind: "article", id: 1, perekIds: [5], authorIds: [9] },
		]);
		expect(out.tags).toContain("author:9:articles");
		expect(out.paths.some((p) => p.startsWith("/929/authors/"))).toBe(false);
	});

	it("resolves an author rename to old+new pages and every article surface", async () => {
		stubDb({
			authorArticles: [{ id: 12, perek_id: 5 }],
			authorCovering: [{ perek_id: 9, pasuk: 1 }],
		});
		const out = await resolveEntityChanges([
			{ kind: "author", id: 3, name: "רשי", oldName: "ישן" },
		]);
		expect(out.tags).toEqual(
			expect.arrayContaining([
				"authors",
				"author:רשי",
				"author:ישן",
				"author:3:articles",
				"article:12",
				"perek:5:articles",
				"parasha:1:torah:articles",
				"masora:1:articles",
			]),
		);
		expect(out.paths).toEqual(
			expect.arrayContaining([
				"/929/authors",
				"/929/authors/slug:רשי",
				"/929/authors/slug:ישן",
				"/929/5",
				"/929/5/12",
				"/parasha/בראשית",
				"/masora/1",
				"/sitemap.xml",
			]),
		);
	});

	it("resolves an author change carrying no previous name", async () => {
		stubDb({});
		const out = await resolveEntityChanges([
			{ kind: "author", id: 3, name: "רשי" },
		]);
		expect(out.tags).toEqual(
			expect.arrayContaining(["authors", "author:רשי", "author:3:articles"]),
		);
		// Author pages are addressed by name only: no numeric-id page tag.
		expect(out.tags).not.toContain("author:3");
	});

	it("resolves a live pedia entry including synonyms, old name and category", async () => {
		stubDb({
			entryId: "e1",
			entryEntityTypes: ["PERSON"],
			entrySynonyms: ["משה רבנו"],
			entryRefPereks: [12],
		});
		const out = await resolveEntityChanges([
			{
				kind: "pedia-entry",
				uniqueName: "משה",
				oldUniqueName: "ישן",
				entityTypes: ["PLACE"],
				synonymNames: ["מושה"],
				refPerekIds: [5],
			},
		]);
		expect(out.paths).toEqual(
			expect.arrayContaining([
				"/pedia/משה",
				"/pedia/ישן",
				"/pedia/משה רבנו",
				"/pedia/מושה",
				"/pedia",
				"/sitemap.xml",
				"/pedia/אישים",
				"/pedia/מקומות",
			]),
		);
		expect(out.tags).toEqual(
			expect.arrayContaining([
				"perek:12:entity-refs",
				"perek:5:entity-refs",
				"tanahpedia-mention-refs",
			]),
		);
	});

	it("resolves a deleted entry from the supplied old relationships", async () => {
		stubDb({ entryId: null });
		const out = await resolveEntityChanges([
			{
				kind: "pedia-entry",
				uniqueName: "נמחק",
				oldUniqueName: "ישן",
				entityTypes: ["PERSON"],
				synonymNames: ["כינוי"],
				refPerekIds: [9],
			},
		]);
		expect(out.paths).toEqual(
			expect.arrayContaining([
				"/pedia/נמחק",
				"/pedia/ישן",
				"/pedia/כינוי",
				"/pedia/אישים",
			]),
		);
		expect(out.tags).toContain("perek:9:entity-refs");
	});

	it("resolves a pedia-entry change carrying only its name", async () => {
		stubDb({ entryId: null });
		const out = await resolveEntityChanges([
			{ kind: "pedia-entry", uniqueName: "נמחק" },
		]);
		expect(out.paths).toEqual(
			expect.arrayContaining(["/pedia/נמחק", "/pedia"]),
		);
		expect(out.tags).toContain("tanahpedia-mention-refs");
	});

	it("warms a new pedia entry with literal URL punctuation without a build target", async () => {
		const name = 'מי אמר? #1 50% "נח"';
		const publicPath = `/pedia/${encodeURIComponent(name)}`;
		stubDb({ entryId: "new-entry" });
		jest
			.mocked(readFile)
			.mockResolvedValueOnce(
				JSON.stringify({ version: 1, tags: [], owners: [], entries: [] }),
			);

		const out = await resolveEntityChanges([
			{ kind: "pedia-entry", uniqueName: name },
		]);

		expect(out.paths).toContain('/pedia/מי אמר%3F %231 50%25 "נח"');
		expect(out.tags).toContain(`_N_T_${decodePathParams(publicPath)}`);
		expect(await isIndexedWarmTarget(publicPath)).toBe(false);
		expect(await resolveWarmTargets(out)).toEqual([
			"/sitemap.xml",
			publicPath,
			"/pedia",
		]);
	});

	it("keeps quoted and literal-escape pedia names distinct", async () => {
		stubDb({ entryId: null });
		const out = await resolveEntityChanges([
			{ kind: "pedia-entries", uniqueNames: ['שם "נח"', "שם %22נח%22"] },
		]);
		expect(out.paths).toContain('/pedia/שם "נח"');
		expect(out.paths).toContain("/pedia/שם %2522נח%2522");
		expect(out.tags).toContain("_N_T_/pedia/שם %22נח%22");
	});

	it("resolves a pedia entity through its live links unioned with the event", async () => {
		stubDb({
			entityEntries: ["משה"],
			entityRefPereks: [12],
			entityTypes: ["PERSON"],
			linkedSynonyms: ["משה רבנו"],
		});
		const out = await resolveEntityChanges([
			{
				kind: "pedia-entity",
				entityId: "ent-1",
				entityType: "PLACE",
				entryUniqueNames: ["אהרן"],
				refPerekIds: [5],
			},
		]);
		expect(out.paths).toEqual(
			expect.arrayContaining([
				"/pedia/משה",
				"/pedia/אהרן",
				"/pedia/משה רבנו",
				"/pedia/אישים",
				"/pedia/מקומות",
			]),
		);
		expect(out.tags).toEqual(
			expect.arrayContaining(["perek:12:entity-refs", "perek:5:entity-refs"]),
		);
	});

	it("resolves a pedia-entity with no surviving entry links", async () => {
		stubDb({ entityEntries: [], entityRefPereks: [], entityTypes: [] });
		const out = await resolveEntityChanges([
			{ kind: "pedia-entity", entityId: "e-gone" },
		]);
		expect(out.paths).toContain("/pedia");
		expect(out.tags).toContain("tanahpedia-mention-refs");
	});

	it("resolves a bulk pedia-entries change with one shared moed-name read", async () => {
		stubDb({ moedNames: [{ name: "א", slug: "moed-a" }] });
		const out = await resolveEntityChanges([
			{
				kind: "pedia-entries",
				uniqueNames: ["א", "ב"],
				entityTypes: ["NATION"],
				refPerekIds: [5],
			},
		]);
		// The caller pre-resolved the entry relationships — the only DB
		// read is the shared published-moed name map for the preview
		// dependency (#3381).
		expect(mockQuery).toHaveBeenCalledTimes(1);
		expect(mockQuery.mock.calls[0][0]).toContain("FROM tanah_moed");
		expect(out.paths).toEqual(
			expect.arrayContaining(["/pedia/א", "/pedia/ב", "/pedia/עמים"]),
		);
		expect(out.tags).toContain("perek:5:entity-refs");
		// Unique name "א" is a published moed's name — its preview
		// resolution can flip, so its detail expires too.
		expect(out.tags).toContain("moed:moed-a");
		expect(out.paths).toContain("/מועדים/moed-a");
	});

	// --- moed ↔ pedia name deps (#3381) ----------------------------------
	it("expires the moed whose name equals a changed entry's unique_name", async () => {
		stubDb({
			entryId: "e1",
			moedNames: [{ name: "פסח", slug: "פסח" }],
		});
		const out = await resolveEntityChanges([
			{ kind: "pedia-entry", uniqueName: "פסח" },
		]);
		expect(out.tags).toContain("moed:פסח");
		expect(out.paths).toContain("/מועדים/פסח");
	});

	it("expires the moed reached through an old name or alias on rename/delete", async () => {
		stubDb({
			entryId: null,
			moedNames: [
				{ name: "פסח", slug: "פסח" },
				{ name: "חג חירותנו", slug: "חג-חירותנו" },
			],
		});
		const out = await resolveEntityChanges([
			{
				kind: "pedia-entry",
				uniqueName: "חג הפסח",
				oldUniqueName: "פסח",
				synonymNames: ["חג חירותנו"],
			},
		]);
		// Both the pre-rename name and the destroyed alias name map to
		// published moadim — both previews can flip.
		expect(out.tags).toEqual(
			expect.arrayContaining(["moed:פסח", "moed:חג-חירותנו"]),
		);
		expect(out.paths).toEqual(
			expect.arrayContaining(["/מועדים/פסח", "/מועדים/חג-חירותנו"]),
		);
	});

	it("leaves moed caches untouched when no pedia name is a moed name", async () => {
		stubDb({
			entryId: "e1",
			moedNames: [{ name: "פסח", slug: "פסח" }],
		});
		const out = await resolveEntityChanges([
			{ kind: "pedia-entry", uniqueName: "משה" },
		]);
		expect(out.tags.some((tag) => tag.startsWith("moed:"))).toBe(false);
		expect(out.paths.some((p) => p.startsWith("/מועדים/"))).toBe(false);
	});

	it("expires the moed preview through a pedia-entity's linked entry names", async () => {
		stubDb({
			entityEntries: ["פסח"],
			moedNames: [{ name: "פסח", slug: "פסח" }],
		});
		const out = await resolveEntityChanges([
			{ kind: "pedia-entity", entityId: "ent-1" },
		]);
		expect(out.tags).toContain("moed:פסח");
	});

	it("skips the moed-name dep while the moed schema is not deployed", async () => {
		stubDb({ entryId: "e1" });
		const inner = mockQuery.getMockImplementation();
		if (inner == null) throw new Error("stubDb must run first");
		mockQuery.mockImplementation(async (sql: string) => {
			if (/FROM tanah_moed WHERE published/.test(sql))
				throw Object.assign(new Error("no table"), {
					code: "ER_NO_SUCH_TABLE",
				});
			return inner(sql);
		});
		const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
		const out = await resolveEntityChanges([
			{ kind: "pedia-entry", uniqueName: "פסח" },
		]);
		expect(out.paths).toContain("/pedia/פסח");
		expect(out.tags.some((tag) => tag.startsWith("moed:"))).toBe(false);
		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining("Moed schema is not deployed"),
		);
		warn.mockRestore();
	});

	it("propagates a moed-name lookup failure instead of under-invalidating", async () => {
		stubDb({ entryId: "e1" });
		const inner = mockQuery.getMockImplementation();
		if (inner == null) throw new Error("stubDb must run first");
		mockQuery.mockImplementation(async (sql: string) => {
			if (/FROM tanah_moed WHERE published/.test(sql))
				throw new Error("connection lost");
			return inner(sql);
		});
		await expect(
			resolveEntityChanges([{ kind: "pedia-entry", uniqueName: "פסח" }]),
		).rejects.toThrow("connection lost");
	});

	it("coalesces repeated changes into one dependency set", async () => {
		stubDb({});
		const out = await resolveEntityChanges([
			{ kind: "article", id: 12, perekIds: [5] },
			{ kind: "article", id: 12, perekIds: [5] },
		]);
		expect(out.tags.filter((t) => t === "article:12")).toHaveLength(1);
	});

	it("falls back to collection-level invalidation on fan-out overflow", async () => {
		const uniqueNames = Array.from({ length: 2001 }, (_, i) => `e${i}`);
		const out = await resolveEntityChanges([
			{ kind: "pedia-entries", uniqueNames },
		]);
		expect(out.patterns).toEqual([{ path: "/pedia/[slug]", type: "page" }]);
		expect(out.tags).toEqual(
			expect.arrayContaining([
				"articles",
				"authors",
				"tanahpedia-entity-refs",
				"tanahpedia-mention-refs",
				// An overflowing batch must still expire every cached moed
				// read — the moed loaders are tag-keyed, paths alone cannot
				// reach them.
				"moadim",
			]),
		);
		expect(out.paths).toEqual(
			expect.arrayContaining(["/pedia", "/929/authors"]),
		);
	});

	it("ignores an entity type with no category page", async () => {
		stubDb({ entryId: null });
		const out = await resolveEntityChanges([
			{
				kind: "pedia-entry",
				uniqueName: "x",
				entityTypes: ["NOT_A_CATEGORY"],
			},
		]);
		expect(out.paths).not.toContain("/pedia/undefined");
	});

	// --- dedication resolution (#2731) -------------------------------------
	it("bounds a maximum-size batch of overlapping canonical ranges to the affected corpus", async () => {
		stubDb({});
		const out = await resolveEntityChanges([
			{
				kind: "dedication",
				id: 7,
				perekRanges: Array.from({ length: 512 }, () => ({ low: 1, high: 929 })),
			},
		]);
		expect(out.tags.filter((tag) => tag.startsWith("perek:"))).toHaveLength(
			929,
		);
		expect(out.tags.filter((tag) => tag.startsWith("sefer:"))).toHaveLength(
			Object.keys(SEFER_NAME_BY_ID).length,
		);
		expect(out.tags).toHaveLength(929 + Object.keys(SEFER_NAME_BY_ID).length);
		expect(out.paths).toHaveLength(929);
		expect(out.paths).toEqual(expect.arrayContaining(["/929/1", "/929/929"]));
		expect(out.patterns).toEqual([]);
		expect(mockQuery).not.toHaveBeenCalled();
	});

	it("revalidates both books for a dedication range crossing a sefer boundary", async () => {
		stubDb({});
		const out = await resolveEntityChanges([
			{ kind: "dedication", id: 7, perekRanges: [{ low: 50, high: 51 }] },
		]);
		expect(out.tags).toEqual([
			"perek:50:dedications",
			"perek:51:dedications",
			"sefer:1:perek-dedications",
			"sefer:2:perek-dedications",
		]);
		expect(out.paths).toEqual(
			expect.arrayContaining(["/929/1", "/929/50", "/929/51", "/929/90"]),
		);
		expect(out.paths).not.toContain("/929/91");
		expect(out.paths).toHaveLength(90);
		expect(out.urls).toEqual(out.paths);
	});

	it("expires both aggregate books when a perek dedication moves beyond the largest book", async () => {
		stubDb({});
		const out = await resolveEntityChanges([
			{ kind: "dedication", id: 7, perekRanges: [{ low: 717, high: 717 }] },
			{ kind: "dedication", id: 7, perekRanges: [{ low: 718, high: 718 }] },
		]);
		expect(out.tags).toEqual([
			"perek:717:dedications",
			"sefer:25:perek-dedications",
			"perek:718:dedications",
			"sefer:26:perek-dedications",
		]);
		expect(out.paths).toHaveLength(150 + 31);
		expect(out.paths).toEqual(
			expect.arrayContaining(["/929/568", "/929/717", "/929/718", "/929/748"]),
		);
		expect(out.paths).not.toContain("/929/567");
		expect(out.paths).not.toContain("/929/749");
		expect(out.urls).toEqual(out.paths);
		expect(out.patterns).toEqual([]);
	});

	it("preserves article and entry invalidation tags after their target rows were deleted", async () => {
		mockQuery.mockResolvedValue([]);
		const out = await resolveEntityChanges([
			{
				kind: "dedication",
				id: 7,
				articleIds: [9],
				entryIds: ["deleted-entry"],
			},
		]);
		expect(out.tags).toEqual([
			"article:9:dedications",
			"pedia-entry:deleted-entry:dedications",
		]);
		expect(out.paths).toEqual([]);
		expect(mockQuery.mock.calls.map(([, params]) => params)).toEqual([
			[9],
			["deleted-entry"],
		]);
	});

	it("propagates article and entry lookup failures so callers can retry invalidation", async () => {
		for (const scope of [{ articleIds: [9] }, { entryIds: ["entry"] }]) {
			mockQuery.mockRejectedValueOnce(new Error("database unavailable"));
			await expect(
				resolveEntityChanges([{ kind: "dedication", id: 7, ...scope }]),
			).rejects.toThrow("database unavailable");
		}
	});

	it("does not invent descendant routes for unknown ancestors", async () => {
		stubDb({});
		const out = await resolveEntityChanges([
			{
				kind: "dedication",
				id: 7,
				seferIds: [999],
				helekIds: [999],
				perekRanges: [{ low: 930, high: 930 }],
			},
		]);
		expect(out.tags).toEqual(
			expect.arrayContaining([
				"sefer:999:dedications",
				"helek:999:dedications",
				"perek:930:dedications",
			]),
		);
		expect(out.paths).toEqual(["/929/930", "/", "/bookshelf"]);
	});

	it("treats empty assignment lists and masora false as an unscoped change", async () => {
		stubDb({});
		const out = await resolveEntityChanges([
			{
				kind: "dedication",
				id: 7,
				perekRanges: [],
				seferIds: [],
				helekIds: [],
				parashaIds: [],
				articleIds: [],
				entryIds: [],
				masora: false,
			},
		]);
		expect(out.tags).toEqual([
			"dedications",
			"dedications:bookshelf",
			"masora:dedications",
		]);
		expect(out.paths).toEqual(["/", "/bookshelf"]);
		expect(mockQuery).not.toHaveBeenCalled();
	});

	it("coalesces old and new scope assignments across repeated dedication events", async () => {
		stubDb({});
		const out = await resolveEntityChanges([
			{ kind: "dedication", id: 7, parashaIds: [2, 3], masora: true },
			{ kind: "dedication", id: 7, parashaIds: [3, 4], masora: true },
		]);
		expect(out.tags).toEqual([
			"parasha:2:dedications",
			"parasha:3:dedications",
			"masora:dedications",
			"parasha:4:dedications",
		]);
		expect(out.paths).toEqual(["/parasha/2", "/parasha/3", "/parasha/4"]);
	});

	it("resolves a perek-range dedication change to its perakim", async () => {
		stubDb({});
		// Perakim 3-4 sit inside בראשית (1-50): their flat pages changed,
		// and so did the book spread of every other perek in the sefer —
		// the range also fans out to the whole sefer's /929 paths (#2731).
		const out = await resolveEntityChanges([
			{ kind: "dedication", id: 7, perekRanges: [{ low: 3, high: 4 }] },
		]);
		expect(out.tags).toEqual(
			expect.arrayContaining(["perek:3:dedications", "perek:4:dedications"]),
		);
		expect(out.paths).toEqual(
			expect.arrayContaining(["/929/1", "/929/3", "/929/4", "/929/50"]),
		);
		expect(out.paths).not.toContain("/929/51");
		expect(out.paths.filter((p) => p.startsWith("/929/"))).toHaveLength(50);
	});

	it("expires a sefer dedication across its whole perek range", async () => {
		stubDb({});
		// Sefer 1 (בראשית) spans canonical perakim 1..50 — the flat perek
		// pages render ancestor dedications in their headings, so every
		// one of them changed (#2731).
		const out = await resolveEntityChanges([
			{ kind: "dedication", id: 7, seferIds: [1] },
		]);
		expect(out.tags).toEqual(
			expect.arrayContaining(["sefer:1:dedications", "dedications:bookshelf"]),
		);
		expect(out.paths).toEqual(
			expect.arrayContaining(["/", "/bookshelf", "/929/1", "/929/50"]),
		);
		expect(out.paths).not.toContain("/929/51");
		expect(out.paths.filter((p) => p.startsWith("/929/"))).toHaveLength(50);
	});

	it("expires a helek dedication across every sefer it owns", async () => {
		stubDb({});
		// Helek 3 (כתובים) spans canonical perakim 568..929.
		const out = await resolveEntityChanges([
			{ kind: "dedication", id: 7, helekIds: [3] },
		]);
		expect(out.tags).toEqual(
			expect.arrayContaining(["helek:3:dedications", "dedications:bookshelf"]),
		);
		expect(out.paths).toEqual(
			expect.arrayContaining(["/929/568", "/929/686", "/929/929"]),
		);
		expect(out.paths).not.toContain("/929/567");
		expect(out.paths.filter((p) => p.startsWith("/929/"))).toHaveLength(
			929 - 568 + 1,
		);
	});

	it("resolves parasha, article, entry and masora dedication scopes", async () => {
		mockQuery.mockImplementation(async (sql: string) => {
			if (/FROM tanah_article/.test(sql)) return [{ id: 9, perek_id: 5 }];
			if (/FROM tanahpedia_entry/.test(sql))
				return [{ unique_name: "persons#abraham" }];
			throw new Error(`unstubbed SQL: ${sql}`);
		});
		const out = await resolveEntityChanges([
			{
				kind: "dedication",
				id: 7,
				parashaIds: [2],
				articleIds: [9],
				entryIds: ["123"],
				masora: true,
			},
		]);
		expect(out.tags).toEqual(
			expect.arrayContaining([
				"parasha:2:dedications",
				"article:9:dedications",
				"pedia-entry:123:dedications",
				"masora:dedications",
			]),
		);
		expect(out.paths).toEqual(
			expect.arrayContaining([
				"/parasha/2",
				"/929/5/9",
				"/pedia/persons%23abraham",
			]),
		);
	});

	it("expires every dedication surface on an unscoped delete", async () => {
		stubDb({});
		const out = await resolveEntityChanges([{ kind: "dedication", id: 7 }]);
		expect(out.tags).toEqual(
			expect.arrayContaining([
				"dedications",
				"dedications:bookshelf",
				"masora:dedications",
			]),
		);
	});
});

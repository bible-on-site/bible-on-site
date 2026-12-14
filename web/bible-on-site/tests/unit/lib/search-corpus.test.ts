/**
 * @jest-environment node
 */
import {
	getPasukIndex,
	getPasukTokenOffsets,
	getPerekIndex,
	referenceQuery,
	searchPerakim,
	searchPesukim,
} from "@/lib/search/corpus";
import {
	prepareQuery,
	scorePrepared,
	scorePreparedTokenRanges,
} from "@/lib/search/score";

describe("getPerekIndex", () => {
	it("indexes all 929 perakim with canonical sources", () => {
		const index = getPerekIndex();
		expect(index).toHaveLength(929);
		expect(index[0].source).toBe("בראשית א");
		expect(index[31].source).toBe("בראשית לב");
		// Sefer with an additional volume keeps its letter in the source.
		const shmuel = index.find((entry) => entry.source === "שמואל ב ה");
		expect(shmuel).toBeDefined();
	});
});

describe("referenceQuery", () => {
	it("rewrites numeric words as Hebrew letters", () => {
		expect(referenceQuery("בראשית 1")).toBe("בראשית א");
		expect(referenceQuery("שמואל ב 5")).toBe("שמואל ב ה");
	});

	it("leaves non-numeric and out-of-range words alone", () => {
		expect(referenceQuery("שלום")).toBe("שלום");
		expect(referenceQuery("930")).toBe("930");
	});
});

describe("searchPerakim", () => {
	it("finds a perek by its canonical name", () => {
		const hits = searchPerakim("בראשית א", 10);
		expect(hits[0].entry.perekId).toBe(1);
		expect(hits[0].score).toBe(110);
	});

	it("matches a numeric perek reference through letter conversion", () => {
		const hits = searchPerakim("בראשית 1", 10);
		expect(hits[0].entry.perekId).toBe(1);
	});

	it("matches perek header text", () => {
		const hits = searchPerakim("בריאת העולם", 10);
		expect(hits[0].entry.perekId).toBe(1);
	});

	it("returns nothing for an unrelated query", () => {
		expect(searchPerakim("דג צפצף לול", 10)).toHaveLength(0);
	});
});

describe("searchPesukim", () => {
	it("builds an index covering every pasuk", () => {
		const index = getPasukIndex();
		// Every perek has at least a few pesukim; the corpus holds ~23k.
		expect(index.length).toBeGreaterThan(20000);
		const first = index.find(
			(entry) => entry.perekId === 1 && entry.pasukNum === 1,
		);
		// The index keeps only what scoring needs: display text and the
		// canonical reference are re-derived per hit in the service layer.
		expect(first).toEqual({
			perekId: 1,
			pasukNum: 1,
			normalized: expect.stringMatching(/^בראשית ברא אלהים/),
		});
	});

	it("finds pesukim by unvocalized query text", () => {
		const hits = searchPesukim("בראשית ברא אלהים את השמים", 10);
		expect(hits[0].entry.perekId).toBe(1);
		expect(hits[0].entry.pasukNum).toBe(1);
		expect(hits[0].score).toBeGreaterThanOrEqual(90);
	});

	it("finds a distinctive phrase regardless of niqqud", () => {
		const hits = searchPesukim("שמע ישראל", 10);
		expect(hits.length).toBeGreaterThan(0);
		const devarim = hits.find(
			(hit) => hit.entry.perekId === 159 && hit.entry.pasukNum === 4,
		);
		expect(devarim).toBeDefined();
	});

	it("respects the limit", () => {
		const hits = searchPesukim("את", 5);
		expect(hits.length).toBeLessThanOrEqual(5);
	});

	it("keeps cached-token scores byte-identical for every pasuk", () => {
		const entries = getPasukIndex();
		const tokens = getPasukTokenOffsets();
		expect(entries).toHaveLength(23206);
		for (const query of [
			"בראשית",
			"יהוסע",
			"הושע בן נון",
			"אבינו מלכנו",
			"דג צפצף לול",
			"",
		]) {
			const prepared = prepareQuery(query);
			const expected = entries.map((entry) =>
				scorePrepared(entry.normalized, prepared),
			);
			const actual = entries.map((entry, entryIndex) =>
				scorePreparedTokenRanges(
					entry.normalized,
					tokens.tokenOffsets,
					tokens.entryTokenStarts[entryIndex],
					tokens.entryTokenCounts[entryIndex],
					prepared,
				),
			);
			expect(actual).toEqual(expected);
		}
	});
});

describe("build-time warm-up artifact", () => {
	const corpusKey = Symbol.for("bible-on-site.search-corpus");
	const derivedKey = Symbol.for("bible-on-site.warm-derived");
	// Injecting through the shared derived-data slot is the production seam:
	// warmDerived() serves whatever the verified load cached on globalThis.
	afterEach(() => {
		Reflect.deleteProperty(globalThis, corpusKey);
		Reflect.deleteProperty(globalThis, derivedKey);
		jest.resetModules();
	});

	it("serves the indexes from the verified artifact when present", async () => {
		jest.resetModules();
		Reflect.deleteProperty(globalThis, corpusKey);
		(globalThis as Record<symbol, unknown>)[derivedKey] = {
			perakim: [
				{
					perekId: 1,
					source: "artifact-source",
					header: "artifact-header",
					normalizedSource: "artifact-source",
					normalizedHeader: "artifact-header",
				},
			],
			pesukim: [
				{
					perekId: 1,
					pasukNum: 1,
					normalized: "artifact-text",
				},
			],
			recitations: [],
		};
		const corpus = await import("@/lib/search/corpus");
		expect(corpus.getPerekIndex()[0].source).toBe("artifact-source");
		expect(corpus.getPasukIndex()[0].normalized).toBe("artifact-text");
		expect(corpus.getPasukTokenOffsets().entryTokenCounts[0]).toBe(1);
	});

	it("skips empty whitespace segments in cached token spans", async () => {
		jest.resetModules();
		Reflect.deleteProperty(globalThis, corpusKey);
		(globalThis as Record<symbol, unknown>)[derivedKey] = {
			perakim: [],
			pesukim: [
				{
					perekId: 1,
					pasukNum: 1,
					normalized: "  א  ב ",
				},
			],
			recitations: [],
		};
		const corpus = await import("@/lib/search/corpus");
		const tokens = corpus.getPasukTokenOffsets();
		expect(tokens.entryTokenCounts[0]).toBe(2);
		expect(Array.from(tokens.tokenOffsets.slice(0, 4))).toEqual([2, 1, 5, 1]);
	});

	it("rejects a pasuk too long for the compact token representation", async () => {
		jest.resetModules();
		Reflect.deleteProperty(globalThis, corpusKey);
		(globalThis as Record<symbol, unknown>)[derivedKey] = {
			perakim: [],
			pesukim: [
				{
					perekId: 1,
					pasukNum: 1,
					normalized: "א".repeat(0x10000),
				},
			],
			recitations: [],
		};
		const corpus = await import("@/lib/search/corpus");
		expect(() => corpus.getPasukTokenOffsets()).toThrow(
			"exceeds the compact token range",
		);
	});

	it("falls back to live computation when no artifact is available", async () => {
		// IS_TEST_ENV makes warmDerived resolve null — the live path.
		jest.resetModules();
		Reflect.deleteProperty(globalThis, corpusKey);
		const corpus = await import("@/lib/search/corpus");
		expect(corpus.getPerekIndex()).toHaveLength(929);
		expect(corpus.getPasukIndex().length).toBeGreaterThan(20000);
	});
});

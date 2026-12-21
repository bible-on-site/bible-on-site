/**
 * @jest-environment node
 */
jest.mock("server-only", () => ({}));

jest.mock("@/lib/search/db-content", () => ({
	searchPerushNotes: jest.fn(),
	searchAuthors: jest.fn(),
	searchArticles: jest.fn(),
	searchTanahpediaEntries: jest.fn(),
	perushHitReference: jest.fn(() => 'רש"י בראשית א א'),
}));

jest.mock("@/lib/reading-metrics/service", () => {
	const actual = jest.requireActual<
		typeof import("@/lib/reading-metrics/service")
	>("@/lib/reading-metrics/service");
	return {
		...actual,
		getArticleMetrics: jest.fn(),
	};
});

// Spied (not replaced) so individual tests can force a provider failure.
jest.mock("@/lib/search/corpus", () => {
	const actual = jest.requireActual<typeof import("@/lib/search/corpus")>(
		"@/lib/search/corpus",
	);
	return {
		...actual,
		searchPerakim: jest.fn(actual.searchPerakim),
		searchPesukim: jest.fn(actual.searchPesukim),
	};
});

import { getArticleMetrics } from "@/lib/reading-metrics/service";
import { searchPerakim, searchPesukim } from "@/lib/search/corpus";
import {
	searchArticles,
	searchAuthors,
	searchPerushNotes,
	searchTanahpediaEntries,
} from "@/lib/search/db-content";
import { searchSite } from "@/lib/search/service";
import {
	isSearchQueryOverlong,
	parseSearchTypes,
} from "@/lib/search/types";

const mockNotes = searchPerushNotes as jest.MockedFunction<
	typeof searchPerushNotes
>;
const mockAuthors = searchAuthors as jest.MockedFunction<typeof searchAuthors>;
const mockArticles = searchArticles as jest.MockedFunction<
	typeof searchArticles
>;
const mockArticleMetrics = getArticleMetrics as jest.MockedFunction<
	typeof getArticleMetrics
>;
const mockTanahpedia = searchTanahpediaEntries as jest.MockedFunction<
	typeof searchTanahpediaEntries
>;
const mockPerakim = searchPerakim as jest.MockedFunction<typeof searchPerakim>;
const mockPesukim = searchPesukim as jest.MockedFunction<typeof searchPesukim>;
const actualCorpus = jest.requireActual<typeof import("@/lib/search/corpus")>(
	"@/lib/search/corpus",
);

describe("parseSearchTypes", () => {
	it("defaults to all types when the param is missing", () => {
		expect(parseSearchTypes(null)).toEqual([
			"perek",
			"pasuk",
			"perush",
			"author",
			"article",
			"tanahpedia",
		]);
		expect(parseSearchTypes(undefined)).toHaveLength(6);
	});

	it("parses csv and repeated params, dropping unknown values", () => {
		expect(parseSearchTypes("perek,pasuk")).toEqual(["perek", "pasuk"]);
		expect(parseSearchTypes(["perek", "author"])).toEqual(["perek", "author"]);
		expect(parseSearchTypes("perek,bogus")).toEqual(["perek"]);
		expect(parseSearchTypes("bogus")).toEqual([]);
	});

	it("dedupes", () => {
		expect(parseSearchTypes("perek,perek")).toEqual(["perek"]);
	});
});

describe("isSearchQueryOverlong", () => {
	it("applies the shared boundary to the trimmed input query", () => {
		expect(isSearchQueryOverlong("א".repeat(256))).toBe(false);
		expect(isSearchQueryOverlong("א".repeat(257))).toBe(true);
		expect(isSearchQueryOverlong(`  ${"א".repeat(256)}  `)).toBe(false);
	});
});

describe("searchSite", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		mockNotes.mockResolvedValue([]);
		mockAuthors.mockResolvedValue([]);
		mockArticles.mockResolvedValue([]);
		mockArticleMetrics.mockResolvedValue(new Map());
		mockTanahpedia.mockResolvedValue([]);
		mockPerakim.mockImplementation(actualCorpus.searchPerakim);
		mockPesukim.mockImplementation(actualCorpus.searchPesukim);
		jest.spyOn(console, "warn").mockImplementation(() => {});
	});

	it("lets scheduled database work start before synchronous scripture scoring", async () => {
		const events: string[] = [];
		mockNotes.mockImplementation(async () => {
			events.push("database-start");
			await Promise.resolve();
			events.push("database-ready");
			return [];
		});
		mockPerakim.mockImplementation(() => {
			events.push("scripture");
			return [];
		});
		await searchSite("בראשית", ["perek", "perush"]);
		expect(events).toEqual(["database-start", "database-ready", "scripture"]);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("returns perakim and pesukim from the bundled corpus", async () => {
		const response = await searchSite("בראשית ברא", ["perek", "pasuk"]);
		const perek = response.results.find((item) => item.type === "perek");
		expect(perek?.title).toBe("בראשית א");
		expect(perek?.href).toBe("/929/1");
		const pasuk = response.results.find((item) => item.type === "pasuk");
		expect(pasuk?.href).toBe("/929/1#pasuk-1");
		// Display title and snippet are re-derived from the corpus per hit.
		expect(pasuk?.title).toBe("בראשית א א");
		expect(pasuk?.snippetHtml).toContain("<mark>");
		expect(pasuk?.snippetHtml).toContain("בְּרֵאשִׁ֖ית");
	});

	it("normalizes the query and echoes it back", async () => {
		const response = await searchSite("  בְּרֵאשִׁית  ", ["perek"]);
		expect(response.query).toBe("בראשית");
		expect(response.results[0]?.title).toBe("בראשית א");
	});

	it("returns empty results for a blank query without calling providers", async () => {
		const response = await searchSite("---", [
			"perush",
			"author",
			"article",
			"tanahpedia",
		]);
		expect(response.results).toHaveLength(0);
		expect(mockNotes).not.toHaveBeenCalled();
		expect(mockAuthors).not.toHaveBeenCalled();
		expect(mockArticles).not.toHaveBeenCalled();
		expect(mockTanahpedia).not.toHaveBeenCalled();
	});

	it("does not truncate a query silently", async () => {
		const query = "א".repeat(257);
		const response = await searchSite(query, ["perek"]);
		expect(response.query).toBe(query);
	});

	it("rejects queries with too many terms", async () => {
		const response = await searchSite(
			Array.from({ length: 17 }, (_, i) => `מ${i}`).join(" "),
			["perek"],
		);
		expect(response.results).toHaveLength(0);
	});

	it("maps perush hits to deep links naming the note and phrase", async () => {
		mockNotes.mockResolvedValue([
			{
				score: 90,
				entry: {
					perushId: 23,
					perushName: 'רש"י',
					perekId: 1,
					pasukNum: 1,
					noteIdx: 2,
					noteContent: "טקסט",
					plain: "טקסט בראשית",
				},
			},
		]);
		const response = await searchSite("בראשית", ["perush"]);
		const perush = response.results[0];
		expect(perush.type).toBe("perush");
		// note + q land on the hit's exact fragment and in-content match (#2078).
		expect(perush.href).toBe(
			`/929/1/${encodeURIComponent('רש"י')}?pasuk=1&note=2&q=${encodeURIComponent("בראשית")}`,
		);
		expect(perush.title).toBe('רש"י בראשית א א');
	});

	it("maps author hits to author page links", async () => {
		mockAuthors.mockResolvedValue([
			{
				score: 180,
				entry: {
					id: 7,
					name: "הרב לוי",
					details: "רב ומחבר",
					slug: encodeURIComponent("הרב לוי"),
				},
			},
		]);
		const response = await searchSite("לוי", ["author"]);
		expect(response.results[0].href).toBe(
			`/929/authors/${encodeURIComponent("הרב לוי")}`,
		);
	});

	it("maps article hits to article page links with author in the title and one batched metric read", async () => {
		mockArticles.mockResolvedValue([
			{
				score: 200,
				entry: {
					id: 42,
					perekId: 1,
					name: "מאמר על בראשית",
					authorName: "הרב לוי",
					plain: "תוכן על בראשית",
				},
			},
			{
				score: 100,
				entry: {
					id: 43,
					perekId: 2,
					name: "מאמר בלי מדד",
					authorName: "הרב לוי",
					plain: "תוכן נוסף על בראשית",
				},
			},
		]);
		mockArticleMetrics.mockResolvedValue(
			new Map([[42, { wordCount: 610, estimatedSeconds: 167 }]]),
		);
		const response = await searchSite("בראשית", ["article"]);
		// `q` carries the phrase for the in-content match scroll (#2078).
		expect(response.results[0].href).toBe(
			`/929/1/42?q=${encodeURIComponent("בראשית")}`,
		);
		expect(response.results[0].title).toBe("מאמר על בראשית - הרב לוי");
		expect(mockArticleMetrics).toHaveBeenCalledTimes(1);
		expect(mockArticleMetrics).toHaveBeenCalledWith([42, 43]);
		expect(response.results[0].metric).toEqual({
			wordCount: 610,
			estimatedSeconds: 167,
		});
		expect(response.results[1].metric).toBeNull();
	});

	it("keeps article hits without estimates when the metric read fails", async () => {
		mockArticles.mockResolvedValue([
			{
				score: 200,
				entry: {
					id: 42,
					perekId: 1,
					name: "מאמר על בראשית",
					authorName: "הרב לוי",
					plain: "תוכן על בראשית",
				},
			},
		]);
		mockArticleMetrics.mockRejectedValue(new Error("metrics down"));
		const response = await searchSite("בראשית", ["article"]);
		expect(response.results).toHaveLength(1);
		expect(response.results[0].metric).toBeNull();
		expect(response.availability).toEqual([]);
	});

	it("degrades a failing DB provider and reports availability", async () => {
		mockNotes.mockRejectedValue(new Error("db down"));
		const response = await searchSite("בראשית", ["perush", "perek"]);
		expect(response.results.some((item) => item.type === "perek")).toBe(true);
		expect(response.results.some((item) => item.type === "perush")).toBe(false);
		expect(response.availability).toContain("חיפוש הפירושים אינו זמין כרגע");
	});

	it("degrades when the perek provider throws", async () => {
		mockPerakim.mockImplementation(() => {
			throw new Error("corrupt index");
		});
		const response = await searchSite("בראשית", ["perek", "pasuk"]);
		expect(response.results.some((item) => item.type === "pasuk")).toBe(true);
		expect(response.availability).toContain("חיפוש הפרקים אינו זמין כרגע");
	});

	it("degrades when the pasuk provider throws", async () => {
		mockPesukim.mockImplementation(() => {
			throw new Error("corrupt index");
		});
		const response = await searchSite("בראשית", ["perek", "pasuk"]);
		expect(response.results.some((item) => item.type === "perek")).toBe(true);
		expect(response.availability).toContain("חיפוש הפסוקים אינו זמין כרגע");
	});

	it("degrades a failing author provider, including non-Error rejections", async () => {
		mockAuthors.mockRejectedValue("plain failure");
		const response = await searchSite("לוי", ["author", "article"]);
		expect(response.availability).toContain("חיפוש הרבנים אינו זמין כרגע");
	});

	it("degrades a failing article provider", async () => {
		mockArticles.mockRejectedValue(new Error("db down"));
		const response = await searchSite("בראשית", ["article", "perek"]);
		expect(response.results.some((item) => item.type === "perek")).toBe(true);
		expect(response.availability).toContain("חיפוש המאמרים אינו זמין כרגע");
	});

	it("maps tanahpedia hits to canonical entry links", async () => {
		mockTanahpedia.mockResolvedValue([
			{
				score: 220,
				entry: {
					id: "e1",
					uniqueName: "משה-רבנו",
					title: "משה רבנו",
					plain: "מושיען של ישראל",
				},
			},
		]);
		const response = await searchSite("משה", ["tanahpedia"]);
		const entry = response.results[0];
		expect(entry.type).toBe("tanahpedia");
		expect(entry.title).toBe("משה רבנו");
		expect(entry.href).toBe(`/pedia/${encodeURIComponent("משה-רבנו")}`);
		expect(entry.snippetHtml).toContain("מושיען");
	});

	it("returns a null snippet for a contentless tanahpedia hit", async () => {
		mockTanahpedia.mockResolvedValue([
			{
				score: 220,
				entry: {
					id: "e1",
					uniqueName: "ירושלים",
					title: "ירושלים",
					plain: "",
				},
			},
		]);
		const response = await searchSite("ירושלים", ["tanahpedia"]);
		expect(response.results[0].snippetHtml).toBeNull();
		expect(response.counts.tanahpedia).toBe(1);
	});

	it("degrades a failing tanahpedia provider", async () => {
		mockTanahpedia.mockRejectedValue(new Error("db down"));
		const response = await searchSite("משה", ["tanahpedia", "perek"]);
		expect(response.results.some((item) => item.type === "perek")).toBe(true);
		expect(response.availability).toContain("חיפוש התנכפדיה אינו זמין כרגע");
	});

	it("honors the limit per type", async () => {
		const response = await searchSite("את", ["pasuk"], { limit: 3 });
		expect(response.counts.pasuk).toBeLessThanOrEqual(3);
	});

	it.each([false, true])(
		"serializes providers consistently across completion orders (failures: %s)",
		async (failures) => {
			mockPerakim.mockReturnValue([]);
			mockPesukim.mockReturnValue([]);
			async function run(reverse: boolean) {
				const release: (() => void)[] = [];
				for (const provider of [
					mockNotes,
					mockAuthors,
					mockArticles,
					mockTanahpedia,
				]) {
					provider.mockImplementationOnce(
						() =>
							new Promise<never[]>((resolve, reject) => {
								release.push(() =>
									failures ? reject(new Error("unavailable")) : resolve([]),
								);
							}),
					);
				}
				const pending = searchSite("בראשית", [
					"perush",
					"author",
					"article",
					"tanahpedia",
				]);
				for (const done of reverse ? release.toReversed() : release) {
					done();
					await Promise.resolve();
				}
				return JSON.stringify(await pending);
			}
			expect(await run(false)).toBe(await run(true));
		},
	);
});

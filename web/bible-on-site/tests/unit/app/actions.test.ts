jest.mock("../../../src/lib/articles", () => ({
	getArticleById: jest.fn(),
	getArticleHebrewDateOverride: jest.fn(),
	getArticleSummariesByPerekId: jest.fn(),
	getArticleSummariesByPerekIds: jest.fn(),
	getFurtherReadingSummariesByPerekIds: jest.fn(),
}));
jest.mock("../../../src/lib/perushim", () => ({
	getPerushNotes: jest.fn(),
	getPerushNotesBatch: jest.fn(),
	getPerushimByPerekId: jest.fn(),
	getPerushimByPerekIds: jest.fn(),
}));
jest.mock("../../../src/lib/reading-metrics", () => ({
	getArticleProgressUnits: jest.fn(),
	getPerekMetrics: jest.fn(),
	getPerekProgressUnitsBatch: jest.fn(),
	getPerushProgressUnitsBatch: jest.fn(),
	// Faithful passthrough: resolves the read, falls back on rejection —
	// the contract under test is that metric failures degrade, not reject.
	metricOrFallback: jest.fn(
		async (_label: string, fallback: unknown, read: () => Promise<unknown>) => {
			try {
				return await read();
			} catch {
				return fallback;
			}
		},
	),
}));
jest.mock("../../../src/lib/download/handlers", () => ({
	getSeferDownloadHandler: jest.fn(),
	getPageRangesDownloadHandler: jest.fn(),
}));
jest.mock("next/cache", () => ({
	unstable_cache: (fn: (...args: never[]) => unknown) => fn,
}));
jest.mock("../../../src/lib/tanahpedia/article-mention-refs", () => ({
	decorateArticleContent: jest.fn(async (article: unknown) => article),
}));
jest.mock("../../../src/lib/dedications/loaders", () => ({
	getArticleDedications: jest.fn(async () => []),
	getBookshelfDedicationLines: jest.fn(async () => ({
		byHelek: {},
		bySefer: {},
	})),
	getSeferDedications: jest.fn(async () => []),
	getSeferPerekDedicationLines: jest.fn(async () => ({})),
}));
jest.mock("../../../src/lib/seo/perek-images-data", () => ({
	getPerekImagesByChapter: jest.fn(async () => ({})),
}));
jest.mock("../../../src/lib/seo/perek-illustrations", () => ({
	selectPerekImages: jest.fn(() => ({ 1: [{ id: 7 }] })),
}));
jest.mock("../../../src/lib/tanahpedia/perek-entity-refs", () => ({
	fetchAllEntityRefs: jest.fn(async () => ({ 1: [{ entityId: "e1" }] })),
}));
jest.mock("../../../src/lib/dedications/service", () => {
	const actual = jest.requireActual<
		typeof import("../../../src/lib/dedications/service")
	>("../../../src/lib/dedications/service");
	return {
		...actual,
		seferIdByName: jest.fn(actual.seferIdByName),
	};
});

import {
	downloadPageRanges,
	downloadSefer,
	getArticleForBook,
	getArticleProgressUnitsForBook,
	getArticleSummariesForPerek,
	getNoteProgressUnitsForPerekBatch,
	getPerekSummariesBatch,
	getPerushimSummariesForPerek,
	getPerushNotesForPage,
	getPerushNotesForPerekBatch,
	getSeferPresentationData,
} from "../../../src/app/929/[number]/actions";
import {
	getArticleById,
	getArticleSummariesByPerekId,
	getArticleSummariesByPerekIds,
	getFurtherReadingSummariesByPerekIds,
} from "../../../src/lib/articles";
import {
	getArticleDedications,
	getSeferDedications,
	getSeferPerekDedicationLines,
} from "../../../src/lib/dedications/loaders";
import { seferIdByName } from "../../../src/lib/dedications/service";
import {
	getPageRangesDownloadHandler,
	getSeferDownloadHandler,
} from "../../../src/lib/download/handlers";
import {
	getPerushimByPerekId,
	getPerushimByPerekIds,
	getPerushNotes,
	getPerushNotesBatch,
} from "../../../src/lib/perushim";
import {
	getArticleProgressUnits,
	getPerekMetrics,
	getPerekProgressUnitsBatch,
	getPerushProgressUnitsBatch,
} from "../../../src/lib/reading-metrics";
import { selectPerekImages } from "../../../src/lib/seo/perek-illustrations";
import { getPerekImagesByChapter } from "../../../src/lib/seo/perek-images-data";
import { decorateArticleContent } from "../../../src/lib/tanahpedia/article-mention-refs";
import { fetchAllEntityRefs } from "../../../src/lib/tanahpedia/perek-entity-refs";

const mockGetArticleById = getArticleById as jest.MockedFunction<
	typeof getArticleById
>;
const mockGetArticleDedications = getArticleDedications as jest.MockedFunction<
	typeof getArticleDedications
>;
const mockSeferIdByName = seferIdByName as jest.MockedFunction<
	typeof seferIdByName
>;
const mockGetPerushNotes = getPerushNotes as jest.MockedFunction<
	typeof getPerushNotes
>;
const mockGetPerushimByPerekId = getPerushimByPerekId as jest.MockedFunction<
	typeof getPerushimByPerekId
>;
const mockGetPerushNotesBatch = getPerushNotesBatch as jest.MockedFunction<
	typeof getPerushNotesBatch
>;
const mockGetArticleSummariesByPerekId =
	getArticleSummariesByPerekId as jest.MockedFunction<
		typeof getArticleSummariesByPerekId
	>;
const mockGetArticleSummariesByPerekIds =
	getArticleSummariesByPerekIds as jest.MockedFunction<
		typeof getArticleSummariesByPerekIds
	>;
const mockGetFurtherReadingSummariesByPerekIds =
	getFurtherReadingSummariesByPerekIds as jest.MockedFunction<
		typeof getFurtherReadingSummariesByPerekIds
	>;
const mockGetPerushimByPerekIds = getPerushimByPerekIds as jest.MockedFunction<
	typeof getPerushimByPerekIds
>;
const mockGetSeferDownloadHandler =
	getSeferDownloadHandler as jest.MockedFunction<
		typeof getSeferDownloadHandler
	>;
const mockGetPageRangesDownloadHandler =
	getPageRangesDownloadHandler as jest.MockedFunction<
		typeof getPageRangesDownloadHandler
	>;
const mockGetArticleProgressUnits =
	getArticleProgressUnits as jest.MockedFunction<
		typeof getArticleProgressUnits
	>;
const mockGetPerekMetrics = getPerekMetrics as jest.MockedFunction<
	typeof getPerekMetrics
>;
const mockGetPerekProgressUnitsBatch =
	getPerekProgressUnitsBatch as jest.MockedFunction<
		typeof getPerekProgressUnitsBatch
	>;
const mockGetPerushProgressUnitsBatch =
	getPerushProgressUnitsBatch as jest.MockedFunction<
		typeof getPerushProgressUnitsBatch
	>;

describe("getSeferPresentationData", () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	it("loads sefer-wide book data only for the perek's sefer", async () => {
		const result = await getSeferPresentationData(1);

		expect(fetchAllEntityRefs).toHaveBeenCalledWith(
			expect.arrayContaining([1, 50]),
		);
		expect(getPerekImagesByChapter).toHaveBeenCalled();
		expect(selectPerekImages).toHaveBeenCalledWith(
			{},
			expect.arrayContaining([1, 50]),
		);
		expect(getSeferDedications).toHaveBeenCalled();
		expect(getSeferPerekDedicationLines).toHaveBeenCalled();
		expect(result.entityRefsByPerek).toEqual({ 1: [{ entityId: "e1" }] });
		expect(result.imagesByPerek).toEqual({ 1: [{ id: 7 }] });
	});

	it("rejects an out-of-range perek before querying", async () => {
		await expect(getSeferPresentationData(930)).rejects.toThrow(
			"Invalid perek id 930",
		);
		expect(fetchAllEntityRefs).not.toHaveBeenCalled();
	});

	it("uses empty dedications when the sefer has no dedication identity", async () => {
		mockSeferIdByName.mockReturnValueOnce(undefined);

		const result = await getSeferPresentationData(1);

		expect(getSeferDedications).not.toHaveBeenCalled();
		expect(getSeferPerekDedicationLines).not.toHaveBeenCalled();
		expect(result.seferDedications).toEqual([]);
		expect(result.perekDedications).toEqual({});
	});
});

describe("getArticleForBook", () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	it("returns article when found", async () => {
		const article = {
			id: 1,
			perekId: 1,
			authorId: 1,
			name: "מאמר",
			abstract: null,
			content: "<p>תוכן</p>",
			priority: 1,
			authorName: "הרב",
			authorImageUrl: "https://example.com/1.jpg",
		};
		mockGetArticleById.mockResolvedValue(article);

		const result = await getArticleForBook(1);

		expect(result).toEqual({ article, dedicationLines: [] });
		expect(mockGetArticleById).toHaveBeenCalledWith(1);
		expect(decorateArticleContent).toHaveBeenCalledWith(article);
		expect(mockGetArticleDedications).toHaveBeenCalledWith(1);
	});

	it("formats the article's own dedication scope for the in-book view (#2731)", async () => {
		mockGetArticleById.mockResolvedValue({ id: 2 } as never);
		mockGetArticleDedications.mockResolvedValue([
			{
				id: 9,
				subject: "ראובן",
				purposes: ['לע"נ'],
				expiresAt: null,
				scopes: [],
			},
		]);

		const result = await getArticleForBook(2);

		expect(result?.dedicationLines).toEqual(['לע"נ ראובן']);
	});

	it("returns null when article not found", async () => {
		mockGetArticleById.mockResolvedValue(null);

		const result = await getArticleForBook(999);

		expect(result).toBeNull();
	});
});

describe("getPerushNotesForPage", () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	it("returns notes from getPerushNotes for given perush and perek", async () => {
		const notes = [{ pasuk: 1, noteIdx: 0, noteContent: "<p>פירוש</p>" }];
		mockGetPerushNotes.mockResolvedValue(notes);

		const result = await getPerushNotesForPage(14, 1);

		expect(mockGetPerushNotes).toHaveBeenCalledWith(14, 1);
		expect(result).toEqual(notes);
	});

	it("returns empty array when getPerushNotes returns empty", async () => {
		mockGetPerushNotes.mockResolvedValue([]);

		const result = await getPerushNotesForPage(1, 999);

		expect(result).toEqual([]);
	});
});

describe("getPerushNotesForPerekBatch", () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	it("delegates to getPerushNotesBatch with perek and perush ids", async () => {
		const batch = {
			1: [{ pasuk: 3, noteIdx: 0, noteContent: "<p>x</p>" }],
		};
		mockGetPerushNotesBatch.mockResolvedValue(batch);

		const result = await getPerushNotesForPerekBatch(14, [1, 2]);

		expect(mockGetPerushNotesBatch).toHaveBeenCalledWith(14, [1, 2]);
		expect(result).toEqual(batch);
	});
});

describe("getArticleSummariesForPerek", () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	it("delegates to getArticleSummariesByPerekId", async () => {
		const summaries = [
			{
				id: 1,
				perekId: 5,
				authorId: 1,
				abstract: "abs",
				name: "art",
				priority: 1,
				authorName: "rav",
				authorImageUrl: "url",
			},
		];
		mockGetArticleSummariesByPerekId.mockResolvedValue(summaries);

		const result = await getArticleSummariesForPerek(5);

		expect(mockGetArticleSummariesByPerekId).toHaveBeenCalledWith(5);
		expect(result).toEqual(summaries);
	});
});

describe("getPerushimSummariesForPerek", () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	it("delegates to getPerushimByPerekId", async () => {
		const perushim = [
			{ id: 1, name: 'רש"י', parshanName: 'רש"י', noteCount: 10 },
		];
		mockGetPerushimByPerekId.mockResolvedValue(perushim);

		const result = await getPerushimSummariesForPerek(5);

		expect(mockGetPerushimByPerekId).toHaveBeenCalledWith(5);
		expect(result).toEqual(perushim);
	});
});

describe("getPerekSummariesBatch", () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	it("returns article and perush summaries keyed by perek id", async () => {
		const articleSummaries = new Map([
			[
				5,
				[
					{
						id: 1,
						perekId: 5,
						authorId: 1,
						abstract: "abs 5",
						name: "article 5",
						priority: 1,
						authorName: "rav 5",
						authorImageUrl: "url-5",
					},
				],
			],
			[
				6,
				[
					{
						id: 2,
						perekId: 6,
						authorId: 2,
						abstract: "abs 6",
						name: "article 6",
						priority: 2,
						authorName: "rav 6",
						authorImageUrl: "url-6",
					},
				],
			],
		]);
		const perushSummaries = new Map([
			[5, [{ id: 10, name: "Rashi 5", parshanName: "Rashi", noteCount: 3 }]],
			[6, [{ id: 11, name: "Rashi 6", parshanName: "Rashi", noteCount: 4 }]],
		]);
		mockGetArticleSummariesByPerekIds.mockResolvedValue(articleSummaries);
		// #3752: verified secondary-coverage recommendations, batched per
		// covering perek like the primary article map.
		const furtherReading = new Map([
			[
				5,
				[
					{
						id: 50,
						perekId: 12,
						authorId: 3,
						abstract: "abs far",
						name: "further 5",
						priority: 1,
						authorName: "rav far",
						authorImageUrl: "url-far",
					},
				],
			],
		]);
		mockGetFurtherReadingSummariesByPerekIds.mockResolvedValue(furtherReading);
		mockGetPerushimByPerekIds.mockResolvedValue(perushSummaries);
		const pasukUnits5 = [
			{ key: "1", wordCount: 10, cumulativeWords: 10 },
			{ key: "2", wordCount: 20, cumulativeWords: 30 },
		];
		const perekMetric6 = {
			wordCount: 40,
			estimatedSeconds: 11,
			wordsPerMinute: 220,
			calcVersion: 1,
		};
		mockGetPerekProgressUnitsBatch.mockResolvedValue(
			new Map([[5, pasukUnits5]]),
		);
		mockGetPerekMetrics.mockResolvedValue(new Map([[6, perekMetric6]]));

		const result = await getPerekSummariesBatch([5, 6]);

		expect(result).toEqual({
			"5": {
				articles: articleSummaries.get(5),
				furtherReading: furtherReading.get(5),
				perushim: perushSummaries.get(5),
				pasukUnits: pasukUnits5,
				perekMetric: null,
			},
			"6": {
				articles: articleSummaries.get(6),
				furtherReading: [],
				perushim: perushSummaries.get(6),
				pasukUnits: [],
				perekMetric: perekMetric6,
			},
		});
		expect(mockGetArticleSummariesByPerekIds).toHaveBeenCalledTimes(1);
		expect(mockGetArticleSummariesByPerekIds).toHaveBeenCalledWith([5, 6]);
		expect(mockGetFurtherReadingSummariesByPerekIds).toHaveBeenCalledTimes(1);
		expect(mockGetFurtherReadingSummariesByPerekIds).toHaveBeenCalledWith([
			5, 6,
		]);
		expect(mockGetPerushimByPerekIds).toHaveBeenCalledTimes(1);
		expect(mockGetPerushimByPerekIds).toHaveBeenCalledWith([5, 6]);
		expect(mockGetPerekProgressUnitsBatch).toHaveBeenCalledWith([5, 6]);
		expect(mockGetPerekMetrics).toHaveBeenCalledWith([5, 6]);
	});

	it("defaults to empty summaries for perakim absent from the grouped maps", async () => {
		mockGetArticleSummariesByPerekIds.mockResolvedValue(new Map());
		mockGetFurtherReadingSummariesByPerekIds.mockResolvedValue(new Map());
		mockGetPerushimByPerekIds.mockResolvedValue(new Map());
		mockGetPerekProgressUnitsBatch.mockResolvedValue(new Map());
		mockGetPerekMetrics.mockResolvedValue(new Map());

		const result = await getPerekSummariesBatch([5]);

		expect(result["5"]).toEqual({
			articles: [],
			furtherReading: [],
			perushim: [],
			pasukUnits: [],
			perekMetric: null,
		});
	});
});

describe("getArticleProgressUnitsForBook", () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	it("delegates to getArticleProgressUnits", async () => {
		const units = [{ key: null, wordCount: 12, cumulativeWords: 12 }];
		mockGetArticleProgressUnits.mockResolvedValue(units);

		const result = await getArticleProgressUnitsForBook(42);

		expect(mockGetArticleProgressUnits).toHaveBeenCalledWith(42);
		expect(result).toEqual(units);
	});
});

describe("getNoteProgressUnitsForPerekBatch", () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	it("returns the stored note units keyed by perush id", async () => {
		const units = [{ key: "3:1", wordCount: 7, cumulativeWords: 7 }];
		mockGetPerushProgressUnitsBatch.mockResolvedValue(
			new Map([
				[10, units],
				[11, []],
			]),
		);

		const result = await getNoteProgressUnitsForPerekBatch(5, [10, 11]);

		expect(mockGetPerushProgressUnitsBatch).toHaveBeenCalledWith(5, [10, 11]);
		expect(result).toEqual({ "10": units, "11": [] });
	});
});

describe("downloadSefer", () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	it('returns { error: "not_implemented" } when no handler set', async () => {
		mockGetSeferDownloadHandler.mockReturnValue(null);

		const result = await downloadSefer({
			seferName: "בראשית",
			perekIds: [1],
		});

		expect(result).toEqual({ error: "not_implemented" });
	});

	it("returns { ext, data } with base64 data when handler returns [ext, Uint8Array]", async () => {
		const bin = new Uint8Array([1, 2, 3]);
		const ctx = { seferName: "בראשית", perekIds: [1, 2] };
		const handler = jest.fn(
			async (): Promise<[string, Uint8Array]> => ["pdf", bin],
		);
		mockGetSeferDownloadHandler.mockReturnValue(handler);

		const result = await downloadSefer(ctx);

		expect(handler).toHaveBeenCalledWith(ctx);
		expect(result).toEqual({
			ext: "pdf",
			data: Buffer.from(bin).toString("base64"),
		});
	});

	it('returns { error: "service_unavailable" } when handler throws', async () => {
		const consoleSpy = jest
			.spyOn(console, "error")
			.mockImplementation(() => {});
		mockGetSeferDownloadHandler.mockReturnValue((() => {
			throw new Error("binary not found");
		}) as unknown as ReturnType<typeof getSeferDownloadHandler>);

		const result = await downloadSefer({
			seferName: "בראשית",
			perekIds: [1],
		});

		expect(result).toEqual({ error: "service_unavailable" });
		expect(consoleSpy).toHaveBeenCalledWith(
			"Sefer download failed:",
			expect.any(Error),
		);
		consoleSpy.mockRestore();
	});
});

describe("download failures with an actionable reason", () => {
	it("passes an ExportError message to the reader for both download modes", async () => {
		const { ExportError } = await import("@/lib/download/export-error");
		const consoleSpy = jest
			.spyOn(console, "error")
			.mockImplementation(() => {});
		const failing = (async () => {
			throw new ExportError("לא ניתן היה לטעון את האיור");
		}) as never;
		mockGetSeferDownloadHandler.mockReturnValue(failing);
		mockGetPageRangesDownloadHandler.mockReturnValue(failing);
		const expected = {
			error: "service_unavailable",
			message: "לא ניתן היה לטעון את האיור",
		};
		expect(await downloadSefer({ seferName: "בראשית", perekIds: [1] })).toEqual(
			expected,
		);
		expect(await downloadPageRanges([1], [], { seferName: "בראשית" })).toEqual(
			expected,
		);
		consoleSpy.mockRestore();
	});
});

describe("downloadPageRanges", () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	it('returns { error: "not_implemented" } when no handler set', async () => {
		mockGetPageRangesDownloadHandler.mockReturnValue(null);

		const result = await downloadPageRanges(
			[1, 2],
			[{ pageIndex: 1, semanticName: "1", title: "test" }],
		);

		expect(result).toEqual({ error: "not_implemented" });
	});

	it("returns { ext, data } with base64 data when handler returns [ext, Uint8Array]", async () => {
		const bin = new Uint8Array([1, 2, 3]);
		mockGetPageRangesDownloadHandler.mockReturnValue((async () => [
			"pdf",
			bin,
		]) as ReturnType<typeof getPageRangesDownloadHandler>);

		const result = await downloadPageRanges(
			[1, 3],
			[{ pageIndex: 1, semanticName: "א", title: "פרק א" }],
			{ seferName: "בראשית" },
		);

		expect(result).toEqual({
			ext: "pdf",
			data: Buffer.from(bin).toString("base64"),
		});
	});

	it('returns { error: "service_unavailable" } when handler throws', async () => {
		const consoleSpy = jest
			.spyOn(console, "error")
			.mockImplementation(() => {});
		mockGetPageRangesDownloadHandler.mockReturnValue((() => {
			throw new Error("binary crashed");
		}) as unknown as ReturnType<typeof getPageRangesDownloadHandler>);

		const result = await downloadPageRanges(
			[1],
			[{ pageIndex: 0, semanticName: "א", title: "פרק א" }],
			{ seferName: "בראשית" },
		);

		expect(result).toEqual({ error: "service_unavailable" });
		expect(consoleSpy).toHaveBeenCalledWith(
			"Page-ranges download failed:",
			expect.any(Error),
		);
		consoleSpy.mockRestore();
	});
});

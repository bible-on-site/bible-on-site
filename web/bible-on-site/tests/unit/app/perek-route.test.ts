/** Focused regression coverage for the flat perek route's data-read scheduling. */

jest.mock("next/cache", () => ({
	unstable_cache: (fn: (...args: never[]) => unknown) => fn,
}));

jest.mock("@/lib/recitation-loader", () => ({
	loadRecitation: jest.fn(() => null),
}));

jest.mock("../../../src/data/perek-dto", () => ({
	getAdjacentPereks: jest.fn(() => ({ prev: null, next: null })),
	getPerekByPerekId: jest.fn(),
}));

jest.mock("../../../src/data/sefer-dto", () => ({
	getPerekIdsForSefer: jest.fn(),
	getSeferByName: jest.fn(),
}));

jest.mock("../../../src/lib/articles", () => ({
	getArticleSummariesByPerekId: jest.fn(),
	getFurtherReadingSummariesByPerekId: jest.fn(),
}));

jest.mock("../../../src/lib/perushim", () => ({
	getPerushimByPerekId: jest.fn(),
}));

jest.mock("../../../src/lib/reading-metrics", () => ({
	getPerekMetric: jest.fn(),
	getPerekProgressUnits: jest.fn(),
	metricOrFallback: async (
		_label: string,
		fallback: unknown,
		read: () => Promise<unknown>,
	) => {
		try {
			return await read();
		} catch {
			return fallback;
		}
	},
}));

jest.mock("../../../src/lib/dedications/loaders", () => ({
	getPerekDedications: jest.fn(),
}));

jest.mock("../../../src/lib/seo/core-jsonld", () => ({
	buildPerekGraph: jest.fn(() => ({})),
}));

jest.mock("../../../src/lib/seo/perek-images-data", () => ({
	getPerekImagesByChapter: jest.fn(),
}));

jest.mock("../../../src/lib/tanahpedia/perek-entity-refs", () => ({
	fetchAllEntityRefs: jest.fn(),
}));

jest.mock("@/app/components/ReadingProgress", () => ({
	ReadingProgress: () => null,
}));

jest.mock("@/app/components/ReadingTime", () => ({
	ReadingTime: () => null,
}));

jest.mock("../../../src/app/components/JsonLd", () => ({
	JsonLd: () => null,
}));

jest.mock("../../../src/app/components/dedications/DedicationLines", () => ({
	DedicationLines: () => null,
	dedicationLines: () => [],
}));

jest.mock("../../../src/app/929/[number]/components/Breadcrumb", () => ({
	__esModule: true,
	default: () => null,
}));

jest.mock("../../../src/app/929/[number]/components/PerekHeading", () => ({
	PerekHeading: () => null,
}));

jest.mock("../../../src/app/929/[number]/components/PerekIntro", () => ({
	PerekIntro: () => null,
}));

jest.mock("../../../src/app/929/[number]/components/PerekNav", () => ({
	PerekNav: () => null,
}));

jest.mock("../../../src/app/929/[number]/components/PerekRelatedSections", () => ({
	PerekRelatedSections: () => null,
}));

jest.mock("../../../src/app/929/[number]/components/PerekSeferComposite", () => ({
	PerekSeferComposite: () => null,
}));

jest.mock("../../../src/app/929/[number]/components/PerekText", () => ({
	PerekText: () => null,
}));

import PerekPage from "../../../src/app/929/[number]/page";
import type { PerekObj } from "../../../src/data/perek-dto";
import {
	getAdjacentPereks,
	getPerekByPerekId,
} from "../../../src/data/perek-dto";
import {
	getPerekIdsForSefer,
	getSeferByName,
} from "../../../src/data/sefer-dto";
import {
	getArticleSummariesByPerekId,
	getFurtherReadingSummariesByPerekId,
} from "../../../src/lib/articles";
import { getPerekDedications } from "../../../src/lib/dedications/loaders";
import { getPerushimByPerekId } from "../../../src/lib/perushim";
import {
	getPerekMetric,
	getPerekProgressUnits,
} from "../../../src/lib/reading-metrics";
import { getPerekImagesByChapter } from "../../../src/lib/seo/perek-images-data";
import { fetchAllEntityRefs } from "../../../src/lib/tanahpedia/perek-entity-refs";

const mockGetAdjacentPereks = getAdjacentPereks as jest.MockedFunction<
	typeof getAdjacentPereks
>;
const mockGetPerekByPerekId = getPerekByPerekId as jest.MockedFunction<
	typeof getPerekByPerekId
>;
const mockGetPerekIdsForSefer = getPerekIdsForSefer as jest.MockedFunction<
	typeof getPerekIdsForSefer
>;
const mockGetSeferByName = getSeferByName as jest.MockedFunction<
	typeof getSeferByName
>;
const mockGetArticleSummaries =
	getArticleSummariesByPerekId as jest.MockedFunction<
		typeof getArticleSummariesByPerekId
	>;
const mockGetFurtherReading =
	getFurtherReadingSummariesByPerekId as jest.MockedFunction<
		typeof getFurtherReadingSummariesByPerekId
	>;
const mockGetPerushimByPerekId = getPerushimByPerekId as jest.MockedFunction<
	typeof getPerushimByPerekId
>;
const mockGetPerekMetric = getPerekMetric as jest.MockedFunction<
	typeof getPerekMetric
>;
const mockGetPerekProgressUnits =
	getPerekProgressUnits as jest.MockedFunction<
		typeof getPerekProgressUnits
	>;
const mockGetPerekDedications = getPerekDedications as jest.MockedFunction<
	typeof getPerekDedications
>;
const mockGetPerekImagesByChapter =
	getPerekImagesByChapter as jest.MockedFunction<
		typeof getPerekImagesByChapter
	>;
const mockFetchAllEntityRefs = fetchAllEntityRefs as jest.MockedFunction<
	typeof fetchAllEntityRefs
>;

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((resolvePromise) => {
		resolve = resolvePromise;
	});
	return { promise, resolve };
}

const perekObj: PerekObj = {
	perekId: 5,
	perekHeb: "ה",
	header: "בראשית ה",
	pesukim: [],
	helek: "תורה",
	sefer: "בראשית",
	source: "בראשית ה",
};

describe("929/[number] page", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		mockGetPerekByPerekId.mockReturnValue(perekObj);
		mockGetSeferByName.mockReturnValue({
			name: "בראשית",
			helek: "תורה",
			pesukimCount: 1,
			perekFrom: 5,
			perekTo: 5,
			tanachUsName: "Genesis",
			perakim: [],
		});
		mockGetPerekIdsForSefer.mockReturnValue([5]);
		mockGetAdjacentPereks.mockReturnValue({ prev: null, next: null });
	});

	it("starts independent cache and database reads before awaiting them", async () => {
		const articlesGate = deferred<
			Awaited<ReturnType<typeof getArticleSummariesByPerekId>>
		>();
		const furtherGate = deferred<
			Awaited<ReturnType<typeof getFurtherReadingSummariesByPerekId>>
		>();
		const perushimGate = deferred<
			Awaited<ReturnType<typeof getPerushimByPerekId>>
		>();
		const metricGate = deferred<Awaited<ReturnType<typeof getPerekMetric>>>();
		const progressGate = deferred<
			Awaited<ReturnType<typeof getPerekProgressUnits>>
		>();
		const entityRefsGate = deferred<
			Awaited<ReturnType<typeof fetchAllEntityRefs>>
		>();
		const imagesGate = deferred<
			Awaited<ReturnType<typeof getPerekImagesByChapter>>
		>();
		const dedicationsGate = deferred<
			Awaited<ReturnType<typeof getPerekDedications>>
		>();
		mockGetArticleSummaries.mockReturnValue(articlesGate.promise);
		mockGetFurtherReading.mockReturnValue(furtherGate.promise);
		mockGetPerushimByPerekId.mockReturnValue(perushimGate.promise);
		mockGetPerekMetric.mockReturnValue(metricGate.promise);
		mockGetPerekProgressUnits.mockReturnValue(progressGate.promise);
		mockFetchAllEntityRefs.mockReturnValue(entityRefsGate.promise);
		mockGetPerekImagesByChapter.mockReturnValue(imagesGate.promise);
		mockGetPerekDedications.mockReturnValue(dedicationsGate.promise);

		const pagePromise = PerekPage({
			params: Promise.resolve({ number: "5" }),
		});
		await Promise.resolve();

		expect(mockGetArticleSummaries).toHaveBeenCalledWith(5);
		expect(mockGetFurtherReading).toHaveBeenCalledWith(5);
		expect(mockGetPerushimByPerekId).toHaveBeenCalledWith(5);
		expect(mockGetPerekMetric).toHaveBeenCalledWith(5);
		expect(mockGetPerekProgressUnits).toHaveBeenCalledWith(5);
		expect(mockFetchAllEntityRefs).toHaveBeenCalledWith([5]);
		expect(mockGetPerekImagesByChapter).toHaveBeenCalledWith();
		expect(mockGetPerekDedications).toHaveBeenCalledWith(5);

		articlesGate.resolve([]);
		furtherGate.resolve([]);
		perushimGate.resolve([]);
		metricGate.resolve(null);
		progressGate.resolve([]);
		entityRefsGate.resolve({});
		imagesGate.resolve({});
		dedicationsGate.resolve([]);
		await pagePromise;
	});
});

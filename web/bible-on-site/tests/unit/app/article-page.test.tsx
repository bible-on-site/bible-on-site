/**
 * Tests for [number]/[slug]/page.tsx exported functions:
 * generateStaticParams, generateMetadata, ArticlePage.
 */

jest.mock("../../../src/lib/perushim", () => ({
	getPerushimByPerekId: jest.fn(),
	getPerushDetail: jest.fn(),
	getAllPerushPerekNamePairs: jest.fn(),
}));

jest.mock("../../../src/app/929/[number]/components/PerushimSection", () => ({
	PerushimSection: () => <div data-testid="perushim-section" />,
}));

jest.mock("next/cache", () => ({
	unstable_cache: (fn: (...args: never[]) => unknown) => fn,
}));

jest.mock("../../../src/lib/reading-metrics", () => ({
	...jest.requireActual("../../../src/lib/reading-metrics"),
	getArticleProgressUnits: jest.fn(),
	getPerekMetric: jest.fn(),
	getPerekProgressUnits: jest.fn(),
	getPerushProgressUnits: jest.fn(),
}));

jest.mock("../../../src/lib/seo/perek-images-data", () => ({
	getPerekImagesByChapter: jest.fn(async () => ({})),
}));

jest.mock("../../../src/lib/tanahpedia/perek-entity-refs", () => ({
	fetchAllEntityRefs: jest.fn(async () => ({})),
}));

// Decoration wiring is covered by article-mention-refs.test.ts; here the
// page only needs the stored content to pass through.
jest.mock("../../../src/lib/tanahpedia/article-mention-refs", () => ({
	decorateArticleContent: jest.fn(async (article: unknown) => article),
}));

jest.mock("next/navigation", () => ({
	notFound: jest.fn(() => {
		throw new Error("NEXT_NOT_FOUND");
	}),
}));

jest.mock("next/image", () => ({
	__esModule: true,
	default: (props: Record<string, unknown>) => (
		<span data-testid="mock-image" data-alt={props.alt as string} />
	),
}));

jest.mock("next/link", () => ({
	__esModule: true,
	default: ({
		children,
		href,
	}: {
		children: React.ReactNode;
		href: string;
	}) => <a href={href}>{children}</a>,
}));

jest.mock("../../../src/lib/articles", () => ({
	getArticleById: jest.fn(),
	getArticleSummariesByPerekId: jest.fn(),
	getFurtherReadingSummariesByPerekId: jest.fn(),
	getAllArticlePerekIdPairs: jest.fn(),
}));

jest.mock("../../../src/lib/authors", () => ({
	authorNameToSlug: jest.fn((name: string) => encodeURIComponent(name)),
}));

jest.mock("../../../src/data/perek-dto", () => ({
	getPerekByPerekId: jest.fn(),
}));

jest.mock("../../../src/data/sefer-dto", () => ({
	getSeferByName: jest.fn(),
	getPerekIdsForSefer: jest.fn(),
}));

jest.mock("../../../src/data/db/tanah-view-types", () => ({
	isQriDifferentThanKtiv: jest.fn(
		(segment: { ktivOffset?: number }) => segment.ktivOffset !== undefined,
	),
}));

jest.mock(
	"../../../src/app/929/[number]/components/DailyArticlesSection",
	() => ({
		DailyArticlesSection: () => <div data-testid="articles-section" />,
	}),
);

jest.mock("../../../src/app/929/[number]/components/Breadcrumb", () => ({
	__esModule: true,
	default: () => <div data-testid="breadcrumb" />,
}));

jest.mock("../../../src/app/929/[number]/components/SeferComposite", () => ({
	__esModule: true,
	default: (props: Record<string, unknown>) => (
		<div
			data-testid="sefer-composite"
			data-initial-slug={(props.initialSlug as string) || ""}
		/>
	),
}));

jest.mock("../../../src/app/929/[number]/[slug]/ScrollToArticle", () => ({
	ScrollToSlug: () => null,
}));

jest.mock("../../../src/app/929/[number]/[slug]/ScrollToArticleMatch", () => ({
	ScrollToArticleMatch: () => null,
}));

jest.mock("../../../src/app/929/[number]/[slug]/ScrollToPerushPasuk", () => ({
	ScrollToPerushPasukNote: () => null,
}));

jest.mock("../../../src/app/929/[number]/components/ScrollToPasuk", () => ({
	ScrollToPasuk: () => null,
}));

jest.mock("../../../src/app/929/[number]/components/Ptuha", () => ({
	Ptuah: () => <span data-testid="ptuha" />,
}));

jest.mock("../../../src/app/929/[number]/components/Stuma", () => ({
	Stuma: () => <span data-testid="stuma" />,
}));

import { render, screen, within } from "@testing-library/react";
import DOMPurify from "isomorphic-dompurify";
import ArticlePage, {
	generateMetadata,
	generateStaticParams,
} from "../../../src/app/929/[number]/[slug]/page";
import type { Perek, Timeframe } from "../../../src/data/db/tanah-view-types";
import type { PerekObj } from "../../../src/data/perek-dto";
import { getPerekByPerekId } from "../../../src/data/perek-dto";
import {
	getPerekIdsForSefer,
	getSeferByName,
} from "../../../src/data/sefer-dto";
import {
	getAllArticlePerekIdPairs,
	getArticleById,
	getArticleSummariesByPerekId,
	getFurtherReadingSummariesByPerekId,
} from "../../../src/lib/articles";
import {
	getAllPerushPerekNamePairs,
	getPerushDetail,
	getPerushimByPerekId,
} from "../../../src/lib/perushim";
import {
	getArticleProgressUnits,
	getPerekMetric,
	getPerekProgressUnits,
	getPerushProgressUnits,
} from "../../../src/lib/reading-metrics";
import { SITE_ORIGIN } from "../../../src/lib/seo/jsonld";
import { NOT_FOUND_METADATA } from "../../../src/lib/seo/missing-page";
import type { PerekIllustration } from "../../../src/lib/seo/perek-illustrations";
import { getPerekImagesByChapter } from "../../../src/lib/seo/perek-images-data";
import { fetchAllEntityRefs } from "../../../src/lib/tanahpedia/perek-entity-refs";

const mockGetArticleById = getArticleById as jest.MockedFunction<
	typeof getArticleById
>;
const mockGetArticlesByPerekId =
	getArticleSummariesByPerekId as jest.MockedFunction<
		typeof getArticleSummariesByPerekId
	>;
const mockGetFurtherReading =
	getFurtherReadingSummariesByPerekId as jest.MockedFunction<
		typeof getFurtherReadingSummariesByPerekId
	>;
const mockGetPerekByPerekId = getPerekByPerekId as jest.MockedFunction<
	typeof getPerekByPerekId
>;
const mockGetSeferByName = getSeferByName as jest.MockedFunction<
	typeof getSeferByName
>;
const mockGetPerekIdsForSefer = getPerekIdsForSefer as jest.MockedFunction<
	typeof getPerekIdsForSefer
>;
const mockGetPerushimByPerekId = getPerushimByPerekId as jest.MockedFunction<
	typeof getPerushimByPerekId
>;
const mockGetPerushDetail = getPerushDetail as jest.MockedFunction<
	typeof getPerushDetail
>;
const mockGetAllArticlePerekIdPairs =
	getAllArticlePerekIdPairs as jest.MockedFunction<
		typeof getAllArticlePerekIdPairs
	>;
const mockGetAllPerushPerekNamePairs =
	getAllPerushPerekNamePairs as jest.MockedFunction<
		typeof getAllPerushPerekNamePairs
	>;
const mockGetPerekImagesByChapter =
	getPerekImagesByChapter as jest.MockedFunction<
		typeof getPerekImagesByChapter
	>;
const mockFetchAllEntityRefs = fetchAllEntityRefs as jest.MockedFunction<
	typeof fetchAllEntityRefs
>;
const mockGetArticleProgressUnits =
	getArticleProgressUnits as jest.MockedFunction<
		typeof getArticleProgressUnits
	>;
const mockGetPerekMetric = getPerekMetric as jest.MockedFunction<
	typeof getPerekMetric
>;
const mockGetPerekProgressUnits =
	getPerekProgressUnits as jest.MockedFunction<
		typeof getPerekProgressUnits
	>;
const mockGetPerushProgressUnits =
	getPerushProgressUnits as jest.MockedFunction<
		typeof getPerushProgressUnits
	>;

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((resolvePromise) => {
		resolve = resolvePromise;
	});
	return { promise, resolve };
}

const sampleIllustration: PerekIllustration = {
	id: 7,
	src: "https://cdn.example.com/ill-display.jpg",
	width: 800,
	height: 600,
	avifSrcSet: "",
	socialSrc: "https://cdn.example.com/ill-social.jpg",
	socialWidth: 1200,
	socialHeight: 630,
	alt: "איור לפרק",
	caption: "איור",
	captionMarkdown: null,
	verseRanges: [],
	description: null,
	credit: null,
};

const sampleArticle = {
	id: 42,
	perekId: 5,
	authorId: 1,
	name: "מאמר לדוגמא",
	authorName: "הרב ישראל",
	authorImageUrl: "https://example.com/1.jpg",
	abstract: "תקציר המאמר",
	content: "<p>תוכן המאמר</p>",
	priority: 1,
};

const sampleArticleSummary = {
	id: 42,
	perekId: 5,
	authorId: 1,
	name: "מאמר לדוגמא",
	authorName: "הרב ישראל",
	authorImageUrl: "https://example.com/1.jpg",
	abstract: "תקציר המאמר",
	priority: 1,
};

const recordingTimeFrame: Timeframe = {
	from: "00:00:00",
	to: "00:00:00",
};

describe("[slug] page", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		mockGetPerekImagesByChapter.mockResolvedValue({});
		mockGetArticleProgressUnits.mockResolvedValue([]);
		mockGetPerekMetric.mockResolvedValue(null);
		mockGetPerekProgressUnits.mockResolvedValue([]);
		mockGetPerushProgressUnits.mockResolvedValue([]);
	});

	describe("generateStaticParams", () => {
		it("returns article and perush slugs for the given perek", async () => {
			mockGetAllArticlePerekIdPairs.mockResolvedValue([
				{ articleId: 42, perekId: 5 },
				{ articleId: 43, perekId: 5 },
				{ articleId: 100, perekId: 6 },
			]);
			mockGetAllPerushPerekNamePairs.mockResolvedValue([
				{ perekId: 5, perushName: 'רש"י' },
				{ perekId: 6, perushName: 'רמב"ן' },
			]);

			const result = await generateStaticParams({
				params: { number: "5" },
			});

			expect(result).toEqual([
				{ slug: "42" },
				{ slug: "43" },
				{ slug: encodeURIComponent('רש"י') },
			]);
		});
	});

	describe("generateMetadata", () => {
		it("returns article title and description when found", async () => {
			mockGetArticleById.mockResolvedValue(sampleArticle);

			const result = await generateMetadata({
				params: Promise.resolve({ number: "5", slug: "42" }),
			});

			expect(result.title).toBe('מאמר לדוגמא | הרב ישראל | תנ"ך על הפרק');
			expect(result.description).toBe("תקציר המאמר");
			expect(result.alternates).toEqual({
				canonical: "/929/5/42",
			});
			expect(result.openGraph).toEqual(
				expect.objectContaining({
					title: 'מאמר לדוגמא | הרב ישראל | תנ"ך על הפרק',
					description: "תקציר המאמר",
					url: `${SITE_ORIGIN}/929/5/42`,
					siteName: 'תנ"ך על הפרק',
					locale: "he_IL",
					type: "article",
					// OGP requires article:author to be a profile URL.
					authors: [
						`${SITE_ORIGIN}/929/authors/${encodeURIComponent("הרב ישראל")}`,
					],
					images: [
						expect.objectContaining({
							url: "https://example.com/1.jpg",
							alt: "הרב ישראל",
							type: "image/jpeg",
						}),
					],
				}),
			);
		});

		it.each([
			["authors/caricatures/v2/high-res/1.png", "image/png"],
			[
				"authors/high-res/1.jpg?v=0123456789abcdef0123456789abcdef",
				"image/jpeg",
			],
		])("uses the actual portrait MIME type for %s", async (key, type) => {
			const imageUrl = `https://example.com/${key}`;
			mockGetArticleById.mockResolvedValue({
				...sampleArticle,
				authorImageUrl: imageUrl,
			});

			const result = await generateMetadata({
				params: Promise.resolve({ number: "5", slug: "42" }),
			});

			expect(result.openGraph?.images).toEqual([
				expect.objectContaining({ url: imageUrl, type }),
			]);
		});

		it("uses content stripped of HTML when abstract is empty", async () => {
			mockGetArticleById.mockResolvedValue({
				...sampleArticle,
				abstract: null,
			});

			const result = await generateMetadata({
				params: Promise.resolve({ number: "5", slug: "42" }),
			});

			expect(result.description).toBe("תוכן המאמר");
		});

		it("strips nested/incomplete HTML tags safely", async () => {
			mockGetArticleById.mockResolvedValue({
				...sampleArticle,
				abstract: null,
				content: "<p>before<scr<script>ipt>alert(1)</script>after</p>",
			});

			const result = await generateMetadata({
				params: Promise.resolve({ number: "5", slug: "42" }),
			});

			expect(result.description).not.toContain("<");
			expect(result.description).not.toContain("script");
		});

		it("falls back to author name when no abstract or content", async () => {
			mockGetArticleById.mockResolvedValue({
				...sampleArticle,
				abstract: null,
				content: null,
			});

			const result = await generateMetadata({
				params: Promise.resolve({ number: "5", slug: "42" }),
			});

			expect(result.description).toBe("מאמר מאת הרב ישראל");
		});

		it("returns not-found metadata when article is missing", async () => {
			mockGetArticleById.mockResolvedValue(null);

			const result = await generateMetadata({
				params: Promise.resolve({ number: "5", slug: "999" }),
			});

			expect(result).toEqual(NOT_FOUND_METADATA);
		});

		it("returns perush metadata when slug is non-numeric (perush name)", async () => {
			const perek: PerekObj & Perek = {
				perekId: 5,
				perekHeb: "ה",
				header: "בראשית ה",
				date: [],
				star_rise: [],
				helek: "תורה",
				sefer: "בראשית",
				source: "mechon-mamre",
				pesukim: [
					{
						segments: [
							{
								type: "qri" as const,
								value: "בראשית",
								recordingTimeFrame,
								ktivOffset: undefined,
							},
						],
					},
				],
			};
			mockGetPerushimByPerekId.mockResolvedValue([
				{ id: 1, name: 'רש"י', parshanName: 'רש"י', noteCount: 10 },
			]);
			mockGetPerekByPerekId.mockReturnValue(perek);
			mockGetSeferByName.mockReturnValue({
				name: "בראשית",
				helek: "תורה",
				pesukimCount: 1,
				perekFrom: 5,
				perekTo: 5,
				tanachUsName: "Genesis",
				perakim: [perek],
			});

			const result = await generateMetadata({
				params: Promise.resolve({ number: "5", slug: 'רש"י' }),
			});

			expect(result.title).toContain('רש"י');
			expect(result.title).toContain('תנ"ך על הפרק');
			expect(result.openGraph?.siteName).toBe('תנ"ך על הפרק');
			expect(result.alternates?.canonical).toBe(
				`/929/5/${encodeURIComponent('רש"י')}`,
			);
			expect(result.openGraph?.url).toBe(
				`${SITE_ORIGIN}/929/5/${encodeURIComponent('רש"י')}`,
			);
			// No perush detail mocked → templated fallback description
			expect(result.description).toContain("פירוש");
		});

		it("derives perush description from note content", async () => {
			const perek = {
				perekId: 5,
				perekHeb: "ה",
				header: "בראשית ה",
				date: [],
				star_rise: [],
				helek: "תורה",
				sefer: "בראשית",
				source: "בראשית ה",
				pesukim: [],
			} as unknown as PerekObj & Perek;
			mockGetPerushimByPerekId.mockResolvedValue([
				{ id: 1, name: 'רש"י', parshanName: 'רש"י', noteCount: 10 },
			]);
			mockGetPerekByPerekId.mockReturnValue(perek);
			mockGetSeferByName.mockReturnValue({
				name: "בראשית",
				helek: "תורה",
				pesukimCount: 1,
				perekFrom: 5,
				perekTo: 5,
				tanachUsName: "Genesis",
				perakim: [perek],
			});
			mockGetPerushDetail.mockResolvedValue({
				id: 1,
				parshanId: 1,
				name: 'רש"י',
				parshanName: 'רש"י',
				notes: [
					{
						pasuk: 1,
						noteIdx: 0,
						noteContent: "<p>בבקשה ורצון&quot;.</p>",
					},
				],
			});

			const result = await generateMetadata({
				params: Promise.resolve({ number: "5", slug: 'רש"י' }),
			});

			expect(result.description).toContain("בבקשה ורצון");
			expect(result.description).not.toContain("<");
			expect((result.openGraph as { type?: string } | null)?.type).toBe(
				"article",
			);
			// Parshanim have no public profile URL — OGP requires author to be
			// a URL, so the perush page emits no article:author at all.
			expect(
				(result.openGraph as { authors?: string[] } | null)?.authors,
			).toBeUndefined();
		});

		it("returns not-found metadata when perush name not found", async () => {
			mockGetPerushimByPerekId.mockResolvedValue([]);

			const result = await generateMetadata({
				params: Promise.resolve({ number: "5", slug: "unknown" }),
			});

			expect(result).toEqual(NOT_FOUND_METADATA);
		});

		it("prefers the perek illustration over the author portrait and emits the sefer section", async () => {
			mockGetArticleById.mockResolvedValue(sampleArticle);
			mockGetPerekByPerekId.mockReturnValue({
				sefer: "בראשית",
			} as unknown as PerekObj & Perek);
			mockGetPerekImagesByChapter.mockResolvedValue({
				5: [sampleIllustration],
			});

			const result = await generateMetadata({
				params: Promise.resolve({ number: "5", slug: "42" }),
			});

			expect(result.openGraph?.images).toEqual([
				expect.objectContaining({
					url: "https://cdn.example.com/ill-social.jpg",
					width: 1200,
					height: 630,
					alt: "איור לפרק",
				}),
			]);
			expect((result.openGraph as { section?: string } | null)?.section).toBe(
				"בראשית",
			);
		});

		it("returns shared missing-page metadata for an out-of-range perek", async () => {
			// The render now 404s out-of-range perekIds like /929/999999 does;
			// metadata stays on the identical contract without a DB lookup
			// (issue #2935).
			const result = await generateMetadata({
				params: Promise.resolve({ number: "930", slug: "42" }),
			});

			expect(result).toEqual(NOT_FOUND_METADATA);
			expect(mockGetArticleById).not.toHaveBeenCalled();
		});

		it("returns shared missing-page metadata for a perek-mismatched article", async () => {
			// /929/5/<article-on-perek-6> renders notFound() — the metadata
			// must not advertise the article title/OG on a 404 (issue #2935).
			mockGetArticleById.mockResolvedValue({
				...sampleArticle,
				perekId: 6,
			});

			const result = await generateMetadata({
				params: Promise.resolve({ number: "5", slug: "42" }),
			});

			expect(result).toEqual(NOT_FOUND_METADATA);
		});

		it("falls back to the author portrait when the illustration map is unavailable", async () => {
			mockGetArticleById.mockResolvedValue(sampleArticle);
			mockGetPerekImagesByChapter.mockResolvedValue(null as never);

			const result = await generateMetadata({
				params: Promise.resolve({ number: "5", slug: "42" }),
			});

			expect(result.openGraph?.images).toEqual([
				expect.objectContaining({
					url: "https://example.com/1.jpg",
					alt: "הרב ישראל",
				}),
			]);
		});

		it("uses the perek illustration for the perush OG image when present", async () => {
			mockGetPerushimByPerekId.mockResolvedValue([
				{ id: 1, name: 'רש"י', parshanName: 'רש"י', noteCount: 10 },
			]);
			mockGetPerekByPerekId.mockReturnValue({
				sefer: "בראשית",
				source: "בראשית ה",
			} as unknown as PerekObj & Perek);
			mockGetPerekImagesByChapter.mockResolvedValue({
				5: [sampleIllustration],
			});

			const result = await generateMetadata({
				params: Promise.resolve({ number: "5", slug: 'רש"י' }),
			});

			expect(result.openGraph?.images).toEqual([
				expect.objectContaining({
					url: "https://cdn.example.com/ill-social.jpg",
					width: 1200,
					height: 630,
					alt: "איור לפרק",
				}),
			]);
		});
	});

	describe("ArticlePage", () => {
		/** A perek with all segment types for thorough branch coverage */
		const allSegmentTypesPerek: PerekObj & Perek = {
			perekId: 5,
			perekHeb: "ה",
			header: "בראשית ה",
			date: [],
			star_rise: [],
			helek: "תורה",
			sefer: "בראשית",
			source: "mechon-mamre",
			pesukim: [
				{
					segments: [
						{ type: "ktiv" as const, value: "כתיב", qriOffset: 1 },
						{
							type: "qri" as const,
							value: "קרי",
							recordingTimeFrame,
							ktivOffset: -1,
						},
						{ type: "ptuha" as const },
						{ type: "stuma" as const },
						{
							type: "qri" as const,
							value: "רגיל",
							recordingTimeFrame,
							ktivOffset: undefined,
						},
						{
							type: "ktiv" as const,
							value: "מלה־",
							qriOffset: 1,
						},
					],
				},
			],
		};

		const minimalPerek: PerekObj & Perek = {
			perekId: 5,
			perekHeb: "ה",
			header: "בראשית ה",
			date: [],
			star_rise: [],
			helek: "תורה",
			sefer: "בראשית",
			source: "mechon-mamre",
			pesukim: [
				{
					segments: [
						{
							type: "qri" as const,
							value: "בראשית",
							recordingTimeFrame,
							ktivOffset: undefined,
						},
					],
				},
			],
		};

		beforeEach(() => {
			mockGetArticleById.mockResolvedValue(sampleArticle);
			mockGetArticlesByPerekId.mockResolvedValue([sampleArticleSummary]);
			mockGetFurtherReading.mockResolvedValue([]);
			mockGetPerekByPerekId.mockReturnValue(minimalPerek);
			mockGetSeferByName.mockReturnValue({
				name: "בראשית",
				helek: "תורה",
				pesukimCount: 1,
				perekFrom: 5,
				perekTo: 5,
				tanachUsName: "Genesis",
				perakim: [minimalPerek],
			});
			mockGetPerekIdsForSefer.mockReturnValue([5]);
			mockGetPerushimByPerekId.mockResolvedValue([]);
		});

		it("starts independent perek-scoped reads before awaiting them", async () => {
			const articlesGate = deferred<
				Awaited<ReturnType<typeof getArticleSummariesByPerekId>>
			>();
			const furtherGate = deferred<
				Awaited<ReturnType<typeof getFurtherReadingSummariesByPerekId>>
			>();
			const perushimGate = deferred<
				Awaited<ReturnType<typeof getPerushimByPerekId>>
			>();
			const entityRefsGate = deferred<
				Awaited<ReturnType<typeof fetchAllEntityRefs>>
			>();
			const imagesGate = deferred<
				Awaited<ReturnType<typeof getPerekImagesByChapter>>
			>();
			const progressGate = deferred<
				Awaited<ReturnType<typeof getPerekProgressUnits>>
			>();
			const metricGate = deferred<Awaited<ReturnType<typeof getPerekMetric>>>();
			mockGetArticlesByPerekId.mockReturnValue(articlesGate.promise);
			mockGetFurtherReading.mockReturnValue(furtherGate.promise);
			mockGetPerushimByPerekId.mockReturnValue(perushimGate.promise);
			mockFetchAllEntityRefs.mockReturnValue(entityRefsGate.promise);
			mockGetPerekImagesByChapter.mockReturnValue(imagesGate.promise);
			mockGetPerekProgressUnits.mockReturnValue(progressGate.promise);
			mockGetPerekMetric.mockReturnValue(metricGate.promise);

			const pagePromise = ArticlePage({
				params: Promise.resolve({ number: "5", slug: "42" }),
			});
			await Promise.resolve();

			expect(mockGetArticlesByPerekId).toHaveBeenCalledWith(5);
			expect(mockGetFurtherReading).toHaveBeenCalledWith(5);
			expect(mockGetPerushimByPerekId).toHaveBeenCalledWith(5);
			expect(mockFetchAllEntityRefs).toHaveBeenCalledWith([5]);
			expect(mockGetPerekImagesByChapter).toHaveBeenCalledWith();
			expect(mockGetPerekProgressUnits).toHaveBeenCalledWith(5);
			expect(mockGetPerekMetric).toHaveBeenCalledWith(5);
			expect(mockGetArticleById).not.toHaveBeenCalled();

			articlesGate.resolve([sampleArticleSummary]);
			furtherGate.resolve([]);
			perushimGate.resolve([]);
			entityRefsGate.resolve({});
			imagesGate.resolve({});
			progressGate.resolve([]);
			metricGate.resolve(null);
			await pagePromise;
		});

		it("preserves a saved Tanahpedia link in the standalone article", async () => {
			const href = "https://xn--febl3a.co.il/pedia/%D7%93%D7%AA%D7%9F";
			mockGetArticleById.mockResolvedValue({
				...sampleArticle,
				content:
					'<p>המאמר מזכיר את <a href="https://xn--febl3a.co.il/pedia/%D7%93%D7%AA%D7%9F">דתן</a>.</p>',
			});

			render(
				await ArticlePage({
					params: Promise.resolve({ number: "5", slug: "42" }),
				}),
			);

			expect(screen.getByRole("link", { name: "דתן" })).toHaveAttribute(
				"href",
				href,
			);
		});

		it("renders article with author info and content", async () => {
			const jsx = await ArticlePage({
				params: Promise.resolve({ number: "5", slug: "42" }),
			});
			const { container } = render(jsx);

			expect(screen.getByText("מאמר לדוגמא")).toBeTruthy();
			expect(screen.getByText("הרב ישראל")).toBeTruthy();
			// The unified command row (#2786): a real link back to the perek route.
			const back = screen.getByRole("link", { name: "חזרה לפרק" });
			expect(back.getAttribute("href")).toBe("/929/5");
			expect(container.querySelector("#article-view h1")?.textContent).toBe(
				"מאמר לדוגמא",
			);
			const articleView = container.querySelector("#article-view") as Element;
			const chapterText = container.querySelector(".perekText") as Element;
			expect(
				articleView.compareDocumentPosition(chapterText) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy();
		});

		it("renders the לקריאה נוספת section below the regular articles (#3752)", async () => {
			mockGetFurtherReading.mockResolvedValue([
				{
					...sampleArticleSummary,
					id: 99,
					perekId: 8,
					authorName: "הרב מפרק אחר",
				},
			]);

			const jsx = await ArticlePage({
				params: Promise.resolve({ number: "5", slug: "42" }),
			});
			render(jsx);

			const heading = screen.getByRole("heading", {
				name: "לקריאה נוספת",
			});
			const section = heading.closest("section") as HTMLElement;
			expect(section).not.toBeNull();
			const card = within(section).getByRole("link", {
				name: /הרב מפרק אחר/,
			});
			// The card routes through the article's OWN primary perek.
			expect(card.getAttribute("href")).toBe("/929/8/99");
		});

		it("hides לקריאה נוספת when no secondary coverage matches (#3752)", async () => {
			const jsx = await ArticlePage({
				params: Promise.resolve({ number: "5", slug: "42" }),
			});
			render(jsx);

			expect(
				screen.queryByRole("heading", { name: "לקריאה נוספת" }),
			).toBeNull();
		});

		it("keeps authored blockquotes as semantic elements inside the article body (#3443)", async () => {
			mockGetArticleById.mockResolvedValue({
				...sampleArticle,
				content:
					"<p>לפני</p><blockquote><p>אמר רבי יצחק: <b>ומה טעם</b> פתח בבראשית</p>" +
					"<blockquote><p>ציטוט מקונן</p></blockquote></blockquote><p>אחרי</p>",
			});

			const jsx = await ArticlePage({
				params: Promise.resolve({ number: "5", slug: "42" }),
			});
			const { container } = render(jsx);

			const articleView = container.querySelector("#article-view") as Element;
			const quotes = articleView.querySelectorAll("blockquote");
			expect(quotes).toHaveLength(2);
			// The authored quote keeps its own content and nesting in the DOM.
			expect(quotes[0].textContent).toContain("אמר רבי יצחק");
			expect(quotes[0].querySelector("blockquote")?.textContent).toBe(
				"ציטוט מקונן",
			);
			expect(quotes[0].querySelector("b")?.textContent).toBe("ומה טעם");
			// The decorative mark is CSS-only: no glyph enters the DOM text,
			// so copy/accessibility/excerpts read the authored quote alone.
			expect(articleView.textContent).not.toContain("\u201C");
			expect(articleView.textContent).not.toContain("\u201D");
		});

		it("renders all segment types (ktiv, qri+different, ptuha, stuma, maqaf)", async () => {
			mockGetPerekByPerekId.mockReturnValue(allSegmentTypesPerek);

			const jsx = await ArticlePage({
				params: Promise.resolve({ number: "5", slug: "42" }),
			});
			const { container } = render(jsx);
			const chapterText = container.querySelector(".perekText") as HTMLElement;

			// Preserve the complete verse and spacing without requiring word wrappers.
			expect(chapterText.querySelector("#pasuk-1")?.textContent).toBe(
				"א כתיב (קרי)   רגיל מלה־ ",
			);
			// Different qri keeps its parenthesised text and label.
			expect(chapterText.querySelector(".qri")?.textContent).toBe("(קרי)");
			expect(chapterText.querySelector(".qri [data-qri-label]")).not.toBeNull();
			expect(chapterText.querySelector("label")).toBeNull();
			expect(within(chapterText).getByTestId("ptuha")).toBeTruthy();
			expect(within(chapterText).getByTestId("stuma")).toBeTruthy();
		});

		it("renders the unified command row with return and share (#2786)", async () => {
			const jsx = await ArticlePage({
				params: Promise.resolve({ number: "5", slug: "42" }),
			});
			const { container } = render(jsx);

			const articleView = container.querySelector("#article-view");
			expect(articleView).not.toBeNull();
			// The command row trails the article: the main content stays on
			// top on the standalone route (review ask).
			const group = within(articleView as HTMLElement).getByRole("group", {
				name: "פעולות מאמר",
			});
			expect(articleView?.lastElementChild).toBe(group.parentElement);
			const header = articleView?.querySelector("header");
			expect(
				header != null &&
					!!(
						header.compareDocumentPosition(group) &
						Node.DOCUMENT_POSITION_FOLLOWING
					),
			).toBe(true);
			expect(
				within(group)
					.getByRole("link", { name: "חזרה לפרק" })
					.getAttribute("href"),
			).toBe("/929/5");
			expect(within(group).getByRole("button", { name: "שתף" })).toBeTruthy();
			// No fullscreen command on a route that is already a full page.
			expect(
				within(group).queryByRole("button", { name: "מסך מלא" }),
			).toBeNull();
			// The obsolete bottom-only back row is gone.
			expect(
				within(articleView as HTMLElement).queryByText("חזרה לפרק →"),
			).toBeNull();
		});

		it("calls notFound when perekId is NaN", async () => {
			const { notFound } = jest.requireMock("next/navigation");

			await expect(
				ArticlePage({
					params: Promise.resolve({ number: "abc", slug: "42" }),
				}),
			).rejects.toThrow("NEXT_NOT_FOUND");

			expect(notFound).toHaveBeenCalled();
		});

		it("calls notFound for an out-of-range perek instead of 500ing", async () => {
			// Live hole closed by #2935: /929/999999/1 used to throw inside
			// getPerekByPerekId and answer 500. It must 404 like /929/999999.
			const { notFound } = jest.requireMock("next/navigation");

			await expect(
				ArticlePage({
					params: Promise.resolve({ number: "999999", slug: "42" }),
				}),
			).rejects.toThrow("NEXT_NOT_FOUND");

			expect(notFound).toHaveBeenCalled();
		});

		it("calls notFound when article not found", async () => {
			const { notFound } = jest.requireMock("next/navigation");
			mockGetArticleById.mockResolvedValue(null);

			await expect(
				ArticlePage({
					params: Promise.resolve({ number: "5", slug: "999" }),
				}),
			).rejects.toThrow("NEXT_NOT_FOUND");

			expect(notFound).toHaveBeenCalled();
		});

		it("calls notFound when article perekId mismatch", async () => {
			const { notFound } = jest.requireMock("next/navigation");
			mockGetArticleById.mockResolvedValue({
				...sampleArticle,
				perekId: 99,
			});

			await expect(
				ArticlePage({
					params: Promise.resolve({ number: "5", slug: "42" }),
				}),
			).rejects.toThrow("NEXT_NOT_FOUND");

			expect(notFound).toHaveBeenCalled();
		});

		it("renders perush view when slug is non-numeric", async () => {
			const perush = {
				id: 1,
				name: 'רש"י',
				parshanName: 'רש"י',
				noteCount: 10,
			};
			mockGetPerushimByPerekId.mockResolvedValue([perush]);
			mockGetPerushDetail.mockResolvedValue({
				id: 1,
				parshanId: 1,
				name: 'רש"י',
				parshanName: 'רש"י',
				notes: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>פירוש</p>" }],
			});

			const jsx = await ArticlePage({
				params: Promise.resolve({ number: "5", slug: 'רש"י' }),
			});
			render(jsx);

			expect(screen.getAllByText('רש"י').length).toBeGreaterThanOrEqual(1);
			expect(screen.getByText("חזרה לפרק →")).toBeTruthy();
		});

		it("renders the לקריאה נוספת section inside the perush view too (#3752)", async () => {
			mockGetPerushimByPerekId.mockResolvedValue([
				{ id: 1, name: 'רש"י', parshanName: 'רש"י', noteCount: 10 },
			]);
			mockGetPerushDetail.mockResolvedValue({
				id: 1,
				parshanId: 1,
				name: 'רש"י',
				parshanName: 'רש"י',
				notes: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>פירוש</p>" }],
			});
			mockGetFurtherReading.mockResolvedValue([
				{
					...sampleArticleSummary,
					id: 99,
					perekId: 8,
					authorName: "הרב מפרק אחר",
				},
			]);

			const jsx = await ArticlePage({
				params: Promise.resolve({ number: "5", slug: 'רש"י' }),
			});
			render(jsx);

			const heading = screen.getByRole("heading", {
				name: "לקריאה נוספת",
			});
			// Safe to assert non-null: the לקריאה נוספת heading always renders
			// inside its wrapping <section>, so closest("section") cannot be null.
			const section = heading.closest("section") as HTMLElement;
			expect(section).not.toBeNull();
			expect(
				within(section).getByRole("link", { name: /הרב מפרק אחר/ }),
			).toBeTruthy();
		});

		it("renders the expanded perush above the sefer composite with an h1", async () => {
			const perek = {
				perekId: 5,
				perekHeb: "ה",
				header: "בראשית ה",
				date: [],
				star_rise: [],
				helek: "תורה",
				sefer: "בראשית",
				source: "בראשית ה",
				pesukim: [],
			} as unknown as PerekObj & Perek;
			mockGetPerekByPerekId.mockReturnValue(perek);
			mockGetPerushimByPerekId.mockResolvedValue([
				{ id: 1, name: 'רש"י', parshanName: 'רש"י', noteCount: 10 },
			]);
			mockGetPerushDetail.mockResolvedValue({
				id: 1,
				parshanId: 1,
				name: 'רש"י',
				parshanName: 'רש"י',
				notes: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>פירוש</p>" }],
			});

			const jsx = await ArticlePage({
				params: Promise.resolve({ number: "5", slug: 'רש"י' }),
			});
			const { container } = render(jsx);

			const perushView = container.querySelector("#perush-view");
			const seferComposite = screen.getByTestId("sefer-composite");
			expect(perushView).toBeTruthy();
			expect(
				perushView &&
					seferComposite.compareDocumentPosition(perushView) &
						Node.DOCUMENT_POSITION_PRECEDING,
			).toBeTruthy();
			const h1 = within(perushView as HTMLElement).getByRole("heading", {
				level: 1,
			});
			expect(h1.textContent).toContain('רש"י');
			expect(h1.textContent).toContain("בראשית ה");
		});

		it("marks perush notes with pasuk data for client-side deep-link highlighting", async () => {
			const perush = {
				id: 1,
				name: 'רש"י',
				parshanName: 'רש"י',
				noteCount: 10,
			};
			mockGetPerushimByPerekId.mockResolvedValue([perush]);
			mockGetPerushDetail.mockResolvedValue({
				id: 1,
				parshanId: 1,
				name: 'רש"י',
				parshanName: 'רש"י',
				notes: [
					{ pasuk: 1, noteIdx: 0, noteContent: "<p>ראשון</p>" },
					{ pasuk: 2, noteIdx: 0, noteContent: "<p>שני</p>" },
					{ pasuk: 2, noteIdx: 1, noteContent: "<p>שני נוסף</p>" },
				],
			});

			const jsx = await ArticlePage({
				params: Promise.resolve({ number: "5", slug: 'רש"י' }),
			});
			const { container } = render(jsx);

			const firstNote = container.querySelector("#perush-pasuk-1");
			const secondNote = container.querySelector("#perush-pasuk-2");
			const secondPasukNotes = container.querySelectorAll(
				'[data-perush-pasuk="2"]',
			);
			expect(firstNote?.getAttribute("data-perush-pasuk")).toBe("1");
			expect(secondNote?.getAttribute("data-perush-pasuk")).toBe("2");
			expect(secondPasukNotes).toHaveLength(2);
			expect(container.querySelector(".noteHighlight")).toBeNull();
		});

		it("renders a share link to the canonical perush path", async () => {
			mockGetPerushimByPerekId.mockResolvedValue([
				{ id: 1, name: 'רש"י', parshanName: 'רש"י', noteCount: 10 },
			]);
			mockGetPerushDetail.mockResolvedValue({
				id: 1,
				parshanId: 1,
				name: 'רש"י',
				parshanName: 'רש"י',
				notes: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>פירוש</p>" }],
			});

			const jsx = await ArticlePage({
				params: Promise.resolve({ number: "5", slug: 'רש"י' }),
			});
			render(jsx);

			const shareLink = screen.getByRole("link", { name: "שיתוף" });
			expect(shareLink.getAttribute("href")).toBe(
				`/929/5/${encodeURIComponent('רש"י')}`,
			);
		});

		// jest.setup.js mocks isomorphic-dompurify as pass-through, so this
		// asserts the contract: every note goes through DOMPurify.sanitize.
		it("passes each perush note through DOMPurify.sanitize", async () => {
			const sanitizeSpy = jest.spyOn(DOMPurify, "sanitize");
			const rawNote =
				'<p>בטוח</p><script>alert("x")</script><img src="x" onerror="alert(1)">';
			mockGetPerushimByPerekId.mockResolvedValue([
				{ id: 1, name: 'רש"י', parshanName: 'רש"י', noteCount: 10 },
			]);
			mockGetPerushDetail.mockResolvedValue({
				id: 1,
				parshanId: 1,
				name: 'רש"י',
				parshanName: 'רש"י',
				notes: [{ pasuk: 1, noteIdx: 0, noteContent: rawNote }],
			});

			const jsx = await ArticlePage({
				params: Promise.resolve({ number: "5", slug: 'רש"י' }),
			});
			render(jsx);

			expect(sanitizeSpy).toHaveBeenCalledWith(rawNote);
		});

		it("decodes percent-encoded slug to match perush name", async () => {
			const perush = {
				id: 1,
				name: "דעת זקנים",
				parshanName: "בעלי התוספות",
				noteCount: 5,
			};
			mockGetPerushimByPerekId.mockResolvedValue([perush]);
			mockGetPerushDetail.mockResolvedValue({
				id: 1,
				parshanId: 1,
				name: "דעת זקנים",
				parshanName: "בעלי התוספות",
				notes: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>פירוש</p>" }],
			});

			const jsx = await ArticlePage({
				params: Promise.resolve({
					number: "5",
					slug: "%D7%93%D7%A2%D7%AA%20%D7%96%D7%A7%D7%A0%D7%99%D7%9D",
				}),
			});
			const { container } = render(jsx);

			expect(
				container
					.querySelector("#perush-view h1")
					?.textContent?.includes("דעת זקנים"),
			).toBeTruthy();
		});

		it("calls notFound when perush name not in perushim list", async () => {
			const { notFound } = jest.requireMock("next/navigation");
			mockGetPerushimByPerekId.mockResolvedValue([]);

			await expect(
				ArticlePage({
					params: Promise.resolve({ number: "5", slug: "nonexistent" }),
				}),
			).rejects.toThrow("NEXT_NOT_FOUND");

			expect(notFound).toHaveBeenCalled();
		});

		it("calls notFound when perushDetail is null", async () => {
			const { notFound } = jest.requireMock("next/navigation");
			mockGetPerushimByPerekId.mockResolvedValue([
				{ id: 1, name: 'רש"י', parshanName: 'רש"י', noteCount: 10 },
			]);
			mockGetPerushDetail.mockResolvedValue(null);

			await expect(
				ArticlePage({
					params: Promise.resolve({ number: "5", slug: 'רש"י' }),
				}),
			).rejects.toThrow("NEXT_NOT_FOUND");

			expect(notFound).toHaveBeenCalled();
		});

		it("renders perush view with all segment types", async () => {
			mockGetPerekByPerekId.mockReturnValue(allSegmentTypesPerek);
			mockGetPerushimByPerekId.mockResolvedValue([
				{ id: 1, name: 'רש"י', parshanName: 'רש"י', noteCount: 5 },
			]);
			mockGetPerushDetail.mockResolvedValue({
				id: 1,
				parshanId: 1,
				name: 'רש"י',
				parshanName: 'רש"י',
				notes: [{ pasuk: 1, noteIdx: 0, noteContent: "note" }],
			});

			const jsx = await ArticlePage({
				params: Promise.resolve({ number: "5", slug: 'רש"י' }),
			});
			const { container } = render(jsx);

			expect(container.innerHTML).toContain("כתיב");
			expect(container.innerHTML).toContain("קרי");
		});

		it("passes initialSlug to SeferComposite for article view", async () => {
			const jsx = await ArticlePage({
				params: Promise.resolve({ number: "5", slug: "42" }),
			});
			const { container } = render(jsx);

			const seferComposite = container.querySelector(
				"[data-testid='sefer-composite']",
			);
			expect(seferComposite?.getAttribute("data-initial-slug")).toBe("42");
		});

		it("passes initialSlug to SeferComposite for perush view", async () => {
			mockGetPerushimByPerekId.mockResolvedValue([
				{ id: 1, name: 'רש"י', parshanName: 'רש"י', noteCount: 10 },
			]);
			mockGetPerushDetail.mockResolvedValue({
				id: 1,
				parshanId: 1,
				name: 'רש"י',
				parshanName: 'רש"י',
				notes: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>פירוש</p>" }],
			});

			const jsx = await ArticlePage({
				params: Promise.resolve({ number: "5", slug: 'רש"י' }),
			});
			const { container } = render(jsx);

			const seferComposite = container.querySelector(
				"[data-testid='sefer-composite']",
			);
			expect(seferComposite?.getAttribute("data-initial-slug")).toBe('רש"י');
		});

		it("renders article-view section with correct id for scroll target", async () => {
			const jsx = await ArticlePage({
				params: Promise.resolve({ number: "5", slug: "42" }),
			});
			const { container } = render(jsx);

			const articleView = container.querySelector("#article-view");
			expect(articleView).not.toBeNull();
		});

		it("renders perush-view section with correct id for scroll target", async () => {
			mockGetPerushimByPerekId.mockResolvedValue([
				{ id: 1, name: 'רש"י', parshanName: 'רש"י', noteCount: 10 },
			]);
			mockGetPerushDetail.mockResolvedValue({
				id: 1,
				parshanId: 1,
				name: 'רש"י',
				parshanName: 'רש"י',
				notes: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>פירוש</p>" }],
			});

			const jsx = await ArticlePage({
				params: Promise.resolve({ number: "5", slug: 'רש"י' }),
			});
			const { container } = render(jsx);

			const perushView = container.querySelector("#perush-view");
			expect(perushView).not.toBeNull();
		});
	});
});

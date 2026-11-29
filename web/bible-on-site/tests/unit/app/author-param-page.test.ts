/**
 * Tests for the [authorParam] page's exported functions:
 * generateStaticParams, generateMetadata, and resolveAuthor (via getCachedAuthor).
 */

// Bypass unstable_cache — just run the wrapped function directly
jest.mock("next/cache", () => ({
	unstable_cache: (fn: (...args: never[]) => unknown) => fn,
}));

jest.mock("next/navigation", () => ({
	notFound: jest.fn(() => {
		throw new Error("NEXT_NOT_FOUND");
	}),
	useRouter: () => ({ push: jest.fn() }),
}));

jest.mock("next/image", () => ({
	__esModule: true,
	default: () => null,
}));

jest.mock("next/link", () => ({
	__esModule: true,
	default: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock("../../../src/lib/authors", () => ({
	getAllAuthorSlugs: jest.fn(),
	getArticlesByAuthorId: jest.fn(),
	getAuthorByName: jest.fn(),
	authorNameToSlug: (name: string) => name,
}));

import { render, screen, within } from "@testing-library/react";
import AuthorPage, {
	generateMetadata,
	generateStaticParams,
} from "../../../src/app/929/authors/[authorParam]/page";
import {
	getAllAuthorSlugs,
	getArticlesByAuthorId,
	getAuthorByName,
} from "../../../src/lib/authors";
import { NOT_FOUND_METADATA } from "../../../src/lib/seo/missing-page";

const mockGetAllAuthorSlugs = getAllAuthorSlugs as jest.MockedFunction<
	typeof getAllAuthorSlugs
>;
const mockGetAuthorByName = getAuthorByName as jest.MockedFunction<
	typeof getAuthorByName
>;
const mockGetArticlesByAuthorId = getArticlesByAuthorId as jest.MockedFunction<
	typeof getArticlesByAuthorId
>;

const SLUG = encodeURIComponent("הרב לדוגמא");

describe("[authorParam] page", () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	describe("generateStaticParams", () => {
		it("maps author slugs to params", async () => {
			mockGetAllAuthorSlugs.mockResolvedValue([
				"הרב לדוגמא שליטא",
				"הרב אחר זל",
			]);

			const result = await generateStaticParams();

			expect(result).toEqual([
				{ authorParam: "הרב לדוגמא שליטא" },
				{ authorParam: "הרב אחר זל" },
			]);
		});

		it("returns empty array when no slugs", async () => {
			mockGetAllAuthorSlugs.mockResolvedValue([]);

			const result = await generateStaticParams();

			expect(result).toEqual([]);
		});
	});

	describe("generateMetadata", () => {
		it("returns author name and profile metadata when found", async () => {
			mockGetAuthorByName.mockResolvedValue({
				id: 1,
				name: "הרב לדוגמא",
				details: "תיאור ארוך מאוד",
				imageUrl: "https://example.com/1.jpg",
			});

			const result = await generateMetadata({
				params: Promise.resolve({ authorParam: SLUG }),
			});

			expect(result).toEqual(
				expect.objectContaining({
					title: 'הרב לדוגמא | תנ"ך באתר',
					description: "תיאור ארוך מאוד",
				}),
			);
			expect(result.openGraph).toEqual(
				expect.objectContaining({
					type: "profile",
					images: [
						expect.objectContaining({
							url: "https://example.com/1.jpg",
							alt: "הרב לדוגמא",
							type: "image/jpeg",
						}),
					],
				}),
			);
			expect(mockGetAuthorByName).toHaveBeenCalledWith("הרב לדוגמא");
		});

		it.each([
			["authors/caricatures/v2/high-res/1.png", "image/png"],
			[
				"authors/high-res/1.jpg?v=0123456789abcdef0123456789abcdef",
				"image/jpeg",
			],
		])("uses the actual portrait MIME type for %s", async (key, type) => {
			const imageUrl = `https://example.com/${key}`;
			mockGetAuthorByName.mockResolvedValue({
				id: 1,
				name: "הרב לדוגמא",
				details: "",
				imageUrl,
			});

			const result = await generateMetadata({
				params: Promise.resolve({ authorParam: SLUG }),
			});

			expect(result.openGraph?.images).toEqual([
				expect.objectContaining({ url: imageUrl, type }),
			]);
		});

		it("returns author name in title when found by name slug", async () => {
			mockGetAuthorByName.mockResolvedValue({
				id: 1,
				name: "הרב לדוגמא",
				details: "",
				imageUrl: "https://example.com/1.jpg",
			});

			const result = await generateMetadata({
				params: Promise.resolve({
					authorParam: encodeURIComponent("הרב לדוגמא"),
				}),
			});

			expect(result).toEqual(
				expect.objectContaining({
					title: 'הרב לדוגמא | תנ"ך באתר',
					description: "מאמרים מאת הרב לדוגמא",
				}),
			);
			expect(mockGetAuthorByName).toHaveBeenCalledWith("הרב לדוגמא");
		});

		it("returns not-found metadata when author is missing", async () => {
			mockGetAuthorByName.mockResolvedValue(null);

			const result = await generateMetadata({
				params: Promise.resolve({ authorParam: "nonexistent" }),
			});

			expect(result).toEqual(NOT_FOUND_METADATA);
		});

		it("truncates long details to 160 chars for description", async () => {
			const longDetails = "א".repeat(200);
			mockGetAuthorByName.mockResolvedValue({
				id: 1,
				name: "הרב לדוגמא",
				details: longDetails,
				imageUrl: "https://example.com/1.jpg",
			});

			const result = await generateMetadata({
				params: Promise.resolve({ authorParam: SLUG }),
			});

			expect(result.description).toHaveLength(160);
		});
	});

	describe("AuthorPage (default export)", () => {
		it("renders author with image, details, and articles", async () => {
			mockGetAuthorByName.mockResolvedValue({
				id: 1,
				name: "הרב לדוגמא",
				details: "תיאור הרב",
				imageUrl: "https://example.com/1.jpg",
			});
			mockGetArticlesByAuthorId.mockResolvedValue([
				{
					id: 10,
					name: "מאמר ראשון",
					perekId: 5,
					abstract: "תקציר",
				},
			]);

			const jsx = await AuthorPage({
				params: Promise.resolve({ authorParam: SLUG }),
			});
			render(jsx);

			expect(screen.getByText("הרב לדוגמא")).toBeTruthy();
			expect(screen.getByText("תיאור הרב")).toBeTruthy();
			expect(screen.getByText("מאמר ראשון")).toBeTruthy();
			expect(screen.getByText("מאמרים (1)")).toBeTruthy();
		});

		it("renders only the chapter letters in the פרק column with additional-aware book names", async () => {
			mockGetAuthorByName.mockResolvedValue({
				id: 1,
				name: "הרב לדוגמא",
				details: "",
				imageUrl: "",
			});
			// 829 = אסתר י (the issue's reported row), 237 = שמואל א ה — an
			// additional-split book whose letter must stay in the ספר column.
			mockGetArticlesByAuthorId.mockResolvedValue([
				{ id: 1, name: "מאמר אסתר", perekId: 829, abstract: null },
				{ id: 2, name: "מאמר שמואל", perekId: 237, abstract: null },
			]);

			render(
				await AuthorPage({ params: Promise.resolve({ authorParam: SLUG }) }),
			);

			// Safe to assert non-null: each rendered article name sits inside
			// its own data row, so closest("tr") cannot be null.
			const plainCells = within(
				screen.getByText("מאמר אסתר").closest("tr") as HTMLElement,
			).getAllByRole("cell");
			expect(plainCells[1].textContent).toBe("אסתר");
			expect(plainCells[2].textContent).toBe("י");
			const splitCells = within(
				screen.getByText("מאמר שמואל").closest("tr") as HTMLElement,
			).getAllByRole("cell");
			expect(splitCells[1].textContent).toBe("שמואל א");
			expect(splitCells[2].textContent).toBe("ה");
		});

		it("renders placeholder when author has no image", async () => {
			mockGetAuthorByName.mockResolvedValue({
				id: 2,
				name: "הרב ללא תמונה",
				details: "",
				imageUrl: "",
			});
			mockGetArticlesByAuthorId.mockResolvedValue([]);

			const jsx = await AuthorPage({
				params: Promise.resolve({
					authorParam: encodeURIComponent("הרב ללא תמונה"),
				}),
			});
			render(jsx);

			expect(screen.getByText("הרב ללא תמונה")).toBeTruthy();
			expect(screen.getByText("👤")).toBeTruthy();
			expect(screen.getByText("אין מאמרים עדיין")).toBeTruthy();
		});

		it("renders valid chapter articles when other records reference invalid chapters", async () => {
			mockGetAuthorByName.mockResolvedValue({
				id: 1,
				name: "הרב לדוגמא",
				details: "",
				imageUrl: "",
			});
			mockGetArticlesByAuthorId.mockResolvedValue(
				[1, 929, 0, -1, 930, 5000, 1.5].map((perekId, index) => ({
					id: index + 1,
					name: `Article for chapter ${perekId}`,
					perekId,
					abstract: null,
				})),
			);

			render(
				await AuthorPage({ params: Promise.resolve({ authorParam: SLUG }) }),
			);

			expect(screen.getByText("מאמרים (2)")).toBeTruthy();
			expect(screen.getByText("Article for chapter 1")).toBeTruthy();
			expect(screen.getByText("Article for chapter 929")).toBeTruthy();
			for (const perekId of [0, -1, 930, 5000, 1.5]) {
				expect(screen.queryByText(`Article for chapter ${perekId}`)).toBeNull();
			}
		});

		it("renders the empty state when every article has an invalid chapter reference", async () => {
			mockGetAuthorByName.mockResolvedValue({
				id: 1,
				name: "הרב לדוגמא",
				details: "",
				imageUrl: "",
			});
			mockGetArticlesByAuthorId.mockResolvedValue([
				{
					id: 10,
					name: "Invalid chapter article",
					perekId: 5000,
					abstract: null,
				},
			]);

			render(
				await AuthorPage({ params: Promise.resolve({ authorParam: SLUG }) }),
			);

			expect(screen.getByText("אין מאמרים עדיין")).toBeTruthy();
			expect(screen.queryByText("Invalid chapter article")).toBeNull();
		});

		it("resolves a numeric param by name only, without an id lookup", async () => {
			mockGetAuthorByName.mockResolvedValue(null);

			await expect(
				AuthorPage({ params: Promise.resolve({ authorParam: "1" }) }),
			).rejects.toThrow("NEXT_NOT_FOUND");

			expect(mockGetAuthorByName).toHaveBeenCalledWith("1");
		});

		it("calls notFound when author is missing", async () => {
			const { notFound } = jest.requireMock("next/navigation");
			mockGetAuthorByName.mockResolvedValue(null);

			await expect(
				AuthorPage({
					params: Promise.resolve({ authorParam: "nonexistent" }),
				}),
			).rejects.toThrow("NEXT_NOT_FOUND");

			expect(notFound).toHaveBeenCalled();
		});
	});
});

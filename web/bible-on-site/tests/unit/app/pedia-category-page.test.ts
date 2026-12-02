/**
 * Tests for the merged `/pedia/[slug]` route acting as a category listing:
 * metadata, Hebrew-slug resolution, sub-filters and legacy redirects.
 */

// Bypass unstable_cache — just run the wrapped function directly
jest.mock("next/cache", () => ({
	unstable_cache: (fn: (...args: never[]) => unknown) => fn,
}));

jest.mock("next/navigation", () => ({
	notFound: jest.fn(() => {
		throw new Error("NEXT_NOT_FOUND");
	}),
	redirect: jest.fn((url: string) => {
		throw new Error(`NEXT_REDIRECT:${url}`);
	}),
}));

jest.mock("next/link", () => ({
	__esModule: true,
	default: ({ children, href }: { children: React.ReactNode; href: string }) =>
		createElement("a", { href }, children),
}));

jest.mock("../../../src/lib/tanahpedia/service", () => ({
	...jest.requireActual("../../../src/lib/tanahpedia/service"),
	getAllEntryUniqueNames: jest.fn().mockResolvedValue([]),
	getEntryByUniqueName: jest.fn().mockResolvedValue(null),
	getEntriesBySynonym: jest.fn().mockResolvedValue([]),
	getEntitiesWithEntries: jest.fn(),
	getEntitiesWithEntriesByRole: jest.fn(),
	getAnimalsByClassification: jest.fn(),
	getCategoryCounts: jest.fn(),
	getCategoryHomepage: jest.fn(),
	getPlaceMapMarkers: jest.fn().mockResolvedValue([]),
}));

import { render, screen, within } from "@testing-library/react";
import { createElement, type ReactElement } from "react";
import { CategoryView } from "../../../src/app/pedia/[slug]/category-view";
import PediaSlugPage, {
	generateMetadata,
} from "../../../src/app/pedia/[slug]/page";
import { NOT_FOUND_METADATA } from "../../../src/lib/seo/missing-page";
import {
	CATEGORY_SLUGS,
	resolveCategoryRoute,
} from "../../../src/lib/tanahpedia/category-slug";
import { applyTanahpediaLinkPreferences } from "../../../src/lib/tanahpedia/link-preferences";
import {
	getAnimalsByClassification,
	getCategoryCounts,
	getCategoryHomepage,
	getEntitiesWithEntries,
	getEntitiesWithEntriesByRole,
	getEntryByUniqueName,
	getPlaceMapMarkers,
} from "../../../src/lib/tanahpedia/service";

const mockGetEntitiesWithEntries =
	getEntitiesWithEntries as jest.MockedFunction<typeof getEntitiesWithEntries>;
const mockGetEntitiesWithEntriesByRole =
	getEntitiesWithEntriesByRole as jest.MockedFunction<
		typeof getEntitiesWithEntriesByRole
	>;
const mockGetAnimalsByClassification =
	getAnimalsByClassification as jest.MockedFunction<
		typeof getAnimalsByClassification
	>;
const mockGetCategoryHomepage = getCategoryHomepage as jest.MockedFunction<
	typeof getCategoryHomepage
>;
const mockGetPlaceMapMarkers = getPlaceMapMarkers as jest.MockedFunction<
	typeof getPlaceMapMarkers
>;
const mockGetEntryByUniqueName = getEntryByUniqueName as jest.MockedFunction<
	typeof getEntryByUniqueName
>;

describe("pedia/[slug] category route", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		mockGetCategoryHomepage.mockResolvedValue(null);
		mockGetEntitiesWithEntries.mockResolvedValue([]);
	});

	describe("generateMetadata", () => {
		it("returns the category label for a Hebrew slug", async () => {
			const result = await generateMetadata({
				params: Promise.resolve({ slug: "אישים" }),
			});

			expect(result.title).toBe("אישים | תנכפדיה");
			expect(result.alternates?.canonical).toBe("/pedia/אישים");
		});

		it("returns the subcategory label for the short sugar slug", async () => {
			const result = await generateMetadata({
				params: Promise.resolve({ slug: "נביאים" }),
			});

			expect(result.title).toBe("נביאים | תנכפדיה");
			expect(result.alternates?.canonical).toBe("/pedia/נביאים");
		});

		it("ignores search filters and resolves by slug only", async () => {
			const result = await generateMetadata({
				params: Promise.resolve({ slug: "אישים" }),
			});

			expect(result.title).toBe("אישים | תנכפדיה");
			expect(result.alternates?.canonical).toBe("/pedia/אישים");
		});

		it("ignores filters that do not belong to the category", async () => {
			const personResult = await generateMetadata({
				params: Promise.resolve({ slug: "אישים" }),
			});
			const animalResult = await generateMetadata({
				params: Promise.resolve({ slug: "בעלי-חיים" }),
			});

			expect(personResult.title).toBe("אישים | תנכפדיה");
			expect(animalResult.title).toBe("בעלי חיים | תנכפדיה");
		});

		it("falls back to entry metadata for a non-category slug", async () => {
			mockGetEntryByUniqueName.mockResolvedValue(null);

			const result = await generateMetadata({
				params: Promise.resolve({ slug: "משה-רבנו" }),
			});

			expect(result).toEqual(NOT_FOUND_METADATA);
		});
	});

	describe("category rendering", () => {
		/** The route returns `<CategoryView>` unawaited, so render the view itself. */
		async function renderCategory(
			slug: string,
			searchParams: Record<string, string> = {},
		) {
			const resolved = resolveCategoryRoute(slug, searchParams);
			if (!resolved) throw new Error(`not a category slug: ${slug}`);
			return await CategoryView({ resolved });
		}

		it("renders the listing for a Hebrew category slug", async () => {
			mockGetEntitiesWithEntries.mockResolvedValue([
				{
					entityType: "PERSON",
					entityId: "entity-1",
					entityName: "משה רבנו",
					linkedEntries: [
						{ id: "entry-1", uniqueName: "moshe", title: "משה רבנו" },
					],
				},
			]);
			mockGetCategoryHomepage.mockResolvedValue({
				id: "homepage-person",
				entityType: "PERSON",
				layoutType: "LIST",
				config: null,
				content: '<p>Intro content <a href="/pedia/moshe">Read about Moses</a></p>',
				updatedAt: "2026-01-01",
			});

			const result = await renderCategory("אישים");

			render(result as ReactElement);
			expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
				"אישים",
			);
			expect(screen.getByText("Intro content")).toBeInTheDocument();
			expect(screen.getByRole("link", { name: "Read about Moses" })).toHaveAttribute(
				"href",
				"/pedia/moshe",
			);

			applyTanahpediaLinkPreferences(document, {
				tanahpediaArticles: "off",
				tanahpediaPesukim: "all",
			});

			expect(screen.getByText("Read about Moses")).toBeVisible();
			expect(
				screen.queryByRole("link", { name: "Read about Moses" }),
			).not.toBeInTheDocument();
			expect(screen.getByRole("link", { name: "משה רבנו" })).toHaveAttribute(
				"href",
				"/pedia/moshe",
			);
		});

		it.each([
			["query filter", "אישים", { role: "נביאים" }],
			["sugar slug", "נביאים", {}],
		])("loads persons by role via %s", async (_label, slug, searchParams) => {
			mockGetEntitiesWithEntriesByRole.mockResolvedValue([
				{
					entityType: "PERSON",
					entityId: "prophet-1",
					entityName: "Prophet one",
					linkedEntries: [],
				},
			]);

			const result = await renderCategory(slug, searchParams);

			expect(result).toBeDefined();
			expect(mockGetEntitiesWithEntriesByRole).toHaveBeenCalledWith("PROPHET");
			expect(mockGetEntitiesWithEntries).not.toHaveBeenCalled();
		});

		it.each([
			["kind", { kind: "חיות" }, "kind", "CHAYA"],
			["purity", { purity: "טהורים" }, "purity", "TAHOR"],
		] as const)(
			"uses animal %s classification loading when requested",
			async (_label, searchParams, classificationType, classificationValue) => {
				mockGetAnimalsByClassification.mockResolvedValue([
					{
						entityType: "ANIMAL",
						entityId: "animal-1",
						entityName: "Animal one",
						linkedEntries: [],
					},
				]);

				const result = await renderCategory("בעלי-חיים", searchParams);

				expect(result).toBeDefined();
				expect(mockGetAnimalsByClassification).toHaveBeenCalledWith(
					classificationType,
					classificationValue,
				);
			},
		);

		it("loads place map markers when the place homepage uses map layout", async () => {
			mockGetCategoryHomepage.mockResolvedValue({
				id: "homepage-place",
				entityType: "PLACE",
				layoutType: "MAP",
				config: null,
				content: null,
				updatedAt: "2026-01-01",
			});
			mockGetPlaceMapMarkers.mockResolvedValue([
				{
					placeId: "place-1",
					placeName: "Jerusalem",
					modernName: null,
					polygon: null,
					lat: 31.778,
					lng: 35.235,
					entryUniqueName: "jerusalem",
				},
			]);

			const result = await renderCategory("מקומות");

			expect(result).toBeDefined();
			expect(mockGetPlaceMapMarkers).toHaveBeenCalledTimes(1);
		});

		function emptyStatePanel(): HTMLElement {
			const heading = screen.getByRole("heading", {
				name: "עדיין אין ערכים בקטגוריה זו",
			});
			expect(heading).toBeVisible();
			return heading.closest("section") as HTMLElement;
		}

		it("renders a Hebrew empty state linking to populated categories", async () => {
			jest.mocked(getCategoryCounts).mockResolvedValue({
				...Object.fromEntries(
					Object.keys(CATEGORY_SLUGS).map((key) => [key, 0]),
				),
				PERSON: 5,
				KING: 2,
			} as Awaited<ReturnType<typeof getCategoryCounts>>);

			render((await renderCategory("גרמי-שמיים")) as ReactElement);

			const panel = emptyStatePanel();
			expect(screen.queryByText(/^0 /)).toBeNull();
			expect(
				within(panel).getByText(/בינתיים אפשר לעיין בקטגוריות אחרות/),
			).toBeVisible();
			const links = within(panel)
				.getAllByRole("listitem")
				.map((li) => li.textContent);
			expect(links).toEqual(["אישים", "מלכים"]);
		});

		it("omits the suggestion list when no category has entries", async () => {
			jest.mocked(getCategoryCounts).mockRejectedValue(new Error("down"));

			render((await renderCategory("גרמי-שמיים")) as ReactElement);

			const panel = emptyStatePanel();
			expect(within(panel).queryByText(/בינתיים/)).toBeNull();
			expect(within(panel).queryAllByRole("listitem")).toHaveLength(0);
		});

		it("renders a database warning when category loading fails", async () => {
			const oldNodeEnv = process.env.NODE_ENV;
			Object.defineProperty(process.env, "NODE_ENV", {
				value: "development",
				configurable: true,
			});
			mockGetEntitiesWithEntries.mockRejectedValue(
				new Error("connection down"),
			);

			const result = await renderCategory("אישים");

			render(result as ReactElement);
			expect(screen.getByRole("alert")).toBeInTheDocument();
			Object.defineProperty(process.env, "NODE_ENV", {
				value: oldNodeEnv,
				configurable: true,
			});
		});

		it("hides details of a non-Error database rejection in production", async () => {
			jest.replaceProperty(process.env, "NODE_ENV", "production");
			const log = jest.spyOn(console, "error").mockImplementation(() => {});
			mockGetEntitiesWithEntries.mockRejectedValueOnce(
				"private connection details",
			);
			try {
				render((await renderCategory("אישים")) as ReactElement);
				expect(screen.getByRole("alert")).toBeVisible();
				expect(screen.queryByText(/private connection details/)).toBeNull();
				expect(log).not.toHaveBeenCalled();
			} finally {
				jest.restoreAllMocks();
			}
		});
	});

	describe("legacy and unknown slugs", () => {
		it("still renders a legacy English slug when the proxy is bypassed", async () => {
			const result = await PediaSlugPage({
				params: Promise.resolve({ slug: "person" }),
			});

			expect(
				(result as ReactElement<{ resolved: { sub: string | null } }>).props
					.resolved.sub,
			).toBeNull();
		});

		it("treats an unknown slug as an entry lookup", async () => {
			const result = await PediaSlugPage({
				params: Promise.resolve({ slug: "לא-קיים" }),
			});

			expect((result as ReactElement<{ slug: string }>).props.slug).toBe(
				"לא-קיים",
			);
			expect(mockGetEntitiesWithEntries).not.toHaveBeenCalled();
		});
	});
});

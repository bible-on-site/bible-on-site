import {
	generate929IndexEntry,
	generateArticleEntries,
	generateAuthorEntries,
	generateAuthorsIndexEntry,
	generateParashaIndexEntry,
	generateParashaUnitEntries,
	generatePediaEntries,
	generatePerekEntries,
	generateRootEntry,
	generateSectionEntries,
	generateSitemapEntries,
	generateTiqqunEntries,
	SITEMAP_SECTIONS,
	type SitemapConfig,
	TOTAL_PERAKIM,
} from "@/app/sitemap";
import {
	getAllParashaUnits,
	getParashaOccasions,
} from "@/data/parasha/parasha-units";
import { CATEGORY_SLUGS } from "@/lib/tanahpedia/category-slug";

jest.mock("@/lib/seo/perek-images-data", () => ({
	getPerekImagesByChapter: jest.fn(async () => ({})),
}));

/** `/pedia` landing entry plus one entry per Hebrew category slug. */
const PEDIA_STATIC_COUNT = 1 + Object.keys(CATEGORY_SLUGS).length;
const PARASHA_STATIC_COUNT = 55;
/** Both hubs with their 54 readings, and the 46 special days of Tiqqun. */
const READING_STATIC_COUNT = 2 * PARASHA_STATIC_COUNT + 46;
// The /מועדים landing entry always ships (#3101); published moed detail
// pages add one URL each on top of it.
const MOADIM_STATIC_COUNT = 1;

describe("sitemap", () => {
	const mockConfig: SitemapConfig = {
		baseUrl: "https://example.com",
		lastModified: new Date("2026-01-01T00:00:00Z"),
	};

	describe("constants", () => {
		it("has correct sections defined", () => {
			expect(SITEMAP_SECTIONS).toEqual([
				"לוח",
				"dailyBulletin",
				"whatsappGroup",
				"dailyBulletin/join/email",
				"tos",
				"app",
				"contact",
				"donation",
			]);
		});

		it("has correct total perakim count", () => {
			expect(TOTAL_PERAKIM).toBe(929);
		});
	});

	describe("generateRootEntry", () => {
		it("returns root URL with correct properties", () => {
			const result = generateRootEntry(mockConfig);

			expect(result).toEqual({
				url: "https://example.com",
				lastModified: mockConfig.lastModified,
				changeFrequency: "daily",
				priority: 1,
			});
		});

		it("uses provided baseUrl", () => {
			const customConfig: SitemapConfig = {
				...mockConfig,
				baseUrl: "https://xn--febl3a.co.il",
			};

			const result = generateRootEntry(customConfig);

			expect(result.url).toBe("https://xn--febl3a.co.il");
		});
	});

	describe("generateSectionEntries", () => {
		it("returns entries for all sections", () => {
			const result = generateSectionEntries(mockConfig);

			expect(result).toHaveLength(SITEMAP_SECTIONS.length);
		});

		it("generates correct URLs for each section", () => {
			const result = generateSectionEntries(mockConfig);

			SITEMAP_SECTIONS.forEach((section, index) => {
				expect(result[index].url).toBe(`https://example.com/${section}`);
			});
		});

		it("sets monthly change frequency for sections", () => {
			const result = generateSectionEntries(mockConfig);

			result.forEach((entry) => {
				expect(entry.changeFrequency).toBe("monthly");
			});
		});

		it("sets priority 0.5 for sections", () => {
			const result = generateSectionEntries(mockConfig);

			result.forEach((entry) => {
				expect(entry.priority).toBe(0.5);
			});
		});
	});

	describe("generate929IndexEntry", () => {
		it("returns 929 index page with correct properties", () => {
			const result = generate929IndexEntry(mockConfig);

			expect(result).toEqual({
				url: "https://example.com/929",
				lastModified: mockConfig.lastModified,
				changeFrequency: "daily",
				priority: 0.9,
			});
		});
	});

	describe("generateParashaIndexEntry", () => {
		it("returns the פרשה landing entry only", () => {
			const result = generateParashaIndexEntry(mockConfig);

			expect(result).toEqual({
				url: "https://example.com/פרשה",
				lastModified: mockConfig.lastModified,
				changeFrequency: "monthly",
				priority: 0.7,
			});
		});
	});

	describe("generateParashaUnitEntries", () => {
		it("lists exactly the 54 canonical readings without query variants", () => {
			const entries = generateParashaUnitEntries(mockConfig);
			expect(entries).toHaveLength(54);
			expect(entries.map((entry) => entry.url)).toEqual(
				getAllParashaUnits().map(
					(unit) => `https://example.com/פרשה/${unit.slug}`,
				),
			);
			// Canonical Hebrew-name slugs only (issue #2738) — no numeric
			// ids, aliases, ASCII root, or query variants.
			expect(
				entries.every((entry) =>
					/^https:\/\/example\.com\/פרשה\/[א-ת-]+$/.test(
						decodeURIComponent(entry.url),
					),
				),
			).toBe(true);
		});
	});

	describe("generateTiqqunEntries", () => {
		it("lists the hub and one canonical page per parasha and special day", () => {
			expect(
				generateTiqqunEntries(mockConfig).map((entry) => entry.url),
			).toEqual([
				"https://example.com/תיקון-קוראים",
				...getAllParashaUnits().map(
					(unit) => `https://example.com/תיקון-קוראים/${unit.slug}`,
				),
				...getParashaOccasions().map(
					({ slug }) => `https://example.com/תיקון-קוראים/${slug}`,
				),
			]);
		});
	});

	describe("generatePerekEntries", () => {
		it("returns 929 perek entries", () => {
			const result = generatePerekEntries(mockConfig);

			expect(result).toHaveLength(929);
		});

		it("generates sequential perek URLs from 1 to 929 with every published image", () => {
			const result = generatePerekEntries(mockConfig, {
				1: [
					{ src: "https://images.example.com/sample.webp" } as never,
					{ src: "https://images.example.com/second.webp" } as never,
				],
			});

			expect(result[0].url).toBe("https://example.com/929/1");
			expect(result[928].url).toBe("https://example.com/929/929");
			expect(result[0].images).toEqual([
				"https://images.example.com/sample.webp",
				"https://images.example.com/second.webp",
			]);
			expect(result[1].images).toBeUndefined();
		});

		it("sets monthly change frequency for perakim", () => {
			const result = generatePerekEntries(mockConfig);

			result.forEach((entry) => {
				expect(entry.changeFrequency).toBe("monthly");
			});
		});

		it("sets priority 0.8 for perakim", () => {
			const result = generatePerekEntries(mockConfig);

			result.forEach((entry) => {
				expect(entry.priority).toBe(0.8);
			});
		});
	});

	describe("generateArticleEntries", () => {
		const mockArticles = [
			{ articleId: 10, perekId: 1 },
			{ articleId: 20, perekId: 1 },
			{ articleId: 30, perekId: 5 },
		];

		it("returns article entries for provided pairs", () => {
			const result = generateArticleEntries(mockConfig, mockArticles);

			expect(result).toHaveLength(3);
			expect(result[0].url).toBe("https://example.com/929/1/10");
			expect(result[1].url).toBe("https://example.com/929/1/20");
			expect(result[2].url).toBe("https://example.com/929/5/30");
		});

		it("returns empty array when no articles provided", () => {
			const result = generateArticleEntries(mockConfig, []);

			expect(result).toHaveLength(0);
		});

		it("sets monthly change frequency for articles", () => {
			const result = generateArticleEntries(mockConfig, mockArticles);

			result.forEach((entry) => {
				expect(entry.changeFrequency).toBe("monthly");
			});
		});

		it("sets priority 0.7 for articles", () => {
			const result = generateArticleEntries(mockConfig, mockArticles);

			result.forEach((entry) => {
				expect(entry.priority).toBe(0.7);
			});
		});
	});

	describe("generateAuthorsIndexEntry", () => {
		it("returns authors index page with correct properties", () => {
			const result = generateAuthorsIndexEntry(mockConfig);

			expect(result).toEqual({
				url: "https://example.com/929/authors",
				lastModified: mockConfig.lastModified,
				changeFrequency: "monthly",
				priority: 0.7,
			});
		});
	});

	describe("generateAuthorEntries", () => {
		it("returns author entries for provided name slugs", () => {
			const slugs = ["הרב לדוגמא שליטא", "הרב לדוגמא זל", "רב אחר"];
			const result = generateAuthorEntries(mockConfig, slugs);

			expect(result).toHaveLength(3);
			expect(result[0].url).toBe(
				`https://example.com/929/authors/${encodeURIComponent("הרב לדוגמא שליטא")}`,
			);
			expect(result[1].url).toBe(
				`https://example.com/929/authors/${encodeURIComponent("הרב לדוגמא זל")}`,
			);
			expect(result[2].url).toBe(
				`https://example.com/929/authors/${encodeURIComponent("רב אחר")}`,
			);
		});

		it("returns empty array when no author slugs provided", () => {
			const result = generateAuthorEntries(mockConfig, []);

			expect(result).toHaveLength(0);
		});

		it("sets monthly change frequency for authors", () => {
			const result = generateAuthorEntries(mockConfig, ["a", "b"]);

			result.forEach((entry) => {
				expect(entry.changeFrequency).toBe("monthly");
			});
		});

		it("sets priority 0.6 for authors", () => {
			const result = generateAuthorEntries(mockConfig, ["a", "b"]);

			result.forEach((entry) => {
				expect(entry.priority).toBe(0.6);
			});
		});
	});

	describe("generatePediaEntries", () => {
		it("returns pedia entries for provided unique names", () => {
			const uniqueNames = ["יעקב", "שמשון"];
			const result = generatePediaEntries(mockConfig, uniqueNames);

			expect(result).toHaveLength(2);
			expect(result[0].url).toBe(
				`https://example.com/pedia/${encodeURIComponent("יעקב")}`,
			);
			expect(result[1].url).toBe(
				`https://example.com/pedia/${encodeURIComponent("שמשון")}`,
			);
		});

		it("returns empty array when no unique names provided", () => {
			const result = generatePediaEntries(mockConfig, []);

			expect(result).toHaveLength(0);
		});

		it("sets monthly change frequency for pedia entries", () => {
			const result = generatePediaEntries(mockConfig, ["יעקב"]);

			result.forEach((entry) => {
				expect(entry.changeFrequency).toBe("monthly");
			});
		});

		it("sets priority 0.7 for pedia entries", () => {
			const result = generatePediaEntries(mockConfig, ["יעקב"]);

			result.forEach((entry) => {
				expect(entry.priority).toBe(0.7);
			});
		});
	});

	describe("generateSitemapEntries", () => {
		it("returns all entries combined", () => {
			const result = generateSitemapEntries(mockConfig);

			// 1 root + 7 sections + 1 929 index + 929 perakim + 1 authors index
			// + pedia static entries + the parasha hub and 54 base readings
			const expectedLength =
				1 +
				SITEMAP_SECTIONS.length +
				1 +
				TOTAL_PERAKIM +
				1 +
				PEDIA_STATIC_COUNT +
				READING_STATIC_COUNT +
				MOADIM_STATIC_COUNT;
			expect(result).toHaveLength(expectedLength);
		});

		it("excludes every Masora URL and lists only the 55 base Parasha URLs", () => {
			const result = generateSitemapEntries(mockConfig);

			expect(
				result.some((entry) =>
					/\/(?:מסורה|masora)(?:\/|$)/.test(decodeURIComponent(entry.url)),
				),
			).toBe(false);
			const parashaUrls = result.filter((entry) => entry.url.includes("/פרשה"));
			expect(parashaUrls).toHaveLength(PARASHA_STATIC_COUNT);
			expect(parashaUrls[0].url).toBe("https://example.com/פרשה");
			expect(parashaUrls.every((entry) => !entry.url.includes("?"))).toBe(true);
		});

		it("has root entry first with highest priority", () => {
			const result = generateSitemapEntries(mockConfig);

			expect(result[0].url).toBe("https://example.com");
			expect(result[0].priority).toBe(1);
		});

		it("has section entries after root", () => {
			const result = generateSitemapEntries(mockConfig);

			SITEMAP_SECTIONS.forEach((section, index) => {
				expect(result[1 + index].url).toBe(`https://example.com/${section}`);
			});
		});

		it("has 929 index after sections", () => {
			const result = generateSitemapEntries(mockConfig);

			const indexPosition = 1 + SITEMAP_SECTIONS.length;
			expect(result[indexPosition].url).toBe("https://example.com/929");
		});

		it("has perek entries after 929 index", () => {
			const result = generateSitemapEntries(mockConfig);

			const perekStartPosition = 1 + SITEMAP_SECTIONS.length + 1;
			expect(result[perekStartPosition].url).toBe("https://example.com/929/1");
			expect(result[perekStartPosition + TOTAL_PERAKIM - 1].url).toBe(
				"https://example.com/929/929",
			);
		});

		it("has authors index after perek entries when no articles", () => {
			const result = generateSitemapEntries(mockConfig);

			const authorsIndexPosition =
				1 + SITEMAP_SECTIONS.length + 1 + TOTAL_PERAKIM;
			expect(result[authorsIndexPosition].url).toBe(
				"https://example.com/929/authors",
			);
		});

		it("includes article entries between perakim and authors index", () => {
			const mockArticles = [
				{ articleId: 10, perekId: 1 },
				{ articleId: 20, perekId: 5 },
			];
			const result = generateSitemapEntries(mockConfig, [], mockArticles);

			const articleStartPosition =
				1 + SITEMAP_SECTIONS.length + 1 + TOTAL_PERAKIM;
			expect(result[articleStartPosition].url).toBe(
				"https://example.com/929/1/10",
			);
			expect(result[articleStartPosition + 1].url).toBe(
				"https://example.com/929/5/20",
			);

			// Authors index follows articles
			expect(result[articleStartPosition + 2].url).toBe(
				"https://example.com/929/authors",
			);
		});

		it("includes author entries when author slugs provided", () => {
			const slugs = ["הרב א", "הרב ב", "הרב ג"];
			const result = generateSitemapEntries(mockConfig, slugs);

			// 1 root + 6 sections + 1 929 index + 929 perakim + 1 authors index + 3 authors + 1 מסורה + 1 פרשה landing
			const expectedLength =
				1 +
				SITEMAP_SECTIONS.length +
				1 +
				TOTAL_PERAKIM +
				1 +
				3 +
				PEDIA_STATIC_COUNT +
				READING_STATIC_COUNT +
				MOADIM_STATIC_COUNT;
			expect(result).toHaveLength(expectedLength);

			// Author pages come right before the pedia landing/category block
			// The מועדים block, then the Parasha hub/readings, follow it.
			const authorEnd =
				result.length -
				PEDIA_STATIC_COUNT -
				READING_STATIC_COUNT -
				MOADIM_STATIC_COUNT;
			expect(result[authorEnd - 1].url).toBe(
				`https://example.com/929/authors/${encodeURIComponent("הרב ג")}`,
			);
			expect(result[authorEnd - 2].url).toBe(
				`https://example.com/929/authors/${encodeURIComponent("הרב ב")}`,
			);
			expect(result[authorEnd - 3].url).toBe(
				`https://example.com/929/authors/${encodeURIComponent("הרב א")}`,
			);
		});

		it("includes both articles and authors when both provided", () => {
			const mockArticles = [
				{ articleId: 10, perekId: 1 },
				{ articleId: 30, perekId: 5 },
			];
			const slugs = ["הרב א", "הרב ב"];
			const result = generateSitemapEntries(mockConfig, slugs, mockArticles);

			// 1 root + 6 sections + 1 929 index + 929 perakim + 2 articles + 1 authors index + 2 authors + 1 מסורה + 1 פרשה landing
			const expectedLength =
				1 +
				SITEMAP_SECTIONS.length +
				1 +
				TOTAL_PERAKIM +
				2 +
				1 +
				2 +
				PEDIA_STATIC_COUNT +
				READING_STATIC_COUNT +
				MOADIM_STATIC_COUNT;
			expect(result).toHaveLength(expectedLength);

			// Check articles are present
			const urls = result.map((e) => e.url);
			expect(urls).toContain("https://example.com/929/1/10");
			expect(urls).toContain("https://example.com/929/5/30");

			// Check authors are present
			expect(urls).toContain(
				`https://example.com/929/authors/${encodeURIComponent("הרב א")}`,
			);
			expect(urls).toContain(
				`https://example.com/929/authors/${encodeURIComponent("הרב ב")}`,
			);
		});

		it("appends pedia entries after author entries", () => {
			const slugs = ["הרב א"];
			const pediaNames = ["יעקב", "שמשון"];
			const result = generateSitemapEntries(
				mockConfig,
				slugs,
				[],
				[],
				pediaNames,
			);

			// Pedia URLs sit just before the מועדים landing and the
			// Parasha hub and readings that close the sitemap.
			const pediaEnd =
				result.length - READING_STATIC_COUNT - MOADIM_STATIC_COUNT;
			expect(result[pediaEnd - 2].url).toBe(
				`https://example.com/pedia/${encodeURIComponent("יעקב")}`,
			);
			expect(result[pediaEnd - 1].url).toBe(
				`https://example.com/pedia/${encodeURIComponent("שמשון")}`,
			);
			expect(result[pediaEnd].url).toBe("https://example.com/מועדים");
		});

		it("appends one canonical URL per published moed after the landing", () => {
			const result = generateSitemapEntries(mockConfig, [], [], [], [], {}, [
				"פסח",
				"חנוכה",
			]);

			const tail = result.length - READING_STATIC_COUNT;
			expect(result[tail - 3].url).toBe("https://example.com/מועדים");
			expect(result[tail - 2].url).toBe("https://example.com/מועדים/פסח");
			expect(result[tail - 1].url).toBe("https://example.com/מועדים/חנוכה");
		});

		it("omits pedia entry URLs when no unique names provided", () => {
			const result = generateSitemapEntries(mockConfig);

			const urls = result.map((e) => e.url);
			// Category listings remain; only per-entry URLs are absent.
			expect(urls).toContain(`https://example.com/pedia/אישים`);
			expect(urls.filter((url) => url.includes("/pedia"))).toHaveLength(
				PEDIA_STATIC_COUNT,
			);
		});
	});
});

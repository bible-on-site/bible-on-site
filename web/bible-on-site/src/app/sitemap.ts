import type { MetadataRoute } from "next";
import {
	getParashaOccasions,
	getParashaUnitById,
	getParashaUnitCount,
	PARASHA_DIVISION,
} from "../data/parasha/parasha-units";
import type { ArticlePerekPair } from "../lib/articles";
import { getAllArticlePerekIdPairs } from "../lib/articles";
import {
	getPublishedMoedSlugs,
	MOADIM_ROOT,
	moedHref,
} from "../lib/moadim";
import { getAllAuthorSlugs } from "../lib/authors";
import { getAllPerushPerekNamePairs } from "../lib/perushim";
import { SITE_ORIGIN } from "../lib/seo/jsonld";
import type { PerekIllustration } from "../lib/seo/perek-illustrations";
import { getPerekImagesByChapter } from "../lib/seo/perek-images-data";
import { TIQQUN_ROOT, tiqqunHref } from "../lib/tiqqun";
import { CATEGORY_SLUGS, categoryHref } from "../lib/tanahpedia/category-slug";
import { getAllEntryUniqueNames } from "../lib/tanahpedia/service";
import type { CategoryKey } from "../lib/tanahpedia/types";

// Serve the build-time snapshot until the next release. Content-driven refresh
// is a separate improvement tracked in #2398; request APIs must not disable SSG.
export const dynamic = "error";
export const revalidate = false;

/**
 * Static section paths for the sitemap
 */
export const SITEMAP_SECTIONS = [
	"לוח",
	"dailyBulletin",
	"whatsappGroup",
	"dailyBulletin/join/email",
	"tos",
	"app",
	"contact",
	"donation",
] as const;

/**
 * Total number of perakim in the 929 cycle
 */
export const TOTAL_PERAKIM = 929;

/**
 * Perush-Perek pair for sitemap generation
 */
export interface PerushPerekPair {
	perekId: number;
	perushName: string;
}

export interface SitemapConfig {
	baseUrl: string;
	/** Set only when a page's actual last significant update is known. */
	lastModified?: Date;
}

/**
 * Generates the root URL entry for the sitemap
 */
export function generateRootEntry(
	config: SitemapConfig,
): MetadataRoute.Sitemap[0] {
	return {
		url: config.baseUrl,
		lastModified: config.lastModified,
		changeFrequency: "daily",
		priority: 1,
	};
}

/**
 * Generates section URL entries for the sitemap
 */
export function generateSectionEntries(
	config: SitemapConfig,
): MetadataRoute.Sitemap {
	return SITEMAP_SECTIONS.map((section) => ({
		url: `${config.baseUrl}/${section}`,
		lastModified: config.lastModified,
		changeFrequency: "monthly" as const,
		priority: 0.5,
	}));
}

/**
 * Generates the 929 index page entry
 */
export function generate929IndexEntry(
	config: SitemapConfig,
): MetadataRoute.Sitemap[0] {
	return {
		url: `${config.baseUrl}/929`,
		lastModified: config.lastModified,
		changeFrequency: "daily",
		priority: 0.9,
	};
}

/**
 * Generates the פרשה landing entry. Unlike the noindex מסורה section,
 * the weekly parasha hub and its 54 base readings are indexable.
 */
export function generateParashaIndexEntry(
	config: SitemapConfig,
): MetadataRoute.Sitemap[0] {
	return {
		url: `${config.baseUrl}/פרשה`,
		lastModified: config.lastModified,
		changeFrequency: "monthly",
		priority: 0.7,
	};
}

/** One canonical base URL per parasha; presentation/content variants stay out. */
export function generateParashaUnitEntries(
	config: SitemapConfig,
): MetadataRoute.Sitemap {
	return Array.from({ length: getParashaUnitCount() }, (_, index) => ({
		url: `${config.baseUrl}${PARASHA_DIVISION.rootPath}/${getParashaUnitById(index + 1).slug}`,
		lastModified: config.lastModified,
		changeFrequency: "monthly" as const,
		priority: 0.7,
	}));
}

/** The תיקון קוראים hub and its page per parasha and special day. */
export function generateTiqqunEntries(
	config: SitemapConfig,
): MetadataRoute.Sitemap {
	const paths = [
		TIQQUN_ROOT,
		...Array.from({ length: getParashaUnitCount() }, (_, index) =>
			tiqqunHref(getParashaUnitById(index + 1).slug),
		),
		...getParashaOccasions().map(({ slug }) => tiqqunHref(slug)),
	];
	return paths.map((path) => ({
		url: `${config.baseUrl}${path}`,
		lastModified: config.lastModified,
		changeFrequency: "monthly" as const,
		priority: 0.6,
	}));
}

/**
 * Generates all 929 perek URL entries
 */
export function generatePerekEntries(
	config: SitemapConfig,
	imagesByPerek: Record<number, PerekIllustration[]> = {},
): MetadataRoute.Sitemap {
	return Array.from({ length: TOTAL_PERAKIM }, (_, i) => {
		const images = imagesByPerek[i + 1] ?? [];
		return {
			url: `${config.baseUrl}/929/${i + 1}`,
			lastModified: config.lastModified,
			changeFrequency: "monthly" as const,
			priority: 0.8,
			...(images.length ? { images: images.map((image) => image.src) } : {}),
		};
	});
}

/**
 * Generates article URL entries for the sitemap
 */
export function generateArticleEntries(
	config: SitemapConfig,
	articles: ArticlePerekPair[],
): MetadataRoute.Sitemap {
	return articles.map((article) => ({
		url: `${config.baseUrl}/929/${article.perekId}/${article.articleId}`,
		lastModified: config.lastModified,
		changeFrequency: "monthly" as const,
		priority: 0.7,
	}));
}

/**
 * Generates the authors index page entry
 */
export function generateAuthorsIndexEntry(
	config: SitemapConfig,
): MetadataRoute.Sitemap[0] {
	return {
		url: `${config.baseUrl}/929/authors`,
		lastModified: config.lastModified,
		changeFrequency: "monthly",
		priority: 0.7,
	};
}

/**
 * Generates author page URL entries using normalised-name slugs.
 */
export function generateAuthorEntries(
	config: SitemapConfig,
	authorSlugs: string[],
): MetadataRoute.Sitemap {
	return authorSlugs.map((slug) => ({
		url: `${config.baseUrl}/929/authors/${encodeURIComponent(slug)}`,
		lastModified: config.lastModified,
		changeFrequency: "monthly" as const,
		priority: 0.6,
	}));
}

/**
 * Generates perush URL entries for the sitemap
 */
export function generatePerushEntries(
	config: SitemapConfig,
	perushim: PerushPerekPair[],
): MetadataRoute.Sitemap {
	return perushim.map((perush) => ({
		url: `${config.baseUrl}/929/${perush.perekId}/${encodeURIComponent(perush.perushName)}`,
		lastModified: config.lastModified,
		changeFrequency: "monthly" as const,
		priority: 0.7,
	}));
}

/**
 * Generates Tanahpedia entry (pedia) URL entries for the sitemap.
 * Entries live at the short `/pedia/<uniqueName>` route.
 */
export function generatePediaEntries(
	config: SitemapConfig,
	entryUniqueNames: string[],
): MetadataRoute.Sitemap {
	return entryUniqueNames.map((uniqueName) => ({
		url: `${config.baseUrl}/pedia/${encodeURIComponent(uniqueName)}`,
		lastModified: config.lastModified,
		changeFrequency: "monthly" as const,
		priority: 0.7,
	}));
}

/**
 * Generates the Tanahpedia landing page entry (`/pedia`).
 */
export function generatePediaIndexEntry(
	config: SitemapConfig,
): MetadataRoute.Sitemap[0] {
	return {
		url: `${config.baseUrl}/pedia`,
		lastModified: config.lastModified,
		changeFrequency: "daily",
		priority: 0.9,
	};
}

/**
 * Generates the Hebrew-slug category listing entries (`/pedia/<category>`).
 */
export function generatePediaCategoryEntries(
	config: SitemapConfig,
): MetadataRoute.Sitemap {
	return (Object.keys(CATEGORY_SLUGS) as CategoryKey[]).map((key) => ({
		url: `${config.baseUrl}${categoryHref(key)}`,
		lastModified: config.lastModified,
		changeFrequency: "weekly" as const,
		priority: 0.8,
	}));
}

/**
 * Generates the מועדים על הפרק landing entry (#3101). The catalogue is
 * indexable; unpublished moadim never reach the slug list.
 */
export function generateMoadimIndexEntry(
	config: SitemapConfig,
): MetadataRoute.Sitemap[0] {
	return {
		url: `${config.baseUrl}${MOADIM_ROOT}`,
		lastModified: config.lastModified,
		changeFrequency: "monthly",
		priority: 0.7,
	};
}

/** One canonical Hebrew-slug URL per published moed. */
export function generateMoedEntries(
	config: SitemapConfig,
	moedSlugs: string[],
): MetadataRoute.Sitemap {
	return moedSlugs.map((slug) => ({
		url: `${config.baseUrl}${moedHref(slug)}`,
		lastModified: config.lastModified,
		changeFrequency: "monthly" as const,
		priority: 0.7,
	}));
}

/**
 * Generates the complete sitemap entries (pure function for testing)
 */
export function generateSitemapEntries(
	config: SitemapConfig,
	authorSlugs: string[] = [],
	articles: ArticlePerekPair[] = [],
	perushim: PerushPerekPair[] = [],
	pediaUniqueNames: string[] = [],
	imagesByPerek: Record<number, PerekIllustration[]> = {},
	moedSlugs: string[] = [],
): MetadataRoute.Sitemap {
	return [
		generateRootEntry(config),
		...generateSectionEntries(config),
		generate929IndexEntry(config),
		...generatePerekEntries(config, imagesByPerek),
		...generateArticleEntries(config, articles),
		...generatePerushEntries(config, perushim),
		generateAuthorsIndexEntry(config),
		...generateAuthorEntries(config, authorSlugs),
		generatePediaIndexEntry(config),
		...generatePediaCategoryEntries(config),
		...generatePediaEntries(config, pediaUniqueNames),
		generateMoadimIndexEntry(config),
		...generateMoedEntries(config, moedSlugs),
		generateParashaIndexEntry(config),
		...generateParashaUnitEntries(config),
		...generateTiqqunEntries(config),
	];
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
	// Fetch build-time data for sitemap entries in parallel. Perushim load via a
	// single bulk query rather than one lookup per perek.
	const [
		authorSlugs,
		articles,
		pediaUniqueNames,
		imagesByPerek,
		perushPerekPairs,
		moedSlugs,
	] = await Promise.all([
		getAllAuthorSlugs(),
		getAllArticlePerekIdPairs(),
		getAllEntryUniqueNames(),
		getPerekImagesByChapter(),
		getAllPerushPerekNamePairs(),
		getPublishedMoedSlugs(),
	]);

	return generateSitemapEntries(
		{
			baseUrl: SITE_ORIGIN,
		},
		authorSlugs,
		articles,
		perushPerekPairs,
		pediaUniqueNames,
		imagesByPerek,
		moedSlugs,
	);
}

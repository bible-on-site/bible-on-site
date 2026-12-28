import { primaryPerekImage } from "@/lib/seo/perek-illustrations";
import type { Metadata } from "next";
import { unstable_cache } from "next/cache";
import { Suspense } from "react";
import { ReadingProgress } from "@/app/components/ReadingProgress";
import { ReadingTime } from "@/app/components/ReadingTime";
import { loadRecitation } from "@/lib/recitation-loader";
import { getAdjacentPereks, getPerekByPerekId } from "../../../data/perek-dto";
import { getPerekIdsForSefer, getSeferByName } from "../../../data/sefer-dto";
import {
	getArticleSummariesByPerekId,
	getFurtherReadingSummariesByPerekId,
} from "../../../lib/articles";
import { authorPortraitCacheKey } from "../../../lib/authors/portrait-snapshot";
import { getPerekDedications } from "../../../lib/dedications/loaders";
import { getPerushimByPerekId } from "../../../lib/perushim";
import {
	getPerekMetric,
	getPerekProgressUnits,
	metricOrFallback,
} from "../../../lib/reading-metrics";
import {
	COLLECTION_TAGS,
	cachedPerKey,
	perekArticlesTag,
	perekPerushimTag,
} from "../../../lib/revalidate/tags";
import { buildPerekGraph } from "../../../lib/seo/core-jsonld";
import { pageMetadata } from "../../../lib/seo/opengraph";
import { getPerekImagesByChapter } from "../../../lib/seo/perek-images-data";
import { partitionPerekIllustrations } from "../../../lib/seo/perek-illustrations";
import { fetchAllEntityRefs } from "../../../lib/tanahpedia/perek-entity-refs";
import {
	DedicationLines,
	dedicationLines,
} from "../../components/dedications/DedicationLines";
import { JsonLd } from "../../components/JsonLd";
import Breadcrumb from "./components/Breadcrumb";
import { PerekHeading } from "./components/PerekHeading";
import { PerekIntro } from "./components/PerekIntro";
import { PerekNav } from "./components/PerekNav";
import { PerekRelatedSections } from "./components/PerekRelatedSections";
import { PerekSeferComposite } from "./components/PerekSeferComposite";
import { PerekText } from "./components/PerekText";
import styles from "./page.module.css";
// perakim are a closed list — no fallback rendering for unknown IDs.
export const dynamicParams = false;

/**
 * Cache article summaries (no full content) with on-demand revalidation support.
 *
 * IMPORTANT: We use on-demand revalidation only (no periodic/time-based revalidation).
 * Periodic revalidation should be avoided because:
 * - It causes unpredictable cache invalidation across server instances
 * - It can lead to stale data being served inconsistently
 * - It makes debugging cache issues difficult
 * - On-demand revalidation provides precise control over when content updates
 *
 * To invalidate:
 * - One perek's articles: revalidateTag('perek:{perekId}:articles') — the
 *   entity-scoped tag `/api/revalidate` resolves from an article change.
 * - All articles: revalidateTag('articles')
 * - Single page: revalidatePath('/929/{perekId}')
 */
const getCachedArticleSummaries = cachedPerKey(
	authorPortraitCacheKey("article-summaries"),
	(perekId: number) => String(perekId),
	(key) => [COLLECTION_TAGS.articles, perekArticlesTag(Number(key))],
	(perekId: number) => getArticleSummariesByPerekId(perekId),
);

/**
 * The perek's לקריאה נוספת list (#3752): verified secondary coverage —
 * articles primarily attached elsewhere that discuss a source in this
 * perek. Shares the `perek:{id}:articles` tag: a covering-row change is an
 * article change, and the dependency resolver expires the covered perek's
 * tag on either side of it (old ∪ live covering rows).
 */
const getCachedFurtherReading = cachedPerKey(
	authorPortraitCacheKey("further-reading-summaries"),
	(perekId: number) => String(perekId),
	(key) => [COLLECTION_TAGS.articles, perekArticlesTag(Number(key))],
	(perekId: number) => getFurtherReadingSummariesByPerekId(perekId),
);

/** Cache perushim summaries per perek (same caching strategy as articles). */
const getCachedPerushim = cachedPerKey(
	"perushim",
	(perekId: number) => String(perekId),
	(key) => [COLLECTION_TAGS.perushim, perekPerushimTag(Number(key))],
	(perekId: number) => getPerushimByPerekId(perekId),
);

/**
 * Perek word counts decorate fixed canonical content (#2607) — the metric can
 * only change on a counting-policy redeploy, so the same `perushim`-style
 * build-time cache is correct: `reading-metrics` tag lets an operator flush it
 * explicitly without waiting for a deploy.
 */
const getCachedPerekMetric = unstable_cache(
	async (perekId: number) => getPerekMetric(perekId),
	["perek-metric"],
	{
		tags: ["reading-metrics"],
		revalidate: false,
	},
);

/** Per-pasuk progress units — the same cache contract as the metric row. */
const getCachedPerekProgressUnits = unstable_cache(
	async (perekId: number) => getPerekProgressUnits(perekId),
	["perek-progress-units"],
	{
		tags: ["reading-metrics"],
		revalidate: false,
	},
);
export async function generateMetadata({
	params,
}: {
	params: Promise<{ number: string }>;
}): Promise<Metadata> {
	const { number } = await params;
	const perekId = Number.parseInt(number, 10);
	const perekObj = getPerekByPerekId(perekId);
	const illustration = primaryPerekImage(
		(await getPerekImagesByChapter())[perekId] ?? [],
		perekId,
	);
	const title = `${perekObj.source} | תנ"ך על הפרק`;
	const description =
		illustration?.description ??
		`קריאת ${perekObj.source} בתנ"ך, עם פירושים ומאמרים על הפרק.`;
	return {
		...pageMetadata({
			title,
			description,
			canonical: `/929/${perekId}`,
			image: illustration
				? {
						url: illustration.socialSrc,
						width: illustration.socialWidth,
						height: illustration.socialHeight,
						alt: illustration.alt,
					}
				: undefined,
		}),
		...(illustration
			? {
					robots: {
						googleBot: { "max-image-preview": "large" as const },
					},
				}
			: {}),
	};
}
export default async function Perek({
	params,
}: {
	params: Promise<{ number: string }>;
}) {
	const { number } = await params;
	const perekId = Number.parseInt(number, 10); // convert string to number
	const perekObj = getPerekByPerekId(perekId);
	const recitation = loadRecitation(perekObj);
	const sefer = getSeferByName(perekObj.sefer);
	const perekIds = getPerekIdsForSefer(sefer);
	// The metric is optional decoration — a failed read renders the page
	// badge-less rather than erroring, and stays uncached so the next render
	// retries. getCachedPerekMetric itself only caches a successful read.
	const [
		articles,
		furtherArticles,
		perushim,
		perekMetric,
		perekProgressUnits,
		entityRefsByPerek,
		imagesByPerek,
		perekDedications,
	] = await Promise.all([
		getCachedArticleSummaries(perekId),
		getCachedFurtherReading(perekId),
		getCachedPerushim(perekId),
		metricOrFallback(`perek ${perekId}`, null, () =>
			getCachedPerekMetric(perekId),
		),
		metricOrFallback(`perek ${perekId} progress`, [], () =>
			getCachedPerekProgressUnits(perekId),
		),
		fetchAllEntityRefs(perekIds),
		getPerekImagesByChapter(),
		getPerekDedications(perekId),
	]);
	// Fetch through the same canonical sefer batches the reader uses. Only the
	// current perek is serialized below; the broader result stays server-side and
	// lets all perakim in a sefer share the existing warm batch cache entries.
	const entityRefs = entityRefsByPerek[perekId] ?? [];
	// The flipbook reads chapter text from its lazily loaded sefer payload;
	// do not serialize another copy into every route's client props.
	const bookPerekObj = { ...perekObj, pesukim: [], recitation: undefined };
	const { prev: prevPerek, next: nextPerek } = getAdjacentPereks(perekId);

	// Dedications (#2731): the flat page renders the perek's whole
	// applicable set — direct perek scopes plus sefer/helek ancestors.
	const flatPageLines = dedicationLines(perekDedications);
	const illustrationPlacement = partitionPerekIllustrations(
		imagesByPerek[perekId] ?? [],
		perekId,
		perekObj.pesukim.length,
	);

	return (
		<>
			<JsonLd
				data={buildPerekGraph(
					perekObj,
					imagesByPerek[perekId] ?? [],
					recitation,
					perekMetric,
				)}
			/>
			<PerekSeferComposite
				perekObj={bookPerekObj}
				articles={articles}
				furtherArticles={furtherArticles}
				perushim={perushim}
				perekIds={perekIds}
				entityRefs={entityRefs}
				images={imagesByPerek[perekId] ?? []}
				perekPasukUnits={perekProgressUnits}
				perekMetric={perekMetric}
			/>
			<Suspense>
				<main className={`${styles.perekContainer} seo-content`}>
					<ReadingProgress
						units={perekProgressUnits}
						scroller={`.${styles.perekContainer}`}
						content={`.${styles.perekText}`}
						unitSelector="#pasuk-{key}"
					/>
					<Breadcrumb perekObj={perekObj} />
					<PerekHeading perekObj={perekObj} />
					<DedicationLines lines={flatPageLines} />
					<ReadingTime
						estimatedSeconds={perekMetric?.estimatedSeconds}
						className={styles.readingTime}
					/>
					<PerekIntro
						images={illustrationPlacement.introduction}
						priorityImageId={illustrationPlacement.priorityImageId}
					/>
					<PerekText
						perekObj={perekObj}
						entityRefs={entityRefs}
						imagesByPasuk={illustrationPlacement.byPasuk}
						priorityImageId={illustrationPlacement.priorityImageId}
					/>
					<PerekNav prev={prevPerek} next={nextPerek} />

					<PerekRelatedSections
						perekId={perekId}
						perushim={perushim}
						articles={articles}
						furtherArticles={furtherArticles}
					/>
				</main>
			</Suspense>
		</>
	);
}

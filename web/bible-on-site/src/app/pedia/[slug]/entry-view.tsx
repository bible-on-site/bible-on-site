import DOMPurify from "isomorphic-dompurify";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { cache } from "react";
import {
	DedicationLines,
	dedicationLines,
} from "@/app/components/dedications/DedicationLines";
import { JsonLd } from "@/app/components/JsonLd";
import { ReadingProgress } from "@/app/components/ReadingProgress";
import { ReadingTime } from "@/app/components/ReadingTime";
import { getEntryDedications } from "@/lib/dedications/loaders";
import { demoteHeadings } from "@/lib/html-headings";
import { getEntryProgressUnits, metricOrFallback } from "@/lib/reading-metrics";
import { plainText } from "@/lib/seo/jsonld";
import { NOT_FOUND_METADATA } from "@/lib/seo/missing-page";
import { pageMetadata } from "@/lib/seo/opengraph";
import { sameAsFor } from "@/lib/seo/same-as";
import { buildEntryGraph } from "@/lib/seo/tanahpedia-jsonld";
import { categoryHref } from "@/lib/tanahpedia/category-slug";
import { getCachedEntityTypeEntrySummaries } from "@/lib/tanahpedia/loaders";
import { normalizeFootnoteHtml } from "@/lib/tanahpedia/normalize-footnotes";
import {
	ENTITY_TYPE_LABELS,
	getAllEntrySummaries,
	getEntityImagesForEntry,
	getEntryByUniqueName,
	getEntryImages,
	getEntryOccurrences,
	getPersonFamilySummary,
	getPersonPlaceFacts,
	getPlaceMapMarkersForEntry,
} from "@/lib/tanahpedia/service";
import {
	entryHref,
	resolveSynonymSlug,
} from "@/lib/tanahpedia/synonym-resolution";
import type { CategoryKey, EntityType } from "@/lib/tanahpedia/types";
import { normalizedUniqueNameFromParam } from "@/lib/tanahpedia/unique-name-param";
import { EntryImageGallery } from "../components/EntryImageGallery";
import { EntryOccurrencesTable } from "../components/EntryOccurrencesTable";
import { PersonFamilyTree } from "../components/PersonFamilyTree";
import { PersonPlaceFactsSection } from "../components/PersonPlaceFacts";
import { TanahpediaBreadcrumb } from "../components/TanahpediaBreadcrumb";
import { TanahpediaPlacesMap } from "../components/TanahpediaPlacesMap";
import styles from "../page.module.css";
import {
	DisambiguationView,
	disambiguationMetadata,
} from "./disambiguation-view";

/* React cache() memoizes per request, so generateMetadata and EntryView share
   one entry fetch (3 queries) and one JSDOM/DOMPurify normalization pass over
   the full content instead of paying both twice per render. */
const getEntry = cache(getEntryByUniqueName);
const prepareEntryContentHtml = cache((content: string) =>
	DOMPurify.sanitize(normalizeFootnoteHtml(demoteHeadings(content))),
);

export async function entryMetadata(slug: string): Promise<Metadata> {
	const name = normalizedUniqueNameFromParam(slug);
	const entry = await getEntry(name);
	if (!entry) {
		const resolution = await resolveSynonymSlug(name);
		if (resolution.kind === "disambiguation") {
			return disambiguationMetadata(name);
		}
		// Missing-page metadata only for a confirmed-missing slug: a lookup
		// failure propagates so the stale page (or a failed render) is kept
		// instead of caching a false negative. The shared contract keeps
		// every 404's title/OG identical to app/not-found (issue #2935).
		return NOT_FOUND_METADATA;
	}
	/* Stored footnote markers are decorative — normalized HTML keeps them
	   out of the extracted description (#2615). */
	const fromContent = entry.content
		? plainText(prepareEntryContentHtml(entry.content), 200)
		: "";
	return pageMetadata({
		title: `${entry.title} | תנכפדיה`,
		description: fromContent.length > 0 ? fromContent : entry.title,
		canonical: entryHref(entry.uniqueName),
	});
}

export async function EntryView({ slug }: { slug: string }) {
	const name = normalizedUniqueNameFromParam(slug);
	const entry = await getEntry(name);
	if (!entry) {
		const resolution = await resolveSynonymSlug(name);
		if (resolution.kind === "alias") {
			permanentRedirect(entryHref(resolution.target.uniqueName));
		}
		if (resolution.kind === "disambiguation") {
			return <DisambiguationView name={name} targets={resolution.targets} />;
		}
		notFound();
	}

	// Get the primary entity type for breadcrumb (use first entity if available)
	const primaryEntityType =
		entry.entities.length > 0
			? (entry.entities[0].entityType as CategoryKey)
			: null;

	// A load failure rejects the render rather than caching a page missing
	// its breadcrumb/family/map/occurrence sections — the last good page
	// keeps serving and the next request retries against a recovered DB.
	// All five loaders are independent once the entry row is loaded, so
	// issue them in one batch instead of serial round-trips.
	const personEntity = entry.entities.find((e) => e.entityType === "PERSON");
	const primaryEntity = entry.entities[0] ?? null;
	const [
		siblingEntries,
		personFamily,
		personPlaces,
		placeMapMarkers,
		occurrences,
		entryDedications,
		entryImages,
		entityImages,
	] = await Promise.all([
		primaryEntityType
			? getCachedEntityTypeEntrySummaries(primaryEntityType as EntityType)
			: getAllEntrySummaries(500, 0),
		personEntity
			? getPersonFamilySummary(personEntity.entityId, personEntity.entityName)
			: Promise.resolve(null),
		personEntity
			? getPersonPlaceFacts(personEntity.entityId)
			: Promise.resolve(null),
		getPlaceMapMarkersForEntry(entry.id),
		getEntryOccurrences(entry.id),
		// Entry-scoped dedications (#2731): targeted by the canonical
		// entry id, never inferred from prose mentions.
		getEntryDedications(entry.id),
		// Image gallery (#3769): entry-scope links plus the linked
		// entities' public images — both degrade to empty pre-deploy.
		getEntryImages(entry.id),
		getEntityImagesForEntry(entry.id),
	]);
	const siblingNav = siblingEntries.map((e) => ({
		uniqueName: e.uniqueName,
		title: e.title,
	}));
	const dedicationLinesResult = dedicationLines(entryDedications);
	const sameAsByEntityId = Object.fromEntries(
		await Promise.all(
			entry.entities.map(
				async (ee) =>
					[
						ee.entityId,
						await sameAsFor("TANAHPEDIA_ENTITY", ee.entityId),
					] as const,
			),
		),
	);
	const entryGraph = buildEntryGraph({
		entry,
		sameAsByEntityId,
		personFamily,
		placeMarkers: placeMapMarkers,
		entryImages,
		entityImages,
		category: primaryEntity
			? {
					label: ENTITY_TYPE_LABELS[primaryEntity.entityType],
					entityType: primaryEntity.entityType,
				}
			: null,
	});

	const entryProgressUnits = await metricOrFallback(
		`tanahpedia entry ${entry.id} progress`,
		[],
		() => getEntryProgressUnits(entry.id),
	);

	return (
		<main className={styles.tanahpediaPage}>
			<JsonLd data={entryGraph} />
			<ReadingProgress
				units={entryProgressUnits}
				scope={`.${styles.tanahpediaPage}`}
				content={`.${styles.entryContent}`}
				stickyTop="72px"
			/>
			<TanahpediaBreadcrumb
				currentCategory={primaryEntityType}
				currentEntryTitle={entry.title}
				currentEntryUniqueName={entry.uniqueName}
				siblingEntries={siblingNav}
			/>
			<h1 className={styles.pageTitle}>{entry.title}</h1>
			<DedicationLines lines={dedicationLinesResult} />
			<ReadingTime
				estimatedSeconds={entry.metric?.estimatedSeconds}
				className={styles.readingTime}
			/>

			{entry.entities.length > 0 && (
				<div className={styles.entityBadges}>
					{entry.entities.map((ee) => (
						<Link
							key={ee.id}
							href={categoryHref(ee.entityType as EntityType)}
							className={styles.entityBadge}
						>
							{ENTITY_TYPE_LABELS[ee.entityType as EntityType] ?? ee.entityType}
						</Link>
					))}
				</div>
			)}

			<EntryImageGallery
				entryImages={entryImages}
				entityImages={entityImages}
			/>

			{placeMapMarkers.length > 0 ? (
				<section
					className={styles.entryMapSection}
					aria-labelledby="entry-place-map-heading"
				>
					<h2 id="entry-place-map-heading" className={styles.sectionTitle}>
						מפה
					</h2>
					<TanahpediaPlacesMap markers={placeMapMarkers} />
				</section>
			) : null}

			{personPlaces ? <PersonPlaceFactsSection facts={personPlaces} /> : null}

			{personFamily ? <PersonFamilyTree summary={personFamily} /> : null}

			{entry.content ? (
				<article
					data-tanahpedia-article-scope=""
					// biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized with DOMPurify
					dangerouslySetInnerHTML={{
						__html: prepareEntryContentHtml(entry.content), // nosemgrep -- DOMPurify-sanitized via prepareEntryContentHtml
					}}
					className={styles.entryContent}
				/>
			) : placeMapMarkers.length === 0 && occurrences.length === 0 ? (
				<p className={styles.emptyContent}>אין תוכן עדיין לערך זה.</p>
			) : null}

			<EntryOccurrencesTable occurrences={occurrences} />

			<div className={styles.backLinkWrapper}>
				<Link href="/pedia" className={styles.backLink}>
					חזרה לתנכפדיה
				</Link>
			</div>
		</main>
	);
}

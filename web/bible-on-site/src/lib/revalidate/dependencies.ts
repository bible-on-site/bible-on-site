import { NEXT_CACHE_IMPLICIT_TAG_ID } from "next/dist/lib/constants";
import escapePathDelimiters from "next/dist/shared/lib/router/utils/escape-path-delimiters";
import { getAllMasoraUnits } from "@/data/masora/masora-units";
import { parashaCanonicalSlug } from "@/data/parasha/parasha-slugs";
import {
	getAllParashaUnits,
	parashaAuxiliaryRanges,
} from "@/data/parasha/parasha-units";
import { query } from "@/lib/api-client";
import { authorNameToSlug, normalizeAuthorName } from "@/lib/authors";
import {
	HELEK_SEFER_IDS,
	seferIdByPerekId,
	seferPerekIds,
} from "@/lib/dedications/service";
import { isMissingMysqlSchema } from "@/lib/mysql-errors";
import { canonicalPasukCount } from "@/lib/reading/queries";
import { type PerekSlice, rangesPerekSlices } from "@/lib/reading/ranges";
import type {
	ArticleCoveringSpan,
	EntityChange,
} from "@/lib/revalidate/contract";
import {
	articleDateOverridesTag,
	articleDedicationsTag,
	articleTag,
	authorArticlesTag,
	authorTag,
	bookshelfDedicationsTag,
	COLLECTION_TAGS,
	entityRefsTag,
	entryDedicationsTag,
	helekDedicationsTag,
	masoraArticlesTag,
	masoraDedicationsTag,
	moedTag,
	parashaArticlesTag,
	parashaDedicationsTag,
	perekArticlesTag,
	perekDedicationsTag,
	pediaCategoryTag,
	seferDedicationsTag,
	seferPerekDedicationsTag,
} from "@/lib/revalidate/tags";
import { CATEGORY_SLUGS } from "@/lib/tanahpedia/category-slug";
import type { CategoryKey } from "@/lib/tanahpedia/types";

/**
 * The website-owned dependency index: maps a committed entity change to
 * the cache tags and route paths whose rendered output consumes it.
 *
 * - `tags` expire `unstable_cache` data entries; because a route's render
 *   collects the tags of the caches it read, the tag also expires the
 *   rendered pages of those entries.
 * - `paths` expire prerendered routes directly — needed where the page's
 *   data is not tag-cached (the pedia entry/category views still read
 *   most of the DB plainly).
 * - `patterns` cover the fallback case where precise enumeration is
 *   impossible (a dynamic route pattern is expired whole rather than
 *   losing the update).
 */
export interface ResolvedInvalidation {
	tags: string[];
	paths: string[];
	patterns: { path: string; type: "page" }[];
	/** Public URLs to submit to IndexNow — literal paths that changed. */
	urls: string[];
}

/**
 * Hard bound on the invalidation fan-out of one request. Beyond it the
 * resolver degrades to collection tags + the `/pedia/[slug]` pattern —
 * still correct, no longer surgical, and bounded work per request.
 */
const MAX_RESOLVED = 2000;

/**
 * `src/app/sitemap.ts` is prerendered once and lists every article, author
 * and pedia entry from uncached DB reads, so only an explicit path
 * revalidation picks up a created, deleted or renamed one (#1124).
 */
const SITEMAP_PATH = "/sitemap.xml";

interface Sink {
	tags: Set<string>;
	paths: Set<string>;
	patterns: Set<string>;
	overflowed: boolean;
	/** Published moed names→slugs, loaded once per batch for pedia deps. */
	moedNames?: Promise<Map<string, string>>;
	/** Published moed range rows, loaded once per batch for coverage deps. */
	moedRanges?: Promise<MoedRangeRow[]>;
}

function newSink(): Sink {
	return {
		tags: new Set(),
		paths: new Set(),
		patterns: new Set(),
		overflowed: false,
	};
}

function addTag(sink: Sink, tag: string) {
	sink.tags.add(tag);
	checkOverflow(sink);
}

function addPath(sink: Sink, path: string) {
	sink.paths.add(path);
	checkOverflow(sink);
}

function checkOverflow(sink: Sink) {
	if (sink.tags.size + sink.paths.size > MAX_RESOLVED) {
		sink.overflowed = true;
	}
}

/** Degrade an over-broad resolution to collection-level expiry. */
function applyOverflowFallback(sink: Sink) {
	sink.tags = new Set([
		COLLECTION_TAGS.articles,
		COLLECTION_TAGS.authors,
		COLLECTION_TAGS.pediaEntityRefs,
		COLLECTION_TAGS.pediaMentionRefs,
		COLLECTION_TAGS.pediaLanding,
		COLLECTION_TAGS.pediaEntries,
		COLLECTION_TAGS.dedications,
		// The moed collection tag expires every cached moed read — without
		// it an overflowing batch leaves catalogue/detail data stale behind
		// its path-only invalidation.
		COLLECTION_TAGS.moadim,
	]);
	sink.patterns.add("/pedia/[slug]");
	sink.paths.add("/pedia");
	sink.paths.add("/929/authors");
	sink.paths.add("/");
	sink.paths.add("/bookshelf");
}

function categoryPath(entityType: string): string | null {
	const slug = CATEGORY_SLUGS[entityType as CategoryKey];
	return slug ? `/pedia/${slug}` : null;
}

function addPediaNamePath(sink: Sink, name: string) {
	// Keep spaces and Unicode in the implicit path while escaping URL
	// delimiters and literal percent signs in the eager request.
	const segment = name.replace(/[/%?#\\]/g, encodeURIComponent);
	addPath(sink, `/pedia/${segment}`);

	// Next's decoded cache path leaves ordinary literal percent signs alone.
	// Expire that spelling too when it differs from the URL-safe target.
	const cacheSegment = escapePathDelimiters(name, true);
	if (cacheSegment !== segment) {
		addTag(sink, `${NEXT_CACHE_IMPLICIT_TAG_ID}/pedia/${cacheSegment}`);
	}
}

// --- range-unit resolution -------------------------------------------------

interface UnitRef {
	division: "parasha" | "masora";
	unitId: number;
	scope?: string;
	slices: PerekSlice[];
}

/**
 * Static division → covered perek/pasuk slices, computed once per
 * process. Readings are closed data (the divisions are fixed), so the
 * index never expires within a process.
 */
let unitIndex: UnitRef[] | null = null;

function readingUnitIndex(): UnitRef[] {
	if (!unitIndex) {
		const index: UnitRef[] = [];
		for (const unit of getAllParashaUnits()) {
			index.push({
				division: "parasha",
				unitId: unit.unitId,
				scope: "torah",
				slices: rangesPerekSlices(unit.ranges, canonicalPasukCount),
			});
			const aux = parashaAuxiliaryRanges(unit);
			if (aux.length > 0) {
				index.push({
					division: "parasha",
					unitId: unit.unitId,
					scope: "haftara",
					slices: rangesPerekSlices(aux, canonicalPasukCount),
				});
			}
		}
		for (const unit of getAllMasoraUnits()) {
			index.push({
				division: "masora",
				unitId: unit.unitId,
				slices: rangesPerekSlices(unit.ranges, canonicalPasukCount),
			});
		}
		unitIndex = index;
	}
	return unitIndex;
}

/** Whether the covering span overlaps any unit slice at pasuk level. */
function spanIntersectsSlices(
	slices: PerekSlice[],
	span: { perekId: number; pasukFrom: number; pasukTo: number },
): boolean {
	return slices.some(
		(slice) =>
			slice.perekId === span.perekId &&
			span.pasukFrom <= slice.endPasuk &&
			span.pasukTo >= slice.startPasuk,
	);
}

/**
 * The reading-division unit surfaces an article change touches: covering
 * spans intersect unit slices at pasuk granularity and primary-perek ids
 * match at perek granularity — the union of both matching rules
 * `getArticleSummariesForRanges` queries with, so a verification flip is
 * covered either way.
 */
function* unitsForArticle(
	perekIds: number[],
	spans: ArticleCoveringSpan[],
): Generator<UnitRef> {
	const perekSet = new Set(perekIds);
	for (const unit of readingUnitIndex()) {
		const hitsPerek = unit.slices.some((s) => perekSet.has(s.perekId));
		const hitsSpan = spans.some((span) =>
			spanIntersectsSlices(unit.slices, span),
		);
		if (hitsPerek || hitsSpan) yield unit;
	}
}

/**
 * Merge overlapping/contiguous spans per perek — the shape the `article`
 * change contract carries — so a long covered section stays a handful of
 * ranges instead of hundreds of single-verse spans.
 */
function mergeSpans(spans: ArticleCoveringSpan[]): ArticleCoveringSpan[] {
	const sorted = [...spans].sort(
		(a, b) => a.perekId - b.perekId || a.pasukFrom - b.pasukFrom,
	);
	const merged: ArticleCoveringSpan[] = [];
	for (const span of sorted) {
		const last = merged[merged.length - 1];
		if (
			last &&
			last.perekId === span.perekId &&
			span.pasukFrom <= last.pasukTo + 1
		) {
			last.pasukTo = Math.max(last.pasukTo, span.pasukTo);
		} else {
			merged.push({ ...span });
		}
	}
	return merged;
}

function mergeCoveringRows(
	rows: { perekId: number; pasuk: number }[],
): ArticleCoveringSpan[] {
	return mergeSpans(
		rows.map((row) => ({
			perekId: row.perekId,
			pasukFrom: row.pasuk,
			pasukTo: row.pasuk,
		})),
	);
}

/**
 * The persisted covering rows of one article, merged into spans. Empty
 * when the covering-source schema is not deployed yet (the reader falls
 * back to primary-perek matching in the same window — see
 * getArticleSummariesForRanges); other failures propagate so a resolver
 * error fails the whole call rather than under-invalidating.
 */
async function coveringSpansForArticle(
	articleId: number,
): Promise<ArticleCoveringSpan[]> {
	try {
		const rows = await query<{ perek_id: number; pasuk: number }>(
			`SELECT perek_id, pasuk FROM tanah_article_covering_source
			 WHERE article_id = ?`,
			[articleId],
		);
		return mergeCoveringRows(
			rows.map((r) => ({ perekId: r.perek_id, pasuk: r.pasuk })),
		);
	} catch (error) {
		if (isMissingMysqlSchema(error)) return [];
		throw error;
	}
}

/**
 * The verified covering spans of every article by one author — needed on
 * author changes, where the author's name/details re-render inside range
 * units that carry the article only through verified covering rows. Empty
 * when the covering-source schema is not deployed yet (the reader falls
 * back to primary-perek matching in the same window — see
 * getArticleSummariesForRanges).
 */
async function coveringSpansForAuthor(
	authorId: number,
): Promise<ArticleCoveringSpan[]> {
	try {
		const rows = await query<{ perek_id: number; pasuk: number }>(
			`SELECT cs.perek_id, cs.pasuk FROM tanah_article_covering_source cs
			 JOIN tanah_article a ON a.id = cs.article_id
			 WHERE a.author_id = ? AND a.coverage_verified = TRUE`,
			[authorId],
		);
		return mergeCoveringRows(
			rows.map((r) => ({ perekId: r.perek_id, pasuk: r.pasuk })),
		);
	} catch (error) {
		if (isMissingMysqlSchema(error)) return [];
		throw error;
	}
}

// --- moed resolution (#3101) -------------------------------------------------
//
// The moed detail page renders the union of explicit links and range
// matches, so an article/author change expires it whenever the article's
// coverage (verified spans OR primary-perek fallback — the same dual
// granularity the reader's match query applies) intersects a stored moed
// range. Ranges load whole and filter in-process: the catalogue is small
// and closed per change, so the read is one bounded query.

interface MoedRangeRef {
	moedId: number;
	slug: string;
	perekIdStart: number;
	pasukStart: number;
	perekIdEnd: number;
	pasukEnd: number;
}

interface MoedRangeRow {
	moed_id: number;
	slug: string;
	perek_id_start: number;
	pasuk_start: number;
	perek_id_end: number;
	pasuk_end: number;
}

/**
 * Every published moed's stored section ranges — the catalogue the
 * coverage matcher filters in-process. The content transaction has
 * already committed when a resolution runs, so the rows cannot change
 * within one `resolveEntityChanges` batch and the read is shared across
 * the change list (same per-batch idiom as {@link publishedMoedNames})
 * instead of repeating the identical query per article/author change.
 */
async function publishedMoedRanges(): Promise<MoedRangeRow[]> {
	try {
		return await query<MoedRangeRow>(
			`SELECT m.id AS moed_id, m.slug, r.perek_id_start, r.pasuk_start,
			        r.perek_id_end, r.pasuk_end
			 FROM tanah_moed m
			 JOIN tanah_moed_section s ON s.moed_id = m.id
			 JOIN tanah_moed_range r ON r.section_id = s.id
			 WHERE m.published = TRUE`,
		);
	} catch (error) {
		// Moed schema not deployed yet — nothing to expire.
		if (isMissingMysqlSchema(error)) {
			console.warn(
				"Moed schema is not deployed yet; skipping moed invalidation for this change until the migration runs.",
			);
			return [];
		}
		throw error;
	}
}

function moedRangeCatalogue(sink: Sink): Promise<MoedRangeRow[]> {
	sink.moedRanges ??= publishedMoedRanges();
	return sink.moedRanges;
}

/** The published moeds whose stored ranges intersect the given coverage. */
function moadimMatchingCoverage(
	rows: MoedRangeRow[],
	perekIds: number[],
	spans: ArticleCoveringSpan[],
): MoedRangeRef[] {
	const perekSet = new Set(perekIds);
	const matches = new Map<number, MoedRangeRef>();
	for (const row of rows) {
		const rangeSpansOnePerek = (
			perekId: number,
			from: number,
			to: number,
		) =>
			spans.some(
				(span) =>
					span.perekId === perekId &&
					span.pasukFrom <= to &&
					span.pasukTo >= from,
			);
		// A stored range decomposes into whole-perek windows: every interior
		// perek is fully covered, the edges carry the stored pasuk bounds.
		// Checking every covered perek id directly would expand long ranges;
		// instead test each candidate perek once.
		let hit = false;
		for (
			let perekId = row.perek_id_start;
			perekId <= row.perek_id_end && !hit;
			perekId++
		) {
			const low = perekId === row.perek_id_start ? row.pasuk_start : 1;
			const high =
				perekId === row.perek_id_end
					? row.pasuk_end
					: Number.MAX_SAFE_INTEGER;
			hit =
				perekSet.has(perekId) || rangeSpansOnePerek(perekId, low, high);
		}
		if (hit && !matches.has(row.moed_id)) {
			matches.set(row.moed_id, {
				moedId: row.moed_id,
				slug: row.slug,
				perekIdStart: row.perek_id_start,
				pasukStart: row.pasuk_start,
				perekIdEnd: row.perek_id_end,
				pasukEnd: row.pasuk_end,
			});
		}
	}
	return [...matches.values()];
}

/** The published moeds explicitly linked to any of the given articles. */
async function moadimLinkedToArticles(
	articleIds: number[],
): Promise<{ slug: string }[]> {
	if (articleIds.length === 0) return [];
	try {
		return await query<{ slug: string }>(
			`SELECT DISTINCT m.slug
			 FROM tanah_article_moed am
			 JOIN tanah_moed m ON m.id = am.moed_id
			 WHERE m.published = TRUE AND am.article_id IN (${placeholders(articleIds.length)})`,
			articleIds,
		);
	} catch (error) {
		if (isMissingMysqlSchema(error)) return [];
		throw error;
	}
}

/** Expire the detail tag/route of every moed the change's coverage touches. */
async function addMoedDepsForArticleCoverage(
	sink: Sink,
	perekIds: number[],
	spans: ArticleCoveringSpan[],
	articleIds: number[] = [],
) {
	// The catalogue read (memoized per resolution) and the explicit-link
	// lookup are independent — they resolve together.
	const [rangeRows, linked] = await Promise.all([
		moedRangeCatalogue(sink),
		moadimLinkedToArticles(articleIds),
	]);
	const slugs = new Set([
		...moadimMatchingCoverage(rangeRows, perekIds, spans).map((m) => m.slug),
		...linked.map((m) => m.slug),
	]);
	for (const slug of slugs) {
		addTag(sink, moedTag(slug));
		addPath(sink, `/מועדים/${slug}`);
	}
}

/**
 * Every published moed keyed by its NFC-normalized name — the same
 * normalization the moed's Tanahpedia preview applies when resolving
 * the name to an entry (#3381). The catalogue is small and closed per
 * batch, so the read is one bounded query shared across the change
 * list.
 */
async function publishedMoedNames(): Promise<Map<string, string>> {
	try {
		const rows = await query<{ name: string; slug: string }>(
			`SELECT name, slug FROM tanah_moed WHERE published = TRUE`,
		);
		return new Map(
			rows.map((row) => [row.name.normalize("NFC"), row.slug]),
		);
	} catch (error) {
		// Moed schema not deployed yet — nothing to expire.
		if (isMissingMysqlSchema(error)) {
			console.warn(
				"Moed schema is not deployed yet; skipping moed invalidation for this change until the migration runs.",
			);
			return new Map();
		}
		throw error;
	}
}

function moedNamesByName(sink: Sink): Promise<Map<string, string>> {
	sink.moedNames ??= publishedMoedNames();
	return sink.moedNames;
}

/**
 * A moed resolves its Tanahpedia preview from its stored name (#3381),
 * so any name in a pedia change's union — unique_name, old name, alias
 * or disambiguation member — that equals a published moed name can flip
 * that resolution, content or link. The moed's detail tag and route
 * expire with it. The path-only alias writes the admin emits carry no
 * names at all; the moed preview caches additionally collect the
 * mention-refs tag those requests do expire.
 */
async function addMoedDepsForPediaNames(sink: Sink, names: string[]) {
	if (names.length === 0) return;
	const moedNames = await moedNamesByName(sink);
	for (const name of names) {
		const slug = moedNames.get(name.normalize("NFC"));
		if (!slug) continue;
		addTag(sink, moedTag(slug));
		addPath(sink, `/מועדים/${slug}`);
	}
}

function addUnitDeps(sink: Sink, unit: UnitRef) {
	if (unit.division === "parasha") {
		/* istanbul ignore next -- every parasha index entry sets scope explicitly */
		const scope = unit.scope ?? "torah";
		addTag(sink, parashaArticlesTag(unit.unitId, scope));
		// The route-dir path carries the canonical Hebrew slug — its
		// dynamic param is the slug, not the unitId (issue #2738).
		addPath(sink, `/parasha/${parashaCanonicalSlug(unit.unitId)}`);
	} else {
		addTag(sink, masoraArticlesTag(unit.unitId));
		addPath(sink, `/masora/${unit.unitId}`);
	}
}

// --- website-side inverse lookups (post-commit, best-effort) ---------------

function placeholders(count: number): string {
	return Array.from({ length: count }, () => "?").join(", ");
}

/** Entry unique_names linked to the given entities (post-commit truth). */
async function entriesForEntities(entityIds: string[]): Promise<string[]> {
	/* istanbul ignore next -- callers always pass a non-empty entity id list */
	if (entityIds.length === 0) return [];
	const rows = await query<{ unique_name: string }>(
		`SELECT DISTINCT e.unique_name FROM tanahpedia_entry e
		 JOIN tanahpedia_entry_entity ee ON ee.entry_id = e.id
		 WHERE ee.entity_id IN (${placeholders(entityIds.length)})`,
		entityIds,
	);
	return rows.map((r) => r.unique_name);
}

/** Perakim whose curated entity references source the given entities. */
async function refPereksForEntities(entityIds: string[]): Promise<number[]> {
	/* istanbul ignore next -- callers always pass a non-empty entity id list */
	if (entityIds.length === 0) return [];
	const rows = await query<{ perek_id: number }>(
		`SELECT DISTINCT perek_id FROM tanahpedia_entity_tanah_source
		 WHERE entity_id IN (${placeholders(entityIds.length)})`,
		entityIds,
	);
	return rows.map((r) => r.perek_id);
}

/** Entity types linked to the given entities (for category-page deps). */
async function entityTypesForEntities(entityIds: string[]): Promise<string[]> {
	/* istanbul ignore next -- callers always pass a non-empty entity id list */
	if (entityIds.length === 0) return [];
	const rows = await query<{ entity_type: string }>(
		`SELECT DISTINCT entity_type FROM tanahpedia_entity
		 WHERE id IN (${placeholders(entityIds.length)})`,
		entityIds,
	);
	return rows.map((r) => r.entity_type);
}

interface EntryRelations {
	entryId: string | null;
	entityTypes: string[];
	synonymNames: string[];
	refPerekIds: number[];
}

/**
 * The live relationships of one pedia entry — its id, linked entity
 * types, synonym names and the perakim whose curated references point at
 * it. Empty fields when the entry is gone (delete): the caller-supplied
 * old relationships in the change event carry the dependency set then.
 */
async function entryRelations(uniqueName: string): Promise<EntryRelations> {
	const entry = await query<{ id: string }>(
		`SELECT id FROM tanahpedia_entry WHERE unique_name = ?`,
		[uniqueName],
	);
	const entryId = entry[0]?.id ?? null;
	if (entryId === null) {
		return {
			entryId: null,
			entityTypes: [],
			synonymNames: [],
			refPerekIds: [],
		};
	}
	const [entityTypes, synonymNames, refPerekIds] = await Promise.all([
		query<{ entity_type: string }>(
			`SELECT DISTINCT e.entity_type FROM tanahpedia_entry_entity ee
			 JOIN tanahpedia_entity e ON e.id = ee.entity_id
			 WHERE ee.entry_id = ?`,
			[entryId],
		).then((rows) => rows.map((r) => r.entity_type)),
		// Direct aliases plus disambiguation pages listing this entry as a
		// target — losing either link kind expires the same /pedia/{name} page.
		query<{ name: string }>(
			`SELECT name FROM tanahpedia_entry_synonym WHERE entry_id = ?
			 UNION
			 SELECT s2.name FROM tanahpedia_entry_synonym_disambiguation d
			 JOIN tanahpedia_entry_synonym s2 ON s2.id = d.synonym_id
			 WHERE d.entry_id = ?`,
			[entryId, entryId],
		).then((rows) => rows.map((r) => r.name)),
		query<{ perek_id: number }>(
			`SELECT DISTINCT ets.perek_id FROM tanahpedia_entity_tanah_source ets
			 JOIN tanahpedia_entry_entity ee ON ee.entity_id = ets.entity_id
			 WHERE ee.entry_id = ?`,
			[entryId],
		).then((rows) => rows.map((r) => r.perek_id)),
	]);
	return { entryId, entityTypes, synonymNames, refPerekIds };
}

/**
 * The shared dependency set of one pedia entry name: its `/pedia/{name}`
 * route (alias or disambiguation pages live on the same route), the
 * categories its entities list it under, the index, the per-perek curated
 * reference caches, the broad mention-decoration cache (mention rows
 * resolve by name, so any entry lifecycle change can flip resolution on
 * any perek — no cheap scoping exists), and the moadim whose stored
 * names match — their Tanahpedia previews resolve through the same
 * name tables.
 */
async function addPediaEntryDeps(
	sink: Sink,
	names: string[],
	entityTypes: string[],
	refPerekIds: number[],
) {
	for (const name of names) {
		addPediaNamePath(sink, name);
	}
	// The landing page's cached counts/recents/anniversaries, and the
	// entry-page sibling/category summaries. Category tags are per entity
	// type so an entry change expires only the categories it belongs to.
	addPath(sink, "/pedia");
	addPath(sink, SITEMAP_PATH);
	addTag(sink, COLLECTION_TAGS.pediaLanding);
	addTag(sink, COLLECTION_TAGS.pediaEntries);
	for (const entityType of entityTypes) {
		const path = categoryPath(entityType);
		if (path) addPath(sink, path);
		addTag(sink, pediaCategoryTag(entityType));
	}
	for (const perekId of refPerekIds) {
		addTag(sink, entityRefsTag(perekId));
	}
	addTag(sink, COLLECTION_TAGS.pediaMentionRefs);
	await addMoedDepsForPediaNames(sink, names);
}

/**
 * לקריאה נוספת (#3752): a covered perek's recommendation section lists the
 * article even though its primary perek sits elsewhere, so every covering
 * span perek is a consumer of the article's summary. Its perek-scoped
 * article tag + flat route expire alongside the primary perek's (already
 * invalidated through the caller's primary loop — skipped here). The span
 * union the callers pass covers both sides of a coverage edit: supplied
 * destroyed spans and the post-commit live rows.
 */
function addFurtherReadingDeps(
	sink: Sink,
	spans: ArticleCoveringSpan[],
	primaryPerekIds: number[],
) {
	const primary = new Set(primaryPerekIds);
	for (const span of spans) {
		if (primary.has(span.perekId)) continue;
		addTag(sink, perekArticlesTag(span.perekId));
		addPath(sink, `/929/${span.perekId}`);
	}
}

// --- per-kind resolution ----------------------------------------------------

async function resolveArticle(
	sink: Sink,
	change: Extract<EntityChange, { kind: "article" }>,
) {
	addTag(sink, articleTag(change.id));
	// Any article change can alter a date-assigned article's rendered summary —
	// the override reads carry this one collection tag (#3098).
	addTag(sink, articleDateOverridesTag);
	addPath(sink, SITEMAP_PATH);
	for (const perekId of change.perekIds) {
		addTag(sink, perekArticlesTag(perekId));
		addPath(sink, `/929/${perekId}`);
		addPath(sink, `/929/${perekId}/${change.id}`);
	}
	const authorIds = change.authorIds ?? [];
	for (const authorId of authorIds) {
		addTag(sink, authorArticlesTag(authorId));
	}
	if (authorIds.length > 0) {
		const authors = await query<{ name: string }>(
			`SELECT name FROM tanah_author
			 WHERE id IN (${placeholders(authorIds.length)})`,
			authorIds,
		);
		for (const author of authors) {
			addTag(sink, authorTag(normalizeAuthorName(author.name)));
			addPath(sink, `/929/authors/${authorNameToSlug(author.name)}`);
		}
	}
	// The supplied spans are the destroyed side; the live rows complete the
	// union so an update that only shrank coverage still expires both sides.
	const liveSpans = await coveringSpansForArticle(change.id);
	const spans = mergeSpans([...(change.coveringSpans ?? []), ...liveSpans]);
	if (change.perekIds.length === 0 && spans.length === 0) {
		// Defensive: an unlocatable article still expires the collection.
		addTag(sink, COLLECTION_TAGS.articles);
		return;
	}
	for (const unit of unitsForArticle(change.perekIds, spans)) {
		addUnitDeps(sink, unit);
	}
	// Each covered perek's לקריאה נוספת section consumes this summary (#3752).
	addFurtherReadingDeps(sink, spans, change.perekIds);
	await addMoedDepsForArticleCoverage(sink, change.perekIds, spans, [
		change.id,
	]);
}

async function resolveAuthor(
	sink: Sink,
	change: Extract<EntityChange, { kind: "author" }>,
) {
	// The index lists every author.
	addTag(sink, COLLECTION_TAGS.authors);
	addPath(sink, "/929/authors");
	addPath(sink, SITEMAP_PATH);
	for (const name of [change.name, change.oldName]) {
		if (!name) continue;
		addTag(sink, authorTag(normalizeAuthorName(name)));
		addPath(sink, `/929/authors/${authorNameToSlug(name)}`);
	}
	addTag(sink, authorArticlesTag(change.id));

	// The author's name/details render inside every one of their article
	// surfaces — its pages, the hosting perek lists and covering units.
	const articles = await query<{ id: number; perek_id: number }>(
		`SELECT id, perek_id FROM tanah_article
		 WHERE author_id = ? AND perek_id BETWEEN 1 AND 929`,
		[change.id],
	);
	for (const article of articles) {
		addTag(sink, articleTag(article.id));
		addTag(sink, perekArticlesTag(article.perek_id));
		addPath(sink, `/929/${article.perek_id}`);
		addPath(sink, `/929/${article.perek_id}/${article.id}`);
	}
	const perekIds = articles.map((a) => a.perek_id);
	const spans = await coveringSpansForAuthor(change.id);
	for (const unit of unitsForArticle(perekIds, spans)) {
		addUnitDeps(sink, unit);
	}
	// The author's name renders on their articles' recommendation cards in
	// every covered perek's לקריאה נוספת section too (#3752).
	addFurtherReadingDeps(sink, spans, perekIds);
	await addMoedDepsForArticleCoverage(
		sink,
		perekIds,
		spans,
		articles.map((a) => a.id),
	);
}

async function resolvePediaEntry(
	sink: Sink,
	change: Extract<EntityChange, { kind: "pedia-entry" }>,
) {
	const names = new Set<string>([change.uniqueName]);
	if (change.oldUniqueName) names.add(change.oldUniqueName);

	// Live relationships for the surviving name; supplied fields carry the
	// destroyed side of renames/deletes.
	const relations = await entryRelations(change.uniqueName);
	const entityTypes = new Set([
		...(change.entityTypes ?? []),
		...relations.entityTypes,
	]);
	const synonymNames = new Set([
		...(change.synonymNames ?? []),
		...relations.synonymNames,
	]);
	const refPerekIds = new Set([
		...(change.refPerekIds ?? []),
		...relations.refPerekIds,
	]);
	for (const synonym of synonymNames) names.add(synonym);
	await addPediaEntryDeps(
		sink,
		[...names],
		[...entityTypes],
		[...refPerekIds],
	);
}

async function resolvePediaEntity(
	sink: Sink,
	change: Extract<EntityChange, { kind: "pedia-entity" }>,
) {
	const [linkedEntries, refPerekIds, entityTypes] = await Promise.all([
		entriesForEntities([change.entityId]),
		refPereksForEntities([change.entityId]),
		entityTypesForEntities([change.entityId]),
	]);
	const names = new Set([...(change.entryUniqueNames ?? []), ...linkedEntries]);
	const types = new Set([
		...(change.entityType ? [change.entityType] : []),
		...entityTypes,
	]);
	const pereks = new Set([...(change.refPerekIds ?? []), ...refPerekIds]);
	// Synonyms of linked entries point at pages whose bodies render entity
	// data — resolve them while the links exist.
	if (names.size > 0) {
		const synonyms = await query<{ name: string }>(
			`SELECT DISTINCT s.name FROM tanahpedia_entry_synonym s
			 JOIN tanahpedia_entry e ON e.id = s.entry_id
			 WHERE e.unique_name IN (${placeholders(names.size)})`,
			[...names],
		);
		for (const row of synonyms) names.add(row.name);
	}
	await addPediaEntryDeps(sink, [...names], [...types], [...pereks]);
}

async function resolvePediaEntries(
	sink: Sink,
	change: Extract<EntityChange, { kind: "pedia-entries" }>,
) {
	await addPediaEntryDeps(
		sink,
		change.uniqueNames,
		change.entityTypes ?? [],
		change.refPerekIds ?? [],
	);
}

// --- dedication resolution (#2731) ------------------------------------------
//
// Each surface displays only its own scope level (a sefer dedication lives
// on the bookshelf spine and the sefer cover, a perek dedication at the
// perek heading), so a change invalidates just the consumers of the scopes
// it carries. Rendered pages expire through the scoped cache tags their
// renders collected; paths feed IndexNow where the HTML itself changed
// (the flat perek heading, parasha and pedia entry pages are indexed;
// masora units are deliberately noindex).

/** Expire the bookshelf: helek headings and sefer spines render these. */
function addBookshelfDeps(sink: Sink) {
	addTag(sink, bookshelfDedicationsTag);
	addPath(sink, "/");
	addPath(sink, "/bookshelf");
}

async function resolveDedication(
	sink: Sink,
	change: Extract<EntityChange, { kind: "dedication" }>,
) {
	let scoped = false;

	const perekIds = new Set<number>();
	for (const range of change.perekRanges ?? []) {
		for (let perekId = range.low; perekId <= range.high; perekId++) {
			perekIds.add(perekId);
		}
	}
	const affectedSefarim = new Set<number>();
	for (const perekId of perekIds) {
		addTag(sink, perekDedicationsTag(perekId));
		addPath(sink, `/929/${perekId}`);
		scoped = true;
		const seferId = seferIdByPerekId(perekId);
		if (seferId !== undefined) affectedSefarim.add(seferId);
	}
	// Every route of an intersected sefer renders its whole spread map.
	// Expand each book once, including when the ranges overlap or repeat.
	for (const seferId of affectedSefarim) {
		addTag(sink, seferPerekDedicationsTag(seferId));
		for (const mateId of seferPerekIds(seferId)) {
			addPath(sink, `/929/${mateId}`);
		}
	}
	for (const seferId of change.seferIds ?? []) {
		addTag(sink, seferDedicationsTag(seferId));
		addBookshelfDeps(sink);
		// Ancestor scope: every flat perek page of the sefer renders the
		// line in its heading — those routes changed (cache expiry already
		// flows through the ancestor tags the loaders collect; the paths
		// feed IndexNow).
		for (const perekId of seferPerekIds(seferId)) {
			addPath(sink, `/929/${perekId}`);
		}
		scoped = true;
	}
	for (const helekId of change.helekIds ?? []) {
		addTag(sink, helekDedicationsTag(helekId));
		addBookshelfDeps(sink);
		for (const seferId of HELEK_SEFER_IDS[helekId] ?? []) {
			for (const perekId of seferPerekIds(seferId)) {
				addPath(sink, `/929/${perekId}`);
			}
		}
		scoped = true;
	}
	for (const parashaId of change.parashaIds ?? []) {
		addTag(sink, parashaDedicationsTag(parashaId));
		addPath(sink, `/parasha/${parashaId}`);
		scoped = true;
	}
	const articleIds = change.articleIds ?? [];
	for (const articleId of articleIds) {
		addTag(sink, articleDedicationsTag(articleId));
	}
	if (articleIds.length > 0) {
		const articles = await query<{ id: number; perek_id: number }>(
			`SELECT id, perek_id FROM tanah_article
			 WHERE id IN (${placeholders(articleIds.length)})`,
			articleIds,
		);
		for (const article of articles) {
			addPath(sink, `/929/${article.perek_id}/${article.id}`);
		}
		scoped = true;
	}
	const entryIds = change.entryIds ?? [];
	for (const entryId of entryIds) {
		addTag(sink, entryDedicationsTag(entryId));
	}
	if (entryIds.length > 0) {
		const entries = await query<{ unique_name: string }>(
			`SELECT unique_name FROM tanahpedia_entry
			 WHERE id IN (${placeholders(entryIds.length)})`,
			entryIds,
		);
		for (const entry of entries) {
			addPediaNamePath(sink, entry.unique_name);
		}
		scoped = true;
	}
	if (change.masora === true) {
		addTag(sink, masoraDedicationsTag);
		scoped = true;
	}

	if (!scoped) {
		// No assignment payload (unknown shape or a delete without the
		// pre-commit snapshot): expire every dedication surface rather
		// than under-invalidate.
		addTag(sink, COLLECTION_TAGS.dedications);
		addTag(sink, bookshelfDedicationsTag);
		addTag(sink, masoraDedicationsTag);
		addPath(sink, "/");
		addPath(sink, "/bookshelf");
	}
}

/**
 * A moed create/update/delete or an article↔moed link-set change (#3101):
 * the moed's own detail tag/route expire by slug (the pre-rename slug too,
 * so the old route stops serving the moved page), and the published
 * catalogue's collection tag + wheel page always expire — publication
 * flips, renames and annual-order edits all move the wheel.
 */
function resolveMoed(
	sink: Sink,
	change: Extract<EntityChange, { kind: "moed" }>,
) {
	addTag(sink, COLLECTION_TAGS.moadim);
	addPath(sink, "/מועדים");
	const slugs = new Set<string>([change.slug]);
	if (change.oldSlug) slugs.add(change.oldSlug);
	for (const slug of slugs) {
		addTag(sink, moedTag(slug));
		addPath(sink, `/מועדים/${slug}`);
	}
}

/**
 * Resolves the union dependency set of a batch of committed entity
 * changes. Coalescing happens naturally: repeated events collapse into
 * the same tags/paths, and the union of old+new relationships across a
 * burst is preserved.
 */
export async function resolveEntityChanges(
	changes: EntityChange[],
): Promise<ResolvedInvalidation> {
	const sink = newSink();
	for (const change of changes) {
		switch (change.kind) {
			case "article":
				await resolveArticle(sink, change);
				break;
			case "author":
				await resolveAuthor(sink, change);
				break;
			case "pedia-entry":
				await resolvePediaEntry(sink, change);
				break;
			case "pedia-entity":
				await resolvePediaEntity(sink, change);
				break;
			case "pedia-entries":
				await resolvePediaEntries(sink, change);
				break;
			case "moed":
				resolveMoed(sink, change);
				break;
			case "dedication":
				await resolveDedication(sink, change);
				break;
		}
	}
	if (sink.overflowed) {
		applyOverflowFallback(sink);
	}
	return {
		tags: [...sink.tags],
		paths: [...sink.paths],
		patterns: [...sink.patterns].map((path) => ({
			path,
			type: "page" as const,
		})),
		urls: [...sink.paths],
	};
}

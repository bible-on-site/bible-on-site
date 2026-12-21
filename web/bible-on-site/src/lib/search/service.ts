/**
 * Search orchestrator: fans a query out to every requested provider and
 * normalizes the per-provider hits into the shared SearchResultItem
 * contract. A provider failure is degraded (that type is skipped and a
 * notice is recorded) rather than failing the whole search — perushim,
 * articles and Tanahpedia entries need MySQL, perakim/pesukim are always
 * available.
 */

import { setImmediate } from "node:timers/promises";
import { toLetters } from "gematry";
import { getPerekByPerekId } from "@/data/perek-dto";
import {
	getArticleMetrics,
	metricOrFallback,
} from "@/lib/reading-metrics/service";
import type { ReadingMetric } from "@/lib/reading-metrics/types";
import { pasukPlainText } from "@/lib/tanach/pasuk-plain-text";
import { entryHref } from "@/lib/tanahpedia/synonym-resolution";
import { searchPerakim, searchPesukim } from "./corpus";
import {
	perushHitReference,
	searchArticles,
	searchAuthors,
	searchPerushNotes,
	searchTanahpediaEntries,
} from "./db-content";
import { normalizeSearchText } from "./normalize";
import { searchSnippet } from "./snippet";
import type {
	SearchResponse,
	SearchResultItem,
	SearchResultType,
} from "./types";
import {
	SEARCH_LIMIT_DEFAULT,
	SEARCH_LIMIT_MAX,
	SEARCH_QUERY_MAX_TERMS,
	SEARCH_TYPE_ORDER,
} from "./types";

const AVAILABILITY_MESSAGES: Record<SearchResultType, string> = {
	perek: "חיפוש הפרקים אינו זמין כרגע",
	pasuk: "חיפוש הפסוקים אינו זמין כרגע",
	perush: "חיפוש הפירושים אינו זמין כרגע",
	author: "חיפוש הרבנים אינו זמין כרגע",
	article: "חיפוש המאמרים אינו זמין כרגע",
	tanahpedia: "חיפוש התנכפדיה אינו זמין כרגע",
};

export interface SearchOptions {
	limit?: number;
	signal?: AbortSignal;
}

export async function searchSite(
	query: string,
	types: SearchResultType[],
	options: SearchOptions = {},
): Promise<SearchResponse> {
	const phrase = normalizeSearchText(query);
	const limit = Math.min(
		Math.max(Math.trunc(options.limit ?? SEARCH_LIMIT_DEFAULT), 1),
		SEARCH_LIMIT_MAX,
	);
	const termCount = phrase ? phrase.split(" ").length : 0;
	const response: SearchResponse = {
		query: phrase,
		types,
		results: [],
		counts: {},
		availability: [],
	};
	if (!phrase || termCount > SEARCH_QUERY_MAX_TERMS || types.length === 0) {
		return response;
	}

	const hitsByType = new Map<SearchResultType, SearchResultItem[]>();
	const failedTypes = new Set<SearchResultType>();
	const add = (type: SearchResultType, items: SearchResultItem[]) => {
		hitsByType.set(type, items);
	};
	const fail = (type: SearchResultType, error: unknown) => {
		console.warn(
			`[search] ${type} provider failed:`,
			error instanceof Error ? error.message : error,
		);
		failedTypes.add(type);
	};

	// Start database work before scoring the in-memory corpora. Yield once
	// after scheduling it so pooled queries can reach MySQL while the CPU
	// scores scripture, instead of adding both costs to the request latency.
	const tasks: Promise<void>[] = [];
	if (types.includes("perush")) {
		tasks.push(
			searchPerushNotes(phrase, limit)
				.then((hits) =>
					add(
						"perush",
						hits.map(({ entry, score }) => ({
							type: "perush" as const,
							title: perushHitReference(entry),
							snippetHtml: searchSnippet(entry.plain, phrase),
							// `note` names the exact note_idx fragment and `q` carries the
							// phrase for the in-content match — the page scrolls to the
							// hit note, not the pasuk's first note (#2078).
							href: `/929/${entry.perekId}/${encodeURIComponent(entry.perushName)}?pasuk=${entry.pasukNum}&note=${entry.noteIdx}&q=${encodeURIComponent(phrase)}`,
							score,
						})),
					),
				)
				.catch((error) => fail("perush", error)),
		);
	}
	if (types.includes("author")) {
		tasks.push(
			searchAuthors(phrase, limit)
				.then((hits) =>
					add(
						"author",
						hits.map(({ entry, score }) => ({
							type: "author" as const,
							title: entry.name,
							snippetHtml: searchSnippet(entry.details, phrase),
							// authorNameToSlug already percent-encodes the slug.
							href: `/929/authors/${entry.slug}`,
							score,
						})),
					),
				)
				.catch((error) => fail("author", error)),
		);
	}
	if (types.includes("article")) {
		tasks.push(
			searchArticles(phrase, limit)
				.then(async (hits) => {
					// One IN query decorates the whole hit list with the persisted
					// full-article metrics (#2607); a metric-read failure only hides
					// the optional badges, never the article results themselves.
					const metrics = await metricOrFallback(
						`article search hits (${hits.length} ids)`,
						new Map<number, ReadingMetric>(),
						() => getArticleMetrics(hits.map(({ entry }) => entry.id)),
					);
					add(
						"article",
						hits.map(({ entry, score }) => ({
							type: "article" as const,
							title: `${entry.name} - ${entry.authorName}`,
							snippetHtml: searchSnippet(entry.plain, phrase),
							// `q` carries the phrase for the in-content match scroll (#2078).
							href: `/929/${entry.perekId}/${entry.id}?q=${encodeURIComponent(phrase)}`,
							score,
							metric: metrics.get(entry.id) ?? null,
						})),
					);
				})
				.catch((error) => fail("article", error)),
		);
	}
	if (types.includes("tanahpedia")) {
		tasks.push(
			searchTanahpediaEntries(phrase, limit)
				.then((hits) =>
					add(
						"tanahpedia",
						hits.map(({ entry, score }) => ({
							type: "tanahpedia" as const,
							title: entry.title,
							snippetHtml: entry.plain
								? searchSnippet(entry.plain, phrase)
								: null,
							href: entryHref(entry.uniqueName),
							score,
						})),
					),
				)
				.catch((error) => fail("tanahpedia", error)),
		);
	}
	if (tasks.length > 0) await setImmediate();
	if (types.includes("perek")) {
		try {
			add(
				"perek",
				searchPerakim(phrase, limit).map(({ entry, score }) => ({
					type: "perek" as const,
					title: entry.source,
					snippetHtml: searchSnippet(entry.header, phrase),
					href: `/929/${entry.perekId}`,
					score,
				})),
			);
		} catch (error) {
			fail("perek", error);
		}
	}
	if (types.includes("pasuk")) {
		try {
			add(
				"pasuk",
				searchPesukim(phrase, limit).map(({ entry, score }) => {
					// Only scoring fields live in the index; display text and the
					// canonical reference are re-derived here for the few returned
					// hits instead of duplicating every verse in the server heap.
					const perek = getPerekByPerekId(entry.perekId);
					return {
						type: "pasuk" as const,
						title: `${perek.source} ${toLetters(entry.pasukNum)}`,
						snippetHtml: searchSnippet(
							pasukPlainText(perek.pesukim[entry.pasukNum - 1]),
							phrase,
						),
						href: `/929/${entry.perekId}#pasuk-${entry.pasukNum}`,
						score,
					};
				}),
			);
		} catch (error) {
			fail("pasuk", error);
		}
	}
	await Promise.all(tasks);
	// Provider completion depends on database scheduling. Keep section order,
	// counts and degradation notices stable for identical requests.
	for (const type of SEARCH_TYPE_ORDER) {
		const hits = hitsByType.get(type);
		if (hits) {
			response.results.push(...hits);
			response.counts[type] = hits.length;
		}
		if (failedTypes.has(type)) {
			response.availability.push(AVAILABILITY_MESSAGES[type]);
		}
	}
	return response;
}

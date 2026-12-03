import type { PoolConnection } from "mysql2/promise";
import { canonicalJson } from "~/lib/canonical-json";
import {
	type ArticleMentionChangeInput,
	type ArticleMentionLink,
	MAX_ARTICLE_MENTION_LINKS,
	validateArticleMentionChange,
} from "~/lib/tanahpedia/contribution-article-mentions";
import type {
	ChangeInput,
	Contribution,
	Evidence,
	ReviewedChange,
} from "~/lib/tanahpedia/contributions";
import { WEBSITE_BASE } from "~/lib/website-base";
import { txQuery } from "../db";
import {
	articleMentionOccurrenceFinder,
	articleMentionPrefixEnds,
	readArticleMentionSource,
} from "./contribution-article-mentions.server";
import type { ModelCatalogue } from "./contribution-llm.server";

interface EntryMatch {
	entryId: string;
	title: string;
	uniqueName: string;
	matchedName: string;
	disambiguation: string | null;
	entityTypes: string | null;
}

type NarrowedArticleMention = {
	classified: ArticleMentionLink;
	link: ArticleMentionLink;
};

export interface AgentArticleMentionGrounding {
	articleId: string;
	contentHash: string;
	links: ArticleMentionLink[];
	narrowedLinks?: NarrowedArticleMention[];
}

function normalizeSpelling(quote: string): string {
	return quote
		.normalize("NFC")
		.replace(/[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/g, "")
		.replace(/[\u05BE-]/g, " ")
		.replace(/\u05F3/g, "'")
		.replace(/\u05F4/g, '"')
		.trim()
		.replace(/\s+/g, " ");
}

function spellingOffsets(quote: string): Map<string, number> {
	const offsets = new Map<string, number>();
	for (const offset of [0, ...articleMentionPrefixEnds(quote)]) {
		const name = normalizeSpelling(quote.slice(offset));
		if (name && !offsets.has(name)) offsets.set(name, offset);
	}
	return offsets;
}

export async function readAgentArticleMentionCandidates(
	conn: PoolConnection,
	article: Awaited<ReturnType<typeof readArticleMentionSource>>,
	quote: string,
	cursor: number,
	limit: number,
) {
	const find = articleMentionOccurrenceFinder(article.html);
	const occurrences = find(quote).filter(
		(occurrence) =>
			!article.existing.some(
				(link) =>
					link.spanStart < occurrence.spanEnd &&
					occurrence.spanStart < link.spanEnd,
			),
	);
	const offsets = spellingOffsets(quote);
	const variants = [...offsets.keys()];
	const names = [
		...new Set([
			quote,
			...variants,
			...variants.map((name) => name.replace(/ /g, "-")),
		]),
	];
	const args = names.map(() => "?").join(", ");
	const matches = occurrences.length
		? await txQuery<EntryMatch>(
				conn,
				`WITH matches AS (
					SELECT e.id AS entryId,e.title AS matchedName,NULL AS disambiguation
					FROM tanahpedia_entry e WHERE e.title IN (${args})
					UNION
					SELECT e.id,e.unique_name,NULL FROM tanahpedia_entry e WHERE e.unique_name IN (${args})
					UNION
					SELECT s.entry_id,s.name,NULL FROM tanahpedia_entry_synonym s WHERE s.name IN (${args})
					UNION
					SELECT d.entry_id,s.name,d.disambiguation_label
					FROM tanahpedia_entry_synonym s
					JOIN tanahpedia_entry_synonym_disambiguation d ON d.synonym_id=s.id
					WHERE s.name IN (${args})
				)
				SELECT m.entryId,e.title,e.unique_name AS uniqueName,m.matchedName,m.disambiguation,
					(SELECT GROUP_CONCAT(DISTINCT t.entity_type ORDER BY t.entity_type)
					 FROM tanahpedia_entry_entity ee JOIN tanahpedia_entity t ON t.id=ee.entity_id
					 WHERE ee.entry_id=e.id) AS entityTypes
				FROM matches m JOIN tanahpedia_entry e ON e.id=m.entryId
				ORDER BY m.entryId,m.matchedName,m.disambiguation LIMIT 101`,
				[...names, ...names, ...names, ...names],
			)
		: [];
	const entries = new Map<
		string,
		{
			entryId: string;
			title: string;
			uniqueName: string;
			entityTypes: string[];
			matches: Pick<EntryMatch, "matchedName" | "disambiguation">[];
		}
	>();
	for (const match of matches) {
		if (!entries.has(match.entryId))
			entries.set(match.entryId, {
				entryId: match.entryId,
				title: match.title,
				uniqueName: match.uniqueName,
				entityTypes: match.entityTypes?.split(",") ?? [],
				matches: [],
			});
		entries.get(match.entryId)?.matches.push({
			matchedName: match.matchedName,
			disambiguation: match.disambiguation,
		});
	}
	const tooManyMatches = matches.length > 100 || entries.size > 20;
	const page = occurrences.slice(cursor, cursor + limit);
	const narrowedLinks: NarrowedArticleMention[] = [];
	const narrowedByOffset = new Map<
		number,
		Map<number, Omit<ArticleMentionLink, "entryId">>
	>();
	for (const entry of tooManyMatches ? [] : entries.values()) {
		// Prefer an entry's full-phrase match. Otherwise retain the longest
		// exact alias and discard only the fused prefixes before it.
		const offset = Math.min(
			...entry.matches.map(
				({ matchedName }) =>
					offsets.get(normalizeSpelling(matchedName)) ?? Infinity,
			),
		);
		if (offset === 0 || !Number.isFinite(offset)) continue;
		let byEnd = narrowedByOffset.get(offset);
		if (!byEnd) {
			byEnd = new Map(
				find(quote, offset).map((anchor) => [anchor.spanEnd, anchor]),
			);
			narrowedByOffset.set(offset, byEnd);
		}
		for (const anchor of page) {
			const narrowed = byEnd.get(anchor.spanEnd);
			if (narrowed)
				narrowedLinks.push({
					classified: { entryId: entry.entryId, ...anchor },
					link: { entryId: entry.entryId, ...narrowed },
				});
		}
	}
	return {
		articleId: article.articleId,
		contentHash: article.contentHash,
		entries: tooManyMatches ? [] : [...entries.values()],
		tooManyMatches,
		occurrences: page,
		narrowedLinks,
		total: occurrences.length,
		nextCursor: cursor + limit < occurrences.length ? cursor + limit : null,
	};
}

function allowedLinkKeys(
	catalogue: ModelCatalogue,
	preservedChanges: Contribution["changes"],
) {
	const articles = new Map<string, Map<string, ArticleMentionLink[]>>();
	const add = (
		articleId: string,
		contentHash: string,
		links: readonly ArticleMentionLink[],
	) => {
		const versions =
			articles.get(articleId) ?? new Map<string, ArticleMentionLink[]>();
		articles.set(articleId, versions);
		const current = versions.get(contentHash) ?? [];
		versions.set(contentHash, [...current, ...links]);
	};
	for (const grounding of catalogue.articleMentionGroundings ?? [])
		add(grounding.articleId, grounding.contentHash, grounding.links);
	for (const operation of preservedChanges) {
		if (operation.kind !== "article_mentions" || !operation.after) continue;
		const current = catalogue.targets.find(
			(target) =>
				target.kind === operation.kind && target.id === operation.targetId,
		)?.current;
		const after =
			operation.after as unknown as ArticleMentionChangeInput["after"];
		if (current?.contentHash !== after.contentHash) continue;
		const known = new Set(catalogue.references?.entry?.map(({ id }) => id));
		add(
			operation.targetId,
			after.contentHash,
			after.links.filter(({ entryId }) => known.has(entryId)),
		);
	}
	return articles;
}

export function agentArticleMentionVariants(
	catalogue: ModelCatalogue,
	preservedChanges: Contribution["changes"],
) {
	const object = (properties: Record<string, unknown>) => ({
		type: "object",
		additionalProperties: false,
		required: Object.keys(properties),
		properties,
	});
	return [...allowedLinkKeys(catalogue, preservedChanges)].flatMap(
		([articleId, versions]) =>
			[...versions]
				.filter(([, links]) => links.length)
				.map(([contentHash, links]) =>
					object({
						kind: { const: "article_mentions" },
						targetId: { type: "string", enum: [articleId] },
						after: object({
							contentHash: { const: contentHash },
							links: {
								type: "array",
								minItems: 1,
								maxItems: MAX_ARTICLE_MENTION_LINKS,
								uniqueItems: true,
								items: {
									enum: [
										...new Map(
											links.map((link) => [canonicalJson(link), link]),
										).values(),
									],
								},
							},
						}),
					}),
				),
	);
}

export function assertAgentArticleMentionReferences(
	change: ArticleMentionChangeInput,
	catalogue: ModelCatalogue,
	preservedChanges: Contribution["changes"],
) {
	validateArticleMentionChange({ ...change });
	const prior = preservedChanges.find(
		({ kind }) => kind === "article_mentions",
	);
	if (prior && prior.targetId !== change.targetId)
		throw new Error("An agent revision must retain the original article");
	const grounding = allowedLinkKeys(catalogue, preservedChanges)
		.get(change.targetId)
		?.get(change.after.contentHash);
	const allowed = new Set(grounding?.map(canonicalJson));
	if (change.after.links.some((link) => !allowed.has(canonicalJson(link))))
		throw new Error(
			"The agent's article link must match an exact occurrence and entry returned by its article mention reads",
		);
}

/** Project an already validated whole occurrence and entry selection to its exact link text. */
export function materializeAgentArticleMentionChanges(
	changes: ChangeInput[],
	catalogue: ModelCatalogue,
	preservedChanges: Contribution["changes"] = [],
): ChangeInput[] {
	const change = changes[0];
	if (change?.kind !== "article_mentions") return changes;
	const preserved = new Set(
		preservedChanges.flatMap((operation) =>
			operation.kind === change.kind &&
			operation.targetId === change.targetId &&
			operation.after
				? (
						operation.after as unknown as ArticleMentionChangeInput["after"]
					).links.map(canonicalJson)
				: [],
		),
	);
	const narrowed = new Map(
		catalogue.articleMentionGroundings
			?.filter(
				(grounding) =>
					grounding.articleId === change.targetId &&
					grounding.contentHash === change.after.contentHash,
			)
			.flatMap((grounding) =>
				(grounding.narrowedLinks ?? []).map(
					({ classified, link }) => [canonicalJson(classified), link] as const,
				),
			),
	);
	const links = change.after.links.map((link) => {
		const key = canonicalJson(link);
		return preserved.has(key) ? link : (narrowed.get(key) ?? link);
	});
	if (links.every((link, index) => link === change.after.links[index]))
		return changes;
	return [
		validateArticleMentionChange({
			...change,
			after: { ...change.after, links },
		}),
	];
}

const ANCHOR_EVIDENCE_NOTE =
	"הציטוטים המדויקים שעליהם מבוססים הקישורים המוצעים.";

export async function appendAgentArticleMentionEvidence(
	conn: PoolConnection,
	changes: readonly (ChangeInput | ReviewedChange)[],
	evidence: Evidence[],
): Promise<Evidence[]> {
	const operation = changes.find(({ kind }) => kind === "article_mentions");
	if (!operation) return evidence;
	const change = validateArticleMentionChange({
		kind: operation.kind,
		targetId: operation.targetId,
		after: operation.after,
	});
	const source = await readArticleMentionSource(conn, change.targetId, "share");
	if (source.contentHash !== change.after.contentHash)
		throw new Error(
			"The article changed before its link evidence was attached",
		);
	const articleBase = `${WEBSITE_BASE}/929/`;
	const articleTarget = `/${source.articleId}#article-view`;
	const url = `${articleBase}${source.perekId}${articleTarget}`;
	const retained = evidence.filter(
		(item) =>
			item.note !== ANCHOR_EVIDENCE_NOTE ||
			!item.url?.startsWith(articleBase) ||
			!item.url.endsWith(articleTarget),
	);
	if (retained.length === 30) return evidence;
	const quotes = new Set(
		change.after.links.map(({ prefix, quote, suffix }) =>
			[prefix, quote, suffix].join("").trim(),
		),
	);
	let quote = "";
	for (const excerpt of quotes) {
		const next = quote ? `${quote}\n\n${excerpt}` : excerpt;
		if (next.length > 8000) break;
		quote = next;
	}
	const title = source.title?.trim() || `מאמר ${source.articleId}`;
	const citation =
		title.length > 500
			? `${title
					.slice(0, 499)
					.replace(/[\uD800-\uDBFF]$/u, "")
					.trimEnd()}…`
			: title;
	const result = [
		...retained,
		{ citation, quote, url, note: ANCHOR_EVIDENCE_NOTE },
	];
	return canonicalJson(result) === canonicalJson(evidence) ? evidence : result;
}

import { createHash } from "node:crypto";
import type { PoolConnection } from "mysql2/promise";
import { articleCitationPage } from "~/lib/article-linking/citation-page";
import {
	extractCitations,
	type ResolvedCitation,
} from "~/lib/article-linking/citations";
import { canonicalJson } from "~/lib/canonical-json";
import { isContributionAgentReadKind } from "~/lib/tanahpedia/contribution-agent-read-kinds";
import { latestContributionAgentResponses } from "~/lib/tanahpedia/contribution-agent-responses";
import { ContributionAgentToolInputError } from "~/lib/tanahpedia/contribution-agent-tool-errors";
import {
	type ArticleLiteralGrounding,
	expandLiteralCitationCoordinates,
} from "~/lib/tanahpedia/contribution-article-grounding";
import {
	type ArticleLinkChange,
	type ArticleLinkState,
	contributionArticleId,
} from "~/lib/tanahpedia/contribution-article-links";
import { contributionRecordId } from "~/lib/tanahpedia/contribution-identifiers";
import type { ScriptureOccurrencePage } from "~/lib/tanahpedia/contribution-place-profile";
import {
	CONTRIBUTION_RECORDS,
	isContributionRecordKind,
} from "~/lib/tanahpedia/contribution-records";
import { isContributionSourceFact } from "~/lib/tanahpedia/contribution-specials";
import {
	type ChangeState,
	type Contribution,
	type ContributionRevisionSnapshot,
	contributionIssueLinks,
	type ReviewedChange,
	reviewStatus,
	validateIssueScope,
} from "~/lib/tanahpedia/contributions";
import { txQuery, txQueryOne } from "../db";
import {
	type AgentArticleMentionGrounding,
	readAgentArticleMentionCandidates,
} from "./contribution-agent-article-mentions.server";
import { readArticleLinkContext } from "./contribution-article-links.server";
import { readArticleMentionSource } from "./contribution-article-mentions.server";
import {
	readChangeState,
	readMetadataNames,
} from "./contribution-changes.server";
import {
	CONTRIBUTION_PEREK_SELECT,
	readAgentPerek,
	searchAgentPerakim,
} from "./contribution-perek-reads.server";
import {
	type ContributionReference,
	REFERENCE_SELECTS,
} from "./contribution-records.server";
import {
	readScriptureChapter,
	searchScriptureOccurrences,
} from "./contribution-scripture-occurrences.server";
import { readContributionSourceFact } from "./contribution-specials.server";
import { readContribution } from "./contribution-store.server";

export interface AgentCatalogue {
	articleGroundings?: ArticleLiteralGrounding[];
	articleMentionGroundings?: AgentArticleMentionGrounding[];
	scriptureOccurrencePages?: ScriptureOccurrencePage[];
	people: { id: string; name: string }[];
	places: { id: string; name: string }[];
	entities: { id: string; name: string }[];
	targets: {
		id: string;
		kind: string;
		current?: ChangeState;
		label?: string;
	}[];
	references: Record<string, ContributionReference[]>;
}

const INITIAL_LINKED_ISSUE_REPORT_LIMIT = 4;
const INITIAL_LINKED_ISSUE_REPORT_PREVIEW_LENGTH = 500;

const FAMILY_TABLES = {
	parent_child: "tanahpedia_person_parent_child",
	union: "tanahpedia_person_union",
	place: "tanahpedia_place_identification",
} as const;
const ALT_TABLES = [
	...new Set([
		...Object.values(FAMILY_TABLES),
		...Object.values(CONTRIBUTION_RECORDS)
			.filter((spec) =>
				Object.values(spec.fields).some(
					(field) => field.reference === "alternative",
				),
			)
			.map((spec) => spec.table),
	]),
];
const REFERENCES: Record<string, string> = {
	...REFERENCE_SELECTS,
	perek: CONTRIBUTION_PEREK_SELECT,
	article: "SELECT id,name FROM tanah_article",
	article_author: "SELECT id,name FROM tanah_author",
	dedication: "SELECT id,subject AS name FROM tanah_dedication",
	moed: "SELECT id,name FROM tanah_moed",
	place_identification:
		"SELECT i.id,CONCAT(e.name,' - ',COALESCE(i.modern_name,'')) AS name FROM tanahpedia_place_identification i JOIN tanahpedia_place p ON p.id=i.place_id JOIN tanahpedia_entity e ON e.id=p.entity_id",
	alternative: ALT_TABLES.map(
		(table) =>
			`SELECT alt_group_id AS id,'קבוצת דעות חלופיות' AS name FROM ${table} WHERE alt_group_id IS NOT NULL`,
	).join(" UNION "),
};
const REFERENCE_ID_COLUMNS: Record<string, string> = {
	article: "id",
	article_author: "id",
	dedication: "id",
	moed: "id",
	person: "r.id",
	place: "r.id",
	nation: "r.id",
	event: "r.id",
	war: "r.id",
	animal: "r.id",
	object: "r.id",
	temple_tool: "r.id",
	plant: "r.id",
	astronomical_object: "r.id",
	sefer: "r.id",
	saying: "r.id",
	prophecy: "r.id",
	entity: "id",
	entry: "id",
	person_name: "n.id",
	king_role: "r.id",
	war_side: "r.id",
	god: "id",
	tanah_sefer: "id",
	perek: "p.id",
	perush: "id",
	place_identification: "i.id",
};
const SPECIAL_SEARCHES: Record<string, string> = {
	article_links: REFERENCES.article,
	article_mentions: REFERENCES.article,
	metadata: REFERENCE_SELECTS.entity,
	entry: REFERENCE_SELECTS.entry,
	place: REFERENCES.place_identification,
	parent_child:
		"SELECT r.id,CONCAT(a.name,' / ',b.name) AS name FROM tanahpedia_person_parent_child r JOIN tanahpedia_person p ON p.id=r.parent_id JOIN tanahpedia_entity a ON a.id=p.entity_id JOIN tanahpedia_person c ON c.id=r.child_id JOIN tanahpedia_entity b ON b.id=c.entity_id",
	union:
		"SELECT r.id,CONCAT(a.name,' / ',b.name) AS name FROM tanahpedia_person_union r JOIN tanahpedia_person p ON p.id=r.person1_id JOIN tanahpedia_entity a ON a.id=p.entity_id JOIN tanahpedia_person c ON c.id=r.person2_id JOIN tanahpedia_entity b ON b.id=c.entity_id",
	alias_mapping:
		"SELECT MIN(id) AS id,name FROM tanahpedia_entry_synonym GROUP BY name",
	source_reference:
		"SELECT s.id,CONCAT(g.target_id,' / ',s.perek_id,' / ',COALESCE(s.pasuk_number,'')) AS name FROM tanahpedia_tanah_source s JOIN tanahpedia_source_group g ON g.id=s.source_group_id UNION ALL SELECT s.id,CONCAT(g.target_id,' / ',s.source_text) AS name FROM tanahpedia_non_tanah_source s JOIN tanahpedia_source_group g ON g.id=s.source_group_id",
};

/** Exact accepted dispatch keys, checked against the pure declaration vocabulary. */
export function contributionAgentReadDispatchKinds(): string[] {
	return [
		...Object.keys(REFERENCES),
		...[
			...Object.keys(CONTRIBUTION_RECORDS),
			...Object.keys(SPECIAL_SEARCHES),
		].map((kind) => `target:${kind}`),
	];
}

function emptyCatalogue(): AgentCatalogue {
	return { people: [], places: [], entities: [], targets: [], references: {} };
}

function latest<T>(rows: T[], key: (row: T) => string): T[] {
	return [...new Map(rows.map((row) => [key(row), row])).values()];
}

export function mergeAgentCatalogues(
	...catalogues: AgentCatalogue[]
): AgentCatalogue {
	const key = (row: { id: string | number }) => String(row.id).toLowerCase();
	const families = new Set(
		catalogues.flatMap((catalogue) => Object.keys(catalogue.references)),
	);
	const scriptureOccurrencePages = catalogues.flatMap(
		(catalogue) => catalogue.scriptureOccurrencePages ?? [],
	);
	const articleGroundings = latest(
		catalogues.flatMap((catalogue) => catalogue.articleGroundings ?? []),
		canonicalJson,
	);
	const articleMentionGroundings = latest(
		catalogues.flatMap((catalogue) => catalogue.articleMentionGroundings ?? []),
		canonicalJson,
	);
	return {
		...(articleGroundings.length ? { articleGroundings } : {}),
		...(articleMentionGroundings.length ? { articleMentionGroundings } : {}),
		...(scriptureOccurrencePages.length ? { scriptureOccurrencePages } : {}),
		people: latest(
			catalogues.flatMap((catalogue) => catalogue.people),
			key,
		),
		places: latest(
			catalogues.flatMap((catalogue) => catalogue.places),
			key,
		),
		entities: latest(
			catalogues.flatMap((catalogue) => catalogue.entities),
			key,
		),
		targets: latest(
			catalogues.flatMap((catalogue) => catalogue.targets),
			(row) => `${row.kind}:${key(row)}`,
		),
		references: Object.fromEntries(
			[...families].map((family) => [
				family,
				latest(
					catalogues.flatMap((catalogue) => catalogue.references[family] ?? []),
					key,
				),
			]),
		),
	};
}

function hash(value: unknown): string {
	return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function targetKind(value: string): ReviewedChange["kind"] {
	if (isContributionRecordKind(value) || Object.hasOwn(SPECIAL_SEARCHES, value))
		return value as ReviewedChange["kind"];
	throw new Error("Unsupported contribution target kind");
}

function referenceSql(kind: string): string {
	if (!Object.hasOwn(REFERENCES, kind))
		throw new Error("Unsupported contribution reference kind");
	return REFERENCES[kind];
}

function targetSql(kind: ReviewedChange["kind"]): string {
	if (!isContributionRecordKind(kind)) return SPECIAL_SEARCHES[kind];
	const spec = CONTRIBUTION_RECORDS[kind];
	const labels = Object.values(spec.fields)
		.filter((field) => field.type !== "blob")
		.map((field) => {
			if (field.reference && field.reference !== "alternative") {
				return `(SELECT named.name FROM (${referenceSql(field.reference)}) named WHERE named.id=r.${field.column})`;
			}
			if (field.lookup)
				return `(SELECT name FROM ${field.lookup} WHERE id=r.${field.column})`;
			return `CAST(r.${field.column} AS CHAR)`;
		});
	return `SELECT r.id,CONCAT_WS(' / ',r.id,${labels.join(",")}) AS name FROM ${spec.table} r${spec.where ? ` WHERE ${spec.where}` : ""}`;
}

function identifier(value: unknown): string | number {
	if (typeof value === "number" && Number.isSafeInteger(value) && value > 0)
		return value;
	if (typeof value === "string" && value.length > 0 && value.length <= 255)
		return value;
	throw new Error("Invalid contribution tool record identifier");
}

function targetIdentifier(
	kind: ReviewedChange["kind"],
	value: unknown,
): string {
	return kind === "article_links" || kind === "article_mentions"
		? contributionArticleId(typeof value === "number" ? String(value) : value)
		: contributionRecordId(value, "id");
}

const ARTICLE_REFERENCES = new Set([
	"article",
	"article_author",
	"dedication",
	"moed",
]);

function articleTextPage(args: Record<string, unknown>) {
	const cursor = args.cursor ?? 0;
	const limit = args.limit ?? 4000;
	if (
		typeof cursor !== "number" ||
		!Number.isSafeInteger(cursor) ||
		cursor < 0 ||
		typeof limit !== "number" ||
		!Number.isInteger(limit) ||
		limit < 1 ||
		limit > 16000
	)
		throw new Error("Invalid article text page");
	const citationCursor = args.citationCursor ?? 0;
	const citationLimit = args.citationLimit ?? 25;
	if (
		typeof citationCursor !== "number" ||
		!Number.isSafeInteger(citationCursor) ||
		citationCursor < 0 ||
		typeof citationLimit !== "number" ||
		!Number.isInteger(citationLimit) ||
		citationLimit < 1 ||
		citationLimit > 50
	)
		throw new Error("Invalid article citation page");
	return { cursor, limit, citationCursor, citationLimit };
}

function pageArguments(args: Record<string, unknown>) {
	const cursor = args.cursor ?? 0;
	const limit = args.limit ?? 25;
	if (
		typeof cursor !== "number" ||
		!Number.isSafeInteger(cursor) ||
		cursor < 0 ||
		typeof limit !== "number" ||
		!Number.isInteger(limit) ||
		limit < 1 ||
		limit > 50
	) {
		throw new Error("Invalid contribution tool page");
	}
	return { cursor, limit };
}

function page<T>(items: T[], cursor: number, limit: number) {
	return {
		items: items.slice(cursor, cursor + limit),
		total: items.length,
		nextCursor: cursor + limit < items.length ? cursor + limit : null,
	};
}

function argumentsFor(name: string, raw: unknown): Record<string, unknown> {
	const fields: Record<string, string[]> = {
		discussion: ["source", "issueId", "filter", "cursor", "limit"],
		history: ["cursor", "limit"],
		search: ["kind", "query", "cursor", "limit"],
		record: ["kind", "id"],
		related: ["cursor", "limit", "id", "section"],
		article_text: ["id", "cursor", "limit", "citationCursor", "citationLimit"],
		article_mention_candidates: ["id", "quote", "cursor", "limit"],
		scripture_occurrences: ["spellings", "book", "cursor", "limit"],
		scripture_chapter: ["perekId", "cursor", "limit"],
		place_profile_words: ["id", "cursor", "limit"],
	};
	if (!Object.hasOwn(fields, name))
		throw new Error("Unsupported contribution agent tool");
	if (!raw || typeof raw !== "object" || Array.isArray(raw))
		throw new Error("Invalid contribution tool arguments");
	const args = raw as Record<string, unknown>;
	if (Object.keys(args).some((key) => !fields[name].includes(key)))
		throw new Error("Unsupported contribution tool argument");
	return args;
}

class ContextReader {
	readonly catalogue = emptyCatalogue();
	readonly records: { kind: string; id: string | number; current: unknown }[] =
		[];
	private readonly seen = new Set<string>();
	private readonly articles = new Map<
		string,
		Awaited<ReturnType<typeof readArticleLinkContext>> | null
	>();
	private readonly articleMentionSources = new Map<
		string,
		Awaited<ReturnType<typeof readArticleMentionSource>> | null
	>();
	constructor(
		private readonly conn: PoolConnection,
		private readonly alternativeId: string,
		private readonly lockReferences: boolean,
	) {}

	private async lockedAlternative(
		id: string | number,
	): Promise<ContributionReference | null> {
		for (const table of ALT_TABLES) {
			const candidate = await txQueryOne<{ id: string }>(
				this.conn,
				`SELECT id FROM ${table} WHERE alt_group_id=? ORDER BY id LIMIT 1`,
				[id],
			);
			if (!candidate) continue;
			// Lock one existing witness by its primary key, never the nonunique
			// group range. Its membership pins the existence-only projection.
			const witness = await txQueryOne<{ id: string }>(
				this.conn,
				`SELECT alt_group_id AS id FROM ${table} WHERE id=? AND alt_group_id=? FOR UPDATE NOWAIT`,
				[candidate.id, id],
			);
			return witness ? { id: witness.id, name: "קבוצת דעות חלופיות" } : null;
		}
		return null;
	}

	private async readReference(
		kind: string,
		id: string | number,
		sql: string,
	): Promise<ContributionReference | null> {
		if (kind === "perek") {
			const row = await readAgentPerek(this.conn, id, this.lockReferences);
			if (!row) return null;
			const { coordinates, ...reference } = row;
			this.records.push({
				kind: "perek_coordinates",
				id,
				current: coordinates,
			});
			return reference;
		}
		if (!this.lockReferences && !ARTICLE_REFERENCES.has(kind))
			return txQueryOne<ContributionReference>(
				this.conn,
				`SELECT candidate.* FROM (${sql}) candidate WHERE candidate.id=?`,
				[id],
			);
		if (kind === "alternative") return this.lockedAlternative(id);
		const column = REFERENCE_ID_COLUMNS[kind];
		if (!column)
			throw new Error("Missing contribution reference lock contract");
		return txQueryOne<ContributionReference>(
			this.conn,
			`${sql} WHERE ${column}=? ${ARTICLE_REFERENCES.has(kind) ? "FOR SHARE" : "FOR UPDATE NOWAIT"}`,
			[id],
		);
	}

	async reference(
		kind: string,
		id: string | number,
	): Promise<ContributionReference | null> {
		if (ARTICLE_REFERENCES.has(kind))
			id = Number(
				contributionArticleId(typeof id === "number" ? String(id) : id),
			);
		const key = `reference:${kind}:${String(id).toLowerCase()}`;
		if (this.seen.has(key))
			return (
				this.catalogue.references[kind]?.find(
					(row) => String(row.id).toLowerCase() === String(id).toLowerCase(),
				) ?? null
			);
		this.seen.add(key);
		const sql = referenceSql(kind);
		const row =
			kind === "alternative" &&
			String(id).toLowerCase() === this.alternativeId.toLowerCase()
				? { id, name: "קבוצת דעות חדשה לפנייה" }
				: await this.readReference(kind, id, sql);
		this.records.push({ kind, id, current: row });
		if (!row) return null;
		this.catalogue.references[kind] ??= [];
		this.catalogue.references[kind].push(row);
		if (["person", "place", "entity"].includes(kind)) {
			const destination =
				kind === "person"
					? this.catalogue.people
					: kind === "place"
						? this.catalogue.places
						: this.catalogue.entities;
			destination.push({ id: String(row.id), name: row.name });
		}
		if (row.ownerId) {
			const owner =
				kind === "person_name" || kind === "king_role"
					? "person"
					: kind === "war_side"
						? "war"
						: "entity";
			await this.reference(owner, row.ownerId);
		}
		return row;
	}

	async article(id: string) {
		if (this.articles.has(id)) return this.articles.get(id) ?? null;
		// Pin the exact article before reading its text and link state. All
		// canonical reads use the current version, even after a lock wait.
		if (!(await this.reference("article", Number(id)))) {
			this.articles.set(id, null);
			return null;
		}
		const article = await readArticleLinkContext(this.conn, id, {
			current: true,
		});
		this.articles.set(id, article);
		this.records.push({
			kind: "article_source",
			id,
			current: {
				title: article.title,
				sourceHash: article.state.sourceHash,
				contentHash: article.state.contentHash,
				plainTextLength: article.plainText.length,
				encoding: "UTF-16",
				readLocator: {
					tool: "article_text",
					arguments: { id, cursor: 0, limit: 4000 },
				},
			},
		});
		return article;
	}

	async groundArticleCitations(
		articleId: string,
		sourceHash: string,
		citations: readonly ResolvedCitation[],
	) {
		const chapters: ArticleLiteralGrounding["chapters"] = [];
		for (const id of [
			...new Set(citations.map((citation) => citation.perekId)),
		].sort((a, b) => a - b)) {
			if (!(await this.reference("perek", id)))
				throw new Error("An article citation chapter changed during execution");
			const coordinates = this.records.find(
				(record) =>
					record.kind === "perek_coordinates" && Number(record.id) === id,
			);
			if (!coordinates)
				throw new Error("Missing article citation chapter receipt");
			chapters.push({ id, fingerprint: hash(coordinates.current) });
		}
		this.catalogue.articleGroundings ??= [];
		this.catalogue.articleGroundings.push({
			articleId,
			sourceHash,
			coordinates: expandLiteralCitationCoordinates(citations),
			chapters,
			citations: citations.map((citation) => ({ ...citation })),
		});
	}

	async articleMentionSource(id: string) {
		const cached = this.articleMentionSources.get(id);
		if (cached !== undefined) return cached;
		const source = (await this.reference("article", Number(id)))
			? await readArticleMentionSource(
					this.conn,
					id,
					this.lockReferences ? "share" : false,
				)
			: null;
		this.articleMentionSources.set(id, source);
		return source;
	}

	async target(
		kind: ReviewedChange["kind"],
		id: string,
		context?: ChangeState | null,
	): Promise<ChangeState | null> {
		const key = `target:${kind}:${id.toLowerCase()}`;
		if (this.seen.has(key))
			return (
				this.catalogue.targets.find(
					(row) =>
						row.kind === kind && row.id.toLowerCase() === id.toLowerCase(),
				)?.current ?? null
			);
		this.seen.add(key);
		const current =
			kind === "article_links"
				? (((await this.article(id))?.state as unknown as ChangeState | null) ??
					null)
				: kind === "article_mentions"
					? await this.articleMentionSource(id).then((source) =>
							source
								? {
										contentHash: source.contentHash,
										perekId: source.perekId,
										existing: source.existing,
									}
								: null,
						)
					: await readChangeState(this.conn, kind, id, context);
		this.records.push({ kind: `target:${kind}`, id, current });
		if (current) {
			this.catalogue.targets.push({ kind, id, current });
			await this.references(kind, current);
			if (kind === "metadata") {
				await this.reference("entity", id);
				const names = await readMetadataNames(this.conn, id);
				this.records.push({ kind: "metadata_names", id, current: names });
				for (const name of names) await this.reference("person_name", name.id);
			}
			if (kind === "entry") await this.reference("entry", id);
		}
		return current;
	}

	async references(
		kind: ReviewedChange["kind"],
		state: ChangeState,
	): Promise<void> {
		if (kind === "article_mentions") {
			if (Array.isArray(state.links))
				for (const link of state.links)
					if (
						link &&
						typeof link === "object" &&
						"entryId" in link &&
						typeof link.entryId === "string"
					)
						await this.reference("entry", link.entryId);
			return;
		}
		if (kind === "article_links") {
			if (Array.isArray(state.commands)) {
				for (const command of (state as unknown as ArticleLinkChange)
					.commands) {
					if (command.relationshipKey === "primaryPerek")
						await this.reference("perek", command.target.perekId);
					if (command.relationshipKey === "coveringSources")
						for (const coordinate of command.target.pasukCoordinates)
							await this.reference("perek", coordinate.perekId);
					if (command.relationshipKey === "dedicationAssignments")
						await this.reference("dedication", command.target.dedicationId);
					if (command.relationshipKey === "moadim")
						for (const id of command.target.moedIds)
							await this.reference("moed", id);
				}
			} else {
				const article = state as unknown as ArticleLinkState;
				await this.reference("perek", article.perekId);
				await this.reference("article_author", article.authorId);
				for (const coordinate of article.coveringSources)
					await this.reference("perek", coordinate.perekId);
				for (const assignment of article.dedicationAssignments)
					await this.reference("dedication", assignment.dedicationId);
				for (const id of article.moedIds) await this.reference("moed", id);
			}
			return;
		}
		const fields: Record<string, string> = isContributionRecordKind(kind)
			? Object.fromEntries(
					Object.entries(CONTRIBUTION_RECORDS[kind].fields)
						.filter(([, field]) => field.reference)
						.map(([key, field]) => [key, field.reference ?? ""]),
				)
			: {
					parentId: "person",
					childId: "person",
					person1Id: "person",
					person2Id: "person",
					placeId: "place",
					altGroupId: "alternative",
				};
		if (kind === "metadata") fields.entityId = "entity";
		if (kind === "source_reference")
			Object.assign(fields, { perekId: "perek", perushId: "perush" });
		for (const [key, family] of Object.entries(fields)) {
			const id = state[key];
			if (typeof id === "string" || typeof id === "number")
				await this.reference(family, id);
		}
		if (kind === "alias_mapping" && Array.isArray(state.targets)) {
			for (const destination of state.targets) {
				if (
					!destination ||
					typeof destination !== "object" ||
					Array.isArray(destination) ||
					typeof destination.entryId !== "string"
				)
					throw new Error("Invalid contribution alias reference");
				await this.reference("entry", destination.entryId);
			}
		}
		if (
			kind === "source_reference" &&
			typeof state.targetKind === "string" &&
			typeof state.targetId === "string"
		) {
			if (isContributionSourceFact(state.targetKind)) {
				const sourceKey = `source:${state.targetKind}:${state.targetId.toLowerCase()}`;
				if (this.seen.has(sourceKey)) return;
				this.seen.add(sourceKey);
				const current = await readContributionSourceFact(
					this.conn,
					state.targetKind,
					state.targetId,
				);
				this.records.push({
					kind: `source:${state.targetKind}`,
					id: state.targetId,
					current,
				});
				if (current) {
					const kind =
						state.targetKind === "place_identification"
							? "place"
							: targetKind(state.targetKind);
					this.catalogue.targets.push({
						kind: state.targetKind,
						id: state.targetId,
						current,
					});
					await this.references(kind, current);
				}
			} else await this.reference(state.targetKind, state.targetId);
		}
	}
}

type ContributionContextItem = Pick<
	Contribution,
	"id" | "kind" | "issueId" | "issueLinks" | "closeIssue"
>;

/** Call before any consistent read in the final transaction. The identity hint
 * comes from preparation outside it; reading it here first could create an old
 * REPEATABLE READ snapshot before a dependency lock becomes available. After
 * these locks, the caller must reread the fingerprint to reject new members
 * committed between preparation and acquiring the parent lock. */
export async function lockContributionAgentContext(
	conn: PoolConnection,
	item: ContributionContextItem,
	relatedIds: readonly string[],
): Promise<void> {
	const issueIds = contributionContextIssueIds(item).sort();
	const itemId = item.id.toLowerCase();
	if (!issueIds.length) {
		const locked = await readContribution(conn, itemId, true);
		if (locked.kind !== "pr" || contributionContextIssueIds(locked).length)
			throw new Error("Contribution context changed before completion");
		return;
	}

	// Merge and agent completion both acquire issues before proposals.
	for (const id of issueIds) {
		const issue = await readContribution(conn, id, true);
		if (issue.kind !== "issue")
			throw new Error("Contribution context changed before completion");
	}
	const ids = [...new Set(relatedIds.map((id) => id.toLowerCase()))].sort();
	if (item.kind === "pr" && !ids.includes(itemId))
		throw new Error("Contribution context changed before completion");

	// Exact primary-key locks avoid unnecessary gaps in the related index.
	for (const id of ids) {
		const proposal = await readContribution(conn, id, true);
		if (!belongsToContributionIssues(proposal, issueIds))
			throw new Error("Contribution context changed before completion");
		if (
			item.kind === "pr" &&
			id === itemId &&
			canonicalJson(contributionContextIssueIds(proposal).sort()) !==
				canonicalJson(issueIds)
		) {
			throw new Error("Contribution context changed before completion");
		}
	}
}

function contributionContextIssueIds(item: ContributionContextItem): string[] {
	if (item.kind === "issue") return [item.id.toLowerCase()];
	return [
		...new Set(
			contributionIssueLinks(item).map(({ issueId }) => issueId.toLowerCase()),
		),
	];
}

async function readContextIssue(conn: PoolConnection, id: string) {
	const issue = await readContribution(conn, id);
	if (issue.kind !== "issue")
		throw new Error("Linked context item is not an issue");
	return issue;
}

async function linkedIssue(
	conn: PoolConnection,
	item: Contribution,
	rawId?: unknown,
): Promise<Contribution | null> {
	const issueIds = contributionContextIssueIds(item);
	const requestedId =
		rawId === undefined
			? undefined
			: contributionRecordId(rawId, "issueId").toLowerCase();
	if (requestedId && !issueIds.includes(requestedId)) {
		throw new ContributionAgentToolInputError("invalid_arguments");
	}
	if (item.kind === "issue") return item;
	const id = requestedId ?? issueIds[0];
	return id ? readContextIssue(conn, id) : null;
}

function belongsToContributionIssues(
	proposal: Contribution,
	issueIds: string[],
) {
	return (
		proposal.kind === "pr" &&
		contributionIssueLinks(proposal).some(({ issueId }) =>
			issueIds.includes(issueId.toLowerCase()),
		)
	);
}

async function readRelatedProposal(
	conn: PoolConnection,
	current: Contribution,
	id: string,
): Promise<Contribution> {
	const issueIds = contributionContextIssueIds(current);
	if (!issueIds.length) throw new Error("Proposal is not linked to this issue");
	const proposal = await readContribution(conn, id);
	if (!belongsToContributionIssues(proposal, issueIds))
		throw new Error("Proposal is not linked to this issue");
	return proposal;
}

function orderedEvents(item: Contribution) {
	return [...item.events].sort(
		(a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id),
	);
}

function pendingFeedback(item: Contribution) {
	const responses = latestContributionAgentResponses(item.events);
	return item.events
		.filter(
			(event) =>
				["comment", "changes_requested"].includes(event.kind) &&
				event.actor.kind === "human" &&
				responses.get(event.id)?.status !== "addressed",
		)
		.map((event) => ({
			...event,
			latestResponse: responses.get(event.id) ?? null,
		}));
}

async function relatedContributions(
	conn: PoolConnection,
	item: Contribution,
	window?: { cursor: number; limit: number },
) {
	const issueIds = contributionContextIssueIds(item);
	if (!issueIds.length) return { items: [], total: 0, nextCursor: null };
	const placeholders = issueIds.map(() => "?").join(",");
	const where =
		"FROM tanahpedia_contribution WHERE kind='pr' AND (issue_id IN (" +
		placeholders +
		") OR id IN (SELECT pr_id FROM tanahpedia_contribution_issue_link WHERE issue_id IN (" +
		placeholders +
		")))";
	const params = [...issueIds, ...issueIds];
	const count = window
		? await txQueryOne<{ total: number }>(
				conn,
				`SELECT COUNT(*) AS total ${where}`,
				params,
			)
		: null;
	const rows = await txQuery<{ id: string }>(
		conn,
		`SELECT id ${where} ORDER BY number,id${window ? ` LIMIT ${window.limit} OFFSET ${window.cursor}` : ""}`,
		params,
	);
	const related = [];
	for (const row of rows) {
		const proposal = await readContribution(conn, row.id);
		if (!belongsToContributionIssues(proposal, issueIds))
			throw new Error(
				"Related proposal no longer belongs to an issue in this context",
			);
		related.push(proposal);
	}
	const total = Number(count?.total ?? rows.length);
	return {
		items: related,
		total,
		nextCursor:
			window && rows.length > 0 && window.cursor + rows.length < total
				? window.cursor + rows.length
				: null,
	};
}

function orderedHistory(item: Contribution) {
	return [...(item.revisionHistory ?? [])].sort(
		(a, b) => a.revision - b.revision || a.at.localeCompare(b.at),
	);
}

export async function readContributionAgentTool(
	conn: PoolConnection,
	item: Contribution,
	name: string,
	raw: unknown,
	lockReferences = false,
): Promise<{ data: unknown; catalogue: AgentCatalogue }> {
	const args = argumentsFor(name, raw);
	const current = await readContribution(conn, item.id);
	const reader = new ContextReader(
		conn,
		current.issueId ?? current.id,
		lockReferences,
	);
	if (name === "scripture_chapter") {
		if (
			typeof args.perekId !== "number" ||
			(args.cursor !== undefined && typeof args.cursor !== "number") ||
			(args.limit !== undefined && typeof args.limit !== "number")
		)
			throw new Error("Invalid scripture chapter arguments");
		return {
			data: await readScriptureChapter(args.perekId, args.cursor, args.limit),
			catalogue: reader.catalogue,
		};
	}
	if (name === "place_profile_words") {
		const id =
			args.id === undefined ? current.id : contributionRecordId(args.id, "id");
		const proposal =
			id.toLowerCase() === current.id.toLowerCase()
				? current
				: await readRelatedProposal(conn, current, id);
		const change =
			proposal.kind === "pr"
				? proposal.changes.find(
						(candidate) => candidate.kind === "place_profile",
					)
				: undefined;
		if (!change) {
			throw new ContributionAgentToolInputError("invalid_arguments");
		}
		if (!Array.isArray(change.after?.occurrences))
			throw new Error("The place profile has no readable occurrences");
		const { cursor, limit } = pageArguments(args);
		return {
			data: {
				proposalId: proposal.id,
				...page(change.after.occurrences, cursor, limit),
			},
			catalogue: reader.catalogue,
		};
	}
	if (name === "scripture_occurrences") {
		if (
			!Array.isArray(args.spellings) ||
			!args.spellings.every((spelling) => typeof spelling === "string") ||
			(args.book !== undefined && typeof args.book !== "string") ||
			(args.cursor !== undefined && typeof args.cursor !== "number") ||
			(args.limit !== undefined && typeof args.limit !== "number")
		)
			throw new Error("Invalid scripture occurrence search arguments");
		const data = await searchScriptureOccurrences({
			spellings: args.spellings,
			book: args.book,
			cursor: args.cursor,
			limit: args.limit,
		});
		const cursor = args.cursor ?? 0;
		reader.catalogue.scriptureOccurrencePages = [
			{
				spellings: args.spellings,
				...(args.book === undefined ? {} : { book: args.book }),
				cursor,
				total: data.total,
				items: data.items.map(
					({ perekId, pasukNumber, segmentStart, segmentEnd, text }) => ({
						perekId,
						pasukNumber,
						segmentStart,
						segmentEnd,
						text,
					}),
				),
			},
		];
		return {
			data: {
				...data,
				items: data.items.map((item, index) => ({
					...item,
					ordinal: cursor + index,
				})),
			},
			catalogue: reader.catalogue,
		};
	}
	if (name === "related") {
		const { cursor, limit } = pageArguments(args);
		const section = args.section ?? "items";
		if (
			section !== "items" &&
			section !== "discussion" &&
			section !== "history"
		)
			throw new Error("Invalid related proposal section");
		if (section === "items") {
			if (args.id !== undefined)
				throw new Error("Related proposal items do not accept an identifier");
			const proposals = await relatedContributions(conn, current, {
				cursor,
				limit,
			});
			return {
				data: { ...proposals, items: proposals.items.map(summary) },
				catalogue: reader.catalogue,
			};
		}
		const id = contributionRecordId(args.id, "id");
		const proposal = await readRelatedProposal(conn, current, id);
		return {
			data:
				section === "discussion"
					? page(orderedEvents(proposal), cursor, limit)
					: page(orderedHistory(proposal), cursor, limit),
			catalogue: reader.catalogue,
		};
	}
	if (name === "discussion" || name === "history") {
		const { cursor, limit } = pageArguments(args);
		if (name === "history")
			return {
				data: page(orderedHistory(current), cursor, limit),
				catalogue: reader.catalogue,
			};
		if (args.source !== "item" && args.source !== "issue")
			throw new Error("Invalid discussion source");
		const filter = args.filter === undefined ? "all" : args.filter;
		if (filter !== "all" && filter !== "pending_feedback")
			throw new Error("Invalid discussion filter");
		if (args.issueId !== undefined && args.source !== "issue")
			throw new ContributionAgentToolInputError("invalid_arguments");
		const source =
			args.source === "item"
				? current
				: await linkedIssue(conn, current, args.issueId);
		const events = page(
			source
				? filter === "pending_feedback"
					? pendingFeedback(source).reverse()
					: orderedEvents(source)
				: [],
			cursor,
			limit,
		);
		return {
			data:
				source && args.issueId !== undefined && cursor === 0
					? {
							...events,
							issueReport: {
								id: source.id,
								title: source.title,
								description: source.description,
								evidence: source.evidence,
								...(source.scope ? { scope: source.scope } : {}),
							},
						}
					: events,
			catalogue: reader.catalogue,
		};
	}
	if (name === "article_mention_candidates") {
		const id = contributionArticleId(args.id);
		const { quote, cursor = 0, limit = 8 } = args;
		if (
			typeof quote !== "string" ||
			!quote.trim() ||
			quote.length > 255 ||
			typeof cursor !== "number" ||
			!Number.isSafeInteger(cursor) ||
			cursor < 0 ||
			typeof limit !== "number" ||
			!Number.isInteger(limit) ||
			limit < 1 ||
			limit > 25
		)
			throw new ContributionAgentToolInputError("invalid_arguments");
		const source = await reader.articleMentionSource(id);
		if (!source)
			return { data: { id, record: null }, catalogue: reader.catalogue };
		await reader.target("article_mentions", id);
		const { narrowedLinks, ...candidates } =
			await readAgentArticleMentionCandidates(
				conn,
				source,
				quote,
				cursor,
				limit,
			);
		const entryIds: string[] = [];
		for (const entry of candidates.entries)
			if (await reader.reference("entry", entry.entryId))
				entryIds.push(entry.entryId);
		const entries = candidates.entries.filter((entry) =>
			entryIds.includes(entry.entryId),
		);
		reader.catalogue.articleMentionGroundings = [
			{
				articleId: id,
				contentHash: candidates.contentHash,
				links: candidates.occurrences.flatMap((anchor) =>
					entries.map(({ entryId }) => ({ entryId, ...anchor })),
				),
				...(narrowedLinks.length
					? {
							narrowedLinks: narrowedLinks.filter(({ link }) =>
								entryIds.includes(link.entryId),
							),
						}
					: {}),
			},
		];
		return {
			data: { ...candidates, entries },
			catalogue: reader.catalogue,
		};
	}
	if (name === "article_text") {
		const id = contributionArticleId(args.id);
		const page = articleTextPage(args),
			{ cursor, limit } = page;
		const article = await reader.article(id);
		if (!article)
			return {
				data: { id, record: null, records: reader.records },
				catalogue: reader.catalogue,
			};
		const citations = articleCitationPage(
			article.plainText,
			{
				perakim: await searchAgentPerakim(conn, ""),
				authors: [],
				dedications: [],
			},
			{ ...page, sourceHash: article.state.sourceHash },
		);
		const dependencies = [
			...new Set(
				citations.items.flatMap((citation) =>
					citation.kind === "resolved"
						? [citation.perekId]
						: (citation.dependencyPerekIds ?? []),
				),
			),
		].sort((a, b) => a - b);
		for (const perekId of dependencies)
			await reader.reference("perek", perekId);
		await reader.groundArticleCitations(
			id,
			article.state.sourceHash,
			citations.items.filter((citation) => citation.kind === "resolved"),
		);
		return {
			data: {
				id,
				title: article.title,
				sourceHash: article.state.sourceHash,
				contentHash: article.state.contentHash,
				encoding: "UTF-16",
				cursor,
				total: article.plainText.length,
				text: article.plainText.slice(cursor, cursor + limit),
				citations,
				nextCursor:
					cursor + limit < article.plainText.length ? cursor + limit : null,
				records: reader.records,
			},
			catalogue: reader.catalogue,
		};
	}
	if (typeof args.kind !== "string")
		throw new Error("Missing contribution tool kind");
	if (!isContributionAgentReadKind(args.kind))
		throw new Error(
			args.kind.startsWith("target:")
				? "Unsupported contribution target kind"
				: "Unsupported contribution reference kind",
		);
	const isTarget = args.kind.startsWith("target:");
	const kind = isTarget ? targetKind(args.kind.slice(7)) : args.kind;
	const sql = isTarget
		? targetSql(kind as ReviewedChange["kind"])
		: referenceSql(kind);
	if (name === "record") {
		const id = identifier(args.id);
		const record = isTarget
			? await reader.target(
					kind as ReviewedChange["kind"],
					targetIdentifier(kind as ReviewedChange["kind"], id),
				)
			: await reader.reference(kind, id);
		return {
			data: { kind: args.kind, id, record, records: reader.records },
			catalogue: reader.catalogue,
		};
	}
	const { cursor, limit } = pageArguments(args);
	if (typeof args.query !== "string" || args.query.length > 255)
		throw new Error("Invalid contribution catalogue search");
	if (!isTarget && kind === "perek") {
		const found = await searchAgentPerakim(conn, args.query),
			rows = found.slice(cursor, cursor + limit),
			items = [];
		for (const row of rows) {
			const current = await reader.reference("perek", row.id);
			if (current) items.push(current);
		}
		return {
			data: {
				items,
				total: found.length,
				nextCursor:
					rows.length > 0 && cursor + rows.length < found.length
						? cursor + rows.length
						: null,
				records: reader.records,
			},
			catalogue: reader.catalogue,
		};
	}
	const pattern = `%${args.query.replace(/=/g, "==").replace(/%/g, "=%").replace(/_/g, "=_")}%`;
	const where =
		"WHERE candidate.name LIKE ? ESCAPE '=' OR CAST(candidate.id AS CHAR) LIKE ? ESCAPE '='";
	const count = await txQueryOne<{ total: number }>(
		conn,
		`SELECT COUNT(*) AS total FROM (${sql}) candidate ${where}`,
		[pattern, pattern],
	);
	const total = Number(count?.total ?? 0);
	const rows = await txQuery<ContributionReference>(
		conn,
		`SELECT candidate.* FROM (${sql}) candidate ${where} ORDER BY candidate.name,candidate.id LIMIT ${limit} OFFSET ${cursor}`,
		[pattern, pattern],
	);
	const items = [];
	for (const row of rows) {
		if (isTarget) {
			const current = await reader.target(
				kind as ReviewedChange["kind"],
				targetIdentifier(kind as ReviewedChange["kind"], row.id),
			);
			const label =
				kind === "article_links"
					? ((await reader.article(String(row.id)))?.title ?? row.name)
					: row.name;
			items.push({ kind, id: row.id, label, current });
		} else {
			const current = await reader.reference(kind, row.id);
			if (current) items.push(current);
		}
	}
	return {
		data: {
			items,
			total,
			nextCursor:
				rows.length > 0 && cursor + rows.length < total
					? cursor + rows.length
					: null,
			records: reader.records,
		},
		catalogue: reader.catalogue,
	};
}

function semanticSnapshot(snapshot: ContributionRevisionSnapshot) {
	const { version: _version, ...semantic } = snapshot;
	return semantic;
}

function semanticItem(item: Contribution) {
	const {
		generation: _generation,
		version: _version,
		updatedAt: _updatedAt,
		...semantic
	} = item;
	return {
		...semantic,
		revisionHistory: item.revisionHistory?.map(semanticSnapshot),
		events: item.events.map((event) => ({
			...event,
			snapshot: event.snapshot ? semanticSnapshot(event.snapshot) : undefined,
		})),
	};
}

async function preloadIssueScope(reader: ContextReader, item: Contribution) {
	const scope =
		item.kind === "issue" ? validateIssueScope(item.scope) : undefined;
	if (scope?.targetId) await reader.target(scope.kind, scope.targetId);
	return scope;
}

/** Exact scope reads also support the retained single-pass issue generator. */
export async function readContributionIssueScopeContext(
	conn: PoolConnection,
	item: Contribution,
) {
	if (item.kind !== "issue" || !item.scope) return undefined;
	const reader = new ContextReader(conn, item.id, false);
	await reader.reference("alternative", item.id);
	await preloadIssueScope(reader, item);
	return { catalogue: reader.catalogue, records: reader.records };
}

/** The retained one-pass generator has no read-tool loop; ground its selected article targets server-side. */
export async function readContributionArticleGroundingContext(
	conn: PoolConnection,
	issueId: string,
	articleIds: string[],
) {
	const reader = new ContextReader(conn, issueId, false);
	if (!articleIds.length) return reader.catalogue;
	const catalogue = {
		perakim: await searchAgentPerakim(conn, ""),
		authors: [],
		dedications: [],
	};
	for (const id of [...new Set(articleIds)].sort(
		(a, b) => Number(a) - Number(b),
	)) {
		await reader.target("article_links", id);
		const article = await reader.article(id);
		if (!article) throw new Error("Article not found");
		await reader.groundArticleCitations(
			id,
			article.state.sourceHash,
			extractCitations(article.plainText, catalogue).resolved,
		);
	}
	return reader.catalogue;
}

function summary(item: Contribution) {
	return {
		id: item.id,
		number: item.number,
		kind: item.kind,
		state: item.state,
		title: item.title,
		description: item.description,
		author: item.author,
		revisionAuthor: item.revisionAuthor ?? item.author,
		reviewStatus: item.kind === "pr" ? reviewStatus(item) : null,
		assignee: item.assignee,
		...(item.kind === "issue" && item.scope ? { scope: item.scope } : {}),
		evidence: item.evidence,
		...(item.reviewDraft ? { awaitingRequiredReplacements: true } : {}),
		changes: (item.reviewDraft?.changes ?? item.changes).map((change) => {
			if (item.reviewDraft)
				return {
					kind: change.kind,
					targetId: change.targetId,
					place: change.labels.place,
				};
			if (
				change.kind !== "place_profile" ||
				!Array.isArray(change.after?.occurrences)
			)
				return change;
			const { occurrences, ...after } = change.after;
			return {
				kind: change.kind,
				targetId: change.targetId,
				place: change.labels.place,
				after,
				occurrenceCount: occurrences.length,
				occurrenceReadLocator: {
					tool: "place_profile_words",
					arguments: { id: item.id, cursor: 0, limit: 25 },
				},
			};
		}),
		apiVersion: item.apiVersion ?? 1,
		apiMigration: item.apiMigration ?? null,
		apiMigrationHistory: item.apiMigrationHistory ?? [],
		domainConflict: item.domainConflict ?? null,
		rebasePending: item.rebasePending ?? false,
		deferredContentMerge: item.deferredContentMerge ?? null,
		closeIssue: item.closeIssue,
		revision: item.revision,
		issueId: item.issueId,
		...(item.issueLinks ? { issueLinks: item.issueLinks } : {}),
		eventCount: item.events.length,
		eventHash: hash(semanticItem(item).events),
		historyCount: item.revisionHistory?.length ?? 0,
		historyHash: hash(item.revisionHistory?.map(semanticSnapshot) ?? []),
	};
}

export async function readContributionAgentInitialContext(
	conn: PoolConnection,
	item: Contribution,
	lockReferences = false,
): Promise<{
	data: unknown;
	catalogue: AgentCatalogue;
	hash: string;
	relatedIds: string[];
}> {
	const current = await readContribution(conn, item.id);
	const linkedIssues = [];
	if (current.kind === "pr") {
		for (const id of contributionContextIssueIds(current)) {
			linkedIssues.push(await readContextIssue(conn, id));
		}
	}
	const issue = current.kind === "issue" ? current : (linkedIssues[0] ?? null);
	const related = (await relatedContributions(conn, current)).items;
	const reader = new ContextReader(
		conn,
		issue?.id ?? current.id,
		lockReferences,
	);
	await reader.reference("alternative", issue?.id ?? current.id);
	const scope = await preloadIssueScope(reader, current);
	for (const change of current.changes) {
		// Failed migrations retain their untouched operations for recovery. They
		// remain visible in the summary but cannot select a domain SQL reader.
		if (
			current.apiMigration?.status === "failed" ||
			(!isContributionRecordKind(change.kind) &&
				!Object.hasOwn(SPECIAL_SEARCHES, change.kind))
		)
			continue;
		const state = await reader.target(
			targetKind(change.kind),
			targetIdentifier(change.kind, change.targetId),
			change.before ?? change.after,
		);
		if (!state && current.kind === "pr" && !change.before && change.after) {
			// The proposal already owns this creation ID even before it exists
			// in the domain tables. Exact reads still report its absence.
			reader.catalogue.targets.push({ kind: change.kind, id: change.targetId });
		}
		if (change.before) await reader.references(change.kind, change.before);
		if (change.after) await reader.references(change.kind, change.after);
		if (change.kind === "metadata")
			await reader.reference("entity", change.targetId);
		if (change.kind === "entry")
			await reader.reference("entry", change.targetId);
	}
	const pending = pendingFeedback(current);
	const data = {
		item: summary(current),
		issue: issue ? summary(issue) : null,
		linkedIssues: linkedIssues.map((item, index) => ({
			id: item.id,
			number: item.number,
			title: item.title,
			state: item.state,
			eventCount: item.events.length,
			evidenceCount: item.evidence.length,
			...(index > 0 && index <= INITIAL_LINKED_ISSUE_REPORT_LIMIT
				? {
						descriptionPreview: Array.from(item.description)
							.slice(0, INITIAL_LINKED_ISSUE_REPORT_PREVIEW_LENGTH)
							.join(""),
					}
				: {}),
			readLocator: {
				tool: "discussion",
				arguments: { source: "issue", issueId: item.id },
			},
		})),
		pendingFeedback: {
			...page([...pending].reverse(), 0, 10),
			readLocator: {
				tool: "discussion",
				arguments: {
					source: "item",
					filter: "pending_feedback",
					cursor: 0,
					limit: 10,
				},
			},
		},
		related: page(
			related.map((proposal) => ({
				id: proposal.id,
				number: proposal.number,
				state: proposal.state,
				title: proposal.title,
				revision: proposal.revision,
				eventCount: proposal.events.length,
			})),
			0,
			10,
		),
		pendingCommentIds: pending.map((event) => event.id),
		currentRecords: reader.records,
		...(scope?.targetId
			? {
					scopeTarget: {
						kind: scope.kind,
						id: scope.targetId,
						readLocator: {
							tool: "record",
							arguments: { kind: `target:${scope.kind}`, id: scope.targetId },
						},
					},
				}
			: {}),
	};
	return {
		data,
		catalogue: reader.catalogue,
		relatedIds: related.map((proposal) => proposal.id),
		hash: hash({
			item: semanticItem(current),
			issue: issue ? semanticItem(issue) : null,
			...(linkedIssues.length > 1
				? { additionalIssues: linkedIssues.slice(1).map(semanticItem) }
				: {}),
			related: related.map(semanticItem),
			records: reader.records,
			catalogue: reader.catalogue,
		}),
	};
}

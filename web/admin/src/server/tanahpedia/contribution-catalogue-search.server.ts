import type { PoolConnection } from "mysql2/promise";
import { cataloguePerekLabel } from "~/lib/article-linking/catalogue";
import { searchCataloguePerakim } from "~/lib/article-linking/perek-search";
import { canonicalJson } from "~/lib/canonical-json";
import {
	CONTRIBUTION_RECORDS,
	type ContributionRecordKind,
	isContributionRecordKind,
} from "~/lib/tanahpedia/contribution-records";
import { SOURCE_TARGETS } from "~/lib/tanahpedia/contribution-specials";
import type { ChangeState } from "~/lib/tanahpedia/contributions";
import { parseTrustedGeoJsonPolygonColumn } from "../../../../shared/tanahpedia/geojson";
import { txQuery } from "../db";
import { readArticleLinkState } from "./contribution-article-links.server";
import {
	CONTRIBUTION_PEREK_SELECT,
	readAgentPerekCatalogue,
} from "./contribution-perek-reads.server";
import {
	type ContributionReference,
	REFERENCE_SELECTS,
	readContributionRecords,
} from "./contribution-records.server";
import { readContributionSourceFacts } from "./contribution-specials.server";
import { isMissingMysqlSchemaOrColumn } from "./sql-helpers";

export interface ContributionCataloguePage<T> {
	items: T[];
	total: number;
	nextCursor: number | null;
}
export type ContributionTargetChoice = {
	kind: string;
	id: string;
	label: string;
	after?: ChangeState;
};

const PLACE_IDENTIFICATION_SELECT =
	"SELECT i.id,CONCAT(e.name,' - ',COALESCE(i.modern_name,'')) AS name FROM tanahpedia_place_identification i JOIN tanahpedia_place p ON p.id=i.place_id JOIN tanahpedia_entity e ON e.id=p.entity_id";
const EXTRA_REFERENCE_SELECTS: Record<string, string> = {
	place_identification: PLACE_IDENTIFICATION_SELECT,
	article: "SELECT id,name FROM tanah_article",
	article_author: "SELECT id,name FROM tanah_author",
	dedication: "SELECT id,subject AS name FROM tanah_dedication",
	moed: "SELECT id,name FROM tanah_moed",
};
const CATALOGUE_REFERENCE_SELECTS: Record<string, string> = {
	...REFERENCE_SELECTS,
	...EXTRA_REFERENCE_SELECTS,
};
export const CONTRIBUTION_CATALOGUE_REFERENCE_KINDS = Object.freeze(
	Object.keys(CATALOGUE_REFERENCE_SELECTS),
);
export const CONTRIBUTION_CATALOGUE_TARGET_KINDS = Object.freeze([
	"metadata",
	"entry",
	"article_links",
	"article_mentions",
	"parent_child",
	"union",
	"place",
	"alias_mapping",
	"source_reference",
	...Object.keys(CONTRIBUTION_RECORDS),
]);

function assertPage(cursor: number, limit: number) {
	if (
		!Number.isSafeInteger(cursor) ||
		cursor < 0 ||
		!Number.isInteger(limit) ||
		limit < 1 ||
		limit > 50
	)
		throw new Error("Invalid contribution catalogue page");
}

function likePattern(query: string) {
	return `%${query.replace(/=/g, "==").replace(/%/g, "=%").replace(/_/g, "=_")}%`;
}

function referenceSql(kind: string) {
	const sql = CATALOGUE_REFERENCE_SELECTS[kind];
	if (!sql) throw new Error("Unsupported contribution reference kind");
	return sql;
}

function decodeReference(
	kind: string,
	row: ContributionReference & {
		seferName?: string;
		perekInContext?: number;
		additionalLetter?: string | null;
	},
): ContributionReference {
	if (kind !== "perek") return row;
	const { seferName, perekInContext, additionalLetter, ...reference } = row;
	return {
		...reference,
		name: cataloguePerekLabel({
			id: Number(row.id),
			seferName: seferName ?? "",
			perekInContext: Number(perekInContext),
			additionalLetter: additionalLetter ?? null,
			pasukCount: null,
		}),
	};
}

function referenceRowsBaseSql(kind: string) {
	return kind === "perek" ? CONTRIBUTION_PEREK_SELECT : referenceSql(kind);
}

function referenceRowsSql(kind: string, where: string) {
	return `SELECT candidate.* FROM (${referenceRowsBaseSql(kind)}) candidate ${where}`;
}

/** Bounded demand-driven reference search. The kind and SQL shape are server-owned; only values are parameterized. */
export async function searchContributionReferenceChoices(
	conn: PoolConnection,
	kind: string,
	query: string,
	cursor = 0,
	limit = 25,
): Promise<ContributionCataloguePage<ContributionReference>> {
	assertPage(cursor, limit);
	referenceSql(kind);
	if (kind === "perek") {
		const matches = searchCataloguePerakim(
			await readAgentPerekCatalogue(conn),
			query,
			{ picker: true },
		);
		const items = matches.slice(cursor, cursor + limit).map((perek) => ({
			id: perek.id,
			name: cataloguePerekLabel(perek),
		}));
		return {
			items,
			total: matches.length,
			nextCursor:
				items.length && cursor + items.length < matches.length
					? cursor + items.length
					: null,
		};
	}
	const pattern = likePattern(query);
	const where =
		"WHERE candidate.name LIKE ? ESCAPE '=' OR CAST(candidate.id AS CHAR) LIKE ? ESCAPE '='";
	const params = [pattern, pattern];
	let count: { total: number }[];
	let rows: (ContributionReference & {
		seferName?: string;
		perekInContext?: number;
		additionalLetter?: string | null;
	})[];
	try {
		count = await txQuery<{ total: number }>(
			conn,
			`SELECT COUNT(*) AS total FROM (${referenceRowsBaseSql(kind)}) candidate ${where}`,
			params,
		);
		rows = await txQuery<
			ContributionReference & {
				seferName?: string;
				perekInContext?: number;
				additionalLetter?: string | null;
			}
		>(
			conn,
			`${referenceRowsSql(kind, `${where} ORDER BY candidate.name,candidate.id LIMIT ${limit} OFFSET ${cursor}`)}`,
			params,
		);
	} catch (error) {
		if (!isMissingMysqlSchemaOrColumn(error)) throw error;
		return { items: [], total: 0, nextCursor: null };
	}
	const total = Number(count[0]?.total ?? 0);
	return {
		items: rows.map((row) => decodeReference(kind, row)),
		total,
		nextCursor:
			rows.length && cursor + rows.length < total ? cursor + rows.length : null,
	};
}

/** Exact-key reference loading, grouped by kind so a selected value never causes a row-per-value cascade. */
export async function loadContributionReferenceChoices(
	conn: PoolConnection,
	kind: string,
	ids: readonly (string | number)[],
): Promise<ContributionReference[]> {
	referenceSql(kind);
	const unique = [...new Map(ids.map((id) => [String(id), id])).values()];
	if (!unique.length) return [];
	const marks = unique.map(() => "?").join(",");
	let rows: (ContributionReference & {
		seferName?: string;
		perekInContext?: number;
		additionalLetter?: string | null;
	})[];
	try {
		rows = await txQuery<
			ContributionReference & {
				seferName?: string;
				perekInContext?: number;
				additionalLetter?: string | null;
			}
		>(conn, `${referenceRowsSql(kind, `WHERE candidate.id IN (${marks})`)}`, [
			...unique,
		]);
	} catch (error) {
		if (!isMissingMysqlSchemaOrColumn(error)) throw error;
		return [];
	}
	const decoded = new Map(
		rows.map((row) => [String(row.id), decodeReference(kind, row)] as const),
	);
	return unique
		.map((id) => decoded.get(String(id)))
		.filter((row): row is ContributionReference => Boolean(row));
}

function structuredTargetSearchSql(kind: ContributionRecordKind) {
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
	return `SELECT r.id,CONCAT_WS(' / ',${labels.join(",")}) AS name FROM ${spec.table} r${spec.where ? ` WHERE ${spec.where}` : ""}`;
}

function targetSearchSql(kind: string): string {
	if (isContributionRecordKind(kind)) return structuredTargetSearchSql(kind);
	const special: Record<string, string> = {
		metadata: REFERENCE_SELECTS.entity,
		entry: REFERENCE_SELECTS.entry,
		article_links: EXTRA_REFERENCE_SELECTS.article,
		article_mentions: EXTRA_REFERENCE_SELECTS.article,
		place: PLACE_IDENTIFICATION_SELECT,
		parent_child:
			"SELECT r.id,CONCAT(a.name,' → ',b.name) AS name FROM tanahpedia_person_parent_child r JOIN tanahpedia_person p ON p.id=r.parent_id JOIN tanahpedia_entity a ON a.id=p.entity_id JOIN tanahpedia_person c ON c.id=r.child_id JOIN tanahpedia_entity b ON b.id=c.entity_id",
		union:
			"SELECT r.id,CONCAT(a.name,' ↔ ',b.name) AS name FROM tanahpedia_person_union r JOIN tanahpedia_person p ON p.id=r.person1_id JOIN tanahpedia_entity a ON a.id=p.entity_id JOIN tanahpedia_person c ON c.id=r.person2_id JOIN tanahpedia_entity b ON b.id=c.entity_id",
		alias_mapping:
			"SELECT SUBSTRING_INDEX(GROUP_CONCAT(id ORDER BY id),',',1) AS id,name FROM tanahpedia_entry_synonym GROUP BY name",
		source_reference:
			"SELECT s.id,CONCAT(g.target_id,' / ',s.perek_id,' / ',COALESCE(s.pasuk_number,'')) AS name FROM tanahpedia_tanah_source s JOIN tanahpedia_source_group g ON g.id=s.source_group_id UNION ALL SELECT s.id,CONCAT(g.target_id,' / ',s.source_text) AS name FROM tanahpedia_non_tanah_source s JOIN tanahpedia_source_group g ON g.id=s.source_group_id",
	};
	const sql = special[kind];
	if (!sql) throw new Error("Unsupported contribution target kind");
	return sql;
}

/** Bounded target search by label or exact identifier. State is exact-loaded only for the returned page. */
export async function searchContributionTargetChoices(
	conn: PoolConnection,
	kind: string,
	query: string,
	cursor = 0,
	limit = 25,
): Promise<ContributionCataloguePage<ContributionTargetChoice>> {
	assertPage(cursor, limit);
	const sql = targetSearchSql(kind);
	const pattern = likePattern(query);
	const where =
		"WHERE candidate.name LIKE ? ESCAPE '=' OR CAST(candidate.id AS CHAR) LIKE ? ESCAPE '='";
	let count: { total: number }[];
	let rows: { id: string }[];
	try {
		count = await txQuery<{ total: number }>(
			conn,
			`SELECT COUNT(*) AS total FROM (${sql}) candidate ${where}`,
			[pattern, pattern],
		);
		rows = await txQuery<{ id: string }>(
			conn,
			`SELECT candidate.id FROM (${sql}) candidate ${where} ORDER BY candidate.name,candidate.id LIMIT ${limit} OFFSET ${cursor}`,
			[pattern, pattern],
		);
	} catch (error) {
		if (!isMissingMysqlSchemaOrColumn(error)) throw error;
		return { items: [], total: 0, nextCursor: null };
	}
	const items = await loadContributionTargetChoices(
		conn,
		kind,
		rows.map((row) => String(row.id)),
	);
	const total = Number(count[0]?.total ?? 0);
	return {
		items,
		total,
		nextCursor:
			rows.length && cursor + rows.length < total ? cursor + rows.length : null,
	};
}

async function loadAliasChoices(
	conn: PoolConnection,
	ids: readonly string[],
): Promise<ContributionTargetChoice[]> {
	const seeds = await txQuery<{ id: string; name: string }>(
		conn,
		`SELECT id,name FROM tanahpedia_entry_synonym WHERE id IN (${ids.map(() => "?").join(",")})`,
		[...ids],
	);
	const names = [...new Set(seeds.map((row) => row.name))].sort();
	if (!names.length) return [];
	const seedNames = canonicalJson(names);
	const [synonyms, labels] = await Promise.all([
		txQuery<{ id: string; groupName: string; entryId: string }>(
			conn,
			`SELECT s.id,seed.seed_name AS groupName,s.entry_id AS entryId
			 FROM tanahpedia_entry_synonym s
			 JOIN JSON_TABLE(?, '$[*]' COLUMNS(seed_name VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci PATH '$')) seed
			   ON s.name = seed.seed_name
			 ORDER BY s.id`,
			[seedNames],
		),
		txQuery<{ groupName: string; entryId: string; label: string }>(
			conn,
			`SELECT seed.seed_name AS groupName,d.entry_id AS entryId,d.disambiguation_label AS label
			 FROM tanahpedia_entry_synonym_disambiguation d
			 JOIN tanahpedia_entry_synonym s ON s.id=d.synonym_id
			 JOIN JSON_TABLE(?, '$[*]' COLUMNS(seed_name VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci PATH '$')) seed
			   ON s.name = seed.seed_name
			 ORDER BY d.id`,
			[seedNames],
		),
	]);
	const firstId = new Map(seeds.map((row) => [row.name, row.id]));
	const grouped = new Map<string, Map<string, string>>();
	for (const row of synonyms) {
		if (!grouped.has(row.groupName)) grouped.set(row.groupName, new Map());
		grouped.get(row.groupName)?.set(row.entryId, "");
	}
	for (const row of labels) {
		const entries = grouped.get(row.groupName);
		if (entries && !entries.get(row.entryId))
			entries.set(row.entryId, row.label ?? "");
	}
	return names.map((name) => ({
		kind: "alias_mapping",
		id: firstId.get(name) as string,
		label: name,
		after: {
			name,
			targets: [...(grouped.get(name) ?? new Map()).entries()]
				.map(([entryId, label]) => ({ entryId, label }))
				.sort((a, b) => a.entryId.localeCompare(b.entryId)),
		},
	}));
}

async function loadSourceReferenceChoices(
	conn: PoolConnection,
	ids: readonly string[],
): Promise<ContributionTargetChoice[]> {
	const marks = ids.map(() => "?").join(",");
	type SourceRow = {
		id: string;
		targetTable: string;
		targetId?: unknown;
		perekId?: number | null;
		pasukNumber?: number | null;
		perushId?: number | null;
		sourceText?: string | null;
	};
	const [scripture, other] = await Promise.all([
		txQuery<SourceRow>(
			conn,
			`SELECT s.id,g.target_table AS targetTable,g.target_id AS targetId,s.perek_id AS perekId,s.pasuk_number AS pasukNumber,s.perush_id AS perushId FROM tanahpedia_tanah_source s JOIN tanahpedia_source_group g ON g.id=s.source_group_id WHERE s.id IN (${marks})`,
			[...ids],
		),
		txQuery<SourceRow>(
			conn,
			`SELECT s.id,g.target_table AS targetTable,g.target_id AS targetId,s.source_text AS sourceText FROM tanahpedia_non_tanah_source s JOIN tanahpedia_source_group g ON g.id=s.source_group_id WHERE s.id IN (${marks})`,
			[...ids],
		),
	]);
	const ambiguous = new Set(
		scripture
			.filter((row) => other.some((item) => item.id === row.id))
			.map((row) => row.id),
	);
	const rows = [
		...scripture.map((row) => ({ ...row, sourceType: "tanah" as const })),
		...other.map((row) => ({ ...row, sourceType: "other" as const })),
	];
	const byId = new Map<string, ContributionTargetChoice>();
	for (const row of rows) {
		if (ambiguous.has(row.id)) continue;
		const targetKind = Object.keys(SOURCE_TARGETS).find(
			(kind) => SOURCE_TARGETS[kind] === row.targetTable,
		);
		if (!targetKind || typeof row.targetId !== "string") continue;
		const after: ChangeState = {
			targetKind,
			targetId: row.targetId,
			sourceType: row.sourceType,
			perekId: row.perekId ?? null,
			pasukNumber: row.pasukNumber ?? null,
			perushId: row.perushId ?? null,
			sourceText: row.sourceText ?? null,
		};
		byId.set(row.id, {
			kind: "source_reference",
			id: row.id,
			label: String(
				row.sourceText ?? `${row.perekId} / ${row.pasukNumber ?? ""}`,
			),
			after,
		});
	}
	return ids
		.map((id) => byId.get(id))
		.filter((row): row is ContributionTargetChoice => Boolean(row));
}

async function referenceNameMap(
	conn: PoolConnection,
	kind: string,
	ids: readonly (string | number)[],
) {
	return new Map(
		(await loadContributionReferenceChoices(conn, kind, ids)).map((row) => [
			row.id,
			row.name,
		]),
	);
}

function normalizeBooleanFields(
	kind: ContributionRecordKind,
	state: ChangeState,
) {
	for (const [key, field] of Object.entries(CONTRIBUTION_RECORDS[kind].fields))
		if (field.type === "boolean") state[key] = Boolean(state[key]);
	return state;
}

async function structuredChoices(
	conn: PoolConnection,
	kind: ContributionRecordKind,
	ids: readonly string[],
): Promise<ContributionTargetChoice[]> {
	const spec = CONTRIBUTION_RECORDS[kind];
	let states: Map<string, ChangeState>;
	try {
		states = await readContributionRecords(conn, kind, ids, false, false);
	} catch (error) {
		if (isMissingMysqlSchemaOrColumn(error)) return [];
		throw error;
	}
	const referenceIds = new Map<string, Set<string | number>>();
	const add = (reference: string, id: unknown) => {
		if ((typeof id !== "string" && typeof id !== "number") || id === "") return;
		if (!referenceIds.has(reference)) referenceIds.set(reference, new Set());
		referenceIds.get(reference)?.add(id);
	};
	for (const [id, state] of states) {
		if (spec.updateOnly) add(kind === "entry_title" ? "entry" : "saying", id);
		for (const [key, field] of Object.entries(spec.fields))
			if (field.reference && field.reference !== "alternative")
				add(field.reference, state[key]);
	}
	const names = new Map<string, Map<string | number, string>>();
	for (const [reference, values] of referenceIds)
		names.set(reference, await referenceNameMap(conn, reference, [...values]));
	return ids.flatMap((id) => {
		const stored = states.get(id);
		if (!stored) return [];
		const after = normalizeBooleanFields(kind, { ...stored });
		const subject = spec.updateOnly
			? names.get(kind === "entry_title" ? "entry" : "saying")?.get(id)
			: Object.entries(spec.fields)
					.filter(
						([, field]) => field.reference && field.reference !== "alternative",
					)
					.map(([key, field]) =>
						names
							.get(field.reference as string)
							?.get(after[key] as string | number),
					)
					.filter(Boolean)
					.join(" / ");
		return [
			{
				kind,
				id,
				label: `${spec.label}${subject ? ` - ${subject}` : ""}`,
				after,
			},
		];
	});
}

async function factChoices(
	conn: PoolConnection,
	kind: "parent_child" | "union" | "place",
	ids: readonly string[],
): Promise<ContributionTargetChoice[]> {
	const sourceKind = kind === "place" ? "place_identification" : kind;
	const states = await readContributionSourceFacts(
		conn,
		sourceKind,
		ids,
		false,
	);
	const personIds = new Set<string>();
	const placeIds = new Set<string>();
	for (const state of states.values()) {
		for (const key of ["parentId", "childId", "person1Id", "person2Id"])
			if (typeof state[key] === "string") personIds.add(state[key]);
		if (typeof state.placeId === "string") placeIds.add(state.placeId);
	}
	const [people, places] = await Promise.all([
		referenceNameMap(conn, "person", [...personIds]),
		referenceNameMap(conn, "place", [...placeIds]),
	]);
	return ids.flatMap((id) => {
		const stored = states.get(id);
		if (!stored) return [];
		const after = { ...stored };
		if (kind === "place") {
			after.latitude = after.latitude == null ? null : Number(after.latitude);
			after.longitude =
				after.longitude == null ? null : Number(after.longitude);
			after.polygon = parseTrustedGeoJsonPolygonColumn(after.polygon);
		}
		const label =
			kind === "parent_child"
				? `${people.get(String(after.parentId)) ?? ""} → ${people.get(String(after.childId)) ?? ""}`
				: kind === "union"
					? `${people.get(String(after.person1Id)) ?? ""} ↔ ${people.get(String(after.person2Id)) ?? ""}`
					: `${places.get(String(after.placeId)) ?? ""} - ${String(after.modernName ?? "")}`;
		return [{ kind, id, label, after }];
	});
}

/** Exact-key target loading. Same-kind rows and their labels are read in grouped queries, never one query per row. */
async function loadContributionTargetChoicesUnsafe(
	conn: PoolConnection,
	kind: string,
	ids: readonly string[],
): Promise<ContributionTargetChoice[]> {
	const uniqueIds = [...new Set(ids)].sort();
	if (!uniqueIds.length) return [];
	if (isContributionRecordKind(kind))
		return structuredChoices(conn, kind, uniqueIds);
	if (kind === "parent_child" || kind === "union" || kind === "place")
		return factChoices(conn, kind, uniqueIds);
	if (kind === "alias_mapping") return loadAliasChoices(conn, uniqueIds);
	if (kind === "source_reference")
		return loadSourceReferenceChoices(conn, uniqueIds);
	if (
		kind === "metadata" ||
		kind === "entry" ||
		kind === "article_links" ||
		kind === "article_mentions"
	) {
		const referenceKind =
			kind === "metadata" ? "entity" : kind === "entry" ? "entry" : "article";
		const rows = await loadContributionReferenceChoices(
			conn,
			referenceKind,
			uniqueIds,
		);
		return Promise.all(
			rows.map(async (row) => ({
				kind,
				id: String(row.id),
				label: row.name,
				...(kind === "article_links"
					? {
							after: await readArticleLinkState(conn, String(row.id), {
								current: false,
							}),
						}
					: {}),
			})),
		);
	}
	throw new Error("Unsupported contribution target kind");
}

/** Exact-key target loading. Missing undeployed schemas produce no choices for that kind rather than poisoning the whole catalogue. */
export async function loadContributionTargetChoices(
	conn: PoolConnection,
	kind: string,
	ids: readonly string[],
): Promise<ContributionTargetChoice[]> {
	try {
		return await loadContributionTargetChoicesUnsafe(conn, kind, ids);
	} catch (error) {
		if (!isMissingMysqlSchemaOrColumn(error)) throw error;
		return [];
	}
}

type DemandReferenceRow = ContributionReference & { kind: string };
const STATIC_LLM_REFERENCE_KINDS = new Set(["god", "tanah_sefer", "perush"]);
const DEMAND_REFERENCE_KINDS = [
	...Object.keys(REFERENCE_SELECTS).filter(
		(kind) => kind !== "perek" && !STATIC_LLM_REFERENCE_KINDS.has(kind),
	),
	"place_identification",
];
const NORMALIZED_NAME_SQL =
	"TRIM(REGEXP_REPLACE(LOWER(candidate.name), '[[:punct:][:space:]]+', ' '))";

function demandReferenceUnion(kinds: readonly string[]) {
	return kinds
		.map((kind) => {
			const sql = CATALOGUE_REFERENCE_SELECTS[kind];
			const owner = sql.includes(" AS ownerId")
				? "candidate.ownerId"
				: "CAST(NULL AS CHAR)";
			return `SELECT '${kind}' AS kind,CAST(candidate.id AS CHAR) AS id,candidate.name,CAST(${owner} AS CHAR) AS ownerId,${NORMALIZED_NAME_SQL} AS normalizedName FROM (${sql}) candidate`;
		})
		.join(" UNION ALL ");
}

function decodeDemandReference(row: {
	kind: string;
	id: string;
	name: string;
	ownerId?: string | null;
}): DemandReferenceRow {
	return {
		kind: row.kind,
		id: row.id,
		name: row.name,
		...(row.ownerId ? { ownerId: row.ownerId } : {}),
	};
}

/** Reverse-containment candidate read: MySQL receives the issue once and returns only names/ids that can possibly match. */
export async function selectDemandReferenceCandidates(
	conn: PoolConnection,
	searchable: string,
	searchableNames: string,
): Promise<DemandReferenceRow[]> {
	const union = demandReferenceUnion(DEMAND_REFERENCE_KINDS);
	const rows = await txQuery<{
		kind: string;
		id: string;
		name: string;
		ownerId?: string | null;
	}>(
		conn,
		`SELECT matched.kind,matched.id,matched.name,matched.ownerId FROM (${union}) matched
		 WHERE INSTR(?, matched.name) > 0
		    OR INSTR(?, CONCAT(' ', matched.normalizedName, ' ')) > 0
		    OR INSTR(?, matched.id) > 0
		 ORDER BY matched.name,matched.id`,
		[searchable, searchableNames, searchable],
	);
	return rows.map(decodeDemandReference);
}

/** Exact owner/id expansion for the one dependency hop used by the generation narrowing rules. */
export async function selectDependentReferenceCandidates(
	conn: PoolConnection,
	ids: readonly string[],
): Promise<DemandReferenceRow[]> {
	if (!ids.length) return [];
	const cte = ids.map(() => "SELECT ?").join(" UNION ALL ");
	const union = demandReferenceUnion(DEMAND_REFERENCE_KINDS);
	const rows = await txQuery<{
		kind: string;
		id: string;
		name: string;
		ownerId?: string | null;
	}>(
		conn,
		`WITH referenced(id) AS (${cte})
		 SELECT matched.kind,matched.id,matched.name,matched.ownerId FROM (${union}) matched
		 WHERE matched.id IN (SELECT id FROM referenced)
		    OR matched.ownerId IN (SELECT id FROM referenced)
		 ORDER BY matched.name,matched.id`,
		[...ids],
	);
	return rows.map(decodeDemandReference);
}

/** Small finite reference tables plus the cached 929-row perek catalogue. */
export async function selectStaticReferenceCandidates(conn: PoolConnection) {
	const rows = await txQuery<{
		kind: string;
		id: string | number;
		name: string;
	}>(
		conn,
		`${["god", "tanah_sefer", "perush"]
			.map(
				(kind) =>
					`SELECT '${kind}' AS kind,candidate.id,candidate.name FROM (${REFERENCE_SELECTS[kind]}) candidate`,
			)
			.join(" UNION ALL ")} ORDER BY name,id`,
	);
	const staticRows = rows.map((row) => ({
		kind: row.kind,
		id: row.kind === "god" ? row.id : Number(row.id),
		name: row.name,
	}));
	const perakim = await readAgentPerekCatalogue(conn);
	return [
		...staticRows,
		...perakim.map((row) => ({
			kind: "perek",
			id: row.id,
			name: cataloguePerekLabel(row),
		})),
	] as DemandReferenceRow[];
}

function structuredCandidateSql(kind: ContributionRecordKind) {
	const spec = CONTRIBUTION_RECORDS[kind];
	const fieldMatches = Object.values(spec.fields).map(
		(field) => `CAST(r.${field.column} AS CHAR) IN (SELECT id FROM referenced)`,
	);
	const conditions = [
		"INSTR((SELECT value FROM search_needle), CAST(r.id AS CHAR)) > 0",
		...fieldMatches,
	].join(" OR ");
	return `SELECT '${kind}' AS kind,CAST(r.id AS CHAR) AS id FROM ${spec.table} r WHERE ${spec.where ? `(${spec.where}) AND ` : ""}(${conditions})`;
}

function targetCandidateUnionParts() {
	const parts: string[] = [];
	for (const kind of Object.keys(CONTRIBUTION_RECORDS))
		parts.push(structuredCandidateSql(kind as ContributionRecordKind));
	parts.push(
		`SELECT 'parent_child' AS kind,r.id FROM tanahpedia_person_parent_child r WHERE INSTR((SELECT value FROM search_needle),r.id)>0 OR r.parent_id IN (SELECT id FROM referenced) OR r.child_id IN (SELECT id FROM referenced) OR r.alt_group_id IN (SELECT id FROM referenced)`,
		`SELECT 'union' AS kind,r.id FROM tanahpedia_person_union r WHERE INSTR((SELECT value FROM search_needle),r.id)>0 OR r.person1_id IN (SELECT id FROM referenced) OR r.person2_id IN (SELECT id FROM referenced) OR r.alt_group_id IN (SELECT id FROM referenced)`,
		`SELECT 'place' AS kind,r.id FROM tanahpedia_place_identification r WHERE INSTR((SELECT value FROM search_needle),r.id)>0 OR r.place_id IN (SELECT id FROM referenced) OR r.alt_group_id IN (SELECT id FROM referenced)`,
		`SELECT 'alias_mapping' AS kind,SUBSTRING_INDEX(GROUP_CONCAT(r.id ORDER BY r.id),',',1) AS id FROM tanahpedia_entry_synonym r GROUP BY r.name HAVING INSTR((SELECT value FROM search_needle),SUBSTRING_INDEX(GROUP_CONCAT(r.id ORDER BY r.id),',',1))>0 OR MAX(CAST(r.entry_id AS CHAR) IN (SELECT id FROM referenced))=1`,
		`SELECT 'article_links' AS kind,CAST(a.id AS CHAR) AS id FROM tanah_article a WHERE CAST(a.id AS CHAR) IN (SELECT id FROM referenced)`,
		`SELECT 'source_reference' AS kind,s.id FROM tanahpedia_tanah_source s JOIN tanahpedia_source_group g ON g.id=s.source_group_id WHERE INSTR((SELECT value FROM search_needle),s.id)>0 OR g.target_id IN (SELECT id FROM referenced)`,
		`SELECT 'source_reference' AS kind,s.id FROM tanahpedia_non_tanah_source s JOIN tanahpedia_source_group g ON g.id=s.source_group_id WHERE INSTR((SELECT value FROM search_needle),s.id)>0 OR g.target_id IN (SELECT id FROM referenced) OR s.source_text IN (SELECT id FROM referenced)`,
	);
	return parts;
}

/** Select only target ids whose own id appears in the issue or whose state references a narrowed catalogue id. */
export async function selectDemandTargetIds(
	conn: PoolConnection,
	searchable: string,
	referencedIds: readonly string[],
): Promise<Map<string, string[]>> {
	const idCte = referencedIds.length
		? referencedIds.map(() => "SELECT ?").join(" UNION ALL ")
		: "SELECT CAST(NULL AS CHAR) WHERE FALSE";
	const parts = targetCandidateUnionParts();
	const params = [searchable, ...referencedIds];
	const readParts = async (
		remaining: readonly string[],
	): Promise<{ kind: string; id: string }[]> => {
		try {
			return await txQuery<{ kind: string; id: string }>(
				conn,
				`WITH search_needle(value) AS (SELECT ?), referenced(id) AS (${idCte})
				 ${remaining.join(" UNION ALL ")}`,
				params,
			);
		} catch (error) {
			if (!isMissingMysqlSchemaOrColumn(error)) throw error;
			if (remaining.length === 1) return [];
			const middle = Math.ceil(remaining.length / 2);
			return [
				...(await readParts(remaining.slice(0, middle))),
				...(await readParts(remaining.slice(middle))),
			];
		}
	};
	const rows = await readParts(parts);
	const result = new Map<string, string[]>();
	for (const row of rows) {
		if (!result.has(row.kind)) result.set(row.kind, []);
		result.get(row.kind)?.push(String(row.id));
	}
	return result;
}

import { parseTrustedGeoJsonPolygonColumn } from "../../../../shared/tanahpedia/geojson";
import {
	CATEGORY_LABELS,
	ENTITY_TYPE_LABELS,
	ENTITY_TYPES,
} from "../../../../shared/tanahpedia/index";
import { query } from "../api-client";
import { isMissingMysqlSchema } from "../mysql-errors";
import { getEntryMetric, metricOrFallback } from "../reading-metrics";
import type {
	CategoryHomepage,
	CategoryKey,
	EntityType,
	EntityWithEntries,
	Entry,
	EntryStub,
	EntryWithEntities,
	PediaImageLink,
	PersonFamilyChildEdge,
	PersonFamilyParentEdge,
	PersonFamilyRelatedPerson,
	PersonFamilySpouseEdge,
	PersonFamilySummary,
	PersonPlaceFact,
	PersonPlaceFacts,
	PersonRole,
	PlaceIdentification,
	PlaceMapMarker,
	SynonymTarget,
	ThreeDModel,
} from "./types";

// The shared taxonomy (#3710); re-exported so existing consumers keep working.
export { CATEGORY_LABELS, ENTITY_TYPE_LABELS, ENTITY_TYPES };

export async function getEntries(limit = 50, offset = 0): Promise<EntryStub[]> {
	return query<EntryStub>(
		"SELECT id, unique_name AS uniqueName, title FROM tanahpedia_entry ORDER BY title LIMIT ? OFFSET ?",
		[String(limit), String(offset)],
	);
}

export async function getEntryByUniqueName(
	uniqueName: string,
): Promise<EntryWithEntities | null> {
	const entries = await query<Entry>(
		"SELECT id, unique_name AS uniqueName, title, content, created_at AS createdAt, updated_at AS updatedAt FROM tanahpedia_entry WHERE unique_name = ?",
		[uniqueName],
	);
	if (entries.length === 0) return null;

	const entry = entries[0];
	// Stored reading metric (#2607): degrades to null when the schema is not
	// deployed yet, and a failed metric read must not take down the entry.
	// The metric and entity lookups are independent — issue them together.
	const [metric, entities] = await Promise.all([
		metricOrFallback(`entry ${entry.id}`, null, () => getEntryMetric(entry.id)),
		query<{
			id: string;
			entryId: string;
			entityId: string;
			entityType: EntityType;
			entityName: string;
		}>(
			`SELECT ee.id, ee.entry_id AS entryId, ee.entity_id AS entityId,
			        e.entity_type AS entityType, e.name AS entityName
			 FROM tanahpedia_entry_entity ee
			 JOIN tanahpedia_entity e ON e.id = ee.entity_id
			 WHERE ee.entry_id = ?`,
			[entry.id],
		),
	]);

	return { ...entry, ...(metric ? { metric } : {}), entities };
}

export async function getEntriesByEntityType(
	entityType: EntityType,
): Promise<EntryStub[]> {
	return query<EntryStub>(
		`SELECT DISTINCT ent.id, ent.unique_name AS uniqueName, ent.title
     FROM tanahpedia_entry ent
     JOIN tanahpedia_entry_entity ee ON ee.entry_id = ent.id
     JOIN tanahpedia_entity e ON e.id = ee.entity_id
     WHERE e.entity_type = ?
     ORDER BY ent.title`,
		[entityType],
	);
}

export async function getEntitiesWithEntries(
	entityType: EntityType,
): Promise<EntityWithEntries[]> {
	const rows = await query<{
		entityId: string;
		entityName: string;
		entryId: string | null;
		entryUniqueName: string | null;
		entryTitle: string | null;
	}>(
		`SELECT e.id AS entityId, e.name AS entityName,
		        ent.id AS entryId, ent.unique_name AS entryUniqueName, ent.title AS entryTitle
		 FROM tanahpedia_entity e
		 LEFT JOIN tanahpedia_entry_entity ee ON ee.entity_id = e.id
		 LEFT JOIN tanahpedia_entry ent ON ent.id = ee.entry_id
		 WHERE e.entity_type = ?
		 ORDER BY e.name`,
		[entityType],
	);

	const grouped = new Map<
		string,
		{ entityName: string; linkedEntries: EntryStub[] }
	>();

	for (const row of rows) {
		let group = grouped.get(row.entityId);
		if (!group) {
			group = { entityName: row.entityName, linkedEntries: [] };
			grouped.set(row.entityId, group);
		}
		if (row.entryId && row.entryUniqueName && row.entryTitle) {
			group.linkedEntries.push({
				id: row.entryId,
				uniqueName: row.entryUniqueName,
				title: row.entryTitle,
			});
		}
	}

	return Array.from(grouped.entries()).map(([entityId, data]) => ({
		entityType,
		entityId,
		entityName: data.entityName,
		linkedEntries: data.linkedEntries,
	}));
}

const PERSON_ROLE_TABLES: Record<PersonRole, string> = {
	PROPHET: "tanahpedia_person_role_prophet",
	KING: "tanahpedia_person_role_king",
	TANAH_COMMENTATOR: "tanahpedia_person_role_commentator",
};

const PERSON_ROLES_UNION_SQL = (
	Object.entries(PERSON_ROLE_TABLES) as [PersonRole, string][]
)
	.map(
		([role, table]) =>
			`SELECT '${role}' AS role FROM ${table} WHERE person_id = ?`,
	)
	.join(" UNION ALL ");

/** Per-table existence probes — rollout fallback while any additive role
 * table is not deployed yet, so the roles that do exist stay visible. */
async function personRolesByProbes(personId: string): Promise<PersonRole[]> {
	const roles = await Promise.all(
		(Object.entries(PERSON_ROLE_TABLES) as [PersonRole, string][]).map(
			async ([role, table]) => {
				const rows = await query<{ one: number }>(
					`SELECT 1 AS one FROM ${table} WHERE person_id = ? LIMIT 1`,
					[personId],
				).catch((error) => {
					if (isMissingMysqlSchema(error)) return [];
					throw error;
				});
				return rows.length > 0 ? role : null;
			},
		),
	);
	return roles.filter((role): role is PersonRole => role !== null);
}

/** All roles of one person in a single union read — one round-trip instead
 * of one probe per role table against the shared connection pool. */
async function personRolesForPersonId(personId: string): Promise<PersonRole[]> {
	try {
		const rows = await query<{ role: PersonRole }>(
			PERSON_ROLES_UNION_SQL,
			Object.keys(PERSON_ROLE_TABLES).map(() => personId),
		);
		// Branch order matches PERSON_ROLE_TABLES; dedupe guards a duplicated
		// person row inside one role table (the probes only tested existence).
		return rows
			.map((row) => row.role)
			.filter((role, index, all) => all.indexOf(role) === index);
	} catch (error) {
		if (isMissingMysqlSchema(error)) return personRolesByProbes(personId);
		throw error;
	}
}

/** Canonical role rows for one person entity. A not-yet-deployed additive
 * role table degrades independently instead of hiding roles that do exist. */
export async function getPersonRoles(entityId: string): Promise<PersonRole[]> {
	const personRows = await query<{ personId: string }>(
		"SELECT id AS personId FROM tanahpedia_person WHERE entity_id = ? LIMIT 1",
		[entityId],
	);
	if (personRows.length === 0) return [];
	return personRolesForPersonId(personRows[0].personId);
}

export async function getEntitiesWithEntriesByRole(
	role: PersonRole,
): Promise<EntityWithEntries[]> {
	const roleTable = PERSON_ROLE_TABLES[role];
	const rows = await query<{
		entityId: string;
		entityName: string;
		entryId: string | null;
		entryUniqueName: string | null;
		entryTitle: string | null;
	}>(
		`SELECT e.id AS entityId, e.name AS entityName,
		        ent.id AS entryId, ent.unique_name AS entryUniqueName, ent.title AS entryTitle
		 FROM ${roleTable} r
		 JOIN tanahpedia_person p ON p.id = r.person_id
		 JOIN tanahpedia_entity e ON e.id = p.entity_id
		 LEFT JOIN tanahpedia_entry_entity ee ON ee.entity_id = e.id
		 LEFT JOIN tanahpedia_entry ent ON ent.id = ee.entry_id
		 ORDER BY e.name`,
	).catch((error) => {
		// A website build can ship before the role-table deploy lands —
		// read as an empty listing until the schema exists.
		if (isMissingMysqlSchema(error)) return [];
		throw error;
	});

	const grouped = new Map<
		string,
		{ entityName: string; linkedEntries: EntryStub[] }
	>();

	for (const row of rows) {
		let group = grouped.get(row.entityId);
		if (!group) {
			group = { entityName: row.entityName, linkedEntries: [] };
			grouped.set(row.entityId, group);
		}
		if (row.entryId && row.entryUniqueName && row.entryTitle) {
			group.linkedEntries.push({
				id: row.entryId,
				uniqueName: row.entryUniqueName,
				title: row.entryTitle,
			});
		}
	}

	return Array.from(grouped.entries()).map(([entityId, data]) => ({
		entityType: "PERSON" as EntityType,
		entityId,
		entityName: data.entityName,
		linkedEntries: data.linkedEntries,
	}));
}

export async function getAnimalsByClassification(
	classType: "kind" | "purity",
	value: string,
): Promise<EntityWithEntries[]> {
	const table =
		classType === "kind"
			? "tanahpedia_animal_kind"
			: "tanahpedia_animal_purity";
	const column = classType === "kind" ? "kind" : "purity";
	const rows = await query<{
		entityId: string;
		entityName: string;
		entryId: string | null;
		entryUniqueName: string | null;
		entryTitle: string | null;
	}>(
		`SELECT e.id AS entityId, e.name AS entityName,
		        ent.id AS entryId, ent.unique_name AS entryUniqueName, ent.title AS entryTitle
		 FROM ${table} ac
		 JOIN tanahpedia_animal a ON a.id = ac.animal_id
		 JOIN tanahpedia_entity e ON e.id = a.entity_id
		 LEFT JOIN tanahpedia_entry_entity ee ON ee.entity_id = e.id
		 LEFT JOIN tanahpedia_entry ent ON ent.id = ee.entry_id
		 WHERE ac.${column} = ?
		 ORDER BY e.name`,
		[value],
	);

	const grouped = new Map<
		string,
		{ entityName: string; linkedEntries: EntryStub[] }
	>();

	for (const row of rows) {
		let group = grouped.get(row.entityId);
		if (!group) {
			group = { entityName: row.entityName, linkedEntries: [] };
			grouped.set(row.entityId, group);
		}
		if (row.entryId && row.entryUniqueName && row.entryTitle) {
			group.linkedEntries.push({
				id: row.entryId,
				uniqueName: row.entryUniqueName,
				title: row.entryTitle,
			});
		}
	}

	return Array.from(grouped.entries()).map(([entityId, data]) => ({
		entityType: "ANIMAL" as EntityType,
		entityId,
		entityName: data.entityName,
		linkedEntries: data.linkedEntries,
	}));
}

export async function getCategoryHomepage(
	entityType: EntityType,
): Promise<CategoryHomepage | null> {
	const rows = await query<CategoryHomepage>(
		`SELECT id, entity_type AS entityType, layout_type AS layoutType,
		        config, content, updated_at AS updatedAt
		 FROM tanahpedia_category_homepage
		 WHERE entity_type = ?`,
		[entityType],
	);
	if (rows.length === 0) return null;
	const row = rows[0];
	return {
		...row,
		config:
			typeof row.config === "string" ? JSON.parse(row.config) : row.config,
	};
}

export async function get3DModels(entityId: string): Promise<ThreeDModel[]> {
	return query<ThreeDModel>(
		`SELECT id, entity_id AS entityId,
		        blob_key AS blobKey, format, label, alt_group_id AS altGroupId
		 FROM tanahpedia_3d_model
		 WHERE entity_id = ?`,
		[entityId],
	);
}

/**
 * All 3D models for a set of entities in one indexed read — the preview
 * hover otherwise issues one query per linked entity, all queueing on the
 * same 5-connection pool. Rows are reordered by the input entity order so
 * callers picking the first model see the same pick as the per-entity loop.
 */
export async function get3DModelsForEntities(
	entityIds: string[],
): Promise<ThreeDModel[]> {
	if (entityIds.length === 0) return [];
	const placeholders = entityIds.map(() => "?").join(", ");
	const rows = await query<ThreeDModel>(
		`SELECT id, entity_id AS entityId,
		        blob_key AS blobKey, format, label, alt_group_id AS altGroupId
		 FROM tanahpedia_3d_model
		 WHERE entity_id IN (${placeholders})`,
		entityIds,
	);
	const order = new Map(entityIds.map((id, index) => [id, index]));
	// The WHERE clause makes every returned entity id present in the map.
	return rows.sort(
		(a, b) =>
			(order.get(a.entityId) as number) - (order.get(b.entityId) as number),
	);
}

export async function get3DModelById(id: string): Promise<ThreeDModel | null> {
	const rows = await query<ThreeDModel>(
		`SELECT id, entity_id AS entityId,
		        blob_key AS blobKey, format, label, alt_group_id AS altGroupId
		 FROM tanahpedia_3d_model
		 WHERE id = ?`,
		[id],
	);
	return rows[0] ?? null;
}

export async function getPlaceIdentifications(): Promise<
	(PlaceIdentification & { placeName: string })[]
> {
	type Row = Omit<PlaceIdentification, "polygon"> & {
		placeName: string;
		polygon: unknown;
	};
	const rows = await queryPlaceRowsWithPolygonFallback<Row>(
		`SELECT pi.id, pi.place_id AS placeId, pi.modern_name AS modernName,
		        pi.latitude, pi.longitude, pi.polygon, pi.alt_group_id AS altGroupId,
		        e.name AS placeName
		 FROM tanahpedia_place_identification pi
		 JOIN tanahpedia_place p ON p.id = pi.place_id
		 JOIN tanahpedia_entity e ON e.id = p.entity_id`,
		`SELECT pi.id, pi.place_id AS placeId, pi.modern_name AS modernName,
		        pi.latitude, pi.longitude, NULL AS polygon, pi.alt_group_id AS altGroupId,
		        e.name AS placeName
		 FROM tanahpedia_place_identification pi
		 JOIN tanahpedia_place p ON p.id = pi.place_id
		 JOIN tanahpedia_entity e ON e.id = p.entity_id`,
	);
	return rows.map((row) => ({
		...row,
		polygon: parseTrustedGeoJsonPolygonColumn(row.polygon),
	}));
}

/**
 * First linked entry (by title) per entity as one LEFT JOINed derived
 * table — replaces the pair of correlated `ORDER BY ent.title LIMIT 1`
 * scalar subqueries that otherwise scan the entity's linked entries
 * twice per result row (once for unique_name, once for title). The
 * ROW_NUMBER pass reproduces the same first-by-title pick (tie order
 * stays arbitrary exactly as with LIMIT 1), and the LEFT JOIN keeps
 * entities without any linked entry NULL like the subqueries did.
 */
function sqlFirstEntryJoin(alias: string): string {
	return `LEFT JOIN (
		SELECT entity_id, unique_name, title FROM (
			SELECT ee2.entity_id, ent.unique_name, ent.title,
			       ROW_NUMBER() OVER (PARTITION BY ee2.entity_id ORDER BY ent.title) AS fe_rank
			FROM tanahpedia_entry_entity ee2
			INNER JOIN tanahpedia_entry ent ON ent.id = ee2.entry_id
		) fe_ranked WHERE fe_rank = 1
	) fe_${alias} ON fe_${alias}.entity_id = ${alias}.id`;
}

function parseCoordinate(value: unknown): number {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string") {
		const n = Number.parseFloat(value);
		return Number.isFinite(n) ? n : Number.NaN;
	}
	return Number.NaN;
}

/** The polygon column is additive; serve pin-only data if a web deploy lands
 * momentarily before Data CD applies the column. */
async function queryPlaceRowsWithPolygonFallback<T>(
	modernSql: string,
	legacySql: string,
	params: string[] = [],
): Promise<T[]> {
	try {
		return await query<T>(modernSql, params);
	} catch (error) {
		if (!isMissingMysqlSchema(error)) throw error;
		console.warn(
			"tanahpedia place polygon column is not deployed yet; serving pin-only place data",
		);
		return query<T>(legacySql, params);
	}
}

type PlaceMarkerRow = {
	placeId: string;
	placeName: string;
	modernName: string | null;
	latitude: unknown;
	longitude: unknown;
	polygon: unknown;
	entryUniqueName: string | null;
};

function placeMarkersFromRows(rows: PlaceMarkerRow[]): PlaceMapMarker[] {
	const out: PlaceMapMarker[] = [];
	for (const r of rows) {
		const lat = parseCoordinate(r.latitude);
		const lng = parseCoordinate(r.longitude);
		const polygon = parseTrustedGeoJsonPolygonColumn(r.polygon);
		const hasPin = Number.isFinite(lat) && Number.isFinite(lng);
		if (!hasPin && !polygon) continue;
		out.push({
			placeId: r.placeId,
			placeName: r.placeName,
			modernName: r.modernName,
			polygon,
			lat: hasPin ? lat : null,
			lng: hasPin ? lng : null,
			entryUniqueName: r.entryUniqueName,
		});
	}
	return out;
}

/**
 * Places with coordinates for the public map (OpenStreetMap tiles — no API key).
 */
export async function getPlaceMapMarkers(): Promise<PlaceMapMarker[]> {
	const fe = sqlFirstEntryJoin("e");
	const rows = await queryPlaceRowsWithPolygonFallback<PlaceMarkerRow>(
		`SELECT pi.id AS placeId, e.name AS placeName, pi.modern_name AS modernName,
		        pi.latitude AS latitude, pi.longitude AS longitude, pi.polygon AS polygon,
		        fe_e.unique_name AS entryUniqueName
		 FROM tanahpedia_place_identification pi
		 INNER JOIN tanahpedia_place p ON p.id = pi.place_id
		 INNER JOIN tanahpedia_entity e ON e.id = p.entity_id
		 ${fe}
		 WHERE ((pi.latitude IS NOT NULL AND pi.longitude IS NOT NULL) OR pi.polygon IS NOT NULL)`,
		`SELECT pi.id AS placeId, e.name AS placeName, pi.modern_name AS modernName,
		        pi.latitude AS latitude, pi.longitude AS longitude, NULL AS polygon,
		        fe_e.unique_name AS entryUniqueName
		 FROM tanahpedia_place_identification pi
		 INNER JOIN tanahpedia_place p ON p.id = pi.place_id
		 INNER JOIN tanahpedia_entity e ON e.id = p.entity_id
		 ${fe}
		 WHERE pi.latitude IS NOT NULL AND pi.longitude IS NOT NULL`,
	);
	return placeMarkersFromRows(rows);
}

/**
 * Map markers for place entities linked to a single entry (e.g. ארץ ישראל on the entry page).
 */
export async function getPlaceMapMarkersForEntry(
	entryId: string,
): Promise<PlaceMapMarker[]> {
	const rows = await queryPlaceRowsWithPolygonFallback<PlaceMarkerRow>(
		`SELECT pi.id AS placeId, e.name AS placeName, pi.modern_name AS modernName,
		        pi.latitude AS latitude, pi.longitude AS longitude, pi.polygon AS polygon,
		        ent.unique_name AS entryUniqueName
		 FROM tanahpedia_entry_entity ee
		 INNER JOIN tanahpedia_entry ent ON ent.id = ee.entry_id
		 INNER JOIN tanahpedia_entity e ON e.id = ee.entity_id
		 INNER JOIN tanahpedia_place p ON p.entity_id = e.id
		 INNER JOIN tanahpedia_place_identification pi ON pi.place_id = p.id
		 WHERE ee.entry_id = ?
		   AND e.entity_type = 'PLACE'
		   AND ((pi.latitude IS NOT NULL AND pi.longitude IS NOT NULL) OR pi.polygon IS NOT NULL)`,
		`SELECT pi.id AS placeId, e.name AS placeName, pi.modern_name AS modernName,
		        pi.latitude AS latitude, pi.longitude AS longitude, NULL AS polygon,
		        ent.unique_name AS entryUniqueName
		 FROM tanahpedia_entry_entity ee
		 INNER JOIN tanahpedia_entry ent ON ent.id = ee.entry_id
		 INNER JOIN tanahpedia_entity e ON e.id = ee.entity_id
		 INNER JOIN tanahpedia_place p ON p.entity_id = e.id
		 INNER JOIN tanahpedia_place_identification pi ON pi.place_id = p.id
		 WHERE ee.entry_id = ?
		   AND e.entity_type = 'PLACE'
		   AND pi.latitude IS NOT NULL AND pi.longitude IS NOT NULL`,
		[entryId],
	);
	return placeMarkersFromRows(rows);
}

type RelatedRow = {
	relatedPersonId: string;
	relatedEntityId: string;
	displayName: string;
	entryUniqueName: string | null;
	entryTitle: string | null;
	relatedSex?: string | null;
};

function mapRelated(r: RelatedRow): PersonFamilyRelatedPerson {
	return {
		personId: r.relatedPersonId,
		entityId: r.relatedEntityId,
		displayName: r.displayName,
		entryUniqueName: r.entryUniqueName,
		entryTitle: r.entryTitle,
		sex: r.relatedSex ?? null,
	};
}

/**
 * Parents, children, unions and siblings for a person entity (tanahpedia_person / parent_child / union).
 */
export async function getPersonFamilySummary(
	entityId: string,
	focalDisplayName: string,
): Promise<PersonFamilySummary | null> {
	const personRows = await query<{ personId: string }>(
		"SELECT id AS personId FROM tanahpedia_person WHERE entity_id = ? LIMIT 1",
		[entityId],
	);
	if (personRows.length === 0) return null;
	const personId = personRows[0].personId;

	const sexRows = await query<{ sex: string }>(
		"SELECT sex FROM tanahpedia_person_sex WHERE person_id = ? LIMIT 1",
		[personId],
	);
	const focalSex = sexRows[0]?.sex ?? null;

	const pe = "parent_e";
	const ce = "child_e";
	const oe = "other_e";
	const feP = sqlFirstEntryJoin(pe);
	const feC = sqlFirstEntryJoin(ce);
	const feO = sqlFirstEntryJoin(oe);

	const parentSql = `SELECT ppc.alt_group_id AS altGroupId,
			pr.name AS parentRole, pct.name AS relationshipType,
			ppc.source_citation AS sourceCitation,
			parent_p.id AS relatedPersonId, ${pe}.id AS relatedEntityId,
			${pe}.name AS displayName,
			fe_${pe}.unique_name AS entryUniqueName, fe_${pe}.title AS entryTitle,
			(SELECT sx.sex FROM tanahpedia_person_sex sx
			 WHERE sx.person_id = parent_p.id AND sx.alt_group_id IS NULL LIMIT 1) AS relatedSex
		FROM tanahpedia_person_parent_child ppc
		INNER JOIN tanahpedia_person parent_p ON parent_p.id = ppc.parent_id
		INNER JOIN tanahpedia_entity ${pe} ON ${pe}.id = parent_p.entity_id
		${feP}
		INNER JOIN tanahpedia_lookup_parent_role pr ON pr.id = ppc.parent_role_id
		INNER JOIN tanahpedia_lookup_parent_child_type pct ON pct.id = ppc.relationship_type_id
		WHERE ppc.child_id = ?`;

	const childSql = `SELECT ppc.alt_group_id AS altGroupId,
			pr.name AS parentRole, pct.name AS relationshipType,
			ppc.source_citation AS sourceCitation,
			ppc.birth_order AS birthOrder,
			child_p.id AS relatedPersonId, ${ce}.id AS relatedEntityId,
			${ce}.name AS displayName,
			fe_${ce}.unique_name AS entryUniqueName, fe_${ce}.title AS entryTitle,
			(SELECT sx.sex FROM tanahpedia_person_sex sx
			 WHERE sx.person_id = child_p.id AND sx.alt_group_id IS NULL LIMIT 1) AS relatedSex,
			co_e.id AS coParentEntityId,
			co_e.name AS coParentDisplayName,
			(SELECT MIN(u2.union_order) FROM tanahpedia_person_union u2
			 WHERE (u2.person1_id = ? AND u2.person2_id = ppc_co.parent_id)
			    OR (u2.person2_id = ? AND u2.person1_id = ppc_co.parent_id)) AS coParentUnionOrder
		FROM tanahpedia_person_parent_child ppc
		INNER JOIN tanahpedia_person child_p ON child_p.id = ppc.child_id
		INNER JOIN tanahpedia_entity ${ce} ON ${ce}.id = child_p.entity_id
		${feC}
		INNER JOIN tanahpedia_lookup_parent_role pr ON pr.id = ppc.parent_role_id
		INNER JOIN tanahpedia_lookup_parent_child_type pct ON pct.id = ppc.relationship_type_id
		LEFT JOIN tanahpedia_person_parent_child ppc_co
			ON ppc_co.child_id = ppc.child_id AND ppc_co.parent_id <> ppc.parent_id
		LEFT JOIN tanahpedia_person co_p ON co_p.id = ppc_co.parent_id
		LEFT JOIN tanahpedia_entity co_e ON co_e.id = co_p.entity_id
		WHERE ppc.parent_id = ?`;

	const spouseSql = `SELECT u.alt_group_id AS altGroupId, ut.name AS unionType,
			u.union_order AS unionOrder,
			u.source_citation AS sourceCitation,
			u.person_source_citation AS personSourceCitation,
			uer.name AS unionEndReason,
			u.start_date AS unionStartDate,
			u.end_date AS unionEndDate,
			op.id AS relatedPersonId, ${oe}.id AS relatedEntityId,
			${oe}.name AS displayName,
			fe_${oe}.unique_name AS entryUniqueName, fe_${oe}.title AS entryTitle,
			(SELECT sx.sex FROM tanahpedia_person_sex sx
			 WHERE sx.person_id = op.id AND sx.alt_group_id IS NULL LIMIT 1) AS relatedSex
		FROM tanahpedia_person_union u
		INNER JOIN tanahpedia_lookup_union_type ut ON ut.id = u.union_type_id
		LEFT JOIN tanahpedia_lookup_union_end_reason uer ON uer.id = u.end_reason_id
		INNER JOIN tanahpedia_person op ON op.id = IF(u.person1_id = ?, u.person2_id, u.person1_id)
		INNER JOIN tanahpedia_entity ${oe} ON ${oe}.id = op.entity_id
		${feO}
		WHERE u.person1_id = ? OR u.person2_id = ?`;

	const siblingSql = `SELECT DISTINCT
			other_p.id AS relatedPersonId, other_e.id AS relatedEntityId,
			other_e.name AS displayName,
			fe_other_e.unique_name AS entryUniqueName,
			fe_other_e.title AS entryTitle,
			(SELECT sx.sex FROM tanahpedia_person_sex sx
			 WHERE sx.person_id = other_p.id AND sx.alt_group_id IS NULL LIMIT 1) AS relatedSex,
			(SELECT MIN(bd.birth_date) FROM tanahpedia_person_birth_date bd
			 WHERE bd.person_id = other_p.id AND bd.alt_group_id IS NULL) AS relatedBirthDate,
			other_edge.source_citation AS siblingSourceCitation
		FROM tanahpedia_person_parent_child my_edge
		INNER JOIN tanahpedia_person_parent_child other_edge
		  ON other_edge.parent_id = my_edge.parent_id
		 AND other_edge.child_id <> my_edge.child_id
		INNER JOIN tanahpedia_person other_p ON other_p.id = other_edge.child_id
		INNER JOIN tanahpedia_entity other_e ON other_e.id = other_p.entity_id
		${sqlFirstEntryJoin("other_e")}
		WHERE my_edge.child_id = ? AND other_p.id <> ?`;

	const focalBirthSql = `SELECT MIN(birth_date) AS focalBirthDate
		FROM tanahpedia_person_birth_date
		WHERE person_id = ? AND alt_group_id IS NULL`;

	const [parentRows, childRows, spouseRows, siblingRows, focalBirthRows] =
		await Promise.all([
			query<
				RelatedRow & {
					altGroupId: string | null;
					parentRole: string;
					relationshipType: string;
					sourceCitation: string | null;
				}
			>(parentSql, [personId]),
			query<
				RelatedRow & {
					altGroupId: string | null;
					parentRole: string;
					relationshipType: string;
					sourceCitation: string | null;
					coParentEntityId: string | null;
					birthOrder: number | null;
					coParentDisplayName: string | null;
					coParentUnionOrder: number | null;
				}
			>(childSql, [personId, personId, personId]),
			query<
				RelatedRow & {
					altGroupId: string | null;
					unionType: string;
					unionOrder: number | null;
					sourceCitation: string | null;
					personSourceCitation: string | null;
					unionEndReason: string | null;
					unionStartDate: number | null;
					unionEndDate: number | null;
					relatedSex: string | null;
				}
			>(spouseSql, [personId, personId, personId]),
			query<
				RelatedRow & {
					relatedBirthDate: number | string | null;
					siblingSourceCitation: string | null;
				}
			>(siblingSql, [personId, personId]),
			query<{ focalBirthDate: number | string | null }>(focalBirthSql, [
				personId,
			]),
		]);

	const rawFocalBd = focalBirthRows[0]?.focalBirthDate;
	const focalBirthYyyymmdd =
		rawFocalBd != null && rawFocalBd !== "" ? Number(rawFocalBd) : null;

	const parents: PersonFamilyParentEdge[] = parentRows.map((r) => ({
		related: mapRelated(r),
		parentRole: r.parentRole,
		relationshipType: r.relationshipType,
		altGroupId: r.altGroupId,
		sourceCitation: r.sourceCitation,
	}));

	const childDedupe = new Map<string, PersonFamilyChildEdge>();
	for (const r of childRows) {
		const edge: PersonFamilyChildEdge = {
			related: mapRelated(r),
			parentRole: r.parentRole,
			relationshipType: r.relationshipType,
			altGroupId: r.altGroupId,
			sourceCitation: r.sourceCitation,
			birthOrder: r.birthOrder != null ? Number(r.birthOrder) : null,
			coParentEntityId: r.coParentEntityId ?? null,
			coParentDisplayName: r.coParentDisplayName ?? null,
			coParentUnionOrder:
				r.coParentUnionOrder != null ? Number(r.coParentUnionOrder) : null,
		};
		const dedupeKey = `${edge.related.entityId}|${edge.relationshipType}|${edge.parentRole}|${edge.altGroupId ?? ""}`;
		const prev = childDedupe.get(dedupeKey);
		if (!prev) {
			childDedupe.set(dedupeKey, edge);
		} else if (!prev.coParentEntityId && edge.coParentEntityId) {
			childDedupe.set(dedupeKey, edge);
		}
	}
	const children = [...childDedupe.values()];

	const spouses: PersonFamilySpouseEdge[] = spouseRows.map((r) => ({
		related: mapRelated(r),
		unionType: r.unionType,
		unionOrder: r.unionOrder,
		altGroupId: r.altGroupId,
		sourceCitation: r.sourceCitation,
		personSourceCitation: r.personSourceCitation,
		unionEndReason: r.unionEndReason,
		unionStartDate: r.unionStartDate,
		unionEndDate: r.unionEndDate,
	}));

	const sibDedupe = new Map<string, PersonFamilyRelatedPerson>();
	for (const r of siblingRows) {
		const rel = mapRelated(r);
		const bd = r.relatedBirthDate;
		rel.birthDateYyyymmdd = bd != null && bd !== "" ? Number(bd) : null;
		const cite =
			r.siblingSourceCitation != null &&
			String(r.siblingSourceCitation).trim() !== ""
				? String(r.siblingSourceCitation).trim()
				: null;
		const prev = sibDedupe.get(rel.entityId);
		if (!prev) {
			if (cite) rel.sourceCitation = cite;
			sibDedupe.set(rel.entityId, rel);
		} else {
			if (cite && !prev.sourceCitation) prev.sourceCitation = cite;
		}
	}
	const siblings = [...sibDedupe.values()].sort((a, b) =>
		a.displayName.localeCompare(b.displayName, "he"),
	);

	const hasAny =
		parents.length > 0 ||
		children.length > 0 ||
		spouses.length > 0 ||
		siblings.length > 0;
	if (!hasAny) return null;

	return {
		focalPersonId: personId,
		focalEntityId: entityId,
		focalDisplayName,
		focalSex,
		focalBirthYyyymmdd: Number.isFinite(focalBirthYyyymmdd)
			? focalBirthYyyymmdd
			: null,
		parents,
		children,
		spouses,
		siblings,
	};
}

/**
 * מקום לידה / מקומות פעילות / מקום פטירה של איש — שורה קנונית אחת ללידה
 * ולפטירה, מספר שורות לפעילות. כל עובדה היא מקום מקושר (place_id) או טקסט
 * חופשי (place_text) שנשמר כלשונו. Returns null while the person-places
 * migration is not deployed yet — missing tables/columns degrade to "no
 * section", other query failures reject the render like the other loaders.
 */
async function personPlaceFactsForPersonId(
	personId: string,
): Promise<PersonPlaceFacts | null> {
	try {
		const fe = sqlFirstEntryJoin("e");
		const rows = await query<{
			fact: "birth" | "death" | "activity";
			placeName: string | null;
			placeText: string | null;
			entryUniqueName: string | null;
		}>(
			`SELECT f.fact, e.name AS placeName, f.place_text AS placeText,
			        fe_e.unique_name AS entryUniqueName
			 FROM (
			   SELECT 'birth' AS fact, id, place_id, place_text
			     FROM tanahpedia_person_birth_place
			    WHERE person_id = ? AND alt_group_id IS NULL
			   UNION ALL
			   SELECT 'death', id, place_id, place_text
			     FROM tanahpedia_person_death_place
			    WHERE person_id = ? AND alt_group_id IS NULL
			   UNION ALL
			   SELECT 'activity', id, place_id, place_text
			     FROM tanahpedia_person_activity_place
			    WHERE person_id = ? AND alt_group_id IS NULL
			 ) f
			 LEFT JOIN tanahpedia_place p ON p.id = f.place_id
			 LEFT JOIN tanahpedia_entity e ON e.id = p.entity_id
			 ${fe}
			 ORDER BY f.fact, f.id`,
			[personId, personId, personId],
		);
		const toFact = (row: (typeof rows)[number]): PersonPlaceFact | null => {
			// Linked form wins; the text form keeps the editor's wording.
			if (row.placeName)
				return {
					label: row.placeName,
					entryUniqueName: row.entryUniqueName,
				};
			const text = row.placeText?.trim();
			return text ? { label: text, entryUniqueName: null } : null;
		};
		const facts: PersonPlaceFacts = {
			birth: null,
			activity: [],
			death: null,
		};
		for (const row of rows) {
			const fact = toFact(row);
			if (!fact) continue;
			if (row.fact === "birth") {
				if (!facts.birth) facts.birth = fact;
			} else if (row.fact === "death") {
				if (!facts.death) facts.death = fact;
			} else {
				facts.activity.push(fact);
			}
		}
		if (!facts.birth && !facts.death && facts.activity.length === 0)
			return null;
		return facts;
	} catch (error) {
		if (isMissingMysqlSchema(error)) {
			console.warn(
				"tanahpedia person place facts are not deployed yet; hiding the places section",
				error,
			);
			return null;
		}
		throw error;
	}
}

export async function getPersonPlaceFacts(
	entityId: string,
): Promise<PersonPlaceFacts | null> {
	try {
		const personRows = await query<{ personId: string }>(
			"SELECT id AS personId FROM tanahpedia_person WHERE entity_id = ? LIMIT 1",
			[entityId],
		);
		if (personRows.length === 0) return null;
		return await personPlaceFactsForPersonId(personRows[0].personId);
	} catch (error) {
		if (isMissingMysqlSchema(error)) {
			console.warn(
				"tanahpedia person place facts are not deployed yet; hiding the places section",
				error,
			);
			return null;
		}
		throw error;
	}
}

/**
 * Preview-hover person enrichment in one pass — resolves the person row
 * once and shares it between the roles and place-facts reads instead of
 * each loader repeating the lookup against the shared 5-connection pool.
 */
export async function getPersonPreviewFacts(entityId: string): Promise<{
	roles: PersonRole[];
	places: PersonPlaceFacts | null;
}> {
	const personRows = await query<{ personId: string }>(
		"SELECT id AS personId FROM tanahpedia_person WHERE entity_id = ? LIMIT 1",
		[entityId],
	);
	if (personRows.length === 0) return { roles: [], places: null };
	const personId = personRows[0].personId;
	const [roles, places] = await Promise.all([
		personRolesForPersonId(personId),
		personPlaceFactsForPersonId(personId),
	]);
	return { roles, places };
}

export async function getCategoryCounts(): Promise<
	Record<CategoryKey, number>
> {
	const [entityRows, roleRows, commentatorRows, animalRows, placeRowCountRows] =
		await Promise.all([
			query<{ entityType: EntityType; cnt: number }>(
				`SELECT e.entity_type AS entityType, COUNT(DISTINCT ee.entry_id) AS cnt
			 FROM tanahpedia_entry_entity ee
			 JOIN tanahpedia_entity e ON e.id = ee.entity_id
			 GROUP BY e.entity_type`,
			),
			// Prophet/king predate the additive commentator table — keep their
			// counts during rollout instead of dropping all three roles together.
			query<{ role: string; cnt: number }>(
				`SELECT 'PROPHET' AS role, COUNT(DISTINCT ee.entry_id) AS cnt
			 FROM tanahpedia_person_role_prophet pr
			 JOIN tanahpedia_person p ON p.id = pr.person_id
			 JOIN tanahpedia_entry_entity ee ON ee.entity_id = p.entity_id
			 UNION ALL
			 SELECT 'KING' AS role, COUNT(DISTINCT ee.entry_id) AS cnt
			 FROM tanahpedia_person_role_king pk
			 JOIN tanahpedia_person p ON p.id = pk.person_id
			 JOIN tanahpedia_entry_entity ee ON ee.entity_id = p.entity_id`,
			),
			query<{ role: string; cnt: number }>(
				`SELECT 'TANAH_COMMENTATOR' AS role, COUNT(DISTINCT ee.entry_id) AS cnt
			 FROM tanahpedia_person_role_commentator pc
			 JOIN tanahpedia_person p ON p.id = pc.person_id
			 JOIN tanahpedia_entry_entity ee ON ee.entity_id = p.entity_id`,
			).catch((error) => {
				if (isMissingMysqlSchema(error)) return [];
				throw error;
			}),
			query<{ cat: string; cnt: number }>(
				`SELECT ak.kind AS cat, COUNT(DISTINCT ee.entry_id) AS cnt
			 FROM tanahpedia_animal_kind ak
			 JOIN tanahpedia_animal a ON a.id = ak.animal_id
			 JOIN tanahpedia_entry_entity ee ON ee.entity_id = a.entity_id
			 GROUP BY ak.kind
			 UNION ALL
			 SELECT ap.purity AS cat, COUNT(DISTINCT ee.entry_id) AS cnt
			 FROM tanahpedia_animal_purity ap
			 JOIN tanahpedia_animal a ON a.id = ap.animal_id
			 JOIN tanahpedia_entry_entity ee ON ee.entity_id = a.entity_id
			 GROUP BY ap.purity`,
			),
			query<{ c: number }>("SELECT COUNT(*) AS c FROM tanahpedia_place"),
		]);
	const counts = {} as Record<CategoryKey, number>;
	for (const et of ENTITY_TYPES) counts[et] = 0;
	counts.PROPHET = 0;
	counts.KING = 0;
	counts.TANAH_COMMENTATOR = 0;
	counts.BEHEMA = 0;
	counts.CHAYA = 0;
	counts.OF = 0;
	counts.SHERETZ = 0;
	counts.TAHOR = 0;
	counts.TAMEH = 0;
	for (const row of entityRows) counts[row.entityType] = Number(row.cnt);
	for (const row of [...roleRows, ...commentatorRows])
		counts[row.role as CategoryKey] = Number(row.cnt);
	for (const row of animalRows)
		counts[row.cat as CategoryKey] = Number(row.cnt);
	/* מקומות: אם אין ערך מקושר לישות PLACE אך קיימות שורות ב־tanahpedia_place (דמו / אכלוס חלקי), אל נציג 0 */
	const placeRows = Number(placeRowCountRows[0]?.c ?? 0);
	if (counts.PLACE === 0 && placeRows > 0) counts.PLACE = placeRows;
	return counts;
}

export async function getRecentEntries(limit = 10): Promise<EntryStub[]> {
	return query<EntryStub>(
		"SELECT id, unique_name AS uniqueName, title FROM tanahpedia_entry ORDER BY updated_at DESC LIMIT ?",
		[String(limit)],
	);
}

/**
 * Summary-only recent entries — same ordering as getRecentEntries but
 * without the (potentially large) content body. Powers the /pedia
 * landing list, which renders titles only.
 */
export async function getRecentEntrySummaries(
	limit = 10,
): Promise<EntryStub[]> {
	return query<EntryStub>(
		"SELECT id, unique_name AS uniqueName, title FROM tanahpedia_entry ORDER BY updated_at DESC LIMIT ?",
		[String(limit)],
	);
}

/**
 * Summary-only entries of one entity type, ordered by title — the same
 * row set as getEntriesByEntityType without the content body. Powers the
 * entry-page sibling dropdown.
 */
export async function getEntityTypeEntrySummaries(
	entityType: EntityType,
): Promise<EntryStub[]> {
	return query<EntryStub>(
		`SELECT DISTINCT ent.id, ent.unique_name AS uniqueName, ent.title
	     FROM tanahpedia_entry ent
	     JOIN tanahpedia_entry_entity ee ON ee.entry_id = ent.id
	     JOIN tanahpedia_entity e ON e.id = ee.entity_id
	     WHERE e.entity_type = ?
	     ORDER BY ent.title`,
		[entityType],
	);
}

/**
 * Summary-only version of getEntries — same title ordering, without the
 * content body. Used by the entry-page sibling dropdown when an entry
 * has no primary entity type.
 */
export async function getAllEntrySummaries(
	limit = 50,
	offset = 0,
): Promise<EntryStub[]> {
	return query<EntryStub>(
		"SELECT id, unique_name AS uniqueName, title FROM tanahpedia_entry ORDER BY title LIMIT ? OFFSET ?",
		[String(limit), String(offset)],
	);
}

/**
 * Get all entry unique names for SSG.
 * This function is used by generateStaticParams to pre-render all entry pages.
 */
export async function getAllEntryUniqueNames(): Promise<string[]> {
	const rows = await query<{ uniqueName: string }>(
		"SELECT unique_name AS uniqueName FROM tanahpedia_entry ORDER BY unique_name",
	);
	return rows.map((row) => row.uniqueName);
}

/** Alternate names an entry can be reached by, e.g. `משה` for `משה-רבנו`. */
export async function getAllEntrySynonymNames(): Promise<string[]> {
	const rows = await query<{ name: string }>(
		`SELECT DISTINCT s.name AS name
		   FROM tanahpedia_entry_synonym s
		  WHERE s.name NOT IN (SELECT unique_name FROM tanahpedia_entry)
		  ORDER BY s.name`,
	);
	return rows.map((row) => row.name);
}

/**
 * Entries a synonym can lead to. One result means a plain alias; several mean the
 * name is ambiguous and the reader has to choose.
 */
export async function getEntriesBySynonym(
	name: string,
): Promise<SynonymTarget[]> {
	const rows = await query<SynonymTarget>(
		`SELECT e.id AS entryId, e.unique_name AS uniqueName, e.title AS title,
		        NULL AS label
		   FROM tanahpedia_entry_synonym s
		   JOIN tanahpedia_entry e ON e.id = s.entry_id
		  WHERE s.name = ?
		  UNION
		 SELECT e.id AS entryId, e.unique_name AS uniqueName, e.title AS title,
		        d.disambiguation_label AS label
		   FROM tanahpedia_entry_synonym s
		   JOIN tanahpedia_entry_synonym_disambiguation d ON d.synonym_id = s.id
		   JOIN tanahpedia_entry e ON e.id = d.entry_id
		  WHERE s.name = ?
		  ORDER BY title`,
		[name, name],
	);

	/* A labelled row wins, so a disambiguation label is never lost to the plain one. */
	const byEntry = new Map<string, SynonymTarget>();
	for (const row of rows) {
		const current = byEntry.get(row.entryId);
		if (!current || (!current.label && row.label))
			byEntry.set(row.entryId, row);
	}
	return [...byEntry.values()];
}

/**
 * Get all entity type params for SSG.
 * Note: Next.js generateStaticParams only supports path params, not search params.
 * Subcategories (role, kind, purity) are handled via search params at runtime,
 * so we only generate static params for base entity types here.
 */
export async function getAllEntityTypeParams(): Promise<
	Array<{ entityType: string }>
> {
	return ENTITY_TYPES.map((entityType) => ({
		entityType: entityType.toLowerCase(),
	}));
}

// ─── Today in Tanah ─────────────────────────────────────────
// Anniversaries match the Hebrew month and day, regardless of year.
//
// `month_day` is a stored generated column (`col % 10000`) on every
// anniversary date column, so each EXISTS below is an index seek instead
// of a modulo-forced full scan. It reproduces the old predicate exactly:
// NULL dates stay NULL (never match) and the 99991229 "forever"
// sentinel yields month_day 1229, which can only match on T'kufat
// Kislev — same as the previous explicit guards.
export async function getTodayInTanahEntities(
	hebrewMonth: number,
	hebrewDay: number,
): Promise<EntityWithEntries[]> {
	const monthDay = hebrewMonth * 100 + hebrewDay;
	const rows = await query<{
		entityId: string;
		entityName: string;
		entityType: EntityType;
		entryId: string | null;
		entryUniqueName: string | null;
		entryTitle: string | null;
	}>(
		`SELECT DISTINCT
		   e.id AS entityId,
		   e.name AS entityName,
		   e.entity_type AS entityType,
		   ent.id AS entryId,
		   ent.unique_name AS entryUniqueName,
		   ent.title AS entryTitle
		 FROM tanahpedia_entity e
		 LEFT JOIN tanahpedia_entry_entity ee ON ee.entity_id = e.id
		 LEFT JOIN tanahpedia_entry ent ON ent.id = ee.entry_id
		 WHERE EXISTS (
		   SELECT 1 FROM tanahpedia_event ev
		   JOIN tanahpedia_event_date_range d ON d.event_id = ev.id
		   WHERE ev.entity_id = e.id AND (d.start_month_day = ? OR d.end_month_day = ?)
		 ) OR EXISTS (
		   SELECT 1 FROM tanahpedia_saying s
		   WHERE s.entity_id = e.id AND s.month_day = ?
		 ) OR EXISTS (
		   SELECT 1 FROM tanahpedia_person p
		   WHERE p.entity_id = e.id AND (
		     EXISTS (
		       SELECT 1 FROM tanahpedia_person_birth_date d WHERE d.person_id = p.id
		       AND d.month_day = ?
		     ) OR EXISTS (
		       SELECT 1 FROM tanahpedia_person_death_date d WHERE d.person_id = p.id
		       AND d.month_day = ?
		     ) OR EXISTS (
		       SELECT 1 FROM tanahpedia_person_union u
		       WHERE (u.person1_id = p.id OR u.person2_id = p.id) AND (u.start_month_day = ? OR u.end_month_day = ?)
		     )
		   )
		 )
		 ORDER BY e.name, e.id, ent.title, ent.id`,
		Array(7).fill(monthDay),
	);

	const entities = new Map<string, EntityWithEntries>();
	for (const row of rows) {
		let entity = entities.get(row.entityId);
		if (!entity) {
			entity = {
				entityId: row.entityId,
				entityName: row.entityName,
				entityType: row.entityType,
				linkedEntries: [],
			};
			entities.set(row.entityId, entity);
		}
		if (row.entryId && row.entryUniqueName) {
			entity.linkedEntries.push({
				id: row.entryId,
				uniqueName: row.entryUniqueName,
				title: row.entryTitle ?? row.entityName,
			});
		}
	}
	return [...entities.values()];
}

// ─── Tanah al haperek integration ─────────────────────────
// Returns entity references for a given perek, used to render links in pasuk text.

export interface PerekEntityReference {
	entityId: string;
	entityName: string;
	entityType: EntityType;
	entryUniqueName: string | null;
	pasukNumber: number;
	segmentStart: number | null;
	segmentEnd: number | null;
}

/** Reference row carrying its chapter for a multi-chapter query. */
export interface PerekScopedEntityReference extends PerekEntityReference {
	perekId: number;
}

export interface EntryTanahOccurrence {
	perekId: number;
	pasukNumber: number;
	segmentStart: number | null;
	segmentEnd: number | null;
}

/** Verse references for every entity linked to an entry, regardless of type. */
export async function getEntryOccurrences(
	entryId: string,
): Promise<EntryTanahOccurrence[]> {
	return query<EntryTanahOccurrence>(
		`SELECT DISTINCT
		   ets.perek_id AS perekId,
		   ets.pasuk_number AS pasukNumber,
		   ets.segment_start AS segmentStart,
		   ets.segment_end AS segmentEnd
		 FROM tanahpedia_entity_tanah_source ets
		 JOIN tanahpedia_entry_entity ee ON ee.entity_id = ets.entity_id
		 WHERE ee.entry_id = ?
		 ORDER BY ets.perek_id, ets.pasuk_number, ets.segment_start, ets.segment_end`,
		[entryId],
	);
}

/**
 * Mention decorations (annotation pipeline, #2516) resolved against the
 * CURRENT entry table. Inference persists name-keyed rows; this cheap join
 * is the only place they meet live entries — a mention resolves iff its
 * normalized intended_name hits exactly one entry unique_name or synonym
 * (ambiguous names stay unresolved). Callers treat unresolved rows as
 * plain text: `buildEntityRefLookup` drops null `entryUniqueName`, so
 * entry create/delete flips presentation without any re-inference.
 *
 * Name resolution joins on the indexed generated `normalized_name` column
 * (REPLACE(name, '-', ' ')) of entry and synonym via a correlated scalar
 * subquery, so each decoration costs two index lookups instead of a scan
 * of the whole namespace on a REPLACE() expression.
 *
 * Resolves mentions for exactly these chapters in one parameterized query.
 */
export function getMentionReferencesForPereks(
	perekIds: number[],
): Promise<PerekScopedEntityReference[]> {
	return queryPerekMentionReferences(perekIds);
}

// Mention name resolution: the indexed generated normalized_name columns on
// entry and synonym (REPLACE(name, '-', ' '), see
// data/mysql/tanahpedia_alter_normalized_name.sql) resolve each decoration to
// its single matching entry in two index lookups.
const MENTION_RESOLUTION_INDEXED = `LEFT JOIN tanahpedia_entry ent ON ent.id = (
			   SELECT MIN(m.entry_id)
			   FROM (
			     SELECT e.id AS entry_id FROM tanahpedia_entry e
			     WHERE e.normalized_name = d.intended_name
			     UNION ALL
			     SELECT s.entry_id FROM tanahpedia_entry_synonym s
			     WHERE s.normalized_name = d.intended_name
			   ) m
			   HAVING COUNT(DISTINCT m.entry_id) <= 1
			 )`;

// Ambiguous names (>= 2 distinct candidate entries) resolve to nothing: the
// decoration is excluded, matching the pre-migration GROUP BY/HAVING row set.
const MENTION_AMBIGUITY_GUARD = `(
			   SELECT COUNT(DISTINCT m2.entry_id)
			   FROM (
			     SELECT e2.id AS entry_id FROM tanahpedia_entry e2
			     WHERE e2.normalized_name = d.intended_name
			     UNION ALL
			     SELECT s2.entry_id FROM tanahpedia_entry_synonym s2
			     WHERE s2.normalized_name = d.intended_name
			   ) m2
			 ) <= 1`;

// Pre-migration shape kept for the window before Data CD applies the
// normalized_name alter: identical rows via the non-sargable REPLACE() join.
const MENTION_RESOLUTION_LEGACY = `LEFT JOIN (
			   SELECT e.id AS entryId, e.unique_name AS resolvedName FROM tanahpedia_entry e
			   UNION ALL
			   SELECT s.entry_id AS entryId, s.name AS resolvedName FROM tanahpedia_entry_synonym s
			 ) names ON REPLACE(names.resolvedName, '-', ' ') = d.intended_name
			 LEFT JOIN tanahpedia_entry ent ON ent.id = names.entryId`;

function isMissingNormalizedNameColumn(error: unknown): boolean {
	if (error instanceof Error && error.message.includes("normalized_name"))
		return true;
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		(error as { code?: unknown }).code === "ER_BAD_FIELD_ERROR"
	);
}

async function queryPerekMentionReferences(
	perekIds: number[],
): Promise<PerekScopedEntityReference[]> {
	if (perekIds.length === 0) return [];
	// Only placeholder count and fixed SQL fragments vary; IDs stay bound values.
	const predicate = `IN (${perekIds.map(() => "?").join(", ")})`;
	try {
		return await query<PerekScopedEntityReference>(
			`SELECT
			   d.perek_id AS perekId,
			   ent.id AS entityId,
			   ent.title AS entityName,
			   d.entity_type AS entityType,
			   ent.unique_name AS entryUniqueName,
			   d.pasuk_number AS pasukNumber,
			   d.segment_start AS segmentStart,
			   d.segment_end AS segmentEnd
			 FROM tanahpedia_mention_decoration d
			 ${MENTION_RESOLUTION_INDEXED}
			 WHERE d.source_kind = 'pasuk' AND d.perek_id ${predicate}
			   AND d.acceptance IN ('auto', 'manual')
			   AND ${MENTION_AMBIGUITY_GUARD}
			 ORDER BY d.perek_id, pasukNumber, segmentStart, (d.acceptance = 'manual') DESC`,
			perekIds.map(String),
		).catch((error) => {
			if (!isMissingNormalizedNameColumn(error)) throw error;
			// The columns only land when Data CD applies the alter; until
			// then resolve through the pre-migration REPLACE() join so a
			// website released ahead of it keeps working.
			console.warn(
				"tanahpedia normalized_name not deployed yet; falling back to REPLACE() mention resolution",
			);
			return query<PerekScopedEntityReference>(
				`SELECT
				   d.perek_id AS perekId,
				   ANY_VALUE(ent.id) AS entityId,
				   ANY_VALUE(ent.title) AS entityName,
				   d.entity_type AS entityType,
				   ANY_VALUE(ent.unique_name) AS entryUniqueName,
				   d.pasuk_number AS pasukNumber,
				   d.segment_start AS segmentStart,
				   d.segment_end AS segmentEnd
				 FROM tanahpedia_mention_decoration d
				 ${MENTION_RESOLUTION_LEGACY}
				 WHERE d.source_kind = 'pasuk' AND d.perek_id ${predicate}
				   AND d.acceptance IN ('auto', 'manual')
				 GROUP BY d.id
				 HAVING COUNT(DISTINCT names.entryId) <= 1
				 ORDER BY d.perek_id, pasukNumber, segmentStart, (d.acceptance = 'manual') DESC`,
				perekIds.map(String),
			);
		});
	} catch (error) {
		console.error(
			`Failed to fetch mention references for pereks ${perekIds.join(", ")}:`,
			error instanceof Error ? error.message : error,
		);
		throw error;
	}
}

export interface ArticleMentionReference {
	entryUniqueName: string | null;
	spanStart: number;
	spanEnd: number;
	/** Exact stored substring at [spanStart, spanEnd) — integrity-checked before decoration. */
	surface: string;
}

/**
 * Article mention decorations (#2516) resolved against the CURRENT entry
 * table — the same live name join as getMentionReferencesForPereks, keyed
 * by character offsets into `tanah_article.content`. `contentHash` is the
 * staleness key: decorations computed for an older revision simply match
 * nothing, so article edits degrade to plain text rather than landing
 * anchors on the wrong offsets.
 */
export async function getMentionReferencesForArticle(
	articleId: number,
	contentHash: string,
): Promise<ArticleMentionReference[]> {
	try {
		return await query<ArticleMentionReference>(
			`SELECT
			   ent.unique_name AS entryUniqueName,
			   d.span_start AS spanStart,
			   d.span_end AS spanEnd,
			   d.surface AS surface
			 FROM tanahpedia_mention_decoration d
			 ${MENTION_RESOLUTION_INDEXED}
			 WHERE d.source_kind = 'article' AND d.article_id = ? AND d.content_hash = ?
			   AND d.acceptance IN ('auto', 'manual')
			   AND ${MENTION_AMBIGUITY_GUARD}
			 ORDER BY spanStart, (d.acceptance = 'manual') DESC`,
			[String(articleId), contentHash],
		).catch((error) => {
			if (!isMissingNormalizedNameColumn(error)) throw error;
			console.warn(
				"tanahpedia normalized_name not deployed yet; falling back to REPLACE() mention resolution",
			);
			return query<ArticleMentionReference>(
				`SELECT
				   ANY_VALUE(ent.unique_name) AS entryUniqueName,
				   d.span_start AS spanStart,
				   d.span_end AS spanEnd,
				   d.surface AS surface
				 FROM tanahpedia_mention_decoration d
				 ${MENTION_RESOLUTION_LEGACY}
				 WHERE d.source_kind = 'article' AND d.article_id = ? AND d.content_hash = ?
				   AND d.acceptance IN ('auto', 'manual')
				 GROUP BY d.id
				 HAVING COUNT(DISTINCT names.entryId) <= 1
				 ORDER BY spanStart, (d.acceptance = 'manual') DESC`,
				[String(articleId), contentHash],
			);
		});
	} catch (error) {
		console.error(
			`Failed to fetch mention references for article ${articleId}:`,
			error instanceof Error ? error.message : error,
		);
		return [];
	}
}

/** Load curated references for exactly these chapters, preserving row order. */
export function getEntityReferencesForPereks(
	perekIds: number[],
): Promise<PerekScopedEntityReference[]> {
	return queryPerekEntityReferences(perekIds);
}

async function queryPerekEntityReferences(
	perekIds: number[],
): Promise<PerekScopedEntityReference[]> {
	if (perekIds.length === 0) return [];
	// Only placeholder count and fixed SQL fragments vary; IDs stay bound values.
	const predicate = `IN (${perekIds.map(() => "?").join(", ")})`;
	try {
		return await query<PerekScopedEntityReference>(
			`SELECT
			   ets.perek_id AS perekId,
			   ets.entity_id AS entityId,
			   e.name AS entityName,
			   e.entity_type AS entityType,
			   ent.unique_name AS entryUniqueName,
			   ets.pasuk_number AS pasukNumber,
			   ets.segment_start AS segmentStart,
			   ets.segment_end AS segmentEnd
			 FROM tanahpedia_entity_tanah_source ets
			 JOIN tanahpedia_entity e ON e.id = ets.entity_id
			 LEFT JOIN tanahpedia_entry_entity ee ON ee.entity_id = e.id
			 LEFT JOIN tanahpedia_entry ent ON ent.id = ee.entry_id
			 WHERE ets.perek_id ${predicate}
			 ORDER BY ets.perek_id, ets.pasuk_number, ets.segment_start`,
			perekIds.map(String),
		);
	} catch (error) {
		console.error(
			`Failed to fetch entity references for pereks ${perekIds.join(", ")}:`,
			error instanceof Error ? error.message : error,
		);
		// Reject so a transient failure cannot become a permanently cached
		// empty decoration set — the caller degrades only on a missing schema.
		throw error;
	}
}

// ─── Images (#3769) ─────────────────────────────────────────

const PUBLIC_IMAGE_SELECT = `l.id AS id, l.OWNER AS ownerId, l.sort_order AS sortOrder,
	   l.is_primary AS isPrimary, i.id AS imageId, i.url AS url, i.width AS width,
	   i.height AS height, i.alt_text AS altText, i.caption AS caption,
	   i.creator AS creator, i.credit_line AS creditLine,
	   i.source_name AS sourceName, i.source_url AS sourceUrl,
	   i.license_name AS licenseName, i.license_url AS licenseUrl,
	   i.is_public_domain AS isPublicDomain, i.modifications AS modifications`;

interface PediaImageLinkRow {
	id: string;
	ownerId: string;
	sortOrder: number;
	isPrimary: number;
	imageId: string;
	url: string;
	width: number | null;
	height: number | null;
	altText: string;
	caption: string | null;
	creator: string | null;
	creditLine: string | null;
	sourceName: string | null;
	sourceUrl: string | null;
	licenseName: string | null;
	licenseUrl: string | null;
	isPublicDomain: number;
	modifications: string | null;
}

function rowToImageLink(
	row: PediaImageLinkRow,
	ownerKind: "ENTRY" | "ENTITY",
): PediaImageLink {
	const isPublicDomain = Number(row.isPublicDomain) === 1;
	return {
		id: row.id,
		ownerKind,
		ownerId: row.ownerId,
		sortOrder: row.sortOrder,
		isPrimary: Number(row.isPrimary) === 1,
		image: {
			imageId: row.imageId,
			url: row.url,
			width: row.width,
			height: row.height,
			altText: row.altText,
			caption: row.caption,
			creator: row.creator,
			creditLine: row.creditLine,
			sourceName: row.sourceName,
			sourceUrl: row.sourceUrl,
			licenseName: isPublicDomain ? null : row.licenseName,
			licenseUrl: isPublicDomain ? null : row.licenseUrl,
			isPublicDomain,
			modifications: row.modifications,
		},
	};
}

/** Public image links attached to an entry — `is_public` assets only, in the
 * gallery's stored order. Reads as empty until the image tables deploy. */
export async function getEntryImages(
	entryId: string,
): Promise<PediaImageLink[]> {
	return query<PediaImageLinkRow>(
		`SELECT ${PUBLIC_IMAGE_SELECT.replace("OWNER", "entry_id")}
		 FROM tanahpedia_entry_image l
		 JOIN tanahpedia_image i ON i.id = l.image_id
		 WHERE l.entry_id = ? AND i.is_public = 1
		 ORDER BY l.sort_order, l.id`,
		[entryId],
	)
		.then((rows) => rows.map((row) => rowToImageLink(row, "ENTRY")))
		.catch((error) => {
			if (isMissingMysqlSchema(error)) return [];
			throw error;
		});
}

/** Public entity-scope images for every entity linked to an entry — the
 * subject side of the entry gallery (entry-scope images are
 * `getEntryImages`). Ordered per entity in stored order. */
export async function getEntityImagesForEntry(
	entryId: string,
): Promise<PediaImageLink[]> {
	return query<PediaImageLinkRow>(
		`SELECT ${PUBLIC_IMAGE_SELECT.replace("OWNER", "entity_id")}
		 FROM tanahpedia_entity_image l
		 JOIN tanahpedia_image i ON i.id = l.image_id
		 JOIN tanahpedia_entry_entity ee ON ee.entity_id = l.entity_id
		 WHERE ee.entry_id = ? AND i.is_public = 1
		 ORDER BY l.entity_id, l.sort_order, l.id`,
		[entryId],
	)
		.then((rows) => rows.map((row) => rowToImageLink(row, "ENTITY")))
		.catch((error) => {
			if (isMissingMysqlSchema(error)) return [];
			throw error;
		});
}

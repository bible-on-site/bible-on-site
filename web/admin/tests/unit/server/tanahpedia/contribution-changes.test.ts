import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
	ChangeInput,
	ReviewedChange,
} from "~/lib/tanahpedia/contributions";
import type { GeoJsonPolygon } from "../../../../../shared/tanahpedia/geojson";

const mocks = vi.hoisted(() => ({
	one: vi.fn(),
	query: vi.fn(),
	execute: vi.fn(),
	valid: vi.fn(),
	metrics: vi.fn(),
	saveTitle: vi.fn(),
	article: vi.fn(),
}));
vi.mock("~/server/db", () => ({
	txQueryOne: mocks.one,
	txQuery: mocks.query,
	txExecute: mocks.execute,
}));
vi.mock("~/server/tanahpedia/revisions", () => ({
	assertEntryFieldsValid: mocks.valid,
	saveEntryTitleRevisioned: mocks.saveTitle,
}));
vi.mock("~/server/reading-metrics", () => ({
	recomputeEntryMetrics: mocks.metrics,
}));
vi.mock("~/server/tanahpedia/contribution-article-links.server", () => ({
	readArticleLinkState: mocks.article,
}));

import {
	applyChange,
	contributionCatalogue,
	prepareChanges,
	readChangeState,
} from "~/server/tanahpedia/contribution-changes.server";

const ID = "00000000-0000-4000-8000-000000000001",
	OTHER = "00000000-0000-4000-8000-000000000002";
const conn = {} as never;
const parent = {
	parentId: ID,
	childId: OTHER,
	relationshipType: "BIOLOGICAL",
	parentRole: "FATHER",
	sourceCitation: "מקור",
	birthOrder: 2,
	altGroupId: null,
};
const polygon: GeoJsonPolygon = {
	type: "Polygon",
	coordinates: [
		[
			[35.2, 31.7],
			[35.3, 31.7],
			[35.3, 31.8],
			[35.2, 31.8],
			[35.2, 31.7],
		],
	],
};
function reviewed(
	kind: ReviewedChange["kind"],
	after: ReviewedChange["after"],
	before: ReviewedChange["before"] = null,
): ReviewedChange {
	return { kind, targetId: ID, before, after, labels: {} };
}

describe("typed contribution domain API", () => {
	it("reads family relations and existing aliases without locks during deletion planning", async () => {
		mocks.one
			.mockResolvedValueOnce(parent)
			.mockResolvedValueOnce({ name: "Alias" });
		mocks.query
			.mockResolvedValueOnce([{ entryId: ID }])
			.mockResolvedValueOnce([]);
		await expect(
			readChangeState(conn, "parent_child", ID, null, false),
		).resolves.toEqual(parent);
		await expect(
			readChangeState(conn, "alias_mapping", ID, null, false),
		).resolves.toEqual({
			name: "Alias",
			targets: [{ entryId: ID, label: "" }],
		});
		for (const [, sql] of [...mocks.one.mock.calls, ...mocks.query.mock.calls])
			expect(sql).not.toContain("FOR UPDATE");
	});
	it("reads article bases through the guarded article adapter and rejects the generic SQL executor", async () => {
		const state = {
			contentHash: "a".repeat(32),
			sourceHash: "b".repeat(64),
			perekId: 1,
			authorId: 2,
			coverageVerified: false,
			coveringSources: [],
			dedicationAssignments: [],
			moedIds: [],
		};
		mocks.article.mockResolvedValue(state);
		expect(await readChangeState(conn, "article_links", "27")).toEqual(state);
		expect(mocks.article).toHaveBeenCalledExactlyOnceWith(conn, "27");
		mocks.execute.mockClear();
		await expect(
			applyChange(
				conn,
				{
					kind: "article_links",
					targetId: "27",
					before: null,
					after: null,
					labels: {},
				},
				"source",
			),
		).rejects.toThrow("guarded API merge executor");
		expect(mocks.execute).not.toHaveBeenCalled();
	});
	it("requires choosing an existing alias before editing its complete target set", async () => {
		mocks.one.mockResolvedValue({ name: "Alias" });
		mocks.query.mockResolvedValue([{ entryId: ID, label: "" }]);
		await expect(
			prepareChanges(conn, [
				{
					kind: "alias_mapping",
					after: { name: "Alias", targets: [{ entryId: OTHER, label: "" }] },
				},
			]),
		).rejects.toThrow("Choose the existing alias");
	});
	it("rejects an existing-entry title operation when its target no longer exists", async () => {
		mocks.one.mockResolvedValue(null);
		await expect(
			prepareChanges(conn, [
				{ kind: "entry_title", targetId: ID, after: { title: "New title" } },
			]),
		).rejects.toThrow("Record not found");
	});
	it("rejects creation at an existing canonical address before any writes", async () => {
		mocks.one.mockResolvedValue(null);
		mocks.query
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ id: OTHER }]);
		await expect(
			prepareChanges(conn, [
				{
					kind: "entry",
					after: {
						title: "Title",
						uniqueName: "occupied",
						entityType: "PERSON",
						displayName: "Name",
					},
				},
			]),
		).rejects.toThrow("existing entry");
		expect(mocks.execute).not.toHaveBeenCalled();
	});
	it("sends title-only changes through entry revision history without a proposed body or address", async () => {
		await applyChange(
			conn,
			reviewed("entry_title", { title: "New title" }, { title: "Old title" }),
			"contribution-pr:4",
		);
		expect(mocks.saveTitle).toHaveBeenCalledWith(conn, {
			id: ID,
			title: "New title",
			source: "contribution-pr:4",
		});
		expect(mocks.execute).not.toHaveBeenCalled();
	});
	it("rejects an occupied alias address during preparation and before writing an entry", async () => {
		mocks.one.mockResolvedValue(null);
		mocks.query.mockResolvedValue([{ id: OTHER }]);
		const after = {
			title: "Title",
			uniqueName: "occupied",
			entityType: "PERSON",
			displayName: "Name",
		};
		await expect(
			prepareChanges(conn, [{ kind: "entry", after } as ChangeInput]),
		).rejects.toThrow("existing alias");
		await expect(
			applyChange(conn, reviewed("entry", after), "source"),
		).rejects.toThrow("existing alias");
		expect(mocks.execute).not.toHaveBeenCalled();
	});
	it.each([
		["WAR", "tanahpedia_event", "tanahpedia_war", "event_id"],
		["TEMPLE_TOOL", "tanahpedia_object", "tanahpedia_temple_tool", "object_id"],
		["PROPHECY", "tanahpedia_saying", "tanahpedia_prophecy", "saying_id"],
	])(
		"creates the required parent subtype for %s entries",
		async (entityType, parentTable, table, parentKey) => {
			await applyChange(
				conn,
				reviewed("entry", {
					title: "Title",
					uniqueName: "name",
					entityType,
					displayName: "Name",
				}),
				"pr:1",
			);
			expect(mocks.execute.mock.calls[3][1]).toContain(parentTable);
			expect(mocks.execute.mock.calls[4][1]).toContain(
				`${table} (id, ${parentKey}, entity_id)`,
			);
			expect(mocks.execute.mock.calls[4][2][1]).toBe(
				mocks.execute.mock.calls[3][2][0],
			);
			expect(mocks.execute.mock.calls[4][2][2]).toBe(
				mocks.execute.mock.calls[3][2][1],
			);
		},
	);
	beforeEach(() => {
		for (const mock of Object.values(mocks)) mock.mockReset();
		mocks.one.mockResolvedValue({ id: OTHER, name: "Name" });
		mocks.query.mockResolvedValue([]);
		mocks.execute.mockResolvedValue({ affectedRows: 1 });
	});
	it("reads a locked target and normalizes decimal coordinates", async () => {
		mocks.one.mockResolvedValue({
			placeId: ID,
			modernName: null,
			latitude: "31.12345678",
			longitude: "35.12345678",
		});
		expect(await readChangeState(conn, "place", ID)).toMatchObject({
			latitude: 31.12345678,
			longitude: 35.12345678,
		});
		expect(mocks.one.mock.calls[0][1]).toContain("FOR UPDATE");
		mocks.one.mockResolvedValue({ latitude: null, longitude: null });
		expect(await readChangeState(conn, "place", ID)).toEqual({
			latitude: null,
			longitude: null,
			polygon: null,
		});
		mocks.one.mockResolvedValue({
			latitude: null,
			longitude: null,
			polygon: JSON.stringify(polygon),
		});
		expect(await readChangeState(conn, "place", ID)).toMatchObject({
			polygon,
		});
	});
	it("reads pin-only place state while the polygon column is undeployed", async () => {
		const missingColumn = Object.assign(
			new Error("Unknown column 'polygon' in 'field list'"),
			{ code: "ER_BAD_FIELD_ERROR" },
		);
		mocks.one.mockRejectedValueOnce(missingColumn).mockResolvedValueOnce({
			placeId: ID,
			modernName: null,
			latitude: null,
			longitude: null,
			polygon: null,
			altGroupId: null,
		});

		expect(await readChangeState(conn, "place", ID)).toMatchObject({
			placeId: ID,
			polygon: null,
		});
		expect(mocks.one).toHaveBeenCalledTimes(2);
		expect(mocks.one.mock.calls[0][1]).toContain("polygon, alt_group_id");
		expect(mocks.one.mock.calls[1][1]).toContain("NULL AS polygon");
	});
	it("keeps polygon omission as preservation throughout preparation", async () => {
		const before = {
			placeId: OTHER,
			modernName: null,
			latitude: 31.5,
			longitude: 35.2,
			polygon: JSON.stringify(polygon),
			altGroupId: null,
		};
		mocks.one.mockResolvedValueOnce(before);
		const [change] = await prepareChanges(conn, [
			{
				kind: "place",
				targetId: ID,
				after: {
					placeId: OTHER,
					modernName: "City",
					latitude: 31.5,
					longitude: 35.2,
					altGroupId: null,
				},
			},
		]);
		expect(change.before?.polygon).toEqual(polygon);
		expect(change.after).not.toHaveProperty("polygon");

		mocks.one.mockResolvedValueOnce(before);
		await expect(
			prepareChanges(conn, [
				{
					kind: "place",
					targetId: ID,
					after: {
						placeId: OTHER,
						modernName: null,
						latitude: 31.5,
						longitude: 35.2,
						altGroupId: null,
					},
				},
			]),
		).rejects.toThrow("does not change");
	});
	it("keeps absent targets absent", async () => {
		mocks.one.mockResolvedValue(null);
		expect(await readChangeState(conn, "metadata", ID)).toBeNull();
	});
	it("captures before state and resolves both sides of a relationship diff", async () => {
		mocks.one
			.mockResolvedValueOnce({ ...parent, birthOrder: 1 })
			.mockResolvedValue({ name: "Resolved" });
		const changes = await prepareChanges(conn, [
			{ kind: "parent_child", targetId: ID, after: parent } as ChangeInput,
		]);
		expect(changes[0]).toMatchObject({
			targetId: ID,
			before: { birthOrder: 1 },
			after: { birthOrder: 2 },
			labels: { [ID]: "Resolved", [OTHER]: "Resolved" },
		});
	});
	it("preserves an explicit replacement that happens to equal the old canonical value", async () => {
		const base = {
			placeId: ID,
			modernName: "old name",
			latitude: null,
			longitude: null,
			altGroupId: null,
		};
		const proposed = {
			...base,
			modernName: "draft name",
			latitude: 33,
			longitude: 35,
		};
		const submitted = {
			...proposed,
			modernName: base.modernName,
			latitude: 34,
		};
		const live = { ...base, modernName: "concurrent name", polygon };
		mocks.one.mockResolvedValueOnce(live);
		const [change] = await prepareChanges(
			conn,
			[{ kind: "place", targetId: ID, after: submitted }],
			{ refresh: true, previous: [reviewed("place", proposed, base)] },
		);
		expect(change.before).toEqual(live);
		expect(change.after).toEqual(submitted);
		expect(mocks.execute).not.toHaveBeenCalled();
	});
	it.each([
		{
			title: "the kind changed",
			targetKind: "entry",
			targetId: ID,
			inherits: false,
		},
		{
			title: "the ID changed",
			targetKind: "entity",
			targetId: OTHER,
			inherits: false,
		},
		{
			title: "both stayed unchanged",
			targetKind: "entity",
			targetId: ID,
			inherits: true,
		},
	])(
		"treats a source attachment kind and ID as one reference when $title",
		async ({ targetKind, targetId, inherits }) => {
			const base = {
				targetKind: "entity",
				targetId: ID,
				sourceType: "other" as const,
				perekId: null,
				pasukNumber: null,
				perushId: null,
				sourceText: "Old citation",
			};
			const proposed = {
				...base,
				targetKind,
				targetId,
				sourceText: "New citation",
			};
			const concurrentId = "00000000-0000-4000-8000-000000000003";
			const live = { ...base, targetKind: "person", targetId: concurrentId };
			mocks.one.mockResolvedValueOnce(null).mockResolvedValueOnce({
				targetTable: "tanahpedia_person",
				targetId: concurrentId,
				sourceText: live.sourceText,
			});
			const [change] = await prepareChanges(
				conn,
				[{ kind: "source_reference", targetId: ID, after: proposed }],
				{
					refresh: true,
					previous: [reviewed("source_reference", proposed, base)],
				},
			);
			expect(change.before).toEqual(live);
			expect(change.after).toEqual(
				inherits ? { ...live, sourceText: proposed.sourceText } : proposed,
			);
			expect(mocks.execute).not.toHaveBeenCalled();
		},
	);
	it("restores an alias label and removes an existing destination while keeping new canonical links", async () => {
		const original = { entryId: ID, label: "Old label" };
		const second = { entryId: OTHER, label: "Other entry" };
		const added = {
			entryId: "00000000-0000-4000-8000-000000000003",
			label: "Additional entry",
		};
		const name = "Review fixture alias";
		const base = { name, targets: [original, second] };
		const proposed = {
			name,
			targets: [{ ...original, label: "Proposed label" }, second],
		};
		const canonical = [
			{ ...original, label: "Concurrent label" },
			second,
			added,
		];
		mocks.one.mockResolvedValueOnce({ name }).mockResolvedValueOnce(null);
		mocks.query
			.mockResolvedValueOnce(canonical.map(({ entryId }) => ({ entryId })))
			.mockResolvedValueOnce(canonical);
		const [change] = await prepareChanges(
			conn,
			[
				{
					kind: "alias_mapping",
					targetId: ID,
					after: { name, targets: [original] },
				},
			],
			{ refresh: true, previous: [reviewed("alias_mapping", proposed, base)] },
		);
		expect(change.before).toEqual({ name, targets: canonical });
		expect(change.after).toEqual({ name, targets: [original, added] });
		expect(mocks.execute).not.toHaveBeenCalled();
	});
	it("allocates a stable ID for a new row", async () => {
		mocks.one.mockResolvedValueOnce(null).mockResolvedValue({ name: "Person" });
		const changes = await prepareChanges(conn, [
			{ kind: "parent_child", after: parent } as ChangeInput,
		]);
		expect(changes[0].targetId).toMatch(/^[0-9a-f-]{36}$/);
		expect(changes[0].before).toBeNull();
	});
	it("rejects missing references and no-op proposals", async () => {
		mocks.one.mockResolvedValueOnce(null).mockResolvedValue(null);
		await expect(
			prepareChanges(conn, [
				{ kind: "parent_child", after: parent } as ChangeInput,
			]),
		).rejects.toThrow("does not exist");
		mocks.one.mockResolvedValue({ displayName: "Name" });
		await expect(
			prepareChanges(conn, [
				{ kind: "metadata", targetId: ID, after: { displayName: "Name" } },
			]),
		).rejects.toThrow("does not change");
	});
	it("rejects missing metadata targets and absent deletions", async () => {
		mocks.one.mockResolvedValue(null);
		await expect(
			prepareChanges(conn, [
				{ kind: "metadata", targetId: ID, after: { displayName: "Name" } },
			]),
		).rejects.toThrow("Entity not found");
		await expect(
			prepareChanges(conn, [{ kind: "place", targetId: ID, after: null }]),
		).rejects.toThrow("does not exist");
	});
	it("validates new entry paths and refuses existing entry targets", async () => {
		const input: ChangeInput = {
			kind: "entry",
			targetId: ID,
			after: {
				title: "Title",
				uniqueName: "name",
				entityType: "PERSON",
				displayName: "Name",
			},
		};
		await expect(prepareChanges(conn, [input])).rejects.toThrow(
			"already exists",
		);
		mocks.one.mockResolvedValue(null);
		await prepareChanges(conn, [input]);
		expect(mocks.valid).toHaveBeenCalledWith({
			title: "Title",
			unique_name: "name",
		});
	});
	it.each(["parent_child", "union", "place"] as const)(
		"deletes exactly one %s target",
		async (kind) => {
			mocks.one.mockResolvedValueOnce(null);
			await applyChange(
				conn,
				reviewed(kind, null, { field: "before" }),
				"source",
			);
			expect(mocks.execute.mock.calls[0][1]).toMatch(
				/^DELETE FROM tanahpedia_/,
			);
			expect(mocks.execute.mock.calls[0][2]).toEqual([ID]);
		},
	);
	it("updates entity metadata without writing entry prose", async () => {
		await applyChange(
			conn,
			reviewed("metadata", { displayName: "New" }, { displayName: "Old" }),
			"source",
		);
		expect(mocks.execute).toHaveBeenCalledWith(
			conn,
			"UPDATE tanahpedia_entity SET name = ? WHERE id = ?",
			["New", ID],
		);
	});
	it("captures and checks all MAIN names before synchronizing a person rename", async () => {
		mocks.one.mockResolvedValue({ displayName: "Old" });
		mocks.query.mockImplementation(async (_conn, sql) =>
			sql.includes("SELECT n.id")
				? [{ id: OTHER, name: "Main old" }]
				: [{ id: ID }],
		);
		const [change] = await prepareChanges(conn, [
			{ kind: "metadata", targetId: ID, after: { displayName: "New" } },
		]);
		expect(change.personNames).toEqual([{ id: OTHER, name: "Main old" }]);
		await applyChange(conn, change, "PR");
		expect(mocks.execute).toHaveBeenCalledWith(
			conn,
			expect.stringContaining("UPDATE tanahpedia_person_name"),
			["New", ID],
		);
		mocks.query.mockImplementation(async (_conn, sql) =>
			sql.includes("SELECT n.id")
				? [{ id: OTHER, name: "Concurrent name" }]
				: [{ id: ID }],
		);
		mocks.execute.mockClear();
		await expect(applyChange(conn, change, "PR")).rejects.toThrow(
			"main names changed",
		);
		expect(mocks.execute).not.toHaveBeenCalled();
	});
	it("upserts a place identification including nullable alternate metadata", async () => {
		await applyChange(
			conn,
			reviewed("place", {
				placeId: OTHER,
				modernName: "City",
				latitude: 31.5,
				longitude: 35.2,
				altGroupId: null,
			}),
			"source",
		);
		expect(mocks.execute.mock.calls[0][1]).not.toContain("polygon");
		expect(mocks.execute.mock.calls[0][2]).toEqual([
			ID,
			OTHER,
			"City",
			31.5,
			35.2,
			null,
		]);
	});
	it("writes explicit polygon removal and replacement in place identifications", async () => {
		const base = {
			placeId: OTHER,
			modernName: "City",
			latitude: 31.5,
			longitude: 35.2,
			altGroupId: null,
		};
		await applyChange(
			conn,
			reviewed("place", { ...base, polygon: null }),
			"source",
		);
		expect(mocks.execute.mock.calls[0][2]).toEqual([
			ID,
			OTHER,
			"City",
			31.5,
			35.2,
			null,
			null,
		]);
		await applyChange(conn, reviewed("place", { ...base, polygon }), "source");
		expect(mocks.execute.mock.calls[1][2]).toEqual([
			ID,
			OTHER,
			"City",
			31.5,
			35.2,
			JSON.stringify(polygon),
			null,
		]);
	});
	it("applies all parent-child fields using resolved lookups", async () => {
		await applyChange(conn, reviewed("parent_child", parent), "source");
		expect(mocks.execute.mock.calls[0][2]).toEqual([
			ID,
			ID,
			OTHER,
			OTHER,
			OTHER,
			"מקור",
			null,
			2,
		]);
	});
	it("reports missing lookup rows rather than applying partial data", async () => {
		mocks.one.mockImplementation(async (_conn, sql) =>
			sql.includes("lookup") ? null : { name: "Person" },
		);
		await expect(
			applyChange(conn, reviewed("parent_child", parent), "source"),
		).rejects.toThrow("Missing lookup");
		expect(mocks.execute).not.toHaveBeenCalled();
	});
	it.each([null, "DEATH"])(
		"preserves all union metadata with end reason %s",
		async (endReason) => {
			await applyChange(
				conn,
				reviewed("union", {
					person1Id: ID,
					person2Id: OTHER,
					unionType: "MARRIAGE",
					unionOrder: 1,
					startDate: 100101,
					endDate: 100201,
					endReason,
					sourceCitation: "one",
					personSourceCitation: "two",
					altGroupId: null,
				}),
				"source",
			);
			expect(mocks.execute.mock.calls[0][2]).toEqual([
				ID,
				ID,
				OTHER,
				OTHER,
				1,
				100101,
				100201,
				endReason ? OTHER : null,
				"one",
				"two",
				null,
			]);
		},
	);
	it.each([
		"PERSON",
		"PLACE",
		"EVENT",
		"ANIMAL",
		"OBJECT",
		"PLANT",
		"ASTRONOMICAL_OBJECT",
		"SAYING",
		"SEFER",
		"NATION",
	])("creates an audited metadata-only %s entry", async (entityType) => {
		await applyChange(
			conn,
			reviewed("entry", {
				title: "Title",
				uniqueName: "name",
				entityType,
				displayName: "Name",
			}),
			"pr:1",
		);
		expect(mocks.valid).toHaveBeenCalled();
		expect(mocks.execute.mock.calls[0][1]).toContain("'<p></p>'");
		expect(mocks.execute.mock.calls[1][1]).toContain("'APPLIED'");
		expect(mocks.execute.mock.calls[1][2]).toContain("pr:1");
		expect(mocks.metrics).toHaveBeenCalledWith(conn, ID, "<p></p>");
		expect(
			mocks.execute.mock.calls.some((call) => call[1].includes("person_name")),
		).toBe(entityType === "PERSON");
	});
	it("builds a batched catalogue of named existing targets", async () => {
		mocks.query.mockImplementation(async (_conn, sql) =>
			sql.includes("FROM tanahpedia_person_parent_child")
				? [{ id: ID, label: "Parent → Child", ...parent }]
				: sql.includes("FROM tanahpedia_person_union")
					? [{ id: OTHER, label: "A ↔ B", person1Id: ID, person2Id: OTHER }]
					: sql.includes("FROM tanahpedia_place_identification")
						? [
								{
									id: "place",
									label: "City",
									placeId: ID,
									latitude: "31.5",
									longitude: "35.2",
								},
								{
									id: "without-coordinates",
									label: "Unlocated",
									placeId: ID,
									latitude: null,
									longitude: null,
								},
							]
						: [],
		);
		const result = await contributionCatalogue(conn);
		expect(result.targets).toHaveLength(4);
		expect(result.targets[2].after).toMatchObject({
			latitude: 31.5,
			longitude: 35.2,
		});
		expect(result.references).toHaveProperty("person");
		expect(result.references).toHaveProperty("war_side");
	});
	it("catalogues pin-only place targets while the polygon column is undeployed", async () => {
		const missingColumn = Object.assign(
			new Error("Unknown column 'i.polygon' in 'field list'"),
			{ code: "ER_BAD_FIELD_ERROR" },
		);
		mocks.query.mockImplementation(async (_conn, sql: string) => {
			if (sql.includes("FROM tanahpedia_place_identification")) {
				if (!sql.includes("NULL AS polygon")) throw missingColumn;
				return [
					{
						id: "place",
						label: "City",
						placeId: ID,
						modernName: null,
						latitude: "31.5",
						longitude: "35.2",
						polygon: null,
						altGroupId: null,
					},
				];
			}
			return [];
		});

		const result = await contributionCatalogue(conn);

		expect(result.targets).toHaveLength(1);
		expect(result.targets[0].after).toMatchObject({
			placeId: ID,
			polygon: null,
		});
		const identificationQueries = mocks.query.mock.calls.filter(([, sql]) =>
			sql.includes("FROM tanahpedia_place_identification"),
		);
		expect(identificationQueries).toHaveLength(2);
		expect(identificationQueries[1][1]).toContain("NULL AS polygon");
	});
});

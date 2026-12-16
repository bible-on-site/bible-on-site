import { beforeEach, expect, it, vi } from "vitest";
import type { ReviewedChange } from "~/lib/tanahpedia/contributions";

const mocks = vi.hoisted(() => ({
	query: vi.fn(),
	one: vi.fn(),
	execute: vi.fn(),
}));
vi.mock("~/server/db", () => ({
	txQuery: mocks.query,
	txQueryOne: mocks.one,
	txExecute: mocks.execute,
}));
vi.mock("~/server/tanahpedia/revisions", () => ({
	saveEntryTitleRevisioned: vi.fn(),
}));

import {
	applyContributionRecord,
	assertNoContributionDependents,
	loadContributionReference,
	loadDismissalVerseCounts,
	readContributionRecord,
	readContributionRecords,
	structuredReferenceLabels,
	validateScriptureVerse,
} from "~/server/tanahpedia/contribution-records.server";
import {
	aliasReferenceLabels,
	applyAliasMapping,
	captureContributionSourceTarget,
	readAliasMapping,
	readContributionSourceFact,
	readContributionSourceFacts,
	readSourceReference,
	sourceReferenceLabels,
	specialContributionTargets,
} from "~/server/tanahpedia/contribution-specials.server";

const conn = {} as never;
const id = "00000000-0000-4000-8000-000000000001";
const reviewed = (kind: string, before: unknown, after: unknown) =>
	({ kind, targetId: id, before, after, labels: {} }) as ReviewedChange;
const citation = {
	targetKind: "entity",
	targetId: id,
	sourceType: "other",
	sourceText: "Source",
	perekId: null,
	pasukNumber: null,
	perushId: null,
};
it("retains the first nonempty disambiguation label while accepting legacy null labels", async () => {
	mocks.one.mockResolvedValueOnce({ name: "Alias" });
	mocks.query
		.mockResolvedValueOnce([{ id, entryId: id }])
		.mockResolvedValueOnce([
			{ entryId: id, label: null },
			{ entryId: id, label: "First" },
			{ entryId: id, label: "Later" },
		]);
	await expect(readAliasMapping(conn, id)).resolves.toEqual({
		name: "Alias",
		targets: [{ entryId: id, label: "First" }],
	});
});
it("renders a source-backed relationship even when a legacy related-person label is unavailable", async () => {
	mocks.one
		.mockResolvedValueOnce({ parentId: id })
		.mockResolvedValueOnce(null)
		.mockResolvedValueOnce({ id });
	await expect(
		sourceReferenceLabels(conn, { ...citation, targetKind: "parent_child" }),
	).resolves.toEqual({ [`targetId:${id}`]: "parent_child" });
});
it("accepts chapter-level references without requiring a commentary", async () => {
	mocks.one
		.mockResolvedValueOnce({ id })
		.mockResolvedValueOnce({ name: "Target" })
		.mockResolvedValueOnce({
			id: 1,
			seferName: "בראשית",
			perekInContext: 1,
			additionalLetter: null,
		});
	const labels = await sourceReferenceLabels(conn, {
		...citation,
		sourceType: "tanah",
		perekId: 1,
	});
	expect(labels).not.toHaveProperty("perushId:null");
	expect(mocks.one).toHaveBeenCalledTimes(3);
});
beforeEach(() => {
	vi.resetAllMocks();
	mocks.query.mockResolvedValue([]);
	mocks.one.mockResolvedValue(null);
});
it.each([
	["person_birth_date", "tanahpedia_person_birth_date"],
	["parent_child", "tanahpedia_person_parent_child"],
])(
	"reads a %s source fact from the snapshot without taking row locks",
	async (kind, table) => {
		const fact = { personId: id };
		mocks.query.mockResolvedValue([{ id, ...fact }]);
		await expect(
			readContributionSourceFact(conn, kind, id, false),
		).resolves.toEqual(fact);
		expect(mocks.query).toHaveBeenCalledExactlyOnceWith(
			conn,
			expect.stringContaining(table),
			[id],
		);
		expect(mocks.query.mock.calls[0][1]).not.toContain("FOR UPDATE");
	},
);

it("returns empty batched fact reads for empty id sets without issuing SQL", async () => {
	await expect(
		readContributionRecords(conn, "person_birth_date", []),
	).resolves.toEqual(new Map());
	await expect(
		readContributionSourceFacts(conn, "parent_child", []),
	).resolves.toEqual(new Map());
	expect(mocks.query).not.toHaveBeenCalled();
});

it("includes and parses polygons in place-identification source facts", async () => {
	const polygon = {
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
	mocks.query.mockResolvedValue([
		{
			id,
			placeId: id,
			modernName: "City",
			latitude: "31.5",
			longitude: "35.2",
			polygon: JSON.stringify(polygon),
			altGroupId: null,
		},
	]);

	await expect(
		readContributionSourceFact(conn, "place_identification", id),
	).resolves.toEqual({
		placeId: id,
		modernName: "City",
		latitude: 31.5,
		longitude: 35.2,
		polygon,
		altGroupId: null,
	});
	expect(mocks.query.mock.calls[0][1]).toContain(
		"r.longitude,r.polygon,r.alt_group_id",
	);
	expect(mocks.query.mock.calls[0][1]).toContain("FOR UPDATE");
});
it("falls back to null polygons in place source facts before the additive column deploys", async () => {
	const missingColumn = Object.assign(
		new Error("Unknown column 'polygon' in 'field list'"),
		{ code: "ER_BAD_FIELD_ERROR" },
	);
	mocks.query.mockRejectedValueOnce(missingColumn).mockResolvedValueOnce([
		{
			id,
			placeId: id,
			modernName: null,
			latitude: null,
			longitude: null,
			polygon: null,
			altGroupId: null,
		},
	]);

	await expect(
		readContributionSourceFact(conn, "place_identification", id, false),
	).resolves.toMatchObject({ placeId: id, polygon: null });
	expect(mocks.query).toHaveBeenCalledTimes(2);
	expect(mocks.query.mock.calls[1][1]).toContain("NULL AS polygon");
});
it("preserves the person-name scope when planning a deletion from a snapshot", async () => {
	const fact = { personId: id, name: "Name" };
	mocks.query.mockResolvedValue([{ id, ...fact }]);
	await expect(
		readContributionRecord(conn, "person_name", id, false, false),
	).resolves.toEqual(fact);
	await expect(
		readContributionSourceFact(conn, "person_name", id, false),
	).resolves.toEqual(fact);
	const [deletionPlan, sourceFact] = mocks.query.mock.calls.map(
		(call) => call[1],
	);
	expect(deletionPlan).toContain("name IN ('ADDITIONAL','NICKNAME')");
	expect(sourceFact).not.toContain("name IN");
	expect(deletionPlan).not.toContain("FOR UPDATE");
	expect(sourceFact).not.toContain("FOR UPDATE");
});

it("rejects unsupported or disappeared source facts and alias destinations", async () => {
	await expect(
		readContributionSourceFact(conn, "unregistered", id),
	).rejects.toThrow("Unsupported source fact");
	await expect(
		captureContributionSourceTarget(conn, {
			...citation,
			targetKind: "person_birth_date",
		}),
	).rejects.toThrow("no longer exists");
	await expect(
		aliasReferenceLabels(conn, {
			name: "Alias",
			targets: [{ entryId: id, label: "" }],
		}),
	).rejects.toThrow("target entry does not exist");
	await expect(
		sourceReferenceLabels(conn, { ...citation, targetKind: "unregistered" }),
	).rejects.toThrow("Unsupported source target");
	await expect(sourceReferenceLabels(conn, citation)).rejects.toThrow(
		"target does not exist",
	);
});
it("requires an existing scripture chapter and commentary for an attachment", async () => {
	mocks.one
		.mockResolvedValueOnce({ id })
		.mockResolvedValueOnce({ name: "Target" });
	await expect(
		sourceReferenceLabels(conn, {
			...citation,
			sourceType: "tanah",
			perekId: 1,
		}),
	).rejects.toThrow("Scripture chapter does not exist");
	mocks.one
		.mockResolvedValueOnce({ id })
		.mockResolvedValueOnce({ name: "Target" })
		.mockResolvedValueOnce({
			id: 1,
			seferName: "בראשית",
			perekInContext: 1,
			additionalLetter: null,
		});
	await expect(
		sourceReferenceLabels(conn, {
			...citation,
			sourceType: "tanah",
			perekId: 1,
			perushId: 1,
		}),
	).rejects.toThrow("Commentary does not exist");
});
it("retains an existing root attachment when an optional display label is missing", async () => {
	mocks.one.mockResolvedValueOnce({ id });
	await expect(sourceReferenceLabels(conn, citation)).resolves.toEqual({});
});
it("omits ambiguous source identifiers and unknown attachment kinds from the model catalogue", async () => {
	mocks.query
		.mockResolvedValueOnce([{ id, name: "Alias", entryId: id }])
		.mockResolvedValueOnce([
			{ name: "Missing alias", entryId: id, label: "Unknown" },
			{ name: "Alias", entryId: id, label: null },
			{ name: "Alias", entryId: id, label: "Retained" },
			{ name: "Alias", entryId: id, label: "Later duplicate" },
		])
		.mockResolvedValueOnce([
			{
				id: "ambiguous",
				targetTable: "tanahpedia_entity",
				targetId: id,
				perekId: 1,
			},
			{ id: "unknown", targetTable: "unregistered", targetId: id },
			{
				id: "chapter",
				targetTable: "tanahpedia_entity",
				targetId: id,
				perekId: 1,
				pasukNumber: null,
			},
		])
		.mockResolvedValueOnce([
			{
				id: "ambiguous",
				targetTable: "tanahpedia_entity",
				targetId: id,
				sourceText: "Other source",
			},
		]);
	const targets = await specialContributionTargets(conn);
	expect(targets.map((target) => target.id)).toEqual([id, "chapter"]);
	expect(targets[0].after).toEqual({
		name: "Alias",
		targets: [{ entryId: id, label: "Retained" }],
	});
	expect(targets[1].label).toBe("1 / ");
});
it("handles missing chapter references and refuses unknown reference contracts", async () => {
	await expect(loadContributionReference(conn, "perek", 1)).resolves.toBeNull();
	await expect(loadContributionReference(conn, "unknown", id)).rejects.toThrow(
		"Missing reference contract",
	);
	await expect(validateScriptureVerse(conn, 1, null)).resolves.toBeUndefined();
});
it("loads chapter bounds in one read for selected citation rows only", async () => {
	const change: ReviewedChange = {
		kind: "source_reference",
		targetId: id,
		labels: {},
		before: { perekId: 2, pasukNumber: 20 },
		after: { perekId: 1, pasukNumber: 30 },
	};
	const reviewed: ReviewedChange[] = [
		change,
		{ ...change, kind: "entity_source" },
		{ ...change, kind: "place" },
		{ ...change, before: { perekId: 3, pasukNumber: 30 } },
	];
	await expect(
		loadDismissalVerseCounts(conn, reviewed, [
			{ kind: "change", changeIndex: 0 },
			{ kind: "property", changeIndex: 2, property: "modernName" },
			{ kind: "property", changeIndex: 3, property: "perekId" },
			{ kind: "property", changeIndex: 4, property: "perekId" },
		]),
	).resolves.toEqual(new Map());
	expect(mocks.query).not.toHaveBeenCalled();

	mocks.query.mockResolvedValue([
		{ id: 1, count: 31 },
		{ id: 2, count: 25 },
	]);
	await expect(
		loadDismissalVerseCounts(conn, reviewed, [
			{ kind: "property", changeIndex: 0, property: "perekId" },
			{ kind: "property", changeIndex: 1, property: "pasukNumber" },
		]),
	).resolves.toEqual(
		new Map([
			[1, 31],
			[2, 25],
		]),
	);
	expect(mocks.query).toHaveBeenCalledExactlyOnceWith(
		conn,
		expect.stringContaining("FROM tanah_perek"),
		["[2,1]"],
	);
	expect(mocks.execute).not.toHaveBeenCalled();
});

it("rejects absent referenced people and missing canonical lookup values before writing", async () => {
	await expect(
		structuredReferenceLabels(conn, "person_birth_date", { personId: id }),
	).rejects.toThrow("does not exist");
	mocks.one
		.mockResolvedValueOnce({ id, name: "Person" })
		.mockResolvedValueOnce(null);
	await expect(
		applyContributionRecord(
			conn,
			reviewed("person_name", null, {
				personId: id,
				name: "Name",
				nameType: "ADDITIONAL",
				altGroupId: null,
			}),
		),
	).rejects.toThrow("Missing canonical lookup value");
	expect(mocks.execute).not.toHaveBeenCalled();
});
it("refuses insertion through an operation whose contract permits existing rows only", async () => {
	await expect(
		applyContributionRecord(
			conn,
			reviewed("saying_date", null, { sayingDate: 57840101 }),
		),
	).rejects.toThrow("An existing target is required");
	expect(mocks.execute).not.toHaveBeenCalled();
});

it.each([
	{ tableName: "users; DROP TABLE users", columnName: "owner_id" },
	{ tableName: "tanahpedia_fact", columnName: "id` OR 1=1" },
])(
	"refuses unsafe dependent-schema identifiers before issuing dynamic SQL: %j",
	async (key) => {
		mocks.query.mockResolvedValue([key]);
		await expect(
			assertNoContributionDependents(conn, "tanahpedia_entity", id),
		).rejects.toThrow("Unsupported dependent table");
		expect(mocks.one).not.toHaveBeenCalled();
		expect(mocks.execute).not.toHaveBeenCalled();
	},
);

it.each([
	["unknown", null, { name: "value" }, "Unsupported structured operation"],
	["entry_title", { title: "Before" }, null, "An entry title is required"],
	[
		"entry_title",
		{ title: "Before" },
		{ title: 42 },
		"An entry title is required",
	],
	["king_role", { personId: "before" }, { personId: "after" }, "owner"],
])(
	"rejects invalid %s operations before writes",
	async (kind, before, after, message) => {
		await expect(
			applyContributionRecord(conn, reviewed(String(kind), before, after)),
		).rejects.toThrow(String(message));
		expect(mocks.execute).not.toHaveBeenCalled();
	},
);

it.each([
	[null, null, "Missing alias name"],
	[
		{ name: "old", targets: [] },
		{ name: "new", targets: [] },
		"separate alias",
	],
])(
	"refuses ambiguous alias mutations before deleting routes",
	async (before, after, message) => {
		await expect(
			applyAliasMapping(conn, reviewed("alias_mapping", before, after)),
		).rejects.toThrow(String(message));
		expect(mocks.execute).not.toHaveBeenCalled();
	},
);

it("requires manual repair for IDs shared by both citation tables", async () => {
	mocks.one.mockResolvedValue({
		targetTable: "tanahpedia_entity",
		targetId: id,
	});
	await expect(readSourceReference(conn, id)).rejects.toThrow(
		"Ambiguous source ID",
	);
});

it("refuses unsupported source targets and reads a missing citation as absent", async () => {
	mocks.one.mockResolvedValueOnce({
		targetTable: "unregistered_table",
		targetId: id,
	});
	await expect(readSourceReference(conn, id)).rejects.toThrow(
		"Unsupported existing source attachment target",
	);
	await expect(readSourceReference(conn, id)).resolves.toBeNull();
});

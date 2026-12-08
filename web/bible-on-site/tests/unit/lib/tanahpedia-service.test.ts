jest.mock("../../../src/lib/api-client", () => ({
	query: jest.fn(),
}));

import { query } from "../../../src/lib/api-client";
import {
	ENTITY_TYPES,
	get3DModelById,
	get3DModels,
	get3DModelsForEntities,
	getAllEntityTypeParams,
	getAllEntrySummaries,
	getAllEntrySynonymNames,
	getAllEntryUniqueNames,
	getAnimalsByClassification,
	getCategoryCounts,
	getCategoryHomepage,
	getEntitiesWithEntries,
	getEntitiesWithEntriesByRole,
	getEntityImagesForEntry,
	getEntityTypeEntrySummaries,
	getEntries,
	getEntriesByEntityType,
	getEntriesBySynonym,
	getEntryByUniqueName,
	getEntryImages,
	getEntryOccurrences,
	getPersonFamilySummary,
	getPersonPlaceFacts,
	getPersonPreviewFacts,
	getPersonRoles,
	getPlaceIdentifications,
	getPlaceMapMarkers,
	getPlaceMapMarkersForEntry,
	getRecentEntries,
	getRecentEntrySummaries,
} from "../../../src/lib/tanahpedia/service";

const mockQuery = query as jest.MockedFunction<typeof query>;

describe("tanahpedia service", () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	it("queries entries with default and explicit pagination", async () => {
		mockQuery.mockResolvedValueOnce([{ id: "entry-1", title: "אברהם" }]);

		await expect(getEntries()).resolves.toEqual([
			{ id: "entry-1", title: "אברהם" },
		]);
		expect(mockQuery).toHaveBeenLastCalledWith(expect.any(String), ["50", "0"]);

		mockQuery.mockResolvedValueOnce([]);
		await expect(getEntries(5, 10)).resolves.toEqual([]);
		expect(mockQuery).toHaveBeenLastCalledWith(expect.any(String), ["5", "10"]);
	});

	it("returns an entry with linked entities by unique name", async () => {
		mockQuery
			.mockResolvedValueOnce([
				{
					id: "entry-abraham",
					uniqueName: "אברהם",
					title: "אברהם",
					content: "content",
					createdAt: "2026-01-01",
					updatedAt: "2026-01-02",
				},
			])
			// Stored reading metric (#2607) — queried between entry and entities.
			.mockResolvedValueOnce([{ word_count: 181, estimated_seconds: 50 }])
			.mockResolvedValueOnce([
				{
					id: "link-1",
					entryId: "entry-abraham",
					entityId: "entity-abraham",
					entityType: "PERSON",
					entityName: "אברהם",
				},
			]);

		await expect(getEntryByUniqueName("אברהם")).resolves.toMatchObject({
			id: "entry-abraham",
			metric: { wordCount: 181, estimatedSeconds: 50 },
			entities: [
				{
					entryId: "entry-abraham",
					entityName: "אברהם",
					entityType: "PERSON",
				},
			],
		});
	});

	it("keeps the entry when the optional metric read fails", async () => {
		mockQuery
			.mockResolvedValueOnce([
				{
					id: "entry-abraham",
					uniqueName: "אברהם",
					title: "אברהם",
					content: "content",
					createdAt: "2026-01-01",
					updatedAt: "2026-01-02",
				},
			])
			// Metric query rejects — the entry must still load, badge-less.
			.mockRejectedValueOnce(new Error("metric timeout"))
			.mockResolvedValueOnce([]);

		const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
		try {
			const entry = await getEntryByUniqueName("אברהם");

			expect(entry).not.toBeNull();
			expect(entry).not.toHaveProperty("metric");
			expect(warn).toHaveBeenCalledTimes(1);
			expect(warn).toHaveBeenCalledWith(
				"Reading metric read failed; continuing without estimates:",
				"entry entry-abraham",
				"metric timeout",
			);
		} finally {
			warn.mockRestore();
		}
	});

	it("returns null when a unique entry name is not found", async () => {
		mockQuery.mockResolvedValueOnce([]);

		await expect(getEntryByUniqueName("missing")).resolves.toBeNull();
		expect(mockQuery).toHaveBeenCalledTimes(1);
	});

	it("queries entries by entity type", async () => {
		mockQuery.mockResolvedValueOnce([{ id: "entry-place", title: "ירושלים" }]);

		await expect(getEntriesByEntityType("PLACE")).resolves.toEqual([
			{ id: "entry-place", title: "ירושלים" },
		]);
		expect(mockQuery).toHaveBeenCalledWith(
			expect.stringContaining("WHERE e.entity_type = ?"),
			["PLACE"],
		);
	});

	it("returns null when an entity has no person row", async () => {
		mockQuery.mockResolvedValueOnce([]);

		await expect(
			getPersonFamilySummary("entity-x", "פלוני"),
		).resolves.toBeNull();
		expect(mockQuery).toHaveBeenCalledTimes(1);
	});

	it("groups entities with their linked entries", async () => {
		mockQuery.mockResolvedValueOnce([
			{
				entityId: "entity-place-1",
				entityName: "ירושלים",
				entryId: "entry-jerusalem",
				entryUniqueName: "ירושלים",
				entryTitle: "ירושלים",
			},
			{
				entityId: "entity-place-1",
				entityName: "ירושלים",
				entryId: "entry-zion",
				entryUniqueName: "ציון",
				entryTitle: "ציון",
			},
			{
				entityId: "entity-place-2",
				entityName: "בית אל",
				entryId: null,
				entryUniqueName: null,
				entryTitle: null,
			},
		]);

		await expect(getEntitiesWithEntries("PLACE")).resolves.toEqual([
			{
				entityType: "PLACE",
				entityId: "entity-place-1",
				entityName: "ירושלים",
				linkedEntries: [
					{
						id: "entry-jerusalem",
						uniqueName: "ירושלים",
						title: "ירושלים",
					},
					{
						id: "entry-zion",
						uniqueName: "ציון",
						title: "ציון",
					},
				],
			},
			{
				entityType: "PLACE",
				entityId: "entity-place-2",
				entityName: "בית אל",
				linkedEntries: [],
			},
		]);
		expect(mockQuery).toHaveBeenCalledWith(
			expect.stringContaining("WHERE e.entity_type = ?"),
			["PLACE"],
		);
	});

	it.each([
		["PROPHET" as const, "tanahpedia_person_role_prophet"],
		["KING" as const, "tanahpedia_person_role_king"],
	])("groups person entities by %s role", async (role, roleTable) => {
		mockQuery.mockResolvedValueOnce([
			{
				entityId: "entity-person",
				entityName: "משה",
				entryId: "entry-moses",
				entryUniqueName: "משה",
				entryTitle: "משה",
			},
		]);

		await expect(getEntitiesWithEntriesByRole(role)).resolves.toEqual([
			{
				entityType: "PERSON",
				entityId: "entity-person",
				entityName: "משה",
				linkedEntries: [
					{
						id: "entry-moses",
						uniqueName: "משה",
						title: "משה",
					},
				],
			},
		]);
		expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining(roleTable));
	});

	it("merges duplicate person role rows and skips incomplete linked entries", async () => {
		mockQuery.mockResolvedValueOnce([
			{
				entityId: "entity-person",
				entityName: "Moses",
				entryId: "entry-moses",
				entryUniqueName: "moses",
				entryTitle: "Moses",
			},
			{
				entityId: "entity-person",
				entityName: "Moses",
				entryId: null,
				entryUniqueName: null,
				entryTitle: null,
			},
			{
				entityId: "entity-person",
				entityName: "Moses",
				entryId: "entry-moshe",
				entryUniqueName: "moshe",
				entryTitle: "Moshe",
			},
		]);

		await expect(getEntitiesWithEntriesByRole("PROPHET")).resolves.toEqual([
			{
				entityType: "PERSON",
				entityId: "entity-person",
				entityName: "Moses",
				linkedEntries: [
					{ id: "entry-moses", uniqueName: "moses", title: "Moses" },
					{ id: "entry-moshe", uniqueName: "moshe", title: "Moshe" },
				],
			},
		]);
	});

	it.each([
		["kind" as const, "BEHEMA", "tanahpedia_animal_kind", "kind"],
		["purity" as const, "TAHOR", "tanahpedia_animal_purity", "purity"],
	])(
		"groups animal entities by %s classification",
		async (classType, value, table, column) => {
			mockQuery.mockResolvedValueOnce([
				{
					entityId: "entity-animal",
					entityName: "שור",
					entryId: "entry-ox",
					entryUniqueName: "שור",
					entryTitle: "שור",
				},
				{
					entityId: "entity-animal-empty",
					entityName: "ראם",
					entryId: null,
					entryUniqueName: null,
					entryTitle: null,
				},
			]);

			await expect(
				getAnimalsByClassification(classType, value),
			).resolves.toEqual([
				{
					entityType: "ANIMAL",
					entityId: "entity-animal",
					entityName: "שור",
					linkedEntries: [{ id: "entry-ox", uniqueName: "שור", title: "שור" }],
				},
				{
					entityType: "ANIMAL",
					entityId: "entity-animal-empty",
					entityName: "ראם",
					linkedEntries: [],
				},
			]);
			expect(mockQuery).toHaveBeenCalledWith(
				expect.stringContaining(`FROM ${table} ac`),
				[value],
			);
			expect(mockQuery).toHaveBeenCalledWith(
				expect.stringContaining(`WHERE ac.${column} = ?`),
				[value],
			);
		},
	);

	it("merges duplicate animal classification rows", async () => {
		mockQuery.mockResolvedValueOnce([
			{
				entityId: "entity-animal",
				entityName: "Ox",
				entryId: "entry-ox",
				entryUniqueName: "ox",
				entryTitle: "Ox",
			},
			{
				entityId: "entity-animal",
				entityName: "Ox",
				entryId: "entry-shor",
				entryUniqueName: "shor",
				entryTitle: "Shor",
			},
		]);

		await expect(getAnimalsByClassification("kind", "BEHEMA")).resolves.toEqual(
			[
				{
					entityType: "ANIMAL",
					entityId: "entity-animal",
					entityName: "Ox",
					linkedEntries: [
						{ id: "entry-ox", uniqueName: "ox", title: "Ox" },
						{ id: "entry-shor", uniqueName: "shor", title: "Shor" },
					],
				},
			],
		);
	});

	it("parses category homepage JSON config and returns null for missing rows", async () => {
		mockQuery
			.mockResolvedValueOnce([
				{
					id: "homepage-place",
					entityType: "PLACE",
					layoutType: "featured",
					config: '{"featured":["ירושלים"]}',
					content: "content",
					updatedAt: "2026-01-01",
				},
			])
			.mockResolvedValueOnce([]);

		await expect(getCategoryHomepage("PLACE")).resolves.toMatchObject({
			id: "homepage-place",
			config: { featured: ["ירושלים"] },
		});
		await expect(getCategoryHomepage("EVENT")).resolves.toBeNull();
	});

	it("returns category homepage object config as-is", async () => {
		mockQuery.mockResolvedValueOnce([
			{
				id: "homepage-person",
				entityType: "PERSON",
				layoutType: "standard",
				config: { hero: "משה" },
				content: "content",
				updatedAt: "2026-01-01",
			},
		]);

		await expect(getCategoryHomepage("PERSON")).resolves.toMatchObject({
			config: { hero: "משה" },
		});
	});

	it("queries 3D models and place identifications", async () => {
		mockQuery
			.mockResolvedValueOnce([{ id: "model-1", entityId: "entity-tool" }])
			.mockResolvedValueOnce([
				{ id: "place-identification-1", placeName: "שילה", polygon: null },
			]);

		await expect(get3DModels("entity-tool")).resolves.toEqual([
			{ id: "model-1", entityId: "entity-tool" },
		]);
		expect(mockQuery).toHaveBeenLastCalledWith(expect.any(String), [
			"entity-tool",
		]);

		await expect(getPlaceIdentifications()).resolves.toEqual([
			{ id: "place-identification-1", placeName: "שילה", polygon: null },
		]);
	});

	it("batch-reads 3D models in the caller's entity order", async () => {
		await expect(get3DModelsForEntities([])).resolves.toEqual([]);
		expect(mockQuery).not.toHaveBeenCalled();

		mockQuery.mockResolvedValueOnce([
			{ id: "model-b", entityId: "entity-b" },
			{ id: "model-a", entityId: "entity-a" },
		]);

		await expect(
			get3DModelsForEntities(["entity-a", "entity-b"]),
		).resolves.toEqual([
			{ id: "model-a", entityId: "entity-a" },
			{ id: "model-b", entityId: "entity-b" },
		]);
		expect(mockQuery).toHaveBeenCalledWith(
			expect.stringContaining("entity_id IN (?, ?)"),
			["entity-a", "entity-b"],
		);
	});

	it("returns one 3D model by id or null when absent", async () => {
		mockQuery
			.mockResolvedValueOnce([{ id: "model-1", entityId: "entity-tool" }])
			.mockResolvedValueOnce([]);

		await expect(get3DModelById("model-1")).resolves.toEqual({
			id: "model-1",
			entityId: "entity-tool",
		});
		expect(mockQuery).toHaveBeenLastCalledWith(expect.any(String), ["model-1"]);
		await expect(get3DModelById("missing")).resolves.toBeNull();
		expect(mockQuery).toHaveBeenLastCalledWith(expect.any(String), ["missing"]);
	});

	it("reads canonical person roles while undeployed role tables degrade independently", async () => {
		mockQuery.mockImplementation((sql: string) => {
			if (sql.includes("FROM tanahpedia_person ")) {
				return Promise.resolve([{ personId: "person-1" }]);
			}
			if (sql.includes("tanahpedia_person_role_commentator")) {
				return Promise.reject({ code: "ER_NO_SUCH_TABLE" });
			}
			if (sql.includes("tanahpedia_person_role_prophet")) {
				return Promise.resolve([{ one: 1 }]);
			}
			if (sql.includes("tanahpedia_person_role_king")) {
				return Promise.resolve([]);
			}
			return Promise.resolve([]);
		});

		await expect(getPersonRoles("entity-person")).resolves.toEqual(["PROPHET"]);
	});

	it("reads all deployed roles in a single union round trip", async () => {
		mockQuery.mockImplementation((sql: string) => {
			if (sql.includes("FROM tanahpedia_person ")) {
				return Promise.resolve([{ personId: "person-1" }]);
			}
			if (sql.includes("UNION ALL")) {
				return Promise.resolve([{ role: "KING" }, { role: "PROPHET" }]);
			}
			return Promise.resolve([]);
		});

		await expect(getPersonRoles("entity-person")).resolves.toEqual([
			"KING",
			"PROPHET",
		]);
		expect(
			mockQuery.mock.calls.filter(([sql]) => String(sql).includes("role_")),
		).toHaveLength(1);
	});

	it("returns no person roles without a person row and rethrows real role failures", async () => {
		mockQuery.mockResolvedValueOnce([]);
		await expect(getPersonRoles("entity-missing")).resolves.toEqual([]);
		expect(mockQuery).toHaveBeenCalledTimes(1);

		mockQuery.mockImplementation((sql: string) => {
			if (sql.includes("FROM tanahpedia_person ")) {
				return Promise.resolve([{ personId: "person-1" }]);
			}
			if (sql.includes("tanahpedia_person_role_prophet")) {
				return Promise.reject(new Error("connection lost"));
			}
			return Promise.resolve([]);
		});
		await expect(getPersonRoles("entity-person")).rejects.toThrow(
			"connection lost",
		);
	});

	it("serves pin-only markers while the polygon column is undeployed", async () => {
		mockQuery
			.mockRejectedValueOnce({ code: "ER_BAD_FIELD_ERROR", errno: 1054 })
			.mockResolvedValueOnce([
				{
					placeId: "place-pin",
					placeName: "שילה",
					modernName: null,
					latitude: 32.05,
					longitude: 35.29,
					polygon: null,
					entryUniqueName: "שילה",
				},
			]);
		const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
		try {
			await expect(getPlaceMapMarkers()).resolves.toEqual([
				{
					placeId: "place-pin",
					placeName: "שילה",
					modernName: null,
					polygon: null,
					lat: 32.05,
					lng: 35.29,
					entryUniqueName: "שילה",
				},
			]);
			expect(mockQuery).toHaveBeenCalledTimes(2);
			expect(mockQuery.mock.calls[1][0]).not.toContain("pi.polygon");
			expect(mockQuery.mock.calls[1][0]).not.toContain(
				"OR pi.polygon IS NOT NULL",
			);
		} finally {
			warn.mockRestore();
		}
	});

	it("does not swallow unrelated place marker query failures", async () => {
		const failure = new Error("connection refused");
		mockQuery.mockRejectedValueOnce(failure);
		await expect(getPlaceMapMarkers()).rejects.toBe(failure);
		expect(mockQuery).toHaveBeenCalledTimes(1);
	});

	it("maps valid place markers and skips invalid coordinates", async () => {
		mockQuery.mockResolvedValueOnce([
			{
				placeId: "place-1",
				placeName: "ירושלים",
				modernName: "Jerusalem",
				latitude: "31.778",
				longitude: 35.235,
				polygon: null,
				entryUniqueName: "ירושלים",
			},
			{
				placeId: "place-2",
				placeName: "לא תקין",
				modernName: null,
				latitude: "north",
				longitude: "35.0",
				polygon: null,
				entryUniqueName: null,
			},
		]);

		await expect(getPlaceMapMarkers()).resolves.toEqual([
			{
				placeId: "place-1",
				placeName: "ירושלים",
				modernName: "Jerusalem",
				lat: 31.778,
				polygon: null,
				lng: 35.235,
				entryUniqueName: "ירושלים",
			},
		]);
	});

	it("keeps polygon-only markers without manufacturing pin coordinates", async () => {
		const polygon = {
			type: "Polygon" as const,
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
		mockQuery.mockResolvedValueOnce([
			{
				placeId: "place-area",
				placeName: "בנימין",
				modernName: null,
				latitude: null,
				longitude: null,
				polygon,
				entryUniqueName: null,
			},
		]);

		await expect(getPlaceMapMarkers()).resolves.toEqual([
			{
				placeId: "place-area",
				placeName: "בנימין",
				modernName: null,
				polygon,
				lat: null,
				lng: null,
				entryUniqueName: null,
			},
		]);
	});

	it("canonicalizes trusted stored polygon structure without rechecking topology", async () => {
		const coordinates = [
			[
				[35.2, 31.7],
				[35.4, 31.9],
				[35.2, 31.9],
				[35.4, 31.7],
				[35.2, 31.7],
			],
		];
		mockQuery.mockResolvedValueOnce([
			{
				placeId: "place-area",
				placeName: "בנימין",
				modernName: null,
				latitude: null,
				longitude: null,
				polygon: { type: "Polygon", coordinates, unexpected: true },
				entryUniqueName: null,
			},
		]);

		await expect(getPlaceMapMarkers()).resolves.toEqual([
			{
				placeId: "place-area",
				placeName: "בנימין",
				modernName: null,
				polygon: { type: "Polygon", coordinates },
				lat: null,
				lng: null,
				entryUniqueName: null,
			},
		]);
	});

	it("maps place markers linked to one entry", async () => {
		mockQuery.mockResolvedValueOnce([
			{
				placeId: "place-entry-1",
				placeName: "בית אל",
				modernName: null,
				latitude: "31.93",
				longitude: "35.22",
				polygon: {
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
				},
				entryUniqueName: "יעקב",
			},
			{
				placeId: "place-entry-2",
				placeName: "לא תקין",
				modernName: null,
				latitude: null,
				longitude: "35.22",
				polygon: null,
				entryUniqueName: "יעקב",
			},
		]);

		await expect(getPlaceMapMarkersForEntry("entry-jacob")).resolves.toEqual([
			{
				placeId: "place-entry-1",
				placeName: "בית אל",
				modernName: null,
				polygon: {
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
				},
				lat: 31.93,
				lng: 35.22,
				entryUniqueName: "יעקב",
			},
		]);
		expect(mockQuery).toHaveBeenCalledWith(expect.any(String), ["entry-jacob"]);
	});

	it("combines category counts and falls back to place row count", async () => {
		mockQuery
			.mockResolvedValueOnce([
				{ entityType: "PERSON", cnt: "7" },
				{ entityType: "PLACE", cnt: 0 },
			])
			.mockResolvedValueOnce([
				{ role: "PROPHET", cnt: "3" },
				{ role: "KING", cnt: 2 },
			])
			.mockResolvedValueOnce([{ role: "TANAH_COMMENTATOR", cnt: "1" }])
			.mockResolvedValueOnce([
				{ cat: "BEHEMA", cnt: "4" },
				{ cat: "TAHOR", cnt: 5 },
			])
			.mockResolvedValueOnce([{ c: "6" }]);

		await expect(getCategoryCounts()).resolves.toMatchObject({
			PERSON: 7,
			PLACE: 6,
			PROPHET: 3,
			KING: 2,
			BEHEMA: 4,
			TAHOR: 5,
			EVENT: 0,
		});
	});

	it("keeps linked place counts when they already exist", async () => {
		mockQuery
			.mockResolvedValueOnce([{ entityType: "PLACE", cnt: "9" }])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ c: "6" }]);

		await expect(getCategoryCounts()).resolves.toMatchObject({ PLACE: 9 });
	});

	it("leaves place counts at zero when no fallback place count row exists", async () => {
		mockQuery
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([]);

		await expect(getCategoryCounts()).resolves.toMatchObject({ PLACE: 0 });
	});

	it("queries recent entries and all unique names", async () => {
		mockQuery
			.mockResolvedValueOnce([{ id: "entry-recent", title: "recent" }])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ uniqueName: "אברהם" }, { uniqueName: "שרה" }]);

		await expect(getRecentEntries(2)).resolves.toEqual([
			{ id: "entry-recent", title: "recent" },
		]);
		expect(mockQuery).toHaveBeenLastCalledWith(expect.any(String), ["2"]);
		await expect(getRecentEntries()).resolves.toEqual([]);
		expect(mockQuery).toHaveBeenLastCalledWith(expect.any(String), ["10"]);

		await expect(getAllEntryUniqueNames()).resolves.toEqual(["אברהם", "שרה"]);
	});

	it("queries recent entry summaries without the content body", async () => {
		mockQuery.mockResolvedValueOnce([
			{ id: "entry-recent", uniqueName: "entry-recent", title: "recent" },
		]);

		await expect(getRecentEntrySummaries(3)).resolves.toEqual([
			{ id: "entry-recent", uniqueName: "entry-recent", title: "recent" },
		]);
		expect(mockQuery).toHaveBeenCalledWith(
			expect.stringContaining(
				"FROM tanahpedia_entry ORDER BY updated_at DESC LIMIT ?",
			),
			["3"],
		);
		expect(mockQuery.mock.calls[0][0]).not.toContain("content");

		mockQuery.mockResolvedValueOnce([]);
		await expect(getRecentEntrySummaries()).resolves.toEqual([]);
		expect(mockQuery).toHaveBeenLastCalledWith(expect.any(String), ["10"]);
	});

	it("queries entity-type entry summaries without the content body", async () => {
		mockQuery.mockResolvedValueOnce([
			{ id: "entry-place", uniqueName: "ירושלים", title: "ירושלים" },
		]);

		await expect(getEntityTypeEntrySummaries("PLACE")).resolves.toEqual([
			{ id: "entry-place", uniqueName: "ירושלים", title: "ירושלים" },
		]);
		expect(mockQuery).toHaveBeenCalledWith(
			expect.stringContaining("WHERE e.entity_type = ?"),
			["PLACE"],
		);
		expect(mockQuery.mock.calls[0][0]).not.toContain(" content");
	});

	it("queries all entry summaries ordered by title", async () => {
		mockQuery.mockResolvedValueOnce([
			{ id: "entry-1", uniqueName: "אברהם", title: "אברהם" },
		]);

		await expect(getAllEntrySummaries(500, 0)).resolves.toEqual([
			{ id: "entry-1", uniqueName: "אברהם", title: "אברהם" },
		]);
		expect(mockQuery).toHaveBeenCalledWith(expect.any(String), ["500", "0"]);
		expect(mockQuery.mock.calls[0][0]).not.toContain(" content");

		mockQuery.mockResolvedValueOnce([]);
		await expect(getAllEntrySummaries()).resolves.toEqual([]);
		expect(mockQuery).toHaveBeenLastCalledWith(expect.any(String), ["50", "0"]);
	});

	it("queries distinct synonym names that are not canonical entry names", async () => {
		mockQuery.mockResolvedValueOnce([{ name: "משה" }, { name: "ישראל" }]);

		await expect(getAllEntrySynonymNames()).resolves.toEqual(["משה", "ישראל"]);
		expect(mockQuery).toHaveBeenCalledWith(
			expect.stringContaining("SELECT DISTINCT s.name"),
		);
	});

	it("deduplicates synonym targets while preserving disambiguation labels", async () => {
		mockQuery.mockResolvedValueOnce([
			{
				entryId: "entry-1",
				uniqueName: "יעקב-אבינו",
				title: "יעקב אבינו",
				label: null,
			},
			{
				entryId: "entry-1",
				uniqueName: "יעקב-אבינו",
				title: "יעקב אבינו",
				label: "אבי האומה",
			},
			{
				entryId: "entry-2",
				uniqueName: "יעקב-אחר",
				title: "יעקב אחר",
				label: null,
			},
			{
				entryId: "entry-1",
				uniqueName: "יעקב-אבינו",
				title: "יעקב אבינו",
				label: null,
			},
		]);

		await expect(getEntriesBySynonym("יעקב")).resolves.toEqual([
			expect.objectContaining({ entryId: "entry-1", label: "אבי האומה" }),
			expect.objectContaining({ entryId: "entry-2", label: null }),
		]);
		expect(mockQuery).toHaveBeenCalledWith(expect.any(String), [
			"יעקב",
			"יעקב",
		]);
	});

	it("normalizes invalid focal birth dates when family rows exist", async () => {
		mockQuery
			.mockResolvedValueOnce([{ personId: "person-focal" }])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([
				{
					altGroupId: null,
					parentRole: "FATHER",
					relationshipType: "BIOLOGICAL",
					sourceCitation: null,
					relatedPersonId: "person-parent",
					relatedEntityId: "entity-parent",
					displayName: "אב",
					entryUniqueName: null,
					entryTitle: null,
					relatedSex: null,
				},
			])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ focalBirthDate: "not-a-date" }]);

		await expect(
			getPersonFamilySummary("entity-focal", "מוקד"),
		).resolves.toMatchObject({
			focalBirthYyyymmdd: null,
			parents: [
				expect.objectContaining({
					related: expect.objectContaining({ displayName: "אב" }),
				}),
			],
		});
	});

	it("returns lowercase entity type params", async () => {
		await expect(getAllEntityTypeParams()).resolves.toEqual(
			ENTITY_TYPES.map((entityType) => ({
				entityType: entityType.toLowerCase(),
			})),
		);
	});

	it("loads occurrences through all entities attached to an entry", async () => {
		const occurrences = [
			{ perekId: 197, pasukNumber: 1, segmentStart: 5, segmentEnd: 5 },
			{ perekId: 197, pasukNumber: 1, segmentStart: 9, segmentEnd: 9 },
		];
		mockQuery.mockResolvedValueOnce(occurrences);
		await expect(getEntryOccurrences("entry-id")).resolves.toEqual(occurrences);
		expect(mockQuery).toHaveBeenCalledWith(
			expect.stringContaining("ee.entry_id = ?"),
			["entry-id"],
		);
		expect(mockQuery.mock.calls[0][0]).toContain("SELECT DISTINCT");
		expect(mockQuery.mock.calls[0][0]).not.toContain("entity_type");
	});

	it("returns null when a person has no family rows", async () => {
		mockQuery
			.mockResolvedValueOnce([{ personId: "person-lone" }])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ focalBirthDate: "" }]);

		await expect(
			getPersonFamilySummary("entity-lone", "יחיד"),
		).resolves.toBeNull();
	});

	it("maps family rows with sex, co-parent, sibling chronology, and focal birth", async () => {
		mockQuery
			.mockResolvedValueOnce([{ personId: "person-focal" }])
			.mockResolvedValueOnce([{ sex: "MALE" }])
			.mockResolvedValueOnce([
				{
					altGroupId: null,
					parentRole: "FATHER",
					relationshipType: "BIOLOGICAL",
					sourceCitation: "בראשית כח",
					relatedPersonId: "p-father",
					relatedEntityId: "e-father",
					displayName: "יצחק",
					entryUniqueName: "יצחק",
					entryTitle: "יצחק",
					relatedSex: "MALE",
				},
			])
			.mockResolvedValueOnce([
				{
					altGroupId: null,
					parentRole: "FATHER",
					relationshipType: "BIOLOGICAL",
					sourceCitation: "בראשית לה כב",
					relatedPersonId: "p-reuven",
					relatedEntityId: "e-reuven",
					displayName: "ראובן",
					entryUniqueName: "ראובן",
					entryTitle: "ראובן",
					relatedSex: "MALE",
					coParentEntityId: null,
					coParentDisplayName: null,
					coParentUnionOrder: null,
				},
				{
					altGroupId: null,
					parentRole: "FATHER",
					relationshipType: "BIOLOGICAL",
					sourceCitation: "duplicate without co-parent",
					relatedPersonId: "p-yosef",
					relatedEntityId: "e-yosef",
					displayName: "יוסף",
					entryUniqueName: "יוסף",
					entryTitle: "יוסף",
					relatedSex: "MALE",
					coParentEntityId: null,
					coParentDisplayName: null,
					coParentUnionOrder: null,
				},
				{
					altGroupId: null,
					parentRole: "FATHER",
					relationshipType: "BIOLOGICAL",
					sourceCitation: "בראשית לה כד",
					birthOrder: 12,
					relatedPersonId: "p-yosef",
					relatedEntityId: "e-yosef",
					displayName: "יוסף",
					entryUniqueName: "יוסף",
					entryTitle: "יוסף",
					relatedSex: "MALE",
					coParentEntityId: "e-rachel",
					coParentDisplayName: "רחל",
					coParentUnionOrder: "2",
				},
				{
					altGroupId: null,
					parentRole: "FATHER",
					relationshipType: "BIOLOGICAL",
					sourceCitation: "duplicate after co-parent",
					relatedPersonId: "p-yosef",
					relatedEntityId: "e-yosef",
					displayName: "Yosef",
					entryUniqueName: "yosef",
					entryTitle: "Yosef",
					relatedSex: "MALE",
					coParentEntityId: null,
					coParentDisplayName: null,
					coParentUnionOrder: null,
				},
			])
			.mockResolvedValueOnce([
				{
					altGroupId: null,
					unionType: "MARRIAGE",
					unionOrder: 2,
					sourceCitation: "בראשית כט",
					unionEndReason: null,
					unionStartDate: "19000101",
					unionEndDate: null,
					relatedPersonId: "p-rachel",
					relatedEntityId: "e-rachel",
					displayName: "רחל",
					entryUniqueName: "רחל",
					entryTitle: "רחל",
					relatedSex: "FEMALE",
				},
			])
			.mockResolvedValueOnce([
				{
					relatedPersonId: "p-esav",
					relatedEntityId: "e-esav",
					displayName: "עשו",
					entryUniqueName: "עשו",
					entryTitle: "עשו",
					relatedSex: "MALE",
					relatedBirthDate: "18000101",
					siblingSourceCitation: null,
				},
				{
					relatedPersonId: "p-esav",
					relatedEntityId: "e-esav",
					displayName: "עשו",
					entryUniqueName: "עשו",
					entryTitle: "עשו",
					relatedSex: "MALE",
					relatedBirthDate: "18000101",
					siblingSourceCitation: "בראשית כה",
				},
				{
					relatedPersonId: "p-esav",
					relatedEntityId: "e-esav",
					displayName: "Esav",
					entryUniqueName: "esav",
					entryTitle: "Esav",
					relatedSex: "MALE",
					relatedBirthDate: "18000101",
					siblingSourceCitation: "later duplicate",
				},
				{
					relatedPersonId: "p-binyamin",
					relatedEntityId: "e-binyamin",
					displayName: "בנימין",
					entryUniqueName: "בנימין",
					entryTitle: "בנימין",
					relatedSex: "MALE",
					relatedBirthDate: null,
					siblingSourceCitation: " ",
				},
				{
					relatedPersonId: "p-dan",
					relatedEntityId: "e-dan",
					displayName: "Dan",
					entryUniqueName: "dan",
					entryTitle: "Dan",
					relatedSex: "MALE",
					relatedBirthDate: "18000103",
					siblingSourceCitation: "source for new sibling",
				},
			])
			.mockResolvedValueOnce([{ focalBirthDate: "18000102" }]);

		const result = await getPersonFamilySummary("entity-jacob", "יעקב");

		expect(result).toMatchObject({
			focalPersonId: "person-focal",
			focalEntityId: "entity-jacob",
			focalDisplayName: "יעקב",
			focalSex: "MALE",
			focalBirthYyyymmdd: 18000102,
		});
		expect(result?.parents[0]).toMatchObject({
			parentRole: "FATHER",
			related: { displayName: "יצחק", sex: "MALE" },
		});
		expect(result?.children).toHaveLength(2);
		expect(
			result?.children.find((c) => c.related.displayName === "יוסף"),
		).toMatchObject({
			coParentEntityId: "e-rachel",
			coParentDisplayName: "רחל",
			coParentUnionOrder: 2,
			birthOrder: 12,
		});
		expect(result?.spouses[0]).toMatchObject({
			unionOrder: 2,
			related: { displayName: "רחל", sex: "FEMALE" },
		});
		expect(result?.siblings).toHaveLength(3);
		expect(result?.siblings).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					displayName: "עשו",
					birthDateYyyymmdd: 18000101,
					sourceCitation: "בראשית כה",
				}),
				expect.objectContaining({
					displayName: "בנימין",
					birthDateYyyymmdd: null,
				}),
				expect.objectContaining({
					displayName: "Dan",
					birthDateYyyymmdd: 18000103,
					sourceCitation: "source for new sibling",
				}),
			]),
		);
	});

	describe("images (#3769)", () => {
		const imageRow = {
			id: "link-1",
			ownerId: "owner-1",
			sortOrder: 0,
			isPrimary: 1,
			imageId: "img-1",
			url: "https://cdn.example.com/a.jpg",
			width: 800,
			height: 600,
			altText: "תיאור",
			caption: "כיתוב",
			creator: "יוצר",
			creditLine: "קרדיט",
			sourceName: "Wikimedia Commons",
			sourceUrl: "https://commons.example.com/f.jpg",
			licenseName: "CC BY-SA 4.0",
			licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
			isPublicDomain: 0,
			modifications: null,
		};

		it("maps entry-scope image rows and reads published assets only", async () => {
			mockQuery.mockResolvedValueOnce([imageRow]);

			const links = await getEntryImages("entry-1");

			expect(links).toHaveLength(1);
			expect(links[0]).toMatchObject({
				ownerKind: "ENTRY",
				ownerId: "owner-1",
				isPrimary: true,
				image: {
					imageId: "img-1",
					altText: "תיאור",
					isPublicDomain: false,
					licenseName: "CC BY-SA 4.0",
				},
			});
			const [sql, params] = mockQuery.mock.calls[0];
			expect(sql).toContain("tanahpedia_entry_image");
			expect(sql).toContain("i.is_public = 1");
			expect(params).toEqual(["entry-1"]);
		});

		it("maps entity-scope rows and joins entry_entity for the entry gallery", async () => {
			mockQuery.mockResolvedValueOnce([
				{ ...imageRow, isPrimary: 0, isPublicDomain: 1 },
			]);

			const entityLinks = await getEntityImagesForEntry("entry-1");
			expect(entityLinks[0]).toMatchObject({
				ownerKind: "ENTITY",
				isPrimary: false,
				image: { isPublicDomain: true },
			});
			const sql = mockQuery.mock.calls[0][0] as string;
			expect(sql).toContain("tanahpedia_entity_image");
			expect(sql).toContain("tanahpedia_entry_entity");
			expect(mockQuery.mock.calls[0][1]).toEqual(["entry-1"]);
		});

		it("reads as empty while the image tables are undeployed, rethrows other errors", async () => {
			mockQuery.mockRejectedValueOnce({ code: "ER_NO_SUCH_TABLE" });
			await expect(getEntryImages("entry-1")).resolves.toEqual([]);

			mockQuery.mockRejectedValueOnce({ errno: 1146 });
			await expect(getEntityImagesForEntry("entry-1")).resolves.toEqual([]);

			mockQuery.mockRejectedValueOnce({ code: "ECONNREFUSED" });
			await expect(getEntryImages("entry-1")).rejects.toMatchObject({
				code: "ECONNREFUSED",
			});
		});

		it("degrades entity images on missing schema and rethrows otherwise", async () => {
			mockQuery.mockRejectedValueOnce({ code: "ER_NO_SUCH_TABLE" });
			await expect(getEntityImagesForEntry("entry-1")).resolves.toEqual([]);

			mockQuery.mockRejectedValueOnce(new Error("connection lost"));
			await expect(getEntityImagesForEntry("entry-1")).rejects.toThrow(
				"connection lost",
			);
		});
	});

	describe("getEntitiesWithEntriesByRole", () => {
		it("reads an empty listing while the role table is undeployed, rethrows other errors", async () => {
			mockQuery.mockRejectedValueOnce({ code: "ER_NO_SUCH_TABLE" });
			await expect(
				getEntitiesWithEntriesByRole("TANAH_COMMENTATOR"),
			).resolves.toEqual([]);

			mockQuery.mockRejectedValueOnce(new Error("connection lost"));
			await expect(
				getEntitiesWithEntriesByRole("TANAH_COMMENTATOR"),
			).rejects.toThrow("connection lost");
		});
	});

	describe("getCategoryCounts role-table degradation", () => {
		it("keeps counting when the commentator table is undeployed, rethrows other errors", async () => {
			mockQuery.mockImplementation((sql: string) => {
				if (String(sql).includes("person_role_commentator")) {
					return Promise.reject({ code: "ER_NO_SUCH_TABLE" });
				}
				if (String(sql).includes("person_role_prophet")) {
					return Promise.resolve([
						{ role: "PROPHET", cnt: 5 },
						{ role: "KING", cnt: 3 },
					]);
				}
				return Promise.resolve([]);
			});
			await expect(getCategoryCounts()).resolves.toMatchObject({
				PROPHET: 5,
				KING: 3,
				TANAH_COMMENTATOR: 0,
			});

			mockQuery.mockImplementation((sql: string) =>
				String(sql).includes("person_role_commentator")
					? Promise.reject(new Error("connection lost"))
					: Promise.resolve([]),
			);
			await expect(getCategoryCounts()).rejects.toThrow("connection lost");
		});
	});

	describe("getPersonPlaceFacts", () => {
		it("returns null when the entity has no person row", async () => {
			mockQuery.mockResolvedValueOnce([]);

			await expect(getPersonPlaceFacts("entity-x")).resolves.toBeNull();
			expect(mockQuery).toHaveBeenCalledTimes(1);
		});

		it("resolves linked places to their first entry and keeps free text", async () => {
			mockQuery
				.mockResolvedValueOnce([{ personId: "person-1" }])
				.mockResolvedValueOnce([
					{
						fact: "birth",
						placeName: null,
						placeText: " דבינסק ",
						entryUniqueName: null,
					},
					{
						fact: "activity",
						placeName: "ירושלים",
						placeText: null,
						entryUniqueName: "ירושלים",
					},
					{
						fact: "activity",
						placeName: null,
						placeText: "שושן הבירה",
						entryUniqueName: null,
					},
					{
						fact: "death",
						placeName: "טבריה",
						placeText: null,
						entryUniqueName: "טבריה",
					},
				]);

			await expect(getPersonPlaceFacts("entity-1")).resolves.toEqual({
				birth: { label: "דבינסק", entryUniqueName: null },
				activity: [
					{ label: "ירושלים", entryUniqueName: "ירושלים" },
					{ label: "שושן הבירה", entryUniqueName: null },
				],
				death: { label: "טבריה", entryUniqueName: "טבריה" },
			});
		});

		it("returns null when the person has no place facts", async () => {
			mockQuery
				.mockResolvedValueOnce([{ personId: "person-1" }])
				.mockResolvedValueOnce([]);

			await expect(getPersonPlaceFacts("entity-1")).resolves.toBeNull();
		});

		it("keeps the first birth/death fact when duplicate rows arrive", async () => {
			mockQuery
				.mockResolvedValueOnce([{ personId: "person-1" }])
				.mockResolvedValueOnce([
					{
						fact: "birth",
						placeName: "ארץ ישראל",
						placeText: null,
						entryUniqueName: "ארץ-ישראל",
					},
					{
						fact: "birth",
						placeName: "אור כשדים",
						placeText: null,
						entryUniqueName: "אור-כשדים",
					},
					{
						fact: "death",
						placeName: "חברון",
						placeText: null,
						entryUniqueName: "חברון",
					},
					{
						fact: "death",
						placeName: "מצרים",
						placeText: null,
						entryUniqueName: "מצרים",
					},
				]);

			await expect(getPersonPlaceFacts("entity-1")).resolves.toEqual({
				birth: { label: "ארץ ישראל", entryUniqueName: "ארץ-ישראל" },
				activity: [],
				death: { label: "חברון", entryUniqueName: "חברון" },
			});
		});

		it("skips rows that have neither a linked name nor text", async () => {
			mockQuery
				.mockResolvedValueOnce([{ personId: "person-1" }])
				.mockResolvedValueOnce([
					{
						fact: "birth",
						placeName: null,
						placeText: "   ",
						entryUniqueName: null,
					},
				]);

			await expect(getPersonPlaceFacts("entity-1")).resolves.toBeNull();
		});

		it("degrades to null while the place-fact schema is not deployed", async () => {
			const error = Object.assign(new Error("no such table"), {
				code: "ER_NO_SUCH_TABLE",
			});
			mockQuery.mockRejectedValueOnce(error);

			await expect(getPersonPlaceFacts("entity-1")).resolves.toBeNull();
		});

		it("propagates real query failures", async () => {
			mockQuery.mockRejectedValueOnce(new Error("connection lost"));

			await expect(getPersonPlaceFacts("entity-1")).rejects.toThrow(
				"connection lost",
			);
		});
	});

	describe("getPersonPreviewFacts", () => {
		it("returns empty preview facts when the entity has no person row", async () => {
			mockQuery.mockResolvedValueOnce([]);

			await expect(getPersonPreviewFacts("entity-x")).resolves.toEqual({
				roles: [],
				places: null,
			});
			expect(mockQuery).toHaveBeenCalledTimes(1);
		});

		it("shares one person lookup between the role and place reads", async () => {
			mockQuery
				.mockResolvedValueOnce([{ personId: "person-1" }])
				.mockResolvedValueOnce([{ role: "KING" }, { role: "PROPHET" }])
				.mockResolvedValueOnce([
					{
						fact: "birth",
						placeName: "ארץ ישראל",
						placeText: null,
						entryUniqueName: "ארץ-ישראל",
					},
				]);

			await expect(getPersonPreviewFacts("entity-1")).resolves.toEqual({
				roles: ["KING", "PROPHET"],
				places: {
					birth: { label: "ארץ ישראל", entryUniqueName: "ארץ-ישראל" },
					activity: [],
					death: null,
				},
			});
			expect(mockQuery).toHaveBeenCalledTimes(3);
			expect(mockQuery.mock.calls[0][1]).toEqual(["entity-1"]);
			expect(mockQuery.mock.calls[1][1]).toEqual([
				"person-1",
				"person-1",
				"person-1",
			]);
			expect(mockQuery.mock.calls[2][1]).toEqual([
				"person-1",
				"person-1",
				"person-1",
			]);
		});
	});
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GeoJsonPolygon } from "../../../../../shared/tanahpedia/geojson";

const { executeMock, queryMock, queryOneMock, transactionMock } = vi.hoisted(
	() => ({
		executeMock: vi.fn(),
		queryMock: vi.fn(),
		queryOneMock: vi.fn(),
		transactionMock: vi.fn(),
	}),
);

vi.mock("@tanstack/react-start", () => ({
	createServerFn: () => ({
		validator: (validate: (data: unknown) => unknown) => ({
			handler:
				(fn: (args: { data: unknown }) => unknown) =>
				(args: { data: unknown }) =>
					fn({ data: validate(args.data) }),
		}),
		handler: (fn: () => unknown) => () => fn(),
	}),
}));

vi.mock("~/server/db", () => ({
	execute: executeMock,
	query: queryMock,
	queryOne: queryOneMock,
	transaction: (fn: (conn: unknown) => unknown) => {
		transactionMock();
		return fn({});
	},
	txExecute: (_conn: unknown, sql: string, params?: unknown[]) =>
		executeMock(sql, params),
	txQuery: (_conn: unknown, sql: string, params?: unknown[]) =>
		queryMock(sql, params),
	txQueryOne: (_conn: unknown, sql: string, params?: unknown[]) =>
		queryOneMock(sql, params),
}));

import {
	replacePlaceIdentifications,
	updateEntityDisplayName,
	updatePersonMainName,
	updatePersonSex,
	updateSayingDate,
} from "~/server/tanahpedia/structural";
import { __resetRevalidateForTests } from "~/server/website-revalidate";

function executedStatements(): string[] {
	return executeMock.mock.calls.map(([sql]) => String(sql));
}

describe("updateEntityDisplayName", () => {
	beforeEach(() => {
		executeMock.mockReset().mockResolvedValue(undefined);
		queryMock.mockReset().mockResolvedValue([]);
		queryOneMock.mockReset();
	});

	it("renames the entity row", async () => {
		await expect(
			updateEntityDisplayName({
				data: { entityId: "entity-1", name: "  משה רבנו  " },
			}),
		).resolves.toEqual({ success: true });

		expect(executeMock).toHaveBeenCalledWith(
			"UPDATE tanahpedia_entity SET name = ? WHERE id = ?",
			["משה רבנו", "entity-1"],
		);
	});

	it("rejects a blank name", async () => {
		await expect(
			updateEntityDisplayName({
				data: { entityId: "entity-1", name: "   " },
			}),
		).rejects.toThrow("שם יישות ריק");
		expect(executeMock).not.toHaveBeenCalled();
	});
});

describe("updatePersonMainName", () => {
	beforeEach(() => {
		executeMock.mockReset().mockResolvedValue(undefined);
		queryMock.mockReset().mockResolvedValue([]);
		queryOneMock.mockReset();
		transactionMock.mockReset();
	});

	it("rejects a blank name", async () => {
		await expect(
			updatePersonMainName({
				data: { personId: "person-1", name: "   " },
			}),
		).rejects.toThrow("שם ריק");
		expect(queryOneMock).not.toHaveBeenCalled();
		expect(executeMock).not.toHaveBeenCalled();
	});

	it("throws when the MAIN name type lookup row is missing", async () => {
		queryOneMock.mockResolvedValueOnce(null);

		await expect(
			updatePersonMainName({
				data: { personId: "person-1", name: "משה" },
			}),
		).rejects.toThrow("Missing tanahpedia_lookup_name_type row for name=MAIN");
		expect(executeMock).not.toHaveBeenCalled();
	});

	it("updates the existing name row and mirrors it to the entity", async () => {
		queryOneMock
			.mockResolvedValueOnce({ id: "name-type-main" })
			.mockResolvedValueOnce({ entity_id: "entity-1" });

		await expect(
			updatePersonMainName({
				data: {
					personId: "person-1",
					name: " משה רבנו ",
					mainNameRowId: "name-row-1",
				},
			}),
		).resolves.toEqual({ success: true });

		expect(executeMock).toHaveBeenCalledWith(
			"UPDATE tanahpedia_person_name SET name = ? WHERE id = ? AND person_id = ?",
			["משה רבנו", "name-row-1", "person-1"],
		);
		expect(executeMock).toHaveBeenCalledWith(
			"UPDATE tanahpedia_entity SET name = ? WHERE id = ?",
			["משה רבנו", "entity-1"],
		);
	});

	it("inserts a new main name row when none exists yet", async () => {
		queryOneMock
			.mockResolvedValueOnce({ id: "name-type-main" })
			.mockResolvedValueOnce({ entity_id: "entity-1" });

		await updatePersonMainName({
			data: { personId: "person-1", name: "משה" },
		});

		const statements = executedStatements();
		expect(statements[0]).toContain("INSERT INTO tanahpedia_person_name");
		expect(executeMock.mock.calls[0]?.[1]?.[1]).toBe("person-1");
		expect(executeMock.mock.calls[0]?.[1]?.[2]).toBe("משה");
		expect(executeMock.mock.calls[0]?.[1]?.[3]).toBe("name-type-main");
	});

	it("skips the entity rename when the person row is gone", async () => {
		queryOneMock
			.mockResolvedValueOnce({ id: "name-type-main" })
			.mockResolvedValueOnce(null);

		await updatePersonMainName({
			data: { personId: "person-1", name: "משה" },
		});

		expect(executedStatements()).not.toContain(
			"UPDATE tanahpedia_entity SET name = ? WHERE id = ?",
		);
	});

	it("runs the name row and entity rename in one transaction", async () => {
		queryOneMock
			.mockResolvedValueOnce({ id: "name-type-main" })
			.mockResolvedValueOnce({ entity_id: "entity-1" });

		await updatePersonMainName({
			data: { personId: "person-1", name: "משה" },
		});

		expect(transactionMock).toHaveBeenCalledTimes(1);
	});
});

describe("updatePersonSex", () => {
	beforeEach(() => {
		executeMock.mockReset().mockResolvedValue(undefined);
		queryMock.mockReset().mockResolvedValue([]);
		queryOneMock.mockReset();
		transactionMock.mockReset();
	});

	it("updates the existing sex row", async () => {
		await expect(
			updatePersonSex({
				data: { personId: "person-1", sex: "FEMALE", sexRowId: "sex-row-1" },
			}),
		).resolves.toEqual({ success: true });

		expect(executeMock).toHaveBeenCalledWith(
			"UPDATE tanahpedia_person_sex SET sex = ? WHERE id = ? AND person_id = ?",
			["FEMALE", "sex-row-1", "person-1"],
		);
		expect(executeMock).toHaveBeenCalledTimes(1);
	});

	it("replaces the main sex row when none exists yet", async () => {
		await updatePersonSex({
			data: { personId: "person-1", sex: "MALE" },
		});

		expect(executedStatements()).toEqual([
			"DELETE FROM tanahpedia_person_sex WHERE person_id = ? AND alt_group_id IS NULL",
			expect.stringContaining("INSERT INTO tanahpedia_person_sex"),
		]);
		expect(executeMock.mock.calls[0]?.[1]).toEqual(["person-1"]);
		expect(executeMock.mock.calls[1]?.[1]?.[1]).toBe("person-1");
		expect(executeMock.mock.calls[1]?.[1]?.[2]).toBe("MALE");
	});

	it("runs the sex row replace in one transaction", async () => {
		await updatePersonSex({
			data: { personId: "person-1", sex: "MALE" },
		});

		expect(transactionMock).toHaveBeenCalledTimes(1);
	});
});

describe("replacePlaceIdentifications", () => {
	beforeEach(() => {
		executeMock.mockReset().mockResolvedValue(undefined);
		queryMock.mockReset().mockResolvedValue([]);
		queryOneMock.mockReset();
		transactionMock.mockReset();
	});

	it("deletes rows that were dropped, updates kept rows and inserts new ones", async () => {
		queryMock.mockResolvedValue([{ id: "old-row" }, { id: "keep-row" }]);

		await expect(
			replacePlaceIdentifications({
				data: {
					placeId: "place-1",
					rows: [
						{
							id: "keep-row",
							modern_name: "ירושלים",
							latitude: 31.78,
							longitude: 35.21,
						},
						{
							modern_name: "אל קודס",
							latitude: null,
							longitude: null,
						},
					],
				},
			}),
		).resolves.toEqual({ success: true });

		expect(queryMock).toHaveBeenCalledWith(
			"SELECT id FROM tanahpedia_place_identification WHERE place_id = ?",
			["place-1"],
		);
		expect(executeMock).toHaveBeenCalledWith(
			"DELETE FROM tanahpedia_place_identification WHERE id = ?",
			["old-row"],
		);
		expect(executeMock).toHaveBeenCalledWith(
			expect.stringContaining("UPDATE tanahpedia_place_identification"),
			["ירושלים", 31.78, 35.21, "keep-row", "place-1"],
		);
		const insert = executeMock.mock.calls.find(([sql]) =>
			String(sql).includes("INSERT INTO tanahpedia_place_identification"),
		);
		expect(insert?.[1]?.[1]).toBe("place-1");
		expect(insert?.[1]?.slice(2)).toEqual(["אל קודס", null, null, null]);
	});

	it("inserts every row when there is nothing to keep or delete", async () => {
		await replacePlaceIdentifications({
			data: {
				placeId: "place-1",
				rows: [
					{ modern_name: null, latitude: 1, longitude: 2 },
					{ modern_name: "שם", latitude: null, longitude: null },
				],
			},
		});

		const statements = executedStatements();
		expect(
			statements.filter((s) =>
				s.includes("INSERT INTO tanahpedia_place_identification"),
			),
		).toHaveLength(2);
		expect(statements).not.toContain(
			"DELETE FROM tanahpedia_place_identification WHERE id = ?",
		);
	});

	it("keeps all existing rows without touching them when only ids are sent back", async () => {
		queryMock.mockResolvedValue([{ id: "row-1" }]);

		await replacePlaceIdentifications({
			data: {
				placeId: "place-1",
				rows: [
					{
						id: "row-1",
						modern_name: "שם חדש",
						latitude: null,
						longitude: null,
					},
				],
			},
		});

		expect(executedStatements()).toEqual([
			expect.stringContaining("UPDATE tanahpedia_place_identification"),
		]);
	});

	it("serializes explicit polygons and rejects malformed geometry before writing", async () => {
		const polygon: GeoJsonPolygon = {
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
		await replacePlaceIdentifications({
			data: {
				placeId: "place-1",
				rows: [
					{
						id: "row-1",
						modern_name: "ירושלים",
						latitude: null,
						longitude: null,
						polygon,
					},
				],
			},
		});
		const update = executeMock.mock.calls.find(([sql]) =>
			String(sql).includes("polygon = ?"),
		);
		expect(update?.[1]?.slice(0, 4)).toEqual([
			"ירושלים",
			null,
			null,
			JSON.stringify(polygon),
		]);

		executeMock.mockClear();
		await expect(
			replacePlaceIdentifications({
				data: {
					placeId: "place-1",
					rows: [
						{
							id: "row-1",
							modern_name: null,
							latitude: null,
							longitude: null,
							polygon: {
								type: "Polygon",
								coordinates: [
									[
										[0, 0],
										[2, 2],
										[0, 2],
										[2, 0],
										[0, 0],
									],
								],
							},
						},
					],
				},
			}),
		).rejects.toThrow("פוליגון הזיהוי אינו תקין");
		expect(executeMock).not.toHaveBeenCalled();
	});

	it("runs the delete/update/insert sequence in one transaction", async () => {
		await replacePlaceIdentifications({
			data: { placeId: "place-1", rows: [] },
		});

		expect(transactionMock).toHaveBeenCalledTimes(1);
	});
});

describe("structural saves invalidate the website", () => {
	const ENV_KEYS = ["VITE_WEBSITE_URL", "REVALIDATE_SECRET"] as const;
	let savedEnv: Record<string, string | undefined>;
	let fetchSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		executeMock.mockReset().mockResolvedValue(undefined);
		queryMock.mockReset().mockResolvedValue([]);
		queryOneMock.mockReset();
		savedEnv = {};
		for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
		process.env.VITE_WEBSITE_URL = "https://site.test";
		process.env.REVALIDATE_SECRET = "s3cr3t";
		__resetRevalidateForTests();
		fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockResolvedValue(new Response("{}", { status: 200 }));
	});

	afterEach(() => {
		for (const key of ENV_KEYS) {
			if (savedEnv[key] === undefined) delete process.env[key];
			else process.env[key] = savedEnv[key];
		}
		fetchSpy.mockRestore();
	});

	/** The typed entity changes posted to the website across all calls. */
	function sentChanges(): Record<string, unknown>[] {
		return fetchSpy.mock.calls.flatMap((call: unknown[]) => {
			const body = (call[1] as RequestInit | undefined)?.body;
			return body ? (JSON.parse(String(body)).changes ?? []) : [];
		});
	}

	/** `pediaChangesForEntities`: types, linked entries, source perakim. */
	function mockEntityResolution(
		entityId: string,
		entityType: string,
		entryNames: string[],
	) {
		queryMock
			.mockResolvedValueOnce([{ id: entityId, entity_type: entityType }])
			.mockResolvedValueOnce(
				entryNames.map((unique_name) => ({
					entity_id: entityId,
					unique_name,
				})),
			)
			.mockResolvedValueOnce([]);
	}

	it("sends the entity change after an entity rename", async () => {
		mockEntityResolution("entity-1", "PERSON", ["משה"]);

		await updateEntityDisplayName({
			data: { entityId: "entity-1", name: "משה רבנו" },
		});

		expect(sentChanges()).toEqual([
			{
				kind: "pedia-entity",
				entityId: "entity-1",
				entityType: "PERSON",
				entryUniqueNames: ["משה"],
				refPerekIds: [],
			},
		]);
	});

	it("does not call the website before the entity row is written", async () => {
		let fetchedBeforeWrite = false;
		fetchSpy.mockImplementation(async () => {
			fetchedBeforeWrite = !executedStatements().some((s) =>
				s.includes("UPDATE tanahpedia_entity"),
			);
			return new Response("{}", { status: 200 });
		});

		await updateEntityDisplayName({
			data: { entityId: "entity-1", name: "משה רבנו" },
		});

		expect(fetchedBeforeWrite).toBe(false);
		expect(fetchSpy).toHaveBeenCalled();
	});

	it("carries the entries linked to a saying's entity after a date change", async () => {
		queryOneMock.mockResolvedValue({ entity_id: "entity-9" });
		mockEntityResolution("entity-9", "SAYING", ["משה"]);

		await updateSayingDate({
			data: { sayingId: "s1", sayingDate: 1200 },
		});

		expect(sentChanges()).toEqual([
			{
				kind: "pedia-entity",
				entityId: "entity-9",
				entityType: "SAYING",
				entryUniqueNames: ["משה"],
				refPerekIds: [],
			},
		]);
	});

	it("sends nothing when the saying row is gone", async () => {
		queryOneMock.mockResolvedValue(null);

		await updateSayingDate({
			data: { sayingId: "s1", sayingDate: 1200 },
		});

		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it("carries the entries linked to a place after identifications change", async () => {
		queryOneMock.mockResolvedValue({ entity_id: "entity-9" });
		queryMock
			// Existing identification rows come first, then the entity lookups.
			.mockResolvedValueOnce([]);
		mockEntityResolution("entity-9", "PLACE", ["ירושלים"]);

		await replacePlaceIdentifications({
			data: { placeId: "p1", rows: [] },
		});

		expect(sentChanges()).toEqual([
			{
				kind: "pedia-entity",
				entityId: "entity-9",
				entityType: "PLACE",
				entryUniqueNames: ["ירושלים"],
				refPerekIds: [],
			},
		]);
	});

	it("sends nothing when the place row is gone", async () => {
		queryOneMock.mockResolvedValue(null);

		await replacePlaceIdentifications({
			data: { placeId: "p1", rows: [] },
		});

		expect(fetchSpy).not.toHaveBeenCalled();
	});
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryMock } = vi.hoisted(() => ({
	queryMock: vi.fn(),
}));

vi.mock("@tanstack/react-start/server-only", () => ({}));

vi.mock("~/server/db", () => ({
	query: queryMock,
}));

import { loadEntryStructuralContext } from "~/server/tanahpedia/structural-loader.server";

// Patterns are checked in order; \s after a table name keeps
// tanahpedia_person / tanahpedia_place from matching their _name/_sex/_identification children.
const LINKS_SQL = /tanahpedia_entry_entity/;
const PERSON_NAME_SQL = /tanahpedia_person_name/;
const PERSON_SEX_SQL = /tanahpedia_person_sex/;
const PERSON_SQL = /FROM tanahpedia_person\s/;
const PLACE_IDENT_SQL = /tanahpedia_place_identification/;
const PLACE_SQL = /FROM tanahpedia_place\s/;
const SAYING_SQL = /tanahpedia_saying/;
const EXTERNAL_REF_SQL = /FROM external_reference/;
const PLACE_FACT_SQL = /person_(birth|death|activity)_place/;

function linkRow(entityType: string, entityId = "e1", linkId = "l1") {
	return { linkId, entityId, entityType, displayName: `name-${entityId}` };
}

/** Dispatches query results by SQL shape, like the real batched lookups. */
function mockQueries(handlers: Array<[RegExp, unknown[]]>) {
	queryMock.mockImplementation((sql: unknown) => {
		const text = String(sql);
		for (const [pattern, rows] of handlers) {
			if (pattern.test(text)) return Promise.resolve(rows);
		}
		return Promise.resolve([]);
	});
}

describe("loadEntryStructuralContext", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("returns an empty list when the entry has no links", async () => {
		mockQueries([[LINKS_SQL, []]]);
		const ctx = await loadEntryStructuralContext("entry-1");
		expect(ctx).toEqual({ entryId: "entry-1", linkedEntities: [] });
		expect(queryMock).toHaveBeenCalledTimes(1);
		expect(queryMock).toHaveBeenCalledWith(expect.stringMatching(LINKS_SQL), [
			"entry-1",
		]);
	});

	it("skips linked entities whose type is not admin-creatable", async () => {
		mockQueries([[LINKS_SQL, [linkRow("LOCATION")]]]);
		const ctx = await loadEntryStructuralContext("entry-1");
		expect(ctx.linkedEntities).toEqual([]);
		expect(queryMock).toHaveBeenCalledTimes(1);
	});

	it("loads person details with main name and sex", async () => {
		mockQueries([
			[LINKS_SQL, [linkRow("PERSON")]],
			[PERSON_SQL, [{ entity_id: "e1", id: "p1" }]],
			[PERSON_NAME_SQL, [{ person_id: "p1", id: "n1", name: "אברהם" }]],
			[PERSON_SEX_SQL, [{ person_id: "p1", id: "s1", sex: "MALE" }]],
		]);
		const ctx = await loadEntryStructuralContext("entry-1");
		expect(ctx.linkedEntities[0].person).toEqual({
			personId: "p1",
			mainName: "אברהם",
			mainNameRowId: "n1",
			sex: "MALE",
			sexRowId: "s1",
			birthPlace: null,
			deathPlace: null,
			activityPlaces: [],
		});
		// links + external refs + persons + main names + sexes + place facts.
		expect(queryMock).toHaveBeenCalledTimes(6);
	});

	it("batches several linked persons into one query per lookup", async () => {
		mockQueries([
			[
				LINKS_SQL,
				[
					linkRow("PERSON", "e1", "l1"),
					linkRow("PERSON", "e2", "l2"),
					linkRow("PERSON", "e3", "l3"),
				],
			],
			[
				PERSON_SQL,
				[
					{ entity_id: "e1", id: "p1" },
					{ entity_id: "e2", id: "p2" },
					{ entity_id: "e3", id: "p3" },
				],
			],
			[
				PERSON_NAME_SQL,
				[
					{ person_id: "p1", id: "n1", name: "אברהם" },
					{ person_id: "p3", id: "n3", name: "יצחק" },
				],
			],
			[
				PERSON_SEX_SQL,
				[
					{ person_id: "p1", id: "s1", sex: "MALE" },
					{ person_id: "p2", id: "s2", sex: "FEMALE" },
				],
			],
		]);
		const ctx = await loadEntryStructuralContext("entry-1");
		// links + external refs + persons + main names + sexes + place facts:
		// no per-entity fan-out.
		expect(queryMock).toHaveBeenCalledTimes(6);
		expect(queryMock).toHaveBeenCalledWith(
			expect.stringContaining("entity_id IN (?, ?, ?)"),
			["e1", "e2", "e3"],
		);
		const noPlaces = {
			birthPlace: null,
			deathPlace: null,
			activityPlaces: [],
		};
		expect(ctx.linkedEntities.map((e) => e.person)).toEqual([
			{
				personId: "p1",
				mainName: "אברהם",
				mainNameRowId: "n1",
				sex: "MALE",
				sexRowId: "s1",
				...noPlaces,
			},
			{
				personId: "p2",
				mainName: null,
				mainNameRowId: null,
				sex: "FEMALE",
				sexRowId: "s2",
				...noPlaces,
			},
			{
				personId: "p3",
				mainName: "יצחק",
				mainNameRowId: "n3",
				sex: null,
				sexRowId: null,
				...noPlaces,
			},
		]);
	});

	it("picks the first main name row per person when duplicates exist", async () => {
		mockQueries([
			[LINKS_SQL, [linkRow("PERSON")]],
			[PERSON_SQL, [{ entity_id: "e1", id: "p1" }]],
			[
				PERSON_NAME_SQL,
				[
					{ person_id: "p1", id: "n1", name: "אברהם" },
					{ person_id: "p1", id: "n2", name: "אברם" },
				],
			],
			[PERSON_SEX_SQL, []],
		]);
		const ctx = await loadEntryStructuralContext("entry-1");
		expect(ctx.linkedEntities[0].person?.mainNameRowId).toBe("n1");
	});

	it("leaves person undefined when there is no person row", async () => {
		mockQueries([
			[LINKS_SQL, [linkRow("PERSON")]],
			[PERSON_SQL, []],
		]);
		const ctx = await loadEntryStructuralContext("entry-1");
		expect(ctx.linkedEntities[0].person).toBeUndefined();
		expect(queryMock).toHaveBeenCalledTimes(3);
	});

	it("nulls person details when the name and sex rows are missing", async () => {
		mockQueries([
			[LINKS_SQL, [linkRow("PERSON")]],
			[PERSON_SQL, [{ entity_id: "e1", id: "p1" }]],
			[PERSON_NAME_SQL, []],
			[PERSON_SEX_SQL, []],
		]);
		const ctx = await loadEntryStructuralContext("entry-1");
		expect(ctx.linkedEntities[0].person).toEqual({
			personId: "p1",
			mainName: null,
			mainNameRowId: null,
			sex: null,
			sexRowId: null,
			birthPlace: null,
			deathPlace: null,
			activityPlaces: [],
		});
	});

	it("loads linked and free-text place facts per kind", async () => {
		mockQueries([
			[LINKS_SQL, [linkRow("PERSON")]],
			[PERSON_SQL, [{ entity_id: "e1", id: "p1" }]],
			[PERSON_NAME_SQL, []],
			[PERSON_SEX_SQL, []],
			[
				PLACE_FACT_SQL,
				[
					{
						person_id: "p1",
						fact: "birth",
						id: "f1",
						place_id: "pl1",
						place_text: null,
						place_name: "ירושלים",
					},
					{
						person_id: "p1",
						fact: "activity",
						id: "f2",
						place_id: "pl2",
						place_text: null,
						place_name: "שושן",
					},
					{
						person_id: "p1",
						fact: "activity",
						id: "f3",
						place_id: null,
						place_text: "דבינסק",
						place_name: null,
					},
					{
						person_id: "p1",
						fact: "death",
						id: "f4",
						place_id: null,
						place_text: "טבריה",
						place_name: null,
					},
				],
			],
		]);
		const ctx = await loadEntryStructuralContext("entry-1");
		expect(ctx.linkedEntities[0].person).toMatchObject({
			birthPlace: { id: "f1", placeId: "pl1", placeName: "ירושלים" },
			deathPlace: { id: "f4", placeId: null, placeText: "טבריה" },
			activityPlaces: [
				{ id: "f2", placeId: "pl2", placeName: "שושן" },
				{ id: "f3", placeId: null, placeText: "דבינסק" },
			],
		});
	});

	it("reads place facts as empty while the column upgrade is not deployed", async () => {
		queryMock.mockImplementation((sql: unknown) => {
			const text = String(sql);
			if (PLACE_FACT_SQL.test(text)) {
				const error = new Error("Unknown column 'f.place_text'") as Error & {
					code: string;
				};
				error.code = "ER_BAD_FIELD_ERROR";
				return Promise.reject(error);
			}
			if (LINKS_SQL.test(text)) return Promise.resolve([linkRow("PERSON")]);
			if (PERSON_SQL.test(text))
				return Promise.resolve([{ entity_id: "e1", id: "p1" }]);
			return Promise.resolve([]);
		});
		const ctx = await loadEntryStructuralContext("entry-1");
		expect(ctx.linkedEntities[0].person).toMatchObject({
			birthPlace: null,
			deathPlace: null,
			activityPlaces: [],
		});
	});

	it("propagates place-fact failures that are not a missing table", async () => {
		queryMock.mockImplementation((sql: unknown) => {
			const text = String(sql);
			if (PLACE_FACT_SQL.test(text))
				return Promise.reject(new Error("connection lost"));
			if (LINKS_SQL.test(text)) return Promise.resolve([linkRow("PERSON")]);
			if (PERSON_SQL.test(text))
				return Promise.resolve([{ entity_id: "e1", id: "p1" }]);
			return Promise.resolve([]);
		});
		await expect(loadEntryStructuralContext("entry-1")).rejects.toThrow(
			"connection lost",
		);
	});

	it("leaves place undefined when there is no place row", async () => {
		mockQueries([
			[LINKS_SQL, [linkRow("PLACE")]],
			[PLACE_SQL, []],
		]);
		const ctx = await loadEntryStructuralContext("entry-1");
		expect(ctx.linkedEntities[0].place).toBeUndefined();
		expect(queryMock).toHaveBeenCalledTimes(3);
	});

	it("returns empty identifications when the place has none", async () => {
		mockQueries([
			[LINKS_SQL, [linkRow("PLACE")]],
			[PLACE_SQL, [{ entity_id: "e1", id: "pl1" }]],
			[PLACE_IDENT_SQL, []],
		]);
		const ctx = await loadEntryStructuralContext("entry-1");
		expect(ctx.linkedEntities[0].place).toEqual({
			placeId: "pl1",
			identifications: [],
		});
	});

	it("loads pin-only identifications while the polygon column is undeployed", async () => {
		const missingColumn = Object.assign(
			new Error("Unknown column 'polygon' in 'field list'"),
			{ code: "ER_BAD_FIELD_ERROR" },
		);
		let modernQueryAttempted = false;
		queryMock.mockImplementation((sql: unknown) => {
			const text = String(sql);
			if (LINKS_SQL.test(text)) return Promise.resolve([linkRow("PLACE")]);
			if (PLACE_SQL.test(text))
				return Promise.resolve([{ entity_id: "e1", id: "pl1" }]);
			if (PLACE_IDENT_SQL.test(text)) {
				if (!modernQueryAttempted) {
					modernQueryAttempted = true;
					return Promise.reject(missingColumn);
				}
				return Promise.resolve([
					{
						place_id: "pl1",
						id: "i1",
						modern_name: "ירושלים",
						latitude: 31.7,
						longitude: 35.2,
						polygon: null,
					},
				]);
			}
			return Promise.resolve([]);
		});
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			const ctx = await loadEntryStructuralContext("entry-1");
			expect(ctx.linkedEntities[0].place).toEqual({
				placeId: "pl1",
				identifications: [
					{
						id: "i1",
						modern_name: "ירושלים",
						latitude: 31.7,
						longitude: 35.2,
						polygon: null,
					},
				],
			});
			expect(warn).toHaveBeenCalledWith(
				"tanahpedia place polygon column is not deployed yet; loading pin-only structural data",
			);
		} finally {
			warn.mockRestore();
		}
	});

	it("loads place identifications grouped per place and coerces coordinates", async () => {
		mockQueries([
			[LINKS_SQL, [linkRow("PLACE", "e1", "l1"), linkRow("PLACE", "e2", "l2")]],
			[
				PLACE_SQL,
				[
					{ entity_id: "e1", id: "pl1" },
					{ entity_id: "e2", id: "pl2" },
				],
			],
			[
				PLACE_IDENT_SQL,
				[
					{
						place_id: "pl1",
						id: "i1",
						modern_name: "ירושלים",
						latitude: "31.7",
						longitude: 35.2,
					},
					{
						place_id: "pl1",
						id: "i2",
						modern_name: null,
						latitude: "bad",
						longitude: null,
					},
					{
						place_id: "pl2",
						id: "i3",
						modern_name: "באר שבע",
						latitude: 31.25,
						longitude: "34.79",
					},
				],
			],
		]);
		const ctx = await loadEntryStructuralContext("entry-1");
		expect(ctx.linkedEntities[0].place).toEqual({
			placeId: "pl1",
			identifications: [
				{
					id: "i1",
					modern_name: "ירושלים",
					latitude: 31.7,
					longitude: 35.2,
					polygon: null,
				},
				{
					id: "i2",
					modern_name: null,
					latitude: null,
					longitude: null,
					polygon: null,
				},
			],
		});
		expect(ctx.linkedEntities[1].place).toEqual({
			placeId: "pl2",
			identifications: [
				{
					id: "i3",
					modern_name: "באר שבע",
					latitude: 31.25,
					longitude: 34.79,
					polygon: null,
				},
			],
		});
		expect(queryMock).toHaveBeenCalledTimes(4);
	});

	it("loads the saying date for SAYING and PROPHECY entities", async () => {
		mockQueries([
			[
				LINKS_SQL,
				[linkRow("SAYING", "e1", "l1"), linkRow("PROPHECY", "e2", "l2")],
			],
			[
				SAYING_SQL,
				[
					{ entity_id: "e1", id: "sy1", saying_date: -500 },
					{ entity_id: "e2", id: "sy2", saying_date: null },
				],
			],
		]);
		const ctx = await loadEntryStructuralContext("entry-1");
		expect(ctx.linkedEntities[0].saying).toEqual({
			sayingId: "sy1",
			sayingDate: -500,
		});
		expect(ctx.linkedEntities[1].saying).toEqual({
			sayingId: "sy2",
			sayingDate: null,
		});
		expect(queryMock).toHaveBeenCalledTimes(3);
	});

	it("leaves saying undefined when there is no saying row", async () => {
		mockQueries([
			[LINKS_SQL, [linkRow("SAYING")]],
			[SAYING_SQL, []],
		]);
		const ctx = await loadEntryStructuralContext("entry-1");
		expect(ctx.linkedEntities[0].saying).toBeUndefined();
	});

	it("loads a mixed entry with all types in batched queries", async () => {
		mockQueries([
			[
				LINKS_SQL,
				[
					linkRow("PERSON", "e1", "l1"),
					linkRow("PLACE", "e2", "l2"),
					linkRow("SAYING", "e3", "l3"),
					linkRow("EVENT", "e4", "l4"),
				],
			],
			[PERSON_SQL, [{ entity_id: "e1", id: "p1" }]],
			[PERSON_NAME_SQL, [{ person_id: "p1", id: "n1", name: "אברהם" }]],
			[PERSON_SEX_SQL, [{ person_id: "p1", id: "s1", sex: "MALE" }]],
			[PLACE_SQL, [{ entity_id: "e2", id: "pl1" }]],
			[PLACE_IDENT_SQL, []],
			[SAYING_SQL, [{ entity_id: "e3", id: "sy1", saying_date: 57800000 }]],
		]);
		const ctx = await loadEntryStructuralContext("entry-1");
		// links + external refs + persons + names + sexes + place facts +
		// places + identifications + sayings.
		expect(queryMock).toHaveBeenCalledTimes(9);
		expect(ctx.linkedEntities).toHaveLength(4);
		expect(ctx.linkedEntities[3]).toEqual({
			linkId: "l4",
			entityId: "e4",
			entityType: "EVENT",
			displayName: "name-e4",
			externalReferences: [],
		});
	});

	it("loads external references grouped per entity in one query", async () => {
		mockQueries([
			[
				LINKS_SQL,
				[linkRow("PERSON", "e1", "l1"), linkRow("PLACE", "e2", "l2")],
			],
			[
				EXTERNAL_REF_SQL,
				[
					{
						subject_id: "e1",
						source: "WIKIDATA",
						url: "https://www.wikidata.org/wiki/Q9181",
					},
					{
						subject_id: "e1",
						source: "SEFARIA",
						url: "https://www.sefaria.org/topics/abraham",
					},
					{
						subject_id: "e2",
						source: "WIKIPEDIA_HE",
						url: "https://he.wikipedia.org/wiki/x",
					},
					{ subject_id: "e2", source: "UNKNOWN_SOURCE", url: "https://x" },
				],
			],
		]);
		const ctx = await loadEntryStructuralContext("entry-1");
		expect(queryMock).toHaveBeenCalledWith(
			expect.stringContaining("subject_kind = ?"),
			["TANAHPEDIA_ENTITY", "e1", "e2"],
		);
		// Unsupported sources are dropped; entities without rows get [].
		expect(ctx.linkedEntities[0].externalReferences).toEqual([
			{
				source: "WIKIDATA",
				url: "https://www.wikidata.org/wiki/Q9181",
			},
			{
				source: "SEFARIA",
				url: "https://www.sefaria.org/topics/abraham",
			},
		]);
		expect(ctx.linkedEntities[1].externalReferences).toEqual([
			{ source: "WIKIPEDIA_HE", url: "https://he.wikipedia.org/wiki/x" },
		]);
	});

	it("reads missing external_reference table as no mappings", async () => {
		mockQueries([[LINKS_SQL, [linkRow("PERSON")]]]);
		queryMock.mockImplementation((sql: unknown) => {
			const text = String(sql);
			if (EXTERNAL_REF_SQL.test(text)) {
				const error = new Error("table missing") as Error & {
					code?: string;
				};
				error.code = "ER_NO_SUCH_TABLE";
				return Promise.reject(error);
			}
			return Promise.resolve(LINKS_SQL.test(text) ? [linkRow("PERSON")] : []);
		});
		const ctx = await loadEntryStructuralContext("entry-1");
		expect(ctx.linkedEntities[0].externalReferences).toEqual([]);
	});

	it("propagates external-reference failures that are not a missing table", async () => {
		queryMock.mockImplementation((sql: unknown) => {
			const text = String(sql);
			if (EXTERNAL_REF_SQL.test(text)) {
				return Promise.reject(new Error("connection lost"));
			}
			return Promise.resolve(LINKS_SQL.test(text) ? [linkRow("PERSON")] : []);
		});
		await expect(loadEntryStructuralContext("entry-1")).rejects.toThrow(
			"connection lost",
		);
	});
});

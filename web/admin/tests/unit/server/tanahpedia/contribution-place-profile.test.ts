import type { PoolConnection } from "mysql2/promise";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaceProfileChange } from "~/lib/tanahpedia/contribution-place-profile";
import { readPlaceProfileBase } from "~/server/tanahpedia/contribution-place-profile.server";

const mocks = vi.hoisted(() => ({ query: vi.fn(), one: vi.fn() }));
vi.mock("~/server/db", () => ({
	txQuery: mocks.query,
	txQueryOne: mocks.one,
	txExecute: vi.fn(),
}));

const conn = {} as PoolConnection;
const placeId = "12345678-1234-4000-8000-123456789abc";
const entityId = "12345678-1234-4000-8000-123456789abd";
const occurrence = {
	perekId: 51,
	pasukNumber: 1,
	segmentStart: 1,
	segmentEnd: 1,
	text: "מִצְרַיִם",
};
const desired = (occurrences: PlaceProfileChange["occurrences"]) => ({
	entry: null,
	occurrences,
	identification: null,
});

beforeEach(() => {
	vi.resetAllMocks();
	mocks.one.mockResolvedValue({ entityId, name: "מצרים" });
	mocks.query.mockImplementation(async (_conn, sql: string) => {
		if (sql.includes("FROM tanahpedia_entry_entity"))
			return [{ address: "מצרים" }];
		if (sql.includes("JSON_TABLE"))
			return [
				{
					perekId: occurrence.perekId,
					pasukNumber: occurrence.pasukNumber,
					segmentStart: occurrence.segmentStart,
					segmentEnd: occurrence.segmentEnd,
				},
			];
		return [];
	});
});

describe("place profile base snapshot", () => {
	it("locks and reads only proposed stored occurrences", async () => {
		const missing = { ...occurrence, segmentStart: 3, segmentEnd: 3 };
		const input = desired([occurrence, missing]);
		await expect(
			readPlaceProfileBase(conn, placeId, input),
		).resolves.toMatchObject({
			entryAddresses: ["מצרים"],
			occurrences: [occurrence],
			identification: null,
		});
		const stored = mocks.query.mock.calls.find(([, sql]) =>
			String(sql).includes("JSON_TABLE"),
		);
		expect(stored?.[1]).toContain(
			"FROM tanahpedia_entity_tanah_source existing_source",
		);
		expect(stored?.[1]).toContain("EXISTS (");
		expect(stored?.[1]).toContain("FOR UPDATE");
		expect(stored?.[2]).toEqual([entityId, JSON.stringify(input.occurrences)]);
	});

	it("skips entry and occurrence scans when the proposal has no words", async () => {
		await expect(
			readPlaceProfileBase(conn, placeId, desired([])),
		).resolves.toEqual({
			entryAddresses: [],
			occurrences: [],
			identification: null,
		});
		expect(mocks.query).not.toHaveBeenCalled();
	});
});

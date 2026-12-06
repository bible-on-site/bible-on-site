import type { PoolConnection } from "mysql2/promise";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));
vi.mock("~/server/db", () => ({
	txQuery: (_conn: PoolConnection, ...args: unknown[]) => queryMock(...args),
	txQueryOne: vi.fn(),
	txExecute: vi.fn(),
}));

import {
	loadContributionReferenceChoices,
	loadContributionTargetChoices,
	searchContributionReferenceChoices,
	searchContributionTargetChoices,
	selectDemandTargetIds,
} from "~/server/tanahpedia/contribution-catalogue-search.server";

const conn = {} as PoolConnection;
const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";

describe("demand-driven contribution catalogue reads", () => {
	beforeEach(() => queryMock.mockReset().mockResolvedValue([]));

	it("searches one reference kind with a bounded page instead of scanning sibling kinds", async () => {
		queryMock
			.mockResolvedValueOnce([{ total: 31 }])
			.mockResolvedValueOnce([{ id, name: "אדם" }]);
		const page = await searchContributionReferenceChoices(
			conn,
			"person",
			"אדם",
			25,
			25,
		);
		expect(page).toEqual({
			items: [{ id, name: "אדם" }],
			total: 31,
			nextCursor: 26,
		});
		const [countSql, pageSql] = queryMock.mock.calls.map((call) =>
			String(call[0]),
		);
		expect(countSql).toContain("COUNT(*)");
		expect(pageSql).toContain("LIMIT 25 OFFSET 25");
		expect(pageSql).toContain("tanahpedia_person");
		expect(pageSql).not.toContain("tanahpedia_place");
		expect(queryMock.mock.calls[1][1]).toEqual(["%אדם%", "%אדם%"]);
	});

	it("loads exact reference selections in one same-kind IN query", async () => {
		queryMock.mockResolvedValueOnce([
			{ id, name: "אדם" },
			{ id: other, name: "חוה" },
		]);
		await expect(
			loadContributionReferenceChoices(conn, "person", [id, other, id]),
		).resolves.toHaveLength(2);
		expect(queryMock).toHaveBeenCalledOnce();
		expect(String(queryMock.mock.calls[0][0])).toContain(
			"candidate.id IN (?,?)",
		);
		expect(queryMock.mock.calls[0][1]).toEqual([id, other]);
	});

	it("searches only the requested target kind and exact-loads just the returned page", async () => {
		queryMock.mockImplementation((sql: unknown) => {
			const text = String(sql);
			if (text.includes("COUNT(*)")) return Promise.resolve([{ total: 1 }]);
			if (text.includes("SELECT candidate.id"))
				return Promise.resolve([{ id }]);
			if (text.includes("FROM tanahpedia_person_parent_child"))
				return Promise.resolve([
					{
						id,
						parentId: id,
						childId: other,
						relationshipType: "ביולוגי",
						parentRole: "אב",
					},
				]);
			if (text.includes("FROM tanahpedia_person"))
				return Promise.resolve([
					{ id, name: "אב" },
					{ id: other, name: "בן" },
				]);
			return Promise.resolve([]);
		});
		const page = await searchContributionTargetChoices(
			conn,
			"parent_child",
			"אב",
			0,
			25,
		);
		expect(page.items).toEqual([
			expect.objectContaining({
				kind: "parent_child",
				id,
				label: "אב → בן",
			}),
		]);
		expect(String(queryMock.mock.calls[1][0])).toContain("LIMIT 25 OFFSET 0");
		expect(String(queryMock.mock.calls[1][0])).not.toContain(
			"tanahpedia_person_union",
		);
		expect(String(queryMock.mock.calls[2][0])).toContain("r.id IN (?)");
		expect(queryMock).toHaveBeenCalledTimes(4);
	});

	it("batches exact structured target states and their reference labels", async () => {
		queryMock
			.mockResolvedValueOnce([
				{ id, personId: id, birthDate: 57840101, altGroupId: null },
				{ id: other, personId: id, birthDate: 57850101, altGroupId: null },
			])
			.mockResolvedValueOnce([{ id, name: "אדם" }]);
		const rows = await loadContributionTargetChoices(
			conn,
			"person_birth_date",
			[id, other],
		);
		expect(rows.map((row) => row.label)).toEqual([
			"תאריך לידה - אדם",
			"תאריך לידה - אדם",
		]);
		expect(queryMock).toHaveBeenCalledTimes(2);
		expect(String(queryMock.mock.calls[0][0])).toContain("r.id IN (?,?)");
		expect(String(queryMock.mock.calls[1][0])).toContain("candidate.id IN (?)");
	});

	it("uses one batched selective union to find LLM target candidates", async () => {
		await selectDemandTargetIds(conn, "issue text", [id]);
		expect(queryMock).toHaveBeenCalledOnce();
		const sql = String(queryMock.mock.calls[0][0]);
		expect(sql).toContain("WITH search_needle");
		expect(sql).toContain("UNION ALL");
		expect(sql).toContain("tanahpedia_person_birth_date");
		expect(sql).toContain("tanahpedia_entry_synonym");
		expect(sql).not.toContain("LIMIT 3000");
		expect(queryMock.mock.calls[0][1]).toEqual(["issue text", id]);
	});

	it("omits only missing record schemas when a legacy database rejects part of the target union", async () => {
		const missing = Object.assign(new Error("missing table"), {
			code: "ER_NO_SUCH_TABLE",
		});
		queryMock.mockRejectedValueOnce(missing).mockResolvedValue([]);
		await expect(
			selectDemandTargetIds(conn, "issue text", []),
		).resolves.toEqual(new Map());
		expect(queryMock.mock.calls.length).toBeGreaterThan(1);
	});
});

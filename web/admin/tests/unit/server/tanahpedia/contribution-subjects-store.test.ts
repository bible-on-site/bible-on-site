import type { PoolConnection } from "mysql2/promise";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONTRIBUTION_API_VERSION } from "~/lib/tanahpedia/contribution-api";
import type { Contribution } from "~/lib/tanahpedia/contributions";
import {
	indexContributionSubjects,
	prepareContributionSubjectIndex,
	searchContributionSubjects,
} from "~/server/tanahpedia/contribution-subjects-store.server";

const db = vi.hoisted(() => ({
	execute: vi.fn(),
	query: vi.fn(),
	txExecute: vi.fn(),
	txQuery: vi.fn(),
	txQueryOne: vi.fn(),
	conn: {} as PoolConnection,
}));
vi.mock("~/server/db", () => ({
	...db,
	transaction: (run: (conn: PoolConnection) => unknown) => run(db.conn),
}));

const entityId = "12345678-1234-4000-8000-123456789abc";
const author = {
	id: "reviewer",
	name: "עורכת",
	kind: "human" as const,
	isDoradsoft: false,
};
const proposal: Contribution = {
	id: "12345678-1234-4000-8000-123456789abd",
	kind: "pr",
	state: "open",
	number: 7,
	version: 1,
	revision: 1,
	title: "שינוי מטא-נתונים",
	description: "",
	author,
	assignee: { kind: "unassigned" },
	evidence: [],
	issueId: null,
	events: [],
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
	closeIssue: false,
	provenance: null,
	apiVersion: CONTRIBUTION_API_VERSION,
	changes: [
		{
			kind: "metadata",
			targetId: entityId,
			before: { displayName: "משה" },
			after: { displayName: "משה בן עמרם" },
			labels: {},
		},
	],
};

beforeEach(() => {
	vi.resetAllMocks();
	db.txQuery.mockResolvedValue([]);
});

describe("contribution subject claims", () => {
	it("retains all historical claims when the driver returns stored JSON text", async () => {
		db.txQueryOne
			.mockResolvedValueOnce({ snapshot: [] })
			.mockResolvedValueOnce({ openNumbers: "[14]" });
		await indexContributionSubjects(db.conn, proposal, { historical: true });
		expect(db.txExecute).toHaveBeenCalledWith(
			db.conn,
			expect.stringContaining("UPDATE tanahpedia_contribution_subject_lock"),
			["[7,14]", "entity", entityId],
		);
		expect(db.txExecute).toHaveBeenCalledWith(
			db.conn,
			expect.stringContaining(
				"INSERT INTO tanahpedia_contribution_subject_index",
			),
			[7, "entity", entityId, "משה", true, 1],
		);
	});

	it("fails closed if the exact mutex row cannot be read", async () => {
		db.txQueryOne.mockResolvedValue(null);
		await expect(
			indexContributionSubjects(db.conn, proposal, { created: true }),
		).rejects.toThrow("Missing contribution subject lock");
		expect(db.txExecute).toHaveBeenCalledExactlyOnceWith(
			db.conn,
			expect.stringContaining(
				"INSERT INTO tanahpedia_contribution_subject_lock",
			),
			["entity", entityId],
		);
	});

	it.each(["native", "text"])(
		"reads an existing proposal's current marker by exact key with %s JSON",
		async (representation) => {
			const projection = [
				{ kind: "entity", id: entityId, label: "משה", isOpen: 1 },
			];
			const encoded = JSON.stringify(projection);
			db.txQueryOne.mockResolvedValue({
				snapshot: representation === "text" ? encoded : projection,
			});
			await indexContributionSubjects(db.conn, { ...proposal, version: 2 });
			expect(db.txQuery).not.toHaveBeenCalled();
			expect(db.txQueryOne).toHaveBeenCalledExactlyOnceWith(
				db.conn,
				expect.stringContaining(
					"WHERE number = ? AND subject_kind = '' AND subject_id = '' FOR UPDATE",
				),
				[7],
			);
			expect(db.txExecute).toHaveBeenCalledTimes(2);
			expect(db.txExecute).toHaveBeenLastCalledWith(
				db.conn,
				expect.stringContaining("subject_snapshot = ?"),
				[7, 2, encoded, 2, encoded],
			);
		},
	);

	it("does not touch claims if the exact prior marker cannot be read", async () => {
		db.txQueryOne.mockResolvedValue(null);
		await expect(indexContributionSubjects(db.conn, proposal)).rejects.toThrow(
			"Missing contribution subject projection marker",
		);
		expect(db.txExecute).toHaveBeenCalledExactlyOnceWith(
			db.conn,
			expect.stringContaining("subject_snapshot"),
			[7],
		);
	});

	it("continues backfill after a candidate disappears between discovery and locking", async () => {
		db.query.mockResolvedValueOnce([{ number: "7" }]).mockResolvedValueOnce([]);
		db.txQueryOne.mockResolvedValue(null);
		const decode = vi.fn();
		await prepareContributionSubjectIndex(decode);
		expect(db.execute).toHaveBeenCalledTimes(2);
		expect(db.txQueryOne).toHaveBeenCalledExactlyOnceWith(
			db.conn,
			expect.stringContaining("WHERE number = ? FOR UPDATE"),
			[7],
		);
		expect(db.query.mock.calls.map(([, params]) => params)).toEqual([
			[0, 50],
			[7, 50],
		]);
		expect(decode).not.toHaveBeenCalled();
		expect(db.txExecute).not.toHaveBeenCalled();
	});
});

describe("contribution subject search", () => {
	it("leaves one-letter searches out of the database", async () => {
		expect(await searchContributionSubjects({ q: "מ" })).toEqual([]);
		expect(db.query).not.toHaveBeenCalled();
	});

	it.each(["entity", undefined] as const)(
		"searches the current displayed label, with optional kind %s",
		async (kind) => {
			const result = [{ kind: "entity", id: entityId, label: "שם עדכני" }];
			db.query.mockResolvedValue(result);

			expect(await searchContributionSubjects({ q: "שם", kind })).toEqual(
				result,
			);
			expect(db.query).toHaveBeenCalledExactlyOnceWith(
				expect.stringContaining("LOCATE(LOWER(?), LOWER(candidate.label))"),
				kind ? [kind, "שם", "שם"] : ["שם", "שם"],
			);
		},
	);

	it("restores a selected object by its exact key even without a search term", async () => {
		const selected = { kind: "entry", id: entityId } as const;
		const newest = { ...selected, label: "כותרת עדכנית" };
		db.query.mockResolvedValue([newest]);

		expect(await searchContributionSubjects({ selected, q: "" })).toEqual([
			newest,
		]);
		expect(db.query).toHaveBeenCalledExactlyOnceWith(
			expect.stringContaining("subject_kind = ? AND subject_id = ?"),
			[selected.kind, selected.id],
		);
	});
});

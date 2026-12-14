import { beforeEach, expect, it, vi } from "vitest";
import { execute, txExecute, txQuery, txQueryOne } from "~/server/db";
import {
	ensureDedicationExpirySnapshots,
	preserveDeletedDedicationTarget,
} from "~/server/dedication-expiry-snapshots.server";

vi.mock("~/server/db", () => ({
	execute: vi.fn(),
	transaction: vi.fn(),
	txExecute: vi.fn(),
	txQuery: vi.fn(),
	txQueryOne: vi.fn(),
}));

const connection = {} as never;
const article = { kind: "article", articleId: 42 } as const;

beforeEach(() => {
	vi.resetAllMocks();
});

it("retries installing both expiry tables after partial provisioning", async () => {
	const unavailable = new Error("Database connection lost");
	const ddlResult = {
		constructor: { name: "ResultSetHeader" as const },
		affectedRows: 0,
		fieldCount: 0,
		info: "",
		insertId: 0,
		serverStatus: 0,
		warningStatus: 0,
		changedRows: 0,
	};
	vi.mocked(execute)
		.mockResolvedValue(ddlResult)
		.mockResolvedValueOnce(ddlResult)
		.mockRejectedValueOnce(unavailable);

	await expect(ensureDedicationExpirySnapshots()).rejects.toBe(unavailable);
	await expect(ensureDedicationExpirySnapshots()).resolves.toBeUndefined();
	const snapshot = "website_dedication_expiry_snapshot";
	const receipt = "website_dedication_expiry_receipt";
	expect(
		vi
			.mocked(execute)
			.mock.calls.map(
				([sql]) => sql.match(/CREATE TABLE IF NOT EXISTS (\w+)/)?.[1],
			),
	).toEqual([snapshot, receipt, snapshot, receipt]);
});

it("skips reading links for an already absent cascade target", async () => {
	vi.mocked(txQueryOne).mockResolvedValueOnce(null);

	await expect(
		preserveDeletedDedicationTarget(connection, article),
	).resolves.toEqual([]);
	expect(txQueryOne).toHaveBeenCalledWith(
		connection,
		"SELECT id FROM tanah_article WHERE id = ? FOR UPDATE",
		[42],
	);
	expect(txQuery).not.toHaveBeenCalled();
	expect(txExecute).not.toHaveBeenCalled();
});

it.each([{ code: "ER_NO_SUCH_TABLE" }, { errno: 1054 }])(
	"tolerates undeployed link schemas (%o) before deletion",
	async (error) => {
		vi.mocked(txQueryOne).mockResolvedValueOnce({ id: 42 });
		vi.mocked(txQuery).mockRejectedValueOnce(error);

		await expect(
			preserveDeletedDedicationTarget(connection, article),
		).resolves.toEqual([]);
		expect(txExecute).not.toHaveBeenCalled();
	},
);

it("propagates transient MySQL failures so deletion can be rolled back", async () => {
	const deadlock = Object.assign(new Error("Deadlock"), {
		code: "ER_LOCK_DEADLOCK",
		errno: 1213,
	});
	vi.mocked(txQueryOne).mockResolvedValueOnce({ id: 42 });
	vi.mocked(txQuery).mockRejectedValueOnce(deadlock);

	await expect(
		preserveDeletedDedicationTarget(connection, article),
	).rejects.toBe(deadlock);
	expect(txExecute).not.toHaveBeenCalled();
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { onAdminShutdown } from "~/server/admin-shutdown.server";
import { deferred } from "../../util/deferred";

type ShutdownHandler = Parameters<typeof onAdminShutdown>[0];

const shutdown = vi.hoisted(() => ({
	started: false,
	drain: undefined as ShutdownHandler | undefined,
}));
vi.mock("~/server/admin-shutdown.server", () => ({
	adminIsShuttingDown: () => shutdown.started,
	onAdminShutdown: (drain: ShutdownHandler) => {
		shutdown.drain = drain;
	},
}));

const mocks = vi.hoisted(() => {
	const conn = { marker: "tx-conn" };
	return {
		conn,
		query: vi.fn<(sql: string, params?: unknown[]) => Promise<unknown[]>>(),
		queryOne: vi.fn(),
		execute: vi.fn<(sql: string, params?: unknown[]) => Promise<void>>(),
		txExecute: vi.fn<
			(
				conn: unknown,
				sql: string,
				params?: unknown[],
			) => Promise<{ insertId: number; affectedRows: number }>
		>(async () => ({ insertId: 42, affectedRows: 1 })),
		transaction: vi.fn(async (fn: (c: typeof conn) => unknown) => fn(conn)),
		revalidateWebsite: vi.fn(),
		dedicationChange: vi.fn((input: Record<string, unknown>) => ({
			changes: [{ kind: "dedication", ...input }],
		})),
	};
});
vi.mock("~/server/db", () => ({
	query: mocks.query,
	queryOne: mocks.queryOne,
	txQueryOne: mocks.queryOne,
	txQuery: (_connection: unknown, sql: string, params?: unknown[]) =>
		mocks.query(sql, params),
	execute: mocks.execute,
	transaction: mocks.transaction,
	txExecute: mocks.txExecute,
}));
vi.mock("~/server/website-revalidate", () => ({
	revalidateWebsite: mocks.revalidateWebsite,
	dedicationChange: mocks.dedicationChange,
}));
vi.mock("@tanstack/react-start", () => ({
	createServerFn: () => ({
		validator: (validate: (data: unknown) => unknown) => ({
			handler:
				(fn: (args: { data: unknown }) => unknown) =>
				async (args: { data: unknown }) =>
					// Async boundary: validation failures reject like the real
					// server-fn transport instead of throwing synchronously.
					fn({ data: validate(args.data) }),
		}),
		handler: (fn: unknown) => fn,
	}),
}));

import {
	__resetDedicationExpiryForTests,
	changeFromTargets,
	clearDedicationExpiry,
	rescanDedicationExpiries,
	startDedicationExpiryDiscovery,
	syncDedicationExpiry,
} from "~/server/dedication-expiry";
import {
	normalizeExpiry,
	validateReferenceTargets,
} from "~/server/dedication-targets.server";
import type { DedicationTargetInput } from "~/server/dedications";
import {
	createDedication,
	deleteDedication,
	getDedication,
	getDedicationTargetOptions,
	getDedicationTypes,
	listDedications,
	updateDedication,
} from "~/server/dedications";

interface FixtureRows {
	ids?: unknown[];
	state?: unknown[];
	receipts?: unknown[];
	dedication?: unknown[];
	purposeLink?: unknown[];
	type?: unknown[];
	perek?: unknown[];
	sefer?: unknown[];
	helek?: unknown[];
	parasha?: unknown[];
	article?: unknown[];
	entry?: unknown[];
	masora?: unknown[];
	seferNames?: unknown[];
	helekNames?: unknown[];
	/**
	 * Ids the batched existence checks report as absent. Every other
	 * requested id comes back as a found row, mirroring a healthy schema.
	 */
	missing?: {
		sefer?: number[];
		helek?: number[];
		perek?: number[];
		article?: number[];
		entry?: string[];
	};
}

/**
 * Routes every SQL the dedications server module issues to a fixture
 * table. Order matters: the expiry-state and rescan unions mention every
 * link table, so their distinctive clauses are checked first, and the
 * bare `tanah_dedication`/`tanah_sefer` reads come after every
 * `*_dedication` link table.
 */
function stubQueries(rows: FixtureRows) {
	mocks.query.mockImplementation(async (sql: string, params?: unknown[]) => {
		// Batched existence checks (`WHERE id IN (JSON_TABLE ...)`) answer
		// with every requested id except the fixture's `missing` set.
		const found = (absent?: (number | string)[]) =>
			(JSON.parse((params?.[0] as string) ?? "[]") as (number | string)[])
				.filter((id) => !(absent ?? []).includes(id))
				.map((id) => ({ id }));
		if (sql.includes("FROM tanah_sefer WHERE id"))
			return found(rows.missing?.sefer);
		if (sql.includes("FROM tanah_helek WHERE id"))
			return found(rows.missing?.helek);
		if (sql.includes("FROM tanah_perek WHERE id"))
			return found(rows.missing?.perek);
		if (sql.includes("FROM tanah_article WHERE id"))
			return found(rows.missing?.article);
		if (sql.includes("FROM tanahpedia_entry WHERE id"))
			// Stored ids are lowercase UUIDs matched under a *_ci collation.
			return found(rows.missing?.entry).map((row) => ({
				id: String(row.id).toLowerCase(),
			}));
		if (sql.startsWith("SELECT DISTINCT")) return rows.ids ?? [];
		if (
			sql.includes("FROM website_dedication_expiry_snapshot") &&
			sql.includes("GROUP BY dedication_id")
		)
			return [];
		if (sql.includes("MIN(CASE")) return rows.state ?? [];
		if (sql.includes("FROM website_dedication_expiry_receipt"))
			return rows.receipts ?? [];
		if (sql.startsWith("SELECT 'perek' AS kind")) {
			return (
				[
					"perek",
					"sefer",
					"helek",
					"parasha",
					"article",
					"entry",
					"masora",
				] as const
			).flatMap((kind) =>
				(rows[kind] ?? []).map((row) => ({ kind, ...(row as object) })),
			);
		}
		if (sql.includes("FROM tanah_dedication ")) return rows.dedication ?? [];
		if (sql.includes("tanah_dedication_dedication_type"))
			return rows.purposeLink ?? [];
		if (sql.includes("tanah_perek_dedication")) return rows.perek ?? [];
		if (sql.includes("tanah_sefer_dedication")) return rows.sefer ?? [];
		if (sql.includes("tanah_helek_dedication")) return rows.helek ?? [];
		if (sql.includes("tanah_parasha_dedication")) return rows.parasha ?? [];
		if (sql.includes("tanah_article_dedication")) return rows.article ?? [];
		if (sql.includes("tanahpedia_entry_dedication")) return rows.entry ?? [];
		if (sql.includes("tanah_masora_dedication")) return rows.masora ?? [];
		if (sql.includes("FROM tanah_sefer")) return rows.seferNames ?? [];
		if (sql.includes("FROM tanah_helek")) return rows.helekNames ?? [];
		if (sql.includes("tanah_dedication_type")) return rows.type ?? [];
		if (sql.includes("tanah_dedication")) return rows.dedication ?? [];
		throw new Error(`Unexpected SQL in test: ${sql}`);
	});
}

/** Lets a fire-and-forget `void sync...` chain finish its awaits. */
async function flush(): Promise<void> {
	await new Promise((resolve) => setImmediate(resolve));
}

async function drainDedicationExpiry(): Promise<void> {
	if (!shutdown.drain)
		throw new Error("Missing dedication expiry shutdown hook");
	shutdown.started = true;
	await shutdown.drain();
}

beforeEach(() => {
	vi.stubEnv("VITE_WEBSITE_URL", "http://website.test");
	vi.stubEnv("REVALIDATE_SECRET", "test-secret");
	shutdown.started = false;
	for (const mock of [
		mocks.query,
		mocks.queryOne,
		mocks.txExecute,
		mocks.execute,
	])
		mock.mockReset();
	mocks.queryOne.mockResolvedValue({ expiresAt: null });
	mocks.execute.mockResolvedValue(undefined);
	mocks.txExecute.mockResolvedValue({ insertId: 42, affectedRows: 1 });
	mocks.transaction.mockClear();
	mocks.revalidateWebsite.mockReset().mockResolvedValue(true);
	mocks.dedicationChange.mockClear();
});

afterEach(() => {
	__resetDedicationExpiryForTests();
	vi.useRealTimers();
	vi.unstubAllEnvs();
});

describe("normalizeExpiry", () => {
	it("normalizes minute precision and ISO separators to DATETIME", () => {
		expect(normalizeExpiry("2030-01-02T03:04")).toBe("2030-01-02 03:04:00");
		expect(normalizeExpiry(" 2030-01-02 03:04:05 ")).toBe(
			"2030-01-02 03:04:05",
		);
	});

	it("returns null for empty values", () => {
		expect(normalizeExpiry(null)).toBeNull();
		expect(normalizeExpiry("  ")).toBeNull();
		expect(normalizeExpiry(undefined)).toBeNull();
	});

	it("rejects malformed or impossible values", () => {
		expect(() => normalizeExpiry("02.01.2030")).toThrow("תוקף");
		expect(() => normalizeExpiry("2030-13-40 99:99")).toThrow("תוקף");
	});

	it.each(["2030-02-29 12:00", "2030-04-31 12:00", "2030-01-01 24:00"])(
		"rejects calendar rollover instead of storing %s as a different instant",
		(value) => expect(() => normalizeExpiry(value)).toThrow("תוקף"),
	);

	it("accepts leap-day expiry without shifting UTC", () => {
		expect(normalizeExpiry("2032-02-29T23:59:59")).toBe("2032-02-29 23:59:59");
	});
});

describe("dedication management regression cases", () => {
	it("loads purpose and target options from the database", async () => {
		stubQueries({
			type: [{ id: 2, description: "לרפואה" }],
			seferNames: [{ id: 3, name: "ויקרא" }],
			helekNames: [{ id: 1, name: "תורה" }],
		});
		await expect(getDedicationTypes()).resolves.toEqual([
			{ id: 2, description: "לרפואה" },
		]);
		await expect(getDedicationTargetOptions()).resolves.toEqual({
			sefarim: [{ id: 3, name: "ויקרא" }],
			heleks: [{ id: 1, name: "תורה" }],
			parashaCount: 54,
		});
	});

	it("binds trimmed search text and skips assignment scans for an empty result", async () => {
		stubQueries({});
		await expect(
			listDedications({ data: { search: "  ראובן  ", show: "all" } }),
		).resolves.toEqual([]);
		expect(mocks.query.mock.calls[0][1]).toEqual(["%ראובן%"]);
		expect(mocks.query.mock.calls).toHaveLength(2);
	});

	it("restores every target identity, expiry and fallback label without mixing dedications", async () => {
		const expiry = "2030-01-02 03:04:05";
		stubQueries({
			dedication: [
				{ id: 9, subject: "ראובן", expires_at: expiry, expired: 0 },
				{ id: 10, subject: "שמעון", expires_at: null, expired: 1 },
			],
			purposeLink: [
				{ dedication_id: 9, dedication_type_id: 3 },
				{ dedication_id: 9, dedication_type_id: 2 },
				{ dedication_id: 9, dedication_type_id: 999 },
			],
			type: [
				{ id: 2, description: "א" },
				{ id: 3, description: "ב" },
			],
			perek: [
				{
					dedication_id: 9,
					perek_id_low: 17,
					perek_id_high: 22,
					expires_at: expiry,
				},
			],
			sefer: [{ dedication_id: 9, sefer_id: 3, expires_at: null }],
			helek: [
				{ dedication_id: 9, helek_id: 2, expires_at: null },
				{ dedication_id: 9, helek_id: 1, expires_at: null },
			],
			helekNames: [{ id: 1, name: "תורה" }],
			parasha: [{ dedication_id: 9, parasha_id: 54, expires_at: null }],
			article: [
				{
					dedication_id: 9,
					article_id: 7,
					name: "מאמר בדיקה",
					expires_at: null,
				},
				{ dedication_id: 9, article_id: 8, name: null, expires_at: null },
			],
			entry: [
				{
					dedication_id: 9,
					entry_id: "entry-1",
					unique_name: "ראובן",
					expires_at: null,
				},
				{
					dedication_id: 9,
					entry_id: "entry-2",
					unique_name: null,
					expires_at: null,
				},
			],
			masora: [{ dedication_id: 9, expires_at: expiry }],
		});
		const rows = await listDedications({ data: {} });
		expect(rows[0]).toMatchObject({
			expiresAt: expiry,
			purposes: ["א", "ב"],
			purposeTypeIds: [3, 2],
		});
		expect(rows[0].targets).toEqual([
			{
				kind: "perek",
				perekIdLow: 17,
				perekIdHigh: 22,
				label: "פרקים 17-22",
				expiresAt: expiry,
			},
			{ kind: "sefer", seferId: 3, label: "ספר 3", expiresAt: null },
			{ kind: "helek", helekId: 2, label: "חלק 2", expiresAt: null },
			{ kind: "helek", helekId: 1, label: "חלק תורה", expiresAt: null },
			{
				kind: "parasha",
				parashaId: 54,
				label: "פרשה שבועית #54",
				expiresAt: null,
			},
			{
				kind: "article",
				articleId: 7,
				label: "מאמר מאמר בדיקה",
				expiresAt: null,
			},
			{ kind: "article", articleId: 8, label: "מאמר 8", expiresAt: null },
			{
				kind: "entry",
				entryId: "entry-1",
				label: "ערך תנכפדיה ראובן",
				expiresAt: null,
			},
			{
				kind: "entry",
				entryId: "entry-2",
				label: "ערך תנכפדיה entry-2",
				expiresAt: null,
			},
			{
				kind: "masora",
				label: "מסורה על הפרק (כל היחידות)",
				expiresAt: expiry,
			},
		]);
		expect(rows[1]).toMatchObject({
			purposes: [],
			purposeTypeIds: [],
			targets: [],
			expired: true,
		});
	});

	it.each([
		{ kind: "perek", perekIdLow: 0, perekIdHigh: 2 },
		{ kind: "perek", perekIdLow: 3, perekIdHigh: 2 },
		{ kind: "perek", perekIdLow: 1.5, perekIdHigh: 2 },
		{ kind: "sefer" },
		{ kind: "helek", helekId: 1.5 },
		{ kind: "parasha", parashaId: 0 },
		{ kind: "parasha", parashaId: 55 },
		{ kind: "article" },
		{ kind: "entry", entryId: "  " },
		{ kind: "unknown" },
	])("rejects malformed target $kind before any writes", async (target) => {
		await expect(
			createDedication({
				data: {
					subject: "ראובן",
					purposeTypeIds: [],
					targets: [target as DedicationTargetInput],
				},
			}),
		).rejects.toThrow();
		expect(mocks.queryOne).not.toHaveBeenCalled();
		expect(mocks.transaction).not.toHaveBeenCalled();
	});

	it.each([null, [1.5], ["2"]])(
		"rejects invalid purpose ids %j before writing",
		async (purposeTypeIds) => {
			await expect(
				createDedication({
					data: {
						subject: "ראובן",
						purposeTypeIds: purposeTypeIds as number[],
						targets: [{ kind: "masora" }],
					},
				}),
			).rejects.toThrow("מטרות");
			expect(mocks.transaction).not.toHaveBeenCalled();
		},
	);

	it.each([
		[{ kind: "helek", helekId: 8 }, "חלק 8"],
		[{ kind: "perek", perekIdLow: 7, perekIdHigh: 9 }, "פרק 7"],
		[{ kind: "article", articleId: 7 }, "מאמר 7"],
		[{ kind: "entry", entryId: "missing" }, "missing"],
	] as const)(
		"rejects a missing referenced row %j",
		async (target, message) => {
			stubQueries({
				missing: {
					helek: [8],
					perek: [7, 9],
					article: [7],
					entry: ["missing"],
				},
			});
			await expect(
				createDedication({
					data: {
						subject: "ראובן",
						purposeTypeIds: [],
						targets: [target],
					},
				}),
			).rejects.toThrow(message);
			expect(mocks.transaction).not.toHaveBeenCalled();
		},
	);

	it("checks both endpoints of a perek range", async () => {
		stubQueries({ missing: { perek: [9] } });
		await expect(
			createDedication({
				data: {
					subject: "ראובן",
					purposeTypeIds: [],
					targets: [{ kind: "perek", perekIdLow: 7, perekIdHigh: 9 }],
				},
			}),
		).rejects.toThrow("פרק 9");
		expect(mocks.transaction).not.toHaveBeenCalled();
	});

	it("writes all assignment kinds and normalized UTC expiry in one transaction", async () => {
		mocks.queryOne.mockResolvedValue({ id: 1 });
		stubQueries({});
		const expiry = "2030-01-02 03:04:00";
		let createWrites = 0;
		mocks.transaction.mockImplementationOnce(async (run) => {
			const result = await run(mocks.conn);
			createWrites = mocks.txExecute.mock.calls.length;
			return result;
		});
		const result = await createDedication({
			data: {
				subject: " ראובן ",
				purposeTypeIds: [2],
				expiresAt: "2030-01-02T03:04",
				targets: [
					{
						kind: "perek",
						perekIdLow: 1,
						perekIdHigh: 2,
						expiresAt: "2030-01-02T03:04",
					},
					{ kind: "helek", helekId: 1 },
					{ kind: "parasha", parashaId: 54 },
					{ kind: "article", articleId: 7 },
					{ kind: "entry", entryId: " entry-1 " },
					{ kind: "masora" },
				],
			},
		});
		expect(result).toMatchObject({
			id: 42,
			subject: "ראובן",
			expiresAt: expiry,
			purposeTypeIds: [2],
		});
		const writes = mocks.txExecute.mock.calls.map(([, sql, params]) => ({
			sql,
			params,
		}));
		for (const [table, params] of [
			["tanah_dedication", ["ראובן", expiry]],
			["tanah_perek_dedication", [1, 2, 42, expiry]],
			["tanah_helek_dedication", [1, 42, null]],
			["tanah_parasha_dedication", [54, 42, null]],
			["tanah_article_dedication", [7, 42, null]],
			["tanahpedia_entry_dedication", ["entry-1", 42, null]],
			["tanah_masora_dedication", [42, null]],
		] as const) {
			expect(
				writes.find((w) => w.sql.includes(`INTO ${table} (`))?.params,
			).toEqual(params);
		}
		expect(createWrites).toBe(writes.length);
		expect(mocks.dedicationChange).toHaveBeenCalledWith(
			expect.objectContaining({
				perekRanges: [{ low: 1, high: 2 }],
				helekIds: [1],
				parashaIds: [54],
				articleIds: [7],
				masora: true,
			}),
		);
		await flush();
	});

	it("replaces purposes and assignments on update, then invalidates both scope sets", async () => {
		mocks.queryOne.mockResolvedValue({ id: 9 });
		stubQueries({
			perek: [{ perek_id_low: 3, perek_id_high: 5, expires_at: null }],
			helek: [{ helek_id: 1, expires_at: null }],
			parasha: [{ parasha_id: 3, expires_at: null }],
			article: [{ article_id: 7, expires_at: null }],
			entry: [{ entry_id: "old-entry", expires_at: null }],
			masora: [{ expires_at: null }],
		});
		await updateDedication({
			data: {
				id: 9,
				subject: "שמעון",
				purposeTypeIds: [2, 3],
				targets: [{ kind: "parasha", parashaId: 2 }],
			},
		});
		expect(mocks.txExecute).toHaveBeenCalledWith(
			mocks.conn,
			"INSERT INTO tanah_dedication_dedication_type (dedication_id, dedication_type_id) VALUES (?, ?)",
			[9, 3],
		);
		expect(mocks.dedicationChange).toHaveBeenCalledWith(
			expect.objectContaining({
				id: 9,
				perekRanges: [{ low: 3, high: 5 }],
				helekIds: [1],
				articleIds: [7],
				entryIds: ["old-entry"],
				masora: true,
				parashaIds: [3, 2],
			}),
		);
		await flush();
	});

	it("does not publish invalidation or arm expiry after a failed transaction", async () => {
		mocks.txExecute.mockRejectedValueOnce(new Error("write failed"));
		await expect(
			createDedication({
				data: {
					subject: "ראובן",
					purposeTypeIds: [],
					targets: [{ kind: "masora" }],
				},
			}),
		).rejects.toThrow("write failed");
		expect(mocks.revalidateWebsite).not.toHaveBeenCalled();
		expect(mocks.query).not.toHaveBeenCalled();
	});
});

describe("expiry scheduling regression cases", () => {
	beforeEach(() => {
		vi.useFakeTimers({
			toFake: [
				"setTimeout",
				"clearTimeout",
				"setInterval",
				"clearInterval",
				"Date",
			],
		});
		vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
	});

	it("serializes overlapping resyncs of the same dedication", async () => {
		const firstRead = deferred<unknown[]>();
		const finalDeadline = "2030-01-01 00:00:20";
		stubQueries({
			state: [
				{
					next_expiry: finalDeadline,
					next_live_expiry: finalDeadline,
					has_elapsed: 0,
				},
			],
		});
		mocks.query.mockReturnValueOnce(firstRead.promise);
		const first = syncDedicationExpiry(9, false);
		const second = syncDedicationExpiry(9, false);
		await flush();
		expect(mocks.query).toHaveBeenCalledTimes(1);
		firstRead.resolve([{ next_expiry: "2030-01-01 00:00:10", has_elapsed: 0 }]);
		await Promise.all([first, second]);
		expect(mocks.query).toHaveBeenCalledTimes(2);
		expect(vi.getTimerCount()).toBe(1);
		await vi.advanceTimersByTimeAsync(10_000);
		expect(mocks.query).toHaveBeenCalledTimes(2);
	});

	it("cancels the previous wake when an expiry is moved or removed", async () => {
		stubQueries({
			state: [{ next_expiry: "2030-01-01 00:00:10", has_elapsed: 0 }],
		});
		await syncDedicationExpiry(9);
		expect(vi.getTimerCount()).toBe(1);
		stubQueries({
			state: [{ next_expiry: "2030-01-01 00:00:20", has_elapsed: 0 }],
		});
		await syncDedicationExpiry(9);
		expect(vi.getTimerCount()).toBe(1);
		mocks.query.mockClear();
		await vi.advanceTimersByTimeAsync(10_000);
		expect(mocks.query).not.toHaveBeenCalled();
		stubQueries({});
		await syncDedicationExpiry(9);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("clears an abandoned wake and re-derives a deleted dedication's state", async () => {
		stubQueries({
			state: [{ next_expiry: "2030-01-01 00:00:10", has_elapsed: 0 }],
		});
		await syncDedicationExpiry(9);
		await syncDedicationExpiry(10);
		clearDedicationExpiry(9);
		clearDedicationExpiry(999);
		expect(vi.getTimerCount()).toBe(1);
		stubQueries({});
		await deleteDedication({ data: 10 });
		await flush();
		expect(vi.getTimerCount()).toBe(0);
	});

	it("re-arms a far-future expiry at the timer cap without prematurely invalidating", async () => {
		const liveDeadline = "2031-01-01 00:00:00";
		stubQueries({
			state: [
				{
					next_expiry: liveDeadline,
					next_live_expiry: liveDeadline,
					has_elapsed: 1,
				},
			],
			sefer: [{ sefer_id: 2, expires_at: "2029-12-01 00:00:00" }],
		});
		await syncDedicationExpiry(9, false);
		mocks.query.mockClear();
		await vi.advanceTimersByTimeAsync(2_147_483_647);
		expect(mocks.query).toHaveBeenCalledTimes(1);
		expect(vi.getTimerCount()).toBe(1);
		expect(mocks.revalidateWebsite).not.toHaveBeenCalled();
	});

	it("drains a running expiry sync, cancels timers and rejects new work on shutdown", async () => {
		const next = "2030-01-01 00:00:10";
		stubQueries({
			state: [{ next_expiry: next, has_elapsed: 0 }],
			sefer: [{ sefer_id: 1, expires_at: null }],
		});
		await syncDedicationExpiry(9);
		expect(vi.getTimerCount()).toBe(1);

		const expiryState = deferred<unknown[]>();
		mocks.query.mockReturnValueOnce(expiryState.promise);
		const inFlight = syncDedicationExpiry(10);
		const drained = vi.fn();
		const drain = drainDedicationExpiry().then(drained);
		await syncDedicationExpiry(11);
		expect(vi.getTimerCount()).toBe(0);
		expect(mocks.query).toHaveBeenCalledTimes(2);
		expect(drained).not.toHaveBeenCalled();

		expiryState.resolve([
			{
				next_expiry: next,
				has_elapsed: 1,
				parent_expiry: "2030-01-01 00:00:00",
			},
		]);
		await Promise.all([inFlight, drain]);
		expect(mocks.dedicationChange).toHaveBeenCalledWith(
			expect.objectContaining({ id: 10 }),
		);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("retries a failed state query without rejecting the caller", async () => {
		const error = new Error("database unavailable");
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		mocks.query.mockRejectedValueOnce(error);
		const parentExpiry = "2030-01-01 00:00:00";
		stubQueries({
			state: [
				{ next_expiry: null, has_elapsed: 1, parent_expiry: parentExpiry },
			],
			sefer: [{ sefer_id: 1, expires_at: null }],
		});
		try {
			await expect(syncDedicationExpiry(9)).resolves.toBeUndefined();
			expect(log).toHaveBeenCalledWith(
				"dedication expiry state failed for 9:",
				error,
			);
			expect(vi.getTimerCount()).toBe(1);
			expect(mocks.revalidateWebsite).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(30_000);
			expect(mocks.revalidateWebsite).toHaveBeenCalledExactlyOnceWith([
				{
					changes: [
						expect.objectContaining({
							kind: "dedication",
							id: 9,
							seferIds: [1],
						}),
					],
					immediate: true,
				},
			]);
		} finally {
			log.mockRestore();
		}
	});

	it("keeps an already-due clock when a save runs before the timer callback", async () => {
		const expiry = "2030-01-01 00:00:10";
		stubQueries({
			state: [
				{ next_expiry: expiry, next_live_expiry: expiry, has_elapsed: 0 },
			],
		});
		await syncDedicationExpiry(9);
		expect(vi.getTimerCount()).toBe(1);
		vi.setSystemTime(new Date("2030-01-01T00:00:10Z"));
		stubQueries({
			state: [{ next_expiry: null, has_elapsed: 1, parent_expiry: expiry }],
			sefer: [{ sefer_id: 1, expires_at: null }],
		});

		await syncDedicationExpiry(9, false);

		expect(mocks.revalidateWebsite).toHaveBeenCalledExactlyOnceWith([
			{
				changes: [
					expect.objectContaining({ kind: "dedication", id: 9, seferIds: [1] }),
				],
				immediate: true,
			},
		]);
	});

	it.each(["snapshot retry", "mutation resync"] as const)(
		"includes the live scope when SQL for a %s crosses its deadline",
		async (trigger) => {
			vi.setSystemTime(new Date("2030-01-01T00:00:00.950Z"));
			const liveDeadline = "2030-01-01 00:00:31";
			const snapshot = {
				id: "failed-bereshit",
				expiresAt: "2030-01-01 00:00:00",
				targets: [{ kind: "sefer", seferId: 1 }],
			};
			stubQueries({
				state: [
					{
						next_expiry: liveDeadline,
						next_live_expiry: liveDeadline,
						has_elapsed: 0,
						snapshots: [snapshot],
					},
				],
			});
			mocks.revalidateWebsite.mockResolvedValueOnce(false);
			await syncDedicationExpiry(9, false);
			expect(vi.getTimerCount()).toBe(1);

			const pendingRead = deferred<unknown[]>();
			stubQueries({
				sefer: [{ sefer_id: 2, expires_at: liveDeadline }],
			});
			mocks.query.mockReturnValueOnce(pendingRead.promise);
			let running: Promise<void> | undefined;
			if (trigger === "snapshot retry") {
				await vi.advanceTimersByTimeAsync(30_000);
			} else {
				await vi.advanceTimersByTimeAsync(29_999);
				running = syncDedicationExpiry(9, false);
				await flush();
			}
			expect(Date.now()).toBeLessThan(Date.parse("2030-01-01T00:00:31Z"));
			expect(mocks.query).toHaveBeenLastCalledWith(
				expect.stringContaining("MIN(CASE"),
				expect.any(Array),
			);
			expect(mocks.revalidateWebsite).toHaveBeenCalledTimes(1);

			pendingRead.resolve([
				{
					next_expiry: null,
					next_live_expiry: null,
					has_elapsed: 1,
					observed_at: "2030-01-01 00:00:31",
					snapshots: [snapshot],
				},
			]);
			await running;
			await flush();
			expect(mocks.revalidateWebsite).toHaveBeenCalledTimes(2);
			expect(mocks.revalidateWebsite).toHaveBeenLastCalledWith([
				{
					immediate: true,
					changes: [expect.objectContaining({ id: 9, seferIds: [1, 2] })],
				},
			]);
			expect(vi.getTimerCount()).toBe(0);
		},
	);

	it("carries the live deadline through failed resync and callback reads", async () => {
		const expiry = "2030-01-01 00:00:10";
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			stubQueries({
				state: [
					{ next_expiry: expiry, next_live_expiry: expiry, has_elapsed: 0 },
				],
			});
			await syncDedicationExpiry(9, false);
			mocks.query.mockRejectedValueOnce(
				new Error("could not start the resync read"),
			);
			await syncDedicationExpiry(9, false);
			mocks.query.mockRejectedValueOnce(
				new Error("could not read the deadline"),
			);
			await vi.advanceTimersByTimeAsync(10_000);
			expect(log).toHaveBeenCalledTimes(2);
			expect(mocks.revalidateWebsite).not.toHaveBeenCalled();
			expect(vi.getTimerCount()).toBe(1);

			stubQueries({
				state: [{ next_expiry: null, next_live_expiry: null, has_elapsed: 1 }],
				sefer: [{ sefer_id: 2, expires_at: expiry }],
			});
			await vi.advanceTimersByTimeAsync(30_000);
			expect(mocks.revalidateWebsite).toHaveBeenCalledExactlyOnceWith([
				{
					immediate: true,
					changes: [expect.objectContaining({ id: 9, seferIds: [2] })],
				},
			]);
			expect(vi.getTimerCount()).toBe(0);
		} finally {
			log.mockRestore();
		}
	});

	it("does not invalidate other elapsed scopes at a snapshot-only wake", async () => {
		const expiry = "2030-01-01 00:00:10";
		const sefer = [{ sefer_id: 2, expires_at: "2029-12-01 00:00:00" }];
		stubQueries({
			state: [
				{
					next_expiry: expiry,
					next_live_expiry: null,
					has_elapsed: 1,
				},
			],
			sefer,
		});
		await syncDedicationExpiry(9, false);
		stubQueries({
			state: [
				{
					next_expiry: null,
					next_live_expiry: null,
					has_elapsed: 1,
					snapshots: [
						{
							id: "snapshot-only",
							expiresAt: expiry,
							targets: [{ kind: "sefer", seferId: 1 }],
						},
					],
				},
			],
			sefer,
		});
		await vi.advanceTimersByTimeAsync(10_000);
		expect(mocks.revalidateWebsite).toHaveBeenCalledExactlyOnceWith([
			{
				immediate: true,
				changes: [expect.objectContaining({ id: 9, seferIds: [1] })],
			},
		]);
	});

	it.each(["target read failed", "Unknown dedication assignment kind"])(
		"retries an expired scope lookup even when there is no later expiry (%s)",
		async (message) => {
			const log = vi.spyOn(console, "error").mockImplementation(() => {});
			mocks.query.mockImplementation(async (sql) => {
				if (sql.includes("MIN(CASE"))
					return [{ next_expiry: null, has_elapsed: 1 }];
				if (sql.includes("FROM website_dedication_expiry_receipt")) return [];
				if (message === "target read failed") throw new Error(message);
				return [{ kind: "unsupported" }];
			});
			try {
				await expect(syncDedicationExpiry(9)).resolves.toBeUndefined();
				expect(log).toHaveBeenCalledWith(
					"dedication expiry flush failed for 9:",
					expect.objectContaining({ message }),
				);
				expect(vi.getTimerCount()).toBe(1);
				expect(mocks.revalidateWebsite).not.toHaveBeenCalled();
				stubQueries({
					state: [
						{
							next_expiry: null,
							has_elapsed: 1,
							parent_expiry: "2030-01-01 00:00:00",
						},
					],
					sefer: [{ sefer_id: 2, expires_at: null }],
				});
				await vi.advanceTimersByTimeAsync(30_000);
				expect(mocks.revalidateWebsite).toHaveBeenCalledExactlyOnceWith([
					{
						changes: [
							expect.objectContaining({
								kind: "dedication",
								id: 9,
								seferIds: [2],
							}),
						],
						immediate: true,
					},
				]);
			} finally {
				log.mockRestore();
			}
		},
	);

	it("retries the exact live expiry when both publication and retry storage fail", async () => {
		const publishError = new Error("website connection lost");
		const retainError = new Error("snapshot table unavailable");
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const expired = "2030-01-01 00:00:00";
		const future = "2030-01-01 00:02:00";
		stubQueries({
			state: [
				{ next_expiry: future, next_live_expiry: future, has_elapsed: 1 },
			],
			sefer: [{ sefer_id: 2, expires_at: expired }],
			article: [{ article_id: 41, expires_at: future }],
			masora: [{ expires_at: null }],
		});
		mocks.revalidateWebsite.mockRejectedValueOnce(publishError);
		mocks.txExecute.mockRejectedValueOnce(retainError);
		try {
			await expect(syncDedicationExpiry(9)).resolves.toBeUndefined();
			expect(log).toHaveBeenCalledWith(
				"dedication expiry flush failed for 9:",
				publishError,
			);
			expect(log).toHaveBeenCalledWith(
				"dedication expiry retry could not be retained for 9:",
				retainError,
			);
			expect(mocks.txExecute).toHaveBeenCalledTimes(1);
			expect(vi.getTimerCount()).toBe(1);
			await vi.advanceTimersByTimeAsync(30_000);
			const request = [
				{
					changes: [
						expect.objectContaining({
							id: 9,
							seferIds: [2],
							articleIds: [],
							masora: false,
						}),
					],
					immediate: true,
				},
			];
			expect(mocks.revalidateWebsite.mock.calls).toEqual([
				[request],
				[request],
			]);
			expect(mocks.txExecute).toHaveBeenLastCalledWith(
				mocks.conn,
				expect.stringContaining(
					"INSERT IGNORE INTO website_dedication_expiry_receipt",
				),
				[9, JSON.stringify([{ expiresAt: expired, scopeKey: "sefer:2" }])],
			);
		} finally {
			log.mockRestore();
		}
	});

	it("invalidates all dedication caches when a cascade removed the last live scope", async () => {
		stubQueries({
			state: [
				{
					next_expiry: null,
					has_elapsed: 1,
					parent_expiry: "2030-01-01 00:00:00",
				},
			],
		});
		await syncDedicationExpiry(9);
		expect(mocks.revalidateWebsite).toHaveBeenCalledExactlyOnceWith([
			{ changes: [{ kind: "dedication", id: 9 }], immediate: true },
		]);
	});

	it("recovers a failed live-only clock expiry when a subject-only edit re-arms it", async () => {
		const expiresAt = "2030-01-01 00:00:00";
		const elapsed = {
			next_expiry: null,
			has_elapsed: 1,
			parent_expiry: expiresAt,
		};
		const sefer = [{ sefer_id: 1, expires_at: null }];
		mocks.revalidateWebsite.mockResolvedValueOnce(false);
		stubQueries({ state: [elapsed], sefer });
		await syncDedicationExpiry(9);
		expect(vi.getTimerCount()).toBe(1);
		const write = mocks.txExecute.mock.calls.find(([, sql]) =>
			sql.includes("INSERT INTO website_dedication_expiry_snapshot"),
		);
		expect(write?.[2]?.slice(0, 3)).toEqual([expect.any(String), 9, expiresAt]);
		const id = write?.[2]?.[0];
		const targets = JSON.parse(String(write?.[2]?.[3]));
		expect(targets).toEqual([{ kind: "sefer", seferId: 1, expiresAt: null }]);
		mocks.queryOne.mockResolvedValue({ expiresAt });
		stubQueries({
			state: [{ ...elapsed, snapshots: [{ id, expiresAt, targets }] }],
			sefer,
		});

		await updateDedication({
			data: {
				id: 9,
				subject: "שמעון",
				purposeTypeIds: [],
				expiresAt,
				targets: [{ kind: "sefer", seferId: 1 }],
			},
		});
		await flush();

		const [first, edit, retry] = mocks.revalidateWebsite.mock.calls.map(
			([requests]) => requests,
		);
		expect(first).toEqual([
			{
				immediate: true,
				changes: [expect.objectContaining({ id: 9, seferIds: [1] })],
			},
		]);
		expect(edit).toEqual([
			{ changes: [expect.objectContaining({ id: 9, seferIds: [1] })] },
		]);
		expect(retry).toEqual(first);
		expect(mocks.revalidateWebsite).toHaveBeenCalledTimes(3);
		expect(mocks.txExecute).toHaveBeenCalledWith(
			mocks.conn,
			expect.stringContaining(
				"INSERT IGNORE INTO website_dedication_expiry_receipt",
			),
			[9, JSON.stringify([{ expiresAt, scopeKey: "sefer:1" }])],
		);
		expect(mocks.txExecute).toHaveBeenCalledWith(
			mocks.conn,
			expect.stringContaining("DELETE FROM website_dedication_expiry_snapshot"),
			[JSON.stringify([id])],
		);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("retains an elapsed clock read obligation when a mutation resync interrupts its retry", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const expiresAt = "2030-01-01 00:00:00";
		try {
			mocks.query.mockRejectedValueOnce(new Error("database unavailable"));
			await syncDedicationExpiry(9);
			expect(vi.getTimerCount()).toBe(1);
			expect(mocks.revalidateWebsite).not.toHaveBeenCalled();
			stubQueries({
				state: [
					{ next_expiry: null, has_elapsed: 1, parent_expiry: expiresAt },
				],
				sefer: [{ sefer_id: 1, expires_at: null }],
			});
			await syncDedicationExpiry(9, false);
			expect(mocks.revalidateWebsite).toHaveBeenCalledExactlyOnceWith([
				{
					immediate: true,
					changes: [expect.objectContaining({ id: 9, seferIds: [1] })],
				},
			]);
		} finally {
			log.mockRestore();
		}
	});

	it("replays a failed unknown-scope fallback from durable storage after restart", async () => {
		const expiresAt = "2030-01-01 00:00:00";
		const state = {
			next_expiry: null,
			has_elapsed: 1,
			parent_expiry: expiresAt,
		};
		mocks.revalidateWebsite.mockResolvedValueOnce(false);
		stubQueries({ state: [state] });
		await syncDedicationExpiry(9);
		const write = mocks.txExecute.mock.calls.find(([, sql]) =>
			sql.includes("INSERT INTO website_dedication_expiry_snapshot"),
		);
		expect(write?.[2]).toEqual([expect.any(String), 9, expiresAt, "[]"]);
		__resetDedicationExpiryForTests();
		stubQueries({
			ids: [{ id: 9 }],
			state: [
				{
					next_expiry: null,
					has_elapsed: 0,
					snapshots: [{ id: write?.[2]?.[0], expiresAt, targets: [] }],
				},
			],
		});
		await rescanDedicationExpiries();
		expect(mocks.revalidateWebsite).toHaveBeenCalledTimes(2);
		expect(mocks.revalidateWebsite).toHaveBeenLastCalledWith([
			{ immediate: true, changes: [{ kind: "dedication", id: 9 }] },
		]);
		expect(mocks.txExecute).toHaveBeenCalledWith(
			mocks.conn,
			expect.stringContaining(
				"INSERT IGNORE INTO website_dedication_expiry_receipt",
			),
			[9, JSON.stringify([{ expiresAt, scopeKey: "*" }])],
		);
	});

	it("preserves old cross-sefer assignments and expiry through a restart", async () => {
		const originalExpiry = "2030-01-01 00:00:10";
		mocks.queryOne.mockResolvedValue({ expiresAt: originalExpiry });
		stubQueries({
			sefer: [{ sefer_id: 1, expires_at: "2030-01-01 00:00:20" }],
			state: [{ next_expiry: originalExpiry, has_elapsed: 0 }],
		});
		await updateDedication({
			data: {
				id: 9,
				subject: "שמעון",
				purposeTypeIds: [],
				expiresAt: "2030-01-01 00:00:30",
				targets: [{ kind: "sefer", seferId: 2 }],
			},
		});
		await flush();
		const snapshotWrite = mocks.txExecute.mock.calls.find(([, sql]) =>
			sql.startsWith("INSERT INTO website_dedication_expiry_snapshot"),
		);
		expect(snapshotWrite?.[2]?.slice(0, 3)).toEqual([
			expect.any(String),
			9,
			originalExpiry,
		]);
		expect(JSON.parse(String(snapshotWrite?.[2]?.[3]))).toEqual([
			{ kind: "sefer", seferId: 1, expiresAt: "2030-01-01 00:00:20" },
		]);
		expect(mocks.revalidateWebsite.mock.calls).toEqual([
			[
				[
					{
						changes: [expect.objectContaining({ seferIds: [1, 2] })],
					},
				],
			],
		]);
		__resetDedicationExpiryForTests();
		vi.setSystemTime(new Date("2030-01-01T00:00:11Z"));
		const snapshotId = snapshotWrite?.[2]?.[0];
		stubQueries({
			ids: [{ id: 9 }],
			sefer: [{ sefer_id: 2, expires_at: null }],
			state: [
				{
					next_expiry: "2030-01-01 00:00:30",
					has_elapsed: 0,
					snapshots: [
						{
							id: snapshotId,
							expiresAt: originalExpiry,
							targets: [{ kind: "sefer", seferId: 1 }],
						},
					],
				},
			],
		});
		mocks.revalidateWebsite.mockResolvedValue(true);
		await rescanDedicationExpiries();
		expect(mocks.revalidateWebsite).toHaveBeenLastCalledWith([
			{
				immediate: true,
				changes: [expect.objectContaining({ id: 9, seferIds: [1] })],
			},
		]);
		expect(mocks.txExecute).toHaveBeenCalledWith(
			mocks.conn,
			expect.stringContaining("DELETE FROM website_dedication_expiry_snapshot"),
			[JSON.stringify([snapshotId])],
		);
	});

	it("keeps a deleted dedication's due snapshot until delivery succeeds", async () => {
		stubQueries({
			state: [
				{
					next_expiry: null,
					has_elapsed: 0,
					snapshots: [
						{
							id: "old-snapshot",
							expiresAt: "2030-01-01 00:00:00",
							targets: [{ kind: "sefer", seferId: 1 }],
						},
					],
				},
			],
		});
		mocks.revalidateWebsite
			.mockResolvedValueOnce(false)
			.mockResolvedValue(true);
		await syncDedicationExpiry(9);
		expect(mocks.txExecute).not.toHaveBeenCalledWith(
			mocks.conn,
			expect.stringContaining("DELETE FROM website_dedication_expiry_snapshot"),
			expect.any(Array),
		);
		await vi.advanceTimersByTimeAsync(30_000);
		expect(mocks.revalidateWebsite).toHaveBeenCalledTimes(2);
		expect(mocks.txExecute).toHaveBeenCalledWith(
			mocks.conn,
			expect.stringContaining("DELETE FROM website_dedication_expiry_snapshot"),
			['["old-snapshot"]'],
		);
	});

	it("does not start clock work without website transport configuration", async () => {
		vi.stubEnv("REVALIDATE_SECRET", undefined);
		startDedicationExpiryDiscovery();
		await syncDedicationExpiry(9);
		await rescanDedicationExpiries();
		expect(mocks.query).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
	});

	it("recovers a newly created deadline from its snapshot after the initial state read fails", async () => {
		const expiresAt = "2030-01-01 00:00:10";
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			mocks.query.mockRejectedValueOnce(
				new Error("could not read the new clock"),
			);
			await createDedication({
				data: {
					subject: "ראובן",
					expiresAt,
					purposeTypeIds: [],
					targets: [{ kind: "masora" }],
				},
			});
			await flush();
			const snapshotWrite = mocks.txExecute.mock.calls.find(([, sql]) =>
				sql.includes("INSERT INTO website_dedication_expiry_snapshot"),
			);
			expect(snapshotWrite?.[1]).toContain(
				"CAST(? AS DATETIME) > UTC_TIMESTAMP()",
			);
			expect(snapshotWrite?.[2]?.slice(0, 3)).toEqual([
				expect.any(String),
				42,
				expiresAt,
			]);
			const id = snapshotWrite?.[2]?.[0];
			const targets = JSON.parse(String(snapshotWrite?.[2]?.[3]));
			expect(targets).toEqual([{ kind: "masora", expiresAt: null }]);
			expect(mocks.revalidateWebsite).toHaveBeenCalledExactlyOnceWith([
				{ changes: [expect.objectContaining({ id: 42, masora: true })] },
			]);

			stubQueries({
				state: [
					{
						next_expiry: null,
						next_live_expiry: null,
						has_elapsed: 1,
						parent_expiry: expiresAt,
						snapshots: [{ id, expiresAt, targets }],
					},
				],
			});
			await vi.advanceTimersByTimeAsync(30_000);
			expect(mocks.revalidateWebsite).toHaveBeenCalledTimes(2);
			expect(mocks.revalidateWebsite).toHaveBeenLastCalledWith([
				{
					immediate: true,
					changes: [expect.objectContaining({ id: 42, masora: true })],
				},
			]);
		} finally {
			log.mockRestore();
		}
	});

	it("uses indexed discovery after retrying a failed startup scan of live clocks", async () => {
		const expiresAt = "2030-01-01 00:00:00";
		stubQueries({
			ids: [{ id: 9 }],
			sefer: [{ sefer_id: 2, expires_at: expiresAt }],
			state: [{ next_expiry: null, next_live_expiry: null, has_elapsed: 1 }],
		});
		mocks.query.mockRejectedValueOnce(
			new Error("could not scan the live clocks at boot"),
		);
		startDedicationExpiryDiscovery();
		await expect(rescanDedicationExpiries()).rejects.toThrow("at boot");
		expect(mocks.revalidateWebsite).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(30_000);
		expect(mocks.revalidateWebsite).toHaveBeenCalledExactlyOnceWith([
			{
				immediate: true,
				changes: [expect.objectContaining({ id: 9, seferIds: [2] })],
			},
		]);
		await vi.advanceTimersByTimeAsync(30_000);
		const fullScans = mocks.query.mock.calls.filter(([sql]) =>
			sql.startsWith("SELECT DISTINCT"),
		);
		expect(fullScans).toHaveLength(2);
		expect(mocks.query).toHaveBeenLastCalledWith(
			expect.stringContaining("GROUP BY dedication_id"),
		);
		expect(mocks.revalidateWebsite).toHaveBeenCalledTimes(1);
	});

	it("discovers a deadline inserted by the API and waits until it is due", async () => {
		const expiry = "2030-01-01 00:00:35";
		const due = Date.parse("2030-01-01T00:00:35Z");
		mocks.query.mockImplementation(async (sql) => {
			if (sql.startsWith("SELECT DISTINCT")) return [];
			if (sql.includes("GROUP BY dedication_id")) return [{ id: 9, expiry }];
			if (sql.includes("FROM website_dedication_expiry_receipt")) return [];
			if (Date.now() < due) return [{ next_expiry: expiry, has_elapsed: 0 }];
			return [
				{
					next_expiry: null,
					has_elapsed: 0,
					snapshots: [
						{
							id: "api-snapshot",
							expiresAt: expiry,
							targets: [{ kind: "sefer", seferId: 1 }],
						},
					],
				},
			];
		});
		mocks.revalidateWebsite.mockResolvedValue(true);
		await rescanDedicationExpiries();
		startDedicationExpiryDiscovery();
		await vi.advanceTimersByTimeAsync(34_999);
		expect(mocks.revalidateWebsite).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(mocks.revalidateWebsite).toHaveBeenCalledExactlyOnceWith([
			{
				immediate: true,
				changes: [expect.objectContaining({ id: 9, seferIds: [1] })],
			},
		]);
	});

	it("skips overlapping discovery reads and retries the failed pass on the next tick", async () => {
		const discovery = deferred<unknown[]>();
		const error = new Error("snapshot index read failed");
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			stubQueries({});
			await rescanDedicationExpiries();
			mocks.query.mockClear().mockReturnValueOnce(discovery.promise);
			startDedicationExpiryDiscovery();
			await vi.advanceTimersByTimeAsync(60_000);
			expect(mocks.query).toHaveBeenCalledExactlyOnceWith(
				expect.stringContaining("GROUP BY dedication_id"),
			);
			discovery.reject(error);
			await flush();
			expect(log).toHaveBeenCalledWith(
				"dedication expiry snapshot discovery failed:",
				error,
			);
			await vi.advanceTimersByTimeAsync(30_000);
			expect(mocks.query).toHaveBeenCalledTimes(2);
		} finally {
			log.mockRestore();
		}
	});

	it("skips discovery work for dedications already synchronized or waiting for an earlier wake", async () => {
		const stateRead = deferred<unknown[]>();
		const alreadyArmed = "2030-01-01 00:00:59";
		const discovered = "2030-01-01 00:01:00";
		mocks.query.mockImplementation(async (sql, params) => {
			if (sql.startsWith("SELECT DISTINCT")) return [];
			if (sql.includes("GROUP BY dedication_id"))
				return [
					{ id: 9, expiry: discovered },
					{ id: 10, expiry: discovered },
				];
			if (params?.[0] === 10) return stateRead.promise;
			return [{ next_expiry: alreadyArmed, has_elapsed: 0 }];
		});
		await rescanDedicationExpiries();
		await syncDedicationExpiry(9, false);
		const inFlight = syncDedicationExpiry(10, false);
		startDedicationExpiryDiscovery();
		try {
			await vi.advanceTimersByTimeAsync(30_000);
			expect(
				mocks.query.mock.calls
					.filter(([sql]) => sql.includes("MIN(CASE"))
					.map(([, params]) => params?.[0]),
			).toEqual([9, 10]);
			expect(mocks.query).toHaveBeenLastCalledWith(
				expect.stringContaining("GROUP BY dedication_id"),
			);
		} finally {
			stateRead.resolve([]);
			await inFlight;
		}
	});

	it("does not take a fresh snapshot of an acknowledged deadline when moving a dedication", async () => {
		const expiry = "2029-12-31 00:00:00";
		mocks.queryOne.mockResolvedValue({ expiresAt: expiry });
		stubQueries({
			sefer: [{ sefer_id: 1, expires_at: null }],
			receipts: [{ expiresAt: expiry, scopeKey: "sefer:1" }],
			state: [{ next_expiry: null, has_elapsed: 1, parent_expiry: expiry }],
		});
		await updateDedication({
			data: {
				id: 9,
				subject: "שמעון",
				purposeTypeIds: [],
				expiresAt: null,
				targets: [{ kind: "sefer", seferId: 2 }],
			},
		});
		await flush();
		expect(
			mocks.txExecute.mock.calls.some(([, sql]) =>
				sql.includes("INSERT INTO website_dedication_expiry_snapshot"),
			),
		).toBe(false);
		expect(mocks.revalidateWebsite).toHaveBeenCalledExactlyOnceWith([
			{ changes: [expect.objectContaining({ seferIds: [1, 2] })] },
		]);
	});

	it("uses recovered targets instead of global invalidation on the wake and on another boot", async () => {
		const expiresAt = "2030-01-01 00:00:00";
		const elapsed = {
			next_expiry: null,
			has_elapsed: 1,
			parent_expiry: expiresAt,
		};
		stubQueries({
			ids: [{ id: 9 }],
			state: [
				{
					...elapsed,
					snapshots: [
						{
							id: "old",
							expiresAt,
							targets: [{ kind: "entry", entryId: "entry-1" }],
						},
					],
				},
			],
		});
		await rescanDedicationExpiries();
		expect(mocks.revalidateWebsite).toHaveBeenCalledExactlyOnceWith([
			{
				immediate: true,
				changes: [expect.objectContaining({ id: 9, entryIds: ["entry-1"] })],
			},
		]);
		const receiptWrite = mocks.txExecute.mock.calls.find(([, sql]) =>
			sql.includes("INSERT IGNORE INTO website_dedication_expiry_receipt"),
		);
		const receipts = JSON.parse(String(receiptWrite?.[2]?.[1]));
		expect(receipts).toEqual([
			{ expiresAt, scopeKey: "entry:entry-1" },
			{ expiresAt, scopeKey: "*" },
		]);
		stubQueries({ ids: [{ id: 9 }], state: [elapsed], receipts });
		await rescanDedicationExpiries();
		expect(mocks.revalidateWebsite).toHaveBeenCalledTimes(1);
	});

	it("only removes the confirmed snapshot while an edit captures another copy", async () => {
		const expiresAt = "2030-01-01 00:00:00";
		const snapshot = {
			id: "in-flight",
			expiresAt,
			targets: [{ kind: "entry", entryId: "entry-1" }],
		};
		const state = { next_expiry: null, has_elapsed: 0 };
		stubQueries({ state: [{ ...state, snapshots: [snapshot] }] });
		const result = deferred<boolean>();
		mocks.revalidateWebsite.mockReturnValueOnce(result.promise);
		const running = syncDedicationExpiry(9);
		await flush();
		stubQueries({
			state: [
				{ ...state, snapshots: [{ ...snapshot, id: "concurrent-copy" }] },
			],
			receipts: [{ expiresAt, scopeKey: "entry:entry-1" }],
		});
		result.resolve(true);
		await running;
		expect(mocks.txExecute).toHaveBeenCalledWith(
			mocks.conn,
			expect.stringContaining("DELETE FROM website_dedication_expiry_snapshot"),
			['["in-flight"]'],
		);
		await syncDedicationExpiry(9, false);
		expect(mocks.revalidateWebsite).toHaveBeenCalledTimes(1);
		expect(mocks.txExecute).toHaveBeenLastCalledWith(
			mocks.conn,
			expect.stringContaining("DELETE FROM website_dedication_expiry_snapshot"),
			['["concurrent-copy"]'],
		);
	});
});

describe("listDedications", () => {
	it("requires a live target for the active tab", async () => {
		stubQueries({ dedication: [] });

		await listDedications({ data: { show: "active" } });

		const [sql] = mocks.query.mock.calls[0] as [string];
		expect(sql).toContain("d.expires_at > UTC_TIMESTAMP()");
		expect(sql).toContain("lt.dedication_id IS NOT NULL");
		expect(sql).toContain("FROM tanah_sefer_dedication");
		expect(sql).toContain("FROM tanah_masora_dedication");
	});

	it("treats rows with no live target as expired", async () => {
		stubQueries({ dedication: [] });

		await listDedications({ data: { show: "expired" } });

		const [sql] = mocks.query.mock.calls[0] as [string];
		expect(sql).toContain("d.expires_at <= UTC_TIMESTAMP()");
		expect(sql).toContain("OR lt.dedication_id IS NULL");
		// The badge mirrors the tab rule — assignment expiry counts too.
		expect(sql).toContain("AS expired");
	});

	it("enriches rows with purposes and target labels", async () => {
		stubQueries({
			dedication: [{ id: 9, subject: "ראובן", expires_at: null, expired: 0 }],
			purposeLink: [{ dedication_id: 9, dedication_type_id: 2 }],
			type: [
				{ id: 1, description: 'לע"נ' },
				{ id: 2, description: "לרפואה" },
			],
			sefer: [{ dedication_id: 9, sefer_id: 3, expires_at: null }],
			seferNames: [{ id: 3, name: "ויקרא" }],
		});

		const out = await listDedications({ data: {} });

		expect(out).toHaveLength(1);
		expect(out[0].purposes).toEqual(["לרפואה"]);
		expect(out[0].purposeTypeIds).toEqual([2]);
		expect(out[0].expired).toBe(false);
		expect(out[0].targets[0]).toMatchObject({
			kind: "sefer",
			seferId: 3,
			label: "ספר ויקרא",
		});
	});

	it("lists without a filter payload", async () => {
		stubQueries({ dedication: [] });
		await expect(listDedications({ data: undefined })).resolves.toEqual([]);
	});
});

describe("getDedication", () => {
	it("returns null for a missing row", async () => {
		stubQueries({ dedication: [] });
		await expect(getDedication({ data: 5 })).resolves.toBeNull();
	});

	it("marks a row expired when every assignment lapsed", async () => {
		stubQueries({
			dedication: [{ id: 5, subject: "x", expires_at: null, expired: 1 }],
		});
		const out = await getDedication({ data: 5 });
		expect(out?.expired).toBe(true);
	});
});

describe("createDedication", () => {
	it("rejects an empty subject before touching the DB", async () => {
		await expect(
			createDedication({
				data: {
					subject: "  ",
					purposeTypeIds: [],
					targets: [{ kind: "masora" }],
				},
			}),
		).rejects.toThrow("שם המוקדש");
		expect(mocks.query).not.toHaveBeenCalled();
	});

	it("rejects a dedication with no targets", async () => {
		await expect(
			createDedication({
				data: { subject: "x", purposeTypeIds: [], targets: [] },
			}),
		).rejects.toThrow("יעד אחד");
	});

	it("rejects an unknown sefer target", async () => {
		stubQueries({ missing: { sefer: [99] } });
		await expect(
			createDedication({
				data: {
					subject: "x",
					purposeTypeIds: [],
					targets: [{ kind: "sefer", seferId: 99 }],
				},
			}),
		).rejects.toThrow("ספר 99 לא קיים");
	});

	it("writes the row, links, invalidates, and arms the expiry sync", async () => {
		mocks.queryOne.mockResolvedValue({ id: 3 });
		stubQueries({ state: [{ next_expiry: null, has_elapsed: 0 }] });

		const out = await createDedication({
			data: {
				subject: "ראובן",
				purposeTypeIds: [2],
				targets: [{ kind: "sefer", seferId: 3 }],
			},
		});

		expect(out.id).toBe(42);
		const written = mocks.txExecute.mock.calls.map(([, sql]) => sql);
		expect(written.some((s) => s.includes("INTO tanah_dedication "))).toBe(
			true,
		);
		expect(written.some((s) => s.includes("INTO tanah_sefer_dedication"))).toBe(
			true,
		);
		expect(
			written.some((s) => s.includes("INTO tanah_dedication_dedication_type")),
		).toBe(true);
		expect(mocks.dedicationChange).toHaveBeenCalledWith(
			expect.objectContaining({ id: 42, seferIds: [3] }),
		);
		await flush();
		const sqls = mocks.query.mock.calls.map(([sql]) => sql as string);
		// Post-commit expiry sync re-derived the earliest expiry (#2731).
		expect(sqls.some((s) => s.includes("MIN(CASE"))).toBe(true);
	});
});

describe("updateDedication", () => {
	it("rejects a missing dedication", async () => {
		mocks.queryOne.mockResolvedValue(null);
		await expect(
			updateDedication({
				data: {
					id: 9,
					subject: "x",
					purposeTypeIds: [],
					targets: [{ kind: "masora" }],
				},
			}),
		).rejects.toThrow("ההקדשה לא נמצאה");
	});

	it("merges old and new scopes into the invalidation", async () => {
		mocks.queryOne.mockResolvedValue({ id: 9 });
		stubQueries({
			sefer: [{ dedication_id: 9, sefer_id: 4, expires_at: null }],
			state: [{ next_expiry: "2030-01-01 00:00:00", has_elapsed: 0 }],
		});

		await updateDedication({
			data: {
				id: 9,
				subject: "y",
				purposeTypeIds: [],
				targets: [{ kind: "sefer", seferId: 7 }],
			},
		});

		expect(mocks.dedicationChange).toHaveBeenCalledWith(
			expect.objectContaining({
				id: 9,
				seferIds: expect.arrayContaining([4, 7]),
			}),
		);
	});
});

describe("deleteDedication", () => {
	it("does not write expiry records or delete rows when the dedication is already gone", async () => {
		stubQueries({});
		mocks.queryOne.mockResolvedValue(null);
		await expect(deleteDedication({ data: 9 })).resolves.toEqual({ id: 9 });
		await flush();
		expect(mocks.txExecute).not.toHaveBeenCalled();
		expect(
			mocks.query.mock.calls.some(([sql]) => sql.includes("AS kind")),
		).toBe(false);
	});

	it("captures the assignment set before the cascade", async () => {
		stubQueries({
			sefer: [{ dedication_id: 9, sefer_id: 4, expires_at: null }],
		});

		await deleteDedication({ data: 9 });

		const written = mocks.txExecute.mock.calls.map(([, sql]) => sql);
		expect(
			written.some((s) => s.includes("DELETE FROM tanah_dedication")),
		).toBe(true);
		expect(mocks.dedicationChange).toHaveBeenCalledWith(
			expect.objectContaining({ id: 9, seferIds: [4] }),
		);
	});
});

describe("rescanDedicationExpiries", () => {
	it("waits for a running boot scan without starting more syncs on shutdown", async () => {
		const rows = deferred<unknown[]>();
		mocks.query.mockReturnValueOnce(rows.promise);
		const rescan = rescanDedicationExpiries();
		const drained = vi.fn();
		const drain = drainDedicationExpiry().then(drained);
		await rescanDedicationExpiries();
		expect(drained).not.toHaveBeenCalled();

		rows.resolve([{ id: 9 }]);
		await Promise.all([rescan, drain]);
		expect(mocks.query).toHaveBeenCalledTimes(1);
	});

	it("flushes the scope invalidation for an expiry that elapsed while down", async () => {
		stubQueries({
			ids: [{ id: 9 }],
			state: [
				{
					next_expiry: null,
					has_elapsed: 1,
					parent_expiry: "2000-01-01 00:00:00",
				},
			],
			sefer: [{ dedication_id: 9, sefer_id: 4, expires_at: null }],
		});

		await rescanDedicationExpiries();

		expect(mocks.dedicationChange).toHaveBeenCalledWith(
			expect.objectContaining({ id: 9, seferIds: [4] }),
		);
		expect(mocks.revalidateWebsite).toHaveBeenCalled();
	});

	it("arms a wake-up at the earliest future expiry and fires it", async () => {
		// Only the arm clock is faked — setImmediate stays real so the
		// fire-and-forget sync chain can drain between assertions.
		vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
		vi.setSystemTime(new Date("2029-12-31T23:59:59Z"));
		let stateCalls = 0;
		stubQueries({ ids: [{ id: 9 }] });
		mocks.query.mockImplementation(async (sql: string) => {
			if (sql.startsWith("SELECT DISTINCT")) return [{ id: 9 }];
			if (sql.includes("MIN(CASE")) {
				stateCalls += 1;
				return stateCalls === 1
					? [
							{
								next_expiry: "2030-01-01 00:00:00",
								next_live_expiry: "2030-01-01 00:00:00",
								has_elapsed: 0,
							},
						]
					: [
							{
								next_expiry: null,
								has_elapsed: 1,
								parent_expiry: "2030-01-01 00:00:00",
							},
						];
			}
			if (sql.startsWith("SELECT 'perek' AS kind"))
				return [{ kind: "sefer", sefer_id: 1, expires_at: null }];
			return [];
		});

		await rescanDedicationExpiries();
		expect(mocks.revalidateWebsite).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(
			Date.parse("2030-01-01T00:00:00.000Z") - Date.now() + 1000,
		);
		await flush();

		expect(mocks.dedicationChange).toHaveBeenCalledWith(
			expect.objectContaining({ id: 9 }),
		);
		expect(mocks.revalidateWebsite).toHaveBeenCalled();
	});

	it("re-derives state on update so a moved expiry re-arms", async () => {
		mocks.queryOne.mockResolvedValue({ id: 9 });
		stubQueries({
			state: [{ next_expiry: "2030-01-01 00:00:00", has_elapsed: 0 }],
		});

		await updateDedication({
			data: {
				id: 9,
				subject: "y",
				purposeTypeIds: [],
				targets: [{ kind: "masora" }],
			},
		});
		await flush();

		const sqls = mocks.query.mock.calls.map(([sql]) => sql as string);
		expect(sqls.some((s) => s.includes("MIN(CASE"))).toBe(true);
	});
});

describe("changeFromTargets", () => {
	it("maps every target kind into its invalidation bucket", () => {
		expect(
			changeFromTargets([
				{ kind: "perek", perekIdLow: 1, perekIdHigh: 3 },
				{ kind: "sefer", seferId: 4 },
				{ kind: "helek", helekId: 5 },
				{ kind: "parasha", parashaId: 6 },
				{ kind: "article", articleId: 7 },
				{ kind: "entry", entryId: " E-1 " },
				{ kind: "masora" },
			]),
		).toEqual({
			perekRanges: [{ low: 1, high: 3 }],
			seferIds: [4],
			helekIds: [5],
			parashaIds: [6],
			articleIds: [7],
			entryIds: ["e-1"],
			masora: true,
		});
	});

	it("defaults missing id fields to the zero/empty sentinels", () => {
		expect(
			changeFromTargets([
				{ kind: "perek" },
				{ kind: "sefer" },
				{ kind: "helek" },
				{ kind: "parasha" },
				{ kind: "article" },
				{ kind: "entry" },
			]),
		).toEqual({
			perekRanges: [{ low: 0, high: 0 }],
			seferIds: [0],
			helekIds: [0],
			parashaIds: [0],
			articleIds: [0],
			entryIds: [""],
			masora: false,
		});
	});
});

describe("validateReferenceTargets", () => {
	it("treats a missing sefer/helek id as zero and reports it missing", async () => {
		stubQueries({ missing: { sefer: [0], helek: [0] } });
		await expect(validateReferenceTargets([{ kind: "sefer" }])).rejects.toThrow(
			"ספר 0 לא קיים",
		);
		await expect(validateReferenceTargets([{ kind: "helek" }])).rejects.toThrow(
			"חלק 0 לא קיים",
		);
		expect(mocks.query).toHaveBeenCalledWith(
			expect.stringContaining("FROM tanah_sefer WHERE id"),
			["[0]"],
		);
	});

	it("treats absent perek/article/entry id fields as missing rows", async () => {
		stubQueries({
			missing: { perek: [0], article: [0], entry: [""] },
		});
		await expect(validateReferenceTargets([{ kind: "perek" }])).rejects.toThrow(
			"פרק",
		);
		await expect(
			validateReferenceTargets([{ kind: "perek", perekIdLow: 5 }]),
		).rejects.toThrow("פרק undefined");
		await expect(
			validateReferenceTargets([{ kind: "article" }]),
		).rejects.toThrow("מאמר");
		await expect(validateReferenceTargets([{ kind: "entry" }])).rejects.toThrow(
			"ערך תנכפדיה",
		);
	});

	it("accepts an entry id whose case differs from the stored uuid", async () => {
		stubQueries({});
		await expect(
			validateReferenceTargets([{ kind: "entry", entryId: "UPPER-UUID" }]),
		).resolves.toBeUndefined();
	});
});

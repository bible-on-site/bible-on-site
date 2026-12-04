import type { PoolConnection } from "mysql2/promise";
import { adminIsShuttingDown, onAdminShutdown } from "./admin-shutdown.server";
import { query, transaction, txQuery } from "./db";
import {
	acknowledgeDedicationExpiry,
	type DedicationExpiryReceipt,
	type DedicationExpirySnapshot,
	dedicationTargetKey,
	effectiveDedicationExpiry,
	ensureDedicationExpirySnapshots,
	expiryReceiptKey,
	readDedicationExpiryReceipts,
	retainFailedDedicationExpiries,
} from "./dedication-expiry-snapshots.server";
import type { AdminTarget, DedicationTargetInput } from "./dedications";
import { dedicationChange, revalidateWebsite } from "./website-revalidate";

// --- expiry-triggered invalidation (#2731) ----------------------------------
//
// This module is deliberately server-only: nothing it exports may be
// imported from a route/client file. `server/dedications.ts` is imported by
// /dedications for its createServerFns, so the TanStack transform ships any
// of its non-serverFn exports — and their transitive imports — to the
// client. The rescan/exported scheduler surface lives here so that module's
// client stub keeps zero server imports (a previous version exported
// `rescanDedicationExpiries` from the CRUD module and pulled mysql2 into
// the browser bundle, breaking hydration on every page).
//
// Dedication expiry is clock-driven, so an instant-precise expiry needs an
// invalidation when `expires_at` passes (the website loaders carry no time
// bound — a positive `unstable_cache` `revalidate` would convert every
// statically rendered route to ISR; src/lib/dedications/loaders.ts). The
// admin server arms one wake-up per dedication at its earliest future
// expiry (own row, any link row, or an old scope snapshot). At the wake-up
// the relevant scopes are invalidated independently of queued editor saves.
//
// Mutations save any removed clocks with their old target scope before the
// live rows change. Boot catch-up replays those snapshots after a restart,
// and a discovery pass picks up clocks saved by the separate API service.

/** Longest single `setTimeout` arm (~24.8 days); farther instants re-arm. */
const MAX_TIMER_MS = 2_147_483_647;
const SNAPSHOT_DISCOVERY_MS = 30_000;
const expiryTimers = new Map<
	number,
	{
		timer: ReturnType<typeof setTimeout>;
		at: number;
		liveDeadline: string | null;
		retryElapsed: boolean;
	}
>();
const expirySyncs = new Map<number, Promise<void>>();
const activeExpiryWork = new Set<Promise<void>>();
let discoveryTimer: ReturnType<typeof setInterval> | undefined;
let discoveringSnapshots = false;
let startupScan: Promise<void> | undefined;
let startupScanComplete = false;

function configured(): boolean {
	return !!(process.env.VITE_WEBSITE_URL && process.env.REVALIDATE_SECRET);
}

onAdminShutdown(async () => {
	clearExpiryScheduling();
	await Promise.allSettled(activeExpiryWork);
});

async function trackExpiryWork(run: () => Promise<void>): Promise<void> {
	if (adminIsShuttingDown()) return;
	const work = run();
	activeExpiryWork.add(work);
	try {
		await work;
	} finally {
		activeExpiryWork.delete(work);
	}
}

interface ExpiryState {
	/** Earliest still-future expiry across live rows and retained snapshots. */
	next: Date | null;
	/** Earliest still-future live deadline in the database's UTC format. */
	nextLiveDeadline: string | null;
	/** True when at least one stored expiry already elapsed. */
	elapsed: boolean;
	observedAt: string;
	parentExpiry: string | null;
	snapshots: DedicationExpirySnapshot[];
}

/** The `{changes}` payload members for one dedication's assignment set. */
export function changeFromTargets(
	targets: AdminTarget[] | DedicationTargetInput[],
) {
	const raw = targets as (DedicationTargetInput & { label?: string })[];
	return {
		perekRanges: raw
			.filter((t) => t.kind === "perek")
			.map((t) => ({ low: t.perekIdLow ?? 0, high: t.perekIdHigh ?? 0 })),
		seferIds: raw.filter((t) => t.kind === "sefer").map((t) => t.seferId ?? 0),
		helekIds: raw.filter((t) => t.kind === "helek").map((t) => t.helekId ?? 0),
		parashaIds: raw
			.filter((t) => t.kind === "parasha")
			.map((t) => t.parashaId ?? 0),
		articleIds: raw
			.filter((t) => t.kind === "article")
			.map((t) => t.articleId ?? 0),
		entryIds: raw
			.filter((t) => t.kind === "entry")
			.map((t) => t.entryId?.trim().toLowerCase() ?? ""),
		masora: raw.some((t) => t.kind === "masora"),
	};
}

/** Merge old ∪ new assignment sets — the invalidation covers both sides. */
export function mergeChanges(
	id: number,
	oldTargets: DedicationTargetInput[],
	newTargets: DedicationTargetInput[],
) {
	const oldChange = changeFromTargets(oldTargets);
	const newChange = changeFromTargets(newTargets);
	return {
		id,
		perekRanges: [...oldChange.perekRanges, ...newChange.perekRanges],
		seferIds: [...new Set([...oldChange.seferIds, ...newChange.seferIds])],
		helekIds: [...new Set([...oldChange.helekIds, ...newChange.helekIds])],
		parashaIds: [
			...new Set([...oldChange.parashaIds, ...newChange.parashaIds]),
		],
		articleIds: [
			...new Set([...oldChange.articleIds, ...newChange.articleIds]),
		],
		entryIds: [...new Set([...oldChange.entryIds, ...newChange.entryIds])],
		masora: oldChange.masora || newChange.masora,
	};
}

/** The raw assignment set of a dedication, pre-commit readable (delete path). */
export async function currentTargets(
	id: number,
	connection?: PoolConnection,
): Promise<DedicationTargetInput[]> {
	type TargetRow = {
		kind: DedicationTargetInput["kind"];
		perek_id_low?: number;
		perek_id_high?: number;
		sefer_id?: number;
		helek_id?: number;
		parasha_id?: number;
		article_id?: number;
		entry_id?: string;
		expires_at: string | null;
	};
	const sql = `SELECT 'perek' AS kind, perek_id_low, perek_id_high,
		NULL AS sefer_id, NULL AS helek_id, NULL AS parasha_id, NULL AS article_id, NULL AS entry_id,
		CAST(expires_at AS CHAR) AS expires_at
		FROM tanah_perek_dedication WHERE dedication_id = ?
		UNION ALL SELECT 'sefer', NULL, NULL, sefer_id, NULL, NULL, NULL, NULL, CAST(expires_at AS CHAR)
		FROM tanah_sefer_dedication WHERE dedication_id = ?
		UNION ALL SELECT 'helek', NULL, NULL, NULL, helek_id, NULL, NULL, NULL, CAST(expires_at AS CHAR)
		FROM tanah_helek_dedication WHERE dedication_id = ?
		UNION ALL SELECT 'parasha', NULL, NULL, NULL, NULL, parasha_id, NULL, NULL, CAST(expires_at AS CHAR)
		FROM tanah_parasha_dedication WHERE dedication_id = ?
		UNION ALL SELECT 'article', NULL, NULL, NULL, NULL, NULL, article_id, NULL, CAST(expires_at AS CHAR)
		FROM tanah_article_dedication WHERE dedication_id = ?
		UNION ALL SELECT 'entry', NULL, NULL, NULL, NULL, NULL, NULL, entry_id, CAST(expires_at AS CHAR)
		FROM tanahpedia_entry_dedication WHERE dedication_id = ?
		UNION ALL SELECT 'masora', NULL, NULL, NULL, NULL, NULL, NULL, NULL, CAST(expires_at AS CHAR)
		FROM tanah_masora_dedication WHERE dedication_id = ?`;
	const params = [id, id, id, id, id, id, id];
	const rows = connection
		? await txQuery<TargetRow>(connection, sql, params)
		: await query<TargetRow>(sql, params);
	return rows.map((row) => {
		const { kind, expires_at: expiresAt } = row;
		switch (kind) {
			case "perek":
				return {
					kind,
					expiresAt,
					perekIdLow: row.perek_id_low,
					perekIdHigh: row.perek_id_high,
				};
			case "sefer":
				return { kind, expiresAt, seferId: row.sefer_id };
			case "helek":
				return { kind, expiresAt, helekId: row.helek_id };
			case "parasha":
				return { kind, expiresAt, parashaId: row.parasha_id };
			case "article":
				return { kind, expiresAt, articleId: row.article_id };
			case "entry":
				return { kind, expiresAt, entryId: row.entry_id };
			case "masora":
				return { kind, expiresAt };
			default:
				throw new Error("Unknown dedication assignment kind");
		}
	});
}

async function dedicationExpiryState(
	connection: PoolConnection,
	id: number,
): Promise<ExpiryState> {
	const rows = await txQuery<{
		next_expiry: string | null;
		next_live_expiry: string | null;
		has_elapsed: number;
		observed_at: string;
		parent_expiry: string | null;
		snapshots: DedicationExpirySnapshot[] | null;
	}>(
		connection,
		`SELECT CAST(MIN(CASE WHEN e.expires_at > UTC_TIMESTAMP() THEN e.expires_at END) AS CHAR) AS next_expiry,
		        CAST(MIN(CASE WHEN e.live_row = 1 AND e.expires_at > UTC_TIMESTAMP() THEN e.expires_at END) AS CHAR) AS next_live_expiry,
		        MAX(e.live_row AND e.expires_at <= UTC_TIMESTAMP()) AS has_elapsed,
		        CAST(UTC_TIMESTAMP() AS CHAR) AS observed_at,
		        (SELECT CAST(expires_at AS CHAR) FROM tanah_dedication WHERE id = ?) AS parent_expiry,
		        (SELECT JSON_ARRAYAGG(JSON_OBJECT('id', id, 'expiresAt', CAST(expires_at AS CHAR), 'targets', targets))
		         FROM website_dedication_expiry_snapshot
		         WHERE dedication_id = ? AND expires_at <= UTC_TIMESTAMP()) AS snapshots
		 FROM (
		     SELECT expires_at, 1 AS live_row FROM tanah_dedication WHERE id = ?
		     UNION ALL SELECT expires_at, 1 FROM tanah_perek_dedication WHERE dedication_id = ?
		     UNION ALL SELECT expires_at, 1 FROM tanah_sefer_dedication WHERE dedication_id = ?
		     UNION ALL SELECT expires_at, 1 FROM tanah_helek_dedication WHERE dedication_id = ?
		     UNION ALL SELECT expires_at, 1 FROM tanah_parasha_dedication WHERE dedication_id = ?
		     UNION ALL SELECT expires_at, 1 FROM tanah_article_dedication WHERE dedication_id = ?
		     UNION ALL SELECT expires_at, 1 FROM tanahpedia_entry_dedication WHERE dedication_id = ?
		     UNION ALL SELECT expires_at, 1 FROM tanah_masora_dedication WHERE dedication_id = ?
		     UNION ALL SELECT expires_at, 0 FROM website_dedication_expiry_snapshot WHERE dedication_id = ?
		 ) e
		 WHERE e.expires_at IS NOT NULL`,
		[id, id, id, id, id, id, id, id, id, id, id],
	);
	const row = rows[0];
	return {
		next: row?.next_expiry
			? new Date(`${row.next_expiry.replace(" ", "T")}Z`)
			: null,
		nextLiveDeadline: row?.next_live_expiry ?? null,
		elapsed: row?.has_elapsed === 1,
		observedAt:
			row?.observed_at ??
			new Date().toISOString().slice(0, 19).replace("T", " "),
		parentExpiry: row?.parent_expiry ?? null,
		snapshots: row?.snapshots ?? [],
	};
}

/**
 * Re-derives one dedication's expiry state: flushes the scope invalidation
 * when an expiry already elapsed (the wake itself or a downtime gap) and
 * arms the next wake-up. Fire-and-forget from the mutation path — errors
 * are logged, never thrown into the editor's save response.
 */
export function syncDedicationExpiry(
	id: number,
	invalidateElapsed = true,
): Promise<void> {
	if (!configured()) return Promise.resolve();
	return trackExpiryWork(async () => {
		const previous = expirySyncs.get(id);
		const work = previous
			? previous.then(() => syncExpiry(id, invalidateElapsed))
			: syncExpiry(id, invalidateElapsed);
		expirySyncs.set(id, work);
		try {
			await work;
		} finally {
			if (expirySyncs.get(id) === work) expirySyncs.delete(id);
		}
	});
}

async function syncExpiry(
	id: number,
	invalidateElapsed: boolean,
): Promise<void> {
	const previous = expiryTimers.get(id);
	const liveDeadline = previous?.liveDeadline ?? null;
	let checkElapsed = invalidateElapsed || previous?.retryElapsed === true;
	clearDedicationExpiry(id);
	let state: ExpiryState;
	let liveTargets: DedicationTargetInput[] | null = null;
	let delivered: DedicationExpiryReceipt[] = [];
	try {
		await ensureDedicationExpirySnapshots();
		state = await transaction(async (connection) => {
			const read = await dedicationExpiryState(connection, id);
			// Taking a connection can cross a live deadline even when a retry
			// or editor resync began before it. Use the database observation,
			// independently of why or when the local timer woke.
			checkElapsed ||= liveDeadline !== null && liveDeadline <= read.observedAt;
			if (read.snapshots.length || (checkElapsed && read.elapsed))
				delivered = await readDedicationExpiryReceipts(connection, id);
			if (checkElapsed && read.elapsed) {
				try {
					liveTargets = await currentTargets(id, connection);
				} catch (error) {
					console.error(`dedication expiry flush failed for ${id}:`, error);
				}
			}
			return read;
		});
	} catch (error) {
		console.error(`dedication expiry state failed for ${id}:`, error);
		const now = Date.now();
		const liveWake = liveDeadline
			? Date.parse(`${liveDeadline.replace(" ", "T")}Z`)
			: Infinity;
		armExpiryTimer(
			id,
			Math.min(
				now + SNAPSHOT_DISCOVERY_MS,
				liveWake > now ? liveWake : Infinity,
			),
			liveDeadline,
			checkElapsed,
		);
		return;
	}
	const outcome = await publishOutstandingExpiries(
		id,
		state,
		liveTargets,
		delivered,
	);
	const missedLiveScopes = checkElapsed && state.elapsed && !liveTargets;
	const retryElapsed =
		missedLiveScopes || (checkElapsed && outcome === "retry-live");
	const next = state.next?.getTime() ?? Infinity;
	const retry =
		outcome === "complete" && !missedLiveScopes
			? Infinity
			: Date.now() + SNAPSHOT_DISCOVERY_MS;
	armExpiryTimer(
		id,
		Math.min(next, retry),
		state.nextLiveDeadline,
		retryElapsed,
	);
}

function armExpiryTimer(
	id: number,
	at: number,
	liveDeadline: string | null,
	retryElapsed: boolean,
) {
	if (!Number.isFinite(at) || adminIsShuttingDown()) return;
	const now = Date.now();
	const delay = Math.min(Math.max(0, at - now), MAX_TIMER_MS);
	const timer = setTimeout(() => {
		// Leave the known live deadline in place until the serialized sync
		// consumes it. An editor resync may run first and use the same context.
		if (expiryTimers.get(id)?.timer === timer)
			void syncDedicationExpiry(id, false);
	}, delay);
	timer.unref?.();
	expiryTimers.set(id, { timer, at: now + delay, liveDeadline, retryElapsed });
}

async function publishOutstandingExpiries(
	id: number,
	state: ExpiryState,
	liveTargets: DedicationTargetInput[] | null,
	delivered: DedicationExpiryReceipt[],
): Promise<"complete" | "retry" | "retry-live"> {
	const acknowledged = new Set(
		delivered.map(({ expiresAt, scopeKey }) =>
			expiryReceiptKey(expiresAt, scopeKey),
		),
	);
	const receipts = new Map<string, DedicationExpiryReceipt>();
	const scopes = new Map<string, DedicationTargetInput>();
	const retainedUnknownScopes = new Set<string>();
	const retryCandidates = new Map<string, DedicationTargetInput[]>();
	const unknownScopes = new Set<string>();
	const includeTarget = (
		target: DedicationTargetInput,
		expiresAt: string,
		snapshot: boolean,
	) => {
		const scopeKey = dedicationTargetKey(target);
		const key = expiryReceiptKey(expiresAt, scopeKey);
		if (acknowledged.has(key) || receipts.has(key)) return;
		receipts.set(key, { expiresAt, scopeKey });
		scopes.set(scopeKey, target);
		if (!snapshot) {
			const targets = retryCandidates.get(expiresAt) ?? [];
			targets.push(target);
			retryCandidates.set(expiresAt, targets);
		}
	};
	for (const { targets, expiresAt } of state.snapshots) {
		if (!targets.length) {
			unknownScopes.add(expiresAt);
			retainedUnknownScopes.add(expiresAt);
		}
		for (const target of targets) includeTarget(target, expiresAt, true);
	}
	for (const target of liveTargets ?? []) {
		const expiry = effectiveDedicationExpiry(state.parentExpiry, target);
		if (expiry && expiry <= state.observedAt)
			includeTarget(target, expiry, false);
	}
	const requests = [];
	if (scopes.size > 0) {
		requests.push({
			...dedicationChange({ id, ...changeFromTargets([...scopes.values()]) }),
			immediate: true,
		});
	}
	if (
		liveTargets?.length === 0 &&
		state.parentExpiry &&
		state.parentExpiry <= state.observedAt
	)
		unknownScopes.add(state.parentExpiry);
	let refreshUnscoped = false;
	for (const expiresAt of unknownScopes) {
		const key = expiryReceiptKey(expiresAt, "*");
		if (!acknowledged.has(key)) {
			// A target deadline may precede its parent's. A recovered or delivered
			// target with such a deadline covers the empty live assignment set.
			const covered = [...receipts.values(), ...delivered].some(
				(receipt) => receipt.scopeKey !== "*" && receipt.expiresAt <= expiresAt,
			);
			if (!covered) {
				refreshUnscoped = true;
				if (!retainedUnknownScopes.has(expiresAt))
					retryCandidates.set(expiresAt, []);
			}
			receipts.set(key, { expiresAt, scopeKey: "*" });
		}
	}
	if (refreshUnscoped)
		requests.push({ ...dedicationChange({ id }), immediate: true });

	try {
		if (!requests.length || (await revalidateWebsite(requests))) {
			if (receipts.size || state.snapshots.length)
				await acknowledgeDedicationExpiry(
					id,
					[...receipts.values()],
					state.snapshots,
				);
			return "complete";
		}
	} catch (error) {
		console.error(`dedication expiry flush failed for ${id}:`, error);
	}
	try {
		await retainFailedDedicationExpiries(id, retryCandidates);
		return "retry";
	} catch (error) {
		console.error(
			`dedication expiry retry could not be retained for ${id}:`,
			error,
		);
		return "retry-live";
	}
}

/** Drops the previous timer before re-reading the live and retained clocks. */
export function clearDedicationExpiry(id: number): void {
	const existing = expiryTimers.get(id);
	if (existing) clearTimeout(existing.timer);
	expiryTimers.delete(id);
}

function clearExpiryScheduling(): void {
	clearInterval(discoveryTimer);
	discoveryTimer = undefined;
	startupScanComplete = false;
	for (const { timer } of expiryTimers.values()) clearTimeout(timer);
	expiryTimers.clear();
}

/** Test hook: drops every armed expiry wake-up (same convention as
 * `__resetRevalidateForTests` in website-revalidate.ts). */
export const __resetDedicationExpiryForTests = clearExpiryScheduling;

/**
 * Boot catch-up: re-derives every dedication that stores any expiry —
 * arms the future instants and flushes the ones that elapsed while the
 * admin was down (their rendered surfaces may still show the retired
 * dedication). Called once from the server entry when website
 * revalidation is configured; the flushes ride the same debounced queue.
 */
export function rescanDedicationExpiries(): Promise<void> {
	if (!configured() || adminIsShuttingDown()) return Promise.resolve();
	startupScan ??= trackExpiryWork(rescanExpiries).finally(() => {
		startupScan = undefined;
	});
	return startupScan;
}

async function rescanExpiries(): Promise<void> {
	await ensureDedicationExpirySnapshots();
	const rows = await query<{ id: number }>(
		`SELECT DISTINCT dedication_id AS id FROM (
		     SELECT id AS dedication_id, expires_at FROM tanah_dedication
		     UNION ALL SELECT dedication_id, expires_at FROM tanah_perek_dedication
		     UNION ALL SELECT dedication_id, expires_at FROM tanah_sefer_dedication
		     UNION ALL SELECT dedication_id, expires_at FROM tanah_helek_dedication
		     UNION ALL SELECT dedication_id, expires_at FROM tanah_parasha_dedication
		     UNION ALL SELECT dedication_id, expires_at FROM tanah_article_dedication
		     UNION ALL SELECT dedication_id, expires_at FROM tanahpedia_entry_dedication
		     UNION ALL SELECT dedication_id, expires_at FROM tanah_masora_dedication
		     UNION ALL SELECT dedication_id, expires_at FROM website_dedication_expiry_snapshot
		 ) expiries WHERE expires_at IS NOT NULL`,
	);
	await Promise.all(rows.map((row) => syncDedicationExpiry(row.id)));
	startupScanComplete = true;
}

/** Discover clocks written by the API without rescanning all live dedications. */
export function startDedicationExpiryDiscovery(): void {
	if (!configured() || discoveryTimer || adminIsShuttingDown()) return;
	discoveryTimer = setInterval(() => {
		if (discoveringSnapshots) return;
		discoveringSnapshots = true;
		const discovery = startupScanComplete
			? trackExpiryWork(discoverExpirySnapshots)
			: rescanDedicationExpiries();
		void discovery
			.catch((error: unknown) =>
				console.error("dedication expiry snapshot discovery failed:", error),
			)
			.finally(() => {
				discoveringSnapshots = false;
			});
	}, SNAPSHOT_DISCOVERY_MS);
	discoveryTimer.unref?.();
}

async function discoverExpirySnapshots(): Promise<void> {
	await ensureDedicationExpirySnapshots();
	const rows = await query<{
		id: number;
		expiry: string;
	}>(`SELECT dedication_id AS id,
		CAST(MIN(expires_at) AS CHAR) AS expiry
		FROM website_dedication_expiry_snapshot
		WHERE expires_at <= UTC_TIMESTAMP() + INTERVAL 1 MINUTE
		GROUP BY dedication_id`);
	await Promise.all(
		rows.flatMap(({ id, expiry }) => {
			const deadline = new Date(`${expiry.replace(" ", "T")}Z`).getTime();
			const scheduled = expiryTimers.get(id);
			if (expirySyncs.has(id) || (scheduled && scheduled.at <= deadline))
				return [];
			return [syncDedicationExpiry(id, false)];
		}),
	);
}

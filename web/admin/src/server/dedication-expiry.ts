import type { PoolConnection } from "mysql2/promise";
import { adminIsShuttingDown, onAdminShutdown } from "./admin-shutdown.server";
import { query, txQuery } from "./db";
import {
	completeDedicationExpirySnapshots,
	type DedicationExpirySnapshot,
	dedicationTargetKey,
	ensureDedicationExpirySnapshots,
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
	{ timer: ReturnType<typeof setTimeout>; at: number }
>();
const expirySyncs = new Map<number, Promise<void>>();
const activeExpiryWork = new Set<Promise<void>>();
let discoveryTimer: ReturnType<typeof setInterval> | undefined;
let discoveringSnapshots = false;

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
	/** Earliest still-future expiry instant across the row + its links (UTC). */
	next: Date | null;
	/** True when at least one stored expiry already elapsed. */
	elapsed: boolean;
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
		entryIds: raw.filter((t) => t.kind === "entry").map((t) => t.entryId ?? ""),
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
	const read = <T>(sql: string) =>
		connection ? txQuery<T>(connection, sql, [id]) : query<T>(sql, [id]);
	const [perek, sefer, helek, parasha, article, entry, masora] =
		await Promise.all([
			read<{
				perek_id_low: number;
				perek_id_high: number;
				expires_at: string | null;
			}>(
				"SELECT perek_id_low, perek_id_high, CAST(expires_at AS CHAR) AS expires_at FROM tanah_perek_dedication WHERE dedication_id = ?",
			),
			read<{ sefer_id: number; expires_at: string | null }>(
				"SELECT sefer_id, CAST(expires_at AS CHAR) AS expires_at FROM tanah_sefer_dedication WHERE dedication_id = ?",
			),
			read<{ helek_id: number; expires_at: string | null }>(
				"SELECT helek_id, CAST(expires_at AS CHAR) AS expires_at FROM tanah_helek_dedication WHERE dedication_id = ?",
			),
			read<{ parasha_id: number; expires_at: string | null }>(
				"SELECT parasha_id, CAST(expires_at AS CHAR) AS expires_at FROM tanah_parasha_dedication WHERE dedication_id = ?",
			),
			read<{ article_id: number; expires_at: string | null }>(
				"SELECT article_id, CAST(expires_at AS CHAR) AS expires_at FROM tanah_article_dedication WHERE dedication_id = ?",
			),
			read<{ entry_id: string; expires_at: string | null }>(
				"SELECT entry_id, CAST(expires_at AS CHAR) AS expires_at FROM tanahpedia_entry_dedication WHERE dedication_id = ?",
			),
			read<{ expires_at: string | null }>(
				"SELECT CAST(expires_at AS CHAR) AS expires_at FROM tanah_masora_dedication WHERE dedication_id = ?",
			),
		]);
	return [
		...perek.map((r) => ({
			kind: "perek" as const,
			perekIdLow: r.perek_id_low,
			perekIdHigh: r.perek_id_high,
			expiresAt: r.expires_at,
		})),
		...sefer.map((r) => ({
			kind: "sefer" as const,
			seferId: r.sefer_id,
			expiresAt: r.expires_at,
		})),
		...helek.map((r) => ({
			kind: "helek" as const,
			helekId: r.helek_id,
			expiresAt: r.expires_at,
		})),
		...parasha.map((r) => ({
			kind: "parasha" as const,
			parashaId: r.parasha_id,
			expiresAt: r.expires_at,
		})),
		...article.map((r) => ({
			kind: "article" as const,
			articleId: r.article_id,
			expiresAt: r.expires_at,
		})),
		...entry.map((r) => ({
			kind: "entry" as const,
			entryId: r.entry_id,
			expiresAt: r.expires_at,
		})),
		...masora.map((r) => ({
			kind: "masora" as const,
			expiresAt: r.expires_at,
		})),
	];
}

async function dedicationExpiryState(id: number): Promise<ExpiryState> {
	const rows = await query<{
		next_expiry: string | null;
		has_elapsed: number;
		snapshots: DedicationExpirySnapshot[] | null;
	}>(
		`SELECT CAST(MIN(CASE WHEN e.expires_at > UTC_TIMESTAMP() THEN e.expires_at END) AS CHAR) AS next_expiry,
		        MAX(e.live_row AND e.expires_at <= UTC_TIMESTAMP()) AS has_elapsed,
		        (SELECT JSON_ARRAYAGG(JSON_OBJECT('id', id, 'targets', targets))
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
		[id, id, id, id, id, id, id, id, id, id],
	);
	const row = rows[0];
	return {
		next: row?.next_expiry
			? new Date(`${row.next_expiry.replace(" ", "T")}Z`)
			: null,
		elapsed: row?.has_elapsed === 1,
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
	clearDedicationExpiry(id);
	let state: ExpiryState;
	try {
		await ensureDedicationExpirySnapshots();
		state = await dedicationExpiryState(id);
	} catch (error) {
		console.error(`dedication expiry state failed for ${id}:`, error);
		return;
	}
	const targets = state.snapshots.flatMap((snapshot) => snapshot.targets);
	if (invalidateElapsed && state.elapsed) {
		try {
			targets.push(...(await currentTargets(id)));
		} catch (error) {
			console.error(`dedication expiry flush failed for ${id}:`, error);
		}
	}
	let retrySnapshots = state.snapshots.length > 0;
	if (targets.length > 0) {
		try {
			const scopes = new Map(
				targets.map((target) => [dedicationTargetKey(target), target]),
			);
			const delivered = await revalidateWebsite([
				{
					...dedicationChange({
						id,
						...changeFromTargets([...scopes.values()]),
					}),
					immediate: true,
				},
			]);
			if (delivered && retrySnapshots) {
				await completeDedicationExpirySnapshots(state.snapshots);
				retrySnapshots = false;
			}
		} catch (error) {
			console.error(`dedication expiry flush failed for ${id}:`, error);
		}
	}
	const now = Date.now();
	const next = Math.min(
		state.next?.getTime() ?? Infinity,
		retrySnapshots ? now + SNAPSHOT_DISCOVERY_MS : Infinity,
	);
	if (Number.isFinite(next) && !adminIsShuttingDown()) {
		const delay = Math.min(next - now, MAX_TIMER_MS);
		const timer = setTimeout(() => {
			expiryTimers.delete(id);
			void syncDedicationExpiry(id);
		}, delay);
		timer.unref?.();
		expiryTimers.set(id, { timer, at: now + delay });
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
	return configured() ? trackExpiryWork(rescanExpiries) : Promise.resolve();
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
}

/** Discover clocks written by the API without rescanning all live dedications. */
export function startDedicationExpiryDiscovery(): void {
	if (!configured() || discoveryTimer || adminIsShuttingDown()) return;
	discoveryTimer = setInterval(() => {
		if (discoveringSnapshots) return;
		discoveringSnapshots = true;
		void trackExpiryWork(discoverExpirySnapshots)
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

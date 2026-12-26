/**
 * Testable units behind scripts/backfill-reading-metrics.mts. The script owns
 * process arguments, connection pooling and batching; this module owns the
 * deterministic perush row decisions, orphan pruning statements and website
 * invalidation request contract.
 */
import { createHash } from "node:crypto";
import type { ResultSetHeader } from "mysql2";
import {
	countHtmlBlocks,
	estimateReadingSeconds,
	htmlToPlainText,
	READING_METRICS_CALC_VERSION,
	READING_WORDS_PER_MINUTE,
} from "../../shared/reading-metrics/index";

/** Minimal queryable shape shared by Pool and PoolConnection. */
export interface Executor {
	execute(sql: string, params?: unknown[]): Promise<[unknown, unknown]>;
}

export function sha256(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

export interface PerushNoteMetricSource {
	perushId: number;
	perekId: number;
	pasuk: number;
	noteIdx: number;
	noteContent: string;
}

export interface StoredPerushNoteMetric {
	wordCount: number;
	cumulativeWords: number;
	calcVersion: number;
	sourceHash: string;
}

export interface StoredPerushTotalMetric {
	wordCount: number | null;
	wordsPerMinute: number;
	calcVersion: number;
	sourceHash: string;
}

export interface StoredAggregateMetricRow {
	word_count: number | null;
	words_per_minute: number;
	calc_version: number;
	source_hash: string;
}

export function metricRowRateDrifted(
	row: StoredAggregateMetricRow,
	hash: string,
): boolean {
	return (
		row.source_hash === hash &&
		row.calc_version === READING_METRICS_CALC_VERSION &&
		row.words_per_minute !== READING_WORDS_PER_MINUTE
	);
}

export function estimateStoredMetricSeconds(
	wordCount: number | null,
): number | null {
	return wordCount === null ? null : estimateReadingSeconds(wordCount);
}

export type RateRefreshMetricKind = "perek" | "article" | "entry";

/** Refresh only the rate-derived aggregate fields; positional unit rows stay untouched. */
export async function refreshMetricRowRate(
	db: Executor,
	kind: RateRefreshMetricKind,
	key: number | string,
	row: StoredAggregateMetricRow,
): Promise<void> {
	const params = [
		estimateStoredMetricSeconds(row.word_count),
		READING_WORDS_PER_MINUTE,
		key,
		row.calc_version,
		row.source_hash,
		row.words_per_minute,
	];
	if (kind === "perek") {
		await db.execute(
			`UPDATE tanah_perek_metric
				SET estimated_seconds = ?, words_per_minute = ?, computed_at = CURRENT_TIMESTAMP
				WHERE perek_id = ? AND calc_version = ? AND source_hash = ? AND words_per_minute = ?`,
			params,
		);
		return;
	}
	if (kind === "article") {
		await db.execute(
			`UPDATE tanah_article_metric
				SET estimated_seconds = ?, words_per_minute = ?, computed_at = CURRENT_TIMESTAMP
				WHERE article_id = ? AND calc_version = ? AND source_hash = ? AND words_per_minute = ?`,
			params,
		);
		return;
	}
	await db.execute(
		`UPDATE tanahpedia_entry_metric
			SET estimated_seconds = ?, words_per_minute = ?, computed_at = CURRENT_TIMESTAMP
			WHERE entry_id = ? AND calc_version = ? AND source_hash = ? AND words_per_minute = ?`,
		params,
	);
}

export interface PlannedPerushNoteMetric {
	perushId: number;
	perekId: number;
	pasuk: number;
	noteIdx: number;
	wordCount: number;
	cumulativeWords: number;
	sourceHash: string;
	write: boolean;
}

export interface PlannedPerushTotalMetric {
	wordCount: number | null;
	estimatedSeconds: number | null;
	wordsPerMinute: number;
	calcVersion: number;
	sourceHash: string;
	write: boolean;
	rateOnly: boolean;
}

export interface PerushGroupMetricPlan {
	noteRows: PlannedPerushNoteMetric[];
	total: PlannedPerushTotalMetric;
}

export function perushNoteMetricStorageKey(
	pasuk: number,
	noteIdx: number,
): string {
	return `${pasuk}:${noteIdx}`;
}

/**
 * Compute one canonical-order perush×perek group and decide exactly which
 * rows need writes. Idempotence is a full-value comparison for note rows:
 * cumulative_words is positional, so a mid-group insertion legitimately
 * rewrites every later note even when those note bodies did not change.
 */
export function planPerushGroupMetrics(
	notes: PerushNoteMetricSource[],
	storedNotes: ReadonlyMap<string, StoredPerushNoteMetric>,
	storedTotal: StoredPerushTotalMetric | undefined,
	force = false,
): PerushGroupMetricPlan {
	if (notes.length === 0) {
		throw new Error("cannot plan metrics for an empty perush×perek group");
	}

	let cumulativeWords = 0;
	const noteHashes: string[] = [];
	const noteRows: PlannedPerushNoteMetric[] = [];
	let previous: { pasuk: number; noteIdx: number } | undefined;
	for (const note of notes) {
		if (
			note.perushId !== notes[0].perushId ||
			note.perekId !== notes[0].perekId
		) {
			throw new Error("perush metric group mixes work/chapter coordinates");
		}
		if (
			previous &&
			(note.pasuk < previous.pasuk ||
				(note.pasuk === previous.pasuk && note.noteIdx <= previous.noteIdx))
		) {
			throw new Error("perush metric notes must be in canonical order");
		}
		previous = { pasuk: note.pasuk, noteIdx: note.noteIdx };

		const { wordCount } = countHtmlBlocks(note.noteContent);
		const sourceHash = sha256(htmlToPlainText(note.noteContent));
		cumulativeWords += wordCount;
		noteHashes.push(sourceHash);
		const stored = storedNotes.get(
			perushNoteMetricStorageKey(note.pasuk, note.noteIdx),
		);
		const write =
			force ||
			stored === undefined ||
			stored.calcVersion !== READING_METRICS_CALC_VERSION ||
			stored.wordCount !== wordCount ||
			stored.cumulativeWords !== cumulativeWords ||
			stored.sourceHash !== sourceHash;
		noteRows.push({
			perushId: note.perushId,
			perekId: note.perekId,
			pasuk: note.pasuk,
			noteIdx: note.noteIdx,
			wordCount,
			cumulativeWords,
			sourceHash,
			write,
		});
	}

	const totalHash = sha256(noteHashes.join("\n"));
	const contentFresh =
		storedTotal !== undefined &&
		storedTotal.calcVersion === READING_METRICS_CALC_VERSION &&
		storedTotal.sourceHash === totalHash;
	const rateDriftOnly =
		!force &&
		storedTotal !== undefined &&
		contentFresh &&
		storedTotal.wordsPerMinute !== READING_WORDS_PER_MINUTE;
	const totalWrite = force || !contentFresh || rateDriftOnly;
	const totalWordCount =
		rateDriftOnly && storedTotal ? storedTotal.wordCount : cumulativeWords;
	return {
		noteRows,
		total: {
			wordCount: totalWordCount,
			estimatedSeconds: estimateStoredMetricSeconds(totalWordCount),
			wordsPerMinute: READING_WORDS_PER_MINUTE,
			calcVersion: READING_METRICS_CALC_VERSION,
			sourceHash: totalHash,
			write: totalWrite,
			rateOnly: rateDriftOnly,
		},
	};
}

export interface PerushGroupWriteResult {
	notesWritten: number;
	totalWritten: boolean;
}

/**
 * Write one planned perush×perek group through the given executor: every
 * changed note row in canonical order, then the aggregate row when it
 * drifted. The caller owns the transaction boundary — pass a connection
 * inside a begun transaction so the note rows and their aggregate commit or
 * roll back together; an autocommit executor would let a mid-group failure
 * strand note rows whose cumulative positions no longer match the total.
 */
export async function executePerushGroupPlan(
	db: Executor,
	plan: PerushGroupMetricPlan,
): Promise<PerushGroupWriteResult> {
	let notesWritten = 0;
	for (const row of plan.noteRows) {
		if (!row.write) continue;
		await db.execute(
			`INSERT INTO tanah_note_metric
				(perush_id, perek_id, pasuk, note_idx, word_count, cumulative_words, calc_version, source_hash)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			 ON DUPLICATE KEY UPDATE
				word_count = VALUES(word_count), cumulative_words = VALUES(cumulative_words),
				calc_version = VALUES(calc_version), source_hash = VALUES(source_hash)`,
			[
				row.perushId,
				row.perekId,
				row.pasuk,
				row.noteIdx,
				row.wordCount,
				row.cumulativeWords,
				READING_METRICS_CALC_VERSION,
				row.sourceHash,
			],
		);
		notesWritten += 1;
	}
	if (!plan.total.write) return { notesWritten, totalWritten: false };
	const first = plan.noteRows[0];
	if (!first) {
		throw new Error("cannot write an empty perush×perek group");
	}
	if (plan.total.rateOnly) {
		// A rate-only repair must not overwrite an import that committed after
		// the group was read; the hash/version guard turns that race into a no-op.
		const [result] = await db.execute(
			`UPDATE tanah_perush_metric
				SET estimated_seconds = ?, words_per_minute = ?, computed_at = CURRENT_TIMESTAMP
				WHERE perush_id = ? AND perek_id = ? AND calc_version = ? AND source_hash = ?
					AND words_per_minute <> ?`,
			[
				plan.total.estimatedSeconds,
				plan.total.wordsPerMinute,
				first.perushId,
				first.perekId,
				plan.total.calcVersion,
				plan.total.sourceHash,
				plan.total.wordsPerMinute,
			],
		);
		return {
			notesWritten,
			totalWritten: (result as ResultSetHeader).affectedRows > 0,
		};
	}
	await db.execute(
		`INSERT INTO tanah_perush_metric
			(perush_id, perek_id, word_count, estimated_seconds, words_per_minute, calc_version, source_hash)
		 VALUES (?, ?, ?, ?, ?, ?, ?)
		 ON DUPLICATE KEY UPDATE
			word_count = VALUES(word_count), estimated_seconds = VALUES(estimated_seconds),
			words_per_minute = VALUES(words_per_minute), calc_version = VALUES(calc_version),
			source_hash = VALUES(source_hash), computed_at = CURRENT_TIMESTAMP`,
		[
			first.perushId,
			first.perekId,
			plan.total.wordCount,
			plan.total.estimatedSeconds,
			plan.total.wordsPerMinute,
			plan.total.calcVersion,
			plan.total.sourceHash,
		],
	);
	return { notesWritten, totalWritten: true };
}

/**
 * Remove metric rows whose source notes or groups vanished. These coordinate
 * tables deliberately carry no FK, so this repair cannot be delegated to the
 * database engine. Returns the number of rows pruned across both tables.
 *
 * The caller owns the transaction boundary: both deletes should commit or
 * roll back together, or a crash between them leaves note-level orphans
 * without their aggregate (or the reverse) until the next run.
 */
export async function pruneOrphanedPerushMetrics(
	db: Executor,
): Promise<number> {
	const [prunedNotes] = await db.execute(
		`DELETE m FROM tanah_note_metric m
		 LEFT JOIN note n
		   ON n.perush_id = m.perush_id AND n.perek_id = m.perek_id
		  AND n.pasuk = m.pasuk AND n.note_idx = m.note_idx
		 WHERE n.perush_id IS NULL`,
		[],
	);
	const [prunedTotals] = await db.execute(
		`DELETE m FROM tanah_perush_metric m
		 LEFT JOIN (SELECT DISTINCT perush_id, perek_id FROM note) n
		   ON n.perush_id = m.perush_id AND n.perek_id = m.perek_id
		 WHERE n.perush_id IS NULL`,
		[],
	);
	return (
		(prunedNotes as ResultSetHeader).affectedRows +
		(prunedTotals as ResultSetHeader).affectedRows
	);
}

export interface RevalidationTarget {
	tag?: string;
	path?: string;
	type?: "page";
}

export const KIND_INVALIDATION: Record<string, RevalidationTarget[]> = {
	perek: [{ tag: "reading-metrics" }],
	article: [{ tag: "articles" }],
	perush: [{ tag: "perushim" }],
	// Pedia entry pages are prerendered by path, not tagged cache.
	entry: [{ path: "/pedia/[slug]", type: "page" }],
};

export function revalidationTargets(
	changedKinds: Iterable<string>,
): RevalidationTarget[] {
	return [...changedKinds].flatMap((kind) => KIND_INVALIDATION[kind] ?? []);
}

type RevalidateFetch = (
	url: string,
	init: RequestInit,
) => Promise<Pick<Response, "ok" | "status">>;

export interface RevalidateWebsiteDeps {
	baseUrl?: string;
	secret?: string;
	fetchImpl?: RevalidateFetch;
	warn?: (...args: unknown[]) => void;
}

/**
 * POST the website `/api/revalidate` contract for kinds that actually wrote
 * rows. Revalidation is deliberately best-effort: the durable metric writes
 * already happened, and the warning tells the operator which manual flush is
 * needed when the website cannot be reached.
 */
export async function revalidateWebsite(
	changedKinds: Set<string>,
	deps: RevalidateWebsiteDeps = {},
): Promise<void> {
	const requests = revalidationTargets(changedKinds);
	if (requests.length === 0) return;
	const base = (deps.baseUrl ?? process.env.VITE_WEBSITE_URL)?.replace(
		/\/+$/,
		"",
	);
	const secret = deps.secret ?? process.env.REVALIDATE_SECRET;
	const warn = deps.warn ?? console.warn;
	if (!base || !secret) {
		warn(
			"website revalidation skipped: VITE_WEBSITE_URL/REVALIDATE_SECRET not configured —",
			"invalidate manually:",
			requests,
		);
		return;
	}
	const fetcher = deps.fetchImpl ?? fetch;
	for (const request of requests) {
		const query = new URLSearchParams();
		if (request.tag) query.set("tag", request.tag);
		if (request.path) query.set("path", request.path);
		if (request.type) query.set("type", request.type);
		try {
			const response = await fetcher(`${base}/api/revalidate?${query}`, {
				method: "POST",
				headers: { "x-revalidate-secret": secret },
				signal: AbortSignal.timeout(5000),
			});
			if (!response.ok) {
				warn(`website revalidation failed: HTTP ${response.status}`, request);
			}
		} catch (error) {
			warn("website revalidation request failed", request, error);
		}
	}
}

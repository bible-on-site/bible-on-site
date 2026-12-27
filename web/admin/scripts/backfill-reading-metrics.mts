/**
 * Backfill the shared reading-metrics contract (#2607) into an existing
 * database. Idempotent: a row whose stored (source_hash, calc_version,
 * words_per_minute) still matches is left untouched, so unchanged reruns write
 * nothing; changed content, fresh databases, and counting-policy bumps
 * recompute cleanly. A fresh row whose reading rate alone drifted is repaired
 * from its persisted aggregate word_count without touching positional units.
 *
 * Sources:
 * - perek:   the canonical tanah-view corpus JSON (the artifact the website
 *            bundles), counted once at pasuk granularity.
 * - article: tanah_article.content (HTML), readable-block granularity.
 * - perush:  note.note_content (HTML), note granularity; perush×perek totals
 *            aggregate the member notes in canonical order.
 * - entry:   tanahpedia_entry.content (HTML), readable-block granularity.
 *
 * Batches are bounded and ordered by primary key so a long run is resumable.
 * After the perush pass, metric rows whose source notes (or whole
 * perush×perek groups) were removed by a later import are pruned — the note
 * coordinate tables carry no FK, so nothing else cleans them up.
 *
 * The website caches content indefinitely and only re-renders on
 * `/api/revalidate`, so kinds that actually wrote rows trigger the matching
 * tag/path invalidations afterwards (same contract as
 * src/server/website-revalidate.ts).
 *
 * Usage (from web/admin):
 *   bun run scripts/backfill-reading-metrics.mts
 *   bun run scripts/backfill-reading-metrics.mts --kinds perek --force
 *   bun run scripts/backfill-reading-metrics.mts --dry-run
 * Env: DB_URL (defaults per src/server/db-config.ts) — run against a
 * sync-from-prod snapshot. VITE_WEBSITE_URL + REVALIDATE_SECRET enable the
 * post-backfill website invalidation.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import mysql from "mysql2/promise";
import { allowLoopbackMysqlPublicKeyRetrieval } from "../../shared/mysql/loopback-auth";
import {
	countArticleHtmlBlocks,
	countHtmlBlocks,
	countTextWords,
	estimateReadingSeconds,
	htmlToPlainText,
	pasukCountedText,
	READING_METRICS_CALC_VERSION,
	READING_WORDS_PER_MINUTE,
} from "../../shared/reading-metrics/index";
import type { CorpusPasuk } from "../../shared/reading-metrics/perek";
import {
	classifyAggregateMetricRow,
	countOrphanedMetricKeys,
	countOrphanedPerushMetrics,
	diffPerushGroupMetrics,
	type Executor,
	emptyMetricReadinessCounts,
	executePerushGroupPlan,
	formatMetricReadinessCounts,
	mergeMetricReadinessCounts,
	metricRowRateDrifted,
	type PerushNoteMetricSource,
	perushNoteMetricStorageKey,
	pruneOrphanedPerushMetrics,
	recordMetricRowReadiness,
	refreshMetricRowRate,
	revalidateWebsite,
	type StoredAggregateMetricRow,
	type StoredPerushNoteMetric,
	type StoredPerushTotalMetric,
	sha256,
} from "./backfill-reading-metrics-lib.mts";

const adminDir = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const DEFAULT_TANAH_VIEW = resolve(
	adminDir,
	"..",
	"bible-on-site",
	"src",
	"data",
	"db",
	"sefaria-dump-5784-sivan-4.tanah_view.json",
);

const { values: args } = parseArgs({
	options: {
		"tanah-view": { type: "string", default: DEFAULT_TANAH_VIEW },
		kinds: { type: "string", default: "perek,article,perush,entry" },
		batch: { type: "string", default: "500" },
		force: { type: "boolean", default: false },
		"dry-run": { type: "boolean", default: false },
	},
});

const BATCH = Math.max(1, Number.parseInt(args.batch, 10) || 500);
const kinds = new Set(args.kinds.split(",").map((k) => k.trim()));
const force = args.force;
const dryRun = args["dry-run"];

function executor(conn: mysql.PoolConnection | mysql.Pool): Executor {
	const exec = conn.execute.bind(conn) as (
		sql: string,
		params?: unknown[],
	) => Promise<[unknown, unknown]>;
	return { execute: exec };
}

const dbUrl = new URL(
	process.env.DB_URL ?? "mysql://root:test_123@localhost:3306/tanah-dev",
);
const pool = mysql.createPool({
	uri: dbUrl.href,
	...allowLoopbackMysqlPublicKeyRetrieval(dbUrl.hostname),
});
const db = executor(pool);

/** A metric row is fresh only when the write path would leave it untouched. */
function rowIsFresh(
	row: StoredAggregateMetricRow | undefined,
	hash: string,
): boolean {
	return !force && classifyAggregateMetricRow(row, hash).state === "fresh";
}

type HtmlMetricKind = "article" | "entry";

function metricParams(
	key: number | string,
	wordCount: number,
	hash: string,
): unknown[] {
	return [
		key,
		wordCount,
		estimateReadingSeconds(wordCount),
		READING_WORDS_PER_MINUTE,
		READING_METRICS_CALC_VERSION,
		hash,
	];
}

/** Insert or refresh the whole-perek metric row. */
async function upsertPerekMetric(
	conn: Executor,
	perekId: number,
	wordCount: number,
	hash: string,
): Promise<void> {
	await conn.execute(
		`INSERT INTO tanah_perek_metric
			(perek_id, word_count, estimated_seconds, words_per_minute, calc_version, source_hash)
		 VALUES (?, ?, ?, ?, ?, ?)
		 ON DUPLICATE KEY UPDATE
			word_count = VALUES(word_count), estimated_seconds = VALUES(estimated_seconds),
			words_per_minute = VALUES(words_per_minute), calc_version = VALUES(calc_version),
			source_hash = VALUES(source_hash), computed_at = CURRENT_TIMESTAMP`,
		metricParams(perekId, wordCount, hash),
	);
}

/** Insert or refresh one article metric row. */
async function upsertArticleMetric(
	conn: Executor,
	articleId: number,
	wordCount: number,
	hash: string,
): Promise<void> {
	await conn.execute(
		`INSERT INTO tanah_article_metric
			(article_id, word_count, estimated_seconds, words_per_minute, calc_version, source_hash)
		 VALUES (?, ?, ?, ?, ?, ?)
		 ON DUPLICATE KEY UPDATE
			word_count = VALUES(word_count), estimated_seconds = VALUES(estimated_seconds),
			words_per_minute = VALUES(words_per_minute), calc_version = VALUES(calc_version),
			source_hash = VALUES(source_hash), computed_at = CURRENT_TIMESTAMP`,
		metricParams(articleId, wordCount, hash),
	);
}

/** Insert or refresh one Tanahpedia entry metric row. */
async function upsertEntryMetric(
	conn: Executor,
	entryId: string,
	wordCount: number,
	hash: string,
): Promise<void> {
	await conn.execute(
		`INSERT INTO tanahpedia_entry_metric
			(entry_id, word_count, estimated_seconds, words_per_minute, calc_version, source_hash)
		 VALUES (?, ?, ?, ?, ?, ?)
		 ON DUPLICATE KEY UPDATE
			word_count = VALUES(word_count), estimated_seconds = VALUES(estimated_seconds),
			words_per_minute = VALUES(words_per_minute), calc_version = VALUES(calc_version),
			source_hash = VALUES(source_hash), computed_at = CURRENT_TIMESTAMP`,
		metricParams(entryId, wordCount, hash),
	);
}

/** Replace an article's whole ordered block set (block_idx positional). */
async function replaceArticleBlocks(
	conn: Executor,
	articleId: number,
	blocks: number[],
): Promise<void> {
	await conn.execute(
		"DELETE FROM tanah_article_metric_block WHERE article_id = ?",
		[articleId],
	);
	let cumulative = 0;
	for (const [idx, count] of blocks.entries()) {
		cumulative += count;
		await conn.execute(
			`INSERT INTO tanah_article_metric_block (article_id, block_idx, word_count, cumulative_words, calc_version)
			 VALUES (?, ?, ?, ?, ?)`,
			[articleId, idx, count, cumulative, READING_METRICS_CALC_VERSION],
		);
	}
}

/** Replace an entry's whole ordered block set (block_idx positional). */
async function replaceEntryBlocks(
	conn: Executor,
	entryId: string,
	blocks: number[],
): Promise<void> {
	await conn.execute(
		"DELETE FROM tanahpedia_entry_metric_block WHERE entry_id = ?",
		[entryId],
	);
	let cumulative = 0;
	for (const [idx, count] of blocks.entries()) {
		cumulative += count;
		await conn.execute(
			`INSERT INTO tanahpedia_entry_metric_block (entry_id, block_idx, word_count, cumulative_words, calc_version)
			 VALUES (?, ?, ?, ?, ?)`,
			[entryId, idx, count, cumulative, READING_METRICS_CALC_VERSION],
		);
	}
}

type StoredMetrics = Map<string, StoredAggregateMetricRow>;

type StoredMetricRow = StoredAggregateMetricRow & { k: number | string };

function collectStoredMetrics(rows: StoredMetricRow[]): StoredMetrics {
	const map: StoredMetrics = new Map();
	for (const row of rows) {
		map.set(String(row.k), {
			word_count: row.word_count,
			words_per_minute: row.words_per_minute,
			source_hash: row.source_hash,
			calc_version: row.calc_version,
		});
	}
	return map;
}

/** Stored aggregate state for every whole-perek metric row. */
async function storedPerekMetrics(): Promise<StoredMetrics> {
	const [rows] = await db.execute(
		"SELECT perek_id AS k, word_count, words_per_minute, source_hash, calc_version FROM tanah_perek_metric",
		[],
	);
	return collectStoredMetrics(rows as StoredMetricRow[]);
}

/** Stored aggregate state for every article metric row. */
async function storedArticleMetrics(): Promise<StoredMetrics> {
	const [rows] = await db.execute(
		"SELECT article_id AS k, word_count, words_per_minute, source_hash, calc_version FROM tanah_article_metric",
		[],
	);
	return collectStoredMetrics(rows as StoredMetricRow[]);
}

/** Stored aggregate state for every Tanahpedia entry metric row. */
async function storedEntryMetrics(): Promise<StoredMetrics> {
	const [rows] = await db.execute(
		"SELECT entry_id AS k, word_count, words_per_minute, source_hash, calc_version FROM tanahpedia_entry_metric",
		[],
	);
	return collectStoredMetrics(rows as StoredMetricRow[]);
}

// ---------------------------------------------------------------------------
// perek — canonical corpus at pasuk granularity
// ---------------------------------------------------------------------------

interface TanahViewPerek {
	perekId: number;
	pesukim: CorpusPasuk[];
}
interface TanahViewSefer {
	perakim?: TanahViewPerek[];
	additionals?: { perakim: TanahViewPerek[] }[];
}

/** Rows written; callers use it to decide website revalidation. */
async function backfillPerakim(): Promise<number> {
	const corpus = JSON.parse(
		readFileSync(args["tanah-view"], "utf8"),
	) as TanahViewSefer[];
	const perakim: TanahViewPerek[] = [];
	for (const sefer of corpus) {
		if (sefer.perakim) perakim.push(...sefer.perakim);
		for (const add of sefer.additionals ?? []) perakim.push(...add.perakim);
	}
	perakim.sort((a, b) => a.perekId - b.perekId);
	console.log(`perek: ${perakim.length} perakim in corpus`);

	const existing = await storedPerekMetrics();
	const sourceKeys = new Set(perakim.map((perek) => String(perek.perekId)));
	const readiness = emptyMetricReadinessCounts();
	let written = 0;
	let unchanged = 0;
	for (const perek of perakim) {
		const texts = perek.pesukim.map(pasukCountedText);
		const hash = sha256(texts.join("\n"));
		const stored = existing.get(String(perek.perekId));
		if (dryRun) {
			recordMetricRowReadiness(
				readiness,
				classifyAggregateMetricRow(stored, hash).state,
			);
			continue;
		}
		if (!force && stored && metricRowRateDrifted(stored, hash)) {
			await refreshMetricRowRate(db, "perek", perek.perekId, stored);
			written += 1;
			continue;
		}
		if (rowIsFresh(stored, hash)) {
			unchanged += 1;
			continue;
		}
		const pasukCounts = texts.map((t) => countTextWords(t));
		const total = pasukCounts.reduce((s, c) => s + c, 0);
		const conn = await pool.getConnection();
		try {
			await conn.beginTransaction();
			await upsertPerekMetric(executor(conn), perek.perekId, total, hash);
			// Pasuk rows play the block-table role; the unit key is `pasuk`.
			await executor(conn).execute(
				"DELETE FROM tanah_perek_pasuk_metric WHERE perek_id = ?",
				[perek.perekId],
			);
			let cumulative = 0;
			for (const [i, count] of pasukCounts.entries()) {
				cumulative += count;
				await executor(conn).execute(
					`INSERT INTO tanah_perek_pasuk_metric (perek_id, pasuk, word_count, cumulative_words, calc_version)
					 VALUES (?, ?, ?, ?, ?)`,
					[
						perek.perekId,
						i + 1,
						count,
						cumulative,
						READING_METRICS_CALC_VERSION,
					],
				);
			}
			await conn.commit();
			written += 1;
		} catch (err) {
			await conn.rollback();
			throw err;
		} finally {
			conn.release();
		}
	}
	if (dryRun) {
		readiness.orphaned = countOrphanedMetricKeys(existing.keys(), sourceKeys);
		console.log(
			`perek dry-run aggregate rows: ${formatMetricReadinessCounts(readiness)}`,
		);
	} else {
		console.log(`perek: ${written} written, ${unchanged} unchanged`);
	}
	return written;
}

// ---------------------------------------------------------------------------
// article / entry — HTML bodies at readable-block granularity
// ---------------------------------------------------------------------------

/** Rows written; callers use it to decide website revalidation. */
async function backfillHtmlContent(kind: HtmlMetricKind): Promise<number> {
	const existing =
		kind === "article"
			? await storedArticleMetrics()
			: await storedEntryMetrics();
	const sourceKeys = new Set<string>();
	const readiness = emptyMetricReadinessCounts();
	let lastKey: number | string = kind === "article" ? 0 : "";
	let written = 0;
	let unchanged = 0;
	for (;;) {
		const [rows] =
			kind === "article"
				? await db.execute(
						`SELECT id AS k, content FROM tanah_article
						 WHERE id > ? ORDER BY id LIMIT ${BATCH}`,
						[lastKey],
					)
				: await db.execute(
						`SELECT id AS k, content FROM tanahpedia_entry
						 WHERE id > ? ORDER BY id LIMIT ${BATCH}`,
						[lastKey],
					);
		const batch = rows as { k: number | string; content: string | null }[];
		if (batch.length === 0) break;
		for (const row of batch) {
			const html = row.content ?? "";
			const counted =
				kind === "article"
					? countArticleHtmlBlocks(html)
					: { ...countHtmlBlocks(html), countedText: htmlToPlainText(html) };
			const { wordCount, blocks } = counted;
			const hash = sha256(counted.countedText);
			const stored = existing.get(String(row.k));
			sourceKeys.add(String(row.k));
			if (dryRun) {
				recordMetricRowReadiness(
					readiness,
					classifyAggregateMetricRow(stored, hash).state,
				);
			} else if (!force && stored && metricRowRateDrifted(stored, hash)) {
				await refreshMetricRowRate(db, kind, row.k, stored);
				written += 1;
			} else if (rowIsFresh(stored, hash)) {
				unchanged += 1;
			} else {
				const conn = await pool.getConnection();
				try {
					await conn.beginTransaction();
					if (kind === "article") {
						await upsertArticleMetric(
							executor(conn),
							Number(row.k),
							wordCount,
							hash,
						);
						await replaceArticleBlocks(executor(conn), Number(row.k), blocks);
					} else {
						await upsertEntryMetric(
							executor(conn),
							String(row.k),
							wordCount,
							hash,
						);
						await replaceEntryBlocks(executor(conn), String(row.k), blocks);
					}
					await conn.commit();
					written += 1;
				} catch (err) {
					await conn.rollback();
					throw err;
				} finally {
					conn.release();
				}
			}
			lastKey = row.k;
		}
		if (batch.length < BATCH) break;
	}
	if (dryRun) {
		readiness.orphaned = countOrphanedMetricKeys(existing.keys(), sourceKeys);
		console.log(
			`${kind} dry-run aggregate rows: ${formatMetricReadinessCounts(readiness)}`,
		);
	} else {
		console.log(`${kind}: ${written} written, ${unchanged} unchanged`);
	}
	return written;
}

// ---------------------------------------------------------------------------
// perush — per-note counts plus per (perush, perek) totals
// ---------------------------------------------------------------------------

/** Rows touched (written or pruned); callers use it to decide revalidation. */
async function backfillPerushim(): Promise<number> {
	const existingTotals = new Map<string, StoredPerushTotalMetric>();
	{
		const [rows] = await db.execute(
			"SELECT perush_id, perek_id, word_count, words_per_minute, source_hash, calc_version FROM tanah_perush_metric",
			[],
		);
		for (const r of rows as {
			perush_id: number;
			perek_id: number;
			word_count: number | null;
			words_per_minute: number;
			source_hash: string;
			calc_version: number;
		}[]) {
			existingTotals.set(`${r.perush_id}:${r.perek_id}`, {
				wordCount: r.word_count,
				wordsPerMinute: r.words_per_minute,
				sourceHash: r.source_hash,
				calcVersion: r.calc_version,
			});
		}
	}

	let last = { perush: 0, perek: 0, pasuk: 0, note_idx: 0 };
	let notesWritten = 0;
	let totalsWritten = 0;
	let totalsUnchanged = 0;
	const noteReadiness = emptyMetricReadinessCounts();
	const totalReadiness = emptyMetricReadinessCounts();

	// (perush,perek) groups are contiguous under the PK ordering, so a group is
	// complete the moment the key changes — regardless of batch boundaries.
	let groupKey = "";
	let groupNotes: PerushNoteMetricSource[] = [];
	let storedGroupNotes = new Map<string, StoredPerushNoteMetric>();

	const flushGroup = async () => {
		if (groupKey === "") return;
		const diff = diffPerushGroupMetrics(
			groupNotes,
			storedGroupNotes,
			existingTotals.get(groupKey),
			force,
		);
		const plan = diff.plan;
		if (dryRun) {
			for (const state of diff.noteStates) {
				recordMetricRowReadiness(noteReadiness, state);
			}
			recordMetricRowReadiness(totalReadiness, diff.totalState);
			return;
		}
		// Unchanged groups plan no writes at all, so they need no transaction.
		if (!plan.total.write && plan.noteRows.every((row) => !row.write)) {
			totalsUnchanged += 1;
			return;
		}
		// Note rows and their perush×perek total are one logical unit: a
		// mid-group failure must not commit rewritten cumulative positions
		// against a stale aggregate, so the group flush runs in its own
		// transaction — the same pattern the perek/article/entry kinds use.
		const conn = await pool.getConnection();
		try {
			await conn.beginTransaction();
			const result = await executePerushGroupPlan(executor(conn), plan);
			await conn.commit();
			notesWritten += result.notesWritten;
			if (result.totalWritten) {
				totalsWritten += 1;
			} else {
				totalsUnchanged += 1;
			}
		} catch (err) {
			await conn.rollback();
			throw err;
		} finally {
			conn.release();
		}
	};

	for (;;) {
		const [rows] = await db.execute(
			`SELECT n.perush_id, n.perek_id, n.pasuk, n.note_idx, n.note_content,
					m.word_count AS stored_word_count,
					m.cumulative_words AS stored_cumulative,
					m.calc_version AS stored_calc_version,
					m.source_hash AS stored_source_hash
			 FROM note n
			 LEFT JOIN tanah_note_metric m
				ON m.perush_id = n.perush_id AND m.perek_id = n.perek_id
			   AND m.pasuk = n.pasuk AND m.note_idx = n.note_idx
			 WHERE (n.perush_id, n.perek_id, n.pasuk, n.note_idx) > (?, ?, ?, ?)
			 ORDER BY n.perush_id, n.perek_id, n.pasuk, n.note_idx
			 LIMIT ${BATCH}`,
			[last.perush, last.perek, last.pasuk, last.note_idx],
		);
		const notes = rows as {
			perush_id: number;
			perek_id: number;
			pasuk: number;
			note_idx: number;
			note_content: string;
			stored_word_count: number | null;
			stored_cumulative: number | null;
			stored_calc_version: number | null;
			stored_source_hash: string | null;
		}[];
		if (notes.length === 0) break;

		for (const note of notes) {
			const key = `${note.perush_id}:${note.perek_id}`;
			if (key !== groupKey) {
				await flushGroup();
				groupKey = key;
				groupNotes = [];
				storedGroupNotes = new Map();
			}
			groupNotes.push({
				perushId: note.perush_id,
				perekId: note.perek_id,
				pasuk: note.pasuk,
				noteIdx: note.note_idx,
				noteContent: note.note_content,
			});
			if (
				note.stored_word_count !== null &&
				note.stored_cumulative !== null &&
				note.stored_calc_version !== null &&
				note.stored_source_hash !== null
			) {
				storedGroupNotes.set(
					perushNoteMetricStorageKey(note.pasuk, note.note_idx),
					{
						wordCount: note.stored_word_count,
						cumulativeWords: note.stored_cumulative,
						calcVersion: note.stored_calc_version,
						sourceHash: note.stored_source_hash,
					},
				);
			}
			last = {
				perush: note.perush_id,
				perek: note.perek_id,
				pasuk: note.pasuk,
				note_idx: note.note_idx,
			};
		}
		if (notes.length < BATCH) break;
	}
	await flushGroup();

	if (dryRun) {
		const orphaned = await countOrphanedPerushMetrics(db);
		noteReadiness.orphaned = orphaned.notes;
		totalReadiness.orphaned = orphaned.totals;
		const readiness = emptyMetricReadinessCounts();
		mergeMetricReadinessCounts(readiness, noteReadiness);
		mergeMetricReadinessCounts(readiness, totalReadiness);
		console.log(
			`perush dry-run all metric rows: ${formatMetricReadinessCounts(readiness)}`,
		);
		console.log(
			`perush dry-run note rows: ${formatMetricReadinessCounts(noteReadiness)}`,
		);
		console.log(
			`perush dry-run total rows: ${formatMetricReadinessCounts(totalReadiness)}`,
		);
		return 0;
	}

	// Metric rows can predate import-time maintenance or drift when notes
	// vanish outside it; the metric tables carry no FK on those coordinates,
	// so orphaned rows would survive forever without this repair. Both prune
	// statements run in one transaction: a crash between autocommitted
	// deletes would otherwise strand note-level orphans without their
	// aggregate (or the reverse) until the operator reruns the backfill.
	let pruned = 0;
	const pruneConn = await pool.getConnection();
	try {
		await pruneConn.beginTransaction();
		pruned = await pruneOrphanedPerushMetrics(executor(pruneConn));
		await pruneConn.commit();
	} catch (err) {
		await pruneConn.rollback();
		throw err;
	} finally {
		pruneConn.release();
	}
	console.log(
		`perush: ${notesWritten} notes changed, ${totalsWritten} perush×perek totals written, ${totalsUnchanged} unchanged, ${pruned} stale rows pruned`,
	);
	// Note rows are user-visible through the ranged perush readers (#3108),
	// so genuine note writes count toward the invalidation signal just
	// like aggregate changes and prunes do.
	return notesWritten + totalsWritten + pruned;
}

// ---------------------------------------------------------------------------

async function main(): Promise<void> {
	try {
		const changed = new Set<string>();
		if (kinds.has("perek") && (await backfillPerakim()) > 0) {
			changed.add("perek");
		}
		if (kinds.has("article")) {
			const touched = await backfillHtmlContent("article");
			if (touched > 0) changed.add("article");
		}
		if (kinds.has("perush") && (await backfillPerushim()) > 0) {
			changed.add("perush");
		}
		if (kinds.has("entry")) {
			const touched = await backfillHtmlContent("entry");
			if (touched > 0) changed.add("entry");
		}
		if (dryRun) {
			console.log(
				"dry-run complete: no metrics written, no blocks replaced, no orphaned rows pruned, website revalidation skipped",
			);
		} else {
			await revalidateWebsite(changed);
		}
	} finally {
		// End the pool on failure too: idle pooled connections keep the event
		// loop alive, so skipping this turns every failed run into a hang
		// instead of the non-zero exit automation waits for.
		await pool.end();
	}
}

main().catch((err) => {
	console.error("backfill failed:", err);
	process.exitCode = 1;
});

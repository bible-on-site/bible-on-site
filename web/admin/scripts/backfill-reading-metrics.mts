/**
 * Backfill the shared reading-metrics contract (#2607) into an existing
 * database. Idempotent: a row whose stored (source_hash, calc_version) still
 * matches is left untouched, so unchanged reruns write nothing; changed
 * content, fresh databases, and counting-policy bumps recompute cleanly.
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
 * Env: DB_URL (defaults per src/server/db-config.ts) — run against a
 * sync-from-prod snapshot. VITE_WEBSITE_URL + REVALIDATE_SECRET enable the
 * post-backfill website invalidation.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { ResultSetHeader } from "mysql2";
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
	},
});

const BATCH = Math.max(1, Number.parseInt(args.batch, 10) || 500);
const kinds = new Set(args.kinds.split(",").map((k) => k.trim()));
const force = args.force;

/** Minimal queryable shape shared by Pool and PoolConnection. */
interface Executor {
	execute(sql: string, params?: unknown[]): Promise<[unknown, unknown]>;
}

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

function sha256(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

/** A metric row is fresh only when both the content hash and policy match. */
function rowIsFresh(
	row: { source_hash: string; calc_version: number } | undefined,
	hash: string,
): boolean {
	return (
		!force &&
		row !== undefined &&
		row.source_hash === hash &&
		row.calc_version === READING_METRICS_CALC_VERSION
	);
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

/**
 * Upsert the perush×perek totals row — the one two-key metric table.
 */
async function upsertPerushMetric(
	conn: Executor,
	perushId: number,
	perekId: number,
	wordCount: number,
	hash: string,
): Promise<void> {
	await conn.execute(
		`INSERT INTO tanah_perush_metric
			(perush_id, perek_id, word_count, estimated_seconds, words_per_minute, calc_version, source_hash)
		 VALUES (?, ?, ?, ?, ?, ?, ?)
		 ON DUPLICATE KEY UPDATE
			word_count = VALUES(word_count), estimated_seconds = VALUES(estimated_seconds),
			words_per_minute = VALUES(words_per_minute), calc_version = VALUES(calc_version),
			source_hash = VALUES(source_hash), computed_at = CURRENT_TIMESTAMP`,
		[
			perushId,
			perekId,
			wordCount,
			estimateReadingSeconds(wordCount),
			READING_WORDS_PER_MINUTE,
			READING_METRICS_CALC_VERSION,
			hash,
		],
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

type StoredHashes = Map<string, { source_hash: string; calc_version: number }>;

function collectStoredHashes(
	rows: { k: number | string; source_hash: string; calc_version: number }[],
): StoredHashes {
	const map: StoredHashes = new Map();
	for (const row of rows) {
		map.set(String(row.k), {
			source_hash: row.source_hash,
			calc_version: row.calc_version,
		});
	}
	return map;
}

/** Stored (hash, version) for every whole-perek metric row. */
async function storedPerekHashes(): Promise<StoredHashes> {
	const [rows] = await db.execute(
		"SELECT perek_id AS k, source_hash, calc_version FROM tanah_perek_metric",
		[],
	);
	return collectStoredHashes(
		rows as { k: number; source_hash: string; calc_version: number }[],
	);
}

/** Stored (hash, version) for every article metric row. */
async function storedArticleHashes(): Promise<StoredHashes> {
	const [rows] = await db.execute(
		"SELECT article_id AS k, source_hash, calc_version FROM tanah_article_metric",
		[],
	);
	return collectStoredHashes(
		rows as { k: number; source_hash: string; calc_version: number }[],
	);
}

/** Stored (hash, version) for every Tanahpedia entry metric row. */
async function storedEntryHashes(): Promise<StoredHashes> {
	const [rows] = await db.execute(
		"SELECT entry_id AS k, source_hash, calc_version FROM tanahpedia_entry_metric",
		[],
	);
	return collectStoredHashes(
		rows as { k: string; source_hash: string; calc_version: number }[],
	);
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

	const existing = await storedPerekHashes();
	let written = 0;
	let unchanged = 0;
	for (const perek of perakim) {
		const texts = perek.pesukim.map(pasukCountedText);
		const hash = sha256(texts.join("\n"));
		if (rowIsFresh(existing.get(String(perek.perekId)), hash)) {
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
	console.log(`perek: ${written} written, ${unchanged} unchanged`);
	return written;
}

// ---------------------------------------------------------------------------
// article / entry — HTML bodies at readable-block granularity
// ---------------------------------------------------------------------------

/** Rows written; callers use it to decide website revalidation. */
async function backfillHtmlContent(kind: HtmlMetricKind): Promise<number> {
	const existing =
		kind === "article"
			? await storedArticleHashes()
			: await storedEntryHashes();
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
			if (rowIsFresh(existing.get(String(row.k)), hash)) {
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
	console.log(`${kind}: ${written} written, ${unchanged} unchanged`);
	return written;
}

// ---------------------------------------------------------------------------
// perush — per-note counts plus per (perush, perek) totals
// ---------------------------------------------------------------------------

/** Rows touched (written or pruned); callers use it to decide revalidation. */
async function backfillPerushim(): Promise<number> {
	const existingTotals = new Map<
		string,
		{ source_hash: string; calc_version: number }
	>();
	{
		const [rows] = await db.execute(
			"SELECT perush_id, perek_id, source_hash, calc_version FROM tanah_perush_metric",
			[],
		);
		for (const r of rows as {
			perush_id: number;
			perek_id: number;
			source_hash: string;
			calc_version: number;
		}[]) {
			existingTotals.set(`${r.perush_id}:${r.perek_id}`, {
				source_hash: r.source_hash,
				calc_version: r.calc_version,
			});
		}
	}

	let last = { perush: 0, perek: 0, pasuk: 0, note_idx: 0 };
	let notesWritten = 0;
	let totalsWritten = 0;
	let totalsUnchanged = 0;

	// (perush,perek) groups are contiguous under the PK ordering, so a group is
	// complete the moment the key changes — regardless of batch boundaries.
	let groupKey = "";
	let groupPerush = 0;
	let groupPerek = 0;
	let groupHashes: string[] = [];
	let groupWords = 0;

	const flushGroup = async () => {
		if (groupKey === "") return;
		const hash = sha256(groupHashes.join("\n"));
		if (rowIsFresh(existingTotals.get(groupKey), hash)) {
			totalsUnchanged += 1;
		} else {
			await upsertPerushMetric(db, groupPerush, groupPerek, groupWords, hash);
			totalsWritten += 1;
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
				groupPerush = note.perush_id;
				groupPerek = note.perek_id;
				groupHashes = [];
				groupWords = 0;
			}
			const { wordCount } = countHtmlBlocks(note.note_content);
			const hash = sha256(htmlToPlainText(note.note_content));
			groupHashes.push(hash);
			groupWords += wordCount;
			// cumulative_words is group-positional, so a mid-group insertion
			// legitimately rewrites later notes; compare it too — only rows
			// whose stored values differ get written, and only real writes
			// count toward the website invalidation signal: ranged perush
			// readers (#3108) consume these note rows directly, so a
			// note-only repair must flush the "perushim" tag like any
			// aggregate change.
			const unchanged =
				note.stored_calc_version === READING_METRICS_CALC_VERSION &&
				note.stored_word_count === wordCount &&
				note.stored_cumulative === groupWords &&
				note.stored_source_hash === hash;
			if (!unchanged) {
				await db.execute(
					`INSERT INTO tanah_note_metric
						(perush_id, perek_id, pasuk, note_idx, word_count, cumulative_words, calc_version, source_hash)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
					 ON DUPLICATE KEY UPDATE
						word_count = VALUES(word_count), cumulative_words = VALUES(cumulative_words),
						calc_version = VALUES(calc_version), source_hash = VALUES(source_hash)`,
					[
						note.perush_id,
						note.perek_id,
						note.pasuk,
						note.note_idx,
						wordCount,
						groupWords,
						READING_METRICS_CALC_VERSION,
						hash,
					],
				);
				notesWritten += 1;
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

	// A commentary import can remove notes (or whole perush×perek groups);
	// the metric tables carry no FK on those coordinates, so orphaned rows
	// would survive forever. Prune every metric whose source note vanished
	// and every aggregate whose group vanished.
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
	const pruned =
		(prunedNotes as ResultSetHeader).affectedRows +
		(prunedTotals as ResultSetHeader).affectedRows;
	console.log(
		`perush: ${notesWritten} notes changed, ${totalsWritten} perush×perek totals written, ${totalsUnchanged} unchanged, ${pruned} stale rows pruned`,
	);
	// Note rows are user-visible through the ranged perush readers (#3108),
	// so genuine note writes count toward the invalidation signal just
	// like aggregate changes and prunes do.
	return notesWritten + totalsWritten + pruned;
}

// ---------------------------------------------------------------------------
// Website cache invalidation
// ---------------------------------------------------------------------------

/**
 * The website caches DB-backed content indefinitely (`unstable_cache` with
 * `revalidate: false`), so metric rows landing after a deploy leave badges
 * missing until the caches that render them expire. After writes, POST the
 * same `/api/revalidate` contract the admin uses
 * (src/server/website-revalidate.ts): `tag`/`path`/`type` params plus the
 * `x-revalidate-secret` header, configured by VITE_WEBSITE_URL +
 * REVALIDATE_SECRET. Unset means no website to invalidate (local runs).
 */
const KIND_INVALIDATION: Record<
	string,
	{ tag?: string; path?: string; type?: "page" }[]
> = {
	perek: [{ tag: "reading-metrics" }],
	article: [{ tag: "articles" }],
	perush: [{ tag: "perushim" }],
	// Pedia entry pages are prerendered by path, not tagged cache.
	entry: [{ path: "/pedia/[slug]", type: "page" }],
};

async function revalidateWebsite(changedKinds: Set<string>): Promise<void> {
	const requests = [...changedKinds].flatMap(
		(kind) => KIND_INVALIDATION[kind] ?? [],
	);
	if (requests.length === 0) return;
	const base = process.env.VITE_WEBSITE_URL?.replace(/\/+$/, "");
	const secret = process.env.REVALIDATE_SECRET;
	if (!base || !secret) {
		console.warn(
			"website revalidation skipped: VITE_WEBSITE_URL/REVALIDATE_SECRET not configured —",
			"invalidate manually:",
			requests,
		);
		return;
	}
	for (const request of requests) {
		const query = new URLSearchParams();
		if (request.tag) query.set("tag", request.tag);
		if (request.path) query.set("path", request.path);
		if (request.type) query.set("type", request.type);
		try {
			const response = await fetch(`${base}/api/revalidate?${query}`, {
				method: "POST",
				headers: { "x-revalidate-secret": secret },
				signal: AbortSignal.timeout(5000),
			});
			if (!response.ok) {
				console.warn(
					`website revalidation failed: HTTP ${response.status}`,
					request,
				);
			}
		} catch (error) {
			console.warn("website revalidation request failed", request, error);
		}
	}
}

// ---------------------------------------------------------------------------

async function main(): Promise<void> {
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
	await revalidateWebsite(changed);
	await pool.end();
}

main().catch((err) => {
	console.error("backfill failed:", err);
	process.exitCode = 1;
});

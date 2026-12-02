import { createHash } from "node:crypto";
import type { PoolConnection } from "mysql2/promise";
import { execute, txExecute } from "./db";
import { recomputeArticleMetrics } from "./reading-metrics";

export const ARTICLE_LINK_ORIGIN = "https://xn--febl3a.co.il";

/**
 * Derived article-search index sync. Every article write enqueues the article
 * id into `article_search_queue` (same DDL as the Rust API's ensure_schema) in
 * the SAME transaction, so the enqueue commits atomically with the content
 * write — never silently lost, never pointing at a rolled-back row. The API
 * worker drains the queue; its periodic reconcile sweep catches even missed
 * enqueues via content hashes, so this is the fast path, not the only path.
 */
const ENSURE_SEARCH_QUEUE_SQL = `CREATE TABLE IF NOT EXISTS article_search_queue (
	article_id MEDIUMINT NOT NULL PRIMARY KEY,
	queued_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
	attempts SMALLINT UNSIGNED NOT NULL DEFAULT 0,
	last_error VARCHAR(240) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

const ENQUEUE_SEARCH_SQL = `INSERT INTO article_search_queue (article_id) VALUES (?)
	ON DUPLICATE KEY UPDATE queued_at = CURRENT_TIMESTAMP(6), attempts = 0, last_error = NULL`;

let searchQueueReady: Promise<void> | null = null;

/**
 * Creates the queue table lazily (once per process) — outside transactions,
 * because MySQL DDL implicitly commits. A failed ensure clears the cache so
 * the next write retries.
 */
export function ensureArticleSearchQueue(): Promise<void> {
	searchQueueReady ??= execute(ENSURE_SEARCH_QUEUE_SQL)
		.then(() => undefined)
		.catch((err: unknown) => {
			searchQueueReady = null;
			throw err;
		});
	return searchQueueReady;
}

/** Test hook: resets the memoized ensure so tests re-run it. */
export function _resetArticleSearchQueueCache(): void {
	searchQueueReady = null;
}

export function articleContentFingerprint(content: string): string {
	return createHash("sha256").update(content, "utf8").digest("hex");
}

export function enqueueArticleSearch(conn: PoolConnection, id: number) {
	return txExecute(conn, ENQUEUE_SEARCH_SQL, [id]);
}

/** Keep the derived reading metrics and search index current with the saved HTML. */
export async function syncArticleContentWrite(
	conn: PoolConnection,
	id: number,
	html: string | null,
) {
	await recomputeArticleMetrics(conn, id, html);
	await enqueueArticleSearch(conn, id);
}

import type { PoolConnection } from "mysql2/promise";
import {
	execute,
	lockedTransaction,
	query,
	txExecute,
	txQuery,
} from "@/lib/api-client";
import type { WebsiteRevalidationQueueStatus } from "../../../../shared/revalidate";
import { recordIsrInvalidation } from "../../../isr-telemetry.mjs";

export interface InvalidationWork {
	tags: string[];
	paths: string[];
	patterns: { path: string; type: "page" | "layout" }[];
	urls: string[];
}

const RUN_LOCK = "bible-on-site:website-revalidation";
const PAGE_SIZE = 200;
let schema: Promise<void> | undefined;

// Installed lazily by the website's existing database principal. No data
// deployment, prerender, or health check is needed to create these tables.
export function ensureRevalidationQueueSchema(): Promise<void> {
	schema ??= (async () => {
		await execute(`CREATE TABLE IF NOT EXISTS website_revalidation_queue (
			id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
			enqueued_at DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
			work JSON NOT NULL,
			kinds JSON NOT NULL,
			failed_at DATETIME(6) NULL,
			INDEX website_revalidation_queue_time (enqueued_at)
		) ENGINE=InnoDB`);
		await execute(`CREATE TABLE IF NOT EXISTS website_revalidation_publication (
			id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
			published_at DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
			tags JSON NOT NULL,
			INDEX website_revalidation_publication_time (published_at)
		) ENGINE=InnoDB`);
		await execute(`CREATE TABLE IF NOT EXISTS website_revalidation_warmup (
			publication_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
			work JSON NOT NULL,
			CONSTRAINT website_revalidation_warmup_publication
				FOREIGN KEY (publication_id) REFERENCES website_revalidation_publication (id)
				ON DELETE CASCADE
		) ENGINE=InnoDB`);
	})().catch((error: unknown) => {
		schema = undefined;
		throw error;
	});
	return schema;
}

export async function enqueueRevalidation(
	work: InvalidationWork,
	kinds: string[],
): Promise<void> {
	await ensureRevalidationQueueSchema();
	await execute(
		"INSERT INTO website_revalidation_queue (work, kinds) VALUES (?, ?)",
		[JSON.stringify(work), JSON.stringify(kinds)],
	);
}

export async function getRevalidationQueueStatus(): Promise<WebsiteRevalidationQueueStatus> {
	await ensureRevalidationQueueSchema();
	const [status] = await query<{
		running: number;
		lastFailure: string | null;
		kinds: Record<string, number> | null;
	}>(
		`SELECT IS_USED_LOCK(?) IS NOT NULL AS running,
			DATE_FORMAT(MAX(failed_at), '%Y-%m-%dT%H:%i:%s.%fZ') AS lastFailure,
			(SELECT JSON_OBJECTAGG(kind, total) FROM (
				SELECT changes.kind, COUNT(*) AS total
				FROM website_revalidation_queue,
					JSON_TABLE(kinds, '$[*]' COLUMNS (kind VARCHAR(32) PATH '$')) AS changes
				GROUP BY changes.kind
			) AS counts) AS kinds
		FROM website_revalidation_queue`,
		[RUN_LOCK],
	);
	const kinds = status?.kinds ?? {};
	return {
		pending: Object.values(kinds).reduce((sum, count) => sum + count, 0),
		running: Boolean(status?.running),
		lastFailure: status?.lastFailure ?? null,
		kinds,
	};
}

interface QueueRow {
	id: string;
	work: InvalidationWork;
	failed?: number | boolean;
}

function unionWork(rows: Pick<QueueRow, "work">[]): InvalidationWork {
	const tags = new Set<string>();
	const paths = new Set<string>();
	const patterns = new Map<string, InvalidationWork["patterns"][number]>();
	const urls = new Set<string>();
	for (const { work } of rows) {
		for (const tag of work.tags) tags.add(tag);
		for (const path of work.paths) paths.add(path);
		for (const pattern of work.patterns)
			patterns.set(JSON.stringify(pattern), pattern);
		for (const url of work.urls) urls.add(url);
	}
	return {
		tags: [...tags],
		paths: [...paths],
		patterns: [...patterns.values()],
		urls: [...urls],
	};
}

async function readBatch(connection: PoolConnection, before?: string) {
	const rows: QueueRow[] = [];
	const idPages: string[][] = [];
	let afterId = "0";
	for (;;) {
		const page = await txQuery<QueueRow>(
			connection,
			`SELECT CAST(id AS CHAR) AS id, work, failed_at IS NOT NULL AS failed
			FROM website_revalidation_queue
			WHERE id > CAST(? AS UNSIGNED) AND (? IS NULL OR enqueued_at < ?)
			ORDER BY id LIMIT ?`,
			[afterId, before ?? null, before ?? null, PAGE_SIZE],
		);
		if (page.length === 0) break;
		rows.push(...page);
		idPages.push(page.map(({ id }) => id));
		if (page.length < PAGE_SIZE) break;
		afterId = page[page.length - 1].id;
	}
	return { work: unionWork(rows), idPages, rows };
}

async function deleteRows(connection: PoolConnection, ids: string[]) {
	for (let offset = 0; offset < ids.length; offset += PAGE_SIZE) {
		const page = ids.slice(offset, offset + PAGE_SIZE);
		// Delete the exact snapshot. An edit inserted during the run must
		// survive, even if its auto-increment ID precedes a visible row.
		await txExecute(
			connection,
			`DELETE FROM website_revalidation_queue WHERE id IN (${page.map(() => "?").join(", ")})`,
			page,
		);
	}
}

async function deleteSnapshot(connection: PoolConnection, idPages: string[][]) {
	await deleteRows(connection, idPages.flat());
}

async function markRowsFailed(connection: PoolConnection, rows: QueueRow[]) {
	const ids = rows.map(({ id }) => id);
	for (let offset = 0; offset < ids.length; offset += PAGE_SIZE) {
		const page = ids.slice(offset, offset + PAGE_SIZE);
		await txExecute(
			connection,
			`UPDATE website_revalidation_queue SET failed_at = UTC_TIMESTAMP(6) WHERE id IN (${page.map(() => "?").join(", ")})`,
			page,
		);
	}
}

function recordPublication(
	insertId: number | undefined,
	tags: Iterable<string>,
	mode: "immediate" | "queued",
	queueEligible: boolean,
	sourceEditCount: number,
	eager: boolean,
) {
	if (process.env.NODE_ENV !== "production" || !insertId) return;
	recordIsrInvalidation({
		publicationId: String(insertId),
		tags,
		mode,
		queueEligible,
		...(eager ? { strategy: "eager" as const, sourceEditCount } : {}),
	});
}

async function insertPublication(
	connection: PoolConnection,
	tags: string[],
	work?: InvalidationWork,
) {
	const result = await txExecute(
		connection,
		"INSERT INTO website_revalidation_publication (tags) VALUES (?)",
		[JSON.stringify(tags)],
	);
	if (work) {
		await txExecute(
			connection,
			"INSERT INTO website_revalidation_warmup (publication_id, work) VALUES (?, ?)",
			[`${result.insertId}`, JSON.stringify({ ...work, tags })],
		);
	}
	return result;
}

function hasTargets(work: InvalidationWork | undefined) {
	return Boolean(work && (work.paths.length > 0 || work.patterns.length > 0));
}

export async function runRevalidationQueue(
	apply: (work: InvalidationWork) => string[],
): Promise<InvalidationWork | null> {
	await ensureRevalidationQueueSchema();
	const publication = await lockedTransaction(RUN_LOCK, async (connection) => {
		const { rows } = await readBatch(connection);
		if (rows.length === 0) return null;

		const freshRows = rows.filter(({ failed }) => !failed);
		const retryRows = rows.filter(({ failed }) => Boolean(failed));
		const successfulRows: QueueRow[] = [];
		const failedRows: QueueRow[] = [];
		const publicationTags = new Set<string>();
		const applyRow = (row: QueueRow) => {
			for (const tag of apply(row.work)) publicationTags.add(tag);
			successfulRows.push(row);
		};
		const applyIsolatedRow = (row: QueueRow) => {
			try {
				applyRow(row);
			} catch (error) {
				console.error("Queued website revalidation failed:", error);
				failedRows.push(row);
			}
		};

		if (freshRows.length > 0) {
			try {
				for (const tag of apply(unionWork(freshRows))) publicationTags.add(tag);
				successfulRows.push(...freshRows);
			} catch (error) {
				console.error("Queued website revalidation failed:", error);
				for (const row of freshRows) applyIsolatedRow(row);
			}
		}
		for (const row of retryRows) applyIsolatedRow(row);

		const work = successfulRows.length > 0 ? unionWork(successfulRows) : null;
		const inserted =
			publicationTags.size > 0 || hasTargets(work ?? undefined)
				? await insertPublication(
						connection,
						[...publicationTags],
						work ?? undefined,
					)
				: undefined;
		await deleteRows(
			connection,
			successfulRows.map(({ id }) => id),
		);
		await markRowsFailed(connection, failedRows);
		return {
			work,
			editCount: successfulRows.length,
			insertId: inserted?.insertId,
			tags: publicationTags,
		};
	});
	if (!publication) return null;
	recordPublication(
		publication.insertId,
		publication.tags,
		"queued",
		true,
		publication.editCount,
		true,
	);
	return publication.work;
}

export async function publishRevalidation(
	tags: string[],
	queueEligible = false,
	work?: InvalidationWork,
	sourceEditCount = 1,
): Promise<void> {
	if (tags.length === 0 && !hasTargets(work)) return;
	await ensureRevalidationQueueSchema();
	const publication = await lockedTransaction(RUN_LOCK, (connection) =>
		insertPublication(connection, tags, work),
	);
	recordPublication(
		publication.insertId,
		tags,
		"immediate",
		queueEligible,
		sourceEditCount,
		Boolean(work),
	);
}

export async function acknowledgeRevalidationThrough(
	checkpoint: string,
): Promise<string[]> {
	await ensureRevalidationQueueSchema();
	return lockedTransaction(RUN_LOCK, async (connection) => {
		const { work, idPages } = await readBatch(connection, checkpoint);
		await deleteSnapshot(connection, idPages);
		// Publications made after the snapshot may contain changes made
		// during the build and still need to expire its prerendered pages.
		await txExecute(
			connection,
			"DELETE FROM website_revalidation_publication WHERE published_at < ?",
			[checkpoint],
		);
		return work.urls;
	});
}

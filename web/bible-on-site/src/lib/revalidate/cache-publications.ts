import { clearUnitSummaryPrefetch } from "@/app/components/reading/unit-summary-prefetch";
import { query } from "@/lib/api-client";

const POLL_INTERVAL_MS = 10_000;
const READ_WAIT_MS = 500;
const PAGE_SIZE = 200;

type ApplyPublication = (
	tags: string[],
	publishedAt: number,
	id: string,
) => void;
type Refresh = (
	apply: ApplyPublication,
	strict?: boolean,
) => Promise<void> | undefined;
const runtime = globalThis as typeof globalThis & {
	bibleOnSiteRefreshCachePublications?: Refresh;
};

export function registerCachePublications(checkpoint: string): void {
	if (runtime.bibleOnSiteRefreshCachePublications) return;

	// Keep the snapshot boundary exact: SQL compares DATETIME(6) rather than
	// rounding via a JavaScript Date or applying the local process timezone.
	const snapshot = checkpoint.replace("T", " ").slice(0, -1);
	let cursor = "0";
	let nextReadAt = 0;
	let activeRead: Promise<void> | undefined;
	let pendingRead: Promise<void> | undefined;
	let strictBatch: Promise<void> | undefined;

	async function readPublications(apply: ApplyPublication) {
		let rows: { id: string; tags: string[]; publishedAt: number | string }[];
		do {
			rows = await query(
				`SELECT CAST(id AS CHAR) AS id, tags,
					TIMESTAMPDIFF(MICROSECOND, '1970-01-01', published_at) DIV 1000 AS publishedAt
				FROM website_revalidation_publication
				WHERE id > CAST(? AS UNSIGNED) AND published_at >= ?
				ORDER BY id LIMIT ?`,
				[cursor, snapshot, PAGE_SIZE],
			);
			for (const row of rows) {
				apply(row.tags, Number(row.publishedAt), row.id);
				// Writers serialize commits, so future reads cannot miss a lower ID.
				cursor = row.id;
			}
			if (rows.length > 0) clearUnitSummaryPrefetch();
		} while (rows.length === PAGE_SIZE);
	}

	function startRead(apply: ApplyPublication) {
		activeRead = readPublications(apply)
			.catch((error: unknown) => {
				// On first rollout, before the queue's first mutation or
				// deployment acknowledgement, there are no publications yet.
				if (
					typeof error === "object" &&
					error !== null &&
					"code" in error &&
					error.code === "ER_NO_SUCH_TABLE"
				) {
					return;
				}
				throw error;
			})
			.finally(() => {
				activeRead = undefined;
				pendingRead = undefined;
				nextReadAt = performance.now() + POLL_INTERVAL_MS;
			});
		return activeRead;
	}

	function waitForRead(read: Promise<void>, strict: boolean): Promise<void> {
		let timer: ReturnType<typeof setTimeout>;
		const deadline = new Promise<void>((resolve, reject) => {
			timer = setTimeout(() => {
				if (strict)
					reject(new Error("Timed out reading website ISR publications"));
				else resolve();
			}, READ_WAIT_MS);
		});
		return Promise.race([read, deadline]).finally(() => clearTimeout(timer));
	}

	function requestStrictRead(apply: ApplyPublication) {
		// Batch only requests waiting before the SQL read starts. A request
		// that arrives after the query began needs a later DB snapshot.
		strictBatch ??= new Promise<void>((resolve, reject) => {
			setImmediate(async () => {
				while (activeRead) await activeRead.catch(() => {});
				strictBatch = undefined;
				startRead(apply).then(resolve, reject);
			});
		});
		return waitForRead(strictBatch, true);
	}

	// The standalone handler is outside Next's instrumentation bundle.
	// Both use one pool/cursor and share the framework's tag manifest.
	runtime.bibleOnSiteRefreshCachePublications = (apply, strict) => {
		if (strict) return requestStrictRead(apply);
		if (pendingRead) return pendingRead;
		if (activeRead || strictBatch || performance.now() < nextReadAt) return;

		const read = startRead(apply).catch((error: unknown) => {
			console.error("Could not restore website ISR publications", error);
		});
		// If the database is slow, serve from the local cache while the same
		// in-flight read finishes for cache lookups other than HTML.
		pendingRead = waitForRead(read, false);
		return pendingRead;
	};
}

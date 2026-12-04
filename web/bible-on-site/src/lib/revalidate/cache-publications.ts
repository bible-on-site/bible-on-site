import { clearUnitSummaryPrefetch } from "@/app/components/reading/unit-summary-prefetch";
import { query } from "@/lib/api-client";

const POLL_INTERVAL_MS = 10_000;
const READ_WAIT_MS = 500;
const PAGE_SIZE = 200;

type ApplyPublication = (tags: string[], publishedAt: number) => void;
type Refresh = (apply: ApplyPublication) => Promise<void> | undefined;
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
	let pendingRead: Promise<void> | undefined;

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
				apply(row.tags, Number(row.publishedAt));
				// Writers serialize commits, so future reads cannot miss a lower ID.
				cursor = row.id;
			}
			if (rows.length > 0) clearUnitSummaryPrefetch();
		} while (rows.length === PAGE_SIZE);
	}

	// The standalone cache handler is loaded by Node outside Next's bundled
	// instrumentation. Share the reader, without duplicating the pool or
	// importing a second copy of the framework's tag manifest.
	runtime.bibleOnSiteRefreshCachePublications = (apply) => {
		if (pendingRead) return pendingRead;
		if (performance.now() < nextReadAt) return;

		let timer: ReturnType<typeof setTimeout>;
		const wait = new Promise<void>((resolve) => {
			timer = setTimeout(resolve, READ_WAIT_MS);
		});
		const read = readPublications(apply)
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
				console.error("Could not restore website ISR publications", error);
			})
			.finally(() => {
				clearTimeout(timer);
				pendingRead = undefined;
				nextReadAt = performance.now() + POLL_INTERVAL_MS;
			});
		// If the database is slow, serve from the local cache while the same
		// in-flight read finishes. Later reads still see the applied tags.
		pendingRead = Promise.race([read, wait]);
		return pendingRead;
	};
}

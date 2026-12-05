import { revalidatePath, revalidateTag } from "next/cache";
import {
	NEXT_CACHE_IMPLICIT_TAG_ID,
	NEXT_CACHE_SOFT_TAG_MAX_LENGTH,
} from "next/dist/lib/constants";
import { encodeHeaderSafe } from "next/dist/server/lib/encode-header-safe";
import { removeTrailingSlash } from "next/dist/shared/lib/router/utils/remove-trailing-slash";
import { after, type NextRequest, NextResponse } from "next/server";
import { clearUnitSummaryPrefetch } from "@/app/components/reading/unit-summary-prefetch";
import { seferIdByPerekId } from "@/lib/dedications/service";
import {
	ChangeValidationError,
	parseEntityChanges,
} from "@/lib/revalidate/contract";
import { resolveEntityChanges } from "@/lib/revalidate/dependencies";
import {
	enqueueRevalidation,
	getRevalidationQueueStatus,
	type InvalidationWork,
	publishRevalidation,
	runRevalidationQueue,
} from "@/lib/revalidate/queue";
import { seferPerekDedicationsTag } from "@/lib/revalidate/tags";
import { warmTargetPathAliases } from "@/lib/revalidate/warm-targets";
import {
	wakeWebsiteWarmup,
	websiteWarmupStatus,
} from "@/lib/revalidate/warmup-worker";
import { collectSubmissionPaths, submitIndexNow } from "@/lib/seo/indexnow";

/**
 * On-demand invalidation for public content caches. Writers submit the
 * dependencies of committed changes. Opt in to batching with
 * WEBSITE_ISR_QUEUE_ENABLED=true. The admin can inspect and run pending work
 * using action=status and action=run even when new work is published immediately.
 *
 * Only requests with action=enqueue can be batched. Legacy requests and
 * clock-driven dedication expiry always publish immediately.
 *
 * Two ingress shapes:
 *
 * - JSON body `{ "changes": EntityChange[] }` — the admin-server contract.
 *   The website owns the dependency index and resolves each change to the
 *   entity-scoped cache tags and route paths whose output consumes it
 *   (see `src/lib/revalidate/`). Resolving on intake preserves edges that
 *   subsequent edits could remove before an operator runs the queue.
 *
 * - Query parameters (operator/manual path, kept for compatibility):
 *   - `path`: a site-relative route to invalidate (e.g. `/929/5`). A dynamic
 *     route pattern (e.g. `/pedia/[slug]`) defaults `type` to `page`.
 *   - `type`: `page` | `layout`, forwarded to `revalidatePath`.
 *   - `tag`: a cache tag to expire (e.g. `articles`, `authors`, `perushim`,
 *     `tanahpedia-entity-refs`). `path` and `tag` may be combined in one call.
 *   - `url` (repeatable): a site-relative public path whose content changed
 *     (e.g. `/929/5/12`, `/pedia/משה`). After successful invalidation the
 *     collected URLs — resolved dependency paths and a literal `path`
 *     included — are submitted to IndexNow once the response completes. A
 *     call carrying only `url` params performs no invalidation and serves
 *     as the operator path for bulk/data changes.
 *
 * The secret is required in production (`REVALIDATE_SECRET`). Send it in the
 * `x-revalidate-secret` header — the admin caller does this so the secret
 * stays out of URLs (and therefore out of access logs on the cluster's
 * plaintext hop). A `?secret=` query parameter is still accepted for
 * operator/manual calls.
 *
 * Each publication durably schedules eager regeneration. Website tasks rebuild
 * their local static caches even when no reader visits the affected pages.
 * Content saves can return once that work is recorded.
 */

/** Body byte bound — a legitimate batch is a few KB of entity changes. */
const MAX_BODY_BYTES = 64 * 1024;

function applyInvalidation(work: InvalidationWork) {
	// Primed unit summaries predate this invalidation; drop them so a later
	// flat-page read refetches instead of caching the stale batch result.
	clearUnitSummaryPrefetch();
	for (const tag of work.tags) {
		revalidateTag(tag, { expire: 0 });
	}
	for (const path of work.paths) {
		revalidatePath(path);
	}
	for (const pattern of work.patterns) {
		revalidatePath(pattern.path, pattern.type);
	}
}

// Next implements path revalidation with implicit tags. Persist equivalent
// tag keys so a replacement task can expire its original build seeds too.
function applyPublishedInvalidation(work: InvalidationWork): string[] {
	const tags = new Set(work.tags.map(encodeHeaderSafe));
	for (const { path, type } of [
		...work.paths.flatMap((path) =>
			warmTargetPathAliases(path).map((alias) => ({
				path: alias,
				type: undefined,
			})),
		),
		...work.patterns,
	]) {
		if (path.length > NEXT_CACHE_SOFT_TAG_MAX_LENGTH) continue;
		const encoded = encodeHeaderSafe(removeTrailingSlash(path));
		const key = type
			? `${encoded.endsWith("/") ? encoded : `${encoded}/`}${type}`
			: encoded;
		tags.add(`${NEXT_CACHE_IMPLICIT_TAG_ID}${key}`);
		if (key === "/") tags.add(`${NEXT_CACHE_IMPLICIT_TAG_ID}/index`);
		if (key === "/index") tags.add(`${NEXT_CACHE_IMPLICIT_TAG_ID}/`);
	}
	applyInvalidation(work);
	return [...tags];
}

function scheduleIndexNow(urls: string[]) {
	const notifyPaths = collectSubmissionPaths(urls);
	after(() => submitIndexNow(notifyPaths));
}

async function queueAction(action: "run" | "status", enabled: boolean) {
	try {
		let status = await getRevalidationQueueStatus();
		if (action === "run") {
			if (!status.running && status.pending > 0) {
				const work = await runRevalidationQueue(applyPublishedInvalidation);
				if (work) scheduleIndexNow(work.urls);
				status = await getRevalidationQueueStatus();
			}
			wakeWebsiteWarmup(true);
		}
		const warmup = websiteWarmupStatus();
		return NextResponse.json({
			...status,
			enabled,
			...(warmup && {
				warming: warmup.warming,
				running: status.running || warmup.running,
				lastFailure: warmup.lastFailure ?? status.lastFailure,
			}),
		});
	} catch (error) {
		console.error("Website revalidation queue request failed:", error);
		return NextResponse.json(
			{ error: "Website revalidation queue unavailable" },
			{ status: 503 },
		);
	}
}

export async function POST(request: NextRequest) {
	const searchParams = request.nextUrl.searchParams;
	// Header first — callers should never put the secret in the URL; the
	// query parameter remains for operator/manual calls.
	const secret =
		request.headers.get("x-revalidate-secret") ?? searchParams.get("secret");

	// Validate secret in production — before any parsing or side effects.
	if (process.env.NODE_ENV === "production") {
		const expectedSecret = process.env.REVALIDATE_SECRET;
		if (!expectedSecret || secret !== expectedSecret) {
			return NextResponse.json({ error: "Invalid secret" }, { status: 401 });
		}
	}

	const action = searchParams.get("action");
	const queueEnabled = process.env.WEBSITE_ISR_QUEUE_ENABLED === "true";
	if (action === "run" || action === "status")
		return queueAction(action, queueEnabled);
	if (action !== null && action !== "enqueue" && action !== "immediate") {
		return NextResponse.json({ error: "Invalid action" }, { status: 400 });
	}
	const path = searchParams.get("path");
	const type = searchParams.get("type");
	const tag = searchParams.get("tag");
	const urls = searchParams.getAll("url");

	if (path !== null && !path.startsWith("/")) {
		return NextResponse.json({ error: "Invalid path" }, { status: 400 });
	}
	if (type !== null && type !== "page" && type !== "layout") {
		return NextResponse.json({ error: "Invalid type" }, { status: 400 });
	}
	// Narrowed for the patterns array below — the check above guarantees it.
	const pathType: "page" | "layout" | null =
		type === "page" || type === "layout" ? type : null;
	if (urls.some((url) => !url.startsWith("/") || url.startsWith("//"))) {
		return NextResponse.json({ error: "Invalid url" }, { status: 400 });
	}

	// Typed entity changes arrive as a JSON body; resolve them through the
	// website-owned dependency index.
	let resolved: Awaited<ReturnType<typeof resolveEntityChanges>> | null = null;
	let kinds: string[] = [];
	if (request.headers.get("content-type")?.includes("application/json")) {
		const bodySize = Number(request.headers.get("content-length") ?? 0);
		if (bodySize > MAX_BODY_BYTES) {
			return NextResponse.json(
				{ error: "Request body too large" },
				{ status: 400 },
			);
		}
		let body: unknown;
		try {
			// content-length may be absent on chunked uploads — bound the
			// decoded text too so an unbounded body cannot reach the parser.
			const bodyText = await request.text();
			if (bodyText.length > MAX_BODY_BYTES) {
				return NextResponse.json(
					{ error: "Request body too large" },
					{ status: 400 },
				);
			}
			body = JSON.parse(bodyText);
		} catch {
			return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
		}
		let changes: ReturnType<typeof parseEntityChanges>;
		try {
			changes = parseEntityChanges(body);
		} catch (error) {
			if (error instanceof ChangeValidationError) {
				return NextResponse.json({ error: error.message }, { status: 400 });
			}
			throw error;
		}
		try {
			resolved = await resolveEntityChanges(changes);
			kinds = changes.map(({ kind }) => kind);
		} catch (error) {
			console.error("Dependency resolution failed:", error);
			return NextResponse.json(
				{ error: "Failed to resolve entity dependencies" },
				{ status: 500 },
			);
		}
	}

	if (
		!path &&
		!tag &&
		urls.length === 0 &&
		(resolved === null ||
			(resolved.tags.length === 0 &&
				resolved.paths.length === 0 &&
				resolved.patterns.length === 0))
	) {
		return NextResponse.json(
			{ error: "Either path or tag parameter is required" },
			{ status: 400 },
		);
	}

	try {
		// Preserve the manual per-perek tag ingress: the book's spread map
		// now uses one aggregate tag to stay below Next's per-entry tag limit.
		const manualTags = tag ? [tag] : [];
		const perekMatch = /^perek:([1-9]\d*):dedications$/.exec(tag ?? "");
		if (perekMatch) {
			const seferId = seferIdByPerekId(Number(perekMatch[1]));
			if (seferId !== undefined)
				manualTags.push(seferPerekDedicationsTag(seferId));
		}
		const work: InvalidationWork = {
			tags: [...(resolved?.tags ?? []), ...manualTags],
			paths: [
				...(resolved?.paths ?? []),
				...(path && !path.includes("[") ? [path] : []),
			],
			patterns: [
				...(resolved?.patterns ?? []),
				...(path?.includes("[") ? [{ path, type: pathType ?? "page" }] : []),
			],
			urls: [
				...(path && !path.includes("[") ? [path] : []),
				...(resolved?.urls ?? []),
				...urls,
			],
		};
		const queueEligible = action === "enqueue";
		if (queueEligible && queueEnabled) {
			await enqueueRevalidation(work, kinds.length > 0 ? kinds : ["manual"]);
			return NextResponse.json({ queued: true }, { status: 202 });
		}
		await publishRevalidation(
			applyPublishedInvalidation(work),
			queueEligible,
			work,
			kinds.length || 1,
		);
		wakeWebsiteWarmup();

		scheduleIndexNow(work.urls);

		return NextResponse.json({
			revalidated: true,
			...(queueEligible ? { queued: false } : {}),
			...(tag ? { tag } : {}),
			...(path ? { path } : {}),
			...(type ? { type } : {}),
			...(resolved
				? {
						resolved: {
							tags: resolved.tags.length,
							paths: resolved.paths.length,
							patterns: resolved.patterns.length,
						},
					}
				: {}),
			timestamp: new Date().toISOString(),
		});
	} catch (error) {
		console.error("Revalidation error:", error);
		return NextResponse.json(
			{ error: "Failed to revalidate" },
			{ status: 500 },
		);
	}
}

import { createHash, randomUUID } from "node:crypto";

export const ISR_TELEMETRY_EVENT = "website.isr.v1";
export const ISR_EAGER_TELEMETRY_EVENT = "website.isr.v2";
export const ISR_WARM_OUTCOMES = /** @type {const} */ ([
	"written",
	"already-fresh",
	"retired",
	"failed",
	"superseded",
	"not-cacheable",
]);

/** @type {typeof globalThis & {bibleOnSiteIsrTelemetryProcess?: {id: string, sequence: number}}} */
const runtime = globalThis;

/** @param {string} value */
function hashIdentifier(value) {
	return createHash("sha256").update(value).digest("hex");
}

/** @param {Record<string, string | number | boolean>} fields */
function emit(fields, event = ISR_TELEMETRY_EVENT) {
	// Next's bundled route and the cache hook can load separate module copies.
	runtime.bibleOnSiteIsrTelemetryProcess ??= {
		id: randomUUID(),
		sequence: 0,
	};
	const instance = runtime.bibleOnSiteIsrTelemetryProcess;
	instance.sequence++;
	console.log(
		JSON.stringify({
			event,
			processId: instance.id,
			sequence: instance.sequence,
			...fields,
		}),
	);
}

/**
 * @param {{publicationId: string, mode: 'immediate' | 'queued', queueEligible: boolean, tags: Iterable<string>, strategy?: 'eager', sourceEditCount?: number, at?: number}} publication
 */
export function recordIsrInvalidation({
	publicationId,
	mode,
	queueEligible,
	tags,
	strategy,
	sourceEditCount,
	at = Date.now(),
}) {
	const fields = {
		type: "invalidation",
		at: new Date(at).toISOString(),
		publicationId,
		mode,
		queueEligible,
		tagCount: new Set(tags).size,
	};
	if (strategy === "eager") {
		emit(
			{
				...fields,
				strategy,
				...(sourceEditCount === undefined ? {} : { sourceEditCount }),
			},
			ISR_EAGER_TELEMETRY_EVENT,
		);
	} else {
		emit(fields);
	}
}

/**
 * @param {{cacheKey: string, kind: 'APP_PAGE' | 'PAGES' | 'APP_ROUTE', elapsedMs: number, publicationId: string}} regeneration
 */
export function recordIsrRegeneration({
	cacheKey,
	kind,
	elapsedMs,
	publicationId,
}) {
	emit({
		type: "regeneration",
		at: new Date().toISOString(),
		publicationId,
		kind,
		cacheKeyHash: hashIdentifier(cacheKey),
		elapsedMs: Math.round(elapsedMs * 1_000) / 1_000,
	});
}

/**
 * @param {{publicationId: string, path: string, outcome: 'planned' | (typeof ISR_WARM_OUTCOMES)[number], elapsedMs?: number, replicaId?: string, kind?: 'APP_PAGE' | 'PAGES' | 'APP_ROUTE'}} target
 */
export function recordIsrWarmTarget({
	publicationId,
	path,
	outcome,
	elapsedMs,
	replicaId,
	kind,
}) {
	emit(
		{
			type: "warm-target",
			at: new Date().toISOString(),
			publicationId,
			pathHash: hashIdentifier(path),
			outcome,
			...(elapsedMs === undefined
				? {}
				: { elapsedMs: Math.round(elapsedMs * 1_000) / 1_000 }),
			...(replicaId === undefined
				? {}
				: { replicaId: hashIdentifier(replicaId) }),
			...(kind === undefined ? {} : { kind }),
		},
		ISR_EAGER_TELEMETRY_EVENT,
	);
}

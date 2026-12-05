import { createHash, randomUUID } from "node:crypto";

export const ISR_TELEMETRY_EVENT = "website.isr.v1";

/** @type {typeof globalThis & {bibleOnSiteIsrTelemetryProcess?: {id: string, sequence: number}}} */
const runtime = globalThis;

/** @param {Record<string, string | number | boolean>} fields */
function emit(fields) {
	// Next's bundled route and the cache hook can load separate module copies.
	runtime.bibleOnSiteIsrTelemetryProcess ??= {
		id: randomUUID(),
		sequence: 0,
	};
	const instance = runtime.bibleOnSiteIsrTelemetryProcess;
	instance.sequence++;
	console.log(
		JSON.stringify({
			event: ISR_TELEMETRY_EVENT,
			processId: instance.id,
			sequence: instance.sequence,
			...fields,
		}),
	);
}

/**
 * @param {{publicationId: string, mode: 'immediate' | 'queued', queueEligible: boolean, tags: Iterable<string>, at?: number}} publication
 */
export function recordIsrInvalidation({
	publicationId,
	mode,
	queueEligible,
	tags,
	at = Date.now(),
}) {
	emit({
		type: "invalidation",
		at: new Date(at).toISOString(),
		publicationId,
		mode,
		queueEligible,
		tagCount: new Set(tags).size,
	});
}

/**
 * @param {{cacheKey: string, kind: 'APP_PAGE' | 'PAGES', elapsedMs: number, publicationId: string}} regeneration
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
		cacheKeyHash: createHash("sha256").update(cacheKey).digest("hex"),
		elapsedMs: Math.round(elapsedMs * 1_000) / 1_000,
	});
}

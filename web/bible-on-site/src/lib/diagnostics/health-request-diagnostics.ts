import "server-only";

import { subscribe } from "node:diagnostics_channel";
import type { IncomingMessage, ServerResponse } from "node:http";
import { performance } from "node:perf_hooks";

const STARTED = Symbol.for("bible-on-site.health-request-diagnostics");
const REQUEST_ID = /^[0-9a-f]{32}$/;
type DiagnosticsGlobal = typeof globalThis & { [STARTED]?: true };

interface RequestStart {
	request: IncomingMessage;
	response: ServerResponse;
}

function recordHealthRequest(message: unknown): void {
	const { request, response } = message as RequestStart;
	const { method, url } = request;
	if (method !== "GET" && method !== "HEAD") return;
	if (url !== "/api/health" && !url?.startsWith("/api/health?")) return;

	const requestId = request.headers["x-request-id"];
	if (typeof requestId !== "string" || !REQUEST_ID.test(requestId)) return;

	// Node publishes after parsing the incoming request. The finish event
	// includes handing the response to the OS, before any network transit.
	const start = performance.now();
	const startedAt = new Date().toISOString();
	response.once("finish", () => {
		console.log(
			JSON.stringify({
				event: "health_request_timing",
				request_id: requestId,
				method,
				status: response.statusCode,
				started_at: startedAt,
				duration_ms: Math.round((performance.now() - start) * 1000) / 1000,
			}),
		);
	});
}

export function startHealthRequestDiagnostics(): void {
	if (process.env.ENABLE_HEALTH_REQUEST_DIAGNOSTICS !== "1") return;
	const state = globalThis as DiagnosticsGlobal;
	if (state[STARTED]) return;

	subscribe("http.server.request.start", recordHealthRequest);
	state[STARTED] = true;
}

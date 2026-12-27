import {
	createServer,
	request as forwardRequest,
	type IncomingMessage,
	type Server,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import {
	createSeededRecitationFixture,
	type RecitationFixtureAlignment,
	type RecitationFixtureFormat,
	type SeededRecitationFixture,
} from "./recitation-fixture";

export interface RecitationFixtureProxyOptions {
	targetOrigin: string;
	perekId: number;
	format?: RecitationFixtureFormat;
	alignment?: RecitationFixtureAlignment;
}

export interface StartedRecitationFixtureProxy {
	origin: string;
	port: number;
	fixture: SeededRecitationFixture;
	close: () => Promise<void>;
}

const HOP_BY_HOP_HEADERS = new Set([
	"connection",
	"keep-alive",
	"proxy-authenticate",
	"proxy-authorization",
	"te",
	"trailer",
	"transfer-encoding",
	"upgrade",
]);

function withoutHopByHopHeaders<T extends Record<string, unknown>>(headers: T) {
	return Object.fromEntries(
		Object.entries(headers).filter(
			([name]) => !HOP_BY_HOP_HEADERS.has(name.toLowerCase()),
		),
	) as T;
}

function sendJson(response: ServerResponse, value: unknown) {
	const body = JSON.stringify(value);
	response.writeHead(200, {
		"cache-control": "no-store",
		"content-type": "application/json; charset=utf-8",
		"content-length": Buffer.byteLength(body),
	});
	response.end(body);
}

function forwardToTarget(
	request: IncomingMessage,
	response: ServerResponse,
	target: URL,
) {
	const targetUrl = new URL(request.url ?? "/", target);
	// Preserve the browser-visible loopback host. Server Actions validate it
	// against Origin, and application-generated absolute URLs must stay on the
	// fixture origin rather than leaking the implementation-detail target port.
	const headers = withoutHopByHopHeaders({ ...request.headers });
	const upstream = forwardRequest(
		{
			hostname: target.hostname,
			port: target.port,
			path: `${targetUrl.pathname}${targetUrl.search}`,
			method: request.method,
			headers,
		},
		(upstreamResponse) => {
			response.writeHead(
				upstreamResponse.statusCode ?? 502,
				withoutHopByHopHeaders({ ...upstreamResponse.headers }),
			);
			upstreamResponse.pipe(response);
		},
	);
	upstream.on("error", (error) => {
		if (!response.headersSent) {
			response.writeHead(502, { "content-type": "text/plain" });
		}
		response.end(`Fixture proxy upstream error: ${error.message}`);
	});
	request.pipe(upstream);
}

/**
 * Serve the deterministic recitation fixture to browsers that cannot use
 * Playwright's per-page request interception (notably real Android Chrome),
 * while forwarding every unrelated request to the normal E2E server.
 */
export async function startRecitationFixtureProxy({
	targetOrigin,
	perekId,
	format = "mp3",
	alignment = "ready",
}: RecitationFixtureProxyOptions): Promise<StartedRecitationFixtureProxy> {
	const target = new URL(targetOrigin);
	let fixture: SeededRecitationFixture;
	const server: Server = createServer((request, response) => {
		const path = new URL(request.url ?? "/", "http://fixture.invalid").pathname;
		if (path === `/api/recitation/${perekId}`) {
			sendJson(response, fixture.manifest);
			return;
		}
		if (path === fixture.audio.path) {
			response.writeHead(200, {
				"cache-control": "no-store",
				"content-type": fixture.audio.contentType,
				"content-length": fixture.audio.bytes.length,
			});
			response.end(Buffer.from(fixture.audio.bytes));
			return;
		}
		if (path === `/generated/sefarim/${fixture.filename}`) {
			sendJson(response, fixture.sefer);
			return;
		}
		forwardToTarget(request, response, target);
	});
	server.listen(0, "127.0.0.1");
	await new Promise<void>((resolve, reject) => {
		server.once("listening", resolve);
		server.once("error", reject);
	});
	const address = server.address() as AddressInfo;
	const origin = `http://127.0.0.1:${address.port}`;
	fixture = createSeededRecitationFixture(perekId, {
		format,
		alignment,
		audioOrigin: origin,
	});
	return {
		origin,
		port: address.port,
		fixture,
		close: () =>
			new Promise((resolve, reject) => {
				server.closeAllConnections();
				server.close((error) => (error ? reject(error) : resolve()));
			}),
	};
}

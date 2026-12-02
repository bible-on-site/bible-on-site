/** @jest-environment node */
import { once } from "node:events";
import { createServer, request } from "node:http";
import { startHealthRequestDiagnostics } from "@/lib/diagnostics/health-request-diagnostics";

test("measures only correlated website health responses and registers once", async () => {
	const diagnostics = jest.requireActual<
		typeof import("node:diagnostics_channel")
	>("node:diagnostics_channel");
	const subscribe = jest.spyOn(diagnostics, "subscribe");
	const log = jest.spyOn(console, "log").mockImplementation(() => {});
	const flag = process.env.ENABLE_HEALTH_REQUEST_DIAGNOSTICS;
	const id = "0123456789abcdef0123456789abcdef";
	const server = createServer((request, response) => {
		response.statusCode = request.method === "HEAD" ? 503 : 200;
		response.end("health");
	});

	try {
		delete process.env.ENABLE_HEALTH_REQUEST_DIAGNOSTICS;
		startHealthRequestDiagnostics();
		expect(subscribe).not.toHaveBeenCalled();
		process.env.ENABLE_HEALTH_REQUEST_DIAGNOSTICS = "1";
		startHealthRequestDiagnostics();
		startHealthRequestDiagnostics();
		expect(subscribe).toHaveBeenCalledTimes(1);

		server.listen(0, "127.0.0.1");
		await once(server, "listening");
		const address = server.address() as { port: number };
		const probe = (path: string, method: string, requestId?: string) =>
			new Promise<void>((resolve, reject) => {
				const client = request(
					{
						hostname: "127.0.0.1",
						port: address.port,
						path,
						method,
						headers:
							requestId === undefined ? {} : { "X-Request-ID": requestId },
					},
					(response) => {
						response.once("end", resolve);
						response.once("error", reject);
						response.resume();
					},
				);
				client.once("error", reject);
				client.end();
			});

		await probe("/api/health?ignored=private", "GET", id);
		await probe("/api/health", "HEAD", id);
		await probe("/api/health/ready", "GET", id);
		await probe("/api/health", "POST", id);
		await probe("/api/health", "GET", "invalid");
		await probe("/api/health", "GET");

		const rows = log.mock.calls.map(([line]) => JSON.parse(line));
		expect(rows).toEqual(
			[
				["GET", 200],
				["HEAD", 503],
			].map(([method, status]) => ({
				event: "health_request_timing",
				request_id: id,
				method,
				status,
				started_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
				duration_ms: expect.any(Number),
			})),
		);
		for (const row of rows) expect(row.duration_ms).toBeGreaterThanOrEqual(0);
	} finally {
		if (flag === undefined)
			delete process.env.ENABLE_HEALTH_REQUEST_DIAGNOSTICS;
		else process.env.ENABLE_HEALTH_REQUEST_DIAGNOSTICS = flag;
		for (const [name, listener] of subscribe.mock.calls) {
			diagnostics.unsubscribe(name, listener);
		}
		delete (globalThis as Record<symbol, unknown>)[
			Symbol.for("bible-on-site.health-request-diagnostics")
		];
		subscribe.mockRestore();
		log.mockRestore();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});

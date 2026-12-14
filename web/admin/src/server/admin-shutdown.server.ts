import "@tanstack/react-start/server-only";

type Stop = () => unknown;

interface Shutdown {
	requests: Set<Promise<Response>>;
	stops: Set<Stop>;
	draining?: Promise<void>;
	stopping: boolean;
}

const SHUTDOWN = Symbol.for("tanah.admin.shutdown");
const globals = globalThis as typeof globalThis & { [SHUTDOWN]?: Shutdown };

function shutdownState(): Shutdown {
	// Worker and web code run in separately built bundles of the same process.
	globals[SHUTDOWN] ??= {
		requests: new Set(),
		stops: new Set(),
		stopping: false,
	};
	return globals[SHUTDOWN];
}

export function adminIsShuttingDown(): boolean {
	return shutdownState().draining !== undefined;
}

export function onAdminShutdown(stop: Stop): void {
	const shutdown = shutdownState();
	if (!shutdown.stopping) shutdown.stops.add(stop);
}

export async function trackAdminRequest(
	handle: () => Promise<Response>,
): Promise<Response> {
	const shutdown = shutdownState();
	if (shutdown.draining) return new Response(null, { status: 503 });
	const response = Promise.resolve().then(handle);
	shutdown.requests.add(response);
	try {
		return await response;
	} finally {
		shutdown.requests.delete(response);
	}
}

export function drainAdminBackgroundWork(): Promise<void> {
	const shutdown = shutdownState();
	shutdown.draining ??= Promise.resolve().then(async () => {
		// Nitro can close sockets before the handlers have finished their writes.
		await Promise.allSettled(shutdown.requests);
		shutdown.stopping = true;
		const stops = [...shutdown.stops];
		shutdown.stops.clear();
		const results = await Promise.allSettled(stops.map(async (stop) => stop()));
		const failures = results.flatMap((result) =>
			result.status === "rejected" ? [result.reason] : [],
		);
		if (failures.length)
			throw new AggregateError(failures, "Admin background shutdown failed");
	});
	return shutdown.draining;
}

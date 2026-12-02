import "@tanstack/react-start/server-only";

type Stop = () => unknown;

interface Shutdown {
	stops: Set<Stop>;
	draining?: Promise<void>;
}

const SHUTDOWN = Symbol.for("tanah.admin.shutdown");
const globals = globalThis as typeof globalThis & { [SHUTDOWN]?: Shutdown };

function shutdownState(): Shutdown {
	// Worker and web code run in separately built bundles of the same process.
	globals[SHUTDOWN] ??= { stops: new Set() };
	return globals[SHUTDOWN];
}

export function adminIsShuttingDown(): boolean {
	return shutdownState().draining !== undefined;
}

export function onAdminShutdown(stop: Stop): void {
	const shutdown = shutdownState();
	if (!shutdown.draining) shutdown.stops.add(stop);
}

export function drainAdminBackgroundWork(): Promise<void> {
	const shutdown = shutdownState();
	shutdown.draining ??= Promise.resolve().then(async () => {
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

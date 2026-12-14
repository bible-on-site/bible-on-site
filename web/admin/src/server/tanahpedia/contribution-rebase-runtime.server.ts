import { adminIsShuttingDown, onAdminShutdown } from "../admin-shutdown.server";

let timer: ReturnType<typeof setInterval> | undefined;
let running: Promise<void> | undefined;
function drain(): void {
	if (running || adminIsShuttingDown()) return;
	running = import("./contribution-rebases.server")
		.then((m) => {
			if (!adminIsShuttingDown()) return m.resumePendingContributionRebases();
		})
		.catch((error) => {
			console.error(
				"Pending contribution comparison refresh failed",
				error instanceof Error ? error.message : "unknown error",
			);
		})
		.finally(() => {
			running = undefined;
		});
}
/** Repair interrupted post-merge refreshes without losing their durable marker. */
export function ensureContributionRebasesStarted(): void {
	if (timer || adminIsShuttingDown()) return;
	const started = setInterval(drain, 30000);
	started.unref?.();
	timer = started;
	onAdminShutdown(() => {
		clearInterval(started);
		return running;
	});
	drain();
}

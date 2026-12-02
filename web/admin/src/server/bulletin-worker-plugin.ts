import { definePlugin } from "nitro";
import { useNitroHooks as getNitroHooks } from "nitro/app";
import {
	drainAdminBackgroundWork,
	onAdminShutdown,
} from "./admin-shutdown.server";
import { closeProductionPool } from "./db-pool.server";
import {
	ensureEmailWorkerStarted,
	stopEmailWorkerRuntime,
} from "./email-worker-runtime.server";
import { productionRuntime } from "./environment.server";

export default definePlugin(() => {
	if (!productionRuntime()) return;
	onAdminShutdown(stopEmailWorkerRuntime);
	// Nitro runs close hooks after the HTTP server has finished draining.
	getNitroHooks().hook("close", async () => {
		try {
			await drainAdminBackgroundWork();
		} finally {
			await closeProductionPool();
		}
	});
	void ensureEmailWorkerStarted().catch(() => {
		// The worker runtime records the sanitized failure and exposes it to requests.
	});
});

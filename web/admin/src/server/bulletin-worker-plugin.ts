import { definePlugin } from "nitro";
import { ensureEmailWorkerStarted } from "./email-worker-runtime.server";
import { productionRuntime } from "./environment.server";

export default definePlugin(() => {
	if (!productionRuntime()) return;
	void ensureEmailWorkerStarted().catch(() => {
		// The worker runtime records the sanitized failure and exposes it to requests.
	});
});

import { setTimeout as pause } from "node:timers/promises";
import type { Service } from "@aws-sdk/client-ecs";
import { websiteOrigin } from "../../github/release/acknowledge-website-isr.mjs";

export async function waitForWebsiteRollout(
	version: string,
	describeService: () => Promise<Service | undefined>,
	{
		fetchPage = fetch,
		wait = pause,
		attempts = 40,
	}: {
		fetchPage?: typeof fetch;
		wait?: (milliseconds: number) => Promise<void>;
		attempts?: number;
	} = {},
): Promise<void> {
	const url = new URL("/api/recitation", websiteOrigin);
	url.searchParams.set("deployment", version);
	for (let attempt = 1; attempt <= attempts; attempt++) {
		const response = await fetchPage(url, {
			headers: { "Cache-Control": "no-cache" },
			redirect: "error",
			signal: AbortSignal.timeout(10_000),
		}).catch(() => undefined);
		const servingVersion =
			response?.ok && response.headers.get("X-Website-Version") === version;
		await response?.body?.cancel().catch(() => {});
		if (servingVersion) {
			const service = await describeService();
			const deployment = service?.deployments?.[0];
			if (
				service?.status === "ACTIVE" &&
				(service.desiredCount ?? 0) > 0 &&
				service.runningCount === service.desiredCount &&
				service.pendingCount === 0 &&
				service.deployments?.length === 1 &&
				deployment?.status === "PRIMARY" &&
				deployment.rolloutState === "COMPLETED"
			) {
				return;
			}
		}
		if (attempt < attempts) await wait(15_000);
	}
	throw new Error(`Website ${version} did not reach a verified ECS rollout`);
}

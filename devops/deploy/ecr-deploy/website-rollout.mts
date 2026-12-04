import { createHash } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import {
	type ECRClient,
	GetDownloadUrlForLayerCommand,
} from "@aws-sdk/client-ecr";
import type { Service } from "@aws-sdk/client-ecs";
import { websiteOrigin } from "../../github/release/acknowledge-website-isr.mjs";
import {
	type ImageDescriptor,
	readImage,
	readImageByDigest,
} from "./api-images.mts";

interface WebsiteManifest {
	manifests?: ImageDescriptor[];
	config?: { digest: string; size: number };
}

/**
 * Read only the immutable ECR version's execution config, not its layers.
 * An index may include another architecture or non-runnable SOCI artifacts.
 */
export async function websiteSupportsIsrAcknowledgment(
	client: ECRClient,
	repository: string,
	version: string,
	fetchConfig = fetch,
): Promise<boolean> {
	const image = await readImage(client, repository, `v${version}`);
	if (!image)
		throw new Error(
			`Published website version ${version} could not be inspected`,
		);
	let manifest = JSON.parse(image.manifest) as WebsiteManifest;
	if (Array.isArray(manifest.manifests)) {
		const children = manifest.manifests.filter(
			(child) => child.platform?.os === "linux" && !child.artifactType,
		);
		const native = children.filter(
			(child) => child.platform?.architecture === "arm64",
		);
		const supported =
			native.length > 0
				? native
				: children.filter((child) => child.platform?.architecture === "amd64");
		if (
			supported.length !== 1 ||
			!/^sha256:[a-f0-9]{64}$/.test(supported[0].digest)
		) {
			throw new Error("Published website index has no unique executable image");
		}
		const child = await readImageByDigest(
			client,
			repository,
			supported[0].digest,
		);
		manifest = JSON.parse(child.manifest) as WebsiteManifest;
	}
	const descriptor = manifest.config;
	if (
		!descriptor ||
		!/^sha256:[a-f0-9]{64}$/.test(descriptor.digest) ||
		!Number.isInteger(descriptor.size) ||
		descriptor.size <= 0 ||
		descriptor.size > 1024 * 1024
	) {
		throw new Error("Published website manifest has no valid image config");
	}
	const config = await client.send(
		new GetDownloadUrlForLayerCommand({
			repositoryName: repository,
			layerDigest: descriptor.digest,
		}),
	);
	if (config.layerDigest !== descriptor.digest || !config.downloadUrl) {
		throw new Error("Could not retrieve published website image config");
	}
	const url = new URL(config.downloadUrl);
	if (url.protocol !== "https:")
		throw new Error("Invalid website image config URL");
	const response = await fetchConfig(url, {
		redirect: "error",
		signal: AbortSignal.timeout(10_000),
	}).catch(() => undefined);
	if (!response?.ok)
		throw new Error("Could not fetch published website image config");
	const bytes = Buffer.from(await response.arrayBuffer());
	const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
	if (bytes.length !== descriptor.size || digest !== descriptor.digest) {
		throw new Error("Published website image config does not match its digest");
	}
	const execution = JSON.parse(bytes.toString("utf8")).config;
	if (!execution || typeof execution !== "object") {
		throw new Error("Published website image has no execution config");
	}
	return (
		execution.Labels?.["io.bible-on-site.isr-checkpoint"] === "v1" ||
		execution.Env?.some((entry: string) =>
			entry.startsWith("WEBSITE_ISR_CHECKPOINT="),
		) === true
	);
}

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

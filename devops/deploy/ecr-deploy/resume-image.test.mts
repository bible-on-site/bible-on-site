import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
	BatchGetImageCommand,
	DescribeImagesCommand,
	type ECRClient,
	GetDownloadUrlForLayerCommand,
	PutImageCommand,
} from "@aws-sdk/client-ecr";
import {
	acknowledgeWebsiteIsr,
	requestDeploymentToken,
	websiteOrigin,
} from "../../github/release/acknowledge-website-isr.mjs";
import { ECRDeployerBase } from "./ecr-deployer-base.mts";
import { resumePublishedImage } from "./resume-image.mts";
import {
	waitForWebsiteRollout,
	websiteSupportsIsrAcknowledgment,
} from "./website-rollout.mts";

const image = (tag: string, digest = "sha256:approved") => ({
	imageId: { imageTag: tag, imageDigest: digest },
	imageManifest: "approved manifest",
	imageManifestMediaType:
		"application/vnd.docker.distribution.manifest.v2+json",
});

for (const latest of [image("latest", "sha256:old"), undefined]) {
	test(`a retry completes latest promotion (${latest ? "old latest" : "missing latest"}) using the published version`, async () => {
		const commands: unknown[] = [];
		const client = {
			send: async (command: unknown) => {
				commands.push(command);
				if (
					command instanceof BatchGetImageCommand &&
					command.input.imageIds?.[0]?.imageTag === "v0.2.433"
				)
					return { images: [image("v0.2.433")] };
				if (command instanceof BatchGetImageCommand)
					return {
						images: [image("v0.2.433"), ...(latest ? [latest] : [])],
						failures: latest
							? []
							: [
									{
										imageId: { imageTag: "latest" },
										failureCode: "ImageNotFound",
									},
								],
					};
				return {};
			},
		} as unknown as ECRClient;
		await resumePublishedImage(client, "bible-on-site", "v0.2.433");
		assert.equal(commands.length, 3);
		assert.ok(commands[2] instanceof PutImageCommand);
		assert.deepEqual(commands[2].input, {
			repositoryName: "bible-on-site",
			imageTag: "latest",
			imageManifest: "approved manifest",
			imageManifestMediaType:
				"application/vnd.docker.distribution.manifest.v2+json",
		});
	});
}

test("rerunning a completed push performs no registry writes", async () => {
	const client = {
		send: async (command: unknown) => {
			assert.ok(command instanceof BatchGetImageCommand);
			return { images: [image("v0.2.433"), image("latest")] };
		},
	} as unknown as ECRClient;
	await resumePublishedImage(client, "bible-on-site", "v0.2.433");
});

test("an unavailable published image or denied lookup cannot report success", async () => {
	for (const response of [
		{ images: [] },
		{
			images: [image("v0.2.433")],
			failures: [{ imageId: { imageTag: "latest" }, failureCode: "KmsError" }],
		},
	]) {
		const client = { send: async () => response } as unknown as ECRClient;
		await assert.rejects(
			resumePublishedImage(client, "bible-on-site", "v0.2.433"),
		);
	}
});

class RetriedDeployment extends ECRDeployerBase {
	remote = "v0.2.433";
	protected async getLocalVersion() {
		return "0.2.433";
	}
	protected override async getRemoteVersion() {
		return this.remote;
	}
	protected async getDockerImageTag(): Promise<string> {
		throw new Error("Retry must not build another image");
	}
	protected async getDockerImageArchivePath(): Promise<string> {
		throw new Error("Retry must not load another archive");
	}
	async run() {
		await this.deployPreConditions();
		await this.coreDeploy();
	}
}

test("the real deployer resumes the same version and still rejects older versions", async () => {
	const manifest = JSON.stringify({
		schemaVersion: 2,
		config: { digest: `sha256:${"a".repeat(64)}` },
		layers: [],
	});
	const digest = `sha256:${createHash("sha256").update(manifest).digest("hex")}`;
	const stored = (tag: string) => ({
		...image(tag, digest),
		imageManifest: manifest,
	});
	const client = {
		send: async (command: unknown) => {
			if (command instanceof DescribeImagesCommand)
				return { imageDetails: [{ imageDigest: digest }] };
			if (command instanceof BatchGetImageCommand)
				return {
					images: command.input.imageIds?.[0]?.imageDigest
						? [stored("latest")]
						: [stored("v0.2.433"), stored("latest")],
				};
			return {
				repositories: [{ repositoryUri: "registry.example/bible-on-site" }],
			};
		},
	} as unknown as ECRClient;
	const deployer = new RetriedDeployment(
		"website",
		"bible-on-site",
		"bible-on-site",
		client,
		{
			region: "il-central-1",
			accountId: "test",
			useEnvCredentials: true,
		},
	);
	await deployer.run();
	deployer.remote = "v0.2.434";
	await assert.rejects(deployer.run(), /not newer/);
});

const version = "0.2.900";
const noWait = async () => {};

function websiteImageConfig(execution: object, indexed: boolean) {
	const sha256 = (value: string) =>
		`sha256:${createHash("sha256").update(value).digest("hex")}`;
	const config = JSON.stringify({
		os: "linux",
		architecture: "arm64",
		config: execution,
	});
	const configDigest = sha256(config);
	const child = JSON.stringify({
		config: { digest: configDigest, size: Buffer.byteLength(config) },
	});
	const mediaType = "application/vnd.oci.image.manifest.v1+json";
	const indexType = "application/vnd.oci.image.index.v1+json";
	const index = JSON.stringify({
		manifests: [
			{
				digest: sha256(child),
				mediaType,
				platform: { os: "linux", architecture: "arm64" },
			},
			{
				digest: `sha256:${"1".repeat(64)}`,
				mediaType,
				platform: { os: "unknown", architecture: "unknown" },
			},
		],
	});
	const configUrl = "https://fixture.example/signed-config";
	const client = {
		async send(command: unknown) {
			if (command instanceof GetDownloadUrlForLayerCommand) {
				assert.equal(command.input.repositoryName, "bible-on-site");
				assert.equal(command.input.layerDigest, configDigest);
				return { layerDigest: configDigest, downloadUrl: configUrl };
			}
			assert.ok(command instanceof BatchGetImageCommand);
			const selector = command.input.imageIds?.[0];
			const byTag = !!selector?.imageTag;
			if (byTag) assert.equal(selector.imageTag, `v${version}`);
			else assert.equal(selector?.imageDigest, sha256(child));
			const manifest = byTag && indexed ? index : child;
			return {
				images: [
					{
						imageId: {
							imageTag: byTag ? `v${version}` : undefined,
							imageDigest: sha256(manifest),
						},
						imageManifest: manifest,
						imageManifestMediaType: byTag && indexed ? indexType : mediaType,
					},
				],
			};
		},
	} as unknown as ECRClient;
	const fetchConfig: typeof fetch = async (url) => {
		assert.equal(String(url), configUrl);
		return new Response(config);
	};
	return { client, fetchConfig };
}

test("the released image must prove it has no checkpoint support before manual recovery skips acknowledgment", async () => {
	const legacy = websiteImageConfig({ Env: ["NODE_ENV=production"] }, false);
	assert.equal(
		await websiteSupportsIsrAcknowledgment(
			legacy.client,
			"bible-on-site",
			version,
			legacy.fetchConfig,
		),
		false,
	);

	const modern = websiteImageConfig(
		{ Labels: { "io.bible-on-site.isr-checkpoint": "v1" } },
		true,
	);
	assert.equal(
		await websiteSupportsIsrAcknowledgment(
			modern.client,
			"bible-on-site",
			version,
			modern.fetchConfig,
		),
		true,
	);
	await assert.rejects(
		websiteSupportsIsrAcknowledgment(
			modern.client,
			"bible-on-site",
			version,
			async () => new Response("{}"),
		),
		/does not match its digest/,
	);
});

test("manual rollout waits for the requested version and a single completed deployment", async () => {
	const service = {
		status: "ACTIVE",
		desiredCount: 1,
		runningCount: 1,
		pendingCount: 0,
		deployments: [{ status: "PRIMARY", rolloutState: "COMPLETED" }],
	};
	let awsCalls = 0;
	let publicCalls = 0;
	await waitForWebsiteRollout(
		version,
		async () => {
			awsCalls++;
			if (awsCalls === 1) {
				return {
					...service,
					runningCount: 2,
					deployments: [
						{ status: "PRIMARY", rolloutState: "IN_PROGRESS" },
						{ status: "ACTIVE", rolloutState: "COMPLETED" },
					],
				};
			}
			return service;
		},
		{
			attempts: 3,
			wait: noWait,
			fetchPage: async (url, options) => {
				assert.equal(
					String(url),
					`${websiteOrigin}/api/recitation?deployment=${version}`,
				);
				assert.deepEqual(options?.headers, { "Cache-Control": "no-cache" });
				const observed = ++publicCalls === 1 ? "0.2.899" : version;
				return new Response(null, {
					headers: { "X-Website-Version": observed },
				});
			},
		},
	);
	assert.equal(publicCalls, 3);
	assert.equal(awsCalls, 2);
});

test("an unverified manual rollout fails before the queue acknowledgment", async () => {
	await assert.rejects(
		waitForWebsiteRollout(version, async () => undefined, {
			attempts: 1,
			wait: noWait,
			fetchPage: async () => new Response(null, { status: 503 }),
		}),
		/did not reach a verified ECS rollout/,
	);
});

test("CI retries issuer availability and keeps the deployment audience", async () => {
	const url = "https://fixture.example/oidc?api-version=2";
	let attempts = 0;
	const token = await requestDeploymentToken(url, "request-fixture", {
		wait: noWait,
		fetchPage: async (requestUrl: URL, options: RequestInit) => {
			assert.equal(
				requestUrl.searchParams.get("audience"),
				"bible-on-site-website-isr-deployment",
			);
			assert.deepEqual(options.headers, {
				Authorization: "Bearer request-fixture",
			});
			if (++attempts === 1) return new Response(null, { status: 503 });
			return Response.json({ value: "token-fixture" });
		},
	});
	assert.equal(token, "token-fixture");
	assert.equal(attempts, 2);
});

test("acknowledgment retries a previous-version response and issuer outage without using a query credential", async () => {
	const headers = { "x-revalidate-secret": "operator-fixture" };
	const statuses = [409, 503, 204];
	let attempts = 0;
	await acknowledgeWebsiteIsr(version, headers, {
		wait: noWait,
		fetchPage: async (url: URL, options: RequestInit) => {
			assert.equal(
				String(url),
				`${websiteOrigin}/api/revalidate/deployment?version=${version}`,
			);
			assert.deepEqual(options.headers, headers);
			assert.equal(options.method, "POST");
			return new Response(null, { status: statuses[attempts++] });
		},
	});
	assert.equal(attempts, 3);
});

test("a missing acknowledgment route still fails when the image declares checkpoint support", async () => {
	let attempts = 0;
	await assert.rejects(
		acknowledgeWebsiteIsr(
			version,
			{ "x-revalidate-secret": "operator-fixture" },
			{
				wait: noWait,
				fetchPage: async () => {
					attempts++;
					return new Response(null, { status: 404 });
				},
			},
		),
		/Website ISR acknowledgment failed \(HTTP 404\)/,
	);
	assert.equal(attempts, 5);
});

import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ECRClient } from "@aws-sdk/client-ecr";
import { DescribeServicesCommand, ECSClient } from "@aws-sdk/client-ecs";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import packageJson from "../../../web/bible-on-site/package.json" with {
	type: "json",
};
import {
	acknowledgeWebsiteIsr,
	websiteOrigin,
} from "../../github/release/acknowledge-website-isr.mjs";
import type { ECRConfig } from "./ecr-client.mts";
import { ECRDeployerBase } from "./ecr-deployer-base.mts";
import {
	waitForWebsiteRollout,
	websiteSupportsIsrAcknowledgment,
} from "./website-rollout.mts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export class WebsiteECRDeployer extends ECRDeployerBase {
	constructor(client: ECRClient, config: ECRConfig) {
		super("website", "bible-on-site", "bible-on-site", client, config);
	}

	private get manualProductionRelease(): boolean {
		return (
			process.env.GITHUB_ACTIONS !== "true" &&
			this.config.accountId === "250598594267" &&
			this.config.region === "il-central-1"
		);
	}

	private async websiteParameter(name: string): Promise<string> {
		const ssm = new SSMClient({
			region: this.config.region,
			credentials: this.client.config.credentials,
		});
		try {
			const result = await ssm.send(
				new GetParameterCommand({ Name: name, WithDecryption: true }),
			);
			const value = result.Parameter?.Value;
			if (!value) throw new Error(`Missing SSM parameter ${name}`);
			return value;
		} finally {
			ssm.destroy();
		}
	}

	override async deploy(): Promise<void> {
		if (!this.manualProductionRelease) return super.deploy();

		await super.deploy();
		const version = await this.getLocalVersion();
		const supportsAcknowledgment = await websiteSupportsIsrAcknowledgment(
			this.client,
			this.ecrRepositoryName,
			version,
		);
		const ecs = new ECSClient({
			region: this.config.region,
			credentials: this.client.config.credentials,
		});
		try {
			await waitForWebsiteRollout(version, async () => {
				const result = await ecs.send(
					new DescribeServicesCommand({
						cluster: "bible-on-site-cluster",
						services: ["bible-on-site-website"],
					}),
				);
				return result.services?.[0];
			});
			execFileSync(
				process.execPath,
				[
					path.resolve(
						__dirname,
						"../../../web/bible-on-site/scripts/verify-public-content.mjs",
					),
					"--origin",
					websiteOrigin,
				],
				{
					stdio: "inherit",
					env: {
						...process.env,
						NODE_PATH: path.resolve(__dirname, "../../node_modules"),
					},
				},
			);
			if (!supportsAcknowledgment) {
				this.info(
					"This website image predates ISR checkpoints. Pending edits were preserved.",
				);
				return;
			}
			const secret = await this.websiteParameter(
				"bible-on-site-revalidate-secret",
			);
			await acknowledgeWebsiteIsr(version, { "x-revalidate-secret": secret });
		} finally {
			ecs.destroy();
		}
	}

	protected override get reuseLocalDockerImage(): boolean {
		return !this.manualProductionRelease;
	}

	protected override async buildLocalDockerImage(
		imageTag: string,
	): Promise<void> {
		if (!this.manualProductionRelease)
			return super.buildLocalDockerImage(imageTag);

		if ((await this.getLocalVersion()) !== packageJson.version) {
			throw new Error("A source build must use the website package version");
		}
		const databaseUrl = await this.websiteParameter(
			"/bible-on-site-tanah-db-url",
		);
		execFileSync(
			"docker",
			[
				"buildx",
				"build",
				"--load",
				"--platform",
				"linux/arm64",
				"--no-cache-filter",
				"builder",
				"--secret",
				"id=website_database,env=WEBSITE_BUILD_DATABASE_URL",
				"--build-arg",
				`ASSETS_BASE_URL=${process.env.BROWSER_ASSETS_BASE_URL ?? ""}`,
				"--build-arg",
				"MAPBOX_PUBLIC_KEY",
				"-t",
				imageTag,
				"-f",
				this.dockerfilePath,
				this.dockerBuildContext,
			],
			{
				stdio: "inherit",
				cwd: this.getBuildCwd(),
				env: {
					...process.env,
					MAPBOX_PUBLIC_KEY: process.env.MAPBOX_PUBLIC_TOKEN ?? "",
					WEBSITE_BUILD_DATABASE_URL: databaseUrl,
				},
			},
		);
	}

	async getLocalVersion(): Promise<string> {
		if (this.wrappedLocalVersion) {
			return this.wrappedLocalVersion;
		}
		return packageJson.version;
	}

	async getDockerImageTag(): Promise<string> {
		const version = await this.getLocalVersion();
		return `${this.dockerImageName}:v${version}`;
	}

	override async getDockerImageArchivePath(): Promise<string> {
		const version = await this.getLocalVersion();
		// ARM64-only release layout (#3794).
		return path.resolve(
			__dirname,
			`../../../web/bible-on-site/.release/bible-on-site-v${version}-arm64.tar.gz`,
		);
	}

	protected override getBuildCwd(): string {
		// Build context is web/ to include both bible-on-site and shared directories
		return path.resolve(__dirname, "../../../web");
	}

	protected override get dockerBuildContext(): string {
		return ".";
	}

	protected override get dockerfilePath(): string {
		return "bible-on-site/Dockerfile";
	}
}

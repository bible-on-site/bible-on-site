import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const githubDirectory = fileURLToPath(
	new URL("../../../.github/", import.meta.url),
);
const workflowFiles = readdirSync(join(githubDirectory, "workflows"))
	.filter((entry) => entry.endsWith(".yml") || entry.endsWith(".yaml"))
	.map((entry) => join("workflows", entry));
const actionFiles = readdirSync(join(githubDirectory, "actions"))
	.flatMap((entry) => {
		const actionFile = join("actions", entry, "action.yml");
		return statSync(join(githubDirectory, actionFile), {
			throwIfNoEntry: false,
		})?.isFile()
			? [actionFile]
			: [];
	});

function* steps(document) {
	for (const job of Object.values(document.jobs ?? {})) {
		yield* job.steps ?? [];
	}
	yield* document.runs?.steps ?? [];
}

test("every Buildx builder bootstraps through mirror.gcr.io and mirrors Docker Hub pulls", () => {
	const failures = [];
	let buildxUses = 0;
	for (const file of [...workflowFiles, ...actionFiles]) {
		const document = parse(
			readFileSync(join(githubDirectory, file), "utf8"),
		);
		for (const step of steps(document)) {
			if (!step.uses?.startsWith("docker/setup-buildx-action@")) continue;
			buildxUses += 1;
			const driverOpts = step.with?.["driver-opts"] ?? "";
			const buildkitdConfig = step.with?.["buildkitd-config-inline"] ?? "";
			if (
				!driverOpts.includes(
					"image=mirror.gcr.io/moby/buildkit:v0.22.0",
				) ||
				!/\[registry\."docker\.io"\]\s+mirrors = \["mirror\.gcr\.io"\]/.test(
					buildkitdConfig,
				)
			) {
				failures.push(`${file}: ${step.name ?? "unnamed Buildx setup"}`);
			}
		}
	}
	assert.equal(buildxUses, 6);
	assert.deepEqual(failures, []);
});

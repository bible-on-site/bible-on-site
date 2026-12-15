import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { parse } from "yaml";

const workflowsDirectory = new URL("../../../.github/workflows/", import.meta.url);
const workflows = readdirSync(workflowsDirectory)
	.filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
	.map((name) => ({
		name,
		workflow: parse(readFileSync(new URL(name, workflowsDirectory), "utf8")),
	}));

function executableLines(script) {
	return String(script ?? "")
		.split("\n")
		.filter((line) => !line.trimStart().startsWith("#"))
		.join("\n");
}

function directUnzipInvocations(script) {
	return executableLines(script)
		.split("\n")
		.map((line, index) => ({ line: line.trim(), number: index + 1 }))
		.filter(({ line }) => /(?:^|[\s;&|])unzip(?:\.exe)?(?:\s|$)/.test(line));
}

describe("Windows package archive extraction", () => {
	test("Windows-runner workflow steps do not invoke the optional unzip binary", () => {
		const offenders = workflows.flatMap(({ name, workflow }) =>
			Object.entries(workflow.jobs ?? {}).flatMap(([jobName, job]) => {
				const runsOn = String(job?.["runs-on"] ?? "");
				if (!runsOn.toLowerCase().includes("windows")) return [];
				return (job.steps ?? []).flatMap((step) =>
					directUnzipInvocations(step.run).map((invocation) => ({
						workflow: name,
						job: jobName,
						step: step.name,
						line: invocation.line,
					})),
				);
			}),
		);
		assert.deepEqual(offenders, []);
	});

	test("the Windows MSIX master baseline is extracted with 7z", () => {
		const appPackage = workflows.find(({ name }) => name === "app-package.yml");
		assert.ok(appPackage);
		const restoreStep = appPackage.workflow.jobs.package_windows.steps.find(
			(step) =>
				step.name ===
				"Restore perushim notes SQLite for the Windows optional package (master baseline)",
		);
		assert.ok(restoreStep);
		const script = executableLines(restoreStep.run);
		assert.match(script, /7z\.exe x\b/);
		assert.match(script, /"\$RUNNER_TEMP\/\$ARTIFACT_NAME\.zip"/);
		assert.match(script, /-o"\$\{\{ runner\.temp \}\}\/perushim-sqlite"/);
		assert.match(script, /(?:^|\s)-y(?:\s|$)/);
	});

	test("merge-queue Windows validation does not upload the multi-GB artifact", () => {
		const appPackage = workflows.find(({ name }) => name === "app-package.yml");
		assert.ok(appPackage);
		const uploadStep = appPackage.workflow.jobs.package_windows.steps.find(
			(step) => step.name === "Upload MSIX artifact",
		);
		assert.ok(uploadStep);
		const condition = String(uploadStep.if);
		assert.match(condition, /!inputs\.compile_only/);
		assert.match(condition, /github\.event_name != 'merge_group'/);
	});
});

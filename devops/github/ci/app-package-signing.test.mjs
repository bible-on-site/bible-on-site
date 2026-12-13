import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { parse } from "yaml";

const readWorkflow = (name) =>
	parse(
		readFileSync(
			new URL(`../../../.github/workflows/${name}`, import.meta.url),
			"utf8",
		),
	);
const workflow = readWorkflow("app-package.yml");
const ci = readWorkflow("ci.yml");

const packagingSteps = Object.entries(workflow.jobs ?? {}).flatMap(
	([jobName, job]) =>
		(job.steps ?? [])
			.filter((step) =>
				step.run?.includes("dotnet run --project devops -- Package"),
			)
			.map((step) => ({ jobName, step })),
);

describe("app package API signing credential", () => {
	test("every packaged-platform step gates the signing key secret to master artifacts", () => {
		assert.deepEqual(
			packagingSteps.map(({ jobName, step }) => `${jobName}/${step.name}`),
			[
				"package_windows/Package MSIX",
				"package_android/Package AAB",
				"package_ios/Package IPA",
			],
		);
		for (const { jobName, step } of packagingSteps) {
			assert.equal(
				step.env?.API_SIGNING_KEY,
				"${{ (github.ref == 'refs/heads/master' && secrets.API_SIGNING_KEY) || '' }}",
				`${jobName} must package API_SIGNING_KEY only into master artifacts`,
			);
			assert.equal(
				step.env?.MAPBOX_PUBLIC_TOKEN,
				"${{ secrets.MAPBOX_PUBLIC_TOKEN }}",
				`${jobName} must keep the existing Mapbox packaging channel`,
			);
		}
	});

	test("every CI caller inherits secrets into the reusable packaging workflow", () => {
		const callers = Object.entries(ci.jobs ?? {}).filter(
			([, job]) => job.uses === "./.github/workflows/app-package.yml",
		);
		assert.deepEqual(
			callers.map(([jobName]) => jobName),
			["package_app", "package_ios_pr", "package_windows_pr"],
		);
		for (const [jobName, job] of callers) {
			assert.equal(
				job.secrets,
				"inherit",
				`${jobName} must inherit API_SIGNING_KEY and the signing certificates`,
			);
		}
	});
});

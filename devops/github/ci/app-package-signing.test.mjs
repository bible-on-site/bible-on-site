import assert from "node:assert/strict";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { parse } from "yaml";
import { findPackagedCredentials } from "./assert-no-packaged-credential.mjs";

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

describe("app package PR signing gates", () => {
	test("selects unsigned Windows compilation only for fork or Dependabot PRs", () => {
		assert.equal(
			ci.jobs.package_windows_pr.with.compile_only,
			"${{ github.event_name == 'pull_request' && (github.event.pull_request.head.repo.full_name != github.repository || github.event.pull_request.user.login == 'dependabot[bot]') }}",
		);
		assert.equal(workflow.on.workflow_call.inputs.compile_only.default, false);
		const steps = workflow.jobs.package_windows.steps;
		const compile = steps.find((step) => step.name === "Compile Windows Release");
		assert.equal(compile.if, "${{ inputs.compile_only }}");
		assert.match(compile.run, /dotnet build .* -c Release -f net11\.0-windows/);
		assert.match(
			compile.run,
			/(?:^|\s)-p:TargetFrameworks=net11\.0-windows10\.0\.19041\.0(?:\s|$)/,
		);
		for (const step of steps.filter((step) =>
			JSON.stringify(step).includes("secrets."),
		)) {
			assert.equal(step.if, "${{ !inputs.compile_only }}", step.name);
		}
		assert.equal(
			steps.find((step) => step.name === "Cleanup certificate").if,
			"${{ always() && !inputs.compile_only }}",
		);
	});

	test("runs signed iOS validation only for relevant same-repository non-Dependabot PRs", () => {
		assert.equal(
			ci.jobs.package_ios_pr.if,
			"${{ always() && !cancelled() && !failure() && github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository && github.event.pull_request.user.login != 'dependabot[bot]' && needs.determine_changes.outputs.app_ios_package_ci_changed == 'true' }}",
		);
		assert.equal(ci.jobs.package_ios_pr.with.platform, "iOS");
		const prerequisites = ci.jobs.cross_module_ci.steps.find(
			(step) => step.id === "check_prerequisites",
		);
		assert.equal(
			prerequisites.env.PR_HEAD_REPO,
			"${{ github.event.pull_request.head.repo.full_name }}",
		);
		assert.equal(
			prerequisites.env.PR_AUTHOR_LOGIN,
			"${{ github.event.pull_request.user.login }}",
		);
	});
});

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

	test("verifies scrubbed iOS intermediates before saving the shared obj cache", () => {
		const steps = workflow.jobs?.package_ios?.steps ?? [];
		const packageIndex = steps.findIndex((step) => step.name === "Package IPA");
		const guardIndex = steps.findIndex((step) =>
			step.run?.includes("assert-no-packaged-credential.mjs"),
		);
		const saveIndex = steps.findIndex(
			(step) => step.name === "Save iOS obj intermediates",
		);

		assert.notEqual(packageIndex, -1);
		assert.notEqual(saveIndex, -1);
		assert.notEqual(guardIndex, -1);
		assert.ok(
			guardIndex > packageIndex,
			"the cache guard must run after packaging stages bundle content",
		);
		assert.ok(
			guardIndex < saveIndex,
			"the cache guard must run before actions/cache archives obj",
		);
		assert.equal(
			steps[guardIndex].run,
			"node devops/github/ci/assert-no-packaged-credential.mjs app/BibleOnSite/obj app/devops/obj",
		);
	});

	test("guard identifies staged credential copies without matching public assets", () => {
		const root = mkdtempSync(join(tmpdir(), "packaged-credential-guard-"));
		try {
			const obj = join(root, "app", "BibleOnSite", "obj");
			const credential = join(
				obj,
				"Release",
				"net11.0-ios",
				"ios-arm64",
				"ipa",
				"Payload",
				"BibleOnSite.app",
				"api-signing-key.txt",
			);
			const publicToken = join(
				obj,
				"Release",
				"net11.0-ios",
				"ios-arm64",
				"BibleOnSite.app",
				"mapbox-token.txt",
			);
			for (const [path, contents] of [
				[credential, "k1:secret"],
				[publicToken, "public-token"],
			]) {
				mkdirSync(dirname(path), { recursive: true });
				writeFileSync(path, contents);
			}

			assert.deepEqual(findPackagedCredentials([obj, join(root, "missing")]), [
				credential,
			]);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

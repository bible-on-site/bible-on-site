// Docs-only routing contract (#3621): a change confined to the repository-root
// docs/ tree must not run heavy validation, yet every required check must still
// resolve. These tests parse the real workflow YAML and walk the job graph so a
// router that wrongly reports docs_only cannot hide behind an unconditional job.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseDocument } from "yaml";

const workflowDir = new URL("../../../.github/workflows/", import.meta.url);
const load = (name) => {
	const document = parseDocument(
		readFileSync(new URL(name, workflowDir), "utf8"),
	);
	assert.deepEqual(document.errors, [], `${name} must parse as YAML`);
	return document.toJS();
};

const ci = load("ci.yml");
const jobs = ci.jobs;

function checkoutInputs(job) {
	const step = jobs[job].steps.find((step) =>
		step.uses?.startsWith("actions/checkout@"),
	);
	assert.equal(step.with["fetch-tags"], false, job);
	assert.equal(step.with["sparse-checkout-cone-mode"], false, job);
	return step.with["sparse-checkout"].trim().split("\n").sort();
}

test("lightweight CI checkouts materialize only their reporting, test, or policy inputs", () => {
	const devopsBunInputs = [
		"/devops/bun.lock",
		"/devops/bunfig.toml",
		"/devops/package.json",
	];
	const { scripts } = JSON.parse(
		readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
	);
	const timeoutTests = scripts["test:workflow-timeouts"]
		.split(" ")
		.filter((arg) => arg.endsWith(".test.mjs"))
		.map((path) => `/devops/${path}`);
	for (const [job, paths] of Object.entries({
		workflow_timeouts: [
			...devopsBunInputs,
			...timeoutTests,
			"/.github/actions/*/action.yml",
			"/.github/workflows/*.yaml",
			"/.github/workflows/*.yml",
			"/devops/github/ci/assert-no-packaged-credential.mjs",
			"/devops/github/ci/codacy-coverage.mjs",
			"/devops/github/ci/pr-artifact.mjs",
			"/devops/github/ci/release-coverage.mjs",
			"/devops/github/ci/workflow-timeouts.mjs",
			"/web/bible-on-site/.test.env",
			"/web/bible-on-site/Dockerfile",
		],
		root_evidence_guard: [
			"/.gitignore",
			"/devops/package.json",
			"/devops/github/ci/root-evidence-guard.mjs",
			"/devops/github/ci/root-evidence-guard.test.mjs",
		],
		migration_dashboard: [
			...devopsBunInputs,
			"/.github/actions/setup-js/action.yml",
			"/devops/migration-dashboard/build.mjs",
			"/devops/migration-dashboard/build.test.mjs",
			"/devops/migration-dashboard/check-pr-drift.mjs",
			"/docs/app/migration/criteria.lock.json",
			"/docs/app/migration/progress.json",
			"/docs/app/spec/*.md",
			"!/docs/app/spec/README.md",
		],
		setup_env: ["/web/admin/package.json", "/web/bible-on-site/package.json"],
		determine_changes: [
			"/.github/workflows/ci.yml",
			"/.github/workflows/ci-app-android.yml",
			"/app-ios/TanahDaily929.xcodeproj/project.pbxproj",
			"/data/annotations/baseline.py",
			"/data/annotations/baseline_articles.py",
			"/data/annotations/encoders.py",
			"/data/annotations/golden_eval.py",
			"/data/annotations/llm_detect.py",
			"/data/annotations/lmfe_transformers.py",
			"/data/annotations/local_llm.py",
			"/data/annotations/publish.py",
			"/devops/package.json",
			"/devops/github/ci/determine-changes.ts",
			"/devops/github/ci/determine-changes.test.ts",
			"/devops/github/ci/fixtures/publish-audited-body.py.fixture",
			"/devops/github/ci/pending-api-release.mjs",
			"/devops/github/ci/pending-api-release.test.mjs",
			"/devops/github/ci/publish-docstring-proof.py",
			"/devops/github/ci/publish-docstring.mts",
			"/devops/github/release/gh-api.mjs",
			"/devops/github/release/recovery-request.mjs",
			"/devops/github/release/release-provenance.mjs",
		],
		website_publish_test_results_to_codecov: ["/codecov.yml"],
		cross_module_ci: [
			"/codecov.yml",
			"/devops/github/ci/codecov-report-state.mjs",
			"/devops/merge-lcov.mts",
			"*.c",
			"*.cpp",
			"*.cxx",
			"*.dart",
			"*.go",
			"*.h",
			"*.hpp",
			"*.kt",
			"*.m",
			"*.php",
			"*.swift",
			"*.vala",
		],
	})) {
		assert.deepEqual(checkoutInputs(job), paths.sort(), job);
	}
});

test("Cross Module CI materializes the whole tree before any repo-wide audits", () => {
	const steps = jobs.cross_module_ci.steps;
	const materialize = steps.findIndex(
		(step) => step.run === "git sparse-checkout disable",
	);
	const setup = steps.findIndex((step) => step.id === "devops-bun-cache");
	assert.ok(materialize >= 0 && materialize < setup);
	assert.equal(steps[materialize].if, steps[setup].if);
	assert.equal(
		steps[materialize].if,
		"${{ needs.determine_changes.outputs.docs_only != 'true' || needs.determine_changes.outputs.renovate_config_only == 'true' }}",
	);
	for (const name of [
		"Test release, deployment, and CI reporting guards",
		"Validate Renovate configuration",
	]) {
		assert.ok(steps.findIndex((step) => step.name === name) > materialize, name);
	}
});

// The router output every gate consumes.
test("determine_changes publishes the docs_only output", () => {
	assert.equal(
		jobs.determine_changes.outputs.docs_only,
		"${{ steps.determine.outputs.docs_only }}",
	);
});

// Renovate-config-only routing (#3795) mirrors the docs-only contract: a
// diff confined to Renovate configuration must not run heavy validation, yet
// the required checks and the dedicated config validation still resolve.
test("determine_changes publishes the renovate_config_only output", () => {
	assert.equal(
		jobs.determine_changes.outputs.renovate_config_only,
		"${{ steps.determine.outputs.renovate_config_only }}",
	);
});

// Jobs allowed to evaluate to a run while docs_only is true: the router, the
// detection tier that feeds recovery triggers and module outputs, the cheap
// unconditional workflow/root guards, and the required status-resolution
// aggregator (which restores the trusted master baselines and republishes real
// coverage so codecov/* and Cross Module CI contexts arrive honestly).
// Detection is not validation: a missing baseline must still trigger the
// module recovery run even on docs-only changes.
// Every other job must carry a gate that can only be true when module flags,
// baselines or a non-docs gate say so.
const EXEMPT = new Set([
	"determine_changes",
	"setup_env",
	"determine_baseline_availability",
	"determine_docker_image_availability",
	"workflow_timeouts",
	"root_evidence_guard",
	"migration_dashboard",
	"cross_module_ci",
]);
const DOCS_PROOF =
	/docs_only|_module_changed|_ci_changed|_deploy_changed|_schema_only_changed|is_master_branch|_available|result != 'skipped'/;

test("every non-exempt job is proof-gated off docs-only work", () => {
	for (const [name, job] of Object.entries(jobs)) {
		if (EXEMPT.has(name)) continue;
		assert.ok(
			typeof job.if === "string" && job.if.length > 0,
			`${name} runs unconditionally and would execute on a docs-only change`,
		);
		assert.match(
			job.if,
			DOCS_PROOF,
			`${name} lacks a gate that excludes docs-only runs: ${job.if}`,
		);
	}
});

test("workflow and root guards always run independently of change detection", () => {
	for (const name of [
		"workflow_timeouts",
		"root_evidence_guard",
		"migration_dashboard",
	]) {
		assert.ok(jobs[name], `missing job ${name}`);
		assert.equal(
			jobs[name].if,
			undefined,
			`${name} must never be skipped by diff classification`,
		);
		assert.equal(
			String(jobs[name].needs ?? "").includes("determine_changes"),
			false,
			`${name} must not depend on the PR-controlled change detector`,
		);
	}
});

test("perushim data skips through the shared gate", () => {
	assert.ok(job_if_includes("perushim_data", "docs_only != 'true'"));
	assert.ok(
		job_if_includes("perushim_data", "renovate_config_only != 'true'"),
		"perushim_data only heals baselines on Renovate-config-only runs",
	);
});

test("the detection tier never skips: baseline gaps must still recover", () => {
	for (const name of [
		"setup_env",
		"determine_baseline_availability",
		"determine_docker_image_availability",
	]) {
		assert.ok(jobs[name], `missing job ${name}`);
		assert.ok(
			!job_if_includes(name, "docs_only"),
			`${name} must run on docs-only changes so a missing baseline ` +
				"can trigger the module recovery run that republishes it",
		);
	}
	// The consolidated flag re-enables the aggregator gate and lets
	// perushim_data heal its own baselines on docs-only runs.
	assert.equal(
		jobs.determine_baseline_availability.outputs.baseline_recovery_required,
		"${{ steps.check_master_coverage_artifacts.outputs.baseline_recovery_required }}",
	);
	assert.ok(
		job_if_includes("perushim_data", "baseline_recovery_required == 'true'"),
		"perushim_data must heal missing perushim baselines on docs-only runs",
	);
});

function job_if_includes(name, needle) {
	const value = String(jobs[name].if ?? "");
	return value.includes(needle);
}

test("the required aggregator always evaluates and gates recovered work", () => {
	assert.equal(jobs.cross_module_ci.if, "${{ always() && !cancelled() }}");
	const check = jobs.cross_module_ci.steps.find(
		(step) => step.id === "check_prerequisites",
	);
	assert.ok(check, "cross_module_ci lost its prerequisite gate step");
	// The gate must always run: detection jobs and the cheap workflow/root
	// guards run on docs-only changes, so a failure in any of them may never
	// hide behind a skipped result check (#3621). Only the suites that
	// intentionally skip on docs-only runs stay gated inside the script.
	assert.equal(
		check.if,
		undefined,
		"check_prerequisites must always run so a failed detector blocks the merge",
	);
	// The coverage tail must stay ungated: master-baseline restore plus the
	// real codecov uploads are what resolve the required codecov contexts.
	const publish = jobs.cross_module_ci.steps.filter(
		(step) => step.uses === "codecov/codecov-action@v7",
	);
	assert.ok(publish.length >= 6, "every module flag must republish coverage");
	for (const step of publish)
		assert.equal(step.if, undefined, `${step.name} must not skip docs-only`);
});

test("detector and unconditional guard result checks run inside the gate script", () => {
	const check = jobs.cross_module_ci.steps.find(
		(step) => step.id === "check_prerequisites",
	);
	assert.ok(check, "cross_module_ci lost its prerequisite gate step");
	const run = String(check.run);
	for (const unconditional of [
		"workflow_timeouts",
		"root_evidence_guard",
		"determine_changes",
		"determine_baseline_availability",
		"determine_docker_image_availability",
	]) {
		const needle = `needs.${unconditional}.result`;
		assert.ok(
			run.includes(`\nif [ "\${{ ${needle} }}" != "success"`),
			`${unconditional} result is never checked`,
		);
	}
});

test("backup and transcription validation require and restore coverage only when selected", () => {
	const steps = jobs.cross_module_ci.steps;
	const gate = steps.find((step) => step.id === "check_prerequisites");
	const merge = steps.find((step) => step.name === "Merge Test Coverage (Website + API)");
	for (const [job, flag, name, coverage] of [
		["database_backups", "database_backups_ci_changed", "database backup", "db-backup"],
		["transcription_ci", "transcription_ci_changed", "transcription", "transcription"],
	]) {
		const output = `needs.determine_changes.outputs.${flag}`;
		const condition = `\${{ ${output} == 'true' }}`;
		assert.equal(jobs[job].if, condition);
		assert.ok(jobs.cross_module_ci.needs.includes(job));
		assert.ok(gate.run.includes(`if [ "\${{ ${output} }}" = "true" ] && [ "\${{ needs.${job}.result }}" != "success" ]`));
		assert.equal(
			steps.find((step) => step.name === `Restore ${name} coverage`).if,
			condition,
		);
		assert.ok(merge.run.includes(`if [ "\${{ ${output} }}" = "true" ]; then\n  EXTRA_REPORTS+=(--require ../.coverage/${coverage}/lcov.info)`));
	}
});

test("the mobile workflow gates every platform job and preserves full baseline recovery", () => {
	const mobile = load("app-mobile-e2e.yml");
	const caller = jobs.app_mobile_e2e;
	const crossModule = jobs.cross_module_ci;
	const recovery = "needs.determine_baseline_availability.outputs.is_app_master_coverage_available == 'false'";
	const callerTriggers = new Set(
		caller.if.split("&& (")[1].split(")")[0].trim().split(/\s*\|\|\s*/),
	);
	assert.ok(callerTriggers.delete(recovery));
	for (const [platform, platformJobs] of [
		["android", ["plan_android", "android", "merge_android", "android_device_tests", "android_release_smoke"]],
		["ios", ["plan_ios", "build_ios", "ios", "merge_ios"]],
	]) {
		const input = `run_${platform}`;
		const flag = `needs.determine_changes.outputs.app_${platform}_e2e_ci_changed == 'true'`;
		const platformRecovery = `needs.determine_baseline_availability.outputs.is_app_e2e_${platform}_coverage_available == 'false'`;
		const run = `RUN_APP_${platform.toUpperCase()}_E2E`;
		assert.ok(callerTriggers.delete(flag));
		assert.ok(callerTriggers.delete(platformRecovery));
		assert.equal(caller.with[input], `\${{ ${flag} || ${recovery} || ${platformRecovery} }}`);
		assert.ok(caller.with.force_full_suite.includes(platformRecovery));
		assert.equal(crossModule.env[run], caller.with[input]);
		for (const trigger of ["workflow_call", "workflow_dispatch"]) {
			assert.equal(mobile.on[trigger].inputs[input].type, "boolean");
			assert.equal(mobile.on[trigger].inputs[input].default, true);
		}
		for (const job of platformJobs) {
			assert.ok(mobile.jobs[job].if.startsWith(`\${{ inputs.${input} `), job);
		}
		const fresh = crossModule.steps.find((step) => step.name.startsWith("Restore App E2E coverage (this run") && step.with.path.endsWith(`/${platform}`));
		assert.equal(fresh.if, `needs.app_mobile_e2e.result == 'success' && env.${run} == 'true'`);
		const baseline = crossModule.steps.find((step) => step.name.startsWith("Restore App E2E coverage (master baseline") && step.if.includes(`is_app_e2e_${platform}_coverage_available`));
		assert.ok(baseline.if.startsWith(`env.${run} != 'true' && `));
	}
	assert.deepEqual([...callerTriggers], []);
	assert.ok(caller.with.force_full_suite.includes(recovery));
	assert.equal(
		jobs.app_ci.env.RUN_ANDROID_RELEASE_VALIDATION,
		`\${{ needs.determine_changes.outputs.app_android_e2e_ci_changed == 'true' || ${recovery} }}`,
	);
	assert.equal(
		jobs.app_ci.steps.find((step) => step.name === "Verify Android release package").if,
		"env.RUN_ANDROID_RELEASE_VALIDATION == 'true'",
	);
});

test("docs-only baseline recovery can build a missing MongoDB image", () => {
	const build = jobs.build_sefaria_mongo_docker;
	assert.ok(build, "missing build_sefaria_mongo_docker job");
	assert.ok(
		String(build.needs).includes("determine_baseline_availability"),
		"image producer must see baseline recovery outputs",
	);
	const gate = String(build.if);
	assert.ok(gate.includes("is_sefaria_mongo_available != 'true'"));
	// The producer's trigger must mirror every consumer trigger: data_ci's
	// baseline recovery and perushim_data's docs-only recovery path.
	assert.ok(gate.includes("is_data_master_coverage_available == 'false'"));
	assert.ok(gate.includes("docs_only != 'true'"));
	assert.ok(gate.includes("renovate_config_only != 'true'"));
	assert.ok(gate.includes("baseline_recovery_required == 'true'"));
	assert.ok(gate.includes("perushim_pipeline_module_changed == 'true'"));
	assert.ok(gate.includes("perushim_pipeline_ci_changed == 'true'"));
	assert.ok(gate.includes("is_perushim_data_sql_available != 'true'"));
	assert.ok(gate.includes("is_perushim_notes_sqlite_available != 'true'"));
});

test("releases and version bumps stay tied to module changes on master", () => {
	for (const name of [
		"release_website",
		"release_api",
		"release_app",
		"release_bulletin",
		"release_admin",
	]) {
		assert.match(
			String(jobs[name].if),
			/_module_changed == 'true'/,
			`${name} must require a module change`,
		);
		assert.match(
			String(jobs[name].if),
			/is_master_branch == 'true'/,
			`${name} must require the master branch`,
		);
	}
	assert.match(
		String(jobs.release_data.if),
		/module_changed == 'true'|data_deploy_changed == 'true'/,
	);
	assert.match(String(jobs.bump_versions.if), /is_master_branch == 'true'/);
	// Pending-release reconciliation must not revive on a docs-only push.
	const pending = jobs.determine_changes.steps.find(
		(step) => step.id === "pending-api",
	);
	assert.ok(pending, "determine_changes lost its pending-API step");
	assert.ok(String(pending.if).includes("docs_only != 'true'"));
});

test("Cross Module CI gates the rehearsals when data deploy inputs change", () => {
	const workflow = load("ci-data-deploy.yml");
	assert.ok(Object.hasOwn(workflow.on, "workflow_call"));
	const dataDeploy = jobs.data_deploy_ci;
	assert.equal(dataDeploy.uses, "./.github/workflows/ci-data-deploy.yml");
	assert.equal(dataDeploy.needs, "determine_changes");
	assert.ok(job_if_includes("data_deploy_ci", "data_deploy_ci_changed == 'true'"));
	assert.ok(jobs.cross_module_ci.needs.includes("data_deploy_ci"));
	const check = jobs.cross_module_ci.steps.find(
		(step) => step.id === "check_prerequisites",
	);
	assert.match(
		String(check.run),
		/data_deploy_ci_changed }}" = "true" \]; then\s+if \[ "\$\{\{ needs\.data_deploy_ci\.result }}" != "success"/,
	);
});

test("Cross Module CI gates native Android validation when selected", () => {
	const workflow = load("ci-app-android.yml");
	assert.ok(Object.hasOwn(workflow.on, "workflow_call"));
	const nativeAndroid = jobs.native_android_ci;
	assert.equal(nativeAndroid.uses, "./.github/workflows/ci-app-android.yml");
	assert.equal(nativeAndroid.needs, "determine_changes");
	assert.ok(
		job_if_includes(
			"native_android_ci",
			"app_android_ci_changed == 'true'",
		),
	);
	assert.ok(jobs.cross_module_ci.needs.includes("native_android_ci"));
	const check = jobs.cross_module_ci.steps.find(
		(step) => step.id === "check_prerequisites",
	);
	assert.match(
		String(check.run),
		/app_android_ci_changed }}" = "true" \]; then\s+if \[ "\$\{\{ needs\.native_android_ci\.result }}" != "success"/,
	);
});

test("auxiliary workflows gate merge-group work through the shared router", () => {
	for (const [file, downstream] of [
		["perek-images.yml", ["prepare-images"]],
		["dependency-submission.yml", ["submit-snapshots"]],
		["dependency-review.yml", ["nuget-snapshots", "dependency-review"]],
	]) {
		const workflow = load(file);
		const detect = workflow.jobs.detect_docs;
		assert.ok(detect, `${file} needs the shared docs-only detector`);
		assert.equal(
			detect.outputs.docs_only,
			"${{ steps.detect.outputs.docs_only }}",
		);
		assert.equal(
			detect.outputs.renovate_config_only,
			"${{ steps.detect.outputs.renovate_config_only }}",
			`${file} must expose the Renovate-config-only classification (#3795)`,
		);
		assert.ok(
			detect.steps.some(
				(step) => step.run === "node devops/github/ci/determine-changes.ts",
			),
			`${file} must reuse the shared router, not a copy`,
		);
		for (const name of downstream) {
			const job = workflow.jobs[name];
			assert.ok(job, `${file} missing job ${name}`);
			assert.ok(
				String(job.needs).includes("detect_docs"),
				`${file}:${name} must need detect_docs`,
			);
			assert.ok(
				String(job.if).includes(
					"needs.detect_docs.outputs.docs_only != 'true'",
				),
				`${file}:${name} must skip docs-only runs`,
			);
			assert.ok(
				String(job.if).includes(
					"needs.detect_docs.outputs.renovate_config_only != 'true'",
				),
				`${file}:${name} must skip Renovate-config-only runs (#3795)`,
			);
		}
	}
});

test("required status checks still resolve on docs-only merges", () => {
	// submit-nuget is a required check: an always-evaluating resolver keeps it
	// green while the real submission work is gated.
	for (const file of [
		"dependency-submission.yml",
		"dependency-review.yml",
	]) {
		const job = load(file).jobs["submit-nuget"];
		assert.ok(job, `${file} missing submit-nuget`);
		assert.equal(job.if, "${{ always() && !cancelled() }}");
		const verify = job.steps.find((step) =>
			String(step.run ?? "").includes("DOCS_ONLY"),
		);
		assert.ok(verify, `${file}: submit-nuget lost its docs-only resolution`);
		assert.ok(
			String(verify.run).includes("RENOVATE_CONFIG_ONLY"),
			`${file}: submit-nuget lost its Renovate-only resolution (#3795)`,
		);
	}
	// CodeQL must keep scanning: the code-scanning ruleset requires real
	// results for the updated commit, so a docs-only change cannot skip it.
	// The analyze guard only overrides the needs-skipped propagation — on a PR
	// it reduces to needs.detect.result == 'success', which never depends on
	// the diff's shape (detect always resolves a nonempty language scope).
	const analyze = load("codeql.yml").jobs.analyze;
	assert.equal(
		analyze.if,
		"${{ !cancelled() && (github.event_name != 'pull_request' || needs.detect.result == 'success') }}",
		"CodeQL analyze must run on docs-only changes — a skipped analysis " +
			"leaves the required code-scanning check pending forever",
	);
});

test("a Renovate-config-only change keeps a dedicated validation leg", () => {
	const validate = jobs.cross_module_ci.steps.find((step) =>
		String(step.name ?? "").includes("Validate Renovate"),
	);
	assert.ok(validate, "the dedicated Renovate validation step is missing");
	assert.equal(
		validate.if,
		"${{ needs.determine_changes.outputs.renovate_config_only == 'true' }}",
	);
	for (const script of [
		"test:renovate-config",
		"verify:renovate-config",
		"test:cargo-make-zip-guard",
		"verify:cargo-make-zip",
	])
		assert.ok(
			String(validate.run).includes(script),
			`the Renovate validation step must run ${script}`,
		);
});

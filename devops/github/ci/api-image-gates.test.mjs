import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const workflow = readFileSync(
	new URL("../../../.github/workflows/ci.yml", import.meta.url),
	"utf8",
);
const crossModule = workflow.indexOf("\n  cross_module_ci:");
assert.notEqual(crossModule, -1, "Cross-module quality checks must exist");
const apiSettings = workflow.indexOf(
	"API_MASTER_COVERAGE_AVAILABLE=",
	crossModule,
);
assert.notEqual(apiSettings, -1, "API coverage selection must exist");
const start = workflow.indexOf('          if { [ "', apiSettings);
assert.notEqual(start, -1, "API image quality gate must exist");
const appSettings = workflow.indexOf("APP_MODULE_CHANGED=", start);
assert.notEqual(
	appSettings,
	-1,
	"API image quality gate must end before app checks",
);
// Assignments may be inline in an if statement; exclude the entire next line.
const end = workflow.lastIndexOf("\n", appSettings);
assert.ok(end > start, "API architecture checks must precede app selection");
const script = workflow.slice(start, end);
const shell =
	process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash";

function check(overrides = {}) {
	const values = {
		"github.event_name": "pull_request",
		"needs.setup_env.outputs.is_master_branch": "false",
		"needs.package_api.result": "success",
		"needs.package_api.outputs.module_version": "0.1.96",
		...overrides,
	};
	const compiled = script.replace(/\$\{\{ ([^}]+) \}\}/g, (_, key) => {
		assert.ok(Object.hasOwn(values, key), `Unknown gate input: ${key}`);
		return values[key];
	});
	const result = spawnSync(
		shell,
		["--noprofile", "--norc", "-e", "-c", compiled],
		{
			encoding: "utf8",
			env: {
				...process.env,
				API_MODULE_CHANGED: "true",
				API_CI_CHANGED: "false",
				...overrides.env,
			},
		},
	);
	assert.ifError(result.error);
	return result;
}

for (const result of ["failure", "skipped", "cancelled"]) {
	test(`ARM64 package ${result} blocks a selected API change`, () => {
		const actual = check({ "needs.package_api.result": result });
		assert.equal(actual.status, 1, actual.stderr);
		assert.match(actual.stdout, /failed or did not run/);
	});
}
test("an empty ARM64 package version blocks publication", () => {
	const actual = check({ "needs.package_api.outputs.module_version": "" });
	assert.equal(actual.status, 1, actual.stderr);
	assert.match(actual.stdout, /did not report a version/);
});
test("a successful ARM64 build passes for PR and master API changes", () => {
	assert.equal(check().status, 0);
	assert.equal(
		check({
			"github.event_name": "push",
			"needs.setup_env.outputs.is_master_branch": "true",
		}).status,
		0,
	);
});
test("a PR selecting only API CI still requires the ARM64 build", () => {
	assert.equal(
		check({
			env: { API_MODULE_CHANGED: "false", API_CI_CHANGED: "true" },
			"needs.package_api.result": "skipped",
		}).status,
		1,
	);
});
test("unselected or non-master pushes may skip the ARM64 build", () => {
	const skipped = {
		"needs.package_api.result": "skipped",
	};
	assert.equal(
		check({
			...skipped,
			env: { API_MODULE_CHANGED: "false", API_CI_CHANGED: "false" },
		}).status,
		0,
	);
	assert.equal(check({ ...skipped, "github.event_name": "push" }).status, 0);
	assert.equal(
		check({
			...skipped,
			"github.event_name": "push",
			"needs.setup_env.outputs.is_master_branch": "true",
			env: { API_MODULE_CHANGED: "false", API_CI_CHANGED: "true" },
		}).status,
		0,
	);
});

for (const [job, expected] of [
	["validate_api_architectures", /arch_matrix: .*"arch":"arm64"/],
	["package_api", /image_arch: arm64/],
	[
		"release_api",
		/"glob": "\*-arm64\.tar\.gz".*"cd_key": "released_arm64_artifact_name"/,
	],
]) {
	const body = workflow.split(`\n  ${job}:\n`)[1]?.split(/^  \w+:\n/m)[0];
	test(`${job} selects only the native ARM64 image`, () => {
		assert.match(body ?? "", expected);
		assert.doesNotMatch(body, /amd64|package_api_arm64/);
	});
}

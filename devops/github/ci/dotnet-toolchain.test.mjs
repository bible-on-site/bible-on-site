import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	assertWorkloadSetInBand,
	resolveDotnetToolchain,
	runCli,
	toolchainValue,
	verifyResolvedSdk,
} from "./dotnet-toolchain.mjs";

const readRepoFile = (path) =>
	readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8").replace(
		/\r\n/g,
		"\n",
	);
const workflows = Object.fromEntries(
	["app-mobile-e2e-runner.yml", "app-package.yml", "ci.yml"].map((name) => [
		name,
		readRepoFile(`.github/workflows/${name}`),
	]),
);
const allWorkflowLines = Object.values(workflows)
	.flatMap((workflow) => workflow.split("\n"));

function captureStdout(run) {
	const lines = [];
	const original = console.log;
	console.log = (line) => lines.push(String(line));
	try {
		run();
	} finally {
		console.log = original;
	}
	return lines;
}

const sdk = (version) => ({ sdk: { version } });
const globalJson = (version) =>
	JSON.stringify({ sdk: { version, rollForward: "disable" } });

test("a Renovate SDK patch keeps its feature band while changing the strict pin", () => {
	assert.deepEqual(resolveDotnetToolchain(sdk("11.0.100")), {
		sdkVersion: "11.0.100",
		featureBand: "11.0.100",
	});
	assert.deepEqual(resolveDotnetToolchain(sdk("11.0.101")), {
		sdkVersion: "11.0.101",
		featureBand: "11.0.100",
	});
});

test("feature bands roll at the next hundred-patch boundary", () => {
	assert.equal(
		resolveDotnetToolchain(sdk("11.0.199")).featureBand,
		"11.0.100",
	);
	assert.equal(
		resolveDotnetToolchain(sdk("11.0.200")).featureBand,
		"11.0.200",
	);
});

for (const version of ["11.0.1", "11.0.100-rc.1", "not-an-sdk"])
	test(`unsupported SDK version ${version} fails loudly`, () => {
		assert.throws(
			() => resolveDotnetToolchain(sdk(version)),
			/Unsupported \.NET SDK version/,
		);
	});

test("strict resolution accepts only the global.json SDK pin", () => {
	assert.equal(
		verifyResolvedSdk("11.0.101", "11.0.101"),
		"Resolved .NET SDK: 11.0.101 (pinned: 11.0.101)",
	);
	assert.throws(
		() => verifyResolvedSdk("11.0.101", "11.0.100"),
		/Resolved \.NET SDK: 11\.0\.100 \(pinned: 11\.0\.101\)/,
	);
});

test("workload-set validation accepts its own band and rejects foreign bands", () => {
	assert.doesNotThrow(() => assertWorkloadSetInBand("11.0.100.1", "11.0.100"));
	assert.doesNotThrow(() => assertWorkloadSetInBand("11.0.101.0", "11.0.100"));
	assert.doesNotThrow(() => assertWorkloadSetInBand("11.0.199.3", "11.0.100"));
	assert.throws(
		() => assertWorkloadSetInBand("11.0.200.0", "11.0.100"),
		/does not belong to \.NET SDK manifest band 11\.0\.100/,
	);
	for (const version of ["11.0.100", "11.0.10x.1", "11..100.1"])
		assert.throws(
			() => assertWorkloadSetInBand(version, "11.0.100"),
			/Unsupported MAUI workload set version/,
		);
});

test("CLI values use workflow hyphenated names", () => {
	const toolchain = resolveDotnetToolchain(sdk("11.0.101"));
	assert.equal(toolchainValue(toolchain, "feature-band"), "11.0.100");
	assert.equal(toolchainValue(toolchain, "sdk-version"), "11.0.101");
	assert.throws(
		() => toolchainValue(toolchain, "band"),
		/Unknown toolchain value: band/,
	);
});

test("CLI validates the workload set before writing GitHub outputs", () => {
	const appends = [];
	const lines = captureStdout(() =>
		runCli(
			[
				"--global-json",
				"fixture-global.json",
				"--github-output",
				"fixture-output",
				"--value",
				"feature-band",
				"--validate-workload-set",
				"11.0.100.1",
			],
			{
				readFile: (path) => {
					assert.equal(path, "fixture-global.json");
					return globalJson("11.0.101");
				},
				appendFile: (path, text) => appends.push([path, text]),
			},
		),
	);
	assert.deepEqual(lines, ["11.0.100"]);
	assert.deepEqual(appends, [
		["fixture-output", "sdk-version=11.0.101\nfeature-band=11.0.100\n"],
	]);
	assert.throws(
		() =>
			runCli(
				[
					"--github-output",
					"fixture-output",
					"--validate-workload-set",
					"11.0.200.0",
				],
				{
					readFile: () => globalJson("11.0.101"),
					appendFile: () => assert.fail("output must not be written"),
				},
			),
		/does not belong to \.NET SDK manifest band/,
	);
});


test("CLI default output is the resolved toolchain and validation stays quiet", () => {
	const lines = captureStdout(() =>
		runCli(["--global-json", "fixture-global.json"], {
			readFile: () => globalJson("11.0.101"),
		}),
	);
	assert.deepEqual(JSON.parse(lines[0]), {
		sdkVersion: "11.0.101",
		featureBand: "11.0.100",
	});
	assert.deepEqual(
		captureStdout(() =>
			runCli(
				[
					"--global-json",
					"fixture-global.json",
					"--validate-workload-set",
					"11.0.100.1",
				],
				{ readFile: () => globalJson("11.0.101") },
			),
		),
		[],
	);
});

test("the executable reports success and usage failures through its own entrypoint", () => {
	const script = fileURLToPath(new URL("./dotnet-toolchain.mjs", import.meta.url));
	const rootGlobalJson = fileURLToPath(
		new URL("../../../global.json", import.meta.url),
	);
	const success = spawnSync(
		process.execPath,
		[script, "--global-json", rootGlobalJson, "--value", "feature-band"],
		{ encoding: "utf8" },
	);
	assert.equal(success.status, 0, success.stderr);
	assert.match(success.stdout, /^\d+\.\d+\.\d{3}\n$/);
	const failure = spawnSync(process.execPath, [script, "--unknown"], {
		encoding: "utf8",
	});
	assert.equal(failure.status, 1);
	assert.match(failure.stderr, /Unknown argument: --unknown/);
});

test("CLI strict verification shells out to the resolved dotnet", () => {
	const lines = captureStdout(() =>
		runCli(["--verify-resolved"], {
			readFile: () => globalJson("11.0.101"),
			spawn: (command, args, options) => {
				assert.equal(command, "dotnet");
				assert.deepEqual(args, ["--version"]);
				assert.deepEqual(options, { encoding: "utf8" });
				return { status: 0, stdout: "11.0.101\n", stderr: "" };
			},
		}),
	);
	assert.deepEqual(lines, ["Resolved .NET SDK: 11.0.101 (pinned: 11.0.101)"]);
});

test("CLI argument and dotnet failures stay loud", () => {
	assert.throws(() => runCli(["--unknown"]), /Unknown argument: --unknown/);
	assert.throws(
		() => runCli(["--value"]),
		/Missing value for --value/,
	);
	assert.throws(
		() =>
			runCli(["--verify-resolved"], {
				readFile: () => globalJson("11.0.101"),
				spawn: () => ({ status: 1, stdout: "", stderr: "missing sdk\n" }),
			}),
		/dotnet --version failed with exit code 1: missing sdk/,
	);
});

test("the mobile runner resolves and verifies the SDK through global.json", () => {
	const runner = workflows["app-mobile-e2e-runner.yml"];
	assert.doesNotMatch(runner, /DOTNET_SDK_VERSION:/);
	assert.match(
		runner,
		/name: Resolve \.NET SDK pin[\s\S]*?id: dotnet-sdk[\s\S]*?dotnet-toolchain\.mjs/,
	);
	assert.match(
		runner,
		/name: Verify \.NET SDK selection\s+run: node devops\/github\/ci\/dotnet-toolchain\.mjs --global-json global\.json --verify-resolved/,
	);
	assert.match(
		runner,
		/name: Resolve workload set pin[\s\S]*?--validate-workload-set "\$version"/,
	);
	assert.ok(
		runner.includes("${{ steps.dotnet-sdk.outputs.sdk-version }}"),
		"cache keys must use the SDK resolved from global.json",
	);
	assert.ok(
		runner.includes("${{ steps.dotnet-sdk.outputs.feature-band }}"),
		"manifest pruning must use the feature band resolved from global.json",
	);
	assert.ok(
		runner.includes("${{ steps.workload-set.outputs.version }}"),
		"the cache key and workload install must share the validated pin",
	);
});

test("every sdk-manifest pruning copy uses the global.json-derived feature band", () => {
	const pruneLines = allWorkflowLines.filter(
		(line) =>
			line.includes("sdk-manifests") &&
			(line.includes('basename "$d"') || line.includes("Where-Object Name")),
	);
	assert.equal(pruneLines.length, 5);
	for (const line of pruneLines) {
		assert.match(line, /feature_band|\$featureBand/);
		assert.doesNotMatch(line, /\d+\.\d+\.\d{3}/);
	}
});

test("every workload install uses the pin validated for its copy", () => {
	const installLines = allWorkflowLines.filter((line) =>
		line.includes("dotnet workload install"),
	);
	assert.equal(installLines.length, 5);
	for (const line of installLines) {
		assert.match(line, /--version/);
		assert.doesNotMatch(line, /\d+\.\d+\.\d{3}\.\d+/);
	}
	const validations = allWorkflowLines.filter((line) =>
		line.includes("--validate-workload-set"),
	);
	assert.equal(validations.length, 5);
});

test("workflow workload-set literals stay inside the global.json feature band", () => {
	const current = resolveDotnetToolchain(
		JSON.parse(readRepoFile("global.json")),
	);
	const literals = [
		...new Set(
			Object.values(workflows)
				.join("\n")
				.match(/\b\d+\.\d+\.\d{3}\.\d+\b/g) ?? [],
		),
	];
	assert.ok(literals.length > 0);
	for (const workloadSet of literals)
		assertWorkloadSetInBand(workloadSet, current.featureBand);
});

test("root and app global.json SDK pins stay in lockstep", () => {
	const root = JSON.parse(readRepoFile("global.json"));
	const app = JSON.parse(readRepoFile("app/global.json"));
	assert.deepEqual(app.sdk, root.sdk);
});

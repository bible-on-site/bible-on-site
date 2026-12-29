import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";

const readWorkflow = (name) =>
	readFileSync(new URL(`../../../.github/workflows/${name}`, import.meta.url), "utf8").replace(
		/\r\n/g,
		"\n",
	);
const workflow = readWorkflow("dependency-submission.yml");
const mobileRunnerWorkflow = readWorkflow("app-mobile-e2e-runner.yml");

function workflowStep(source, name) {
	const markers = [
		`      - name: '${name}'\n`,
		`      - name: ${name}\n`,
	];
	const marker = markers.find((candidate) => source.includes(candidate));
	assert.ok(marker, `missing workflow step ${name}`);
	const start = source.indexOf(marker);
	const rest = source.slice(start + marker.length);
	const next = rest.search(/^      - name: /m);
	return marker + (next === -1 ? rest : rest.slice(0, next));
}

function runBlock(step) {
	const body = step.split("        run: |\n")[1];
	assert.ok(body, "step has no multi-line run block");
	const lines = [];
	for (const line of body.split("\n")) {
		if (line.startsWith("          ")) {
			lines.push(line.slice(10));
			continue;
		}
		if (line.trim() === "") {
			lines.push("");
			continue;
		}
		break;
	}
	while (lines.at(-1) === "") lines.pop();
	return lines.join("\n");
}

const resolutionScript = runBlock(
	workflowStep(workflow, "Resolve MAUI Android workload pin"),
);
const installScript = runBlock(
	workflowStep(workflow, "Install MAUI Android workload"),
);
const mobileInstallScript = runBlock(
	workflowStep(mobileRunnerWorkflow, "Install MAUI workload"),
);
const shell =
	process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash";
const shellPath = (path) =>
	path
		.replace(/\\/g, "/")
		.replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`);

function outputValues(path) {
	return new Map(
		readFileSync(path, "utf8")
			.trim()
			.split("\n")
			.filter(Boolean)
			.map((line) => {
				const separator = line.indexOf("=");
				assert.notEqual(separator, -1, line);
				return [line.slice(0, separator), line.slice(separator + 1)];
			}),
	);
}

function fixture(
	{
		sdk = "10.0.403",
		fail = "",
		feedBand,
		feed,
		feedStatus,
		set,
		pin,
		runnerWorkflow = true,
	} = {},
	run,
) {
	const directory = mkdtempSync(join(tmpdir(), "dependency-workloads-"));
	const bin = join(directory, "bin"),
		installation = join(directory, "dotnet"),
		manifests = join(installation, "sdk-manifests"),
		commands = join(directory, "commands"),
		selected = join(directory, "selected-set"),
		outputs = join(directory, "github-outputs");
	mkdirSync(bin);
	for (const band of ["8.0.100", "10.0.400", "11.0.100", "11.0.200"])
		mkdirSync(join(manifests, band), { recursive: true });
	writeFileSync(join(manifests, "README"), "keep non-directory entries");
	writeFileSync(
		join(directory, "global.json"),
		JSON.stringify({ sdk: { version: sdk } }),
	);
	const snapshotPin =
		pin ??
		(sdk.startsWith("10.")
			? "10.0.402.1"
			: sdk.startsWith("11.")
				? "11.0.100.1"
				: "");
	if (runnerWorkflow) {
		const workflowDirectory = join(directory, ".github", "workflows");
		mkdirSync(workflowDirectory, { recursive: true });
		writeFileSync(
			join(workflowDirectory, "app-mobile-e2e-runner.yml"),
			snapshotPin
				? `env:\n  MAUI_WORKLOAD_SET_ANDROID: "${snapshotPin}"\n`
				: "env: {}\n",
		);
	}
	writeFileSync(
		join(bin, "dotnet"),
		`#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "$WORKLOAD_TEST_COMMANDS"
if [ "$*" = --version ]; then
  [ "$WORKLOAD_TEST_FAIL" != version ] || exit 44
  "$WORKLOAD_TEST_NODE" -p 'JSON.parse(require("fs").readFileSync("global.json", "utf8")).sdk.version'
elif [ "\${1:-}" = 'workload' ] && [ "\${2:-}" = 'update' ]; then
  [ "$WORKLOAD_TEST_FAIL" != update ] || exit 45
  printf '%s\\n' "\${WORKLOAD_TEST_SET:-}" > "$WORKLOAD_TEST_SELECTED"
elif [ "\${1:-}" = 'workload' ] && [ "\${2:-}" = 'install' ] && [ "\${3:-}" = 'maui-android' ]; then
  [ "$WORKLOAD_TEST_FAIL" != install ] || exit 47
  if [ "\${4:-}" = '--version' ]; then
    printf '%s\\n' "\${5:?pinned install requires a workload set}" > "$WORKLOAD_TEST_SELECTED"
  else
    [ -f "$WORKLOAD_TEST_SELECTED" ] || exit 46
  fi
else
  printf 'Unexpected or fabricated workload command: %s\\n' "$*" >&2
  exit 48
fi
`,
		{ mode: 0o755 },
	);
	writeFileSync(
		join(bin, "curl"),
		`#!/usr/bin/env bash
set -euo pipefail
url="\${!#}"
printf 'curl %s\\n' "$url" >> "$WORKLOAD_TEST_COMMANDS"
[ "\${WORKLOAD_TEST_FAIL:-}" != curl ] || exit 7
out=""
prev=""
for arg in "$@"; do
  if [ "$prev" = '-o' ]; then out="$arg"; fi
  prev="$arg"
done
case "$url" in
  *"microsoft.net.workloads.\${WORKLOAD_TEST_FEED_BAND:-unpublished}/index.json")
    printf '%s\\n' "\${WORKLOAD_TEST_FEED:-{\\"versions\\":[]}}" > "$out"
    printf '%s' "\${WORKLOAD_TEST_FEED_STATUS:-200}"
    ;;
  *)
    : > "$out"
    printf '%s' "\${WORKLOAD_TEST_FEED_STATUS:-404}"
    ;;
esac
`,
		{ mode: 0o755 },
	);
	writeFileSync(
		join(bin, "sudo"),
		`#!/usr/bin/env bash
set -euo pipefail
[ "$#" = 4 ] && [ "$1" = rm ] && [ "$2" = -rf ] && [ "$3" = -- ] || exit 49
case "$4" in
  "$DOTNET_ROOT/sdk-manifests/"*) exec "$@" ;;
  *) exit 50 ;;
esac
`,
		{ mode: 0o755 },
	);
	const executeScript = (script, extra = {}) =>
		spawnSync(
			shell,
			[
				"-e",
				"-o",
				"pipefail",
				"-c",
				`export PATH="$WORKLOAD_TEST_BIN:$PATH"\n${script}`,
			],
			{
				cwd: directory,
				encoding: "utf8",
				env: {
					...process.env,
					DOTNET_ROOT: shellPath(installation),
					GITHUB_OUTPUT: shellPath(outputs),
					WORKLOAD_TEST_BIN: shellPath(bin),
					WORKLOAD_TEST_NODE: shellPath(process.execPath),
					WORKLOAD_TEST_COMMANDS: shellPath(commands),
					WORKLOAD_TEST_SELECTED: shellPath(selected),
					WORKLOAD_TEST_SET:
						set ?? (sdk.startsWith("10.") ? "10.0.404" : "11.0.100.1"),
					WORKLOAD_TEST_FEED_BAND:
						feedBand ?? (sdk.startsWith("10.") ? "10.0.400" : "11.0.100"),
					WORKLOAD_TEST_FEED:
						feed ??
						(sdk.startsWith("10.")
							? '{"versions":["10.400.0","10.400.1","10.401.0","10.401.1","10.402.0","10.402.1","10.403.0","10.404.0"]}'
							: '{"versions":["11.100.0","11.100.1"]}'),
					WORKLOAD_TEST_FEED_STATUS: feedStatus ?? "",
					WORKLOAD_TEST_FAIL: fail,
					...extra,
				},
			},
		);
	try {
		run({
			directory,
			manifests,
			commands,
			selected,
			outputs,
			execute: (extra = {}) => {
				const resolution = executeScript(resolutionScript, extra);
				if (resolution.status !== 0) return resolution;
				const outputsByName = outputValues(outputs);
				return executeScript(installScript, {
					...extra,
					FEATURE_BAND: outputsByName.get("feature-band") ?? "",
					WORKLOAD_SET: outputsByName.get("workload-set") ?? "",
				});
			},
		});
	} finally {
		assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
		assert.ok(basename(directory).startsWith("dependency-workloads-"));
		rmSync(directory, { recursive: true, force: true });
	}
}

test("preserves decimal feature bands for every three-digit SDK patch including leading zeroes", () => {
	const selection = resolutionScript.slice(
		resolutionScript.indexOf("\n") + 1,
		resolutionScript.indexOf("\n# The pin belongs"),
	);
	const result = spawnSync(
		shell,
		[
			"-e",
			"-o",
			"pipefail",
			"-c",
			`
set -u
for ((patch=0; patch<1000; patch++)); do
  printf -v digits '%03d' "$patch"
  sdk_version="11.0.$digits"
  ${selection}
  expected="11.0.$((patch / 100 * 100))"
  [ "$feature_band" = "$expected" ] || exit 52
done
printf '1000 feature bands verified\\n'
`,
		],
		{ encoding: "utf8" },
	);
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.trim(), "1000 feature bands verified");
});

for (const source of ["base", "head"])
	for (const [sdk, band, pin] of [
		["10.0.403", "10.0.400", "10.0.402.1"],
		["11.0.100", "11.0.100", "11.0.100.1"],
	])
		test(`${source} snapshot SDK ${sdk} reuses the snapshot's deterministic mobile-e2e pin`, () =>
			fixture({ sdk }, (f) => {
				const result = f.execute({ SNAPSHOT_SOURCE: source });
				assert.equal(result.status, 0, result.stderr);
				assert.deepEqual(readdirSync(f.manifests).sort(), [band, "README"]);
				assert.equal(readFileSync(f.selected, "utf8").trim(), pin);
				assert.equal(
					readFileSync(f.outputs, "utf8"),
					`sdk-version=${sdk}\nfeature-band=${band}\nworkload-set=${pin}\n`,
				);
				assert.deepEqual(readFileSync(f.commands, "utf8").trim().split("\n"), [
					"--version",
					`workload update --version ${pin}`,
					`workload install maui-android --version ${pin}`,
				]);
			}));

test("a legacy snapshot without a mobile pin resolves its band's newest published workload set", () =>
	fixture({ runnerWorkflow: false }, (f) => {
		const result = f.execute();
		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(readdirSync(f.manifests).sort(), ["10.0.400", "README"]);
		assert.equal(readFileSync(f.selected, "utf8").trim(), "10.0.404.0");
		assert.deepEqual(readFileSync(f.commands, "utf8").trim().split("\n"), [
			"--version",
			"curl https://api.nuget.org/v3-flatcontainer/microsoft.net.workloads.10.0.400/index.json",
			"workload update --version 10.0.404.0",
			"workload install maui-android --version 10.0.404.0",
		]);
	}));

test("a legacy band without a published workload set falls back to implicit resolution", () =>
	// Pre-8.0.400 SDK bands have no microsoft.net.workloads.<band> package.
	fixture({ sdk: "8.0.300", feedBand: "", set: "", runnerWorkflow: false }, (f) => {
		const result = f.execute();
		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(readdirSync(f.manifests).sort(), ["README"]);
		assert.equal(readFileSync(f.selected, "utf8").trim(), "");
		assert.equal(
			readFileSync(f.outputs, "utf8"),
			"sdk-version=8.0.300\nfeature-band=8.0.300\nworkload-set=\n",
		);
		assert.deepEqual(readFileSync(f.commands, "utf8").trim().split("\n"), [
			"--version",
			"curl https://api.nuget.org/v3-flatcontainer/microsoft.net.workloads.8.0.300/index.json",
			"workload update",
			"workload install maui-android",
		]);
	}));

for (const [pin, pattern] of [
	["11.0.100", /Unsupported MAUI Android workload set in snapshot/],
	["10.0.402.1", /does not belong to \.NET SDK manifest band 11\.0\.100/],
])
	test(`an invalid snapshot workload pin fails before installation: ${pin}`, () =>
		fixture({ sdk: "11.0.100", pin }, (f) => {
			const before = readdirSync(f.manifests);
			const result = f.execute();
			assert.notEqual(result.status, 0);
			assert.match(result.stderr, pattern);
			assert.deepEqual(readdirSync(f.manifests), before);
			assert.equal(readFileSync(f.commands, "utf8").trim(), "--version");
			assert.equal(existsSync(f.outputs), false);
		}));

for (const [name, extra, pattern] of [
	[
		"a workload-set feed transport error fails loudly",
		{ fail: "curl" },
		/feed request for band 10\.0\.400 failed/,
	],
	[
		"a workload-set feed server error fails loudly",
		{ feedStatus: "503" },
		/lookup for band 10\.0\.400 failed: HTTP 503/,
	],
	[
		"a version-less workload-set feed fails loudly",
		{ feed: '{"versions":[]}' },
		/feed for band 10\.0\.400 listed no versions/,
	],
])
	test(name, () =>
		fixture({ ...extra, runnerWorkflow: false }, (f) => {
			const result = f.execute();
			assert.notEqual(result.status, 0, result.stderr);
			assert.match(result.stderr, pattern);
			// The legacy lookup fails before manifest pruning or any install.
			assert.deepEqual(readdirSync(f.manifests).sort(), [
				"10.0.400",
				"11.0.100",
				"11.0.200",
				"8.0.100",
				"README",
			].sort());
			assert.deepEqual(readFileSync(f.commands, "utf8").trim().split("\n"), [
				"--version",
				"curl https://api.nuget.org/v3-flatcontainer/microsoft.net.workloads.10.0.400/index.json",
			]);
		}),
	);

test("invalid SDK output fails before deleting any manifest or installing a workload", () =>
	fixture({ sdk: "not-an-sdk" }, (f) => {
		const before = readdirSync(f.manifests);
		const result = f.execute();
		assert.notEqual(result.status, 0);
		assert.match(result.stderr, /Unsupported .NET SDK version/);
		assert.deepEqual(readdirSync(f.manifests), before);
		assert.equal(readFileSync(f.commands, "utf8").trim(), "--version");
		assert.equal(existsSync(f.selected), false);
	}));

test("missing installation root fails without deleting manifests", () =>
	fixture({}, (f) => {
		const before = readdirSync(f.manifests);
		const result = f.execute({ DOTNET_ROOT: "" });
		assert.notEqual(result.status, 0);
		assert.deepEqual(readdirSync(f.manifests), before);
		assert.equal(existsSync(f.selected), false);
	}));

for (const [stage, status, commands] of [
	["version", 44, ["--version"]],
	["update", 45, ["--version", "workload update --version 10.0.402.1"]],
	[
		"install",
		47,
		[
			"--version",
			"workload update --version 10.0.402.1",
			"workload install maui-android --version 10.0.402.1",
		],
	],
])
	test(`${stage} failure propagates without retrying or running later commands`, () =>
		fixture({ fail: stage }, (f) => {
			const result = f.execute();
			assert.equal(result.status, status, result.stderr);
			assert.deepEqual(
				readFileSync(f.commands, "utf8").trim().split("\n"),
				commands,
			);
		}));

test("the mobile runner snapshot exposes exactly one valid Android workload pin", () => {
	const pins = [
		...mobileRunnerWorkflow.matchAll(
			/^[ \t]*MAUI_WORKLOAD_SET_ANDROID:[ \t]*"?([^"\s]+)"?[ \t]*$/gm,
		),
	].map((match) => match[1]);
	assert.equal(pins.length, 1);
	assert.match(pins[0], /^\d+\.\d+\.\d{3}\.\d+$/);
});

test("pinned cache consumers update only to the pinned workload set", () => {
	for (const [name, script, updateCommand] of [
		[
			"dependency submission",
			installScript,
			'dotnet workload update --version "$WORKLOAD_SET"',
		],
		[
			"mobile runner",
			mobileInstallScript,
			"dotnet workload update --version ${{ steps.workload-set.outputs.version }}",
		],
	]) {
		const lines = script.split("\n").map((line) => line.trim());
		const update = lines.indexOf(updateCommand);
		const install = lines.findIndex((line) =>
			line.startsWith("dotnet workload install"),
		);
		const unpinnedUpdate = lines.indexOf("dotnet workload update");
		assert.notEqual(update, -1, name);
		assert.notEqual(install, -1, name);
		assert.ok(update < install, name);
		assert.ok(
			unpinnedUpdate === -1 || unpinnedUpdate > install,
			`${name} must not run an unversioned workload upgrade before the pinned install`,
		);
	}
});

test("dependency submission reuses the mobile runner's exact workload cache shape", () => {
	const restore = workflowStep(workflow, "Restore MAUI workload packs");
	const save = workflowStep(workflow, "Save MAUI workload packs");
	const mobileRestore = workflowStep(
		mobileRunnerWorkflow,
		"Restore MAUI workload packs",
	);
	for (const path of [
		"${{ env.DOTNET_ROOT }}/packs",
		"${{ env.DOTNET_ROOT }}/metadata",
		"${{ env.DOTNET_ROOT }}/sdk-manifests",
		"${{ env.DOTNET_ROOT }}/template-packs",
	]) {
		assert.ok(restore.includes(path), `restore path ${path}`);
		assert.ok(save.includes(path), `save path ${path}`);
		assert.ok(mobileRestore.includes(path), `mobile restore path ${path}`);
	}
	assert.ok(
		restore.includes(
			"key: ${{ runner.os }}-${{ runner.arch }}-dotnet-${{ steps.workload-pin.outputs.sdk-version }}-maui-android-${{ steps.workload-pin.outputs.workload-set }}",
		),
		"dependency submission must resolve to the mobile-e2e Linux x64 cache key",
	);
	assert.ok(
		mobileRestore.includes(
			"key: ${{ runner.os }}-${{ runner.arch }}-dotnet-${{ steps.dotnet-sdk.outputs.sdk-version }}-${{ inputs.workload }}-${{ steps.workload-set.outputs.version }}",
		),
		"mobile-e2e cache key shape changed; re-check compatibility",
	);
	const mobileSave = workflowStep(mobileRunnerWorkflow, "Save MAUI workload packs");
	for (const step of [mobileRestore, mobileSave]) {
		assert.ok(
			step.includes("inputs.platform == 'Android'"),
			"iOS legs install workload packs without the Actions cache",
		);
	}
	assert.ok(!restore.includes("restore-keys"), "workload restores stay exact-key only");
	assert.ok(
		save.includes("key: ${{ steps.workload-cache.outputs.cache-primary-key }}"),
		"master publication must reuse the exact restored key",
	);
	assert.ok(save.includes("github.event_name == 'push'"));
	assert.ok(save.includes("github.ref == 'refs/heads/master'"));
	assert.ok(save.includes("background: true"));
	const orderedSteps = [
		"Resolve MAUI Android workload pin",
		"Make cached MAUI workload packs writable by the runner",
		"Restore MAUI workload packs",
		"Install MAUI Android workload",
		"Save MAUI workload packs",
		"Restore NuGet projects",
	].map((name) => workflow.indexOf(`- name: '${name}'`));
	assert.ok(orderedSteps.every((position) => position !== -1));
	assert.deepEqual(
		[...orderedSteps].sort((left, right) => left - right),
		orderedSteps,
		"pin resolution and cache restore must precede installation",
	);
});

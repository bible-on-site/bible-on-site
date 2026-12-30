import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

const read = (path) =>
	readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const setupJs = parse(read(".github/actions/setup-js/action.yml"));
const sharedDockerize = parse(read(".github/workflows/shared-dockerize.yml"));
const android = parse(read(".github/workflows/app-mobile-e2e-runner.yml"));
const dockerRuns = read("web/bible-on-site/Dockerfile")
	.replace(/\\\r?\n/g, "")
	.split(/\r?\n/)
	.filter((line) => line.startsWith("RUN "))
	.map((line) => line.slice(4));

const bash =
	process.platform === "win32"
		? join(
				process.env.ProgramFiles ?? "C:\\Program Files",
				"Git",
				"bin",
				"bash.exe",
			)
		: "bash";

function run(script, failures, failOn = "") {
	assert.ok(script, "expected to find the fetch step");
	const args = failOn ? ["-e", "-s"] : ["--posix", "-e", "-s"];
	const result = spawnSync(bash, args, {
		input: `
          failures=${failures}
          fail_on='${failOn}'
          fetch() {
            printf '%s\\n' "$*"
            if [ -z "$fail_on" ] || [ "$1" = "$fail_on" ]; then
              if [ "$failures" -gt 0 ]; then
                failures=$((failures - 1))
                return 1
              fi
            fi
          }
          node() { :; }
          bun() { [ "$1" = "--version" ] || fetch bun "$@"; }
          apk() { fetch apk "$@"; }
          sleep() { printf 'sleep %s\\n' "$1"; }
          ${failOn ? "dpkg-query() { return 1; }" : ""}
          test() { [ "$*" = '-s /etc/apt/sources.list.d/ubuntu.sources' ]; }
          sudo() {
            case "$1" in
              apt-get)
                shift
                [ "$1 $2 $3 $4 $5 $6" = '-o Dir::Etc::sourcelist=/etc/apt/sources.list.d/ubuntu.sources -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0' ] || exit 2
                shift 6
                if [ "$1" = '-o' ]; then
                  [ "$2" = 'APT::Update::Error-Mode=any' ] || exit 2
                  shift 2
                fi
                fetch "$@"
                ;;
              chmod) printf 'chmod\\n' ;;
              *) [ "$1" = node ] ;;
            esac
          }
          ${script}
        `,
		encoding: "utf8",
	});
	assert.ifError(result.error);
	assert.equal(result.signal, null, result.stderr);
	return [result.status, result.stdout.trim().split(/\r?\n/)];
}

const frozenInstall = "bun install --frozen-lockfile";
const dockerInstall = `${frozenInstall} --prefer-offline --ignore-scripts`;
const apkInstall = "apk add --no-cache curl~=8";
for (const [name, script, command] of [
	[
		"setup-js",
		setupJs.runs.steps.find((step) => step.name === "Install dependencies")?.run,
		frozenInstall,
	],
	[
		"shared Docker packaging",
		Object.values(sharedDockerize.jobs)
			.flatMap((job) => job.steps ?? [])
			.find((step) => step.id === "bun_ci")?.run,
		frozenInstall,
	],
	[
		"Docker dependency layer",
		dockerRuns.find((run) => run.includes(dockerInstall)),
		dockerInstall,
	],
	[
		"Docker runtime layer",
		dockerRuns.find((run) => run.includes(apkInstall)),
		apkInstall,
	],
]) {
	test(`${name} fetch retries only on failure and stops after three attempts`, () => {
		const retries = [command, "sleep 5", command, "sleep 10", command];
		assert.deepEqual(run(script, 0), [0, [command]]);
		assert.deepEqual(run(script, 2), [0, retries]);
		assert.deepEqual(run(script, 3), [1, retries]);
	});
}

test("Android APT retries the scoped update/install pair and stops after three attempts", () => {
	const script = Object.values(android.jobs)
		.flatMap((job) => job.steps ?? [])
		.find(
			(step) =>
				step.name === "Prepare Android emulator runtime and hardware acceleration",
		)?.run;
	const install = "install --no-install-recommends -y libpulse0";
	const retries = [
		"update", install, "sleep 5", "update", install, "sleep 10", "update", install,
	];
	assert.deepEqual(run(script, 0, "install"), [0, ["update", install, "chmod"]]);
	assert.deepEqual(run(script, 2, "update"), [
		0,
		["update", "sleep 5", "update", "sleep 10", "update", install, "chmod"],
	]);
	assert.deepEqual(run(script, 2, "install"), [0, [...retries, "chmod"]]);
	assert.deepEqual(run(script, 3, "install"), [1, retries]);
	assert.deepEqual(run(script, 3, "update"), [
		1,
		["update", "sleep 5", "update", "sleep 10", "update"],
	]);
});

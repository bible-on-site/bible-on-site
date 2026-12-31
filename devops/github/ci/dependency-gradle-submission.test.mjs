import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const workflowDir = new URL("../../../.github/workflows/", import.meta.url);
const load = (name) =>
	readFileSync(new URL(name, workflowDir), "utf8").replace(/\r\n/g, "\n");

const submission = load("dependency-submission.yml");
const nativeAndroid = load("ci-app-android.yml");

const stepByName = (source, name) => {
	const markers = [
		`      - name: '${name}'\n`,
		`      - name: ${name}\n`,
	];
	const marker = markers.find((candidate) => source.includes(candidate));
	assert.ok(marker, `missing workflow step ${name}`);
	const start = source.indexOf(marker);
	const rest = source.slice(start + marker.length);
	const next = rest.search(/^      - /m);
	return marker + (next === -1 ? rest : rest.slice(0, next));
};

const stepScalar = (step, key) => {
	const prefix = `        ${key}: `;
	const line = step.split("\n").find((candidate) => candidate.startsWith(prefix));
	return line?.slice(prefix.length);
};

const nestedBlock = (step, section) => {
	const marker = `        ${section}:\n`;
	const start = step.indexOf(marker);
	assert.notEqual(start, -1, `missing ${section} block`);
	const body = step.slice(start + marker.length);
	const end = body.search(/^        [^ \n]/m);
	return end === -1 ? body : body.slice(0, end);
};

const nestedEntries = (step, section) => [
	...nestedBlock(step, section).matchAll(/^          ([^\n:]+): (.*)$/gm),
].map((match) => [match[1], match[2]]);

const runBlock = (step) => {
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
};

// The submission actions run as filtered subprocesses rather than `uses`
// steps; this parses `--input key=value` flags (quoted or bare) out of a run
// block after joining its line continuations.
const inputEntries = (script) => {
	const joined = script.replace(/\\\n\s+/g, " ");
	const entries = [];
	for (const match of joined.matchAll(/--input\s+(?:"([^"\n]+)"|(\S+))/g)) {
		const token = match[1] ?? match[2];
		const eq = token.indexOf("=");
		entries.push([token.slice(0, eq), token.slice(eq + 1)]);
	}
	return entries;
};

const gradleStep = stepByName(submission, "Submit Gradle dependencies");

test("Gradle submission uses the official action with immutable provenance and no cache provider", () => {
	const script = runBlock(gradleStep);
	assert.equal(
		script.includes("$RUNNER_TEMP/gradle-actions/dist/dependency-submission/main/index.js"),
		true,
		"the official gradle/actions dependency-submission bundle must run",
	);
	assert.equal(
		submission.match(/gradle\/actions\/archive\/e8fca55a592a1b6a1217db26eec54c8faaf5aceb/g)?.length,
		1,
		"the bundle is fetched exactly once, pinned by commit SHA",
	);
	assert.equal(
		stepScalar(gradleStep, "if"),
		"steps.gradle-root.outputs.scaffold == 'true'",
	);
	assert.deepEqual(nestedEntries(gradleStep, "env"), [
		["GITHUB_DEPENDENCY_GRAPH_JOB_CORRELATOR", "gradle"],
		["GITHUB_DEPENDENCY_GRAPH_SHA", "${{ env.SNAPSHOT_SHA }}"],
		["GITHUB_DEPENDENCY_GRAPH_REF", "${{ env.SNAPSHOT_REF }}"],
		["GITHUB_TOKEN", "${{ secrets.GITHUB_TOKEN }}"],
	]);
	assert.deepEqual(inputEntries(script), [
		["github-token", "$GITHUB_TOKEN"],
		["build-root-directory", "app-android"],
		["dependency-graph", "generate-and-submit"],
		["dependency-graph-report-dir", "dependency-graph-reports"],
		["dependency-resolution-task", "${{ steps.gradle-root.outputs.resolution-task }}"],
		["cache-disabled", "true"],
		["validate-wrappers", "true"],
		["additional-arguments", "--no-daemon"],
		// The rest replicate action.yml defaults the `uses:` runner would
		// inject; subprocess execution does not apply them, and empty enum or
		// JSON values crash input parsing (cache-cleanup, workflow-job-context).
		["dependency-graph-continue-on-failure", "false"],
		["cache-provider", "enhanced"],
		["cache-read-only", "true"],
		["cache-write-only", "false"],
		["cache-overwrite-existing", "false"],
		["cache-cleanup", "on-success"],
		["add-job-summary", "always"],
		["add-job-summary-as-pr-comment", "never"],
		["build-scan-publish", "false"],
		["allow-snapshot-wrappers", "false"],
		["gradle-home-cache-strict-match", "false"],
		["workflow-job-context", "{}"],
	]);
	assert.equal(
		inputEntries(script).find(([key]) => key === "dependency-graph-continue-on-failure")?.[1],
		"false",
		"dependency generation/submission failures must fail the job",
	);
	assert.equal(
		inputEntries(script).find(([key]) => key === "workflow-job-context")?.[1],
		"{}",
		"the matrix leg must not become part of the stable correlator",
	);
});

test("Gradle and NuGet graphs keep separate stable correlators and snapshot metadata", () => {
	const nuget = stepByName(submission, "Submit NuGet dependencies");
	const nugetInputs = new Map(inputEntries(runBlock(nuget)));
	const gradleEnvironment = new Map(nestedEntries(gradleStep, "env"));
	assert.equal(
		submission.match(
			/component-detection-dependency-submission-action\/archive\/9887d3a4295305f4e7b03a1cfdb2099d44cadf52/g,
		)?.length,
		1,
		"the component-detection bundle is fetched exactly once, pinned by commit SHA",
	);
	assert.equal(nugetInputs.get("detectorsCategories"), "NuGet");
	assert.equal(nugetInputs.get("fail-on-empty"), "true");
	assert.equal(nugetInputs.get("correlator"), "nuget");
	assert.equal(nugetInputs.get("snapshot-sha"), "$SNAPSHOT_SHA");
	assert.equal(nugetInputs.get("snapshot-ref"), "$SNAPSHOT_REF");
	assert.equal(
		nestedEntries(nuget, "env").find(([key]) => key === "INPUT_TOKEN")?.[1],
		"${{ secrets.GITHUB_TOKEN }}",
		"the toolkit token input must not fall back to OIDC",
	);
	assert.equal(
		gradleEnvironment.get("GITHUB_DEPENDENCY_GRAPH_JOB_CORRELATOR"),
		"gradle",
	);
	assert.notEqual(
		gradleEnvironment.get("GITHUB_DEPENDENCY_GRAPH_JOB_CORRELATOR"),
		nugetInputs.get("correlator"),
	);
});

test("the submitted Gradle snapshot is verified for provenance and a nonempty ecosystem graph", () => {
	const setupNode = stepByName(
		submission,
		"Setup Node.js for Gradle snapshot validation",
	);
	assert.equal(setupNode.includes("uses: actions/setup-node@v7"), true);
	assert.equal(
		stepScalar(setupNode, "if"),
		"steps.gradle-root.outputs.scaffold == 'true'",
	);

	const verify = stepByName(submission, "Verify Gradle dependency snapshot content");
	const script = runBlock(verify);
	assert.equal(
		stepScalar(verify, "if"),
		"steps.gradle-root.outputs.scaffold == 'true'",
	);
	assert.match(script, /dependency-graph-reports\/gradle\.json/);
	assert.match(script, /snapshot\.job\?\.correlator !== "gradle"/);
	assert.match(script, /snapshot\.sha !== process\.env\.SNAPSHOT_SHA/);
	assert.match(script, /snapshot\.ref !== process\.env\.SNAPSHOT_REF/);
	assert.match(script, /org\.gradle:gradle-core:/);
	assert.match(script, /ecosystemNodes\.length === 0 \|\| edges === 0/);
});

test("strict-lock drift fails graph generation without resolving artifacts", () => {
	const rootBuild = readFileSync(
		new URL("../../../app-android/build.gradle.kts", import.meta.url),
		"utf8",
	);
	assert.match(rootBuild, /tasks\.register\("validateDependencyResolution"\)/);
	assert.match(rootBuild, /UnresolvedDependencyResult/);
	assert.match(rootBuild, /resolutionResult\.allDependencies/);
	assert.match(rootBuild, /intentionally does not resolve artifacts/);

	const detect = stepByName(submission, "Detect Gradle submission root");
	const script = runBlock(detect);
	const pluginOnly = script.indexOf(
		'resolution_task=":ForceDependencyResolutionPlugin_resolveAllDependencies"',
	);
	const validated = script.indexOf(
		'resolution_task=":validateDependencyResolution $resolution_task"',
	);
	assert.notEqual(pluginOnly, -1);
	assert.notEqual(validated, -1);
	assert.ok(validated > pluginOnly, "the strict-resolution validator must run before extraction");
	assert.equal(
		inputEntries(runBlock(gradleStep)).find(([key]) => key === "dependency-resolution-task")?.[1],
		"${{ steps.gradle-root.outputs.resolution-task }}",
	);
});

test("pre-scaffold trees skip Gradle rather than submit an empty graph", () => {
	const detect = stepByName(submission, "Detect Gradle submission root");
	const script = runBlock(detect);
	assert.equal(stepScalar(detect, "shell"), "bash");
	assert.match(script, /app-android\/settings\.gradle\.kts/);
	assert.match(script, /echo "scaffold=true"/);
	assert.match(script, /echo "scaffold=false"/);
	assert.match(script, /resolution_task=":ForceDependencyResolutionPlugin_resolveAllDependencies"/);
	assert.match(script, /grep -qF 'tasks\.register\("validateDependencyResolution"\)' app-android\/build\.gradle\.kts/);
	assert.match(script, /resolution_task=":validateDependencyResolution \$resolution_task"/);
	assert.match(script, /elif grep -qF 'LockMode\.STRICT'/);
	assert.match(script, /Strict dependency locking requires validateDependencyResolution/);
	assert.match(script, /echo "resolution-task=\$resolution_task"/);
	assert.doesNotMatch(
		script,
		/\.gradle-empty|mkdir|pre-scaffold-empty/,
		"an absent Gradle ecosystem must not be replaced by synthetic graph data",
	);
	assert.equal(
		stepScalar(gradleStep, "if"),
		"steps.gradle-root.outputs.scaffold == 'true'",
	);
});

test("dependency snapshot regression tests stay dependency-free for the review workflow", () => {
	const packageJson = JSON.parse(
		readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
	);
	const script = packageJson.scripts["test:dependency-snapshots"];
	const testFiles = [...script.matchAll(/github\/ci\/[^\s"]+\.test\.mjs/g)].map(
		(match) => match[0],
	);
	assert.ok(testFiles.includes("github/ci/dependency-gradle-submission.test.mjs"));
	for (const testFile of testFiles) {
		const source = readFileSync(new URL(`../../${testFile}`, import.meta.url), "utf8");
		const externalImports = [
			...source.matchAll(/^import\s+(?:.*?\s+from\s+)?["']([^"']+)["']/gm),
		]
			.map((match) => match[1])
			.filter(
				(specifier) =>
					!specifier.startsWith("node:") &&
					!specifier.startsWith("./") &&
					!specifier.startsWith("../"),
			);
		assert.deepEqual(externalImports, [], `${testFile} must run before devops dependencies are installed`);
	}
});

test("Gradle metadata resolution does not install or mutate the Android SDK", () => {
	assert.ok(
		stepByName(nativeAndroid, "Install Android SDK compile inputs"),
		"the compile lane still owns Android SDK installation",
	);
	assert.equal(
		submission.includes("sdkmanager"),
		false,
		"dependency metadata resolution is not an Android compile lane",
	);
	assert.equal(
		/^      - name: .*Android SDK/m.test(submission),
		false,
		"snapshot jobs must not spend time or mutate runner state for unused SDK packages",
	);

	const orderedNames = [
		"Submit NuGet dependencies",
		"Detect Gradle submission root",
		"Submit Gradle dependencies",
		"Setup Node.js for Gradle snapshot validation",
		"Verify Gradle dependency snapshot content",
	];
	const positions = orderedNames.map((name) =>
		submission.indexOf(`      - name: '${name}'\n`),
	);
	assert.ok(positions.every((position) => position !== -1));
	assert.deepEqual(
		[...positions].sort((left, right) => left - right),
		positions,
	);
});

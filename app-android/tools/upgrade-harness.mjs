#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const toolsDirectory = path.dirname(fileURLToPath(import.meta.url));
const androidRoot = path.resolve(toolsDirectory, "..");
const fixtureRoot = path.join(androidRoot, "app", "src", "test", "resources", "migration");
const apkPath = path.join(androidRoot, "app", "build", "outputs", "apk", "debug", "app-debug.apk");
const debugPackage = "com.tanah.daily929.dev";
const mainActivity = `${debugPackage}/${debugPackage}.MainActivity`;
const probeExtra = "com.tanah.daily929.dev.extra.RUN_LEGACY_MIGRATION_PROBE";
const preferencesRemotePath = "shared_prefs/com.tanah.daily929_preferences.xml";
const bookmarkNamesRemotePath = "files/bookmarked-perek-names.json";
const reportRemotePath = "files/debug-contract-shell/legacy-migration-probe-report.json";
const probeWaitMs = 15_000;
const probePollMs = 100;

const expectedBookmarkNames = Object.freeze({
	2: "מדורת & \"quoted\" <tag>",
	42: "בראשית י א",
});

const scenarios = Object.freeze({
	"current-file-backed": Object.freeze({
		preferencesFixture: "maui-shared-preferences.current.xml",
		bookmarkNamesFixture: "bookmarked-perek-names.current.json",
		expectedState: Object.freeze({
			perekToLoad: 1,
			lastLearntPerek: 42,
			bookmarkedPerakim: [2, 42],
			bookmarkedPerekNames: expectedBookmarkNames,
			bookmarkNamesRequireFileMigration: false,
		}),
	}),
	"legacy-preference-names": Object.freeze({
		preferencesFixture: "maui-shared-preferences.legacy.xml",
		bookmarkNamesFixture: null,
		expectedState: Object.freeze({
			perekToLoad: 1,
			lastLearntPerek: 42,
			bookmarkedPerakim: [2, 42],
			bookmarkedPerekNames: expectedBookmarkNames,
			bookmarkNamesRequireFileMigration: true,
		}),
	}),
	"corrupt-bookmark-names": Object.freeze({
		preferencesFixture: "maui-shared-preferences.legacy.xml",
		bookmarkNamesFixture: "bookmarked-perek-names.corrupt.json",
		expectedState: Object.freeze({
			perekToLoad: 1,
			lastLearntPerek: 42,
			bookmarkedPerakim: [2, 42],
			bookmarkedPerekNames: {},
			bookmarkNamesRequireFileMigration: false,
		}),
	}),
	"malformed-preferences": Object.freeze({
		preferencesFixture: "maui-shared-preferences.malformed.xml",
		bookmarkNamesFixture: null,
		expectedState: Object.freeze({
			perekToLoad: 0,
			lastLearntPerek: null,
			bookmarkedPerakim: [],
			bookmarkedPerekNames: {},
			bookmarkNamesRequireFileMigration: false,
		}),
	}),
});

function usage() {
	return `Usage: node tools/upgrade-harness.mjs [--scenario all|${Object.keys(scenarios).join("|")}] [--serial SERIAL] [--skip-build]

Stages the golden MAUI files into the debug lane's private storage, launches the
debug-only read-only migration probe, and validates its machine-readable report.
Only ${debugPackage} is installed, cleared, or modified.`;
}

function parseArguments(argv) {
	const options = { scenario: "all", serial: null, skipBuild: false, help: false };
	for (let index = 0; index < argv.length; index += 1) {
		const argument = argv[index];
		if (argument === "--help" || argument === "-h") {
			options.help = true;
		} else if (argument === "--scenario") {
			index += 1;
			if (index >= argv.length) throw new Error("--scenario requires a value");
			options.scenario = argv[index];
		} else if (argument === "--serial") {
			index += 1;
			if (index >= argv.length) throw new Error("--serial requires a value");
			options.serial = argv[index];
		} else if (argument === "--skip-build") {
			options.skipBuild = true;
		} else {
			throw new Error(`Unknown argument: ${argument}\n${usage()}`);
		}
	}
	if (options.scenario !== "all" && !(options.scenario in scenarios)) {
		throw new Error(`Unknown scenario: ${options.scenario}\n${usage()}`);
	}
	return options;
}

function runProcess(command, args, options = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, {
			cwd: options.cwd,
			stdio: ["pipe", "pipe", "pipe"],
		});
		const stdout = [];
		const stderr = [];
		child.stdout.on("data", (chunk) => stdout.push(chunk));
		child.stderr.on("data", (chunk) => stderr.push(chunk));
		child.on("error", reject);
		child.on("close", (code) => {
			const result = {
				code: code ?? 1,
				stdout: Buffer.concat(stdout),
				stderr: Buffer.concat(stderr),
			};
			if (code === 0 || options.allowFailure) {
				resolve(result);
			} else {
				const output = Buffer.concat([result.stdout, result.stderr]).toString("utf8").trim();
				reject(new Error(`${command} ${args.join(" ")} failed with exit ${code}\n${output.slice(-4000)}`));
			}
		});
		if (options.input) child.stdin.write(options.input);
		child.stdin.end();
	});
}

function adb(args, options = {}) {
	return runProcess("adb", args, options);
}

function adbOnDevice(serial, args, options = {}) {
	return adb(["-s", serial, ...args], options);
}

async function connectedDevices() {
	const result = await adb(["devices"]);
	return result.stdout
		.toString("utf8")
		.split(/\r?\n/)
		.filter((line) => line.endsWith("\tdevice"))
		.map((line) => line.split("\t")[0]);
}

async function selectDevice(requestedSerial) {
	const devices = await connectedDevices();
	if (requestedSerial) {
		if (!devices.includes(requestedSerial)) {
			throw new Error(`ADB device ${requestedSerial} is not connected. Connected: ${devices.join(", ") || "none"}`);
		}
		return requestedSerial;
	}
	if (devices.length !== 1) {
		throw new Error(`Expected exactly one connected ADB device; found ${devices.length}. Pass --serial.`);
	}
	return devices[0];
}

/**
 * Refuses multi-user devices whose foreground user is not the primary user.
 * `pm clear`, `run-as`, and the report poll all operate on user 0, while
 * `am start` launches in the foreground user — with a secondary user active
 * the harness would wipe primary-profile data and never see the probe report.
 */
async function assertPrimaryForegroundUser(serial) {
	const result = await adbOnDevice(serial, ["shell", "am", "get-current-user"]);
	const foregroundUser = result.stdout.toString("utf8").trim();
	if (foregroundUser !== "0") {
		throw new Error(
			`The upgrade harness clears, stages, and polls only the primary Android user (user 0), ` +
				`but the foreground user on ${serial} is "${foregroundUser}". ` +
				`Switch the device foreground back to the primary user before running the harness.`,
		);
	}
}

/**
 * Resolves the java executable with the same precedence the checked-in wrapper
 * scripts implement: JAVA_HOME first — a set-but-broken JAVA_HOME is a hard
 * error rather than silent confusion — then the PATH.
 */
async function resolveJavaExecutable() {
	const javaHome = process.env.JAVA_HOME?.replace(/^"+|"+$/g, "");
	if (!javaHome) return "java";
	// Anchor a relative JAVA_HOME at the build working directory: the java
	// spawn runs with cwd androidRoot, so resolving against anything else
	// (or leaving the path relative) would point at the wrong installation.
	// An absolute JAVA_HOME is unaffected — path.resolve discards the anchor.
	const executable = path.resolve(androidRoot, javaHome, "bin", process.platform === "win32" ? "java.exe" : "java");
	try {
		await access(executable, process.platform === "win32" ? fsConstants.F_OK : fsConstants.X_OK);
	} catch {
		throw new Error(
			`JAVA_HOME is set to an invalid directory: ${javaHome}\n` +
				"Please set the JAVA_HOME variable in your environment to match the location of your Java installation.",
		);
	}
	return executable;
}

async function buildDebugApk() {
	console.log("Building the debug lane APK");
	// No shell anywhere: the wrapper scripts only resolve java and exec it with
	// constant arguments, so the harness replicates exactly that (verified
	// against gradlew/gradlew.bat — same JVM options, appname marker, and
	// wrapper jar). This also preserves the repository's JAVA_HOME selection,
	// the original review finding. JAVA_OPTS/GRADLE_OPTS are deliberately not
	// passed through: they are shell-tokenized strings and re-parsing them
	// would reintroduce the tokenization hazard this structure removes.
	const javaExecutable = await resolveJavaExecutable();
	await runProcess(
		javaExecutable,
		[
			"-Xmx64m",
			"-Xms64m",
			"-Dorg.gradle.appname=gradlew",
			// `-jar` rather than `-classpath` + main class, and a relative
			// jar path rather than an absolute one: java splits classpath
			// entries at the platform separator — including the entry it
			// derives internally for `-jar` — so an absolute path containing
			// `;` (Windows) or `:` (POSIX) breaks the wrapper's class loading
			// no matter which shape is used (verified empirically: only the
			// relative form survives a separator in the checkout prefix).
			// The spawn pins cwd to androidRoot, so this constant relative
			// path never carries the checkout prefix at all. The jar manifest
			// carries Main-Class: org.gradle.wrapper.GradleWrapperMain, which
			// is how the checked-in wrapper scripts launch it too.
			"-jar",
			"gradle/wrapper/gradle-wrapper.jar",
			"--no-daemon",
			"assembleDebug",
		],
		{ cwd: androidRoot },
	);
}

async function installCleanDebugApp(serial) {
	await access(apkPath);
	const install = await adbOnDevice(serial, ["install", "-r", "--no-incremental", apkPath]);
	const installOutput = install.stdout.toString("utf8") + install.stderr.toString("utf8");
	if (!installOutput.includes("Success")) {
		throw new Error(`Debug APK install did not succeed:\n${installOutput}`);
	}
	const clear = await adbOnDevice(serial, ["shell", "pm", "clear", debugPackage]);
	const clearOutput = clear.stdout.toString("utf8") + clear.stderr.toString("utf8");
	if (!clearOutput.includes("Success")) {
		throw new Error(`Debug package reset did not succeed:\n${clearOutput}`);
	}
}

function remoteShellCommand(command) {
	return `run-as ${debugPackage} sh -c '${command}'`;
}

async function writeRemoteFile(serial, remotePath, bytes) {
	const directory = path.posix.dirname(remotePath);
	const command = remoteShellCommand(`mkdir -p ${directory} && cat > ${remotePath}`);
	await adbOnDevice(serial, ["shell", command], { input: bytes });
	const staged = await readRemoteFile(serial, remotePath);
	if (!staged.equals(bytes)) {
		throw new Error(`Staged bytes differ for ${remotePath}: expected ${bytes.length}, read ${staged.length}`);
	}
}

async function readRemoteFile(serial, remotePath) {
	const result = await adbOnDevice(serial, ["exec-out", "run-as", debugPackage, "cat", remotePath]);
	return result.stdout;
}

async function removeRemoteFiles(serial, remotePaths) {
	await adbOnDevice(serial, ["shell", `run-as ${debugPackage} rm -f ${remotePaths.join(" ")}`]);
}

async function launchProbe(serial) {
	await adbOnDevice(serial, ["shell", "am", "force-stop", debugPackage]);
	const start = await adbOnDevice(serial, [
		"shell",
		"am",
		"start",
		"-n",
		mainActivity,
		"--ez",
		probeExtra,
		"true",
	]);
	const output = start.stdout.toString("utf8") + start.stderr.toString("utf8");
	if (/Error|Exception|does not exist/i.test(output)) {
		throw new Error(`Probe launch failed:\n${output}`);
	}
}

function delay(ms) {
	return new Promise((resolve) => {
		setTimeout(resolve, ms);
	});
}

async function waitForReport(serial) {
	const deadline = Date.now() + probeWaitMs;
	let lastError = "";
	while (Date.now() < deadline) {
		const probe = await adbOnDevice(
			serial,
			["shell", `run-as ${debugPackage} test -f ${reportRemotePath}`],
			{ allowFailure: true },
		);
		if (probe.code === 0) return;
		lastError = probe.stderr.toString("utf8").trim();
		await delay(probePollMs);
	}
	throw new Error(`Timed out waiting for ${reportRemotePath}. ${lastError}`);
}

function validateReport(scenarioName, scenario, report) {
	assert.equal(report.schemaVersion, 1, "report schema version");
	assert.equal(report.probe, "legacy-migration", "report probe name");
	assert.equal(report.applicationId, debugPackage, "report application id");
	assert.equal(report.status, "success", `${scenarioName} probe status: ${report.error ?? "no error detail"}`);
	assert.equal(report.preferencesFile, preferencesRemotePath, "preferences path");
	assert.equal(report.bookmarkNamesFile, bookmarkNamesRemotePath, "bookmark names path");
	assert.equal(report.preferencesFilePresent, true, "staged preferences presence");
	assert.equal(report.bookmarkNamesFilePresent, scenario.bookmarkNamesFixture !== null, "bookmark file presence");
	assert.deepEqual(report.state, scenario.expectedState, `${scenarioName} migrated state`);
}

async function runScenario(serial, scenarioName, scenario) {
	console.log(`Running ${scenarioName}`);
	const preferencesBytes = await readFile(path.join(fixtureRoot, scenario.preferencesFixture));
	const bookmarkBytes = scenario.bookmarkNamesFixture
		? await readFile(path.join(fixtureRoot, scenario.bookmarkNamesFixture))
		: null;
	await installCleanDebugApp(serial);
	await removeRemoteFiles(serial, [bookmarkNamesRemotePath, reportRemotePath]);
	await writeRemoteFile(serial, preferencesRemotePath, preferencesBytes);
	if (bookmarkBytes) {
		await writeRemoteFile(serial, bookmarkNamesRemotePath, bookmarkBytes);
	}
	await launchProbe(serial);
	await waitForReport(serial);
	const reportBytes = await readRemoteFile(serial, reportRemotePath);
	const report = JSON.parse(reportBytes.toString("utf8"));
	validateReport(scenarioName, scenario, report);
	console.log(`PASS ${scenarioName}: ${JSON.stringify(report.state)}`);
}

async function main() {
	const options = parseArguments(process.argv.slice(2));
	if (options.help) {
		console.log(usage());
		return;
	}
	const serial = await selectDevice(options.serial);
	await assertPrimaryForegroundUser(serial);
	if (!options.skipBuild) {
		await buildDebugApk();
	}
	const selected = options.scenario === "all" ? Object.keys(scenarios) : [options.scenario];
	for (const scenarioName of selected) {
		await runScenario(serial, scenarioName, scenarios[scenarioName]);
	}
	await adbOnDevice(serial, ["shell", "am", "force-stop", debugPackage]);
	console.log(`PASS upgrade harness: ${selected.length} scenario(s) on ${serial}`);
}

main().catch((error) => {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
});

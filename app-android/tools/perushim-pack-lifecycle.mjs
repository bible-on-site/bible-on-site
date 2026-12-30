import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

// Self-contained extension-packs AC-2 proof on an API 35 emulator. It builds
// and installs the internal app/test APKs, runs the product-surface lifecycle,
// force-stops the process, and reruns the cold-restart half in a distinct PID.
//   node app-android/tools/perushim-pack-lifecycle.mjs
const pkg = "com.tanah.daily929.dev.internal";
const activity = `${pkg}/com.tanah.daily929.dev.MainActivity`;
const runner = `${pkg}.test/com.tanah.daily929.dev.AnalyticsSuppressingTestRunner`;
const lifecycleClass = "com.tanah.daily929.dev.PerushimPackLifecycleUiAutomatorTest";
const androidRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
const adb = sdk ? path.join(sdk, "platform-tools", "adb") : "adb";
const serial = process.env.ANDROID_SERIAL?.trim();
const adbTarget = serial ? ["-s", serial] : [];

function resultOutput(result) {
	return `${result.stdout}${result.stderr}`.trim();
}

function run(command, args, options = {}) {
	const result = spawnSync(command, args, {
		encoding: "utf8",
		timeout: options.timeout ?? 60_000,
		maxBuffer: 16 * 1024 * 1024,
		...options,
	});
	if (result.error) throw result.error;
	assert.equal(result.status, 0, `${command} ${args.join(" ")} failed:\n${resultOutput(result)}`);
	return result.stdout.trim();
}

function adbShell(args) {
	return run(adb, [...adbTarget, "shell", ...args], { timeout: 60_000 });
}

function gradle(args) {
	const command = process.platform === "win32" ? "cmd.exe" : "./gradlew";
	const commandArgs = process.platform === "win32" ? ["/c", "gradlew.bat", ...args] : args;
	return run(command, commandArgs, {
		cwd: androidRoot,
		timeout: 10 * 60_000,
	});
}

function instrument(method, beforePid) {
	return adbShell([
		"am", "instrument", "-w", "-r",
		"-e", "class", `${lifecycleClass}#${method}`,
		...(beforePid ? ["-e", "perushimBeforePid", beforePid] : []),
		runner,
	]);
}

function assertInstrumentedPass(method, beforePid) {
	const output = instrument(method, beforePid);
	assert.match(output, /^INSTRUMENTATION_STATUS_CODE: 0$/m, output);
	console.log(`${method}: OK`);
}

function pid() {
	const result = spawnSync(adb, [...adbTarget, "shell", "pidof", pkg], {
		encoding: "utf8",
		timeout: 10_000,
	});
	if (result.error) throw result.error;
	return result.status === 0 ? result.stdout.trim() : "";
}

async function waitForProcess() {
	const deadline = Date.now() + 5_000;
	while (Date.now() < deadline) {
		const value = pid();
		if (value) return value;
		await delay(100);
	}
	throw new Error("the target process did not start");
}

async function waitForProcessExit(expectedPid) {
	const deadline = Date.now() + 5_000;
	while (Date.now() < deadline) {
		if (pid() !== expectedPid) return;
		await delay(100);
	}
	throw new Error(`process ${expectedPid} survived force-stop`);
}

async function main() {
	assert.equal(adbShell(["getprop", "ro.build.version.sdk"]), "35", "Use an API 35 emulator");
	console.log("building and installing the internal app/test APKs");
	gradle(["--no-daemon", "--console=plain", "installInternal", "installInternalAndroidTest"]);
	adbShell(["pm", "clear", pkg]);

	assertInstrumentedPass("aInstallUseAndRemove");
	adbShell([
		"am", "start", "-W",
		"-a", "android.intent.action.MAIN",
		"-c", "android.intent.category.LAUNCHER",
		"-n", activity,
	]);
	const installPid = await waitForProcess();

	adbShell(["am", "force-stop", pkg]);
	await waitForProcessExit(installPid);

	assertInstrumentedPass("zAbsentAfterRestartAndReinstall", installPid);
	console.log(
		`perushim_pack_lifecycle: pre_kill_pid=${installPid}; ` +
		"the restarted process rejected PID reuse, the removal tombstone and absent files survived, " +
		"the reader stayed in its download state, and deliberate reinstall repopulated the selector",
	);
}

await main();

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Run on an API 35 test emulator with the internal app (including a recitation
// catalog and pack for perek 310) and its androidTest APK already installed:
//   node app-android/tools/reader-process-death.mjs
const pkg = "com.tanah.daily929.dev.internal";
const activity = `${pkg}/com.tanah.daily929.dev.MainActivity`;
const runner = `${pkg}.test/com.tanah.daily929.dev.AnalyticsSuppressingTestRunner`;
const deviceTest = "com.tanah.daily929.dev.ReaderProcessDeathUiAutomatorTest";
const markerTest = "com.tanah.daily929.dev.AnalyticsSuppressionMarkerTest";
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
const adb = sdk ? path.join(sdk, "platform-tools", "adb") : "adb";

function shell(args, { missingPid = false } = {}) {
	const result = spawnSync(adb, ["shell", ...args], {
		encoding: "utf8",
		timeout: 60_000,
	});
	if (result.error) throw result.error;
	if (missingPid && result.status === 1 && !result.stdout.trim() && !result.stderr.trim()) {
		return "";
	}
	assert.equal(result.status, 0, `adb shell ${args.join(" ")}: ${result.stderr}${result.stdout}`);
	return result.stdout.trim();
}

async function waitFor(description, condition) {
	const deadline = Date.now() + 10_000;
	while (Date.now() < deadline) {
		const value = condition();
		if (value) return value;
		await delay(100);
	}
	throw new Error(`Timed out waiting for ${description}`);
}

function currentTask() {
	const resumed = shell(["dumpsys", "activity", "activities"])
		.split("\n")
		.find((line) => line.includes("topResumedActivity=") && line.includes(`${pkg}/`));
	return resumed?.match(/\bt(\d+)\}/)?.[1];
}

function hasStoppedSnapshot(task) {
	const dump = shell(["dumpsys", "activity", "-a", "activities"]);
	const record = dump.split(/^\s*\* Hist\s+#\d+: /m)
		.find((entry) => entry.split("\n", 1)[0].includes(`${pkg}/`) &&
			entry.split("\n", 1)[0].includes(` t${task}}`));
	return record && /\bmHaveState=true mIcicle=(?!null\b)/.test(record) && /\bstate=STOPPED\b/.test(record);
}

function pid() {
	return shell(["pidof", pkg], { missingPid: true });
}

function probe(phase, before) {
	// Normal instrumentation force-stops its target; attach only to the
	// already-live process, and let instrumentation finish before killing it.
	const output = shell([
		"am", "instrument", "--no-restart", "-w", "-r", "-e", "class", deviceTest,
		"-e", "readerProcessDeathPhase", phase,
		...(before ? ["-e", "readerBefore", before] : []),
		runner,
	]);
	assert.match(output, /^INSTRUMENTATION_STATUS_CODE: 0$/m, output);
	const measurement = output.match(/^INSTRUMENTATION_STATUS: readerMeasurement=(.+)$/m)?.[1];
	const evidence = output.match(/^INSTRUMENTATION_STATUS: readerEvidence=(.+)$/m)?.[1];
	assert.ok(measurement && evidence, output);
	console.log(`${phase}: ${evidence}`);
	return measurement;
}

async function main() {
	assert.equal(shell(["getprop", "ro.build.version.sdk"]), "35", "Use an API 35 emulator");
	const markerProbe = shell(["am", "instrument", "-w", "-r", "-e", "class", markerTest, runner]);
	assert.match(markerProbe, /^INSTRUMENTATION_STATUS_CODE: 0$/m, markerProbe);
	const launcher = ["am", "start", "-W", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER"];
	shell(["am", "force-stop", pkg]);
	shell([...launcher, "-f", "0x10008000", "-n", activity]);
	shell(["am", "start", "-W", "-a", "android.intent.action.VIEW", "-d", "'https://xn--febl3a.com/929/310?pasuk=6'", "-n", activity]);
	const task = await waitFor("the reader task", currentTask);
	const originalPid = pid();
	const before = probe("before");
	assert.equal(before.split(",")[0], originalPid, "Before probe restarted the process");
	shell(["input", "keyevent", "KEYCODE_HOME"]);
	await waitFor("the background reader task to save its activity state", () => hasStoppedSnapshot(task));
	assert.equal(pid(), originalPid, "The reader process exited before am kill");
	shell(["am", "kill", pkg]);
	await waitFor("am kill to remove the background reader process", () => !pid());
	console.log(`task=${task} original PID ${originalPid} is gone after am kill`);

	// Bring the existing launcher task forward without replaying the deep link.
	shell([...launcher, "-f", "0x10200000", "-n", activity]);
	const restoredTask = await waitFor("the restored launcher task", currentTask);
	assert.equal(restoredTask, task, "Android opened a different task");
	const restoredPid = await waitFor("the restored process", pid);
	assert.notEqual(restoredPid, originalPid, "The original process survived");
	assert.equal(probe("after", before).split(",")[0], restoredPid, "After probe restarted the process");
	console.log(`PASS: task=${task} restored in new PID ${restoredPid} with recitation paused`);
}

await main();

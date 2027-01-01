import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

// Self-contained local-reminder AC proof on an API 35 emulator. It builds and
// installs the internal app/test APKs, then crosses real reboot, process-death
// and permission-revocation boundaries:
//   ANDROID_SERIAL=emulator-5554 node app-android/tools/daily-reminder-verification.mjs
const pkg = "com.tanah.daily929.dev.internal";
const activity = `${pkg}/com.tanah.daily929.dev.MainActivity`;
const runner = `${pkg}.test/com.tanah.daily929.dev.AnalyticsSuppressingTestRunner`;
const deviceTest = "com.tanah.daily929.dev.DailyReminderUiAutomatorTest";
const probeTest = `${deviceTest}#probeDailyReminderPhase`;
const markerTest = "com.tanah.daily929.dev.AnalyticsSuppressionMarkerTest";
const deliveryAction = "com.tanah.daily929.action.DELIVER_DAILY_PEREK";
const pendingAlarmsHeading = "  Pending alarms per uid:";
const tapSource = "reminder-tap-check";
const tappedPerekSource = "דברים א";
const windowDumpPath = "/data/local/tmp/bos-daily-reminder-window.xml";
const windowSize = 48;
const BOOT_PLATFORM_GUARD_MS = 300_000;
const BOOT_RECEIVER_RESTORE_GUARD_MS = 35_000;
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
const adb = sdk ? path.join(sdk, "platform-tools", "adb") : "adb";
const serial = process.env.ANDROID_SERIAL?.trim();
const adbTarget = serial ? ["-s", serial] : [];
const androidRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function raw(args, timeout = 60_000) {
	const result = spawnSync(adb, [...adbTarget, ...args], {
		encoding: "utf8",
		timeout,
		maxBuffer: 16 * 1024 * 1024,
	});
	if (result.error) throw result.error;
	return result;
}

function gradle(args) {
	const command = process.platform === "win32" ? "cmd.exe" : "./gradlew";
	const commandArgs = process.platform === "win32" ? ["/c", "gradlew.bat", ...args] : args;
	const result = spawnSync(command, commandArgs, {
		cwd: androidRoot,
		encoding: "utf8",
		timeout: 10 * 60_000,
		maxBuffer: 16 * 1024 * 1024,
	});
	if (result.error) throw result.error;
	assert.equal(result.status, 0, `gradle ${args.join(" ")} failed:\n${result.stdout}${result.stderr}`);
	return result.stdout.trim();
}

function shellOutput(args, timeout = 60_000) {
	return raw(["shell", ...args], timeout);
}

function shell(args, { timeout = 60_000 } = {}) {
	const result = shellOutput(args, timeout);
	assert.equal(result.status, 0, `adb shell ${args.join(" ")}: ${result.stderr}${result.stdout}`);
	return result.stdout.trim();
}

function shellMaybe(args) {
	const result = shellOutput(args);
	return result.status === 0 ? result.stdout.trim() : "";
}

async function waitFor(description, condition, timeoutMs = 15_000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const value = condition();
		if (value) return value;
		await delay(100);
	}
	throw new Error(`Timed out waiting for ${description}`);
}

function pid() {
	return shellMaybe(["pidof", pkg]);
}

function pidList() {
	return pid().split(/\s+/).filter(Boolean);
}

async function ensureAdbRoot() {
	if (shellMaybe(["id"]).startsWith("uid=0")) return;
	const root = raw(["root"], 10_000);
	assert.equal(root.status, 0, `adb root: ${root.stderr}${root.stdout}`);
	raw(["wait-for-device"], 30_000);
	await waitFor("adbd to restart as root", () => shellMaybe(["id"]).startsWith("uid=0"), 30_000);
}

function packageIsTopResumed() {
	return shellMaybe(["dumpsys", "activity", "activities"])
		.split("\n")
		.some((line) => line.includes("topResumedActivity=") && line.includes(`${pkg}/`));
}

function packageStopped() {
	const userState = shellMaybe(["dumpsys", "package", pkg])
		.split("\n")
		.find((line) => line.trim().startsWith("User 0:"));
	return userState?.includes("stopped=true") ?? null;
}

function xmlAttribute(node, name) {
	const prefix = ` ${name}="`;
	const start = node.indexOf(prefix);
	if (start < 0) return "";
	const valueStart = start + prefix.length;
	const end = node.indexOf("\"", valueStart);
	return end < 0 ? "" : node.slice(valueStart, end);
}

function reminderNotificationPoint() {
	const xml = currentWindowXml();
	if (!xml) return null;
	for (const match of xml.matchAll(/<node\b[^>]*>/g)) {
		const node = match[0];
		if (!xmlAttribute(node, "text").includes(tapSource)) continue;
		const bounds = xmlAttribute(node, "bounds").match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/);
		if (!bounds) continue;
		const [, left, top, right, bottom] = bounds.map(Number);
		return { x: Math.floor((left + right) / 2), y: Math.floor((top + bottom) / 2) };
	}
	return null;
}

function currentWindowXml() {
	const dumped = shellMaybe(["uiautomator", "dump", windowDumpPath]);
	return dumped.includes("dumped") ? shellMaybe(["cat", windowDumpPath]) : "";
}

function tappedReaderVisible() {
	const xml = currentWindowXml();
	for (const match of xml.matchAll(/<node\b[^>]*>/g)) {
		const node = match[0];
		if (xmlAttribute(node, "resource-id") === "com.tanah.daily929:id/PerekSource" &&
			xmlAttribute(node, "text") === tappedPerekSource) {
			return true;
		}
	}
	return false;
}

function bootBroadcastFinished() {
	return shellMaybe(["logcat -d -e 'Finished processing BOOT_COMPLETED for u0'"])
		.includes("Finished processing BOOT_COMPLETED for u0");
}

async function waitForBootRestoration() {
	const deadline = Date.now() + BOOT_PLATFORM_GUARD_MS;
	const startedAt = Date.now();
	let broadcastFinished = false;
	let receiverStartedAt = null;
	while (Date.now() < deadline) {
		if (activeDeliveryAlarms() === windowSize) {
			return { durationMs: Date.now() - startedAt };
		}
		if (!receiverStartedAt && pid()) receiverStartedAt = Date.now();
		if (!broadcastFinished && bootBroadcastFinished()) broadcastFinished = true;
		if (broadcastFinished && !receiverStartedAt) {
			throw new Error("BOOT_COMPLETED broadcast processing finished without starting the reminder receiver");
		}
		if (receiverStartedAt && Date.now() - receiverStartedAt > BOOT_RECEIVER_RESTORE_GUARD_MS) {
			throw new Error("The reminder receiver exceeded Android's background broadcast restoration budget");
		}
		await delay(500);
	}
	throw new Error("Timed out waiting for platform BOOT_COMPLETED broadcast processing");
}

function activeDeliveryAlarms() {
	const dump = shellMaybe(["dumpsys", "alarm"]);
	if (!dump) return -1;
	const active = dump.split(pendingAlarmsHeading, 1)[0];
	return active.split(deliveryAction).length - 1;
}

function airplaneMode() {
	return shellMaybe(["settings", "get", "global", "airplane_mode_on"]) === "1";
}

async function setAirplaneMode(enabled) {
	shell(["cmd", "connectivity", "airplane-mode", enabled ? "enable" : "disable"]);
	await waitFor(`airplane mode ${enabled ? "enabled" : "disabled"}`, () => airplaneMode() === enabled);
}

function launch() {
	shell([
		"am", "start", "-W",
		"-a", "android.intent.action.MAIN",
		"-c", "android.intent.category.LAUNCHER",
		"-f", "0x10008000",
		"-n", activity,
	], { timeout: 30_000 });
}

function probe(phase, { noRestart = false, timeout = 90_000 } = {}) {
	const output = shell([
		"am", "instrument",
		...(noRestart ? ["--no-restart"] : []),
		"-w", "-r",
		"-e", "class", probeTest,
		"-e", "dailyReminderPhase", phase,
		runner,
	], { timeout });
	assert.match(output, /^INSTRUMENTATION_STATUS_CODE: 0$/m, output);
	console.log(`${phase}: device probe passed`);
}

async function rebootDevice() {
	const bootId = shell(["cat", "/proc/sys/kernel/random/boot_id"]);
	const reboot = raw(["reboot"], 10_000);
	assert.equal(reboot.status, 0, `adb reboot: ${reboot.stderr}${reboot.stdout}`);
	const nextBoot = await waitFor("the next emulator boot", () => {
		const candidate = shellMaybe(["cat", "/proc/sys/kernel/random/boot_id"]);
		return candidate && candidate !== bootId ? candidate : null;
	}, 120_000);
	await waitFor(
		"the rebooted emulator to complete boot",
		() => shellMaybe(["getprop", "sys.boot_completed"]) === "1",
		120_000,
	);
	return nextBoot;
}

function verifyBlockedDenied() {
	shell(["am", "force-stop", pkg]);
	shell(["pm", "revoke", pkg, "android.permission.POST_NOTIFICATIONS"]);
	shell(["pm", "set-permission-flags", pkg, "android.permission.POST_NOTIFICATIONS", "user-set", "user-fixed"]);
	probe("blocked-denied");
	console.log("blocked-denied: OS denial kept the opt-in off and opened notification settings");
}

async function verifyOfflineWindowAcrossReboot() {
	await setAirplaneMode(true);
	launch();
	probe("offline-arm", { noRestart: true });
	await waitFor("the offline rolling window alarms", () => activeDeliveryAlarms() === windowSize);
	console.log("offline-arm: 48 exact OS alarms armed in airplane mode");
	assert.equal(packageStopped(), false, "the reminder producer was force-stopped before the reboot");

	const bootId = await rebootDevice();
	assert.equal(airplaneMode(), true, "airplane mode did not survive the reboot");
	const restoration = await waitForBootRestoration();
	probe("validate-window", { timeout: 120_000 });
	console.log(`reboot: boot ${bootId} restored exactly 48 offline study-window alarms in ${restoration.durationMs}ms`);
}

async function verifyColdNotificationTap() {
	await ensureAdbRoot();
	launch();
	probe("seed-tap", { noRestart: true });
	const originalPid = await waitFor("the seeded reminder process", pid);
	shell(["input", "keyevent", "KEYCODE_HOME"]);
	await waitFor("the seeded reminder process to leave the foreground", () => !packageIsTopResumed());
	shell(["kill", "-9", originalPid]);
	await waitFor("the reminder producer pid to die", () => !pidList().includes(originalPid));
	shell(["cmd", "statusbar", "expand-notifications"]);
	const tapPoint = await waitFor(
		"the seeded reminder notification row",
		() => reminderNotificationPoint(),
		10_000,
	);
	shell(["input", "tap", String(tapPoint.x), String(tapPoint.y)]);
	const tappedPid = await waitFor(
		"the tapped reminder to relaunch the app in a new process",
		() => pidList().find((candidate) => candidate !== originalPid),
		15_000,
	);
	// Instrumenting a just-created cold activity force-stops it before its deep-link state can be saved.
	// This user-visible assertion therefore stays in the host accessibility tree.
	await waitFor("the tapped reminder to open its perek reader", tappedReaderVisible);
	assert.ok(pidList().includes(tappedPid), "the tapped reminder process did not survive verification");
	console.log(`tap-after-death: notification opened perek 154 in new PID ${tappedPid} (old PID ${originalPid})`);
}

async function verifyPermissionRecovery() {
	launch();
	probe("permission-opt-in", { noRestart: true });
	await waitFor("the initial permission-window alarms", () => activeDeliveryAlarms() === windowSize);
	shell(["pm", "revoke", pkg, "android.permission.POST_NOTIFICATIONS"]);
	shell(["pm", "set-permission-flags", pkg, "android.permission.POST_NOTIFICATIONS", "user-set", "user-fixed"]);
	shell(["am", "force-stop", pkg]);
	await waitFor("force-stop to invalidate the alarms", () => activeDeliveryAlarms() === 0);

	launch();
	await waitFor("the revoked-permission launch process", pid);
	probe("verify-revoked", { noRestart: true });
	shell(["pm", "grant", pkg, "android.permission.POST_NOTIFICATIONS"]);
	shell(["pm", "clear-permission-flags", pkg, "android.permission.POST_NOTIFICATIONS", "user-set", "user-fixed"]);
	probe("verify-restored", { noRestart: true });
	await waitFor("the restored rolling window alarms", () => activeDeliveryAlarms() === windowSize);
	console.log("permission recovery: stored intent survived revocation and re-grant restored exactly 48 alarms");
}

async function main() {
	assert.equal(shell(["getprop", "ro.build.version.sdk"]), "35", "Use an API 35 emulator");
	console.log("building and installing the internal app/test APKs");
	gradle(["--no-daemon", "--console=plain", "installInternal", "installInternalAndroidTest"]);
	const markerProbe = shell(["am", "instrument", "-w", "-r", "-e", "class", markerTest, runner]);
	assert.match(markerProbe, /^INSTRUMENTATION_STATUS_CODE: 0$/m, markerProbe);
	const originalAirplaneMode = airplaneMode();
	shell(["am", "force-stop", pkg]);
	shell(["pm", "clear", pkg]);
	try {
		verifyBlockedDenied();
		await verifyOfflineWindowAcrossReboot();
		await verifyColdNotificationTap();
		await verifyPermissionRecovery();
		console.log("PASS: daily reminders verified across reboot, process death, and permission recovery");
	} finally {
		await setAirplaneMode(originalAirplaneMode);
		shellMaybe(["am", "force-stop", pkg]);
	}
}

await main();

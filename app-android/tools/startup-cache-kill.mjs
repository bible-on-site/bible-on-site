import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Run on an API 35 test emulator with the internal app and its androidTest APK installed:
//   node app-android/tools/startup-cache-kill.mjs
const pkg = "com.tanah.daily929.dev.internal";
const runner = `${pkg}.test/com.tanah.daily929.dev.AnalyticsSuppressingTestRunner`;
const deviceTest = "com.tanah.daily929.dev.StartupCacheKillUiAutomatorTest";
const markerTest = "com.tanah.daily929.dev.AnalyticsSuppressionMarkerTest";
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
const adb = sdk ? path.join(sdk, "platform-tools", "adb") : "adb";

function shell(args, { missingPid = false, timeout = 60_000 } = {}) {
	const result = spawnSync(adb, ["shell", ...args], {
		encoding: "utf8",
		timeout,
	});
	if (result.error) throw result.error;
	if (missingPid && result.status === 1 && !result.stdout.trim() && !result.stderr.trim()) {
		return "";
	}
	assert.equal(result.status, 0, `adb shell ${args.join(" ")}: ${result.stderr}${result.stdout}`);
	return result.stdout.trim();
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
	return shell(["pidof", pkg], { missingPid: true });
}

function instrumentArguments(phase, runId) {
	return [
		"am", "instrument", "-w", "-r", "-e", "class", deviceTest,
		"-e", "startupCachePhase", phase,
		"-e", "startupCacheRun", runId,
		runner,
	];
}

function startSacrificialProbe(runId) {
	const child = spawn(adb, ["shell", ...instrumentArguments("kill", runId)], {
		stdio: ["ignore", "pipe", "pipe"],
	});
	let output = "";
	child.stdout.on("data", (chunk) => {
		output += chunk.toString();
	});
	child.stderr.on("data", (chunk) => {
		output += chunk.toString();
	});
	return { child, output: () => output };
}

function probeAfter(runId) {
	const output = shell(instrumentArguments("after", runId), { timeout: 90_000 });
	assert.match(output, /^INSTRUMENTATION_STATUS_CODE: 0$/m, output);
	const measurement = output.match(/^INSTRUMENTATION_STATUS: startupCacheMeasurement=(.+)$/m)?.[1];
	const evidence = output.match(/^INSTRUMENTATION_STATUS: startupCacheEvidence=(.+)$/m)?.[1];
	assert.ok(measurement && evidence, output);
	return { measurement, evidence };
}

async function main() {
	assert.equal(shell(["getprop", "ro.build.version.sdk"]), "35", "Use an API 35 emulator");
	const markerProbe = shell(["am", "instrument", "-w", "-r", "-e", "class", markerTest, runner]);
	assert.match(markerProbe, /^INSTRUMENTATION_STATUS_CODE: 0$/m, markerProbe);
	const runId = Date.now().toString(36);
	shell(["am", "force-stop", pkg]);
	shell(["pm", "clear", pkg]);

	const sacrificial = startSacrificialProbe(runId);
	try {
		await waitFor(
			"the deterministic replacement starter fetch",
			() => sacrificial.output().includes("INSTRUMENTATION_STATUS: startupCacheKill=fetch-started"),
		).catch((error) => {
			throw new Error(
				`${error.message}
Sacrificial instrumentation output:
${sacrificial.output().slice(-5000)}`,
			);
		});
		await waitFor("the self-killed startup refresh process", () => !pid(), 20_000);
	} finally {
		if (sacrificial.child.exitCode === null && !sacrificial.child.killed) {
			sacrificial.child.kill();
		}
	}
	const watcherLog = shell(["logcat", "-d", "-s", "StartupCacheKill"]);
	const observed = watcherLog
		.split("\n")
		.find((line) => line.includes(`STARTUP_CACHE_TEMP_OBSERVED run=${runId}`));
	assert.ok(observed?.includes("name=.atomic-text-"), watcherLog);
	console.log(`kill: ${observed}`);

	const after = probeAfter(runId);
	assert.equal(Number(after.measurement.split(",")[5]), 0, after.evidence);
	console.log(`after: ${after.evidence}`);
	shell(["am", "force-stop", pkg]);
	console.log(`PASS: startup cache stayed complete across process kill; unchanged revision skipped the full payload (${runId})`);
}

await main();

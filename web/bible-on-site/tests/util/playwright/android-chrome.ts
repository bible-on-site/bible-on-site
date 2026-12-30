import { get as httpGet } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import type { AndroidAdb } from "./android-adb";

const CHROME_COMMAND_LINE_PATH = "/data/local/tmp/chrome-command-line";
const CHROME_COMMAND_LINE =
	"chrome --disable-fre --no-default-browser-check --no-first-run --no-restore-state --enable-features=NotificationPermissionVariant:permission_request_max_count/0 --disable-features=Translate";
const PROCESS_EXIT_DEADLINE_MS = 5000;
const PROCESS_EXIT_POLL_MS = 100;
const DEVTOOLS_READY_DEADLINE_MS = 60_000;
const DEVTOOLS_READY_POLL_MS = 100;

async function readChromePid(adb: AndroidAdb) {
	return (await adb.shell("pidof com.android.chrome; echo")).trim();
}

async function waitForChromeProcessExit(adb: AndroidAdb) {
	const deadline = Date.now() + PROCESS_EXIT_DEADLINE_MS;
	for (;;) {
		if (!(await readChromePid(adb))) return;
		if (Date.now() >= deadline) {
			throw new Error("Android Chrome did not exit after force-stop");
		}
		await delay(PROCESS_EXIT_POLL_MS);
	}
}

/** Stop the test-owned browser and prove its renderers are gone before reuse. */
export async function stopAndroidChrome(adb: AndroidAdb) {
	await adb.shell("am", "force-stop", "com.android.chrome");
	await waitForChromeProcessExit(adb);
}

/**
 * Configure Chrome as a debug app and launch its main activity. The launcher
 * returns after Activity Manager accepts the intent; callers that need a
 * ready browser must wait for DevTools HTTP explicitly.
 */
export async function launchConfiguredAndroidChrome(adb: AndroidAdb) {
	const [configuredCommandLine, debugApp] = await Promise.all([
		adb.shell(
			`if [ -f ${CHROME_COMMAND_LINE_PATH} ]; then cat ${CHROME_COMMAND_LINE_PATH}; fi`,
		),
		adb.shell("settings", "get", "global", "debug_app"),
	]);
	const alreadyConfigured =
		configuredCommandLine.trim() === CHROME_COMMAND_LINE &&
		debugApp.trim() === "com.android.chrome";
	// A freshly booted emulator can still have its display asleep; dismissing the
	// keyguard alone does not wake it, and Chrome may never reach interactive
	// startup or expose its DevTools socket in that state.
	await adb.shell("input", "keyevent", "KEYCODE_WAKEUP");
	if (alreadyConfigured) {
		await adb.shell("wm", "dismiss-keyguard");
	} else {
		// set-debug-app can kill Chrome asynchronously. Force-stop only after the
		// persistent state is written, then prove the old process is gone before
		// launching; otherwise the start intent can be delivered to the dying task.
		await adb.shell(
			`wm dismiss-keyguard && am set-debug-app --persistent com.android.chrome && echo "${CHROME_COMMAND_LINE}" > ${CHROME_COMMAND_LINE_PATH} && chmod 755 ${CHROME_COMMAND_LINE_PATH}`,
		);
		await stopAndroidChrome(adb);
	}
	// A dataless start only brings an existing task forward. Cold launches use
	// about:blank so Chrome does not first render the thumbnail-heavy NTP.
	const coldLaunch = !alreadyConfigured || !(await readChromePid(adb));
	const startArgs = [
		"am",
		"start",
		"-n",
		"com.android.chrome/com.google.android.apps.chrome.Main",
	];
	if (coldLaunch) startArgs.push("-d", "about:blank");
	await adb.shell(...startArgs);
}

async function readDevtoolsVersion(port: number) {
	return await new Promise<void>((resolve, reject) => {
		const request = httpGet(
			{
				hostname: "127.0.0.1",
				port,
				path: "/json/version",
			},
			(response) => {
				response.resume();
				response.on("error", reject);
				response.on("end", () => {
					const status = response.statusCode ?? 0;
					if (status >= 200 && status < 300) {
						resolve();
						return;
					}
					reject(new Error(`HTTP ${status}`));
				});
			},
		);
		request.on("error", reject);
	});
}

/** Wait until Android Chrome accepts DevTools HTTP, not merely until its process exists. */
export async function waitForAndroidChromeDevTools(
	port: number,
	deadlineMs = DEVTOOLS_READY_DEADLINE_MS,
) {
	const deadline = Date.now() + deadlineMs;
	let lastError: unknown;
	for (;;) {
		try {
			await readDevtoolsVersion(port);
			return;
		} catch (error) {
			lastError = error;
		}
		if (Date.now() >= deadline) {
			const detail =
				lastError instanceof Error ? lastError.message : String(lastError);
			throw new Error(
				`Android Chrome DevTools did not become ready on port ${port}: ${detail}`,
			);
		}
		await delay(DEVTOOLS_READY_POLL_MS);
	}
}

/** Reserve an adb-owned host port for Chrome CDP, avoiding get-port's external race. */
export async function forwardAndroidChromeDevTools(adb: AndroidAdb) {
	const output = await adb.run(
		"forward",
		"tcp:0",
		"localabstract:chrome_devtools_remote",
	);
	const port = Number.parseInt(output.trim(), 10);
	if (!Number.isInteger(port) || port <= 0 || port > 65535) {
		throw new Error(
			`adb forward tcp:0 did not report a valid port: ${output.trim()}`,
		);
	}
	return { port, forwardArg: `tcp:${port}` };
}

import type { AndroidAdb } from "../../util/playwright/android-adb";
import {
	forwardAndroidChromeDevTools,
	launchConfiguredAndroidChrome,
	waitForAndroidChromeDevTools,
} from "../../util/playwright/android-chrome";

function fakeAdb({
	commandLine,
	debugApp,
	pids,
}: {
	commandLine: string;
	debugApp: string;
	pids: string[];
}) {
	const calls: string[] = [];
	const adb: AndroidAdb = {
		serial: "emulator-test",
		run: async () => "",
		shell: async (...args) => {
			const command = args.join(" ");
			calls.push(command);
			if (command.includes("cat /data/local/tmp/chrome-command-line")) {
				return commandLine;
			}
			if (command === "settings get global debug_app") return debugApp;
			if (command === "pidof com.android.chrome; echo") {
				return pids.shift() ?? "";
			}
			return "";
		},
		inputShown: async () => false,
		captureScreenshot: async () => {},
		deviceDescription: async () => ({}),
	};
	return { adb, calls };
}

describe("launchConfiguredAndroidChrome", () => {
	it("reuses exact Chrome state without killing the running process", async () => {
		const commandLine =
			"chrome --disable-fre --no-default-browser-check --no-first-run --no-restore-state --enable-features=NotificationPermissionVariant:permission_request_max_count/0 --disable-features=Translate";
		const { adb, calls } = fakeAdb({
			commandLine,
			debugApp: "com.android.chrome",
			pids: ["123"],
		});

		await launchConfiguredAndroidChrome(adb);

		expect(calls.join("\n")).not.toContain("set-debug-app");
		expect(calls.join("\n")).not.toContain("force-stop");
		expect(calls.at(-1)).toBe(
			"am start -n com.android.chrome/com.google.android.apps.chrome.Main",
		);
	});

	it("waits for the old process before a cold configured launch", async () => {
		const { adb, calls } = fakeAdb({
			commandLine: "",
			debugApp: "com.android.chrome",
			pids: ["123", ""],
		});

		await launchConfiguredAndroidChrome(adb);

		const writeIndex = calls.findIndex((call) =>
			call.includes("chmod 755 /data/local/tmp/chrome-command-line"),
		);
		const forceIndex = calls.indexOf("am force-stop com.android.chrome");
		const startIndex = calls.findIndex((call) => call.startsWith("am start "));
		expect(writeIndex).toBeGreaterThanOrEqual(0);
		expect(forceIndex).toBeGreaterThan(writeIndex);
		expect(startIndex).toBeGreaterThan(forceIndex);
		expect(calls.at(-1)).toBe(
			"am start -n com.android.chrome/com.google.android.apps.chrome.Main -d about:blank",
		);
	});
});

describe("forwardAndroidChromeDevTools", () => {
	it("uses the host port owned by adb", async () => {
		const { adb } = fakeAdb({ commandLine: "", debugApp: "", pids: [] });
		const calls: string[] = [];
		adb.run = async (...args) => {
			calls.push(args.join(" "));
			return "58935\n";
		};

		await expect(forwardAndroidChromeDevTools(adb)).resolves.toEqual({
			port: 58935,
			forwardArg: "tcp:58935",
		});
		expect(calls).toEqual([
			"forward tcp:0 localabstract:chrome_devtools_remote",
		]);
	});

	it("rejects output without a valid adb-assigned port", async () => {
		const { adb } = fakeAdb({ commandLine: "", debugApp: "", pids: [] });
		adb.run = async () => "error: cannot bind listener";

		await expect(forwardAndroidChromeDevTools(adb)).rejects.toThrow(
			"did not report a valid port",
		);
	});
});

describe("waitForAndroidChromeDevTools", () => {
	const originalFetch = globalThis.fetch as typeof fetch | undefined;

	afterEach(() => {
		if (originalFetch) {
			globalThis.fetch = originalFetch;
		} else {
			Reflect.deleteProperty(globalThis, "fetch");
		}
	});

	it("returns once the DevTools HTTP endpoint accepts", async () => {
		const fetchMock = jest.fn(
			async () => ({ ok: true, text: async () => "ok" }) as Response,
		);
		globalThis.fetch = fetchMock as unknown as typeof fetch;

		await expect(
			waitForAndroidChromeDevTools(49152, 100),
		).resolves.toBeUndefined();
		expect(fetchMock).toHaveBeenCalledWith(
			"http://127.0.0.1:49152/json/version",
		);
	});

	it("fails with the last connection error after the deadline", async () => {
		globalThis.fetch = jest.fn(async () => {
			throw new Error("refused");
		}) as unknown as typeof fetch;

		await expect(waitForAndroidChromeDevTools(49152, 0)).rejects.toThrow(
			"Android Chrome DevTools did not become ready on port 49152: refused",
		);
	});
});

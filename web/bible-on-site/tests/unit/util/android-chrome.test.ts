import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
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
		inputRotation: async () => 0,
		deviceStates: async () => [{ id: 0, name: "DEFAULT" }],
		deviceState: async () => ({ id: 0, name: "DEFAULT" }),
		packageTask: async () => ({ taskId: 1, mode: "fullscreen" }),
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
		expect(calls.indexOf("input keyevent KEYCODE_WAKEUP")).toBeLessThan(
			calls.findIndex((call) => call.startsWith("am start ")),
		);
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
	async function closeServer(server: Server) {
		server.closeAllConnections();
		await new Promise<void>((resolve, reject) => {
			server.close((error) => (error ? reject(error) : resolve()));
		});
	}

	async function listen(server: Server) {
		await new Promise<void>((resolve) => {
			server.listen(0, "127.0.0.1", resolve);
		});
		return (server.address() as AddressInfo).port;
	}

	it("returns once the DevTools HTTP endpoint accepts", async () => {
		const paths: string[] = [];
		const server = createServer((request, response) => {
			paths.push(request.url ?? "");
			response.end("{}");
		});
		const port = await listen(server);
		try {
			await expect(
				waitForAndroidChromeDevTools(port, 100),
			).resolves.toBeUndefined();
			expect(paths).toEqual(["/json/version"]);
		} finally {
			await closeServer(server);
		}
	});

	it("fails with the last connection error after the deadline", async () => {
		const server = createServer();
		const port = await listen(server);
		await closeServer(server);

		await expect(waitForAndroidChromeDevTools(port, 0)).rejects.toThrow(
			`Android Chrome DevTools did not become ready on port ${port}:`,
		);
	});

	it("fails with the last HTTP status after the deadline", async () => {
		const server = createServer((_request, response) => {
			response.statusCode = 503;
			response.end();
		});
		const port = await listen(server);
		try {
			await expect(waitForAndroidChromeDevTools(port, 0)).rejects.toThrow(
				`Android Chrome DevTools did not become ready on port ${port}: HTTP 503`,
			);
		} finally {
			await closeServer(server);
		}
	});
});

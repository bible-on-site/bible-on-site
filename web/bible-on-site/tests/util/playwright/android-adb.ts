import { execFile } from "node:child_process";

export interface AndroidAdb {
	serial: string;
	run: (...args: string[]) => Promise<string>;
	shell: (...args: string[]) => Promise<string>;
	inputShown: () => Promise<boolean>;
	uiNodeCenter: (text: string) => Promise<{ x: number; y: number } | null>;
	captureScreenshot: (devicePath: string, hostPath: string) => Promise<void>;
	deviceDescription: () => Promise<Record<string, string>>;
}

function execFileText(file: string, args: string[]) {
	return new Promise<string>((resolve, reject) => {
		execFile(
			file,
			args,
			{ encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
			(error, stdout, stderr) => {
				if (error) {
					reject(
						new Error(
							`${file} ${args.join(" ")} failed: ${error.message}\n${stderr}`,
						),
					);
					return;
				}
				resolve(stdout);
			},
		);
	});
}

/** Parse the platform IME visibility bit from `dumpsys input_method`. */
export function parseInputShown(dumpsys: string) {
	const match = dumpsys.match(/^\s*mInputShown=(true|false)\s*$/m);
	if (!match) {
		throw new Error("dumpsys input_method did not report mInputShown");
	}
	return match[1] === "true";
}

function decodeXmlEntities(value: string) {
	return value
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&amp;/g, "&");
}

/** Locate a clickable exact-text node in a uiautomator XML dump. */
export function findUiNodeCenter(xml: string, text: string) {
	for (const node of xml.matchAll(/<node\b[^>]*>/g)) {
		const attributes = Object.fromEntries(
			[...node[0].matchAll(/([\w:-]+)="([^"]*)"/g)].map((attribute) => [
				attribute[1],
				decodeXmlEntities(attribute[2]),
			]),
		) as Record<string, string>;
		if (
			(attributes.text !== text && attributes["content-desc"] !== text) ||
			attributes.clickable !== "true"
		) {
			continue;
		}
		const bounds = attributes.bounds?.match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/);
		if (!bounds) continue;
		const [, left, top, right, bottom] = bounds.map(Number);
		return {
			x: Math.round((left + right) / 2),
			y: Math.round((top + bottom) / 2),
		};
	}
	return null;
}

/** Small typed adb wrapper; every device mutation stays visible at call sites. */
export function createAndroidAdb({
	serial,
	executable = "adb",
}: {
	serial: string;
	executable?: string;
}): AndroidAdb {
	const run = async (...args: string[]) =>
		execFileText(executable, ["-s", serial, ...args]);
	const shell = async (...args: string[]) => run("shell", ...args);
	const uiNodeCenter = async (text: string) => {
		// uiautomator can report success without replacing the destination while
		// a window transition is in flight. A unique path makes a failed dump
		// fail loudly instead of re-reading a stale hierarchy.
		const devicePath = `/sdcard/bos-android-osk-window-${process.pid}-${Date.now()}.xml`;
		try {
			await shell("uiautomator", "dump", devicePath);
			const xml = await shell("cat", devicePath);
			return findUiNodeCenter(xml, text);
		} finally {
			await shell("rm", "-f", devicePath);
		}
	};
	return {
		serial,
		run,
		shell,
		inputShown: async () =>
			parseInputShown(await shell("dumpsys", "input_method")),
		uiNodeCenter,
		captureScreenshot: async (devicePath, hostPath) => {
			await shell("screencap", "-p", devicePath);
			await run("pull", devicePath, hostPath);
			await shell("rm", devicePath);
		},
		deviceDescription: async () => ({
			android: (await shell("getprop", "ro.build.version.release")).trim(),
			model: (await shell("getprop", "ro.product.model")).trim(),
			device: (await shell("getprop", "ro.product.device")).trim(),
			inputMethod: (
				await shell("settings", "get", "secure", "default_input_method")
			).trim(),
		}),
	};
}

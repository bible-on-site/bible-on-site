import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";

export interface AndroidAdb {
	serial: string;
	run: (...args: string[]) => Promise<string>;
	shell: (...args: string[]) => Promise<string>;
	inputShown: () => Promise<boolean>;
	captureScreenshot: (hostPath: string) => Promise<void>;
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

function execFileBinary(file: string, args: string[]) {
	return new Promise<Buffer>((resolve, reject) => {
		execFile(
			file,
			args,
			{ encoding: "buffer", maxBuffer: 16 * 1024 * 1024 },
			(error, stdout, stderr) => {
				if (error) {
					reject(
						new Error(
							`${file} ${args.join(" ")} failed: ${error.message}\n${stderr.toString("utf8")}`,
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
	return {
		serial,
		run,
		shell,
		inputShown: async () =>
			parseInputShown(await shell("dumpsys", "input_method")),
		captureScreenshot: async (hostPath) => {
			// exec-out streams the frame in one adb process. The shell-write/pull/rm
			// path costs several seconds per capture on a large tablet emulator.
			await writeFile(
				hostPath,
				await execFileBinary(executable, [
					"-s",
					serial,
					"exec-out",
					"screencap",
					"-p",
				]),
			);
		},
		deviceDescription: async () => {
			const [android, model, device, inputMethod] = await Promise.all([
				shell("getprop", "ro.build.version.release"),
				shell("getprop", "ro.product.model"),
				shell("getprop", "ro.product.device"),
				shell("settings", "get", "secure", "default_input_method"),
			]);
			return {
				android: android.trim(),
				model: model.trim(),
				device: device.trim(),
				inputMethod: inputMethod.trim(),
			};
		},
	};
}

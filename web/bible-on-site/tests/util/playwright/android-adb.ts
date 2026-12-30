import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";

export interface AndroidDeviceState {
	id: number;
	name: string;
}

export interface AndroidPackageTask {
	taskId: number;
	mode: string;
}

export interface AndroidAdb {
	serial: string;
	run: (...args: string[]) => Promise<string>;
	shell: (...args: string[]) => Promise<string>;
	inputShown: () => Promise<boolean>;
	inputRotation: () => Promise<number>;
	deviceStates: () => Promise<AndroidDeviceState[]>;
	deviceState: () => Promise<AndroidDeviceState>;
	packageTask: (packageName: string) => Promise<AndroidPackageTask>;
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

/** Parse the active display rotation (0-3) from `dumpsys input`. */
export function parseInputRotation(dumpsys: string) {
	const viewport = dumpsys.match(
		/Viewport INTERNAL:\s*displayId=0,[^\n]*\borientation=(\d)\b[^\n]*\bisActive=\[1\]/,
	);
	const surface = dumpsys.match(/SurfaceOrientation:\s*(\d)\b/);
	const value = viewport?.[1] ?? surface?.[1];
	if (!value) {
		throw new Error("dumpsys input did not report the active display rotation");
	}
	const rotation = Number.parseInt(value, 10);
	if (rotation < 0 || rotation > 3) {
		throw new Error(`dumpsys input reported invalid display rotation ${value}`);
	}
	return rotation;
}

/** Parse the physical display id of the active internal viewport from `dumpsys input`. */
export function parseActiveDisplayId(dumpsys: string) {
	const viewport = dumpsys.match(
		/Viewport INTERNAL:[^\n]*\buniqueId=local:(\d+)\b[^\n]*\bisActive=\[1\]/,
	);
	if (!viewport) {
		throw new Error("dumpsys input did not report an active internal display");
	}
	return viewport[1];
}

/** Parse named states from `cmd device_state print-states`. */
export function parseDeviceStates(output: string): AndroidDeviceState[] {
	const states = [
		...output.matchAll(/DeviceState\{identifier=(\d+),\s*name='([^']+)'/g),
	].map((match) => ({
		id: Number.parseInt(match[1], 10),
		name: match[2],
	}));
	if (states.length === 0) {
		throw new Error(
			"cmd device_state print-states did not report named states",
		);
	}
	return states;
}

/** Parse the committed state from `cmd device_state state`. */
export function parseDeviceState(output: string): AndroidDeviceState {
	const committed = output.match(
		/Committed state:\s*DeviceState\{identifier=(\d+),\s*name='([^']+)'/,
	);
	if (committed) {
		return {
			id: Number.parseInt(committed[1], 10),
			name: committed[2],
		};
	}
	const legacy = output.match(/^\s*Device state:\s*(\d+)\s*$/m);
	if (legacy) {
		return { id: Number.parseInt(legacy[1], 10), name: "UNKNOWN" };
	}
	throw new Error("cmd device_state state did not report the committed state");
}

/** Parse a package's foreground task id and windowing mode from `dumpsys activity activities`. */
export function parsePackageTask(
	dumpsys: string,
	packageName: string,
): AndroidPackageTask {
	// Ordered string scans rather than one dynamic regex: the package name is
	// data, and the Codacy non-literal-RegExp rule exists because data in a
	// pattern is a ReDoS vector even when escaped.
	for (const line of dumpsys.split("\n")) {
		const taskMark = line.indexOf("* Task{");
		if (taskMark === -1) continue;
		const taskIdMatch = /#(\d+)\b/.exec(line.slice(taskMark));
		if (!taskIdMatch) continue;
		const idEnd = taskMark + taskIdMatch.index + taskIdMatch[0].length;
		const pkgIndex = line.indexOf(packageName, idEnd);
		if (pkgIndex === -1) continue;
		const after = line[pkgIndex + packageName.length];
		if (after !== undefined && !/[\s./]/.test(after)) continue;
		if (!/\b(?:A=\d+:|I=)$/.test(line.slice(0, pkgIndex))) continue;
		const modeMatch = /\bmode=([a-z-]+)\b/.exec(line.slice(pkgIndex));
		if (!modeMatch) continue;
		return {
			taskId: Number.parseInt(taskIdMatch[1], 10),
			mode: modeMatch[1],
		};
	}
	throw new Error(`dumpsys activity did not report a task for ${packageName}`);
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
		inputRotation: async () =>
			parseInputRotation(await shell("dumpsys", "input")),
		deviceStates: async () =>
			parseDeviceStates(await shell("cmd", "device_state", "print-states")),
		deviceState: async () =>
			parseDeviceState(await shell("cmd", "device_state", "state")),
		packageTask: async (packageName) =>
			parsePackageTask(
				await shell("dumpsys", "activity", "activities"),
				packageName,
			),
		captureScreenshot: async (hostPath) => {
			// Foldables keep inactive built-in displays registered. Select the active
			// physical display explicitly: without -d, screencap writes its multiple
			// display warning into the stdout stream before the PNG bytes.
			const displayId = parseActiveDisplayId(await shell("dumpsys", "input"));
			// exec-out streams the frame in one adb process. The shell-write/pull/rm
			// path costs several seconds per capture on a large tablet emulator.
			const png = await execFileBinary(executable, [
				"-s",
				serial,
				"exec-out",
				"screencap",
				"-d",
				displayId,
				"-p",
			]);
			const pngMagic = Buffer.from([
				0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
			]);
			if (!png.subarray(0, pngMagic.length).equals(pngMagic)) {
				throw new Error("adb screencap did not return a PNG image");
			}
			await writeFile(hostPath, png);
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

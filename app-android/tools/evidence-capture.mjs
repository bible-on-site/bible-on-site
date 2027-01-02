import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Captures before/after UX evidence frames for pull requests.
//
//   node app-android/tools/evidence-capture.mjs --apk build/outputs/apk/internal/app-internal.apk --out /tmp/ux-evidence --tag after
//
// Hard-won machine-sharing lessons encoded here:
// - The product UI lives in the *internal* build type. The debug variant is a
//   contract-probe shell without the product surfaces; captures against it
//   fail with home never appearing.
// - `adb install -r` can report success without actually replacing a divergent
//   build. This tool uninstalls first, then verifies the package and its
//   launcher activity resolve before spending any capture time.
// - Other agent lanes share this machine's emulators. Before every frame the
//   tool re-verifies the package still exists; a mid-run disappearance fails
//   fast with an interference diagnostic instead of producing launcher
//   screenshots mislabeled as evidence.
// - Surfaces are reached by relaunching cold and tapping forward only. Never
//   press BACK to "return home": over-pressing exits the app and every later
//   frame captures the launcher.
// - Keep the whole sequence short. The interference window is the runtime, so
//   waits are bounded polling loops, not fixed sleeps.

export const DEFAULT_PACKAGE = "com.tanah.daily929.dev.internal";
export const DEFAULT_ACTIVITY = "com.tanah.daily929.dev.MainActivity";

// Ordered capture plan. Each surface relaunches cold, dismisses any cold-start
// picker, taps forward through `steps` (automation ids, scrolling up
// to `scrolls` times while the target is below the fold), waits for `marker`,
// then captures.
export const SURFACE_PLAN = Object.freeze([
	{ name: "home", steps: [], marker: "HomeScrollView" },
	{
		name: "settings-overview",
		steps: [{ target: "HomePreferences", scrolls: 0 }],
		marker: "SettingsOverview",
	},
	{
		name: "settings-perek",
		steps: [
			{ target: "HomePreferences", scrolls: 0 },
			{ target: "SettingsPerekRow", scrolls: 2 },
		],
		marker: "PerekPreferencesContentColumn",
	},
	{
		name: "moadim",
		steps: [{ target: "HomeMoadim", scrolls: 5 }],
		marker: "MoedRow",
	},
	{
		name: "calendar",
		steps: [{ target: "HomeCalendar", scrolls: 5 }],
		marker: "CalendarContentColumn",
	},
	{
		name: "parasha",
		steps: [{ target: "HomeParasha", scrolls: 5 }],
		marker: "ParashaListScreen",
	},
	{
		name: "picker",
		steps: [{ target: "HomeIndex", scrolls: 5 }],
		marker: "PerekPickerGroupList",
	},
	{
		name: "parasha-reader",
		steps: [
			{ target: "HomeParasha", scrolls: 5 },
			{ target: "ParashaRow", scrolls: 0, waitMs: 15_000 },
		],
		marker: "ParashaReaderScreen",
	},
	{
		name: "tiqqun-rollers",
		steps: [
			{ target: "HomeParasha", scrolls: 5 },
			{ target: "ParashaRow", scrolls: 0, waitMs: 15_000 },
			{ target: "ParashaScrollChip", scrolls: 0, waitMs: 10_000 },
			{ target: "TiqqunCasingRollersChip", scrolls: 0, waitMs: 15_000 },
		],
		marker: "TiqqunParchment",
	},
	{
		name: "tiqqun-tik",
		steps: [
			{ target: "HomeParasha", scrolls: 5 },
			{ target: "ParashaRow", scrolls: 0, waitMs: 15_000 },
			{ target: "ParashaScrollChip", scrolls: 0, waitMs: 10_000 },
			{ target: "TiqqunCasingTikChip", scrolls: 0, waitMs: 15_000 },
		],
		marker: "TiqqunParchment",
	},
	{
		name: "tiqqun-noach-open",
		steps: [
			{ target: "HomeParasha", scrolls: 5 },
			{ target: "ParashaRow", occurrence: 1, scrolls: 0, waitMs: 15_000 },
			{ target: "ParashaScrollChip", scrolls: 0, waitMs: 10_000 },
		],
		marker: "TiqqunParchment",
	},
	{
		name: "tiqqun-noach-peek",
		steps: [
			{ target: "HomeParasha", scrolls: 5 },
			{ target: "ParashaRow", occurrence: 1, scrolls: 0, waitMs: 15_000 },
			{ target: "ParashaScrollChip", scrolls: 0, waitMs: 10_000 },
			{ target: "TiqqunRow-6-31", scrolls: 0, waitMs: 15_000 },
		],
		marker: "TiqqunParchment",
	},
	{
		name: "tiqqun-bereshit-haftarah",
		steps: [
			{ target: "HomeParasha", scrolls: 5 },
			{ target: "ParashaRow", occurrence: 0, scrolls: 0, waitMs: 15_000 },
			{ target: "ParashaScrollChip", scrolls: 0, waitMs: 10_000 },
			{ swipeUp: 3 },
		],
		marker: "TiqqunParchment",
	},
	{
		name: "tiqqun-bereshit-haftarah-ashkenazi",
		steps: [
			{ target: "HomeParasha", scrolls: 5 },
			{ target: "ParashaRow", occurrence: 0, scrolls: 0, waitMs: 15_000 },
			{ target: "ParashaScrollChip", scrolls: 0, waitMs: 10_000 },
			{ swipeUp: 3 },
			{ target: "TiqqunHaftarahVariant-haftara-ashkenazi", scrolls: 0, waitMs: 15_000 },
		],
		marker: "TiqqunHaftarahParchment",
	},
	{
		name: "tiqqun-special-simchat-torah",
		steps: [
			{ target: "HomeParasha", scrolls: 5 },
			{ target: "SpecialDayRow-שמחת-תורה", scrolls: 8 },
			{ swipeDown: 4 },
		],
		marker: "TiqqunScrolls",
	},
	{
		name: "tiqqun-special-simchat-torah-stacked",
		steps: [
			{ target: "HomeParasha", scrolls: 5 },
			{ target: "SpecialDayRow-שמחת-תורה", scrolls: 8 },
			{ swipeDown: 4 },
			{ target: "TiqqunScrollTitle-torah-1", scrolls: 5 },
		],
		marker: "TiqqunScrolls",
	},
	{
		name: "parasha-special-days",
		steps: [
			{ target: "HomeParasha", scrolls: 5 },
			{ swipeUp: 4 },
			{ swipeUp: 4 },
		],
		marker: "ParashaListScreen",
	},
]);

export function parseArgs(argv) {
	const args = { tag: "capture", serial: "emulator-5558", pkg: DEFAULT_PACKAGE, activity: DEFAULT_ACTIVITY };
	const rest = [...argv];
	while (rest.length) {
		const flag = rest.shift();
		const value = rest.shift();
		assert.ok(value && !value.startsWith("--"), `${flag} requires a value`);
		switch (flag) {
			case "--apk": args.apk = value; break;
			case "--out": args.out = value; break;
			case "--tag": args.tag = value; break;
			case "--serial": args.serial = value; break;
			case "--package": args.pkg = value; break;
			case "--activity": args.activity = value; break;
			case "--surfaces": args.surfaces = value.split(",").map((item) => item.trim()).filter(Boolean); break;
			case "--adb-server-port": args.adbServerPort = value; break;
			default: assert.fail(`unknown flag ${flag}`);
		}
	}
	assert.ok(args.apk, "--apk is required");
	assert.ok(args.out, "--out is required");
	assert.ok(/^[a-z0-9-]+$/i.test(args.tag), `--tag must be filename-safe, got ${args.tag}`);
	return args;
}

export function planSurfaces(surfaceNames) {
	if (!surfaceNames) return [...SURFACE_PLAN];
	const known = new Map(SURFACE_PLAN.map((surface) => [surface.name, surface]));
	for (const name of surfaceNames) {
		assert.ok(known.has(name), `unknown surface ${name}; known: ${[...known.keys()].join(", ")}`);
	}
	return surfaceNames.map((name) => known.get(name));
}

export function captureFileName(tag, surfaceName) {
	const index = SURFACE_PLAN.findIndex((surface) => surface.name === surfaceName) + 1;
	return `${tag}-${String(index).padStart(2, "0")}-${surfaceName}.png`;
}

/** Finds the occurrence-th node carrying an automation resource id in a uiautomator XML dump. */
export function findNodeBounds(xml, resId, pkg, occurrence = 0) {
	const needles = [
		`resource-id="com.tanah.daily929:id/${resId}"`,
		`resource-id="${pkg}:id/${resId}"`,
	];
	for (const needle of needles) {
		let searchFrom = 0;
		for (let index = 0; ; index += 1) {
			const at = xml.indexOf(needle, searchFrom);
			if (at === -1) break;
			if (index === occurrence) {
				const tail = xml.slice(at, at + 2_000);
				const bounds = tail.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
				if (bounds) return bounds.slice(1).map(Number);
			}
			searchFrom = at + needle.length;
		}
	}
	return null;
}

/** Cold-start recovery control visible in one UI hierarchy, picker first because it blocks home. */
export function coldStartRecovery(xml, pkg) {
	const cancel = findNodeBounds(xml, "PerekPickerCancel", pkg);
	if (cancel) return { id: "PerekPickerCancel", bounds: cancel };
	const home = findNodeBounds(xml, "TopBarHomeButton", pkg);
	if (home) return { id: "TopBarHomeButton", bounds: home };
	return null;
}

export function classifyInterference({ packagePresent, activityResolves }) {
	if (!packagePresent) {
		return "interference: the package vanished mid-capture — another actor is sharing this device; rerun on a dedicated emulator serial";
	}
	if (!activityResolves) {
		return "interference: the package is installed but its launcher activity no longer resolves — a partial install/remove is in progress";
	}
	return null;
}

function adbCommand(args) {
	const sdk = process.env.ANDROID_HOME
		|| process.env.ANDROID_SDK_ROOT
		|| path.join(process.env.LOCALAPPDATA || "", "Android", "Sdk");
	const adb = path.join(sdk, "platform-tools", "adb.exe");
	const prefix = args.adbServerPort ? ["-P", args.adbServerPort] : [];
	return { adb, prefix };
}

export function createDevice(args, exec = spawnSync) {
	const { adb, prefix } = adbCommand(args);

	function run(deviceArgs, { timeout = 30_000, allowFailure = false } = {}) {
		const result = exec(adb, [...prefix, "-s", args.serial, ...deviceArgs], { encoding: "utf8", timeout });
		if (result.error) throw result.error;
		if (!allowFailure && result.status !== 0) {
			throw new Error(`adb ${deviceArgs.join(" ")} failed: ${result.stderr}${result.stdout}`);
		}
		return (result.stdout || "").trim();
	}

	async function waitFor(description, condition, timeoutMs) {
		const deadline = Date.now() + timeoutMs;
		while (Date.now() < deadline) {
			const value = condition();
			if (value) return value;
			await delay(500);
		}
		throw new Error(`timed out waiting for ${description}`);
	}

	function packagePresent() {
		return run(["shell", "pm", "list", "packages", args.pkg], { allowFailure: true }).includes(`package:${args.pkg}`);
	}

	function activityResolves() {
		return !run(
			["shell", "cmd", "package", "resolve-activity", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", args.pkg],
			{ allowFailure: true },
		).includes("No activity found");
	}

	function assertNoInterference() {
		const problem = classifyInterference({ packagePresent: packagePresent(), activityResolves: activityResolves() });
		if (problem) throw new Error(problem);
	}

	function dumpXml(target) {
		run(["shell", "uiautomator", "dump", "/sdcard/evidence-ui.xml"], { allowFailure: true });
		run(["pull", "/sdcard/evidence-ui.xml", target], { allowFailure: true });
		try {
			return fs.readFileSync(target, "utf8");
		} catch {
			return "";
		}
	}

	function nodeBounds(xml, resId, occurrence = 0) {
		return findNodeBounds(xml, resId, args.pkg, occurrence);
	}

	function tap(center) {
		run(["shell", "input", "tap", String(Math.round(center[0])), String(Math.round(center[1]))]);
	}

	function swipeUp(width, height) {
		const x = Math.round(width / 2);
		run(["shell", "input", "swipe", String(x), String(Math.round(height * 0.66)), String(x), String(Math.round(height * 0.3)), "350"]);
	}

	function swipeDown(width, height) {
		const x = Math.round(width / 2);
		run(["shell", "input", "swipe", String(x), String(Math.round(height * 0.3)), String(x), String(Math.round(height * 0.66)), "350"]);
	}

	function screenSize() {
		const output = run(["shell", "wm", "size"], { allowFailure: true });
		const match = output.match(/(\d+)x(\d+)\s*$/);
		return match ? { width: Number(match[1]), height: Number(match[2]) } : { width: 1080, height: 2400 };
	}

	// uiautomator reports nodes that are only partially on screen. Tapping a
	// center below this band lands in the gesture-navigation area and is
	// swallowed instead of reaching the tile.
	function centerTappable(center, height) {
		return center[1] > height * 0.1 && center[1] < height * 0.85;
	}

	function assertDeviceReady() {
		const booted = run(["shell", "getprop", "sys.boot_completed"], { allowFailure: true }).replace(/\r/g, "");
		assert.equal(booted, "1", `device ${args.serial} has not finished booting (sys.boot_completed=${JSON.stringify(booted)}) — capture would hang or misframe; pick a healthy booted serial`);
		const pmProbe = run(["shell", "pm", "list", "packages"], { timeout: 15_000, allowFailure: true });
		assert.ok(!pmProbe.includes("Can't find service"), `device ${args.serial} package manager is down — the emulator is wedged; pick a healthy serial`);
	}

	function installFresh() {
		assertDeviceReady();
		run(["uninstall", args.pkg], { allowFailure: true, timeout: 60_000 });
		const installResult = exec(adb, [...prefix, "-s", args.serial, "install", args.apk], { encoding: "utf8", timeout: 600_000 });
		const output = `${installResult.stdout || ""}${installResult.stderr || ""}`;
		assert.ok(output.includes("Success"), `apk install failed: ${output.trim()}`);
		assertNoInterference();
	}

	async function relaunch() {
		run(["shell", "am", "force-stop", args.pkg]);
		run(["shell", "am", "start", "-W", "-n", `${args.pkg}/${args.activity}`], { timeout: 60_000, allowFailure: true });
	}

	async function captureSurface(surface, outDir, uiXmlPath) {
		await relaunch();
		const xmlLive = () => dumpXml(uiXmlPath);
		// Cold starts can open the picker over home. Dismiss it so every
		// surface — including the picker itself — is reached by tapping forward.
		await waitFor("home or a blocking picker", () => {
			const xml = xmlLive();
			if (xml.includes("HomeScrollView")) return xml;
			// Cold starts can restore a reader instead of home. Use its explicit
			// home control rather than BACK, whose needed count depends on the
			// restored route and can exit to the launcher.
			const recovery = coldStartRecovery(xml, args.pkg);
			if (recovery) {
				tap([
					(recovery.bounds[0] + recovery.bounds[2]) / 2,
					(recovery.bounds[1] + recovery.bounds[3]) / 2,
				]);
			}
			return false;
		}, 45_000);
		const screen = screenSize();
		for (const step of surface.steps) {
			if (step.swipeUp || step.swipeDown) {
				const swipes = step.swipeUp ?? step.swipeDown;
				const swipe = step.swipeUp ? swipeUp : swipeDown;
				for (let index = 0; index < swipes; index += 1) {
					swipe(screen.width, screen.height);
					await delay(600);
				}
				continue;
			}
			const occurrence = step.occurrence ?? 0;
			if (step.waitMs) {
				await waitFor(
					`${step.target} to render`,
					() => nodeBounds(xmlLive(), step.target, occurrence),
					step.waitMs,
				);
			}
			let tapped = false;
			for (let attempt = 0; attempt <= step.scrolls && !tapped; attempt += 1) {
				const xml = xmlLive();
				const target = nodeBounds(xml, step.target, occurrence);
				const center = target ? [(target[0] + target[2]) / 2, (target[1] + target[3]) / 2] : null;
				if (center && centerTappable(center, screen.height)) {
					tap(center);
					tapped = true;
				} else if (attempt < step.scrolls) {
					swipeUp(screen.width, screen.height);
					await delay(600);
				}
			}
			if (!tapped) throw new Error(`navigation target ${step.target} not found for surface ${surface.name}`);
			await delay(1_200);
		}
		await waitFor(`${surface.name} marker ${surface.marker}`, () => {
			const xml = xmlLive();
			return xml.includes(surface.marker) || xml.includes(`/${surface.marker}`);
		}, 12_000);
		assertNoInterference();
		const remote = "/sdcard/evidence-cap.png";
		run(["shell", "screencap", "-p", remote]);
		const file = path.join(outDir, captureFileName(args.tag, surface.name));
		run(["pull", remote, file]);
		const size = fs.existsSync(file) ? fs.statSync(file).size : 0;
		assert.ok(size > 20_000, `${file} looks empty (${size} bytes) — the frame is probably not the app`);
		return { surface: surface.name, file, bytes: size };
	}

	return { installFresh, captureSurface, assertNoInterference };
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	assert.ok(fs.existsSync(args.apk), `apk not found: ${args.apk}`);
	fs.mkdirSync(args.out, { recursive: true });
	const device = createDevice(args);
	device.installFresh();
	const uiXmlPath = path.join(args.out, ".ui-dump.xml");
	const manifest = [];
	for (const surface of planSurfaces(args.surfaces)) {
		const frame = await device.captureSurface(surface, args.out, uiXmlPath);
		manifest.push(frame);
		console.log(`captured ${path.basename(frame.file)} (${frame.bytes} bytes)`);
	}
	fs.rmSync(uiXmlPath, { force: true });
	fs.writeFileSync(path.join(args.out, `${args.tag}-manifest.json`), `${JSON.stringify(manifest, null, "\t")}\n`);
	console.log(`done: ${manifest.length} frames in ${args.out}`);
}

if (import.meta.main) {
	main().catch((error) => {
		console.error(error.message);
		process.exit(1);
	});
}

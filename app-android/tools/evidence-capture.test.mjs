import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	captureFileName,
	coldStartRecovery,
	classifyInterference,
	findNodeBounds,
	parseArgs,
	planSurfaces,
	SURFACE_PLAN,
} from "./evidence-capture.mjs";

const toolsDirectory = path.dirname(fileURLToPath(import.meta.url));
const mainSourcesRoot = path.join(toolsDirectory, "..", "app", "src", "main");
const parashaDivision = JSON.parse(
	fs.readFileSync(
		path.join(toolsDirectory, "..", "..", "web", "bible-on-site", "src", "data", "parasha", "parasha-division.json"),
		"utf8",
	),
);
const specialDaySlugs = new Set(parashaDivision.occasions.map((occasion) => occasion.slug));

test("parseArgs requires apk and out", () => {
	assert.throws(() => parseArgs([]), /--apk is required/);
	assert.throws(() => parseArgs(["--apk", "a.apk"]), /--out is required/);
	const args = parseArgs(["--apk", "a.apk", "--out", "dir"]);
	assert.equal(args.apk, "a.apk");
	assert.equal(args.out, "dir");
	assert.equal(args.tag, "capture");
	assert.equal(args.serial, "emulator-5558");
});

test("parseArgs rejects unknown flags and missing values", () => {
	assert.throws(() => parseArgs(["--apk", "a.apk", "--out", "dir", "--bogus", "x"]), /unknown flag/);
	assert.throws(() => parseArgs(["--apk"]), /requires a value/);
});

test("parseArgs rejects filename-unsafe tags", () => {
	assert.throws(() => parseArgs(["--apk", "a", "--out", "b", "--tag", "../evil"]), /filename-safe/);
	assert.equal(parseArgs(["--apk", "a", "--out", "b", "--tag", "before-2"]).tag, "before-2");
});

test("parseArgs splits the surface selection", () => {
	const args = parseArgs(["--apk", "a", "--out", "b", "--surfaces", "home, picker"]);
	assert.deepEqual(args.surfaces, ["home", "picker"]);
});

test("planSurfaces defaults to the full ordered plan", () => {
	assert.deepEqual(planSurfaces(undefined), [...SURFACE_PLAN]);
	assert.equal(planSurfaces(undefined).length, 17);
});

test("planSurfaces preserves the requested order and validates names", () => {
	const plan = planSurfaces(["picker", "home"]);
	assert.deepEqual(plan.map((surface) => surface.name), ["picker", "home"]);
	assert.throws(() => planSurfaces(["launcher"]), /unknown surface launcher/);
});

test("captureFileName numbers frames in plan order", () => {
	assert.equal(captureFileName("after", "home"), "after-01-home.png");
	assert.equal(captureFileName("before", "picker"), "before-07-picker.png");
	assert.equal(captureFileName("after", "settings-perek"), "after-03-settings-perek.png");
	assert.equal(captureFileName("after", "parasha-reader"), "after-08-parasha-reader.png");
	assert.equal(captureFileName("after", "tiqqun-rollers"), "after-09-tiqqun-rollers.png");
	assert.equal(captureFileName("after", "tiqqun-tik"), "after-10-tiqqun-tik.png");
	assert.equal(captureFileName("after", "tiqqun-noach-open"), "after-11-tiqqun-noach-open.png");
	assert.equal(captureFileName("after", "tiqqun-noach-peek"), "after-12-tiqqun-noach-peek.png");
	assert.equal(captureFileName("after", "tiqqun-bereshit-haftarah"), "after-13-tiqqun-bereshit-haftarah.png");
	assert.equal(
		captureFileName("after", "tiqqun-bereshit-haftarah-ashkenazi"),
		"after-14-tiqqun-bereshit-haftarah-ashkenazi.png",
	);
	assert.equal(captureFileName("after", "tiqqun-special-simchat-torah"), "after-15-tiqqun-special-simchat-torah.png");
	assert.equal(
		captureFileName("after", "tiqqun-special-simchat-torah-stacked"),
		"after-16-tiqqun-special-simchat-torah-stacked.png",
	);
	assert.equal(captureFileName("after", "parasha-special-days"), "after-17-parasha-special-days.png");
});

test("findNodeBounds selects repeated resource ids by occurrence", () => {
	const xml = [
		'<node resource-id="com.tanah.daily929:id/ParashaRow" bounds="[0,10][100,60]"/>',
		'<node resource-id="com.tanah.daily929:id/ParashaRow" bounds="[0,70][100,120]"/>',
	].join("");

	assert.deepEqual(findNodeBounds(xml, "ParashaRow", "example.pkg"), [0, 10, 100, 60]);
	assert.deepEqual(findNodeBounds(xml, "ParashaRow", "example.pkg", 1), [0, 70, 100, 120]);
	assert.equal(findNodeBounds(xml, "ParashaRow", "example.pkg", 2), null);
});

test("coldStartRecovery prefers a blocking picker over home", () => {
	const xml = [
		'<node resource-id="example.pkg:id/TopBarHomeButton" bounds="[900,20][1000,90]"/>',
		'<node resource-id="example.pkg:id/PerekPickerCancel" bounds="[20,100][200,170]"/>',
	].join("");

	assert.deepEqual(coldStartRecovery(xml, "example.pkg"), { id: "PerekPickerCancel", bounds: [20, 100, 200, 170] });
});

test("coldStartRecovery uses the explicit home control of a restored reader", () => {
	const xml = [
		'<node resource-id="com.tanah.daily929:id/SpecialDayReaderScreen" bounds="[0,0][1080,2400]"/>',
		'<node resource-id="com.tanah.daily929:id/TopBarHomeButton" bounds="[900,20][1000,90]"/>',
	].join("");

	assert.deepEqual(coldStartRecovery(xml, "example.pkg"), { id: "TopBarHomeButton", bounds: [900, 20, 1000, 90] });
	assert.equal(coldStartRecovery('<node resource-id="example.pkg:id/Launcher" bounds="[0,0][1,1]"/>', "example.pkg"), null);
});

test("every plan surface declares a marker and bounded scrolls", () => {
	for (const surface of SURFACE_PLAN) {
		assert.ok(surface.name.length > 0);
		assert.ok(surface.marker.length > 0, `${surface.name} has no marker`);
		for (const step of surface.steps) {
			if (step.swipeUp || step.swipeDown) {
				assert.ok((step.swipeUp ?? step.swipeDown) <= 5, `${surface.name} swipes unbounded`);
				continue;
			}
			assert.ok(step.target.length > 0);
			assert.ok(step.scrolls <= 8, `${surface.name}/${step.target} scrolls unbounded`);
			if (step.waitMs !== undefined) assert.ok(step.waitMs <= 15_000, `${surface.name}/${step.target} waits unbounded`);
		}
	}
});

test("no surface marker is one of its own navigation targets", () => {
	// Tapping a row navigates away, so waiting for the tapped id afterwards can
	// never succeed — the marker must identify the destination screen.
	for (const surface of SURFACE_PLAN) {
		for (const step of surface.steps) {
			if (!step.target) continue;
			assert.notEqual(surface.marker, step.target, `${surface.name} waits for the row it taps away from`);
		}
	}
});

test("every plan automation id exists in the app main sources", () => {
	const kotlinFiles = [];
	(function walk(directory) {
		for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
			const full = path.join(directory, entry.name);
			if (entry.isDirectory()) walk(full);
			else if (entry.name.endsWith(".kt")) kotlinFiles.push(full);
		}
	})(mainSourcesRoot);
	assert.ok(kotlinFiles.length > 50, "source scan sanity — expected many app kotlin files");
	const corpus = kotlinFiles.map((file) => fs.readFileSync(file, "utf8")).join("\n");
	for (const surface of SURFACE_PLAN) {
		const ids = [surface.marker, ...surface.steps.map((step) => step.target).filter(Boolean)];
		for (const id of ids) {
			if (/^TiqqunRow-\d+-\d+$/.test(id)) {
				assert.ok(corpus.includes('"TiqqunRow"'), `${surface.name} references row id ${id} but rows have no automation ids`);
			} else if (id.startsWith("TiqqunHaftarahVariant-")) {
				assert.ok(corpus.includes('"TiqqunHaftarahVariant-'), `${surface.name} references variant id ${id} but variants have no automation ids`);
			} else if (id.startsWith("TiqqunScrollTitle-")) {
				assert.ok(corpus.includes('"TiqqunScrollTitle-'), `${surface.name} references scroll-title id ${id} but titles have no automation ids`);
			} else if (id.startsWith("SpecialDayRow-")) {
				assert.ok(corpus.includes('"SpecialDayRow-'), `${surface.name} references special-day id ${id} but rows have no automation ids`);
				assert.ok(specialDaySlugs.has(id.slice("SpecialDayRow-".length)), `${surface.name} references unknown special-day slug ${id}`);
			} else {
				assert.ok(corpus.includes(`"${id}"`), `${surface.name} references automation id ${id} which does not exist in app main sources`);
			}
		}
	}
});

test("classifyInterference explains a vanished package as device sharing", () => {
	const message = classifyInterference({ packagePresent: false, activityResolves: false });
	assert.match(message, /interference/);
	assert.match(message, /another actor is sharing this device/);
});

test("classifyInterference flags a partial install state", () => {
	const message = classifyInterference({ packagePresent: true, activityResolves: false });
	assert.match(message, /launcher activity no longer resolves/);
});

test("classifyInterference passes a healthy package", () => {
	assert.equal(classifyInterference({ packagePresent: true, activityResolves: true }), null);
});

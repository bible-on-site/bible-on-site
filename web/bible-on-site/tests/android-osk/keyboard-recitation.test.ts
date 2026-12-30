import { writeFile } from "node:fs/promises";
import type { Browser, CDPSession, Page, TestInfo } from "@playwright/test";
import {
	type AndroidAdb,
	createAndroidAdb,
} from "../util/playwright/android-adb";
import { stopAndroidChrome } from "../util/playwright/android-chrome";
import {
	connectToAndroidChrome,
	dismissKeyboard,
	playbackProbe,
	resetPlaybackProbe,
	tapCenter,
} from "../util/playwright/android-osk-harness";
import { TABLET_MIN_WIDTH } from "../../src/hooks/useIsWideEnough";
import { expect, test } from "../util/playwright/test-fixture";

const PEREK_ID = 829;

type ViewportSnapshot = {
	innerWidth: number;
	innerHeight: number;
	visualViewportWidth: number;
	visualViewportHeight: number;
	visualViewportScale: number;
	screenWidth: number;
	screenHeight: number;
	devicePixelRatio: number;
	visibilityState: DocumentVisibilityState;
	clientWidth: number;
	clientHeight: number;
	readerOverlayHeight: number | null;
	viewportMeta: string | null;
};

async function viewportSnapshot(page: Page): Promise<ViewportSnapshot> {
	return await page.evaluate(() => {
		const overlay = document.querySelector<HTMLElement>(
			'[class*="seferOverlay"]',
		);
		return {
			innerWidth: window.innerWidth,
			innerHeight: window.innerHeight,
			visualViewportWidth: window.visualViewport?.width ?? -1,
			visualViewportHeight: window.visualViewport?.height ?? -1,
			visualViewportScale: window.visualViewport?.scale ?? -1,
			screenWidth: window.screen.width,
			screenHeight: window.screen.height,
			devicePixelRatio: window.devicePixelRatio,
			visibilityState: document.visibilityState,
			clientWidth: document.documentElement.clientWidth,
			clientHeight: document.documentElement.clientHeight,
			readerOverlayHeight: overlay
				? Math.round(overlay.getBoundingClientRect().height)
				: null,
			viewportMeta:
				document
					.querySelector('meta[name="viewport"]')
					?.getAttribute("content") ?? null,
		};
	});
}

async function physicalDisplaySize(adb: AndroidAdb) {
	return (await adb.shell("wm", "size")).trim();
}

function expectViewportContract(snapshot: ViewportSnapshot) {
	expect(snapshot.viewportMeta).toMatch(/interactive-widget=resizes-content/);
	expect(
		Math.abs(snapshot.visualViewportHeight - snapshot.innerHeight),
	).toBeLessThanOrEqual(1);
	expect(
		Math.abs(snapshot.clientHeight - snapshot.innerHeight),
	).toBeLessThanOrEqual(1);
}

function viewportHeightsSettled(snapshot: ViewportSnapshot) {
	return (
		Math.abs(snapshot.visualViewportHeight - snapshot.innerHeight) <= 1 &&
		Math.abs(snapshot.clientHeight - snapshot.innerHeight) <= 1
	);
}

async function waitForViewportContract(page: Page) {
	await expect
		.poll(async () => viewportHeightsSettled(await viewportSnapshot(page)))
		.toBe(true);
	const snapshot = await viewportSnapshot(page);
	expectViewportContract(snapshot);
	return snapshot;
}

async function expectPlaybackAdvances(page: Page) {
	const before = await playbackProbe(page);
	expect(before.starts).toBe(1);
	expect(before.positionSeconds).toBeGreaterThan(0);
	await expect
		.poll(async () => (await playbackProbe(page)).positionSeconds)
		.toBeGreaterThan(before.positionSeconds + 0.1);
	const after = await playbackProbe(page);
	expect(after.starts).toBe(1);
	return after;
}

async function attachDeviceScreenshot(
	adb: AndroidAdb,
	testInfo: TestInfo,
	name: string,
) {
	const hostPath = testInfo.outputPath(`${name}.png`);
	await adb.captureScreenshot(hostPath);
	await testInfo.attach(name, { path: hostPath, contentType: "image/png" });
}

async function attachEvidence(
	testInfo: TestInfo,
	name: string,
	evidence: Record<string, unknown>,
) {
	const evidencePath = testInfo.outputPath(name);
	await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);
	await testInfo.attach(name, {
		path: evidencePath,
		contentType: "application/json",
	});
}

let harnessAdb: AndroidAdb | undefined;
let harnessBrowser: Browser | undefined;
let harnessSearchPage: Page | undefined;
let harnessPickerPage: Page | undefined;
let harnessReaderPage: Page | undefined;
let harnessSearchCdp: CDPSession | undefined;
let harnessPickerCdp: CDPSession | undefined;
let harnessReaderCdp: CDPSession | undefined;
let harnessDevice: Record<string, string> | undefined;
let harnessFixtureOrigin: string | undefined;

test.beforeAll(async () => {
	const serial = process.env.ANDROID_SERIAL;
	if (!serial) {
		throw new Error(
			"Set ANDROID_SERIAL to the online Android emulator/device serial before running test:android-osk",
		);
	}
	const cdpPort = Number.parseInt(process.env.ANDROID_OSK_CDP_PORT ?? "", 10);
	const fixtureOrigin = process.env.ANDROID_OSK_FIXTURE_ORIGIN;
	const deviceJson = process.env.ANDROID_OSK_DEVICE_JSON;
	if (!Number.isInteger(cdpPort) || !fixtureOrigin || !deviceJson) {
		throw new Error("Android OSK global harness setup did not complete");
	}
	harnessAdb = createAndroidAdb({
		serial,
		executable: process.env.ANDROID_ADB ?? "adb",
	});
	const { browser, context } = await connectToAndroidChrome(cdpPort);
	harnessBrowser = browser;
	const pages = context.pages();
	const searchPage = pages.find((page) =>
		page.url().startsWith(`${fixtureOrigin}/search`),
	);
	const pickerPage = pages.find(
		(page) => page.url() === `${fixtureOrigin}/929/${PEREK_ID}`,
	);
	const readerPage = pages.find(
		(page) =>
			page !== pickerPage &&
			page.url().startsWith(`${fixtureOrigin}/929/${PEREK_ID}?`),
	);
	if (!searchPage || !pickerPage || !readerPage) {
		throw new Error(
			`Android Chrome did not expose the prepared harness tabs: ${pages.map((page) => page.url()).join(", ")}`,
		);
	}
	harnessSearchPage = searchPage;
	harnessPickerPage = pickerPage;
	harnessReaderPage = readerPage;
	const [searchCdp, pickerCdp, readerCdp] = await Promise.all([
		searchPage.context().newCDPSession(searchPage),
		pickerPage.context().newCDPSession(pickerPage),
		readerPage.context().newCDPSession(readerPage),
	]);
	harnessSearchCdp = searchCdp;
	harnessPickerCdp = pickerCdp;
	harnessReaderCdp = readerCdp;
	harnessDevice = JSON.parse(deviceJson) as Record<string, string>;
	harnessFixtureOrigin = fixtureOrigin;
});

test.afterAll(async () => {
	try {
		try {
			// browser.close() only disconnects the CDP client on Android Chrome.
			if (harnessBrowser) await harnessBrowser.close();
		} finally {
			// Chrome 124 acknowledges Target.closeTarget without closing Android
			// tabs. Stop the test-owned browser so playback renderers cannot leak
			// into the next local run.
			if (harnessAdb) await stopAndroidChrome(harnessAdb);
		}
	} finally {
		harnessBrowser = undefined;
		harnessSearchPage = undefined;
		harnessPickerPage = undefined;
		harnessReaderPage = undefined;
		harnessSearchCdp = undefined;
		harnessPickerCdp = undefined;
		harnessReaderCdp = undefined;
	}
});

function requireAndroidOskHarness() {
	const serial = process.env.ANDROID_SERIAL;
	if (!serial) {
		throw new Error(
			"Set ANDROID_SERIAL to the online Android emulator/device serial before running test:android-osk",
		);
	}
	const adb = harnessAdb;
	const searchTab = harnessSearchPage;
	const pickerTab = harnessPickerPage;
	const readerTab = harnessReaderPage;
	const searchCdp = harnessSearchCdp;
	const pickerCdp = harnessPickerCdp;
	const readerCdp = harnessReaderCdp;
	const device = harnessDevice;
	const fixtureOrigin = harnessFixtureOrigin;
	if (
		!adb ||
		!searchTab ||
		!pickerTab ||
		!readerTab ||
		!searchCdp ||
		!pickerCdp ||
		!readerCdp ||
		!device ||
		!fixtureOrigin
	) {
		throw new Error("Android OSK harness setup did not complete");
	}
	return {
		serial,
		adb,
		searchTab,
		pickerTab,
		readerTab,
		searchCdp,
		pickerCdp,
		readerCdp,
		device,
		fixtureOrigin,
	};
}

function harnessEvidence(
	serial: string,
	device: Record<string, string>,
	fixtureOrigin: string,
	boundary = "Real Android Chrome receives CDP touch input; assertions additionally require the platform IME bit mInputShown, so desktop viewport emulation cannot satisfy this test.",
) {
	return {
		device,
		serial,
		fixtureOrigin,
		boundary,
	};
}

async function setUserRotation(adb: AndroidAdb, page: Page, rotation: number) {
	await adb.shell(
		"settings",
		"put",
		"system",
		"user_rotation",
		String(rotation),
	);
	await Promise.all([
		expect.poll(async () => await adb.inputRotation()).toBe(rotation),
		expect
			// Android rotation constants count quarter-turns, while the web API's
			// clockwise/counter-clockwise sign has changed across Chrome versions.
			// Both rotation directions share the same rendered aspect, which is the
			// contract these tests need; the exact bit is verified through adb above.
			.poll(async () => {
				const angle = await page.evaluate(
					() => screen.orientation?.angle ?? -1,
				);
				return (rotation % 2 === 0 ? [0, 180] : [90, 270]).includes(angle);
			})
			.toBe(true),
	]);
}

async function waitForViewportOrientation(
	page: Page,
	orientation: "portrait" | "landscape",
) {
	await expect
		.poll(async () => {
			const snapshot = await viewportSnapshot(page);
			return snapshot.innerWidth <= snapshot.innerHeight
				? "portrait"
				: "landscape";
		})
		.toBe(orientation);
	return await waitForViewportContract(page);
}

/** Rotation zero is portrait on phones and landscape on tablets; derive the pair from the device. */
async function aspectRotations(adb: AndroidAdb, page: Page) {
	await setUserRotation(adb, page, 0);
	const zero = await viewportSnapshot(page);
	if (zero.innerWidth === zero.innerHeight) {
		throw new Error("Cannot derive rotation aspects on a square viewport");
	}
	return zero.innerWidth > zero.innerHeight
		? { landscape: 0, portrait: 1 }
		: { landscape: 1, portrait: 0 };
}

async function readRotationSettings(adb: AndroidAdb) {
	const [accelerometerRotation, userRotation] = await Promise.all([
		adb.shell("settings", "get", "system", "accelerometer_rotation"),
		adb.shell("settings", "get", "system", "user_rotation"),
	]);
	return {
		accelerometerRotation: accelerometerRotation.trim(),
		userRotation: userRotation.trim(),
	};
}

async function restoreRotationSettings(
	adb: AndroidAdb,
	settings: { accelerometerRotation: string; userRotation: string },
) {
	await adb.shell(
		"settings",
		"put",
		"system",
		"user_rotation",
		settings.userRotation,
	);
	await adb.shell(
		"settings",
		"put",
		"system",
		"accelerometer_rotation",
		settings.accelerometerRotation,
	);
}

async function exitChromeSplitScreenIfNeeded(adb: AndroidAdb, taskId: number) {
	if ((await adb.packageTask("com.android.chrome")).mode !== "multi-window") {
		return;
	}
	await adb.shell(
		"dumpsys",
		"activity",
		"service",
		"SystemUIService",
		"WMShell",
		"splitscreen",
		"exitSplitScreen",
		String(taskId),
	);
	await expect
		.poll(async () => (await adb.packageTask("com.android.chrome")).mode)
		.toBe("fullscreen");
}

function chapterPlaybackControls(page: Page) {
	const reader = page.locator(
		'.he-book .page.current-page[data-page-semantic-name="י"]',
	);
	return {
		reader,
		play: reader.locator("[data-chapter-play]"),
	};
}

/**
 * Establish one measured playback session. Resetting the probe here does not
 * weaken the transition assertion: any restart after this point increments
 * `starts` beyond one and fails the probe.
 */
async function startFreshChapterPlayback(page: Page, cdp: CDPSession) {
	const { reader, play } = chapterPlaybackControls(page);
	await expect(play).toBeVisible();
	if ((await play.getAttribute("aria-label")) === "השהיית ההקראה") {
		await tapCenter(cdp, play);
		await expect(play).not.toHaveAttribute("aria-label", "השהיית ההקראה");
	}
	await resetPlaybackProbe(page);
	await tapCenter(cdp, play);
	await expect(play).toHaveAttribute("aria-label", "השהיית ההקראה");
	await expect
		.poll(async () => (await playbackProbe(page)).positionSeconds)
		.toBeGreaterThan(0);
	return { reader, play };
}

async function pauseChapterPlaybackIfPlaying(page: Page, cdp: CDPSession) {
	const { play } = chapterPlaybackControls(page);
	if ((await play.getAttribute("aria-label")) !== "השהיית ההקראה") return;
	await tapCenter(cdp, play);
	await expect(play).not.toHaveAttribute("aria-label", "השהיית ההקראה");
}

test("Android OSK resizes the reader while seeded playback survives", async () => {
	const testInfo = test.info();
	const { serial, adb, readerTab, readerCdp, device, fixtureOrigin } =
		requireAndroidOskHarness();
	const page = readerTab;
	const evidence = harnessEvidence(serial, device, fixtureOrigin);

	await readerTab.bringToFront();
	const reader = page.locator(
		'.he-book .page.current-page[data-page-semantic-name="י"]',
	);
	const play = reader.locator("[data-chapter-play]");
	await expect(play).toHaveAttribute("aria-label", "השמעת כל הפרק");
	await tapCenter(readerCdp, play);
	const playbackStarted = (async () => {
		await expect(play).toHaveAttribute("aria-label", "השהיית ההקראה");
		await expect
			.poll(async () => (await playbackProbe(page)).positionSeconds)
			.toBeGreaterThan(0);
	})();
	const [readerBefore] = await Promise.all([
		viewportSnapshot(page),
		attachDeviceScreenshot(adb, testInfo, "reader-osk-before"),
		playbackStarted,
	]);
	expectViewportContract(readerBefore);
	expect(readerBefore.readerOverlayHeight).not.toBeNull();

	const toolbarInput = page.locator("input.flipbook-toolbar-indicator").first();
	await expect(toolbarInput).toBeVisible();
	await toolbarInput.evaluate((input) => input.blur());
	await tapCenter(readerCdp, toolbarInput);
	await Promise.all([
		expect.poll(async () => await adb.inputShown()).toBe(true),
		expect
			.poll(async () => (await viewportSnapshot(page)).innerHeight)
			.toBeLessThan(readerBefore.innerHeight - 100),
	]);
	const readerOpen = await waitForViewportContract(page);
	await expect(toolbarInput).toBeFocused();
	expect(readerOpen.readerOverlayHeight).not.toBeNull();
	expect(readerOpen.readerOverlayHeight).toBeLessThan(
		(readerBefore.readerOverlayHeight ?? 0) - 100,
	);
	const [playbackDuringKeyboard] = await Promise.all([
		expectPlaybackAdvances(page),
		attachDeviceScreenshot(adb, testInfo, "reader-osk-open"),
	]);
	await expect(play).toHaveAttribute("aria-label", "השהיית ההקראה");

	await dismissKeyboard(adb);
	const readerClosed = await waitForViewportContract(page);
	expect(
		Math.abs(readerClosed.innerHeight - readerBefore.innerHeight),
	).toBeLessThanOrEqual(2);
	expect(readerClosed.readerOverlayHeight).not.toBeNull();
	expect(
		Math.abs(
			(readerClosed.readerOverlayHeight ?? 0) -
				(readerBefore.readerOverlayHeight ?? 0),
		),
	).toBeLessThanOrEqual(2);
	const [playbackAfterKeyboard] = await Promise.all([
		expectPlaybackAdvances(page),
		attachDeviceScreenshot(adb, testInfo, "reader-osk-closed"),
	]);
	await expect(play).toHaveAttribute("aria-label", "השהיית ההקראה");
	await attachEvidence(testInfo, "android-osk-reader-evidence.json", {
		...evidence,
		before: readerBefore,
		keyboardOpen: readerOpen,
		afterKeyboardClosed: readerClosed,
		playbackDuringKeyboard,
		playbackAfterKeyboard,
	});
	await pauseChapterPlaybackIfPlaying(page, readerCdp);
});

test("Android OSK keeps the editable perek picker navigation usable", async () => {
	const testInfo = test.info();
	const { serial, adb, readerTab, readerCdp, device, fixtureOrigin } =
		requireAndroidOskHarness();
	const page = readerTab;
	const evidence = harnessEvidence(serial, device, fixtureOrigin);

	// The breadcrumb picker is link-only and cannot itself raise the platform
	// keyboard. The reader's editable perek picker control is the semantic
	// navigation input in the book toolbar, so exercise its complete real-OSK
	// flow instead of pretending a non-editable dropdown can focus an IME.
	await dismissKeyboard(adb);
	await readerTab.bringToFront();
	const currentY = page.locator(
		'.he-book .page.current-page[data-page-semantic-name="י"]',
	);
	await expect(currentY).toBeVisible();
	const pickerInput = page.locator("input.flipbook-toolbar-indicator").first();
	await expect(pickerInput).toBeEnabled();
	const pickerBefore = await viewportSnapshot(page);
	expectViewportContract(pickerBefore);

	await tapCenter(readerCdp, pickerInput);
	await Promise.all([
		expect.poll(async () => await adb.inputShown()).toBe(true),
		expect
			.poll(async () => (await viewportSnapshot(page)).innerHeight)
			.toBeLessThan(pickerBefore.innerHeight - 100),
	]);
	const pickerOpen = await waitForViewportContract(page);
	await expect(pickerInput).toBeFocused();
	await expect(pickerInput).toBeInViewport();
	await attachDeviceScreenshot(adb, testInfo, "perek-picker-osk-open");
	await expect
		.poll(
			async () =>
				await pickerInput.evaluate(
					(input: HTMLInputElement) =>
						(input.selectionEnd ?? 0) - (input.selectionStart ?? 0),
				),
		)
		.toBeGreaterThan(0);
	await page.keyboard.insertText("ט");
	await expect(pickerInput).toHaveValue("ט");
	await page.keyboard.press("Enter");
	await expect(
		page.locator('.he-book .page.current-page[data-page-semantic-name="ט"]'),
	).toBeVisible();
	await expect.poll(async () => await adb.inputShown()).toBe(false);
	const pickerSelected = await waitForViewportContract(page);

	// Restore the seeded-audio chapter used by the playback transition tests;
	// this is also a second real navigation through the same picker control.
	await tapCenter(readerCdp, pickerInput);
	await expect.poll(async () => await adb.inputShown()).toBe(true);
	await expect
		.poll(
			async () =>
				await pickerInput.evaluate(
					(input: HTMLInputElement) =>
						(input.selectionEnd ?? 0) - (input.selectionStart ?? 0),
				),
		)
		.toBeGreaterThan(0);
	await page.keyboard.insertText("י");
	await expect(pickerInput).toHaveValue("י");
	await page.keyboard.press("Enter");
	await expect(currentY).toBeVisible();
	await expect.poll(async () => await adb.inputShown()).toBe(false);
	await attachEvidence(testInfo, "android-osk-picker-evidence.json", {
		...evidence,
		before: pickerBefore,
		keyboardOpen: pickerOpen,
		afterSelection: pickerSelected,
		selectedPerek: "ט",
		restoredPerek: "י",
		breadcrumbInputBoundary:
			"The breadcrumb dropdown contains only links/buttons and no editable control; it cannot receive IME focus or raise a real OSK.",
	});
});

test("seeded playback survives a real tablet rotation", async () => {
	const testInfo = test.info();
	const { serial, adb, readerTab, readerCdp, device, fixtureOrigin } =
		requireAndroidOskHarness();
	const page = readerTab;
	const evidence = harnessEvidence(
		serial,
		device,
		fixtureOrigin,
		"Real adb rotation bits plus rendered viewport dimensions prove the orientation transitions; the audio probe rejects any restarted AudioBufferSourceNode.",
	);
	const originalRotation = await readRotationSettings(adb);

	await dismissKeyboard(adb);
	await readerTab.bringToFront();
	try {
		await adb.shell("settings", "put", "system", "accelerometer_rotation", "0");
		const rotations = await aspectRotations(adb, page);
		await setUserRotation(adb, page, rotations.portrait);
		const portraitBefore = await waitForViewportOrientation(page, "portrait");
		await startFreshChapterPlayback(page, readerCdp);
		const playbackPortrait = await expectPlaybackAdvances(page);
		await attachDeviceScreenshot(
			adb,
			testInfo,
			"rotation-playback-portrait-before",
		);

		await setUserRotation(adb, page, rotations.landscape);
		const landscape = await waitForViewportOrientation(page, "landscape");
		expect(landscape.innerWidth).toBeGreaterThan(portraitBefore.innerWidth);
		expect(landscape.innerHeight).toBeLessThan(portraitBefore.innerHeight);
		const playbackLandscape = await expectPlaybackAdvances(page);
		await attachDeviceScreenshot(adb, testInfo, "rotation-playback-landscape");

		await setUserRotation(adb, page, rotations.portrait);
		const portraitAfter = await waitForViewportOrientation(page, "portrait");
		expect(portraitAfter.innerWidth).toBeLessThan(landscape.innerWidth);
		expect(portraitAfter.innerHeight).toBeGreaterThan(landscape.innerHeight);
		const playbackPortraitRestored = await expectPlaybackAdvances(page);
		await attachDeviceScreenshot(
			adb,
			testInfo,
			"rotation-playback-portrait-after",
		);
		await attachEvidence(testInfo, "android-rotation-playback-evidence.json", {
			...evidence,
			rotations,
			portraitBefore,
			landscape,
			portraitAfter,
			playbackPortrait,
			playbackLandscape,
			playbackPortraitRestored,
		});
		await pauseChapterPlaybackIfPlaying(page, readerCdp);
	} finally {
		await restoreRotationSettings(adb, originalRotation);
	}
});

test("seeded playback survives a real split-window resize", async () => {
	const testInfo = test.info();
	const { serial, adb, readerTab, readerCdp, device, fixtureOrigin } =
		requireAndroidOskHarness();
	const page = readerTab;
	const evidence = harnessEvidence(
		serial,
		device,
		fixtureOrigin,
		"Real WMShell split-window state plus rendered viewport dimensions prove the resize; the audio probe rejects any restarted AudioBufferSourceNode.",
	);
	const originalRotation = await readRotationSettings(adb);
	let chromeTaskId: number | undefined;

	await dismissKeyboard(adb);
	await readerTab.bringToFront();
	try {
		await adb.shell("settings", "put", "system", "accelerometer_rotation", "0");
		const rotations = await aspectRotations(adb, page);
		await setUserRotation(adb, page, rotations.landscape);
		const fullscreen = await waitForViewportOrientation(page, "landscape");

		// Stage the partner while no measured playback is active; a fullscreen
		// partner launch would otherwise hide Chrome for a moment and intentionally
		// stop recitation before the transition under test starts.
		await adb.shell("am", "start", "-n", "com.android.settings/.Settings");
		await adb.shell(
			"am",
			"start",
			"-n",
			"com.android.chrome/com.google.android.apps.chrome.Main",
		);
		await readerTab.bringToFront();
		await expect
			.poll(async () => await page.evaluate(() => document.visibilityState))
			.toBe("visible");
		const chromeTask = await adb.packageTask("com.android.chrome");
		chromeTaskId = chromeTask.taskId;
		expect(chromeTask.mode).toBe("fullscreen");
		await startFreshChapterPlayback(page, readerCdp);
		const playbackFullscreen = await expectPlaybackAdvances(page);
		await attachDeviceScreenshot(adb, testInfo, "split-playback-fullscreen");

		await adb.shell(
			"dumpsys",
			"activity",
			"service",
			"SystemUIService",
			"WMShell",
			"splitscreen",
			"moveToSideStage",
			String(chromeTask.taskId),
			"1",
		);
		await expect
			.poll(async () => (await adb.packageTask("com.android.chrome")).mode)
			.toBe("multi-window");
		await expect
			.poll(async () => (await viewportSnapshot(page)).innerWidth)
			.toBeLessThan(TABLET_MIN_WIDTH);
		const split = await waitForViewportContract(page);
		const narrowFallback = page.locator('[data-narrow-fallback="true"]');
		await expect(narrowFallback).toHaveCount(1);
		await expect(narrowFallback).toBeHidden();
		await expect(page.locator("main.seo-content")).toBeVisible();
		const playbackSplit = await expectPlaybackAdvances(page);
		await attachDeviceScreenshot(adb, testInfo, "split-playback-split-window");

		await adb.shell(
			"dumpsys",
			"activity",
			"service",
			"SystemUIService",
			"WMShell",
			"splitscreen",
			"exitSplitScreen",
			String(chromeTask.taskId),
		);
		await expect
			.poll(async () => (await adb.packageTask("com.android.chrome")).mode)
			.toBe("fullscreen");
		await expect
			.poll(async () => (await viewportSnapshot(page)).innerWidth)
			.toBeGreaterThan(split.innerWidth + 100);
		const restored = await waitForViewportContract(page);
		await expect(narrowFallback).toHaveCount(0);
		const playbackRestored = await expectPlaybackAdvances(page);
		await attachDeviceScreenshot(adb, testInfo, "split-playback-restored");
		await attachEvidence(testInfo, "android-split-playback-evidence.json", {
			...evidence,
			chromeTask,
			fullscreen,
			split,
			restored,
			playbackFullscreen,
			playbackSplit,
			playbackRestored,
		});
		await pauseChapterPlaybackIfPlaying(page, readerCdp);
	} finally {
		if (chromeTaskId !== undefined) {
			await exitChromeSplitScreenIfNeeded(adb, chromeTaskId);
		}
		await restoreRotationSettings(adb, originalRotation);
	}
});

test("a real reduced-height window keeps the link-only breadcrumb picker usable", async () => {
	const testInfo = test.info();
	const { serial, adb, pickerTab, pickerCdp, device, fixtureOrigin } =
		requireAndroidOskHarness();
	const page = pickerTab;
	const evidence = harnessEvidence(
		serial,
		device,
		fixtureOrigin,
		"Real WMShell split-window state plus rendered viewport dimensions prove the reduced-height Android window; this picker test does not claim IME focus because the control is link-only.",
	);
	const originalRotation = await readRotationSettings(adb);
	let chromeTaskId: number | undefined;

	await dismissKeyboard(adb);
	await pickerTab.bringToFront();
	try {
		await adb.shell("settings", "put", "system", "accelerometer_rotation", "0");
		const rotations = await aspectRotations(adb, page);
		await setUserRotation(adb, page, rotations.portrait);
		const fullscreen = await waitForViewportOrientation(page, "portrait");

		// Stage Settings before measuring the picker, then split portrait
		// top/bottom. That produces a real reduced-height Android viewport; it
		// supplements the real-OSK tests because the breadcrumb picker itself is
		// link-only and cannot hold IME focus.
		await adb.shell("am", "start", "-n", "com.android.settings/.Settings");
		await adb.shell(
			"am",
			"start",
			"-n",
			"com.android.chrome/com.google.android.apps.chrome.Main",
		);
		await pickerTab.bringToFront();
		await expect
			.poll(async () => await page.evaluate(() => document.visibilityState))
			.toBe("visible");
		const chromeTask = await adb.packageTask("com.android.chrome");
		chromeTaskId = chromeTask.taskId;
		expect(chromeTask.mode).toBe("fullscreen");
		await adb.shell(
			"dumpsys",
			"activity",
			"service",
			"SystemUIService",
			"WMShell",
			"splitscreen",
			"moveToSideStage",
			String(chromeTask.taskId),
			"1",
		);
		await expect
			.poll(async () => (await adb.packageTask("com.android.chrome")).mode)
			.toBe("multi-window");
		await expect
			.poll(async () => (await viewportSnapshot(page)).innerHeight)
			.toBeLessThan(fullscreen.innerHeight - 100);
		const reduced = await waitForViewportContract(page);

		const trigger = page.getByRole("button", { name: /לבחירת פרק אחר/ });
		await expect(trigger).toBeEnabled();
		await tapCenter(pickerCdp, trigger);
		await expect(trigger).toHaveAttribute("aria-expanded", "true");
		const dropdown = trigger
			.locator("xpath=..")
			.locator(":scope > div")
			.first();
		await expect(dropdown).toBeVisible();
		const pickerLinks = dropdown.getByRole("link");
		await expect(pickerLinks.first()).toBeVisible();
		const dropdownBox = await dropdown.boundingBox();
		const firstLinkBox = await pickerLinks.first().boundingBox();
		if (!dropdownBox || !firstLinkBox) {
			throw new Error("Visible breadcrumb picker did not report layout boxes");
		}
		expect(dropdownBox.x).toBeGreaterThanOrEqual(-1);
		expect(dropdownBox.x + dropdownBox.width).toBeLessThanOrEqual(
			reduced.innerWidth + 1,
		);
		expect(dropdownBox.y).toBeGreaterThanOrEqual(-1);
		expect(dropdownBox.y + dropdownBox.height).toBeLessThanOrEqual(
			reduced.innerHeight + 1,
		);
		expect(firstLinkBox.height).toBeGreaterThanOrEqual(44);
		const editableCount = await dropdown
			.locator("input, textarea, [contenteditable='true']")
			.count();
		expect(editableCount).toBe(0);
		await attachDeviceScreenshot(
			adb,
			testInfo,
			"picker-reduced-height-split-window",
		);

		await adb.shell(
			"dumpsys",
			"activity",
			"service",
			"SystemUIService",
			"WMShell",
			"splitscreen",
			"exitSplitScreen",
			String(chromeTask.taskId),
		);
		await expect
			.poll(async () => (await adb.packageTask("com.android.chrome")).mode)
			.toBe("fullscreen");
		await attachEvidence(
			testInfo,
			"android-picker-reduced-height-evidence.json",
			{
				...evidence,
				chromeTask,
				fullscreen,
				reducedHeightWindow: reduced,
				pickerLinkCount: await pickerLinks.count(),
				editableControlsInPicker: editableCount,
				firstPickerLinkBox: firstLinkBox,
				dropdownBox,
				oskBoundary:
					"The breadcrumb picker exposes no editable control, so Android removes IME focus when it is used. This test covers the picker in a real reduced-height Android window; the editable perek navigation input is covered separately with a real OSK.",
			},
		);
	} finally {
		if (chromeTaskId !== undefined) {
			await exitChromeSplitScreenIfNeeded(adb, chromeTaskId);
		}
		await restoreRotationSettings(adb, originalRotation);
	}
});

test("Android OSK resizes search around the platform keyboard", async () => {
	const testInfo = test.info();
	const { serial, adb, searchTab, searchCdp, device, fixtureOrigin } =
		requireAndroidOskHarness();
	const page = searchTab;
	const evidence = harnessEvidence(serial, device, fixtureOrigin);

	// Exercise search before the foldable shell can foreground its display-specific
	// new-tab page; Chrome target activation is reliable again in the next run
	// because teardown force-stops that test-owned browser.
	await dismissKeyboard(adb);
	await searchTab.bringToFront();

	const searchInput = page.getByRole("searchbox", { name: "מונח חיפוש" });
	const submit = page.getByRole("button", { name: "חיפוש", exact: true });
	await expect(searchInput).toBeVisible();
	const searchBefore = await viewportSnapshot(page);
	expectViewportContract(searchBefore);

	await searchInput.evaluate((input) => input.blur());
	await tapCenter(searchCdp, searchInput);
	await Promise.all([
		expect.poll(async () => await adb.inputShown()).toBe(true),
		expect
			.poll(async () => (await viewportSnapshot(page)).innerHeight)
			.toBeLessThan(searchBefore.innerHeight - 100),
	]);
	const searchOpen = await waitForViewportContract(page);
	await expect(searchInput).toBeFocused();
	await expect(searchInput).toBeInViewport();
	await expect(submit).toBeInViewport();
	await page.keyboard.insertText("בראשית");
	await expect(searchInput).toHaveValue("בראשית");
	await attachDeviceScreenshot(adb, testInfo, "search-osk-open");
	// Enter is the platform keyboard's search action while the input is focused;
	// it avoids turning this into a coordinates test of the shifted visual viewport.
	await page.keyboard.press("Enter");
	await expect(
		page.locator('a[data-result-link][href="/929/1"]'),
	).toBeVisible();

	await dismissKeyboard(adb);
	const searchClosed = await waitForViewportContract(page);
	expect(
		Math.abs(searchClosed.innerHeight - searchBefore.innerHeight),
	).toBeLessThanOrEqual(2);
	await attachEvidence(testInfo, "android-osk-search-evidence.json", {
		...evidence,
		before: searchBefore,
		keyboardOpen: searchOpen,
		afterKeyboardClosed: searchClosed,
	});
});

test("seeded playback survives a real foldable close and reopen", async () => {
	const testInfo = test.info();
	const { serial, adb, readerTab, readerCdp, device, fixtureOrigin } =
		requireAndroidOskHarness();
	const page = readerTab;
	const evidence = harnessEvidence(
		serial,
		device,
		fixtureOrigin,
		"Real emulator hinge transitions, committed posture state, physical display size and renderer-reported viewport dimensions prove folding and reopening; the audio probe rejects any restarted AudioBufferSourceNode. Android Chrome can foreground a display-specific NTP and leave the original renderer at cover-display metrics after the physical unfold, so same-renderer wide restoration is proved by the split-window transition rather than by browser-shell tab continuity.",
	);
	const states = await adb.deviceStates();
	const opened = states.find(
		(state) => state.name === "OPENED" || state.name === "OPEN",
	);
	const closed = states.find(
		(state) => state.name === "CLOSED" || state.name === "CLOSE",
	);
	if (!opened || !closed) {
		test.skip(
			true,
			`Device does not expose foldable OPENED/CLOSED states: ${states.map((state) => state.name).join(", ")}`,
		);
		return;
	}

	await dismissKeyboard(adb);
	await readerTab.bringToFront();
	try {
		await adb.run("emu", "unfold");
		await expect.poll(async () => (await adb.deviceState()).id).toBe(opened.id);
		await expect
			.poll(async () => (await viewportSnapshot(page)).innerWidth)
			.toBeGreaterThanOrEqual(TABLET_MIN_WIDTH);
		const unfolded = await waitForViewportContract(page);
		const unfoldedPhysicalSize = await physicalDisplaySize(adb);
		await startFreshChapterPlayback(page, readerCdp);
		const [playbackUnfolded] = await Promise.all([
			expectPlaybackAdvances(page),
			attachDeviceScreenshot(adb, testInfo, "fold-playback-unfolded"),
		]);

		await adb.run("emu", "fold");
		await expect.poll(async () => (await adb.deviceState()).id).toBe(closed.id);
		await expect
			.poll(async () => (await viewportSnapshot(page)).innerWidth)
			.toBeLessThan(TABLET_MIN_WIDTH);
		const folded = await waitForViewportContract(page);
		const narrowFallback = page.locator('[data-narrow-fallback="true"]');
		await expect(narrowFallback).toHaveCount(1);
		await expect(narrowFallback).toBeHidden();
		await expect(page.locator("main.seo-content")).toBeVisible();
		const chromePagesFolded = page
			.context()
			.pages()
			.map((chromePage) => chromePage.url());
		const [playbackFolded] = await Promise.all([
			expectPlaybackAdvances(page),
			attachDeviceScreenshot(adb, testInfo, "fold-playback-folded"),
		]);

		await adb.run("emu", "unfold");
		await expect.poll(async () => (await adb.deviceState()).id).toBe(opened.id);
		// Do not require this renderer to become wide here: Android Chrome can
		// foreground a display-specific NTP while the original renderer keeps
		// reporting cover-display metrics even though the device is open. That is
		// browser-shell tab continuity, not a page-controlled layout signal. Even
		// CDP target activation does not reattach it to the inner display. The
		// same-renderer narrow-to-wide restoration contract is covered by the real
		// split-window transition above; this physical reopen must preserve the
		// already-playing WebAudio session.
		const reopened = await viewportSnapshot(page);
		const chromePagesReopened = page
			.context()
			.pages()
			.map((chromePage) => chromePage.url());
		const [playbackReopened] = await Promise.all([
			expectPlaybackAdvances(page),
			(async () => {
				// The committed posture changes before the emulator finishes powering
				// the inner display. Wait for the physical restoration itself; the
				// renderer cannot provide that signal in Chrome's migrated tab.
				await expect
					.poll(async () => await physicalDisplaySize(adb))
					.toBe(unfoldedPhysicalSize);
				await attachDeviceScreenshot(adb, testInfo, "fold-playback-reopened");
			})(),
		]);
		await attachEvidence(testInfo, "android-fold-playback-evidence.json", {
			...evidence,
			deviceStates: states,
			opened,
			closed,
			unfolded,
			folded,
			reopened,
			unfoldedPhysicalSize,
			reopenedPhysicalSize: await physicalDisplaySize(adb),
			chromePagesFolded,
			chromePagesReopened,
			narrowFallbackCountAfterReopen: await narrowFallback.count(),
			playbackUnfolded,
			playbackFolded,
			playbackReopened,
		});
	} finally {
		await adb.run("emu", "unfold");
	}
});

import { writeFile } from "node:fs/promises";
import type { Browser, CDPSession, Page, TestInfo } from "@playwright/test";
import {
	type AndroidAdb,
	createAndroidAdb,
} from "../util/playwright/android-adb";
import {
	connectToAndroidChrome,
	dismissKeyboard,
	playbackProbe,
	tapCenter,
} from "../util/playwright/android-osk-harness";
import { expect, test } from "../util/playwright/test-fixture";

const PEREK_ID = 829;

type ViewportSnapshot = {
	innerHeight: number;
	visualViewportHeight: number;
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
			innerHeight: window.innerHeight,
			visualViewportHeight: window.visualViewport?.height ?? -1,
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

function expectViewportContract(snapshot: ViewportSnapshot) {
	expect(snapshot.viewportMeta).toMatch(/interactive-widget=resizes-content/);
	expect(
		Math.abs(snapshot.visualViewportHeight - snapshot.innerHeight),
	).toBeLessThanOrEqual(1);
	expect(
		Math.abs(snapshot.clientHeight - snapshot.innerHeight),
	).toBeLessThanOrEqual(1);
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
let harnessReaderPage: Page | undefined;
let harnessSearchCdp: CDPSession | undefined;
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
	const readerPage = pages.find((page) =>
		page.url().startsWith(`${fixtureOrigin}/929/${PEREK_ID}`),
	);
	if (!searchPage || !readerPage) {
		throw new Error(
			`Android Chrome did not expose the prepared harness tabs: ${pages.map((page) => page.url()).join(", ")}`,
		);
	}
	harnessSearchPage = searchPage;
	harnessReaderPage = readerPage;
	const [searchCdp, readerCdp] = await Promise.all([
		searchPage.context().newCDPSession(searchPage),
		readerPage.context().newCDPSession(readerPage),
	]);
	harnessSearchCdp = searchCdp;
	harnessReaderCdp = readerCdp;
	harnessDevice = JSON.parse(deviceJson) as Record<string, string>;
	harnessFixtureOrigin = fixtureOrigin;
});

test.afterAll(async () => {
	try {
		// browser.close() only disconnects from Android Chrome; it does not close
		// the tabs. Closing them here also stops WebAudio promptly after a failure.
		if (harnessSearchPage) await harnessSearchPage.close();
		if (harnessReaderPage) await harnessReaderPage.close();
		if (harnessBrowser) await harnessBrowser.close();
	} finally {
		harnessBrowser = undefined;
		harnessSearchPage = undefined;
		harnessReaderPage = undefined;
		harnessSearchCdp = undefined;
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
	const readerTab = harnessReaderPage;
	const searchCdp = harnessSearchCdp;
	const readerCdp = harnessReaderCdp;
	const device = harnessDevice;
	const fixtureOrigin = harnessFixtureOrigin;
	if (
		!adb ||
		!searchTab ||
		!readerTab ||
		!searchCdp ||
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
		readerTab,
		searchCdp,
		readerCdp,
		device,
		fixtureOrigin,
	};
}

function harnessEvidence(
	serial: string,
	device: Record<string, string>,
	fixtureOrigin: string,
) {
	return {
		device,
		serial,
		fixtureOrigin,
		boundary:
			"Real Android Chrome receives CDP touch input; assertions additionally require the platform IME bit mInputShown, so desktop viewport emulation cannot satisfy this test.",
	};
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
	const readerOpen = await viewportSnapshot(page);
	expectViewportContract(readerOpen);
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
	const readerClosed = await viewportSnapshot(page);
	expectViewportContract(readerClosed);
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
});

test("Android OSK resizes search around the platform keyboard", async () => {
	const testInfo = test.info();
	const { serial, adb, searchTab, searchCdp, device, fixtureOrigin } =
		requireAndroidOskHarness();
	const page = searchTab;
	const evidence = harnessEvidence(serial, device, fixtureOrigin);

	// The reader test runs first in this file. Foregrounding search here also
	// backgrounds the reader, whose application visibility handler stops any
	// playback left over from that independently completed test.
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
	const searchOpen = await viewportSnapshot(page);
	expectViewportContract(searchOpen);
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
	const searchClosed = await viewportSnapshot(page);
	expectViewportContract(searchClosed);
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

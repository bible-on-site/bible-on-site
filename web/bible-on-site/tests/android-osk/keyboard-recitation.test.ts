import type {
	Browser,
	CDPSession,
	Locator,
	Page,
	TestInfo,
} from "@playwright/test";
import { chromium } from "@playwright/test";
import getPort from "get-port";
import {
	type AndroidAdb,
	createAndroidAdb,
} from "../util/playwright/android-adb";
import { startRecitationFixtureProxy } from "../util/playwright/recitation-fixture-proxy";
import {
	webServerPort,
	webServerUrl,
} from "../util/playwright/server-endpoint";
import { expect, test } from "../util/playwright/test-fixture";
import { TestType } from "../util/playwright/types";

const PEREK_ID = 829;

type ViewportSnapshot = {
	innerHeight: number;
	visualViewportHeight: number;
	clientHeight: number;
	readerOverlayHeight: number | null;
	viewportMeta: string | null;
};

type PlaybackProbe = {
	starts: number;
	positionSeconds: number;
};

declare global {
	interface Window {
		recitationPlayback?: { starts: number; position: () => number };
	}
}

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

async function tapCenter(cdp: CDPSession, locator: Locator) {
	const box = await locator.boundingBox();
	if (!box) throw new Error("Cannot tap an element without a bounding box");
	const x = Math.round(box.x + box.width / 2);
	const y = Math.round(box.y + box.height / 2);
	await cdp.send("Input.dispatchTouchEvent", {
		type: "touchStart",
		touchPoints: [{ x, y }],
	});
	await cdp.send("Input.dispatchTouchEvent", {
		type: "touchEnd",
		touchPoints: [],
	});
}

async function playbackProbe(page: Page): Promise<PlaybackProbe> {
	return await page.evaluate(() => {
		const playback = window.recitationPlayback;
		return {
			starts: playback?.starts ?? -1,
			positionSeconds: playback?.starts === 1 ? playback.position() : -1,
		};
	});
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
	await adb.captureScreenshot(`/sdcard/${name}.png`, hostPath);
	await testInfo.attach(name, { path: hostPath, contentType: "image/png" });
}

async function probeUiNodeCenter(adb: AndroidAdb, text: string) {
	try {
		return { ready: true, center: await adb.uiNodeCenter(text) };
	} catch {
		// UiTestAutomationBridge can lag Chrome process startup; a persistent
		// bridge failure still fails the bounded poll rather than being hidden.
		return { ready: false, center: null };
	}
}

async function uiNodeCenterEventually(adb: AndroidAdb, text: string) {
	let center: { x: number; y: number } | null = null;
	await expect
		.poll(async () => {
			const probe = await probeUiNodeCenter(adb, text);
			center = probe.center;
			return probe.ready;
		})
		.toBe(true);
	// A resolved poll has assigned the latest probe through the callback.
	return center as { x: number; y: number } | null;
}

async function dismissTextDialog(adb: AndroidAdb, text: string) {
	const center = await uiNodeCenterEventually(adb, text);
	if (!center) return;
	await adb.shell("input", "tap", String(center.x), String(center.y));
	await expect
		.poll(async () => {
			const probe = await probeUiNodeCenter(adb, text);
			return probe.ready && probe.center === null;
		})
		.toBe(true);
}

async function dismissKeyboard(adb: AndroidAdb) {
	if (await adb.inputShown()) {
		await adb.shell("input", "keyevent", "4");
	}
	await expect.poll(async () => await adb.inputShown()).toBe(false);
}

async function waitForChromeDevTools(port: number) {
	await expect
		.poll(async () => {
			try {
				const response = await fetch(`http://127.0.0.1:${port}/json/version`);
				return response.ok;
			} catch {
				return false;
			}
		})
		.toBe(true);
}

async function connectToAndroidChrome(port: number): Promise<{
	browser: Browser;
	page: Page;
}> {
	const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
	const context = browser.contexts()[0];
	if (!context) {
		throw new Error("Android Chrome did not expose a default CDP context");
	}
	const page = context.pages()[0];
	if (!page) {
		throw new Error("Android Chrome did not expose an initial tab over CDP");
	}
	return { browser, page };
}

test.beforeAll(async ({ request }) => {
	// Compile the two exercised dev-server routes before the device interaction
	// starts so the regression deadline measures the app rather than Next's cold JIT.
	for (const path of ["/search?type=perek", "/929/829?book"]) {
		const response = await request.get(path);
		expect(response.ok()).toBe(true);
	}
});

test("Android OSK resizes search and reader while seeded playback survives", async () => {
	const testInfo = test.info();
	const serial = process.env.ANDROID_SERIAL;
	if (!serial) {
		throw new Error(
			"Set ANDROID_SERIAL to the online Android emulator/device serial before running test:android-osk",
		);
	}
	const targetPort = webServerPort(TestType.ANDROID_OSK);
	const proxy = await startRecitationFixtureProxy({
		targetOrigin: webServerUrl(targetPort),
		perekId: PEREK_ID,
	});
	const adb = createAndroidAdb({
		serial,
		executable: process.env.ANDROID_ADB ?? "adb",
	});
	const reverseArg = `tcp:${proxy.port}`;
	const devtoolsPort = await getPort({ reserve: true });
	const forwardArg = `tcp:${devtoolsPort}`;
	let browser: Browser | undefined;
	let reverseInstalled = false;
	let forwardInstalled = false;
	try {
		await adb.run("reverse", reverseArg, reverseArg);
		reverseInstalled = true;
		await adb.shell("wm", "dismiss-keyguard");
		await adb.shell("am", "force-stop", "com.android.chrome");
		await adb.shell(
			"monkey",
			"-p",
			"com.android.chrome",
			"-c",
			"android.intent.category.LAUNCHER",
			"1",
		);
		await adb.run(
			"forward",
			forwardArg,
			"localabstract:chrome_devtools_remote",
		);
		forwardInstalled = true;
		await waitForChromeDevTools(devtoolsPort);
		const connected = await connectToAndroidChrome(devtoolsPort);
		browser = connected.browser;
		const page = connected.page;
		const cdp = await page.context().newCDPSession(page);
		const device = await adb.deviceDescription();
		const evidence: Record<string, unknown> = {
			device,
			serial,
			fixtureOrigin: proxy.origin,
			boundary:
				"Real Android Chrome receives CDP touch input; assertions additionally require the platform IME bit mInputShown, so desktop viewport emulation cannot satisfy this test.",
		};

		// Chrome account/privacy notices are platform browser chrome, not app UI.
		// Dismiss the labels this dedicated emulator image can present before
		// measuring application behavior; absence of either label is not an error.
		for (const label of ["Got it", "No thanks"]) {
			await dismissTextDialog(adb, label);
		}
		await page.goto(`${proxy.origin}/search?type=perek`);
		const searchInput = page.getByRole("searchbox", { name: "מונח חיפוש" });
		const submit = page.getByRole("button", { name: "חפש" });
		await expect(searchInput).toBeVisible();
		const searchBefore = await viewportSnapshot(page);
		expectViewportContract(searchBefore);
		expect(await adb.inputShown()).toBe(false);

		await tapCenter(cdp, searchInput);
		await expect.poll(async () => await adb.inputShown()).toBe(true);
		await expect
			.poll(async () => (await viewportSnapshot(page)).innerHeight)
			.toBeLessThan(searchBefore.innerHeight - 100);
		const searchOpen = await viewportSnapshot(page);
		expectViewportContract(searchOpen);
		await expect(searchInput).toBeFocused();
		await expect(searchInput).toBeInViewport();
		await expect(submit).toBeInViewport();
		await page.keyboard.insertText("בראשית");
		await expect(searchInput).toHaveValue("בראשית");
		await attachDeviceScreenshot(adb, testInfo, "search-osk-open");
		await tapCenter(cdp, submit);
		await expect(
			page.locator('a[data-result-link][href="/929/1"]'),
		).toBeVisible();

		await dismissKeyboard(adb);
		const searchClosed = await viewportSnapshot(page);
		expectViewportContract(searchClosed);
		expect(
			Math.abs(searchClosed.innerHeight - searchBefore.innerHeight),
		).toBeLessThanOrEqual(2);
		evidence.search = {
			before: searchBefore,
			keyboardOpen: searchOpen,
			afterKeyboardClosed: searchClosed,
		};

		await page.addInitScript(() => {
			const start = AudioBufferSourceNode.prototype.start;
			AudioBufferSourceNode.prototype.start = function (...args) {
				start.apply(this, args);
				const context = this.context;
				const begins = Math.max(args[0] ?? 0, context.currentTime);
				const playback = {
					starts: (window.recitationPlayback?.starts ?? 0) + 1,
					position: () => context.currentTime - begins,
				};
				this.addEventListener("ended", () => {
					playback.position = () => -1;
				});
				window.recitationPlayback = playback;
			};
		});
		await page.goto(`${proxy.origin}/929/${PEREK_ID}?book`);
		const reader = page.locator(
			'.he-book .page.current-page[data-page-semantic-name="י"]',
		);
		const recitationToggle = reader.getByRole("button", { name: "מצב הקראה" });
		await expect(recitationToggle).toBeVisible();
		await tapCenter(cdp, recitationToggle);
		const play = reader.locator("[data-chapter-play]");
		await expect(play).toHaveAttribute("aria-label", "השמעת כל הפרק");
		await tapCenter(cdp, play);
		await expect(play).toHaveAttribute("aria-label", "השהיית ההקראה");
		await expect
			.poll(async () => (await playbackProbe(page)).positionSeconds)
			.toBeGreaterThan(0);

		const readerBefore = await viewportSnapshot(page);
		expectViewportContract(readerBefore);
		expect(readerBefore.readerOverlayHeight).not.toBeNull();
		await attachDeviceScreenshot(adb, testInfo, "reader-osk-before");
		const toolbarInput = page
			.locator("input.flipbook-toolbar-indicator")
			.first();
		await expect(toolbarInput).toBeVisible();
		await tapCenter(cdp, toolbarInput);
		await expect.poll(async () => await adb.inputShown()).toBe(true);
		await expect
			.poll(async () => (await viewportSnapshot(page)).innerHeight)
			.toBeLessThan(readerBefore.innerHeight - 100);
		const readerOpen = await viewportSnapshot(page);
		expectViewportContract(readerOpen);
		await expect(toolbarInput).toBeFocused();
		expect(readerOpen.readerOverlayHeight).not.toBeNull();
		expect(readerOpen.readerOverlayHeight).toBeLessThan(
			(readerBefore.readerOverlayHeight ?? 0) - 100,
		);
		const playbackDuringKeyboard = await expectPlaybackAdvances(page);
		await expect(play).toHaveAttribute("aria-label", "השהיית ההקראה");
		await attachDeviceScreenshot(adb, testInfo, "reader-osk-open");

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
		const playbackAfterKeyboard = await expectPlaybackAdvances(page);
		await expect(play).toHaveAttribute("aria-label", "השהיית ההקראה");
		await attachDeviceScreenshot(adb, testInfo, "reader-osk-closed");
		evidence.reader = {
			before: readerBefore,
			keyboardOpen: readerOpen,
			afterKeyboardClosed: readerClosed,
			playbackDuringKeyboard,
			playbackAfterKeyboard,
		};
		await testInfo.attach("android-osk-evidence.json", {
			body: `${JSON.stringify(evidence, null, 2)}\n`,
			contentType: "application/json",
		});
	} finally {
		if (browser) await browser.close();
		if (forwardInstalled) await adb.run("forward", "--remove", forwardArg);
		if (reverseInstalled) await adb.run("reverse", "--remove", reverseArg);
		await proxy.close();
	}
});

import type {
	Browser,
	BrowserContext,
	CDPSession,
	Locator,
	Page,
} from "@playwright/test";
import { chromium, expect } from "@playwright/test";
import type { AndroidAdb } from "./android-adb";
import {
	forwardAndroidChromeDevTools,
	launchConfiguredAndroidChrome,
	stopAndroidChrome,
	waitForAndroidChromeDevTools,
} from "./android-chrome";

declare global {
	interface Window {
		recitationPlayback?: {
			starts: number;
			position: () => number;
			reset?: () => void;
		};
	}
}

export type PlaybackProbe = {
	starts: number;
	positionSeconds: number;
};

export async function tapCenter(cdp: CDPSession, locator: Locator) {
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

export async function playbackProbe(page: Page): Promise<PlaybackProbe> {
	return await page.evaluate(() => {
		const playback = window.recitationPlayback;
		return {
			starts: playback?.starts ?? -1,
			positionSeconds: playback?.starts === 1 ? playback.position() : -1,
		};
	});
}

/**
 * Start an independent measured playback session. A restart after this reset
 * still increments `starts`, so transition assertions keep their meaning.
 */
export async function resetPlaybackProbe(page: Page) {
	await page.evaluate(() => window.recitationPlayback?.reset?.());
}

export async function dismissKeyboard(adb: AndroidAdb) {
	if (!(await adb.inputShown())) return;
	await adb.shell("input", "keyevent", "4");
	await expect.poll(async () => await adb.inputShown()).toBe(false);
}

export async function connectToAndroidChrome(port: number): Promise<{
	browser: Browser;
	context: BrowserContext;
}> {
	const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
	const context = browser.contexts()[0];
	if (!context) {
		throw new Error("Android Chrome did not expose a default CDP context");
	}
	return { browser, context };
}

async function gotoOk(page: Page, url: string) {
	// Wait for the document load first so the five-second control readiness checks
	// measure hydration rather than static asset download time.
	const response = await page.goto(url, { waitUntil: "load" });
	if (!response?.ok()) {
		throw new Error(
			`Android Chrome navigation failed for ${url}: ${response?.status() ?? "no response"}`,
		);
	}
}

/**
 * Load both application pages and prepare recitation outside Playwright's test
 * or hook deadline. Chrome keeps the controlled tabs after this CDP connection
 * disconnects; the test worker reconnects to them by URL.
 */
export async function prepareAndroidChromeHarness(
	adb: AndroidAdb,
	fixtureOrigin: string,
	perekId: number,
) {
	let browser: Browser | undefined;
	let forwardInstalled = false;
	let forward: { port: number; forwardArg: string } | undefined;
	try {
		await launchConfiguredAndroidChrome(adb);
		forward = await forwardAndroidChromeDevTools(adb);
		forwardInstalled = true;
		await waitForAndroidChromeDevTools(forward.port);
		const connected = await connectToAndroidChrome(forward.port);
		browser = connected.browser;
		const context = connected.context;
		// The cold configured launch exposes one deterministic about:blank target.
		// Navigate it instead of leaving an extra Android tab that Chrome 124 cannot
		// reliably close through CDP.
		const searchPage =
			context.pages().find((page) => page.url() === "about:blank") ??
			(await context.newPage());
		// Load each application target while it is the foreground tab. Creating
		// the reader only after the other pages are hydrated avoids parallel
		// first-hydration contention without backgrounding the reader for a
		// second load cycle.
		await gotoOk(searchPage, `${fixtureOrigin}/search?type=perek`);
		await expect(
			searchPage.getByRole("searchbox", { name: "מונח חיפוש" }),
		).toBeVisible();
		const pickerPage = await context.newPage();
		await pickerPage.bringToFront();
		await gotoOk(pickerPage, `${fixtureOrigin}/929/${perekId}`);
		await expect(
			pickerPage.getByRole("button", { name: /לבחירת פרק אחר/ }),
		).toBeEnabled();
		const readerPage = await context.newPage();
		await readerPage.bringToFront();
		await gotoOk(readerPage, `${fixtureOrigin}/929/${perekId}?book`);
		await expect(
			readerPage
				.locator('.he-book .page.current-page[data-page-semantic-name="י"]')
				.getByRole("button", { name: "מצב הקראה" }),
		).toBeVisible();
		// Instrument before playback while keeping the first audio gesture inside
		// the measured reader test rather than harness setup.
		await readerPage.evaluate(() => {
			const start = AudioBufferSourceNode.prototype.start;
			let generation = 0;
			AudioBufferSourceNode.prototype.start = function (...args) {
				start.apply(this, args);
				const context = this.context;
				const begins = Math.max(args[0] ?? 0, context.currentTime);
				const playback = window.recitationPlayback ?? {
					starts: 0,
					position: () => -1,
					reset: () => undefined,
				};
				playback.reset = () => {
					generation += 1;
					playback.starts = 0;
					playback.position = () => -1;
				};
				playback.starts += 1;
				generation += 1;
				const startGeneration = generation;
				playback.position = () => context.currentTime - begins;
				this.addEventListener("ended", () => {
					if (generation === startGeneration) playback.position = () => -1;
				});
				window.recitationPlayback = playback;
			};
		});
		// Keep the reader foregrounded while opening recitation mode. This is harness
		// preparation rather than measured playback: the test itself performs the
		// gesture that starts audio. Waiting for an enabled control also proves the
		// recording finished downloading and decoding before the timed path starts.
		await readerPage.bringToFront();
		await dismissKeyboard(adb);
		const readerCdp = await readerPage.context().newCDPSession(readerPage);
		try {
			const reader = readerPage.locator(
				'.he-book .page.current-page[data-page-semantic-name="י"]',
			);
			await tapCenter(
				readerCdp,
				reader.getByRole("button", { name: "מצב הקראה" }),
			);
			const play = reader.locator("[data-chapter-play]");
			await expect(play).toHaveAttribute("aria-label", "השמעת כל הפרק");
			await expect(play).toBeEnabled();
		} finally {
			await readerCdp.detach();
		}
		// Android Chrome keeps the tabs alive after this CDP-only connection closes.
		await browser.close();
		browser = undefined;
		return { cdpPort: forward.port, forwardArg: forward.forwardArg };
	} catch (error) {
		try {
			if (browser) await browser.close();
		} finally {
			try {
				// Android Chrome 124 acknowledges CDP Target.closeTarget without
				// closing the tab. Force-stop is the only reliable cleanup for this
				// test-owned emulator browser.
				await stopAndroidChrome(adb);
			} finally {
				if (forwardInstalled && forward) {
					await adb.run("forward", "--remove", forward.forwardArg);
				}
			}
		}
		throw error;
	}
}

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
	waitForAndroidChromeDevTools,
} from "./android-chrome";

declare global {
	interface Window {
		recitationPlayback?: { starts: number; position: () => number };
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

export async function dismissKeyboard(adb: AndroidAdb) {
	if (!(await adb.inputShown())) return;
	await adb.shell("input", "keyevent", "4");
	await expect.poll(async () => await adb.inputShown()).toBe(false);
}

type CdpTargetInfo = { targetId: string; type: string };

async function pageTargetId(page: Page) {
	const cdp = await page.context().newCDPSession(page);
	try {
		const { targetInfo } = (await cdp.send("Target.getTargetInfo")) as {
			targetInfo: CdpTargetInfo;
		};
		return targetInfo.targetId;
	} finally {
		await cdp.detach();
	}
}

async function closeOtherDevtoolsTabs(browser: Browser, keepPages: Page[]) {
	const keepTargetIds = new Set(
		await Promise.all(keepPages.map((page) => pageTargetId(page))),
	);
	const browserCdp = await browser.newBrowserCDPSession();
	try {
		const { targetInfos } = (await browserCdp.send("Target.getTargets")) as {
			targetInfos: CdpTargetInfo[];
		};
		for (const target of targetInfos) {
			if (target.type === "page" && !keepTargetIds.has(target.targetId)) {
				await browserCdp.send("Target.closeTarget", {
					targetId: target.targetId,
				});
			}
		}
	} finally {
		await browserCdp.detach();
	}
}

/** Close every Chrome tab. CDP target close is asynchronous but stops WebAudio renderers. */
export async function closeAndroidChromePages(port: number) {
	const { browser } = await connectToAndroidChrome(port);
	try {
		const browserCdp = await browser.newBrowserCDPSession();
		try {
			const { targetInfos } = (await browserCdp.send("Target.getTargets")) as {
				targetInfos: CdpTargetInfo[];
			};
			for (const target of targetInfos) {
				if (target.type === "page") {
					await browserCdp.send("Target.closeTarget", {
						targetId: target.targetId,
					});
				}
			}
		} finally {
			await browserCdp.detach();
		}
	} finally {
		await browser.close();
	}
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
	const controlledPages: Page[] = [];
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
		// Restored Android tabs can still be placeholder-backed when CDP first
		// exposes them. Create fresh controlled targets instead of navigating an
		// arbitrary existing tab that Chrome may discard or replace underneath us.
		const searchPage = await context.newPage();
		controlledPages.push(searchPage);
		await closeOtherDevtoolsTabs(browser, [searchPage]);
		// Load each application target while it is the foreground tab. Creating
		// the reader only after search is hydrated avoids parallel first-hydration
		// contention without backgrounding the reader for a second load cycle.
		await gotoOk(searchPage, `${fixtureOrigin}/search?type=perek`);
		await expect(
			searchPage.getByRole("searchbox", { name: "מונח חיפוש" }),
		).toBeVisible();
		const readerPage = await context.newPage();
		controlledPages.push(readerPage);
		await closeOtherDevtoolsTabs(browser, [searchPage, readerPage]);
		await readerPage.bringToFront();
		await gotoOk(readerPage, `${fixtureOrigin}/929/${perekId}?book`);
		await expect(
			readerPage
				.locator('.he-book .page.current-page[data-page-semantic-name="י"]')
				.getByRole("button", { name: "מצב הקראה" }),
		).toBeVisible();
		// Instrument before the test starts playback. Playback itself must start only
		// in the measured reader test, not as harness setup: the application
		// deliberately stops recitation when its document becomes hidden.
		await readerPage.evaluate(() => {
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
			for (const page of controlledPages) {
				if (!page.isClosed()) await page.close();
			}
			if (browser) await browser.close();
		} finally {
			if (forwardInstalled && forward) {
				await adb.run("forward", "--remove", forward.forwardArg);
			}
		}
		throw error;
	}
}

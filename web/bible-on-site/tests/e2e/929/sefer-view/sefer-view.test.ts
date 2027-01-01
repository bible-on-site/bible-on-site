import { expect, type Page, type Route } from "@playwright/test";
import sharp from "sharp";
import { SeferPage } from "../../../util/playwright/page-objects/sefer-page";
import { test } from "../../../util/playwright/test-fixture";
import { prepareTurnInput } from "../../../util/turn-input";
import {
	waitForInitialTurnInputReady,
	waitForVisibleTurnContent,
} from "../../../util/turn-probe";

/**
 * Test suite for sefer view functionality
 * Tests both sefarim with additionals (parts א and ב) and regular sefarim
 *
 * Note: Currently just verifying that pesukim are visible when opening sefer view.
 * Future improvements will include:
 * - Titles inside the sefer for easy identification
 * - Opening the sefer on the correct page
 *
 * Sefer view is only available on tablet and larger viewports (>= 768px)
 * Tests use the skipOnMobile fixture to automatically skip on mobile viewports.
 */

/** Average width in pixels of the smaller visible surface of a held paper fold. */
function activePageFoldWidth(page: Page) {
	return page.evaluate(() => {
		const surfaces = Array.from(
			document.querySelectorAll<HTMLElement>(
				".he-book .page.page--folded.page--flipping",
			),
		);
		if (surfaces.length === 0) return 0;
		const visibleWidths = surfaces.map((surface) => {
			const points = Array.from(
				surface.style.clipPath.matchAll(/(-?[\d.]+)px\s+(-?[\d.]+)px/g),
				([, x, y]) => ({ x: Number(x), y: Number(y) }),
			);
			const height = Number.parseFloat(surface.style.height);
			if (points.length < 3 || !height) return 0;
			let doubledArea = 0;
			for (let i = 0; i < points.length; i++) {
				const next = points[(i + 1) % points.length];
				doubledArea += points[i].x * next.y - next.x * points[i].y;
			}
			return Math.abs(doubledArea) / (2 * height);
		});
		return Math.min(...visibleWidths);
	});
}

async function fastMouseSwipe(page: Page, x: number, y: number, delta: number) {
	// Native CDP input avoids trace snapshots between move and release, which
	// would otherwise turn this velocity-sensitive swipe into a slow drag.
	const client = await page.context().newCDPSession(page);
	await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
	await client.send("Input.dispatchMouseEvent", {
		type: "mousePressed",
		x,
		y,
		button: "left",
		buttons: 1,
		clickCount: 1,
	});
	// Hammer samples velocity over intervals longer than 25ms. Leave a short
	// press, then confirm the first move so Chromium cannot coalesce the entire
	// gesture into a panstart followed by a release, without any panmove.
	await new Promise((resolve) => setTimeout(resolve, 30));
	await client.send("Input.dispatchMouseEvent", {
		type: "mouseMoved",
		x: x + delta / 6,
		y,
		buttons: 1,
	});
	// Send the remaining motion together: awaiting every acknowledgement can
	// turn a fast swipe into a slow drag under load or trace recording.
	const inputs: Promise<unknown>[] = [];
	for (let step = 2; step <= 6; step++) {
		inputs.push(
			client.send("Input.dispatchMouseEvent", {
				type: "mouseMoved",
				x: x + (step * delta) / 6,
				y,
				buttons: 1,
			}),
		);
	}
	inputs.push(
		client.send("Input.dispatchMouseEvent", {
			type: "mouseReleased",
			x: x + delta,
			y,
			button: "left",
			buttons: 0,
			clickCount: 1,
		}),
	);
	await Promise.all(inputs);
	await client.detach();
}

test.describe("Sefer view", () => {
	// Skip all tests in this suite on mobile viewports - sefer view requires tablet+
	test.beforeEach(({ skipOnNotWideEnough }) => {
		void skipOnNotWideEnough;
	});
	// The reader blanked past the visible-content deadline on a loaded host
	// because its resources loaded strictly after hydration: the lazy reader
	// chunk, then the sefer JSON, then the engine chunk, one effect at a
	// time (#3972). The fix warms them at bundle evaluation, so the sefer
	// JSON fetch must start before the reader chunk even finishes loading.
	test("an initial book navigation fetches the sefer before the reader chunk finishes loading (#3972)", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		// Chunk URLs are hashed in production, so the reader chunk is
		// identified by content: the load-failure text exists only in
		// LoadedSefer's lazy chunk graph.
		const readerChunkUrls = new Set<string>();
		await page.route("**/_next/static/chunks/**", async (route) => {
			const response = await route.fetch();
			if ((response.headers()["content-type"] ?? "").includes("script")) {
				const body = await response.text();
				if (body.includes("לא ניתן לטעון את הספר")) {
					readerChunkUrls.add(response.url());
				}
			}
			await route.fulfill({ response });
		});
		await page.goto("/929/300?book", { waitUntil: "load" });
		await waitForVisibleTurnContent(page);
		const { jsonStart, readerChunkEnd } = await page.evaluate(
			(urls) => {
				const entries = performance.getEntriesByType(
					"resource",
				) as PerformanceResourceTiming[];
				const json = entries.find((entry) =>
					entry.name.includes("/generated/sefarim/"),
				);
				const chunk = entries.find((entry) => urls.includes(entry.name));
				return {
					jsonStart: json?.startTime ?? -1,
					readerChunkEnd: chunk?.responseEnd ?? -1,
				};
			},
			[...readerChunkUrls],
		);
		expect(jsonStart).toBeGreaterThan(0);
		expect(readerChunkEnd).toBeGreaterThan(0);
		expect(jsonStart).toBeLessThan(readerChunkEnd);
	});

	// Before the fix the activation cascade ended by hiding the flat chapter
	// only after hydration, so the browser laid out and painted a whole
	// chapter — pesukim, commentaries, carousels — that the overlay then
	// discarded unread. On a loaded host that wasted rendering work starved
	// the main thread past the activation deadlines (#3972). The bootstrap
	// now hides the flat chapter at module evaluation, before hydration even
	// starts, so the attribute must already be present when the document
	// becomes interactive — hydration effects can only run after it.
	test("an initial book navigation hides the flat chapter before hydration (#3972)", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.addInitScript(() => {
			document.addEventListener("DOMContentLoaded", () => {
				(
					window as unknown as { __bookViewAtInteractive?: boolean }
				).__bookViewAtInteractive =
					document.documentElement.hasAttribute("data-book-view");
			});
		});
		await page.goto("/929/300?book", { waitUntil: "load" });
		await waitForVisibleTurnContent(page);
		const hiddenBeforeHydration = await page.evaluate(
			() =>
				(window as unknown as { __bookViewAtInteractive?: boolean })
					.__bookViewAtInteractive,
		);
		expect(hiddenBeforeHydration).toBe(true);
	});

	test("covered chapter panels inherit the pane visibility mask", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto("/929/125?book", { waitUntil: "load" });
		// Dormant runway pages are populated after first paint. Wait for the
		// reader's input-ready state so this assertion covers the settled mask
		// rather than passing vacuously against empty runway shells.
		await waitForInitialTurnInputReady(page);
		const covered = page.locator(
			'.he-book .flipbook-page-scrollport.flipbook-layout-dormant [data-active="true"]',
		);
		const masks = await covered.evaluateAll((panels) =>
			panels.map((panel) => {
				const pane = panel.closest(".flipbook-page-scrollport");
				return {
					pane: pane ? getComputedStyle(pane).visibility : null,
					panel: getComputedStyle(panel).visibility,
				};
			}),
		);
		expect(masks.length).toBeGreaterThan(0);
		expect(masks).toEqual(
			masks.map(() => ({ pane: "hidden", panel: "hidden" })),
		);
		expect(
			await covered
				.locator("button")
				.first()
				.evaluate((button) => {
					button.focus();
					return document.activeElement === button;
				}),
		).toBe(false);
		const current = page.locator(
			'.he-book .page.current-page [data-active="true"]',
		);
		expect(await current.count()).toBeGreaterThan(0);
		expect(
			await current.evaluateAll((panels) =>
				panels.every(
					(panel) => getComputedStyle(panel).visibility === "visible",
				),
			),
		).toBe(true);
	});
	test("prepared paper keeps its layout but only nearby faces request layers", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto("/929/300?book", { waitUntil: "load" });
		await waitForInitialTurnInputReady(page);
		const paper = page.locator(".he-book .page--paper.flipbook-layout-dormant");
		const prepared = await paper.evaluateAll((pages) =>
			pages.map((leaf) => {
				const pane = leaf.querySelector(".flipbook-page-scrollport");
				if (!pane) throw new Error("Missing prepared scrollport");
				const style = getComputedStyle(leaf);
				return {
					width: leaf.getBoundingClientRect().width,
					visibility: style.visibility,
					transformStyle: style.transformStyle,
					backfaceVisibility: style.backfaceVisibility,
					willChange: style.willChange,
					paneWillChange: getComputedStyle(pane).willChange,
				};
			}),
		);
		expect(prepared.length).toBeGreaterThan(0);
		for (const face of prepared) {
			expect(face.width).toBeGreaterThan(0);
			expect(face.visibility).toBe("hidden");
			expect(face.transformStyle).toBe("flat");
			expect(face.backfaceVisibility).toBe("visible");
			expect(face.willChange).toBe("auto");
			expect(face.paneWillChange).toBe("auto");
		}
		const underlay = page.locator(
			".he-book .page--paper.even:not(.current-page, .flipbook-layout-dormant) > .flipbook-page-scrollport.flipbook-layout-dormant",
		);
		await expect(underlay.first()).toHaveCSS("will-change", "opacity");
	});

	test("resting spread leaves paint text without a composited layer (#3927)", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto("/929/125?book", { waitUntil: "load" });
		await waitForVisibleTurnContent(page);
		// Visible content does not mean the spread rests: leaves keep
		// page--flipping/page--folded through the opening motion, and only the
		// rested spread flattens in sefer.css. Sampling before the classes clear
		// reads the library's preserve-3d default instead, so wait for the rest
		// state explicitly — under a contended runner the opening motion is
		// still in flight when the content first becomes visible.
		await page.waitForFunction(
			() => {
				const leaves = document.querySelectorAll(
					'.he-book .page--paper.current-page',
				);
				return (
					leaves.length > 0 &&
					!Array.from(leaves).some(
						(leaf) =>
							leaf.classList.contains('page--flipping') ||
							leaf.classList.contains('page--folded'),
					)
				);
			},
			null,
			{ timeout: 5_000, polling: 'raf' },
		);
		// A composited leaf rasterizes once and is then offset as a bitmap, so
		// the left leaf's fractional translateX lands between device pixels and
		// softens its text. The resting spread must stay flat with no composited
		// scrollport underneath.
		const styles = await page
			.locator(".he-book .page--paper.current-page")
			.evaluateAll((leaves) =>
				leaves.map((leaf) => {
					const scrollport = leaf.querySelector(".flipbook-page-scrollport");
					if (!scrollport) throw new Error("Paper leaf has no scrollport");
					return {
						transformStyle: getComputedStyle(leaf).transformStyle,
						scrollportWillChange: getComputedStyle(scrollport).willChange,
					};
				}),
			);
		expect(styles.length).toBeGreaterThan(0);
		for (const style of styles) {
			expect(style.transformStyle).toBe("flat");
			expect(style.scrollportWillChange).toBe("auto");
		}
	});
	const bookmarkModes = ["leaf", "pinned", "hidden"] as const;
	test.describe(() => {
		// Each variant loads the same spread, then compares two full book
		// captures or animates six turns. Keep these six cases on one worker
		// so simultaneous cold loads do not consume the interaction budget.
		test.describe.configure({ mode: "default" });
		for (const mode of bookmarkModes) registerBookmarkTests(mode);
	});

	function registerBookmarkTests(mode: (typeof bookmarkModes)[number]) {
		test(`inactive listening controls preserve held page pixels with ${mode} bookmarks`, async ({
			page,
		}, testInfo) => {
			await page.setViewportSize({ width: 1440, height: 900 });
			await page.addInitScript((attachment) => {
				localStorage.setItem(
					"seferBookmarks",
					JSON.stringify({
						enabled: attachment !== "hidden",
						placement: "sides",
						orientation: "perpendicular",
						attachment: attachment === "pinned" ? "pinned" : "leaf",
						order: "page",
						upcomingOnly: false,
					}),
				);
			}, mode);
			await page.goto("/929/300?book");
			await waitForInitialTurnInputReady(page);
			await expect(
				page.locator(
					'.he-book .page.current-page article span[class$="_word"]',
				),
			).toHaveCount(0);
			// The held fold also exposes the next chapter's commentary panel.
			// Its batch-loaded choices must arrive before comparing book pixels.
			await expect(
				page
					.locator('.he-book [data-sefer-perush-perek="301"]')
					.getByRole("button", {
						name: 'בחירת רש"י',
						exact: true,
						includeHidden: true,
					}),
			).toBeAttached();
			const point = await prepareTurnInput(page, "drag");
			await page.mouse.move(point.x, point.y);
			await page.mouse.down();
			try {
				await page.mouse.move(point.x + point.width * 0.7, point.y, {
					steps: 6,
				});
				await expect(
					page.locator(".he-book .page.page--folded.page--flipping"),
				).toHaveCount(2);
				// Commit the last queued native pointer pose before comparing pixels.
				await page.evaluate(
					() =>
						new Promise<void>((resolve) =>
							requestAnimationFrame(() =>
								requestAnimationFrame(() => resolve()),
							),
						),
				);
				const pose = () =>
					page.locator(".he-book .page--flipping").evaluateAll((pages) =>
						pages.map((page) => ({
							transform: (page as HTMLElement).style.transform,
							clip: (page as HTMLElement).style.clipPath,
						})),
					);
				const heldPose = await pose();
				const book = page.locator('[class*="bookArea"]');
				// The full book area also covers Next's fixed development indicator.
				// Exclude framework chrome only during capture; compare all book pixels.
				const captureBook = () =>
					book.screenshot({
						animations: "disabled",
						style: "nextjs-portal { visibility: hidden !important; }",
					});
				const prepared = await captureBook();
				const restored = await page.evaluate(() => {
					const nodes: Text[] = [];
					for (const article of document.querySelectorAll(".he-book article")) {
						const walker = document.createTreeWalker(
							article,
							NodeFilter.SHOW_TEXT,
						);
						for (let node = walker.nextNode(); node; node = walker.nextNode()) {
							if (node.textContent?.trim()) nodes.push(node as Text);
						}
					}
					// Restore the original inert inline-box styling as an independent
					// appearance control. Keep every original text node and boundary.
					for (const node of nodes) {
						const span = document.createElement("span");
						span.dataset.readerOriginalWord = "";
						span.style.cssText =
							"display:inline;border:0;padding:0;margin:0;border-radius:var(--radius-sm);background:transparent;color:inherit;font:inherit;line-height:inherit;letter-spacing:inherit;word-spacing:inherit;text-align:inherit";
						node.replaceWith(span);
						span.appendChild(node);
					}
					return nodes.length;
				});
				const controlStyle = await page.addStyleTag({
					content:
						".he-book [class*=perekTextScrollWrapper] { will-change: auto !important; background-color: transparent !important; }",
				});
				try {
					// A missing control must never pass as two identical setups.
					expect(restored).toBeGreaterThan(100);
					const original = await captureBook();
					expect(await pose()).toEqual(heldPose);
					await testInfo.attach("prepared-page", {
						body: prepared,
						contentType: "image/png",
					});
					await testInfo.attach("original-page", {
						body: original,
						contentType: "image/png",
					});
					const preparedPixels = await sharp(prepared)
						.ensureAlpha()
						.raw()
						.toBuffer();
					const originalPixels = await sharp(original)
						.ensureAlpha()
						.raw()
						.toBuffer();
					expect(preparedPixels.length).toBe(originalPixels.length);
					expect(preparedPixels.equals(originalPixels)).toBe(true);
				} finally {
					await controlStyle.evaluate((element) =>
						element.parentNode?.removeChild(element),
					);
					await page.evaluate(() => {
						for (const span of document.querySelectorAll(
							"[data-reader-original-word]",
						)) {
							span.replaceWith(...span.childNodes);
						}
					});
				}
			} finally {
				await page.mouse.up();
			}
		});

		test(`both current pages retain visible text after every turn with ${mode} bookmarks`, async ({
			page,
		}) => {
			await page.setViewportSize({ width: 1440, height: 900 });
			await page.addInitScript((attachment) => {
				localStorage.setItem(
					"seferBookmarks",
					JSON.stringify({
						enabled: attachment !== "hidden",
						placement: "sides",
						orientation: "perpendicular",
						attachment: attachment === "pinned" ? "pinned" : "leaf",
						order: "page",
						upcomingOnly: false,
					}),
				);
			}, mode);
			await page.goto("/929/300?book", { waitUntil: "load" });
			await waitForInitialTurnInputReady(page);
			for (let chapter = 301; chapter <= 306; chapter++) {
				await page.locator(".flipbook-toolbar-next").click();
				await expect(page).toHaveURL(
					(url) =>
						url.pathname === `/929/${chapter}` && url.searchParams.has("book"),
				);
				await page.waitForFunction(
					() => !document.querySelector(".he-book .page--flipping"),
					null,
					{ timeout: 5_000 },
				);
				await waitForVisibleTurnContent(page);
			}
		});
	}

	test("opening book view does not wait for a server navigation for its display preference", async ({
		page,
		baseURL,
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		const reader = new SeferPage(page);
		await reader.navigateToPerek(1);
		expect(new URL(page.url()).origin).toBe(new URL("/", baseURL).origin);
		const blocked: Route[] = [];
		await page.route(
			(url) =>
				url.pathname === "/929/1" &&
				url.searchParams.has("book") &&
				url.searchParams.has("_rsc"),
			(route) => {
				if (route.request().method() === "GET") {
					// A display preference must not suspend the lazy book behind
					// a server-component request. Keep an accidental request pending.
					blocked.push(route);
					return;
				}
				return route.continue();
			},
		);
		try {
			await reader.openSeferView();
			await waitForVisibleTurnContent(page);
			expect(blocked).toHaveLength(0);
		} finally {
			// A deadline can close the page before its held request is aborted.
			await Promise.all(
				blocked.map((route) =>
					route.abort().catch((error) => {
						if (!page.isClosed()) throw error;
					}),
				),
			);
		}
	});

	test("TOC links open chapter routes with modifiers and turn pages on regular click", async ({
		page,
	}) => {
		const seferPage = new SeferPage(page);
		await seferPage.openSeferViewForPerek(1);
		await page.locator(".flipbook-toolbar-toc").click();
		const chapter = page
			.locator('.he-book .page[data-page-index="2"] .toc-link[href]')
			.nth(1);
		await expect(chapter).toBeVisible();
		await expect(chapter).toHaveAttribute("href", "/929/2?book");
		const originalUrl = page.url();

		const ctrlPagePromise = page.context().waitForEvent("page");
		await chapter.click({ modifiers: ["Control"] });
		const ctrlPage = await ctrlPagePromise;
		await expect(ctrlPage).toHaveURL(/\/929\/2\?book/);
		await expect(page).toHaveURL(originalUrl);
		await ctrlPage.close();

		const shiftPagePromise = page.context().waitForEvent("page");
		await chapter.click({ modifiers: ["Shift"] });
		const shiftPage = await shiftPagePromise;
		await expect(shiftPage).toHaveURL(/\/929\/2\?book/);
		await expect(page).toHaveURL(originalUrl);
		await shiftPage.close();

		await chapter.click();
		await expect(page).toHaveURL(/\/929\/2\?book/);
		await expect(page.locator(".flipbook-toolbar-indicator")).toHaveValue(
			"ב / נ",
		);
	});

	test("browser Back restores a prior book page without reloading the document", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		const seferPage = new SeferPage(page);
		await seferPage.openSeferViewForPerek(1);
		await page.evaluate(() => {
			(
				window as Window & { __bookHistoryMarker?: string }
			).__bookHistoryMarker = "same-document";
			document
				.querySelector(".he-book")
				?.setAttribute("data-book-instance", "same-book");
		});

		await page.locator(".flipbook-toolbar-next").click();
		await expect(page).toHaveURL(/\/929\/2\?book/);
		await page.locator(".flipbook-toolbar-toc").click();
		await expect
			.poll(() => decodeURIComponent(new URL(page.url()).pathname))
			.toBe("/929/בראשית/תוכן");
		await page.goBack();
		await expect(page).toHaveURL(/\/929\/2\?book/);
		await page.goForward();
		await expect
			.poll(() => decodeURIComponent(new URL(page.url()).pathname))
			.toBe("/929/בראשית/תוכן");
		await page.goBack();
		await expect(page).toHaveURL(/\/929\/2\?book/);
		await page.goBack();
		await expect(page).toHaveURL(/\/929\/1\?book=?$/);
		expect(
			await page.evaluate(
				() =>
					(window as Window & { __bookHistoryMarker?: string })
						.__bookHistoryMarker,
			),
		).toBe("same-document");
		await expect(
			page.locator('.he-book[data-book-instance="same-book"]'),
		).toHaveCount(1);
		await expect(page.locator(".flipbook-toolbar-indicator")).toHaveValue(
			"א / נ",
		);
	});

	test("TOC has a shareable URL that opens at the contents page", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		const seferPage = new SeferPage(page);
		await seferPage.openSeferViewForPerek(1);
		await page.locator(".flipbook-toolbar-toc").click();
		await expect
			.poll(() => decodeURIComponent(new URL(page.url()).pathname))
			.toBe("/929/בראשית/תוכן");
		await page.reload();
		await seferPage.verifySeferViewIsOpen();
		await expect(
			page
				.locator('.he-book .page[data-page-index="2"] .toc-link[href]')
				.first(),
		).toBeVisible();
	});

	test("Shmuel semantic book routes load the requested spread", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		const seferPage = new SeferPage(page);
		await page.goto("/929/שמואל/תוכן?book");
		await seferPage.verifySeferViewIsOpen();
		await expect(
			page
				.locator('.he-book .page[data-page-index="2"] .toc-link[href]')
				.first(),
		).toBeVisible();
		await page.goto("/929/שמואל/כריכה?book");
		await seferPage.verifySeferViewIsOpen();
		await expect(
			page.locator('.he-book section[aria-label="עטיפה קדמית"]'),
		).toBeVisible();
		await page.goto("/929/שמואל/גב?book");
		await seferPage.verifySeferViewIsOpen();
		await expect(
			page.locator('.he-book section[aria-label="עטיפה אחורית"]'),
		).toBeVisible();
	});

	test("front and back covers have shareable URLs that reopen the same spread", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		const seferPage = new SeferPage(page);
		await seferPage.openSeferViewForPerek(1);
		const dragLeafBackward = async (pageIndex: number) => {
			const visiblePage = await page
				.locator(`.he-book .page[data-page-index="${pageIndex}"]`)
				.boundingBox();
			if (!visiblePage) throw new Error(`Page ${pageIndex} is not visible`);
			const x = visiblePage.x + visiblePage.width * 0.85;
			const y = visiblePage.y + visiblePage.height / 2;
			const bookWidth = await page
				.locator(".he-book")
				.evaluate((book) => book.clientWidth);
			await page.mouse.move(x, y);
			await page.mouse.down();
			await page.mouse.move(x - bookWidth * 0.7, y, { steps: 15 });
			await page.mouse.up();
		};
		await dragLeafBackward(3);
		await expect(
			page.locator('.he-book .page[data-page-index="1"]'),
		).toHaveClass(/current-page/);
		await expect
			.poll(() => decodeURIComponent(new URL(page.url()).pathname))
			.toBe("/929/בראשית/תוכן");
		await expect(page.locator(".he-book .page--flipping")).toHaveCount(0);
		await dragLeafBackward(1);
		await expect(
			page.locator('.he-book .page[data-page-index="0"]'),
		).toHaveClass(/current-page/);
		await expect
			.poll(() => decodeURIComponent(new URL(page.url()).pathname))
			.toBe("/929/בראשית/כריכה");
		await page.reload();
		await seferPage.verifySeferViewIsOpen();
		await expect(
			page.locator('.he-book .page[data-page-index="0"]'),
		).toBeVisible();
		await page.locator(".flipbook-toolbar-last").click();
		await expect
			.poll(() => decodeURIComponent(new URL(page.url()).pathname))
			.toBe("/929/בראשית/גב");
		await page.reload();
		await seferPage.verifySeferViewIsOpen();
		await expect(
			page.locator('.he-book .page[data-page-index="103"]'),
		).toBeVisible();
		await page.locator(".flipbook-toolbar-prev").click();
		await expect(page).toHaveURL(/\/929\/50\?book/);
		await page.locator(".flipbook-toolbar-next").click();
		await expect
			.poll(() => decodeURIComponent(new URL(page.url()).pathname))
			.toBe("/929/בראשית/גב");
	});

	test("Selects verse text without turning the page", async ({ page }) => {
		const seferPage = new SeferPage(page);
		await seferPage.openSeferViewForPerek(1);
		await seferPage.verifyPesukimAreVisible();
		const selectButton = page.getByRole("button", {
			name: "בחירת טקסט עם העכבר",
		});
		await expect(selectButton).toContainText("אב");
		await expect(
			selectButton.locator(".flipbook-toolbar-mouse-mode-caret"),
		).toBeVisible();
		await expect(
			selectButton.locator(".flipbook-toolbar-mouse-mode-caret"),
		).toHaveCSS("mask-image", /data:image\/png;base64/);
		await expect(selectButton).toHaveAttribute("aria-pressed", "false");
		await selectButton.click();
		await expect(selectButton).toHaveAttribute("aria-pressed", "true");
		const text = page.locator(".he-book .page.current-page article").first();
		const indicator = page.locator(".flipbook-toolbar-indicator");
		await expect(indicator).toHaveValue("א / נ");
		const initialPage = await indicator.inputValue();
		const initialUrl = page.url();
		const word = await text.evaluate((article) => {
			const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
			let node = walker.nextNode();
			while (node && (node.textContent?.trim().length ?? 0) < 8) {
				node = walker.nextNode();
			}
			if (!node) throw new Error("No verse text found");
			const range = document.createRange();
			range.selectNodeContents(node);
			const rect = range.getBoundingClientRect();
			return {
				left: rect.left,
				right: rect.right,
				y: rect.top + rect.height / 2,
			};
		});
		// Drag across an actual Hebrew word in reading order (right to left).
		await page.mouse.move(word.right - 1, word.y);
		await page.mouse.down();
		await page.mouse.move(word.left + 1, word.y, { steps: 15 });
		await page.mouse.up();
		await expect
			.poll(() =>
				page.evaluate(() => window.getSelection()?.toString().length ?? 0),
			)
			.toBeGreaterThan(3);
		await expect(indicator).toHaveValue(initialPage);
		await expect(page).toHaveURL(initialUrl);
		await expect(page.locator(".he-book .page--flipping")).toHaveCount(0);

		// Navigation still works after a selection gesture.
		await page.locator(".flipbook-toolbar-next").click();
		await expect(indicator).not.toHaveValue(initialPage);
	});

	test("Slow drag across verse text still selects it", async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		const seferPage = new SeferPage(page);
		await seferPage.openSeferViewForPerek(1);
		await seferPage.verifyPesukimAreVisible();
		await page.getByRole("button", { name: "בחירת טקסט עם העכבר" }).click();
		const rect = await page
			.locator(".he-book .page.current-page article")
			.first()
			.boundingBox();
		if (!rect) throw new Error("Verse text is not visible");
		const x = rect.x + 60;
		const y = rect.y + 45;
		const indicator = page.locator(".flipbook-toolbar-indicator");
		await expect(indicator).toHaveValue("א / נ");
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.waitForTimeout(500);
		await page.mouse.move(x + 200, y, { steps: 5 });
		expect(await page.locator(".he-book .page--flipping").count()).toBe(0);
		await page.mouse.up();
		await expect
			.poll(() =>
				page.evaluate(() => window.getSelection()?.toString().length ?? 0),
			)
			.toBeGreaterThan(3);
		await expect(indicator).toHaveValue("א / נ");
	});

	test("Fast mouse swipe over verse text turns the page", async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		const seferPage = new SeferPage(page);
		await seferPage.openSeferViewForPerek(1);
		await seferPage.verifyPesukimAreVisible();
		const rect = await page
			.locator(".he-book .page.current-page article")
			.first()
			.boundingBox();
		if (!rect) throw new Error("Verse text is not visible");
		const x = rect.x + 60;
		const y = rect.y + 45;
		expect(
			await page.evaluate(
				({ x, y }) =>
					document.elementFromPoint(x, y)?.closest("article") !== null,
				{ x, y },
			),
		).toBe(true);
		const indicator = page.locator(".flipbook-toolbar-indicator");
		await expect(indicator).toHaveValue("א / נ");
		const before = await indicator.inputValue();
		await fastMouseSwipe(page, x, y, 600);
		await expect(indicator).not.toHaveValue(before);
		expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
			"",
		);
	});

	test("Dragging verse content holds and moves the page before release", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		const seferPage = new SeferPage(page);
		await seferPage.openSeferViewForPerek(1);
		await seferPage.verifyPesukimAreVisible();
		const rect = await page
			.locator(".he-book .page.current-page article")
			.first()
			.boundingBox();
		if (!rect) throw new Error("Verse text is not visible");
		const x = rect.x + 60;
		const y = rect.y + 45;
		expect(
			await page.evaluate(
				({ x, y }) =>
					document.elementFromPoint(x, y)?.closest("article") !== null,
				{ x, y },
			),
		).toBe(true);
		const indicator = page.locator(".flipbook-toolbar-indicator");
		await expect(indicator).toHaveValue("א / נ");
		const foldWidth = () => activePageFoldWidth(page);
		// pageShadow is enabled (alpha.46): the book must not carry the
		// flipbook--no-page-shadow opt-out class.
		await expect(page.locator(".he-book")).not.toHaveClass(
			/flipbook--no-page-shadow/,
		);

		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.waitForTimeout(550);
		await page.mouse.move(x + 80, y, { steps: 8 });
		await expect.poll(foldWidth).toBeGreaterThan(2);
		await page.mouse.move(x + 300, y, { steps: 6 });
		await expect.poll(foldWidth).toBeGreaterThan(10);
		// With pageShadow on, the library writes a crease gradient into
		// --fold-shading on each folded face (skipped entirely when off);
		// the flat face's --inner-shadow-* vars are driven the same way.
		await expect
			.poll(() =>
				page
					.locator(".he-book .page--folded")
					.first()
					.evaluate((el) => el.style.getPropertyValue("--fold-shading")),
			)
			.toContain("gradient");
		// The shading overlays must actually paint: hiding them has to change
		// the rendered fold (they were once stacked under the opaque page
		// content sheet, which left the fold flat, #2331).
		const book = page.locator(".he-book");
		const shaded = await book.screenshot();
		const hideOverlays = await page.addStyleTag({
			content:
				".he-book .page::before, .he-book .page::after { visibility: hidden !important; }",
		});
		const flat = await book.screenshot();
		await hideOverlays.evaluate((el) => el.parentNode?.removeChild(el));
		// Buried overlays still nudge a few anti-aliased glyph edges (~2k
		// channel values); a painted crease darkens a whole band (~13k).
		const [shadedPixels, flatPixels] = await Promise.all(
			[shaded, flat].map((png) => sharp(png).raw().toBuffer()),
		);
		let shadedChannels = 0;
		for (let i = 0; i < shadedPixels.length; i++) {
			if (Math.abs(shadedPixels[i] - flatPixels[i]) > 40) shadedChannels++;
		}
		expect(shadedChannels).toBeGreaterThan(6000);
		const heldAt = await foldWidth();
		await page.waitForTimeout(250);
		expect(await foldWidth()).toBeGreaterThan(10);
		await page.mouse.move(x + 480, y, { steps: 4 });
		await expect
			.poll(async () => Math.abs((await foldWidth()) - heldAt))
			.toBeGreaterThan(10);
		const fartherFoldWidth = await foldWidth();
		await page.waitForTimeout(250);
		await page.mouse.move(x + 200, y, { steps: 8 });
		await expect
			.poll(async () => Math.abs((await foldWidth()) - fartherFoldWidth))
			.toBeGreaterThan(10);
		await expect(indicator).toHaveValue("א / נ");
		await page.mouse.move(x + 600, y, { steps: 3 });
		await page.waitForTimeout(250);
		await page.mouse.up();
		await expect(indicator).toHaveValue("א / נ");
		await expect.poll(foldWidth).toBe(0);
	});

	test("Mouse selection mode can be toggled back to native page dragging", async ({
		page,
	}) => {
		// Reload mounts the lazy book a second time before the drag assertions.
		test.setTimeout(60_000);
		await page.setViewportSize({ width: 1440, height: 900 });
		const seferPage = new SeferPage(page);
		await seferPage.openSeferViewForPerek(1);
		await seferPage.verifyPesukimAreVisible();
		const selectButton = page.getByRole("button", {
			name: "בחירת טקסט עם העכבר",
		});
		await selectButton.click();
		await expect(selectButton).toHaveAttribute("aria-pressed", "true");
		await page.reload();
		await seferPage.verifySeferViewIsOpen();
		await expect(selectButton).toHaveAttribute("aria-pressed", "true");
		await selectButton.click();
		await expect(selectButton).toHaveAttribute("aria-pressed", "false");
		const rect = await page
			.locator(".he-book .page.current-page article")
			.first()
			.boundingBox();
		if (!rect) throw new Error("Verse text is not visible");
		const x = rect.x + 60;
		const y = rect.y + 45;
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(x + 300, y, { steps: 8 });
		await expect.poll(() => activePageFoldWidth(page)).toBeGreaterThan(10);
		await page.mouse.up();
	});

	test("Mouse swipe over verse text turns back to the previous page", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		const seferPage = new SeferPage(page);
		await seferPage.openSeferViewForPerek(2);
		await seferPage.verifyPesukimAreVisible();
		const rect = await page
			.locator(".he-book .page.current-page article")
			.first()
			.boundingBox();
		if (!rect) throw new Error("Verse text is not visible");
		const x = rect.x + rect.width - 40;
		const y = rect.y + 45;
		expect(
			await page.evaluate(
				({ x, y }) =>
					document.elementFromPoint(x, y)?.closest("article") !== null,
				{ x, y },
			),
		).toBe(true);
		const indicator = page.locator(".flipbook-toolbar-indicator");
		await expect(indicator).toHaveValue("ב / נ");
		await fastMouseSwipe(page, x, y, -600);
		await expect(indicator).toHaveValue("א / נ");
	});

	test("keeps book state through a split-window narrow resize", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		await page.setViewportSize({ width: 1024, height: 800 });
		const seferPage = new SeferPage(page);
		await seferPage.navigateToPerek(1);

		// Keyboard operation is part of the responsive reader contract.
		const toggle = page.getByRole("checkbox", { name: "תצוגת ספר" });
		await toggle.focus();
		await page.keyboard.press("Space");
		await seferPage.verifySeferViewIsOpen();

		await page.getByRole("button", { name: 'ספרי התנ"ך' }).click();
		const bookshelf = page.locator("dialog");
		await expect(bookshelf).toBeVisible();

		const paneSelector =
			'.he-book .page.current-page [class*="perekTextScrollWrapper"]';
		const paneIndex = await page.evaluate((selector) => {
			const panes = Array.from(
				document.querySelectorAll<HTMLElement>(selector),
			);
			let widestScrollable = 0;
			for (const [index, pane] of panes.entries()) {
				if (
					pane.scrollHeight - pane.clientHeight >
					(panes[widestScrollable]?.scrollHeight ?? 0) -
						(panes[widestScrollable]?.clientHeight ?? 0)
				) {
					widestScrollable = index;
				}
			}
			return widestScrollable;
		}, paneSelector);
		const pane = page.locator(paneSelector).nth(paneIndex);
		const originalScrollTop = await pane.evaluate((element) => {
			element.scrollTop = Math.min(
				320,
				Math.max(0, element.scrollHeight - element.clientHeight),
			);
			return element.scrollTop;
		});
		expect(originalScrollTop).toBeGreaterThan(0);

		await page.setViewportSize({ width: 600, height: 800 });
		const overlay = page.locator('[class*="seferOverlay"]');
		await expect(toggle).toBeHidden();
		await expect(overlay).toBeHidden();
		await expect(overlay).toHaveAttribute("data-narrow-fallback", "true");
		await expect(bookshelf).toHaveCount(0);
		await expect(page.locator("main.seo-content")).toBeVisible();
		await expect(page.getByRole("main")).toHaveCount(1);
		await expect(page.locator("html")).not.toHaveAttribute("data-book-view");
		await expect(page.locator("html")).not.toHaveAttribute("data-sefer-view");
		const flatScrolls = await page.evaluate(() => {
			const container = document.querySelector<HTMLElement>(
				'[class*="perekContainer"]',
			);
			if (!container) return false;
			container.scrollTop = 120;
			return container.scrollTop > 0;
		});
		expect(flatScrolls).toBe(true);

		await page.setViewportSize({ width: 1024, height: 800 });
		await expect(toggle).toBeVisible();
		await expect(overlay).toBeVisible();
		await expect(overlay).not.toHaveAttribute("data-narrow-fallback");
		await expect(page.locator("html")).toHaveAttribute("data-book-view", "");
		await expect(page.locator("html")).toHaveAttribute("data-sefer-view", "");
		expect(await pane.evaluate((element) => element.scrollTop)).toBe(
			originalScrollTop,
		);
	});

	test("locks outer page scrolling while open and restores it on close", async ({
		page,
	}) => {
		const seferPage = new SeferPage(page);
		await page.goto("/929/1");
		// The flat reader scrolls inside its own container before the book opens.
		const flatScrolls = await page.evaluate(() => {
			const container = document.querySelector<HTMLElement>(
				'[class*="perekContainer"]',
			);
			if (!container) return false;
			container.scrollTop = 400;
			return container.scrollTop > 0;
		});
		expect(flatScrolls).toBe(true);

		await seferPage.openSeferView();
		await expect(page.locator("html")).toHaveAttribute("data-sefer-view", "");
		const lockedOverflow = await page.evaluate(
			() => getComputedStyle(document.documentElement).overflowY,
		);
		expect(lockedOverflow).toBe("hidden");
		// Real wheel input over the book must not move the outer document —
		// programmatic scrollTo is not checked because overflow:hidden still
		// allows it by design; the issue concerns user-driven scrolling.
		await page.mouse.move(720, 450);
		const yBefore = await page.evaluate(() => window.scrollY);
		for (let i = 0; i < 8; i++) {
			await page.mouse.wheel(0, 500);
			await page.waitForTimeout(50);
		}
		expect(await page.evaluate(() => window.scrollY)).toBe(yBefore);

		// The scripture pane inside the book still scrolls from real wheel input.
		const paneBox = await page.evaluate(() => {
			const pane = document.querySelector<HTMLElement>(
				'.he-book .page.current-page [class*="perekTextScrollWrapper"]',
			);
			if (!pane) return null;
			const r = pane.getBoundingClientRect();
			return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
		});
		expect(paneBox).not.toBeNull();
		if (!paneBox) return;
		await page.mouse.move(paneBox.x, paneBox.y);
		for (let i = 0; i < 4; i++) {
			await page.mouse.wheel(0, 400);
			await page.waitForTimeout(50);
		}
		const paneTop = await page.evaluate(
			() =>
				document.querySelector<HTMLElement>(
					'.he-book .page.current-page [class*="perekTextScrollWrapper"]',
				)?.scrollTop ?? -1,
		);
		expect(paneTop).toBeGreaterThan(0);

		// Closing the book unlocks the document and re-enables the flat reader.
		const toggler = page.getByTestId("read-mode-toggler");
		await toggler.click();
		const overlay = page.locator('[class*="seferOverlay"]');
		await expect(overlay).not.toBeVisible();
		await expect(page.locator("html[data-sefer-view]")).toHaveCount(0);
		const unlocked = await page.evaluate(() => {
			const container = document.querySelector<HTMLElement>(
				'[class*="perekContainer"]',
			);
			if (!container) return { overflow: "", scrolls: false };
			container.scrollTop = 400;
			return {
				overflow: getComputedStyle(document.documentElement).overflowY,
				scrolls: container.scrollTop > 0,
			};
		});
		expect(unlocked.overflow).not.toBe("hidden");
		expect(unlocked.scrolls).toBe(true);
	});

	test("synchronizes the tab title with the visible book page and history", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		const seferPage = new SeferPage(page);
		await seferPage.openSeferViewForPerek(1);
		await expect(page).toHaveTitle('בראשית א | תנ"ך על הפרק');

		await page.locator(".flipbook-toolbar-next").click();
		await expect(page).toHaveURL(/\/929\/2\?book/);
		await expect(page).toHaveTitle('בראשית ב | תנ"ך על הפרק');

		await page.locator(".flipbook-toolbar-toc").click();
		await expect
			.poll(() => decodeURIComponent(new URL(page.url()).pathname))
			.toBe("/929/בראשית/תוכן");
		await expect(page).toHaveTitle('ספר בראשית - תוכן העניינים | תנ"ך על הפרק');

		// Browser history restoration returns the matching title.
		await page.goBack();
		await expect(page).toHaveURL(/\/929\/2\?book/);
		await expect(page).toHaveTitle('בראשית ב | תנ"ך על הפרק');

		// Leaving Sefer view opens the current chapter's flat page.
		const toggler = page.getByTestId("read-mode-toggler");
		await toggler.click();
		await expect(page.locator('[class*="seferOverlay"]')).not.toBeVisible();
		await expect(page).toHaveURL(/\/929\/2$/);
		await expect(page.getByRole("heading", { level: 1 })).toHaveText(
			/^בראשית ב -/,
		);
		await expect(page).toHaveTitle('בראשית ב | תנ"ך על הפרק');
	});

	test.describe("Touch swipe", () => {
		test.use({ hasTouch: true });

		test("Swiping verse text drags and turns the page", async ({ page }) => {
			await page.setViewportSize({ width: 1440, height: 900 });
			const seferPage = new SeferPage(page);
			await seferPage.openSeferViewForPerek(2);
			await seferPage.verifyPesukimAreVisible();
			const rect = await page
				.locator(".he-book .page.current-page article")
				.first()
				.boundingBox();
			if (!rect) throw new Error("Verse text is not visible");
			const pageWidth = await page
				.locator(".he-book .page.current-page article")
				.first()
				.evaluate(
					(article) =>
						article.closest<HTMLElement>(".page")?.getBoundingClientRect()
							.width ?? 0,
				);
			expect(pageWidth).toBeGreaterThan(300);
			const x = Math.round(rect.x + rect.width - 40);
			const y = Math.round(rect.y + 45);
			expect(
				await page.evaluate(
					({ x, y }) =>
						document.elementFromPoint(x, y)?.closest("article") !== null,
					{ x, y },
				),
			).toBe(true);
			const indicator = page.locator(".flipbook-toolbar-indicator");
			await expect(indicator).toHaveValue("ב / נ");
			const client = await page.context().newCDPSession(page);
			await client.send("Input.dispatchTouchEvent", {
				type: "touchStart",
				touchPoints: [{ x, y }],
			});
			// Start near the verse's right edge and drag left across the book's
			// midpoint. Finish at 70% of the fold, using the actual page width,
			// so it stays visibly held and release does not depend on velocity.
			// Dragging all the way to the screen edge fully flattens the page.
			for (const offset of [20, 40, 300, 500, Math.round(pageWidth * 1.4)]) {
				await client.send("Input.dispatchTouchEvent", {
					type: "touchMove",
					touchPoints: [{ x: x - offset, y }],
				});
				if (offset === 300) {
					await expect
						.poll(() => activePageFoldWidth(page))
						.toBeGreaterThan(10);
					await page.waitForTimeout(150);
					expect(await activePageFoldWidth(page)).toBeGreaterThan(10);
				}
			}
			// Confirm a real drag beyond halfway before releasing, so completion
			// checks distance rather than a timing-sensitive flick. The folded
			// surface must remain visible even after crossing the midpoint.
			await expect.poll(() => activePageFoldWidth(page)).toBeGreaterThan(10);
			await page.waitForTimeout(150);
			expect(await activePageFoldWidth(page)).toBeGreaterThan(10);
			await expect(indicator).toHaveValue("ב / נ");
			await client.send("Input.dispatchTouchEvent", {
				type: "touchEnd",
				touchPoints: [],
			});
			await expect(indicator).toHaveValue("א / נ");
			await client.detach();
		});
	});

	test.describe("Sefarim without additionals", () => {
		test("Shows pesukim", async ({ page }) => {
			const seferPage = new SeferPage(page);
			await seferPage.openSeferViewForPerek(1); // First perek of Bereshit
			await seferPage.verifySeferViewIsOpen();
			await seferPage.verifyPesukimAreVisible();
		});
	});

	test.describe("Sefarim with additionals", () => {
		test("Shemuel: Shows pesukim", async ({ page }) => {
			const seferPage = new SeferPage(page);
			await seferPage.openSeferViewForPerek(188); // First perek of Shemuel א
			await seferPage.verifySeferViewIsOpen();
			await seferPage.verifyPesukimAreVisible();
		});

		test("Melachim: Shows pesukim", async ({ page }) => {
			const seferPage = new SeferPage(page);
			await seferPage.openSeferViewForPerek(250); // First perek of Melachim א
			await seferPage.verifySeferViewIsOpen();
			await seferPage.verifyPesukimAreVisible();
		});

		test("Ezra: Shows pesukim", async ({ page }) => {
			const seferPage = new SeferPage(page);
			await seferPage.openSeferViewForPerek(764); // First perek of Ezra
			await seferPage.verifySeferViewIsOpen();
			await seferPage.verifyPesukimAreVisible();
		});

		test("Divrei Hayamim: Shows pesukim", async ({ page }) => {
			const seferPage = new SeferPage(page);
			await seferPage.openSeferViewForPerek(727); // First perek of Divrei Hayamim א
			await seferPage.verifySeferViewIsOpen();
			await seferPage.verifyPesukimAreVisible();
		});
	});

	test.describe("Qri/Ktiv rendering", () => {
		test("Shows qri elements with parentheses when different from ktiv", async ({
			page,
		}) => {
			const seferPage = new SeferPage(page);
			// Perek 406 (Mishlei 19) has qri sequences that differ from ktiv
			await seferPage.openSeferViewForPerek(406);
			await seferPage.verifySeferViewIsOpen();
			await seferPage.verifyPesukimAreVisible();
			await seferPage.verifyQriElementsAreVisible();
		});
	});
});

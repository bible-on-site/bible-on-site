import { expect } from "@playwright/test";
import { SeferPage } from "../../../util/playwright/page-objects/sefer-page";
import { test } from "../../../util/playwright/test-fixture";
import { waitForFlipBookNavigationInputReady } from "../../../util/turn-probe";

test.describe("Sefer commentary navigation", () => {
	test.beforeEach(({ skipOnNotWideEnough }) => {
		void skipOnNotWideEnough;
	});

	test.describe("Touch content navigation", () => {
		test.use({ hasTouch: true });
		for (const kind of ["perush", "article"] as const) {
			test(`opens ${kind} on the first tap after a native page swipe`, async ({
				page,
			}) => {
				test.setTimeout(90_000);
				const seferPage = new SeferPage(page);
				await seferPage.openSeferViewForPerek(2);
				await seferPage.verifyPesukimAreVisible();
				await expect(page).toHaveURL(/\/929\/2\?book/);
				await expect(page.locator(".flipbook-toolbar-indicator")).toHaveValue(
					"ב / נ",
				);
				await page.evaluate(() => document.fonts.ready);
				const { x, y } = await page
					.locator('.he-book .page[data-page-index="6"]')
					.getByRole("region", { name: "פירושים ומאמרים" })
					.evaluate((contentPage) => {
						const rect = contentPage.getBoundingClientRect();
						// Start inside the leaf's page-turn grab strip (#2994):
						// the panel keeps its margin on the free outer edge —
						// paddingLeft on a left leaf, paddingRight on a right
						// leaf — so pick whichever side carries it. Carousels
						// may fill the rest of the page, where dragging is never
						// allowed regardless of their height.
						const style = getComputedStyle(contentPage);
						const padLeft = Number.parseFloat(style.paddingLeft);
						const padRight = Number.parseFloat(style.paddingRight);
						return {
							x: Math.round(
								padLeft > padRight
									? rect.left + padLeft / 2
									: rect.right - padRight / 2,
							),
							y: Math.round(rect.top + rect.height * 0.7),
						};
					});
				const distance = await page
					.locator(".he-book")
					.evaluate((book) => book.clientWidth * 0.75);
				expect(
					await page.evaluate(
						({ x, y }) => {
							const target = document.elementFromPoint(x, y);
							return (
								!!target?.closest('.page[data-page-index="6"]') &&
								!target.closest("[data-flipbook-no-flip]")
							);
						},
						{ x, y },
					),
				).toBe(true);
				const client = await page.context().newCDPSession(page);
				await client.send("Input.dispatchTouchEvent", {
					type: "touchStart",
					touchPoints: [{ x, y }],
				});
				for (let step = 1; step <= 12; step++) {
					await client.send("Input.dispatchTouchEvent", {
						type: "touchMove",
						touchPoints: [{ x: x - Math.round((step * distance) / 12), y }],
					});
					if (step === 6) {
						await expect(
							page.locator(".he-book .page.page--folded.page--flipping"),
						).toHaveCount(2);
					}
				}
				// Complete the held turn by distance, independent of CI's input speed.
				// Flick velocity has separate mouse/touch gesture coverage.
				await page.waitForTimeout(200);
				await client.send("Input.dispatchTouchEvent", {
					type: "touchEnd",
					touchPoints: [],
				});
				await expect(page.locator(".flipbook-toolbar-indicator")).toHaveValue(
					"א / נ",
				);
				const blank = page.locator('.he-book .page[data-page-index="4"]');
				if (kind === "article") {
					await blank.getByRole("tab", { name: "מאמרים" }).tap();
				}
				const item =
					kind === "article"
						? blank.locator("a#article-1")
						: blank.getByRole("button", { name: /בחירת רש"י/ });
				await item.tap();
				await expect(
					blank.getByText(kind === "article" ? "פתיחה" : /אמר רבי יצחק/),
				).toBeVisible({ timeout: 30_000 });
				await expect
					.poll(() => decodeURIComponent(new URL(page.url()).pathname))
					.toBe(kind === "article" ? "/929/1/1" : "/929/1");
			});
		}
	});

	for (const mouseMode of ["turn", "select"] as const) {
		for (const kind of ["perush", "article"] as const) {
			test(`handles ${kind} after paging in mouse ${mouseMode} mode`, async ({
				page,
			}) => {
				test.skip(
					Boolean(process.env.CI) && kind === "perush" && mouseMode === "turn",
					"Intermittent Sefer panel content: https://github.com/bible-on-site/bible-on-site/issues/3081",
				);
				test.setTimeout(90_000);
				const seferPage = new SeferPage(page);
				await seferPage.openSeferViewForPerek(1);
				await page.locator(".flipbook-toolbar-next").click();
				await expect(page).toHaveURL(/\/929\/2\?book/);
				await page.locator(".flipbook-toolbar-prev").click();
				await expect(page).toHaveURL(/\/929\/1\?book/);
				if (mouseMode === "select") {
					await page
						.getByRole("button", { name: "בחירת טקסט עם העכבר" })
						.click();
				}
				await page.locator(".he-book").evaluate((book) => {
					book.setAttribute("data-navigation-marker", "same-book");
				});
				const blank = page.locator('.he-book .page[data-page-index="4"]');
				if (kind === "article") {
					await blank.getByRole("tab", { name: "מאמרים" }).click();
				}
				const item =
					kind === "article"
						? blank.locator("a#article-1")
						: blank.getByRole("button", { name: /בחירת רש"י/ });
				const back = blank.getByRole("button", {
					name: kind === "article" ? "חזרה למאמרים" : "→ חזרה לפרשנים",
				});
				await item.click();
				if (kind === "perush") {
					await expect(blank.getByText(/אמר רבי יצחק/)).toBeVisible();
					await expect(item).toHaveAttribute("aria-pressed", "true");
					await expect(page).toHaveURL(/\/929\/1\?book/);
					await expect(blank.locator('[class*="deepHeader"]')).toHaveCount(0);
					await item.click();
					await expect(item).toHaveAttribute("aria-pressed", "false");
					await expect(blank.locator("[data-perush-pasuk]")).toHaveCount(0);
					return;
				}
				await expect(back).toBeVisible({ timeout: 30_000 });
				await expect(
					blank.getByText(kind === "article" ? "פתיחה" : /אמר רבי יצחק/),
				).toBeVisible();
				await expect
					.poll(() => decodeURIComponent(new URL(page.url()).pathname))
					.toBe(kind === "article" ? "/929/1/1" : '/929/1/רש"י');
				await page.goBack();
				await expect(page).toHaveURL(/\/929\/1\?book/);
				await expect(back).toHaveCount(0);
				await expect(item).toBeVisible();
				await page.goForward();
				await expect(back).toBeVisible({ timeout: 30_000 });
				await expect(page.locator(".he-book")).toHaveAttribute(
					"data-navigation-marker",
					"same-book",
				);
				await back.click();
				await expect(item).toBeVisible();
				await expect(page).toHaveURL(/\/929\/1\?book/);
			});
		}
	}

	test("keeps the articles masonry scroll across open, back, and browser Back", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		const seferPage = new SeferPage(page);
		await seferPage.openSeferViewForPerek(1);
		const blank = page.locator('.he-book .page[data-page-index="4"]');
		await blank.getByRole("tab", { name: "מאמרים" }).click();
		const scroller = blank.locator('[class*="articlesScroll"]');
		const back = blank.getByRole("button", { name: "חזרה למאמרים" });

		// Scroll the masonry off its top edge.
		const position = await scroller.evaluate((el) => {
			el.scrollTop = Math.min(300, el.scrollHeight - el.clientHeight);
			return el.scrollTop;
		});
		test.skip(position <= 0, "the masonry fits without scrolling");

		// DOM click() never scrolls the card into view, so the grid stays
		// put while the article opens over it.
		await blank
			.locator("a#article-1")
			.evaluate((el: HTMLElement) => el.click());
		await expect(back).toBeVisible({ timeout: 30_000 });
		await back.click();
		await expect(blank.locator("a#article-1")).toBeVisible();
		await expect
			.poll(() => scroller.evaluate((el) => el.scrollTop))
			.toBe(position);

		// The same position must survive leaving through the browser Back.
		await blank
			.locator("a#article-1")
			.evaluate((el: HTMLElement) => el.click());
		await expect(back).toBeVisible({ timeout: 30_000 });
		await page.goBack();
		await expect(blank.locator("a#article-1")).toBeVisible();
		await expect
			.poll(() => scroller.evaluate((el) => el.scrollTop))
			.toBe(position);
	});

	test("justifies the open commentary body like the perek pesukim", async ({
		page,
	}) => {
		test.skip(
			Boolean(process.env.CI),
			"Intermittent Sefer panel content: https://github.com/bible-on-site/bible-on-site/issues/3081",
		);
		test.setTimeout(90_000);
		const seferPage = new SeferPage(page);
		await seferPage.openSeferViewForPerek(1);
		const blank = page.locator('.he-book .page[data-page-index="4"]');
		await blank.getByRole("button", { name: /בחירת רש"י/ }).click();
		await expect(blank.getByRole("button", { name: 'בחירת רש"י' })).toBeVisible(
			{ timeout: 30_000 },
		);

		await expect(blank.getByText(/אמר רבי יצחק/)).toBeVisible();
		const alignmentOf = (locator: import("@playwright/test").Locator) =>
			locator.evaluate((el) => {
				const style = getComputedStyle(el);
				return {
					textAlign: style.textAlign,
					textAlignLast: style.textAlignLast,
				};
			});

		const noteAlignment = await alignmentOf(
			blank.locator('[data-sefer-perush] [class*="noteContent"]').first(),
		);
		const perekAlignment = await alignmentOf(
			page
				.locator(
					'.he-book .page[data-page-index="3"] article[class*="perekText"]',
				)
				.first(),
		);
		await test.info().attach("commentary-justified-like-pesukim", {
			body: await blank.screenshot(),
			contentType: "image/png",
		});
		expect(noteAlignment).toEqual(perekAlignment);
	});

	test.describe("Bidirectional pasuk navigation", () => {
		test("synchronizes scrolling in both directions only while the preference is on", async ({
			page,
		}) => {
			test.setTimeout(90_000);
			await page.addInitScript(() => {
				localStorage.setItem(
					"seferScrollSync",
					JSON.stringify({ enabled: true }),
				);
			});
			// The fixture has notes only on the first two pesukim. A short
			// viewport plus all three fixture perushim gives the sparse panel
			// enough scrollable range for the final group to reach the reading
			// line, so reverse synchronization is exercised with real geometry
			// instead of an impossible clamped position.
			await page.setViewportSize({ width: 1280, height: 400 });
			const seferPage = new SeferPage(page);
			await seferPage.openSeferViewForPerek(1);
			const perekPage = page.locator('.he-book .page[data-page-index="3"]');
			const blank = page.locator('.he-book .page[data-page-index="4"]');
			await blank.getByRole("button", { name: /בחירת רש"י/ }).click();
			await blank.getByRole("button", { name: /בחירת אבן עזרא/ }).click();
			await blank.getByRole("button", { name: /בחירת תרגום אונקלוס/ }).click();
			await expect(blank.locator("[data-perush-pasuk]").first()).toBeAttached({
				timeout: 30_000,
			});
			await page.evaluate(() => document.fonts.ready);
			const initialUrl = page.url();
			const initialPage = await page
				.locator(".flipbook-toolbar-indicator")
				.inputValue();

			const coverage = await page.evaluate(() => {
				const panel = document.querySelector(
					'.he-book .page[data-page-index="4"] [data-sefer-perush-perek="1"]',
				);
				const scripture = document.querySelector(
					'.he-book .page[data-page-index="3"] [data-sefer-scripture-scroll]',
				);
				const covered = [
					...(panel?.querySelectorAll("[data-perush-pasuk]") ?? []),
				]
					.map((el) => Number(el.getAttribute("data-perush-pasuk")))
					.filter(Number.isInteger);
				const missing = [
					...(scripture?.querySelectorAll("[data-sefer-pasuk]") ?? []),
				]
					.map((el) => Number(el.getAttribute("data-sefer-pasuk")))
					.find((pasuk) => !covered.includes(pasuk));
				return { covered, missing };
			});
			expect(coverage.covered.length).toBeGreaterThan(1);
			const firstCoveredPasuk = coverage.covered[0];
			const lastCoveredPasuk = coverage.covered.at(-1) as number;

			const scrollPaneToPasuk = (
				pane: "scripture" | "commentary",
				pasuk: number,
			) =>
				page.evaluate(
					({ pane: paneName, pasuk: target }) => {
						const pageIndex = paneName === "scripture" ? "3" : "4";
						const scrollAttr =
							paneName === "scripture"
								? "data-sefer-scripture-scroll"
								: "data-sefer-commentary-scroll";
						const targetAttr =
							paneName === "scripture"
								? "data-sefer-pasuk"
								: "data-perush-pasuk";
						const scroller = document.querySelector<HTMLElement>(
							`.he-book .page[data-page-index="${pageIndex}"] [${scrollAttr}]`,
						);
						const element = scroller?.querySelector<HTMLElement>(
							`[${targetAttr}="${target}"]`,
						);
						if (!scroller || !element) return null;
						const before = scroller.scrollTop;
						scroller.scrollTop +=
							element.getBoundingClientRect().top -
							scroller.getBoundingClientRect().top -
							16;
						return { before, after: scroller.scrollTop };
					},
					{ pane, pasuk },
				);
			const paneGeometry = (pane: "scripture" | "commentary", pasuk: number) =>
				page.evaluate(
					({ pane: paneName, pasuk: target }) => {
						const pageIndex = paneName === "scripture" ? "3" : "4";
						const scrollAttr =
							paneName === "scripture"
								? "data-sefer-scripture-scroll"
								: "data-sefer-commentary-scroll";
						const targetAttr =
							paneName === "scripture"
								? "data-sefer-pasuk"
								: "data-perush-pasuk";
						const scroller = document.querySelector<HTMLElement>(
							`.he-book .page[data-page-index="${pageIndex}"] [${scrollAttr}]`,
						);
						const element = scroller?.querySelector<HTMLElement>(
							`[${targetAttr}="${target}"]`,
						);
						if (!scroller || !element) return null;
						const scrollerRect = scroller.getBoundingClientRect();
						const elementRect = element.getBoundingClientRect();
						const maxScrollTop = Math.max(
							0,
							scroller.scrollHeight - scroller.clientHeight,
						);
						const desiredScrollTop =
							scroller.scrollTop + elementRect.top - scrollerRect.top - 16;
						return {
							anchorDistance: Math.abs(elementRect.top - scrollerRect.top - 16),
							canAlign:
								desiredScrollTop >= 0 && desiredScrollTop <= maxScrollTop,
							maxScrollTop,
							scrollTop: scroller.scrollTop,
							targetScrollTop: Math.min(
								Math.max(desiredScrollTop, 0),
								maxScrollTop,
							),
							visible:
								elementRect.bottom > scrollerRect.top &&
								elementRect.top < scrollerRect.bottom,
						};
					},
					{ pane, pasuk },
				);
			const geometry = async (
				pane: "scripture" | "commentary",
				pasuk: number,
			) => {
				const result = await paneGeometry(pane, pasuk);
				if (!result)
					throw new Error(`Missing ${pane} geometry for pasuk ${pasuk}`);
				return result;
			};
			const anchorDistance = async (
				pane: "scripture" | "commentary",
				pasuk: number,
			) => (await geometry(pane, pasuk)).anchorDistance;
			const settleSync = () =>
				page.evaluate(
					() =>
						new Promise<void>((resolve) =>
							requestAnimationFrame(() =>
								requestAnimationFrame(() => resolve()),
							),
						),
				);

			// Scripture → commentary: correct synchronization writes the clamped
			// scroll position even when a group cannot physically reach the line.
			const firstGeometry = await geometry("commentary", firstCoveredPasuk);
			const lastGeometry = await geometry("commentary", lastCoveredPasuk);
			expect(lastGeometry.targetScrollTop).toBeGreaterThan(
				firstGeometry.targetScrollTop,
			);
			const scriptureWrite = await scrollPaneToPasuk(
				"scripture",
				lastCoveredPasuk,
			);
			expect(scriptureWrite?.after).toBeGreaterThan(
				scriptureWrite?.before ?? 0,
			);
			await expect
				.poll(async () =>
					Math.abs(
						(await geometry("commentary", lastCoveredPasuk)).scrollTop -
							lastGeometry.targetScrollTop,
					),
				)
				.toBeLessThan(1);
			if (!lastGeometry.canAlign) {
				expect((await geometry("commentary", lastCoveredPasuk)).visible).toBe(
					true,
				);
			}
			await test.info().attach("sefer-scroll-sync-scripture-to-commentary", {
				body: await page.screenshot(),
				contentType: "image/png",
			});

			// Scrolling back to the first covered pasuk pulls commentary back to
			// its clamped start. That group begins inside the pane's top padding,
			// so exact line alignment would require an impossible negative scroll.
			await scrollPaneToPasuk("scripture", firstCoveredPasuk);
			await expect
				.poll(async () =>
					Math.abs(
						(await geometry("commentary", firstCoveredPasuk)).scrollTop -
							firstGeometry.targetScrollTop,
					),
				)
				.toBeLessThan(1);
			if (!firstGeometry.canAlign) {
				expect((await geometry("commentary", firstCoveredPasuk)).visible).toBe(
					true,
				);
			}
			expect(page.url()).toBe(initialUrl);
			await expect(page.locator(".flipbook-toolbar-indicator")).toHaveValue(
				initialPage,
			);

			// Sparse commentary stays put through a pasuk with no matching group.
			if (coverage.missing != null) {
				const beforeMissing = await blank
					.locator("[data-sefer-commentary-scroll]")
					.evaluate((el) => el.scrollTop);
				await scrollPaneToPasuk("scripture", coverage.missing);
				await settleSync();
				expect(
					await blank
						.locator("[data-sefer-commentary-scroll]")
						.evaluate((el) => el.scrollTop),
				).toBe(beforeMissing);
			}

			// Commentary → scripture: the controlled short viewport leaves enough
			// commentary after the final group for it to become the active source,
			// so scrolling it pulls the canonical pasuk exactly into view.
			expect(lastGeometry.canAlign).toBe(true);
			await scrollPaneToPasuk("commentary", lastCoveredPasuk);
			await expect
				.poll(() => anchorDistance("scripture", lastCoveredPasuk))
				.toBeLessThan(4);
			await test.info().attach("sefer-scroll-sync-commentary-to-scripture", {
				body: await page.screenshot(),
				contentType: "image/png",
			});

			// Move commentary away from the final group before disabling. That
			// makes the post-disable reverse scroll below a real input instead of a
			// no-op write to the position synchronization had already reached.
			await scrollPaneToPasuk("commentary", firstCoveredPasuk);
			await settleSync();

			// Turning the preference off in תצוגה immediately restores independent
			// scrolling while keeping both panes usable.
			await page
				.getByRole("button", { name: "הגדרות קריאה", exact: true })
				.click();
			const syncToggle = page.getByRole("checkbox", {
				name: "גלילה מסונכרנת של הפרק והפירושים",
			});
			await expect(syncToggle).toBeChecked();
			await syncToggle.click();
			await expect
				.poll(() =>
					page.evaluate(() =>
						JSON.parse(localStorage.getItem("seferScrollSync") ?? "null"),
					),
				)
				.toEqual({ enabled: false });
			await page.getByRole("button", { name: "סגירת הגדרות" }).click();
			const scriptureBeforeDisabled = await perekPage
				.locator("[data-sefer-scripture-scroll]")
				.evaluate((el) => el.scrollTop);
			// Return to the final commentary group: if synchronization were still
			// live, this reverse scroll would pull scripture forward instead of
			// preserving the disabled position.
			await scrollPaneToPasuk("commentary", lastCoveredPasuk);
			await settleSync();
			expect(
				await perekPage
					.locator("[data-sefer-scripture-scroll]")
					.evaluate((el) => el.scrollTop),
			).toBe(scriptureBeforeDisabled);

			// Re-enable before testing the tab boundary: מאמרים is not an open
			// commentary even while the preference itself is on.
			await page
				.getByRole("button", { name: "הגדרות קריאה", exact: true })
				.click();
			await page
				.getByRole("checkbox", {
					name: "גלילה מסונכרנת של הפרק והפירושים",
				})
				.click();
			await page.getByRole("button", { name: "סגירת הגדרות" }).click();
			await blank.getByRole("tab", { name: "מאמרים" }).click();
			const hiddenCommentaryPosition = await blank
				.locator("[data-sefer-commentary-scroll]")
				.evaluate((el) => el.scrollTop);
			await scrollPaneToPasuk("scripture", firstCoveredPasuk);
			await settleSync();
			expect(
				await blank
					.locator("[data-sefer-commentary-scroll]")
					.evaluate((el) => el.scrollTop),
			).toBe(hiddenCommentaryPosition);
			await blank.getByRole("tab", { name: "פירושים" }).click();
			await expect(blank.locator("[data-perush-pasuk]").first()).toBeVisible();

			// The very first scroll after reopening פירושים must already sync the
			// facing pane. Nudging scripture keeps the same first covered pasuk at
			// the reading line, so only a live listener can pull commentary back
			// from the hidden position it kept while מאמרים was active.
			const reopenedFirstGeometry = await geometry(
				"commentary",
				firstCoveredPasuk,
			);
			const reopenedInitialPosition = await blank
				.locator("[data-sefer-commentary-scroll]")
				.evaluate((el) => el.scrollTop);
			expect(
				Math.abs(reopenedInitialPosition - hiddenCommentaryPosition),
			).toBeLessThan(1);
			expect(
				Math.abs(
					reopenedFirstGeometry.targetScrollTop - reopenedInitialPosition,
				),
			).toBeGreaterThan(1);
			await perekPage
				.locator("[data-sefer-scripture-scroll]")
				.evaluate((el) => {
					el.scrollTop += 1;
				});
			await settleSync();
			await expect
				.poll(async () =>
					Math.abs(
						(await geometry("commentary", firstCoveredPasuk)).scrollTop -
							reopenedFirstGeometry.targetScrollTop,
					),
				)
				.toBeLessThan(1);
			const reopenedSyncedPosition = await blank
				.locator("[data-sefer-commentary-scroll]")
				.evaluate((el) => el.scrollTop);
			expect(
				Math.abs(reopenedSyncedPosition - hiddenCommentaryPosition),
			).toBeGreaterThan(1);
			expect(page.url()).toBe(initialUrl);
			await expect(page.locator(".flipbook-toolbar-indicator")).toHaveValue(
				initialPage,
			);
		});

		test("uses bottom-visible pesukim and ignores commentary layout clamps", async ({
			page,
		}) => {
			test.setTimeout(90_000);
			await page.addInitScript(() => {
				localStorage.setItem(
					"seferScrollSync",
					JSON.stringify({ enabled: true }),
				);
			});
			await page.setViewportSize({ width: 1280, height: 700 });
			const seferPage = new SeferPage(page);
			await seferPage.openSeferViewForPerek(1);
			const perekPage = page.locator('.he-book .page[data-page-index="3"]');
			const blank = page.locator('.he-book .page[data-page-index="4"]');
			await blank.getByRole("button", { name: /בחירת רש"י/ }).click();
			await blank.getByRole("button", { name: /בחירת אבן עזרא/ }).click();
			await blank.getByRole("button", { name: /בחירת תרגום אונקלוס/ }).click();
			await expect(blank.locator("[data-perush-pasuk]").first()).toBeAttached({
				timeout: 30_000,
			});
			await page.evaluate(() => document.fonts.ready);
			const settleSync = () =>
				page.evaluate(
					() =>
						new Promise<void>((resolve) =>
							requestAnimationFrame(() =>
								requestAnimationFrame(() => resolve()),
							),
						),
				);
			const anchorDistance = (pasuk: number) =>
				page.evaluate((target) => {
					const scroller = document.querySelector<HTMLElement>(
						'.he-book .page[data-page-index="3"] [data-sefer-scripture-scroll]',
					);
					const element = scroller?.querySelector<HTMLElement>(
						`[data-sefer-pasuk="${target}"]`,
					);
					if (!scroller || !element) return Number.POSITIVE_INFINITY;
					return Math.abs(
						element.getBoundingClientRect().top -
							scroller.getBoundingClientRect().top -
							16,
					);
				}, pasuk);

			const coverage = await page.evaluate(() => {
				const panel = document.querySelector(
					'.he-book .page[data-page-index="4"] [data-sefer-perush-perek="1"]',
				);
				const scripture = document.querySelector(
					'.he-book .page[data-page-index="3"] [data-sefer-scripture-scroll]',
				);
				const covered = [
					...(panel?.querySelectorAll("[data-perush-pasuk]") ?? []),
				]
					.map((el) => Number(el.getAttribute("data-perush-pasuk")))
					.filter(Number.isInteger);
				const scripturePesukim = [
					...(scripture?.querySelectorAll("[data-sefer-pasuk]") ?? []),
				]
					.map((el) => Number(el.getAttribute("data-sefer-pasuk")))
					.filter(Number.isInteger);
				return {
					covered,
					missing: scripturePesukim.find((pasuk) => !covered.includes(pasuk)),
					scripturePesukim,
				};
			});
			expect(coverage.covered.length).toBeGreaterThan(1);
			// The small fixture leaves uncovered pesukim, but the full perushim
			// dataset can cover the whole perek. There the probe below temporarily
			// retires the chosen natural target mapping; never choose pasuk 1
			// because the long-note spacer lives inside that group.
			const reverseProbePasuk = coverage.missing ?? coverage.covered[1];
			const forwardProbePasuk = coverage.scripturePesukim.findLast(
				(pasuk) => pasuk !== reverseProbePasuk,
			);
			if (forwardProbePasuk == null) {
				throw new Error("The fixture needs a distinct forward probe pasuk");
			}
			expect(forwardProbePasuk).not.toBe(reverseProbePasuk);

			// Give the first commentary group enough height that the short final
			// group cannot reach the reading line at the pane's bottom. The spacer
			// models a long Rashi note; removal below uses the real selection UI.
			expect(
				await page.evaluate(() => {
					const commentary = document.querySelector<HTMLElement>(
						'.he-book .page[data-page-index="4"] [data-sefer-commentary-scroll]',
					);
					const firstGroup = commentary?.querySelector<HTMLElement>(
						'[data-perush-pasuk="1"]',
					);
					const rashi = [...(firstGroup?.children ?? [])].find((element) =>
						element.textContent?.includes('רש"י'),
					);
					if (!rashi) return false;
					const spacer = document.createElement("div");
					spacer.style.height = "1200px";
					rashi.appendChild(spacer);
					return true;
				}),
			).toBe(true);
			await settleSync();

			// Reverse direction: prefer a scripture pasuk with no natural
			// commentary target. When full data covers every pasuk, the injection
			// retires the chosen natural target attribute first, creating the same
			// single-target condition without detaching React-managed content. If
			// synchronization aligns that pasuk while the probe's top is trapped
			// below the reading line, the source must have come from the
			// bottom-visible fallback rather than ordinary line selection.
			expect(
				await page.evaluate((pasuk) => {
					const scroller = document.querySelector<HTMLElement>(
						'.he-book .page[data-page-index="4"] [data-sefer-commentary-scroll]',
					);
					const source = scroller?.querySelector<HTMLElement>(
						"[data-perush-pasuk]",
					);
					if (!scroller || !source) return false;
					for (const natural of scroller.querySelectorAll(
						`[data-perush-pasuk="${pasuk}"]`,
					)) {
						natural.setAttribute(
							"data-bottom-clamp-disabled-pasuk",
							String(pasuk),
						);
						natural.removeAttribute("data-perush-pasuk");
					}
					const probe = document.createElement("div");
					probe.className = source.className;
					probe.setAttribute("data-perush-pasuk", String(pasuk));
					probe.setAttribute("data-bottom-clamp-probe", "");
					probe.textContent = "bottom clamp probe";
					scroller.appendChild(probe);
					return true;
				}, reverseProbePasuk),
			).toBe(true);
			await settleSync();
			const reverseProbe = await page.evaluate((pasuk) => {
				const scroller = document.querySelector<HTMLElement>(
					'.he-book .page[data-page-index="4"] [data-sefer-commentary-scroll]',
				);
				const targets = [
					...(scroller?.querySelectorAll<HTMLElement>(
						`[data-perush-pasuk="${pasuk}"]`,
					) ?? []),
				];
				const target = targets[0];
				if (!scroller || !target) return null;
				scroller.scrollTop = Math.max(
					0,
					scroller.scrollHeight - scroller.clientHeight,
				);
				const scrollerRect = scroller.getBoundingClientRect();
				const targetRect = target.getBoundingClientRect();
				return {
					maxScrollTop: scroller.scrollTop,
					targetCount: targets.length,
					topDelta: targetRect.top - scrollerRect.top - 16,
					visible:
						targetRect.bottom > scrollerRect.top &&
						targetRect.top < scrollerRect.bottom,
				};
			}, reverseProbePasuk);
			expect(reverseProbe?.maxScrollTop).toBeGreaterThan(100);
			expect(reverseProbe?.targetCount).toBe(1);
			expect(reverseProbe?.visible).toBe(true);
			expect(reverseProbe?.topDelta).toBeGreaterThan(4);
			await expect
				.poll(() => anchorDistance(reverseProbePasuk))
				.toBeLessThan(4);
			// Forward direction: copy the compact probe as a geometry-only target
			// for a different deep scripture pasuk. Full perushim data can already
			// cover that pasuk, so retire its natural mapping while the copy is
			// present; both the engine and the assertion then exercise the same
			// single target. Movement of the commentary scroller — not mere
			// visibility — proves the bottom-visible scripture pasuk became the
			// sync source.
			const injected = await page.evaluate(
				({ sourcePasuk, targetPasuk }) => {
					const scroller = document.querySelector<HTMLElement>(
						'.he-book .page[data-page-index="4"] [data-sefer-commentary-scroll]',
					);
					const source = scroller?.querySelector<HTMLElement>(
						`[data-perush-pasuk="${sourcePasuk}"]`,
					);
					if (!scroller || !source) return false;
					for (const natural of scroller.querySelectorAll(
						`[data-perush-pasuk="${targetPasuk}"]`,
					)) {
						natural.setAttribute(
							"data-bottom-clamp-disabled-forward-pasuk",
							String(targetPasuk),
						);
						natural.removeAttribute("data-perush-pasuk");
					}
					const copy = source.cloneNode(true) as HTMLElement;
					copy.setAttribute("data-perush-pasuk", String(targetPasuk));
					scroller.appendChild(copy);
					return true;
				},
				{
					sourcePasuk: reverseProbePasuk,
					targetPasuk: forwardProbePasuk,
				},
			);
			expect(injected).toBe(true);
			await page.evaluate(() => {
				const scroller = document.querySelector<HTMLElement>(
					'.he-book .page[data-page-index="4"] [data-sefer-commentary-scroll]',
				);
				for (const natural of scroller?.querySelectorAll(
					"[data-bottom-clamp-disabled-pasuk]",
				) ?? []) {
					const pasuk = natural.getAttribute(
						"data-bottom-clamp-disabled-pasuk",
					);
					if (pasuk) natural.setAttribute("data-perush-pasuk", pasuk);
					natural.removeAttribute("data-bottom-clamp-disabled-pasuk");
				}
			});
			await settleSync();
			// Reverse synchronization leaves commentary at the clamped bottom. Return
			// it to the top first so the forward assertion measures a real write
			// rather than a no-op against the same clamp.
			await page.evaluate(() => {
				const scroller = document.querySelector<HTMLElement>(
					'.he-book .page[data-page-index="4"] [data-sefer-commentary-scroll]',
				);
				if (scroller) scroller.scrollTop = 0;
			});
			await settleSync();
			const commentaryBeforeForward = await page.evaluate(() => {
				const scroller = document.querySelector<HTMLElement>(
					'.he-book .page[data-page-index="4"] [data-sefer-commentary-scroll]',
				);
				return scroller?.scrollTop ?? 0;
			});
			const forwardProbe = await page.evaluate((lastPasuk) => {
				const scroller = document.querySelector<HTMLElement>(
					'.he-book .page[data-page-index="3"] [data-sefer-scripture-scroll]',
				);
				const target = scroller?.querySelector<HTMLElement>(
					`[data-sefer-pasuk="${lastPasuk}"]`,
				);
				if (!scroller || !target) return null;
				scroller.scrollTop = Math.max(
					0,
					scroller.scrollHeight - scroller.clientHeight,
				);
				const scrollerRect = scroller.getBoundingClientRect();
				const targetRect = target.getBoundingClientRect();
				return {
					maxScrollTop: scroller.scrollTop,
					topDelta: targetRect.top - scrollerRect.top - 16,
					visible:
						targetRect.bottom > scrollerRect.top &&
						targetRect.top < scrollerRect.bottom,
				};
			}, forwardProbePasuk);
			expect(forwardProbe?.maxScrollTop).toBeGreaterThan(100);
			expect(forwardProbe?.visible).toBe(true);
			expect(forwardProbe?.topDelta).toBeGreaterThan(4);
			await expect
				.poll(() =>
					page.evaluate(() => {
						const scroller = document.querySelector<HTMLElement>(
							'.he-book .page[data-page-index="4"] [data-sefer-commentary-scroll]',
						);
						return scroller?.scrollTop ?? 0;
					}),
				)
				.toBeGreaterThan(commentaryBeforeForward + 20);
			await expect
				.poll(() =>
					page.evaluate((lastPasuk) => {
						const scroller = document.querySelector<HTMLElement>(
							'.he-book .page[data-page-index="4"] [data-sefer-commentary-scroll]',
						);
						if (!scroller) return false;
						const target = [
							...scroller.querySelectorAll<HTMLElement>(
								`[data-perush-pasuk="${lastPasuk}"]`,
							),
						].at(-1);
						if (!target) return false;
						const scrollerRect = scroller.getBoundingClientRect();
						const targetRect = target.getBoundingClientRect();
						return (
							targetRect.bottom > scrollerRect.top &&
							targetRect.top < scrollerRect.bottom
						);
					}, forwardProbePasuk),
				)
				.toBe(true);

			// Return the commentary pane to its React-managed target structure before
			// exercising the real selection UI. The spacer stays: it is the long
			// Rashi layout needed by the removal regression below.
			await page.evaluate(() => {
				for (const natural of document.querySelectorAll(
					"[data-bottom-clamp-disabled-forward-pasuk]",
				)) {
					const pasuk = natural.getAttribute(
						"data-bottom-clamp-disabled-forward-pasuk",
					);
					if (pasuk) natural.setAttribute("data-perush-pasuk", pasuk);
					natural.removeAttribute("data-bottom-clamp-disabled-forward-pasuk");
				}
				for (const probe of document.querySelectorAll(
					"[data-bottom-clamp-probe]",
				)) {
					probe.remove();
				}
			});
			await settleSync();

			// Deselecting Rashi removes the long note and lets the browser clamp
			// the commentary. That layout clamp is not reader input: scripture must
			// stay at the bottom instead of being pulled back to an earlier pasuk.
			const scriptureBeforeRemoval = await perekPage
				.locator("[data-sefer-scripture-scroll]")
				.evaluate((el) => el.scrollTop);
			const commentaryBeforeRemoval = await blank
				.locator("[data-sefer-commentary-scroll]")
				.evaluate((el) => ({
					scrollHeight: el.scrollHeight,
					scrollTop: el.scrollTop,
				}));
			const rashiToggle = blank.getByRole("button", { name: /בחירת רש"י/ });
			await rashiToggle.click();
			await expect(rashiToggle).toHaveAttribute("aria-pressed", "false");
			await settleSync();
			const scriptureAfterRemoval = await perekPage
				.locator("[data-sefer-scripture-scroll]")
				.evaluate((el) => el.scrollTop);
			const commentaryAfterRemoval = await blank
				.locator("[data-sefer-commentary-scroll]")
				.evaluate((el) => ({
					scrollHeight: el.scrollHeight,
					scrollTop: el.scrollTop,
				}));
			expect(commentaryAfterRemoval.scrollHeight).toBeLessThan(
				commentaryBeforeRemoval.scrollHeight,
			);
			expect(commentaryAfterRemoval.scrollTop).toBeLessThan(
				commentaryBeforeRemoval.scrollTop,
			);
			expect(
				Math.abs(scriptureAfterRemoval - scriptureBeforeRemoval),
			).toBeLessThan(1);
		});

		test("jumps between scripture pasuk numbers and the open perush in both directions", async ({
			page,
		}) => {
			test.setTimeout(90_000);
			const seferPage = new SeferPage(page);
			await seferPage.openSeferViewForPerek(1);
			const perekPage = page.locator('.he-book .page[data-page-index="3"]');
			const blank = page.locator('.he-book .page[data-page-index="4"]');
			await blank.getByRole("button", { name: /בחירת רש"י/ }).click();
			await expect(
				blank.getByRole("button", { name: 'בחירת רש"י' }),
			).toBeVisible({ timeout: 30_000 });
			const perushUrl = page.url();

			// Deepest commentary pasuk, so its group starts below the fold.
			const pasuk = await blank
				.locator("[data-perush-pasuk]")
				.last()
				.getAttribute("data-perush-pasuk");
			expect(pasuk).toBeTruthy();

			// Scripture → perush: the group scrolls into view and is highlighted.
			await perekPage
				.locator(`[data-sefer-pasuk="${pasuk}"]`)
				.getByRole("button", { name: /מעבר לפירוש/ })
				.click();
			const group = blank.locator(`[data-perush-pasuk="${pasuk}"]`);
			await expect(group).toHaveAttribute("data-pasuk-highlight", "");
			await expect(group).toHaveAttribute("aria-current", "location");
			await expect(group).toBeInViewport();
			// The perush stays open and the book route is untouched.
			await expect(
				blank.getByRole("button", { name: 'בחירת רש"י' }),
			).toBeVisible();
			expect(page.url()).toBe(perushUrl);
			await test.info().attach("scripture-pasuk-click-jumps-to-perush-group", {
				body: await page.screenshot(),
				contentType: "image/png",
			});

			// Perush → scripture: the pasuk in the perek text highlights in place.
			await group.getByRole("button", { name: /מעבר לפסוק/ }).click();
			const verse = perekPage.locator(`[data-sefer-pasuk="${pasuk}"]`);
			await expect(verse).toHaveAttribute("data-pasuk-highlight", "");
			await expect(verse).toHaveAttribute("aria-current", "location");
			await expect(verse).toBeInViewport();
			await expect(
				blank.getByRole("button", { name: 'בחירת רש"י' }),
			).toBeVisible();
			expect(page.url()).toBe(perushUrl);
			await test.info().attach("perush-pasuk-click-jumps-to-scripture-verse", {
				body: await page.screenshot(),
				contentType: "image/png",
			});
		});

		test("scopes pasuk navigation to the perek whose perush is open across page flips", async ({
			page,
		}) => {
			test.setTimeout(90_000);
			const seferPage = new SeferPage(page);
			await seferPage.openSeferViewForPerek(1);
			const blank = page.locator('.he-book .page[data-page-index="4"]');
			await blank.getByRole("button", { name: /בחירת רש"י/ }).click();
			await expect(
				blank.getByRole("button", { name: 'בחירת רש"י' }),
			).toBeVisible({ timeout: 30_000 });
			const pasuk = await blank
				.locator("[data-perush-pasuk]")
				.first()
				.getAttribute("data-perush-pasuk");
			expect(pasuk).toBeTruthy();

			// Saved commentary selection follows the chapter. Full data has
			// Rashi on chapter 2; the small fixture may have no chapter-2 notes.
			const nextChapterHtml = await (await page.request.get("/929/2")).text();
			const hasNextCommentary = nextChapterHtml.includes(
				`/929/2/${encodeURIComponent('רש"י')}`,
			);
			await page.locator(".flipbook-toolbar-next").click();
			await expect(page).toHaveURL(/\/929\/2\?book/);
			const perek2Text = page.locator('.he-book .page[data-page-index="5"]');
			if (hasNextCommentary) {
				const nextPanel = page.locator('.he-book .page[data-page-index="6"]');
				await expect(
					nextPanel.getByRole("button", { name: 'בחירת רש"י' }),
				).toHaveAttribute("aria-pressed", "true");
				const nextGroup = nextPanel.locator("[data-perush-pasuk]").first();
				await expect(nextGroup).toBeAttached();
				const nextPasuk = await nextGroup.getAttribute("data-perush-pasuk");
				await perek2Text
					.locator(`[data-sefer-pasuk="${nextPasuk}"]`)
					.getByRole("button", { name: /מעבר לפירוש/ })
					.click();
				await expect(nextGroup).toHaveAttribute("data-pasuk-highlight", "");
				await expect(blank.locator("[data-pasuk-highlight]")).toHaveCount(0);
				await expect(page).toHaveURL(/\/929\/2\?book/);
			} else {
				await expect(
					perek2Text.getByRole("button", { name: /מעבר לפירוש/ }),
				).toHaveCount(0);
			}
		});

		test("updates the target mapping when switching perushim", async ({
			page,
		}) => {
			test.skip(
				Boolean(process.env.CI),
				"Intermittent Sefer panel content: https://github.com/bible-on-site/bible-on-site/issues/3081",
			);
			test.setTimeout(90_000);
			const seferPage = new SeferPage(page);
			await seferPage.openSeferViewForPerek(1);
			const perekPage = page.locator('.he-book .page[data-page-index="3"]');
			const blank = page.locator('.he-book .page[data-page-index="4"]');
			const back = blank.getByRole("button", { name: 'בחירת רש"י' });
			await blank.getByRole("button", { name: /בחירת רש"י/ }).click();
			await expect(back).toBeVisible({ timeout: 30_000 });
			// The panel is located by its perek marker: the perush name itself can
			// contain quotes (רש"י), which would break a CSS attribute selector.
			const panel = blank.locator('[data-sefer-perush-perek="1"]');
			await expect(panel).toHaveAttribute("data-sefer-perush", 'רש"י');
			await expect(panel.locator("[data-perush-pasuk]").first()).toBeAttached();

			// Switch to אבן עזרא: the old panel unmounts and the registry follows
			// the newly selected perush — exactly one panel stays mounted.
			await back.click();
			await blank.getByRole("button", { name: /בחירת אבן עזרא/ }).click();
			await expect(back).toBeVisible({ timeout: 30_000 });
			await expect(panel).toHaveCount(1);
			await expect(panel).toHaveAttribute("data-sefer-perush", "אבן עזרא");

			// Scripture → perush now targets אבן עזרא's own annotated pesukim.
			const ezraPasuk = await panel
				.locator("[data-perush-pasuk]")
				.first()
				.getAttribute("data-perush-pasuk");
			expect(ezraPasuk).toBeTruthy();
			await perekPage
				.locator(`[data-sefer-pasuk="${ezraPasuk}"]`)
				.getByRole("button", { name: /מעבר לפירוש/ })
				.click();
			await expect(
				panel.locator(`[data-perush-pasuk="${ezraPasuk}"]`),
			).toHaveAttribute("data-pasuk-highlight", "");
		});

		test("keeps the perush untouched when it has no note for a pasuk", async ({
			page,
		}) => {
			test.skip(
				Boolean(process.env.CI),
				"Intermittent Sefer panel content: https://github.com/bible-on-site/bible-on-site/issues/3081",
			);
			test.setTimeout(90_000);
			const seferPage = new SeferPage(page);
			await seferPage.openSeferViewForPerek(1);
			const perekPage = page.locator('.he-book .page[data-page-index="3"]');
			const blank = page.locator('.he-book .page[data-page-index="4"]');
			// Full data can annotate every verse with Rashi. Prefer the sparse
			// Sforno commentary there; the small fixture only supplies Rashi.
			const perushName = (await blank
				.getByRole("button", { name: "בחירת ספורנו", exact: true })
				.count())
				? "ספורנו"
				: 'רש"י';
			const selection = blank.getByRole("button", {
				name: `בחירת ${perushName}`,
				exact: true,
			});
			await selection.click();
			await expect(selection).toBeVisible({ timeout: 30_000 });
			const panel = blank.locator('[data-sefer-perush-perek="1"]');
			await expect(panel).toHaveAttribute("data-sefer-perush", perushName);
			// The selection button is visible while note data is still loading.
			// Wait for the selected commentary before treating a verse as missing.
			await expect(panel.locator("[data-perush-pasuk]").first()).toBeAttached();
			await expect(
				perekPage.getByRole("button", { name: /מעבר לפירוש/ }).first(),
			).toBeAttached();
			const perushUrl = page.url();

			// Find a scripture pasuk that the open perush does not annotate. The
			// data sets differ between environments, so compute it live.
			const missingPasuk = await page.evaluate(() => {
				const panel = document.querySelector('[data-sefer-perush-perek="1"]');
				const perekPageEl = document.querySelector(
					'.he-book .page[data-page-index="3"]',
				);
				if (!panel || !perekPageEl) return null;
				const covered = new Set(
					Array.from(panel.querySelectorAll("[data-perush-pasuk]")).map((el) =>
						el.getAttribute("data-perush-pasuk"),
					),
				);
				for (const el of perekPageEl.querySelectorAll("[data-sefer-pasuk]")) {
					const pasuk = el.getAttribute("data-sefer-pasuk");
					if (pasuk && !covered.has(pasuk)) return pasuk;
				}
				return null;
			});
			test.skip(
				!missingPasuk,
				"the open perush annotates every pasuk of this perek",
			);

			// It offers no commentary navigation at all (keeping its recitation
			// behaviour), and the open perush stays untouched.
			await expect(
				perekPage
					.locator(`[data-sefer-pasuk="${missingPasuk}"]`)
					.getByRole("button", { name: /מעבר לפירוש/ }),
			).toHaveCount(0);
			await expect(blank.locator("[data-pasuk-highlight]")).toHaveCount(0);
			await expect(selection).toBeVisible();
			expect(page.url()).toBe(perushUrl);
		});
	});

	test("opens perush while the reader's server actions are still pending", async ({
		page,
	}) => {
		await page.goto("/929/1?book");
		const rashi = page
			.locator('.he-book .page[data-page-index="4"]')
			.getByRole("button", { name: /בחירת רש"י/ });
		await expect(rashi).toBeVisible();
		await page.route("**/929/**", async (route) => {
			// Left unanswered: Next.js runs server actions one at a time.
			if (!route.request().headers()["next-action"]) await route.fallback();
		});
		await rashi.click();
		await expect(
			page
				.locator('.he-book .page[data-page-index="4"]')
				.getByText(/אמר רבי יצחק/),
		).toBeVisible();
	});

	for (const kind of ["perush", "article"] as const) {
		test(`opens ${kind} after a TOC jump to a different chapter`, async ({
			page,
		}) => {
			test.skip(
				Boolean(process.env.CI) && kind === "article",
				"Intermittent Sefer panel content: https://github.com/bible-on-site/bible-on-site/issues/3081",
			);
			test.setTimeout(90_000);
			await page.goto("/929/2?book&toc");
			await waitForFlipBookNavigationInputReady(page);
			const chapter = page
				.locator('.he-book .page[data-page-index="2"] .toc-link[href]')
				.first();
			await expect(chapter).toBeVisible({ timeout: 60_000 });
			await chapter.click();
			const blank = page.locator('.he-book .page[data-page-index="4"]');
			if (kind === "article") {
				await blank.getByRole("tab", { name: "מאמרים" }).click();
			}
			await (kind === "article"
				? blank.locator("a#article-1")
				: blank.getByRole("button", { name: /בחירת רש"י/ })
			).click();
			await expect(
				blank.getByText(kind === "article" ? "פתיחה" : /אמר רבי יצחק/),
			).toBeVisible();
			await expect(page.locator(".flipbook-toolbar-indicator")).toHaveValue(
				"א / נ",
			);
		});

		test(`reopens the ${kind} deep link on reload and can open another item`, async ({
			page,
		}) => {
			test.skip(
				Boolean(process.env.CI) && kind === "perush",
				"Intermittent Sefer panel content: https://github.com/bible-on-site/bible-on-site/issues/3081",
			);
			test.setTimeout(90_000);
			const route =
				kind === "article"
					? "/929/1/1?book"
					: `/929/1/${encodeURIComponent('רש"י')}?book`;
			await page.goto(route);
			const blank = page.locator('.he-book .page[data-page-index="4"]');
			const back = blank.getByRole("button", {
				name: kind === "article" ? "חזרה למאמרים" : "→ חזרה לפרשנים",
			});
			await expect(back).toBeVisible({ timeout: 60_000 });
			await expect(page).toHaveURL(
				kind === "article"
					? /\/929\/1\/1\?book/
					: /%D7%A8%D7%A9%22%D7%99\?book/,
			);
			await page.reload();
			await expect(back).toBeVisible({ timeout: 60_000 });
			await back.click();
			// The article deep view keeps the מאמרים tab active on back; the
			// perush tags live on the פירושים side.
			await blank.getByRole("tab", { name: "פירושים" }).click();
			await expect(
				blank.getByRole("button", { name: /בחירת אבן עזרא/ }),
			).toBeVisible();
			await blank.getByRole("button", { name: /בחירת אבן עזרא/ }).click();
			await expect(
				blank.getByRole("button", { name: "בחירת אבן עזרא", exact: true }),
			).toBeVisible({ timeout: 30_000 });
			await expect(
				blank.locator('[class*="noteContent"]').first(),
			).toContainText("בראשית");
			await expect
				.poll(() => decodeURIComponent(new URL(page.url()).pathname))
				.toBe("/929/1");
		});
	}
});

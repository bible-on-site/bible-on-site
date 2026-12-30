import { expect, type Locator } from "@playwright/test";
import {
	isCI,
	shouldMeasureCov,
} from "../../../../../shared/tests-util/environment.mjs";
import { SeferPage } from "../../../util/playwright/page-objects/sefer-page";
import { test } from "../../../util/playwright/test-fixture";

const bookMountTimeoutMs = isCI || shouldMeasureCov ? 60_000 : 20_000;

/** Resolves after the control's CSS transitions reach their final style. */
async function finishControlTransitions(control: Locator): Promise<void> {
	await control.evaluate(async (el) => {
		// Let the input/media change commit and start its transition before
		// collecting animations; collecting synchronously can observe none.
		await new Promise<void>((resolve) =>
			requestAnimationFrame(() => resolve()),
		);
		await Promise.all(
			el.getAnimations().map((animation) => animation.finished),
		);
	});
}

/** WCAG contrast ratio of a control's computed foreground on its own fill. */
async function measuredControlContrast(control: Locator): Promise<number> {
	return control.evaluate((el) => {
		const parseRgb = (color: string) => {
			const scale = color.startsWith("color(") ? 1 : 255;
			return (color.match(/[\d.]+/g) ?? ["0", "0", "0"])
				.slice(0, 3)
				.map((channel) => Number(channel) / scale);
		};
		const luminance = (rgb: number[]) => {
			const linear = rgb.map((channel) =>
				channel <= 0.04045
					? channel / 12.92
					: ((channel + 0.055) / 1.055) ** 2.4,
			);
			return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
		};
		const styles = getComputedStyle(el);
		const first = luminance(parseRgb(styles.color));
		const second = luminance(parseRgb(styles.backgroundColor));
		const lighter = Math.max(first, second);
		const darker = Math.min(first, second);
		return (lighter + 0.05) / (darker + 0.05);
	});
}

/**
 * In-leaf chrome contract (issues #2994 + #2974): every bounded reading
 * surface scrolls inside its own leaf, native scrollbars sit beside the
 * spine, the embedded article drops the standalone card frame, article
 * fullscreen is a single viewport scroller, commentary chips lost their
 * checkmark slot, and perek-tab settings keep only the קיבוע choice.
 */
test.beforeEach(({ skipOnNotWideEnough }) => {
	void skipOnNotWideEnough;
});

test.describe("Sefer in-leaf chrome (#2994)", () => {
	test("leaf scrollers put their scrollbar on the spine edge and contain overscroll", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		const seferPage = new SeferPage(page);
		await seferPage.openSeferViewForPerek(1);
		await expect(page.locator(".he-book.flipbook")).toBeVisible({
			timeout: bookMountTimeoutMs,
		});

		// Right (scripture) leaf: spine is its left edge, so the scrollport
		// runs RTL — the native bar lands left, next to the fold.
		const scriptureLeaf = page.locator('.he-book .page[data-page-index="3"]');
		await expect(scriptureLeaf).toHaveAttribute("data-scrollbar-side", "left");
		const scriptureScroll = scriptureLeaf.locator(
			'[class*="perekTextScrollWrapper"]',
		);
		const scriptureStyles = await scriptureScroll.evaluate((el) => {
			const computed = getComputedStyle(el);
			return {
				direction: computed.direction,
				overscroll: computed.overscrollBehavior,
				canScroll: el.scrollHeight > el.clientHeight,
			};
		});
		expect(scriptureStyles.direction).toBe("rtl");
		expect(scriptureStyles.overscroll).toBe("contain");
		expect(scriptureStyles.canScroll).toBe(true);

		// Left (panel) leaf: the articles grid adopts the leaf's ltr scroll
		// direction — the bar sits right, beside the spine.
		const panelLeaf = page.locator('.he-book .page[data-page-index="4"]');
		await expect(panelLeaf).toHaveAttribute("data-scrollbar-side", "right");
		const picker = panelLeaf.getByRole("list", { name: "בחירת פרשנים" });
		const commentary = panelLeaf.locator("[data-sefer-commentary-scroll]");
		const measureAlignment = async () => {
			const [leafBox, scriptureBox, pickerBox, commentaryBox] =
				await Promise.all([
					panelLeaf.boundingBox(),
					scriptureScroll.boundingBox(),
					picker.boundingBox(),
					commentary.boundingBox(),
				]);
			if (!leafBox || !scriptureBox || !pickerBox || !commentaryBox) {
				return null;
			}
			return {
				pickerAtSpine:
					Math.abs(
						pickerBox.x + pickerBox.width - (leafBox.x + leafBox.width),
					) <= 1,
				pickerStartsAtScripture: Math.abs(pickerBox.y - scriptureBox.y) <= 1,
				commentaryEndsAtScripture:
					Math.abs(
						commentaryBox.y +
							commentaryBox.height -
							(scriptureBox.y + scriptureBox.height),
					) <= 1,
			};
		};
		const aligned = {
			pickerAtSpine: true,
			pickerStartsAtScripture: true,
			commentaryEndsAtScripture: true,
		};
		await expect.poll(measureAlignment).toEqual(aligned);
		await scriptureLeaf
			.locator("[data-sefer-scripture-header]")
			.evaluate((el) => {
				el.style.paddingBottom = "16px";
			});
		await expect.poll(measureAlignment).toEqual(aligned);
		await scriptureLeaf
			.locator("[data-sefer-scripture-header]")
			.evaluate((el) => {
				el.style.removeProperty("padding-bottom");
			});
		await expect.poll(measureAlignment).toEqual(aligned);

		await test.info().attach("sefer-aligned-scrollbars", {
			body: await page.screenshot(),
			contentType: "image/png",
		});
		await panelLeaf.getByRole("tab", { name: "מאמרים" }).click();
		const articlesScroll = panelLeaf.locator('[class*="articlesScroll"]');
		await expect(articlesScroll).toBeVisible();
		const articlesStyles = await articlesScroll.evaluate((el) => {
			const computed = getComputedStyle(el);
			const firstChild = el.firstElementChild;
			return {
				direction: computed.direction,
				overscroll: computed.overscrollBehavior,
				contentDirection: firstChild
					? getComputedStyle(firstChild).direction
					: null,
			};
		});
		expect(articlesStyles.direction).toBe("ltr");
		expect(articlesStyles.overscroll).toBe("contain");
		// Content stays Hebrew-ordered inside the flipped scroller.
		expect(articlesStyles.contentDirection).toBe("rtl");
	});

	test("embedded article uses the leaf as its scroll owner and fullscreen owns one scroller", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		const seferPage = new SeferPage(page);
		await seferPage.openSeferViewForPerek(1);
		const blank = page.locator('.he-book .page[data-page-index="4"]');
		await blank.getByRole("tab", { name: "מאמרים" }).click();
		await expect(blank.locator('[class*="articlesMasonry"]')).toBeVisible();
		await blank
			.locator("a#article-1")
			.locator('[class*="articleCardAbstract"]')
			.click();

		const article = blank.locator("[data-article-view]");
		await expect(article).toBeVisible({ timeout: 30_000 });
		// The grid stays mounted to preserve its position, but the open
		// article must override its normal scrolling and hide it from view.
		const gridScroller = blank.locator('[class*="articlesScroll"]');
		await expect(gridScroller).toHaveCSS("overflow-y", "hidden");
		await expect(gridScroller).toHaveCSS("visibility", "hidden");
		// The standalone-reader card treatment never reaches the book: no
		// rounded/bordered/shadowed wrapper, no outer inset gap.
		await expect(blank.locator('[class*="expandedArticle"]')).toHaveCount(0);
		const fit = await article.evaluate((el) => {
			const leaf = el.closest(".page") as HTMLElement;
			const articleBox = el.getBoundingClientRect();
			const leafBox = leaf.getBoundingClientRect();
			return { articleBox, leafBox };
		});
		// The article hugs the leaf's usable rect — no doubled inset frame.
		expect(fit.articleBox.top - fit.leafBox.top).toBeLessThan(60);
		expect(fit.leafBox.right - fit.articleBox.right).toBeLessThan(24);
		expect(fit.leafBox.left - fit.articleBox.left).toBeLessThan(24);

		// No vertical scroll owner remains inside the article. The leaf-level
		// scrollport supplied by the flip book is the single embedded scroller.
		const embeddedScroll = await article.evaluate((el) => {
			const inner = Array.from(el.querySelectorAll("*")).filter(
				(node) =>
					node.scrollHeight > node.clientHeight + 4 &&
					["auto", "scroll"].includes(getComputedStyle(node).overflowY),
			).length;
			const leaf = el.closest(".flipbook-page-scrollport") as HTMLElement;
			return {
				inner,
				leafCanScroll: leaf.scrollHeight > leaf.clientHeight + 4,
				leafOverflow: getComputedStyle(leaf).overflowY,
			};
		});
		expect(embeddedScroll.inner).toBe(0);
		expect(embeddedScroll.leafCanScroll).toBe(true);
		expect(["auto", "scroll"]).toContain(embeddedScroll.leafOverflow);

		// Article-only fullscreen covers the viewport and keeps a single
		// scrolling surface.
		await blank.getByRole("button", { name: "מסך מלא" }).click();
		const dialog = page.getByRole("dialog");
		await expect(dialog).toBeVisible();
		const measureSurface = (el: HTMLElement | SVGElement) => {
			const box = el.getBoundingClientRect();
			const viewport = {
				w: document.documentElement.clientWidth,
				h: document.documentElement.clientHeight,
			};
			const scrolling = Array.from(el.querySelectorAll("*")).filter(
				(node) =>
					node.scrollHeight > node.clientHeight + 4 &&
					["auto", "scroll"].includes(getComputedStyle(node).overflowY),
			);
			const colorAlpha = (color: string) => {
				const rgba = color.match(/^rgba\(.*,\s*([\d.]+)\)$/);
				if (rgba) return Number(rgba[1]);
				const colorSlash = color.match(/\/\s*([\d.]+)\s*\)$/);
				return colorSlash ? Number(colorSlash[1]) : 1;
			};
			const parseRgb = (color: string) => {
				const scale = color.startsWith("color(") ? 1 : 255;
				return (color.match(/[\d.]+/g) ?? ["0", "0", "0"])
					.slice(0, 3)
					.map((channel) => Number(channel) / scale);
			};
			const luminance = (rgb: number[]) => {
				const linear = rgb.map((channel) =>
					channel <= 0.04045
						? channel / 12.92
						: ((channel + 0.055) / 1.055) ** 2.4,
				);
				return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
			};
			const controls = el.querySelector("[data-article-view] > fieldset");
			const dialogBackground = getComputedStyle(el).backgroundColor;
			const controlsBackground = controls
				? getComputedStyle(controls).backgroundColor
				: null;
			const coverColor = getComputedStyle(el)
				.getPropertyValue("--cover-color")
				.trim();
			el.style.removeProperty("--cover-color");
			const neutralDialogBackground = getComputedStyle(el).backgroundColor;
			el.style.setProperty("--cover-color", coverColor);
			return {
				box,
				viewport,
				scrollerCount: scrolling.length,
				coverColor,
				coverAffectsBackground: dialogBackground !== neutralDialogBackground,
				dialogBackgroundAlpha: colorAlpha(dialogBackground),
				dialogBackgroundLuminance: luminance(parseRgb(dialogBackground)),
				controlsBackgroundAlpha: controlsBackground
					? colorAlpha(controlsBackground)
					: 0,
			};
		};
		const fs = await dialog.evaluate(measureSurface);
		expect(Math.round(fs.box.left)).toBeLessThanOrEqual(1);
		expect(Math.round(fs.box.top)).toBeLessThanOrEqual(1);
		expect(Math.round(fs.box.width)).toBeGreaterThanOrEqual(fs.viewport.w - 2);
		expect(Math.round(fs.box.height)).toBeGreaterThanOrEqual(fs.viewport.h - 2);
		expect(fs.scrollerCount).toBe(1);
		// The body-level portal cannot inherit the panel's tokens implicitly;
		// both the dialog and its sticky controls must remain opaque surfaces.
		expect(fs.coverColor.toLowerCase()).toBe("#8b0000");
		expect(fs.coverAffectsBackground).toBe(false);
		expect(fs.dialogBackgroundAlpha).toBe(1);
		expect(fs.dialogBackgroundLuminance).toBeGreaterThan(0.8);
		expect(fs.controlsBackgroundAlpha).toBe(1);

		// Hovered commands keep normal-text contrast in both color schemes.
		// Finish the CSS transition first so the measured fill is the final one.
		const hoveredAction = dialog.locator('[data-article-action="back"]');
		await hoveredAction.hover();
		await finishControlTransitions(hoveredAction);
		expect(await measuredControlContrast(hoveredAction)).toBeGreaterThanOrEqual(
			4.5,
		);
		await page.emulateMedia({ colorScheme: "dark" });
		await finishControlTransitions(hoveredAction);
		expect(await measuredControlContrast(hoveredAction)).toBeGreaterThanOrEqual(
			4.5,
		);
		const darkFs = await dialog.evaluate(measureSurface);
		expect(darkFs.coverColor.toLowerCase()).toBe("#8b0000");
		expect(darkFs.coverAffectsBackground).toBe(false);
		expect(darkFs.dialogBackgroundAlpha).toBe(1);
		expect(darkFs.dialogBackgroundLuminance).toBeLessThan(0.1);
		expect(darkFs.controlsBackgroundAlpha).toBe(1);

		// Scrolling inside the dialog never reaches the outer document.
		await dialog.locator("[data-article-scroll-owner]").hover();
		await page.mouse.wheel(0, 4000);
		expect(await page.evaluate(() => document.documentElement.scrollTop)).toBe(
			0,
		);

		await dialog.getByRole("button", { name: "יציאה ממסך מלא" }).click();
		await expect(dialog).toBeHidden();
	});

	test("commentary chips keep equal padding and a solid selected fill on hover", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		const seferPage = new SeferPage(page);
		await seferPage.openSeferViewForPerek(1);
		const blank = page.locator('.he-book .page[data-page-index="4"]');
		const chip = blank.getByRole("button", { name: 'בחירת רש"י' });
		await expect(chip).toBeVisible({ timeout: bookMountTimeoutMs });

		// The ✓ indicator and its reserved slot are gone — the label is the
		// only inline content, with symmetric padding on both states.
		const chipMeta = await chip.evaluate((el) => {
			const computed = getComputedStyle(el);
			return {
				html: el.innerHTML,
				fill: computed.backgroundColor,
				padStart: computed.paddingInlineStart,
				padEnd: computed.paddingInlineEnd,
			};
		});
		expect(chipMeta.html).not.toContain("✓");
		expect(chipMeta.html).not.toMatch(/chipCheck|checkmark/i);
		expect(chipMeta.padStart).toBe(chipMeta.padEnd);
		expect(Number.parseFloat(chipMeta.padStart)).toBeGreaterThan(0);

		await chip.click();
		await expect(chip).toHaveAttribute("aria-pressed", "true");
		await chip.hover();
		await finishControlTransitions(chip);
		const selected = await chip.evaluate((el) => {
			const computed = getComputedStyle(el);
			return {
				fill: computed.backgroundColor,
				border: computed.borderTopColor,
				padStart: computed.paddingInlineStart,
				padEnd: computed.paddingInlineEnd,
			};
		});
		expect(selected.fill).not.toBe(chipMeta.fill);
		expect(selected.border).toBe(selected.fill);
		expect(selected.padStart).toBe(selected.padEnd);
	});
});

test.describe("Sefer bookmark settings (#2974/#3873)", () => {
	test("perek bookmark settings appear only in Sefer view and keep saved choices", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		await page.addInitScript(() => {
			localStorage.setItem(
				"seferBookmarks",
				JSON.stringify({
					enabled: true,
					attachment: "pinned",
					// Retired knobs persisted by older builds — must normalize
					// away rather than render controls for them.
					placement: "top",
					orientation: "parallel",
					order: "title",
					upcomingOnly: true,
				}),
			);
		});

		const settingsButton = page.getByRole("button", {
			name: "הגדרות קריאה",
			exact: true,
		});
		const dialog = page.getByRole("dialog", { name: "הגדרות קריאה" });
		const bookmarkGroup = dialog.getByRole("group", { name: "סימניות פרקים" });
		const openSettings = async () => {
			await settingsButton.click();
			await expect(dialog).toBeVisible();
		};
		const closeSettings = async () => {
			await dialog.getByRole("button", { name: "סגירת הגדרות" }).click();
			await expect(dialog).toBeHidden();
		};

		// Plain text never renders perek tabs, so the whole group is absent.
		await page.goto("/929/1");
		await openSettings();
		await expect(bookmarkGroup).toHaveCount(0);
		await expect(
			dialog.getByRole("checkbox", { name: "סימניות פרקים" }),
		).toHaveCount(0);
		await expect(
			dialog.getByRole("combobox", { name: "קיבוע סימניות" }),
		).toHaveCount(0);
		await closeSettings();

		// A direct Sefer URL exposes the same group, with the saved values.
		await page.goto("/929/1?book");
		await expect(page.locator("html")).toHaveAttribute("data-book-view", "", {
			timeout: bookMountTimeoutMs,
		});
		// The pre-paint script sets data-book-view before the reader mounts.
		// Exercise the settings on a live book and let it apply the change.
		await new SeferPage(page).verifySeferViewIsOpen();
		await openSettings();
		await expect(bookmarkGroup).toBeVisible();
		await expect(
			dialog.getByRole("checkbox", { name: "סימניות פרקים" }),
		).toBeChecked();
		const attachment = dialog.getByRole("combobox", {
			name: "קיבוע סימניות",
		});
		await expect(attachment).toHaveValue("pinned");
		await expect(attachment.locator("option")).toHaveText([
			"מסתובב עם הדף",
			"קבוע לספר",
		]);
		// The retired knobs are gone from the UI entirely.
		await expect(
			dialog.getByRole("combobox", { name: "מיקום סימניות" }),
		).toHaveCount(0);
		await expect(
			dialog.getByRole("combobox", { name: "כיוון סימניות" }),
		).toHaveCount(0);
		await expect(
			dialog.getByRole("combobox", { name: "סדר סימניות" }),
		).toHaveCount(0);
		await expect(
			dialog.getByRole("checkbox", { name: "הצג רק פרקים הבאים" }),
		).toHaveCount(0);

		// Change both choices, leave the book, and confirm the group leaves the
		// panel again while the saved choices survive the mode switch. The
		// select stays enabled only while the layer is on, so the attachment
		// choice changes before the toggle goes off.
		await attachment.selectOption("leaf");
		await dialog.getByRole("checkbox", { name: "סימניות פרקים" }).click();
		await closeSettings();
		await expect(page.locator(".flipbook-bookmark")).toHaveCount(0);
		await page.getByTestId("read-mode-toggler").click();
		await expect(page.locator("html")).not.toHaveAttribute("data-book-view", {
			timeout: 10_000,
		});
		await openSettings();
		await expect(bookmarkGroup).toHaveCount(0);
		await closeSettings();

		await page.getByTestId("read-mode-toggler").click();
		await expect(page.locator("html")).toHaveAttribute("data-book-view", "", {
			timeout: bookMountTimeoutMs,
		});
		await openSettings();
		await expect(
			dialog.getByRole("checkbox", { name: "סימניות פרקים" }),
		).not.toBeChecked();
		await expect(
			dialog.getByRole("combobox", { name: "קיבוע סימניות" }),
		).toHaveValue("leaf");
	});
});

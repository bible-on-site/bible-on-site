import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { SeferPage } from "../../util/playwright/page-objects/sefer-page";
import { test } from "../../util/playwright/test-fixture";

const viewport = { width: 1000, height: 800 };
const hinge = { offset: 480, maskLength: 40 };
const hingeEnd = hinge.offset + hinge.maskLength;

async function emulateVerticalHinge(page: Page) {
	const client = await page.context().newCDPSession(page);
	// The deprecated displayFeature field is intentional: Chromium accepts the
	// standalone setDisplayFeaturesOverride call but does not propagate its
	// segments into renderer media queries in this headless test setup.
	await client.send("Emulation.setDeviceMetricsOverride", {
		width: viewport.width,
		height: viewport.height,
		deviceScaleFactor: 1,
		mobile: false,
		displayFeature: {
			orientation: "vertical",
			offset: hinge.offset,
			maskLength: hinge.maskLength,
		},
	});
	await expect
		.poll(() =>
			page.evaluate(
				() => matchMedia("(horizontal-viewport-segments: 2)").matches,
			),
		)
		.toBe(true);
}

test.describe("foldable viewport segments", () => {
	test.use({ viewport });

	test("keeps the flat reader in the RTL-leading segment", async ({ page }) => {
		await page.goto("/929/1");
		await emulateVerticalHinge(page);

		const geometry = await page.evaluate(() => {
			const container = document.querySelector<HTMLElement>(
				'[class*="perekContainer"]',
			);
			const text = document.querySelector<HTMLElement>('[class*="perekText"]');
			const logo = document.querySelector<HTMLElement>(".top-nav-logo");
			if (!container || !text || !logo) return null;
			const textBox = text.getBoundingClientRect();
			const logoBox = logo.getBoundingClientRect();
			return {
				paddingInlineEnd: Number.parseFloat(
					getComputedStyle(container).paddingInlineEnd,
				),
				textLeft: textBox.left,
				textRight: textBox.right,
				logoLeft: logoBox.left,
				logoRight: logoBox.right,
			};
		});
		expect(geometry).not.toBeNull();
		if (!geometry) return;
		expect(geometry.paddingInlineEnd).toBeCloseTo(hingeEnd, 0);
		expect(geometry.textLeft).toBeGreaterThanOrEqual(hingeEnd);
		expect(geometry.textRight).toBeLessThanOrEqual(viewport.width);
		expect(geometry.logoLeft).toBeGreaterThanOrEqual(hingeEnd);
	});

	test("keeps the moadim reader in the RTL-leading segment", async ({
		page,
	}) => {
		await page.goto(
			`/${encodeURIComponent("מועדים")}/${encodeURIComponent("פסח")}`,
		);
		await expect(page.getByRole("main")).toBeVisible();
		await emulateVerticalHinge(page);

		const box = await page.getByRole("main").boundingBox();
		expect(box).not.toBeNull();
		if (!box) return;
		expect(box.x).toBeGreaterThanOrEqual(hingeEnd);
		expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
	});

	test("keeps book toolbar controls clear of the hinge", async ({ page }) => {
		const seferPage = new SeferPage(page);
		await seferPage.openSeferViewForPerek(1);
		await emulateVerticalHinge(page);

		const obstructedControls = await page.evaluate(
			({ left, right }) =>
				Array.from(
					document.querySelectorAll<HTMLElement>(
						".flipbook-toolbar button, .flipbook-toolbar input",
					),
				)
					.filter((control) =>
						control.checkVisibility({
							checkOpacity: true,
							checkVisibilityCSS: true,
						}),
					)
					.map((control) => {
						const box = control.getBoundingClientRect();
						return {
							label:
								control.getAttribute("aria-label") ??
								control.getAttribute("value") ??
								control.tagName,
							left: box.left,
							right: box.right,
						};
					})
					.filter((box) => box.left < right && box.right > left),
			{ left: hinge.offset, right: hingeEnd },
		);
		expect(obstructedControls).toEqual([]);

		await page.getByRole("button", { name: 'ספרי התנ"ך' }).click();
		const dialog = page.locator("dialog");
		await expect(dialog).toBeVisible();
		const contentBox = await dialog.locator("> div").first().boundingBox();
		expect(contentBox).not.toBeNull();
		if (!contentBox) return;
		expect(contentBox.x).toBeGreaterThanOrEqual(hingeEnd);
		expect(contentBox.x + contentBox.width).toBeLessThanOrEqual(viewport.width);
	});
});

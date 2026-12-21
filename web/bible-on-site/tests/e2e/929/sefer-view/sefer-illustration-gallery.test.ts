import { expect } from "@playwright/test";
import { SeferPage } from "../../../util/playwright/page-objects/sefer-page";
import { test } from "../../../util/playwright/test-fixture";

/**
 * Real-browser coverage for the illustration scroller inside the flipbook:
 * horizontal arrows must perform the scroller's native scrolling without
 * reaching the toolbar's page-turn hotkeys.
 */
test.describe("Sefer illustration gallery keyboard scrolling", () => {
	test.beforeEach(({ skipOnNotWideEnough }) => {
		void skipOnNotWideEnough;
	});

	test("keeps horizontal arrows in the gallery instead of turning the perek", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		const seferPage = new SeferPage(page);
		await seferPage.openSeferViewForPerek(3);

		const gallery = page.getByRole("region", { name: "איורי הפרק" });
		await expect(gallery).toBeVisible({ timeout: 30_000 });
		const scroller = gallery.locator('[class*="illustrationCarousel"]');
		await expect(scroller).toBeVisible();
		await expect
			.poll(() => scroller.evaluate((el) => el.scrollWidth > el.clientWidth))
			.toBe(true);

		const indicator = page.locator(".flipbook-toolbar-indicator");
		const initialPage = await indicator.inputValue();
		const initialScrollLeft = await scroller.evaluate((el) => el.scrollLeft);
		await scroller.evaluate((el) => el.focus());
		await expect
			.poll(() => scroller.evaluate((el) => document.activeElement === el))
			.toBe(true);

		await page.keyboard.press("ArrowLeft");
		await expect
			.poll(() => scroller.evaluate((el) => el.scrollLeft))
			.not.toBe(initialScrollLeft);
		const afterLeftScrollLeft = await scroller.evaluate((el) => el.scrollLeft);

		await page.keyboard.press("ArrowRight");
		await expect
			.poll(() => scroller.evaluate((el) => el.scrollLeft))
			.not.toBe(afterLeftScrollLeft);

		await expect(indicator).toHaveValue(initialPage);
		await expect
			.poll(() => scroller.evaluate((el) => document.activeElement === el))
			.toBe(true);
	});
});

import { expect } from "@playwright/test";
import { test } from "../../../util/playwright/test-fixture";

test.describe("fullscreen Sefer reader settings", () => {
	test.beforeEach(({ skipOnNotWideEnough }) => {
		void skipOnNotWideEnough;
	});

	test("opens the shared settings above the bottom toolbar and cleans up on exit", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		await page.setViewportSize({ width: 800, height: 560 });
		await page.goto("/929/1?book", { waitUntil: "load" });
		await expect(page.locator(".he-book.flipbook")).toBeVisible({
			timeout: 30_000,
		});
		const bottomSettings = page.locator(".flipbook-toolbar-reader-settings");
		await expect(bottomSettings).toHaveCount(0);

		await page.getByRole("button", { name: "כניסה למסך מלא" }).click();
		await expect
			.poll(() => page.evaluate(() => document.fullscreenElement != null))
			.toBe(true);
		await expect(bottomSettings).toBeVisible();
		const toolbar = page.locator(".flipbook-toolbar");
		const toolbarMetrics = await toolbar.evaluate((element) => ({
			clientWidth: element.clientWidth,
			scrollWidth: element.scrollWidth,
			viewport: window.innerWidth,
		}));
		expect(toolbarMetrics.scrollWidth).toBeLessThanOrEqual(
			toolbarMetrics.clientWidth + 1,
		);
		expect(toolbarMetrics.clientWidth).toBeLessThanOrEqual(
			toolbarMetrics.viewport,
		);

		const indicator = page.locator(".flipbook-toolbar-indicator");
		const spreadBeforeSettings = await indicator.inputValue();
		await bottomSettings.focus();
		await bottomSettings.press("Space");
		const dialog = page.getByRole("dialog", { name: "הגדרות קריאה" });
		await expect(dialog).toBeVisible();
		await expect(indicator).toHaveValue(spreadBeforeSettings);
		expect(
			await dialog.evaluate(
				(element) => element.parentElement === document.fullscreenElement,
			),
		).toBe(true);
		const [dialogBox, gearBox] = await Promise.all([
			dialog.boundingBox(),
			bottomSettings.boundingBox(),
		]);
		expect(dialogBox).not.toBeNull();
		expect(gearBox).not.toBeNull();
		if (!dialogBox || !gearBox) return;
		expect(dialogBox.y).toBeGreaterThanOrEqual(0);
		expect(dialogBox.x).toBeGreaterThanOrEqual(0);
		expect(dialogBox.x + dialogBox.width).toBeLessThanOrEqual(800);
		expect(dialogBox.y + dialogBox.height).toBeLessThanOrEqual(560);
		expect(dialogBox.y + dialogBox.height).toBeLessThanOrEqual(gearBox.y + 1);

		const fontSize = dialog.getByRole("slider", { name: "גודל גופן" });
		await expect(fontSize).toHaveValue("2");
		await fontSize.press("ArrowRight");
		await expect(fontSize).toHaveValue("3");

		const spacing = dialog.getByRole("button", { name: "ריווח" });
		await spacing.press("Space");
		await expect(spacing).toHaveAttribute("aria-expanded", "true");
		await expect(
			dialog.getByRole("slider", { name: "ריווח אופקי" }),
		).toBeVisible();
		await expect(indicator).toHaveValue(spreadBeforeSettings);
		await test.info().attach("fullscreen-reader-settings", {
			body: await page.screenshot(),
			contentType: "image/png",
		});

		const scrollSync = dialog.getByRole("checkbox", {
			name: "גלילה מסונכרנת של הפרק והפירושים",
		});
		await expect(scrollSync).toBeVisible();
		await test.info().attach("sefer-scroll-sync-control-off", {
			body: await dialog.screenshot(),
			contentType: "image/png",
		});
		await scrollSync.click();
		await expect(scrollSync).toBeChecked();
		await test.info().attach("sefer-scroll-sync-control-on", {
			body: await dialog.screenshot(),
			contentType: "image/png",
		});

		await dialog.getByRole("button", { name: "קריינות", exact: true }).click();
		const autoScroll = dialog.getByRole("checkbox", {
			name: "גלילה אוטומטית בזמן הקריינות",
		});
		await expect(autoScroll).toBeChecked();
		await test.info().attach("recitation-auto-scroll-control-on", {
			body: await dialog.screenshot(),
			contentType: "image/png",
		});
		await autoScroll.click();
		await expect(autoScroll).not.toBeChecked();
		await test.info().attach("recitation-auto-scroll-control-off", {
			body: await dialog.screenshot(),
			contentType: "image/png",
		});

		await page.keyboard.press("Escape");
		await expect(dialog).toHaveCount(0);
		await expect(bottomSettings).toBeFocused();

		await bottomSettings.click();
		await expect(dialog).toBeVisible();
		await page.evaluate(() => document.exitFullscreen());
		await expect
			.poll(() => page.evaluate(() => document.fullscreenElement == null))
			.toBe(true);
		await expect(dialog).toHaveCount(0);
		await expect(bottomSettings).toHaveCount(0);

		await page
			.getByRole("button", { name: "הגדרות קריאה", exact: true })
			.click();
		await expect(page.getByRole("slider", { name: "גודל גופן" })).toHaveValue(
			"3",
		);
	});
});

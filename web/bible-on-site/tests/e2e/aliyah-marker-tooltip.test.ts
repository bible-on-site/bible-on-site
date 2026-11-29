import type { Page } from "@playwright/test";
import { expect, test } from "../util/playwright/test-fixture";

const VAYISHLACH = `/${encodeURIComponent("פרשה")}/${encodeURIComponent("וישלח")}`;

async function expectPortalInsideViewport(page: Page) {
	const detail = page.locator("[data-aliyah-detail-portal]");
	await expect(detail).toBeVisible();
	const measurement = await detail.evaluate((el) => {
		const rect = el.getBoundingClientRect();
		return {
			x: rect.x,
			y: rect.y,
			right: rect.right,
			bottom: rect.bottom,
			viewportWidth: window.innerWidth,
			viewportHeight: window.innerHeight,
		};
	});
	expect(measurement.x).toBeGreaterThanOrEqual(0);
	expect(measurement.y).toBeGreaterThanOrEqual(0);
	expect(measurement.right).toBeLessThanOrEqual(measurement.viewportWidth);
	expect(measurement.bottom).toBeLessThanOrEqual(measurement.viewportHeight);
}

test.describe("aliyah marker viewport-safe detail (#3840)", () => {
	// Parasha pages compile Torah text, commentary and the embedded book; use
	// the same cold-compile budget as the existing parasha reader suite.
	test.describe.configure({ timeout: 120_000 });
	test("keeps a left-edge plain-reader detail inside the viewport and flips it upward", async ({
		page,
	}) => {
		const viewport = { width: 360, height: 700 };
		await page.setViewportSize(viewport);
		await page.goto(VAYISHLACH);
		const markers = page.locator(
			'[data-unit-text="torah"] [data-aliyah-marker]',
		);
		await expect(markers.first()).toBeVisible();
		await page.evaluate(() => document.fonts.ready);
		const candidates = await markers.evaluateAll((els) =>
			els.flatMap((el, index) => {
				const rect = el.getBoundingClientRect();
				return rect.width > 0 && rect.height > 0
					? [{ index, left: rect.left, top: rect.top }]
					: [];
			}),
		);
		// A pill that is already visible stays in place on scrollIntoView, and at
		// scrollTop 0 there is no negative scroll range that could move it down.
		// Pick a left-edge pill below the fold so block:"end" can establish the
		// intended bottom-edge state on every platform's font metrics.
		const belowFoldCandidates = candidates.filter(
			(candidate) => candidate.top >= viewport.height,
		);
		expect(belowFoldCandidates.length).toBeGreaterThan(0);
		const nearest = belowFoldCandidates.reduce((best, candidate) =>
			candidate.left < best.left ? candidate : best,
		);
		// The regression is specifically about an inline pill whose line position
		// places it at the physical left edge of RTL text.
		expect(nearest.left).toBeLessThan(160);
		const marker = markers.nth(nearest.index);
		await marker.evaluate((el) =>
			el.scrollIntoView({ block: "end", behavior: "instant" }),
		);
		const markerBox = await marker.boundingBox();
		expect(markerBox).not.toBeNull();
		if (markerBox) {
			expect(markerBox.y + markerBox.height).toBeGreaterThan(
				viewport.height - 2,
			);
		}

		await marker.hover();
		await expectPortalInsideViewport(page);
		const detailBox = await page
			.locator("[data-aliyah-detail-portal]")
			.boundingBox();
		expect(detailBox).not.toBeNull();
		if (detailBox && markerBox) {
			// At the bottom of the viewport there is no room below; the detail must
			// flip above its pill rather than being clamped over the text edge.
			expect(detailBox.y + detailBox.height).toBeLessThanOrEqual(
				markerBox.y + 1,
			);
		}
	});

	test("keeps an overflowing detail open as the mouse travels into it and the wheel scrolls it", async ({
		page,
	}) => {
		// Matot's first pill merges four coincident layers — the longest detail
		// on any parasha page — so at this small viewport it always overflows.
		await page.setViewportSize({ width: 240, height: 200 });
		await page.goto(`/${encodeURIComponent("פרשה")}/${encodeURIComponent("מטות")}`);
		const marker = page
			.locator('[data-unit-text="torah"] [data-aliyah-marker]')
			.first();
		await expect(marker).toBeVisible();
		await marker.evaluate((el) => el.scrollIntoView({ block: "center" }));

		await marker.hover();
		const detail = page.locator("[data-aliyah-detail-portal]");
		await expect(detail).toBeVisible();
		await expect(detail).toContainText("מטות-מסעי");
		// The wheel assertions are meaningless unless the detail genuinely
		// overflows — measure it instead of assuming a rendering size.
		const overflow = await detail.evaluate(
			(el) => el.scrollHeight - el.clientHeight,
		);
		expect(overflow).toBeGreaterThan(40);

		// Travel from the marker across the positioning gap into the detail in
		// small steps, like a mouse user reaching for the overflow text.
		const markerBox = await marker.boundingBox();
		const detailBox = await detail.boundingBox();
		expect(markerBox).not.toBeNull();
		expect(detailBox).not.toBeNull();
		if (!markerBox || !detailBox) return;
		const startX = markerBox.x + markerBox.width / 2;
		const startY = markerBox.y + markerBox.height / 2;
		const endX = detailBox.x + detailBox.width / 2;
		const endY = detailBox.y + detailBox.height / 2;
		const steps = 10;
		for (let i = 1; i <= steps; i++) {
			await page.mouse.move(
				startX + ((endX - startX) * i) / steps,
				startY + ((endY - startY) * i) / steps,
			);
		}
		// The hover region spans the gap: the detail survived the whole journey.
		await expect(detail).toBeVisible();

		// Scrolling inside the detail is internal — it must neither chain to
		// the page nor dismiss the detail.
		const wheelDelta = Math.min(60, Math.floor(overflow / 2));
		await page.mouse.wheel(0, wheelDelta);
		await expect
			.poll(async () => detail.evaluate((el) => el.scrollTop))
			.toBeGreaterThan(0);
		await expect(detail).toBeVisible();
	});

	test("keeps Sefer-view details inside the viewport outside the clipping leaf", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		await page.setViewportSize({ width: 900, height: 700 });
		await page.goto(`${VAYISHLACH}?book`);
		await expect(page.locator('[class*="seferOverlay"]')).toBeVisible({
			timeout: 15_000,
		});
		await expect(page.locator(".he-book.flipbook")).toBeVisible({
			timeout: 30_000,
		});
		const markers = page.locator(".he-book [data-aliyah-marker]");
		const visibleIndexes = await markers.evaluateAll((els) =>
			els.flatMap((el, index) =>
				el.checkVisibility({
					checkOpacity: true,
					checkVisibilityCSS: true,
				})
					? [index]
					: [],
			),
		);
		expect(visibleIndexes.length).toBeGreaterThan(0);
		const marker = markers.nth(visibleIndexes[0]);
		await marker.hover();
		await expectPortalInsideViewport(page);
		await expect(page.locator("[data-aliyah-detail-portal]")).toHaveCount(1);
		const parentIsBody = await page
			.locator("[data-aliyah-detail-portal]")
			.evaluate((el) => el.parentElement === document.body);
		expect(parentIsBody).toBe(true);

		// Native fullscreen puts the book wrapper in the browser top layer. The
		// enhanced detail must move inside that host rather than stay hidden in
		// the ordinary document layer.
		await page.keyboard.press("Escape");
		await expect(page.locator("[data-aliyah-detail-portal]")).toHaveCount(0);
		await page.mouse.move(10, 10);
		await page.getByRole("button", { name: "כניסה למסך מלא" }).click();
		await expect
			.poll(() => page.evaluate(() => document.fullscreenElement != null))
			.toBe(true);
		await marker.hover();
		await expectPortalInsideViewport(page);
		const portalInsideFullscreenHost = await page
			.locator("[data-aliyah-detail-portal]")
			.evaluate((el) => {
				const host = document.fullscreenElement;
				return host instanceof HTMLElement && el.parentElement === host;
			});
		expect(portalInsideFullscreenHost).toBe(true);
	});
});

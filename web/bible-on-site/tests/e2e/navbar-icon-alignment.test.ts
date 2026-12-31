import { expect, test } from "../util/playwright/test-fixture";

// Regression coverage for #2726 and #3839: every destination row
// shares one icon/text grid, and the storefronts are one row of logos. Measure real boxes,
// not class/property presence: each icon centers on its title line and the
// text column starts at the same inset across rows.

test.describe("NavBar menu icon alignment", () => {
	test("centers each icon vertically on its label's text line", async ({
		page,
	}) => {
		await page.goto("/accessibility");
		await page.getByRole("button", { name: "תפריט ראשי" }).click();
		const menu = page.locator("#main-menu");

		// Measure only after the slide-in transition and webfonts settle.
		await page.waitForFunction(async () => {
			const rect = document
				.getElementById("main-menu")
				?.getBoundingClientRect();
			if (!rect || Math.abs(rect.right - window.innerWidth) > 1) return false;
			await document.fonts.ready;
			return true;
		});

		const rows = await menu.locator("li").evaluateAll((lis) =>
			lis.flatMap((li) => {
				const anchor = Array.from(li.children).find(
					(child): child is HTMLAnchorElement =>
						child instanceof HTMLAnchorElement,
				);
				const img = anchor?.querySelector("img");
				const title = anchor?.children[1]?.firstElementChild;
				if (!img || !anchor || !title) return [];
				const icon = img.getBoundingClientRect();
				// The title's line box, not the glyph extent: alignment is
				// defined against the rendered text line.
				const label = title.getBoundingClientRect();
				const link = anchor.getBoundingClientRect();
				return [
					{
						label: title.textContent?.trim() ?? "",
						delta: icon.top + icon.height / 2 - (label.top + label.height / 2),
						textInset: link.right - label.right,
					},
				];
			}),
		);

		expect(rows.length).toBeGreaterThan(0);
		for (const row of rows) {
			// Pre-fix offset was ~3.5px; sub-pixel rounding keeps this < 1px.
			expect(
				Math.abs(row.delta),
				`icon of "${row.label}" must center on its text line`,
			).toBeLessThanOrEqual(2);
		}
		const insets = rows.map((row) => row.textInset);
		expect(Math.max(...insets) - Math.min(...insets)).toBeLessThanOrEqual(2);

		const stores = await menu
			.locator("a[href^='https://ap'], a[href^='https://play']")
			.evaluateAll((links) =>
				links.map((link) => {
					const { top, width, height } = link.getBoundingClientRect();
					return { top, width, height };
				}),
			);
		expect(stores).toHaveLength(3);
		for (const store of stores) {
			expect(store.top).toBe(stores[0].top);
			expect(Math.min(store.width, store.height)).toBeGreaterThanOrEqual(44);
		}
	});

	test("turns the black icons light on the dark drawer", async ({ page }) => {
		const logo = page.locator("#main-menu a[href^='https://apps.apple'] img");
		await page.goto("/accessibility");
		await expect(logo).toHaveCSS("filter", "none");
		await page.emulateMedia({ colorScheme: "dark" });
		await expect(logo).toHaveCSS("filter", "invert(1)");
	});
});

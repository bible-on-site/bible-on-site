import { expect, test } from "../util/playwright/test-fixture";

const TIQQUN_ROOT = `/${encodeURIComponent("תיקון-קוראים")}`;
const unitPath = (slug: string) => `${TIQQUN_ROOT}/${encodeURIComponent(slug)}`;

/** תיקון קוראים: the hub, the scroll rows and the reader's choices. */
test.describe("תיקון קוראים", () => {
	test("opens a parasha from the hub on its scroll rows", async ({ page }) => {
		await page.goto(TIQQUN_ROOT);
		await expect(
			page.getByRole("heading", { level: 1, name: "תיקון קוראים" }),
		).toBeVisible();
		await page.getByRole("link", { name: /^פרשת נח/ }).click();
		await expect(
			page.getByRole("heading", { level: 1, name: /פרשת נח/ }),
		).toBeVisible();
		await expect(page.locator("#written-parasha-start")).toContainText(
			"אלה תולדת נח נח איש צדיק תמים",
		);
	});

	test("keeps facing rows level and every full row justified", async ({
		page,
	}) => {
		await page.goto(unitPath("נח"));
		await page.evaluate(() => document.fonts.ready.then(() => undefined));
		const problems = await page.evaluate(() => {
			const found: string[] = [];
			const sides = (name: string) =>
				Array.from(
					document.querySelectorAll<HTMLElement>(
						`[data-side="${name}"] [data-row]`,
					),
				);
			const pointed = sides("pointed");
			sides("written").forEach((row, index) => {
				const gap =
					row.getBoundingClientRect().top -
					pointed[index].getBoundingClientRect().top;
				if (Math.abs(gap) > 1) found.push(`row ${index} is ${gap}px off`);
				if (row.scrollWidth > row.clientWidth * 1.02)
					found.push(`row ${index} overflows`);
			});
			return found;
		});
		expect(problems).toEqual([]);
	});

	test("remembers the chosen view", async ({ page }) => {
		await page.goto(unitPath("נח"));
		const scroll = page.getByRole("region", { name: "עמודי ספר התורה" });
		// Inputs are visually hidden; readers press their labels.
		await expect(async () => {
			await page.getByText("ללא ניקוד", { exact: true }).click();
			await expect(scroll).toHaveAttribute("data-view", "scroll", {
				timeout: 1000,
			});
		}).toPass();
		await page.reload();
		await expect(scroll).toHaveAttribute("data-view", "scroll");
		await expect(page.locator("#pointed-parasha-start")).toBeHidden();
	});

	test("redirects a numeric parasha to its Hebrew name", async ({ page }) => {
		await page.goto(`${TIQQUN_ROOT}/2`);
		await expect(page).toHaveURL(
			(url) => decodeURIComponent(url.pathname) === "/תיקון-קוראים/נח",
		);
	});
});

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
		await page.waitForURL(unitPath("נח"));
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
		await expect(async () => {
			await page.getByText("זה מול זה", { exact: true }).click();
			await expect(page.locator("#pointed-parasha-start")).toBeVisible({
				timeout: 1000,
			});
		}).toPass();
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

	test("opens as a Sefer Torah and remembers another view", async ({
		page,
	}) => {
		await page.goto(unitPath("נח"));
		const pointed = page.locator("#pointed-parasha-start");
		await expect(page.locator("#written-parasha-start")).toBeVisible();
		await expect(pointed).toBeHidden();
		// A press before hydration is lost, so press until it takes.
		await expect(async () => {
			await page.getByText("ניקוד וטעמים", { exact: true }).click();
			await expect(pointed).toBeVisible({ timeout: 1000 });
		}).toPass();
		await page.reload();
		await expect(pointed).toBeVisible();
		await expect(page.locator("#written-parasha-start")).toBeHidden();
	});

	test("goes to an aliyah of a special day in the chosen division", async ({
		page,
	}) => {
		await page.goto(unitPath("ראש-השנה-יום-א"));
		await expect(async () => {
			await page.getByLabel("חלוקת העליות").selectOption("shabbat");
			await expect(page.getByRole("button", { name: /^שביעי/ })).toBeVisible({
				timeout: 1000,
			});
		}).toPass();
		const maftir = page.locator(
			'[data-scroll="1"] [data-side="written"] [data-starts~="146:1"]',
		);
		await page.getByRole("button", { name: /^מפטיר/ }).click();
		await expect(maftir).toBeInViewport();
		await expect(
			page.getByRole("heading", { name: "הפטרה", exact: true }),
		).toBeAttached();
	});

	test("rolls to the next column with the roller", async ({ page }) => {
		await page.goto(unitPath("נח"));
		const parchment = page.getByRole("region", { name: "עמודי ספר התורה" });
		const position = () => parchment.evaluate((element) => element.scrollLeft);
		await expect(async () => {
			await page.getByRole("button", { name: "גלילה לעמוד הבא" }).click();
			await expect.poll(position, { timeout: 1000 }).toBeLessThan(-400);
		}).toPass();
		await page.getByRole("button", { name: "גלילה לעמוד הקודם" }).click();
		await expect.poll(position).toBeGreaterThan(-100);
	});

	test("redirects a numeric parasha to its Hebrew name", async ({ page }) => {
		await page.goto(`${TIQQUN_ROOT}/2`);
		await expect(page).toHaveURL(
			(url) => decodeURIComponent(url.pathname) === "/תיקון-קוראים/נח",
		);
	});
});

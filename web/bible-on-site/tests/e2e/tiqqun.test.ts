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
		await page
			.getByRole("link", { name: /^פרשת נח/ })
			.last()
			.click();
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
		// A phone has no room for two columns: the scroll row goes underneath.
		const isStacked = (page.viewportSize()?.width ?? 0) <= 700;
		const problems = await page.evaluate((stacked) => {
			const found: string[] = [];
			const sides = (name: string) =>
				Array.from(
					document.querySelectorAll<HTMLElement>(
						`[data-side="${name}"] [data-row]`,
					),
				);
			const pointed = sides("pointed");
			sides("written").forEach((row, index) => {
				const facing = pointed[index].getBoundingClientRect();
				const gap =
					row.getBoundingClientRect().top -
					(stacked ? facing.bottom : facing.top);
				if (Math.abs(gap) > 1) found.push(`row ${index} is ${gap}px off`);
				if (row.scrollWidth > row.clientWidth * 1.02)
					found.push(`row ${index} overflows`);
			});
			return found;
		}, isStacked);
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

	test("opens on the parasha and shows the vowels of a pressed row", async ({
		page,
	}) => {
		await page.goto(unitPath("יתרו"));
		const written = page.locator("#written-parasha-start");
		await expect(written).toBeInViewport();
		const pointed = page.locator("#pointed-parasha-start");
		await expect(pointed).toBeHidden();
		await written.click();
		await expect(pointed).toBeVisible();
		await expect(pointed).toContainText("יִתְר֨וֹ");
		await pointed.click();
		await expect(pointed).toBeHidden();
	});

	test("keeps the reader's row when the casing changes", async ({ page }) => {
		await page.goto(unitPath("יתרו"));
		const row = page.locator("#written-parasha-start");
		await expect(row).toBeInViewport();
		const before = await row.boundingBox();
		const tik = page.getByRole("radio", { name: "תיק" });
		// A press before hydration is lost, so press until it takes.
		await expect(async () => {
			await page.locator("label", { has: tik }).click();
			await expect(
				page.locator('[data-scroll="0"] [data-casing="tik"]'),
			).toBeVisible({
				timeout: 1000,
			});
		}).toPass();
		const after = await row.boundingBox();
		expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(4);
	});

	for (const casing of ["rollers", "tik"]) {
		test(`shows the rolling arrows from the top of the page: ${casing}`, async ({
			page,
		}) => {
			await page.addInitScript(
				(settings) => localStorage.setItem("tiqqunSettings", settings),
				JSON.stringify({ view: "scroll", casing }),
			);
			await page.goto(unitPath("יתרו"));
			await expect(
				page.locator(`[data-scroll="0"] [data-casing="${casing}"]`),
			).toBeVisible();
			const arrows = page.locator('[data-scroll="0"] [data-step]');
			await expect(arrows).toHaveCount(2);
			for (const top of [0, 1200]) {
				await page.evaluate(
					(y) => window.scrollTo({ top: y, behavior: "instant" }),
					top,
				);
				for (const arrow of await arrows.all())
					await expect(arrow).toBeInViewport({ ratio: 1 });
			}
		});
	}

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

	test("goes to the haftarah and opens the scroll of another custom", async ({
		page,
	}) => {
		await page.goto(unitPath("בראשית"));
		await page.getByRole("link", { name: "הפטרה", exact: true }).click();
		const haftarah = page.locator("#haftarah");
		await expect(page.locator("#haftarah-heading")).toBeInViewport();
		const temani = haftarah.getByRole("region", { name: /תימנים$/ });
		// A press before hydration is lost, so press until it takes.
		await expect(async () => {
			await haftarah.getByRole("button", { name: /^תימנים/ }).click();
			await expect(temani).toBeVisible({ timeout: 1000 });
		}).toPass();
		// No row outgrows its column, on either side.
		await page.getByText("זה מול זה").click();
		const overflow = await temani.evaluate(
			(parchment) =>
				Array.from(parchment.querySelectorAll("[data-row]")).filter(
					(row) => row.scrollWidth > row.clientWidth + 1,
				).length,
		);
		expect(overflow).toBe(0);
	});

	test("rolls to the next column with the roller", async ({ page }) => {
		await page.goto(unitPath("נח"));
		const parchment = page.getByRole("region", { name: "עמודי ספר התורה" });
		const position = () => parchment.evaluate((element) => element.scrollLeft);
		// The second column takes the place of the first, whatever its width.
		const nextColumn = await parchment.evaluate(({ children: [open, next] }) =>
			Math.ceil(
				next.getBoundingClientRect().right - open.getBoundingClientRect().right,
			),
		);
		await expect(async () => {
			await page
				.locator('[data-scroll="0"]')
				.getByRole("button", { name: "גלילה לעמוד הבא" })
				.click();
			await expect
				.poll(position, { timeout: 1000 })
				.toBeLessThanOrEqual(nextColumn + 1);
		}).toPass();
		// A press repeated around hydration may have rolled two columns.
		await expect(async () => {
			await page
				.locator('[data-scroll="0"]')
				.getByRole("button", { name: "גלילה לעמוד הקודם" })
				.click();
			await expect.poll(position, { timeout: 1000 }).toBeGreaterThan(-100);
		}).toPass();
	});

	test("redirects a numeric parasha to its Hebrew name", async ({ page }) => {
		await page.goto(`${TIQQUN_ROOT}/2`);
		await expect(page).toHaveURL(
			(url) => decodeURIComponent(url.pathname) === "/תיקון-קוראים/נח",
		);
	});
});

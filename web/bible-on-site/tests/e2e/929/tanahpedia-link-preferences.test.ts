import type { Page } from "@playwright/test";
import { expect, test } from "../../util/playwright/test-fixture";

const settingsValue = (pesukim: string, articles: string) =>
	JSON.stringify({
		v: 2,
		tanahpediaPesukim: pesukim,
		tanahpediaArticles: articles,
	});

async function choosePreference(
	page: Page,
	groupName: "פסוקים" | "מאמרים",
	choice: "כבוי" | "מופע ראשון בלבד" | "כל המופעים",
) {
	await page.getByRole("button", { name: "הגדרות קריאה", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "הגדרות קריאה" });
	const display = dialog.getByRole("region", { name: "תצוגה" });
	const references = display.getByRole("button", {
		name: "הפניות",
		exact: true,
	});
	if ((await references.getAttribute("aria-expanded")) === "false") {
		await references.click();
	}
	await display
		.getByRole("group", { name: groupName })
		.getByRole("radio", { name: choice })
		.click();
	await dialog.getByRole("button", { name: "סגירת הגדרות" }).click();
	await expect(dialog).not.toBeVisible();
}

async function attribute(locator: ReturnType<Page["locator"]>, name: string) {
	return locator.evaluate((element, attr) => element.getAttribute(attr), name);
}

test.describe("Tanahpedia link preferences", () => {
	test("first occurrence applies per perek and resets when re-entering the content", async ({
		page,
	}) => {
		await page.addInitScript(
			(value) => {
				if (sessionStorage.getItem("tanahpedia-settings-seeded")) return;
				localStorage.setItem("perekReaderSettings", value);
				sessionStorage.setItem("tanahpedia-settings-seeded", "1");
			},
			settingsValue("first", "all"),
		);
		await page.goto("/929/1");

		const elohimFirst = page.locator(
			'#pasuk-1 a[data-tanahpedia-entry="אלהים"]',
		);
		const elohimRepeat = page.locator(
			'#pasuk-2 a[data-tanahpedia-entry="אלהים"]',
		);
		const orLinks = page.locator('#pasuk-3 a[data-tanahpedia-entry="אור"]');
		await expect.poll(() => attribute(elohimFirst, "href")).not.toBeNull();
		await expect.poll(() => attribute(elohimRepeat, "href")).toBeNull();
		await expect(orLinks).toHaveCount(2);
		await expect.poll(() => attribute(orLinks.nth(0), "href")).not.toBeNull();
		await expect.poll(() => attribute(orLinks.nth(1), "href")).toBeNull();

		await page.locator('.top-nav a[href="/"]').click();
		await expect(page).toHaveURL(/\/$/);
		await page.goBack();
		await expect(page).toHaveURL(/\/929\/1/);
		await expect.poll(() => attribute(elohimFirst, "href")).not.toBeNull();
		await expect.poll(() => attribute(elohimRepeat, "href")).toBeNull();
	});

	test("pesukim and article choices are independent, immediate, persistent and preserve ordinary links", async ({
		page,
	}) => {
		await page.addInitScript(
			(value) => {
				if (sessionStorage.getItem("tanahpedia-settings-seeded")) return;
				localStorage.setItem("perekReaderSettings", value);
				sessionStorage.setItem("tanahpedia-settings-seeded", "1");
			},
			settingsValue("all", "all"),
		);
		await page.goto("/929/1/1");
		const article = page.locator("[data-tanahpedia-article-scope]");
		await expect(article).toBeVisible();

		const generated = article.locator("a.tanahpedia-mention").first();
		const aliasRepeat = article.getByText("ישראל בכתובת חלופית");
		const authoredFirst = article.getByText("אלהים ראשון");
		const authoredRepeat = article.getByText("אלהים חוזר");
		const regular = article.getByText("קישור רגיל");
		const external = article.getByText("קישור חיצוני");
		for (const locator of [
			generated,
			aliasRepeat,
			authoredFirst,
			authoredRepeat,
			regular,
			external,
		]) {
			await expect.poll(() => attribute(locator, "href")).not.toBeNull();
		}

		await choosePreference(page, "פסוקים", "כבוי");
		const pasukLink = page.locator('#pasuk-1 a[data-tanahpedia-entry="אלהים"]');
		await expect.poll(() => attribute(pasukLink, "href")).toBeNull();
		await expect.poll(() => attribute(authoredFirst, "href")).not.toBeNull();

		await choosePreference(page, "מאמרים", "מופע ראשון בלבד");
		await expect.poll(() => attribute(generated, "href")).not.toBeNull();
		await expect.poll(() => attribute(aliasRepeat, "href")).toBeNull();
		await expect.poll(() => attribute(authoredFirst, "href")).not.toBeNull();
		await expect.poll(() => attribute(authoredRepeat, "href")).toBeNull();
		await expect.poll(() => attribute(regular, "href")).toBe("/929/1");
		await expect
			.poll(() => attribute(external, "href"))
			.toBe("https://example.com/pedia/אלהים");
		await expect.poll(() => attribute(pasukLink, "href")).toBeNull();
		expect(
			await page.evaluate(() =>
				JSON.parse(localStorage.getItem("perekReaderSettings") ?? "{}"),
			),
		).toMatchObject({ tanahpediaPesukim: "off", tanahpediaArticles: "first" });

		await page.reload();
		await expect(article).toBeVisible();
		await expect.poll(() => attribute(pasukLink, "href")).toBeNull();
		await expect.poll(() => attribute(authoredFirst, "href")).not.toBeNull();
		await expect.poll(() => attribute(authoredRepeat, "href")).toBeNull();
	});
});

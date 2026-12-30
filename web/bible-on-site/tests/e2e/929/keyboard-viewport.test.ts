import { expect, test } from "../../util/playwright/test-fixture";

test.beforeAll(async ({ request }) => {
	// Cold Turbopack compilation of /search and the reader route is a
	// server-start cost, not part of the interaction measured by the local budget.
	const response = await request.get("/search?type=perek");
	expect(response.ok()).toBe(true);
	const readerResponse = await request.get("/929/1");
	expect(readerResponse.ok()).toBe(true);
});

test("keeps search, the reader and its chapter picker usable at keyboard height", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1024, height: 768 });
	await page.goto("/search?type=perek");
	await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
		"content",
		/(?:^|,\s*)interactive-widget=resizes-content(?:,|$)/,
	);
	const input = page.getByRole("searchbox", { name: "מונח חיפוש" });
	// The server-rendered search input is intentionally enabled for the no-JS
	// form fallback. Wait for the shared header control's hydration witness so
	// this test exercises the hydrated client search path rather than racing it
	// into a full native form navigation.
	await expect(
		page.getByRole("button", { name: "התאמות נגישות" }),
	).toBeEnabled();
	await input.click();
	// Desktop Chromium cannot open a native touch keyboard.
	await page.setViewportSize({ width: 1024, height: 460 });
	await expect(input).toBeFocused();
	await expect(input).toBeInViewport();
	await input.fill("בראשית");
	const submit = page.getByRole("button", { name: "חיפוש", exact: true });
	await expect(submit).toBeInViewport();
	await submit.click();
	await page.locator('a[data-result-link][href="/929/1"]').click();

	const reader = page.locator("main.seo-content");
	await expect(reader).toBeInViewport();
	await expect(reader).toHaveCSS("height", "388px");
	const breadcrumb = reader.getByRole("navigation", { name: "Breadcrumb" });
	const picker = breadcrumb.getByRole("button", { name: /לבחירת פרק אחר/ });
	await expect(picker).toBeInViewport();
	await picker.click();
	await expect(picker).toHaveAttribute("aria-expanded", "true");
	const secondPerek = breadcrumb.locator('a[href="/929/2"]');
	await expect(secondPerek).toBeInViewport();
	await secondPerek.click();
	await expect(page).toHaveURL(/\/929\/2$/);

	// Keyboard dismissal restores the full usable reader height.
	await page.setViewportSize({ width: 1024, height: 768 });
	await expect(reader).toHaveCSS("height", "696px");
});

import { expect, test } from "../../util/playwright/test-fixture";

/**
 * E2E tests for the article detail page (/929/[number]/[slug]).
 *
 * Test data (tanah_test_data.sql): perek 1 has articles; first article has
 * name "בראשית ברא - עיון בפסוק הראשון", author 1 "הרב לדוגמא שליט"א", and HTML content.
 */

test.describe("Article page", () => {
	test("shows rabbi name, picture, title, and article body", async ({
		page,
	}) => {
		// Direct navigation to first article of perek 1
		await page.goto("/929/1/1");

		const articleView = page.locator("#article-view");
		await expect(articleView).toBeVisible({ timeout: 10_000 });

		// Rabbi (author) name in header
		await expect(
			articleView.locator("span").filter({ hasText: "הרב לדוגמא" }),
		).toBeVisible();

		// Rabbi picture
		await expect(articleView.locator("img[alt*='הרב']")).toBeVisible();

		// Article title
		await expect(
			articleView.getByRole("heading", { name: /בראשית ברא/ }),
		).toBeVisible();

		// Article body content (test data has "פתיחה" and "בראשית" in content)
		await expect(articleView.getByText("פתיחה")).toBeVisible();
		await expect(
			articleView.getByRole("heading", { name: /פירוש המילה "בראשית"/ }),
		).toBeVisible();
	});

	test("author name links to author page", async ({ page }) => {
		await page.goto("/929/1/1");

		const articleView = page.locator("#article-view");
		await expect(articleView).toBeVisible({ timeout: 10_000 });

		const authorLink = articleView.locator('a[href*="/929/authors/"]');
		await expect(authorLink).toBeVisible();

		await authorLink.click();
		await page.waitForURL(/\/929\/authors\/.+$/);
		await expect(page.locator("h1")).toContainText("הרב");
	});

	test("back to perek link returns to perek page", async ({ page }) => {
		await page.goto("/929/1/1");

		const backLink = page.getByRole("link", { name: /חזרה לפרק/ });
		await expect(backLink).toBeVisible();
		await expect(backLink).toHaveAttribute("href", "/929/1");

		await backLink.click();
		await page.waitForURL(/\/929\/1$/);
		await expect(page).toHaveURL(/\/929\/1$/);
	});

	test("aligns article-route controls in the unified command row (#2786)", async ({
		page,
	}) => {
		await page.goto("/929/1/1");

		const articleView = page.locator("#article-view");
		const commandRow = articleView.getByRole("group", {
			name: "פעולות מאמר",
		});
		await expect(commandRow).toBeVisible();

		// The row trails the article — the main content stays on top
		// (review ask: on the standalone route the commands sit at the
		// bottom).
		const ordering = await articleView.evaluate((article) => {
			const children = Array.from(article.children);
			const row = article.querySelector("[data-flipbook-no-flip]");
			const header = article.querySelector("header");
			const body = article.querySelector('[class*="articleBody"]');
			const follows = (before: Element | null, after: Element | null) =>
				before != null &&
				after != null &&
				!!(
					before.compareDocumentPosition(after) &
					Node.DOCUMENT_POSITION_FOLLOWING
				);
			return {
				rowLast: children[children.length - 1] === row?.parentElement,
				rowAfterHeader: follows(header, row),
				rowAfterBody: follows(body, row),
			};
		});
		expect(ordering).toEqual({
			rowLast: true,
			rowAfterHeader: true,
			rowAfterBody: true,
		});

		// Return is a real link to the perek route; share is a command button.
		await expect(
			commandRow.getByRole("link", { name: "חזרה לפרק" }),
		).toHaveAttribute("href", "/929/1");
		const share = commandRow.getByRole("button", { name: "שתף" });
		await expect(share).toBeVisible();
		// Both commands share the one base control treatment.
		const treatment = await commandRow.evaluate((row) =>
			Array.from(row.querySelectorAll("[data-article-action]")).map((el) => {
				const computed = getComputedStyle(el);
				return {
					height: el.getBoundingClientRect().height,
					radius: computed.borderRadius,
					background: computed.backgroundColor,
					border: computed.borderColor,
				};
			}),
		);
		expect(treatment.length).toBe(2);
		expect(treatment[1]).toEqual(treatment[0]);

		// No fullscreen command on a route that already is a full page, and
		// the old bottom-only back row is gone.
		await expect(
			commandRow.getByRole("button", { name: "מסך מלא" }),
		).toHaveCount(0);
		await expect(articleView.getByText("חזרה לפרק →")).toHaveCount(0);
	});

	test("renders authored blockquotes with the RTL editorial treatment (#3443)", async ({
		page,
	}) => {
		// Fixture article 2 carries a blockquote with a nested quote inside.
		await page.goto("/929/1/2");

		const articleView = page.locator("#article-view");
		await expect(articleView).toBeVisible({ timeout: 10_000 });

		const quote = articleView.locator("blockquote").first();
		await expect(quote).toBeVisible();
		await expect(quote).toContainText("אמר רבי יצחק");
		await expect(quote.locator("blockquote")).toContainText("ציטוט מקונן");

		const styles = await quote.evaluate((el) => {
			const computed = getComputedStyle(el);
			const mark = getComputedStyle(el, "::before");
			return {
				borderRightWidth: computed.borderRightWidth,
				borderRightStyle: computed.borderRightStyle,
				borderLeftWidth: computed.borderLeftWidth,
				paddingRight: computed.paddingRight,
				markContent: mark.content,
				markFontSize: mark.fontSize,
				markUserSelect: mark.userSelect,
			};
		});

		// border-inline-start resolves to the right edge under the page's RTL
		// direction — the accent rule hugs the quote's leading side.
		expect(styles.borderRightStyle).toBe("solid");
		expect(Number.parseFloat(styles.borderRightWidth)).toBeGreaterThan(0);
		expect(Number.parseFloat(styles.borderLeftWidth)).toBe(0);
		expect(Number.parseFloat(styles.paddingRight)).toBeGreaterThan(0);

		// The decorative quotation mark is generated content only: present in
		// the paint layer, absent from DOM text, and unselectable.
		expect(styles.markContent).toContain("“");
		expect(Number.parseFloat(styles.markFontSize)).toBeGreaterThan(30);
		expect(styles.markUserSelect).toBe("none");
		const copiedText = await quote.evaluate((el) => el.textContent ?? "");
		expect(copiedText).not.toContain("“");
	});

	test("opening article from carousel shows same article content", async ({
		page,
	}) => {
		await page.goto("/929/1");

		const articlesSection = page.locator("section").filter({
			has: page.locator("text=מאמרים על הפרק"),
		});
		await expect(articlesSection).toBeVisible();

		// Click first article in carousel
		await articlesSection.locator("a").first().click();
		await page.waitForURL(/\/929\/1\/\d+$/);

		// Same article view content
		const articleView = page.locator("#article-view");
		await expect(articleView).toBeVisible({ timeout: 10_000 });
		await expect(
			articleView.getByRole("heading", { name: /בראשית ברא/ }),
		).toBeVisible();
	});
	test("completes stored reading progress before the footnotes begin (#3876)", async ({
		page,
	}) => {
		await page.goto("/929/320/8");
		const articleView = page.locator("#article-view");
		await expect(articleView).toBeVisible({ timeout: 10_000 });
		const progress = articleView.getByRole("progressbar", {
			name: "התקדמות קריאה",
		});
		await expect(progress).toBeVisible();
		// Stale metric rows that still include footnotes change the block count
		// and force the whole-content fallback; asserting exact positional blocks
		// keeps the completion assertion meaningful instead of masking staleness.
		await expect(progress).toHaveAttribute("data-positioning", "blocks");

		const scroll = await articleView.evaluate((article) => {
			const body = article.querySelector('[class*="articleBody"]');
			const footnotes = body?.querySelector("section.footnotes");
			if (
				!(body instanceof HTMLElement) ||
				!(footnotes instanceof HTMLElement)
			) {
				throw new Error("article footnote fixture missing");
			}
			const documentTop = (el: HTMLElement) =>
				el.getBoundingClientRect().top + window.scrollY;
			const maxScroll =
				document.documentElement.scrollHeight - window.innerHeight;
			return {
				proseEndScroll: documentTop(footnotes) - window.innerHeight,
				maxScroll,
				footnoteTop: documentTop(footnotes),
			};
		});
		expect(scroll.proseEndScroll).toBeGreaterThan(0);
		expect(scroll.proseEndScroll).toBeLessThan(scroll.maxScroll);

		// At this position the first footnote is exactly below the viewport.
		// Because stored calc-v2 rows count only the prose, the position bar is
		// already complete rather than waiting for the reference apparatus.
		await page.evaluate(
			(y) => window.scrollTo({ top: y, behavior: "instant" }),
			scroll.proseEndScroll,
		);
		await expect(progress).toHaveAttribute("aria-valuenow", "100");

		await page.evaluate(
			(y) => window.scrollTo({ top: y, behavior: "instant" }),
			scroll.maxScroll,
		);
		await expect(progress).toHaveAttribute("aria-valuenow", "100");
	});
});

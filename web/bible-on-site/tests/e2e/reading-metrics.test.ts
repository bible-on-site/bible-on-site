import type { Page } from "@playwright/test";
import mysql, { type RowDataPacket } from "mysql2/promise";
import { parseDbUrl } from "../../src/lib/db-config";
import {
	formatReadingTimeLabel,
	isoDurationSeconds,
} from "../../src/lib/reading-metrics/format";
import { expect, test } from "../util/playwright/test-fixture";

/**
 * End-to-end coverage of the shared reading-metrics presentation (#2607).
 *
 * The persisted decoration is asserted where a reader actually meets it:
 * the זמן קריאה משוער badge on all four content types, the pre-entry
 * estimate on article preview cards, the word-weighted progress bar inside
 * a real independently scrolled reading surface, and the JSON-LD
 * `wordCount`/`timeRequired` emission. Fixtures (tanah_test_data.sql,
 * tanah_mention_test_data.sql) carry real shared-counter values for
 * בראשית א, its first two articles and רש"י, plus the משה רבנו entry;
 * בראשית ב intentionally has no metric rows so unknown metadata degrades
 * to a badge-less render.
 *
 * Stored fixture values driving the expected labels (220 wpm, seconds
 * ceiled): perek 1 — 361 words / 99s → "2 דקות"; article 1 — 257 / 71s →
 * "2 דקות"; article 2 — 288 / 79s → "2 דקות"; משה רבנו — 1084 / 296s →
 * "5 דקות".
 *
 * The perush decoration is the one exception to hardcoded expectations:
 * note/perush metrics are pipeline-derived, and environments with the real
 * perushim corpus recompute them from the full corpus notes — the import
 * drops and recreates those tables, so the fixture rows survive only where
 * the corpus is absent. The test therefore reads the stored row for the
 * perush it opens and asserts the badge and JSON-LD match whatever that row
 * holds, which is the honest cross-environment contract for persisted metrics.
 */

const BADGE = "זמן קריאה משוער";
const PROGRESS_NAME = "התקדמות קריאה";

/** Every JSON-LD graph node on the page, parsed from the served scripts. */
async function jsonldNodes(page: Page): Promise<Record<string, unknown>[]> {
	const scripts = await page
		.locator('script[type="application/ld+json"]')
		.allTextContents();
	const nodes: Record<string, unknown>[] = [];
	for (const script of scripts) {
		const parsed = JSON.parse(script) as {
			"@graph"?: Record<string, unknown>[];
		};
		nodes.push(...(parsed["@graph"] ?? []));
	}
	return nodes;
}

test.describe("Reading metrics (#2607)", () => {
	test.describe("perek reading view", () => {
		test("shows the stored estimate badge and emits JSON-LD metrics", async ({
			page,
		}) => {
			await page.goto("/929/1");

			// The perek badge is a direct child of the reading surface — card
			// badges inside the article carousels never match this selector.
			const badge = page.locator('main > [class*="readingTime"]');
			await expect(badge).toHaveText(`${BADGE}: 2 דקות`);

			const nodes = await jsonldNodes(page);
			const chapter = nodes.find((node) => node["@type"] === "Chapter");
			expect(chapter).toBeDefined();
			expect(chapter?.wordCount).toBe(361);
			expect(chapter?.timeRequired).toBe("PT99S");
		});

		test("tracks word-weighted reading position inside the independent perek scroller", async ({
			page,
		}) => {
			await page.goto("/929/1");

			const scroller = page.locator("main.seo-content");
			await expect(scroller).toBeVisible();
			const progress = scroller.getByRole("progressbar", {
				name: PROGRESS_NAME,
			});
			await expect(progress).toBeVisible();
			// Pasuk units resolve against the rendered #pasuk-N elements —
			// keyed positioning proves every stored pasuk row mapped.
			await expect(progress).toHaveAttribute("data-positioning", "keyed");

			// The container is a real independent scroller: it must own a
			// scroll range before the position assertions mean anything.
			const range = await scroller.evaluate((el) => ({
				scrollable: el.scrollHeight - el.clientHeight,
				height: el.scrollHeight,
			}));
			expect(range.scrollable).toBeGreaterThan(0);

			// At rest the anchor sits at the counted text top: nothing read.
			await expect(progress).toHaveAttribute("aria-valuenow", "0");

			// Fully scrolled, the anchor reaches the end of the counted
			// scripture — never the perushim/articles chrome below it.
			await scroller.evaluate((el) => {
				el.scrollTop = el.scrollHeight;
			});
			await expect(progress).toHaveAttribute("aria-valuenow", "100");

			// Reading position is current position: scrolling back down the
			// chapter lowers the percentage instead of pinning a high score.
			await scroller.evaluate((el) => {
				el.scrollTop = 0;
			});
			await expect(progress).toHaveAttribute("aria-valuenow", "0");

			// Mid-scroll lands strictly between the boundaries. The paint
			// is a rAF away from the scroll event, so the read retries
			// instead of sampling the previous frame's percentage.
			await scroller.evaluate((el) => {
				el.scrollTop = (el.scrollHeight - el.clientHeight) / 2;
			});
			await expect(async () => {
				const mid = Number(await progress.getAttribute("aria-valuenow"));
				expect(mid).toBeGreaterThan(0);
				expect(mid).toBeLessThan(100);
			}).toPass();
		});
	});

	test.describe("article previews before entering", () => {
		test("perek carousel cards carry the full-article estimate next to the abstract", async ({
			page,
		}) => {
			await page.goto("/929/1");

			// Article 1's card shows the stored full-body estimate — computed
			// from the authored content, never the abstract beside it.
			const firstCard = page.locator("a#article-1");
			await expect(firstCard).toBeVisible();
			await expect(firstCard).toContainText(`${BADGE}: 2 דקות`);
			// The estimate decorates the preview — the abstract stays the
			// authored text without an appended sentence.
			await expect(firstCard).toContainText("בראשית ברא - עיון בפסוק הראשון");

			const secondCard = page.locator("a#article-2");
			await expect(secondCard).toBeVisible();
			await expect(secondCard).toContainText(`${BADGE}: 2 דקות`);

			// Article 4 has no metric row: unknown metadata renders no badge
			// rather than a fabricated estimate.
			const unmeasuredCard = page.locator("a#article-4");
			await expect(unmeasuredCard).toBeVisible();
			await expect(unmeasuredCard).not.toContainText(BADGE);
		});

		test("the opened article shows the same estimate as its preview card", async ({
			page,
		}) => {
			// Straight into the article: the preview half of the consistency
			// pair is the carousel test above — both read the one stored row.
			await page.goto("/929/1/1");
			const articleView = page.locator("#article-view");
			await expect(articleView).toBeVisible({ timeout: 10_000 });
			await expect(
				articleView.locator('[class*="readingTime"]').first(),
			).toHaveText(`${BADGE}: 2 דקות`);

			// Stored readable blocks align with the rendered prose segments —
			// the positional mapping only engages when every block resolves.
			const progress = articleView.getByRole("progressbar", {
				name: PROGRESS_NAME,
			});
			await expect(progress).toBeVisible();
			await expect(progress).toHaveAttribute("data-positioning", "blocks");

			// The full article's JSON-LD carries the same stored baseline.
			const nodes = await jsonldNodes(page);
			const article = nodes.find((node) => node["@type"] === "Article");
			expect(article).toBeDefined();
			expect(article?.wordCount).toBe(257);
			expect(article?.timeRequired).toBe("PT71S");
		});
	});

	test.describe("perush reading view", () => {
		test("shows the stored perush-on-perek estimate and emits JSON-LD metrics", async ({
			page,
		}) => {
			// The expected label comes from the stored row itself: corpus-bearing
			// environments hold pipeline-computed values for רש"י on בראשית א,
			// fixture-only environments hold the fixture row — either way the
			// badge must render what the database persists.
			const perushName = 'רש"י';
			const db = await mysql.createConnection(
				parseDbUrl(process.env.DB_URL ?? ""),
			);
			let expectedMetric: {
				wordCount: number;
				estimatedSeconds: number;
				label: string | null;
			} | null = null;
			try {
				const [rows] = await db.execute<RowDataPacket[]>(
					"SELECT pm.word_count AS wordCount, pm.estimated_seconds AS estimatedSeconds " +
						"FROM tanah_perush_metric pm " +
						"JOIN perush p ON p.id = pm.perush_id " +
						"WHERE p.name = ? AND pm.perek_id = 1",
					[perushName],
				);
				expect(
					rows.length,
					"a stored perush metric row must exist for the opened view",
				).toBeGreaterThan(0);
				const row = rows[0];
				if (!row) {
					throw new Error("the asserted perush metric row is missing");
				}
				const estimatedSeconds = Number(row.estimatedSeconds);
				expectedMetric = {
					wordCount: Number(row.wordCount),
					estimatedSeconds,
					label: formatReadingTimeLabel(estimatedSeconds),
				};
			} finally {
				await db.end();
			}
			if (expectedMetric === null) {
				throw new Error("the asserted perush metric row is missing");
			}
			expect(
				expectedMetric.label,
				"the stored perush metric must carry a positive estimate",
			).not.toBeNull();
			if (expectedMetric.label === null) {
				throw new Error("the asserted perush metric label is missing");
			}

			await page.goto(`/929/1/${encodeURIComponent(perushName)}`);

			const perushView = page.locator("#perush-view");
			await expect(perushView).toBeVisible({ timeout: 10_000 });
			await expect(perushView.locator("header")).toContainText(
				expectedMetric.label,
			);

			// Note-level units key onto the rendered notes.
			const progress = perushView.getByRole("progressbar", {
				name: PROGRESS_NAME,
			});
			await expect(progress).toBeVisible();
			await expect(progress).toHaveAttribute("data-positioning", "keyed");

			// The perush JSON-LD carries the same stored row as the visible badge —
			// never a client-recounted or fixture-hardcoded value.
			const nodes = await jsonldNodes(page);
			const article = nodes.find((node) => node["@type"] === "Article");
			expect(article).toBeDefined();
			expect(article?.wordCount).toBe(expectedMetric.wordCount);
			expect(article?.timeRequired).toBe(
				isoDurationSeconds(expectedMetric.estimatedSeconds),
			);
		});
	});

	test.describe("tanahpedia entry reading view", () => {
		test("shows the stored entry estimate and emits JSON-LD metrics", async ({
			page,
		}) => {
			await page.goto(`/pedia/${encodeURIComponent("משה-רבנו")}`);

			const badge = page.locator('main > [class*="readingTime"]');
			await expect(badge).toHaveText(`${BADGE}: 5 דקות`);

			const nodes = await jsonldNodes(page);
			const webPage = nodes.find((node) => node["@type"] === "WebPage");
			expect(webPage).toBeDefined();
			expect(webPage?.wordCount).toBe(1084);
			expect(webPage?.timeRequired).toBe("PT296S");
		});
	});

	test.describe("unknown metadata degradation", () => {
		test("a perek without stored metrics renders clean without badge or bar", async ({
			page,
		}) => {
			await page.goto("/929/2");

			// The chapter itself renders — missing decoration never hides content.
			await expect(page.locator("#pasuk-1")).toBeVisible();
			// No perek-level badge: the only estimate on this page lives inside
			// the לקריאה נוספת recommendation card, nested deep inside its link.
			await expect(page.locator('main > [class*="readingTime"]')).toHaveCount(
				0,
			);
			// No stored pasuk units → no progress bar at all.
			await expect(
				page.getByRole("progressbar", { name: PROGRESS_NAME }),
			).toHaveCount(0);
		});
	});
});

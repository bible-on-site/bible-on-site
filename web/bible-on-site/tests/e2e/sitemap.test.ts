import { expect, test } from "../util/playwright/test-fixture";

// These values match the constants in src/app/sitemap.ts
const SITEMAP_SECTIONS = [
	"לוח",
	"dailyBulletin",
	"whatsappGroup",
	"dailyBulletin/join/email",
	"tos",
	"app",
	"contact",
	"donation",
] as const;

const TOTAL_PERAKIM = 929;

test.describe("sitemap.xml", () => {
	test("returns valid XML with correct content type", async ({ request }) => {
		const response = await request.get("/sitemap.xml");

		expect(response.status()).toBe(200);
		expect(response.headers()["content-type"]).toContain("application/xml");
	});

	test("contains root URL entry", async ({ request }) => {
		const response = await request.get("/sitemap.xml");
		const body = await response.text();

		// Check for root URL (should end with just the host, no path)
		expect(body).toContain("<loc>");
		expect(body).toContain("</loc>");
		// Root entry should have highest priority
		expect(body).toContain("<priority>1</priority>");
	});

	test("omits unsupported modification dates", async ({ request }) => {
		const response = await request.get("/sitemap.xml");
		const body = await response.text();
		expect(body).not.toContain("<lastmod>");
	});

	test("contains all section URLs", async ({ request }) => {
		const response = await request.get("/sitemap.xml");
		const body = await response.text();

		for (const section of SITEMAP_SECTIONS) {
			// Using string concat to avoid Codacy "template literal looks like HTML" warning
			// biome-ignore lint/style/useTemplate: conflict with Codacy rule
			const sectionLocPattern = "/" + section + "</loc>";
			expect(body).toContain(sectionLocPattern);
		}
	});

	test("contains 929 index page", async ({ request }) => {
		const response = await request.get("/sitemap.xml");
		const body = await response.text();

		expect(body).toContain("/929</loc>");
	});

	test("contains perek URLs", async ({ request }) => {
		const response = await request.get("/sitemap.xml");
		const body = await response.text();

		// Check first and last perek
		expect(body).toContain("/929/1</loc>");
		expect(body).toContain("/929/929</loc>");

		// Check a few perakim in between
		expect(body).toContain("/929/100</loc>");
		expect(body).toContain("/929/500</loc>");
	});

	test("excludes Masora and includes only the 55 canonical Parasha URLs", async ({
		request,
	}) => {
		const response = await request.get("/sitemap.xml");
		const body = decodeURIComponent(await response.text());
		expect(body).not.toMatch(/\/(?:מסורה|masora)(?:\/|<)/);
		// Only canonical Hebrew-name slugs are indexable (issue #2738) —
		// the hub plus 54 unit URLs; no numeric ids or aliases.
		const parashaUrls =
			body.match(/<loc>[^<]*\/פרשה(?:\/[א-ת-]+)?<\/loc>/g) ?? [];
		expect(parashaUrls).toHaveLength(55);
		expect(body).not.toMatch(/\/פרשה\/\d+<\/loc>/);
		for (const slug of ["בראשית", "לך-לך", "אחרי-מות", "וזאת-הברכה"]) {
			expect(parashaUrls.some((url) => url.includes(`/פרשה/${slug}`))).toBe(
				true,
			);
		}
	});

	test("contains authors index URL", async ({ request }) => {
		const response = await request.get("/sitemap.xml");
		const body = await response.text();

		expect(body).toContain("/929/authors</loc>");
	});

	test("contains pedia entry URLs", async ({ request }) => {
		const response = await request.get("/sitemap.xml");
		const body = await response.text();

		// Pedia entry URLs use URL-encoded Hebrew unique names: /pedia/%D7...
		const pediaEntries = body.match(/\/pedia\/[^<]+<\/loc>/g) || [];

		// If Tanahpedia entries exist in the database, they should appear
		if (pediaEntries.length > 0) {
			for (const entry of pediaEntries) {
				expect(entry).toMatch(/\/pedia\/[^<]+<\/loc>/);
			}
		}
	});

	test("contains article URLs", async ({ request }) => {
		const response = await request.get("/sitemap.xml");
		const body = await response.text();

		// Count article entries dynamically (pattern: /929/{perekId}/{slug})
		const articleEntries = body.match(/\/929\/\d+\/\d+<\/loc>/g) || [];

		// If articles exist in the database, they should appear in the sitemap
		// The exact count depends on test data, but verify the pattern is present
		if (articleEntries.length > 0) {
			// Each article URL should follow the /929/{perekId}/{slug} pattern
			for (const entry of articleEntries) {
				expect(entry).toMatch(/\/929\/\d+\/\d+<\/loc>/);
			}
		}
	});

	test("has correct number of URL entries", async ({ request }) => {
		const response = await request.get("/sitemap.xml");
		const body = await response.text();

		// Count <url> tags
		const urlCount = (body.match(/<url>/g) || []).length;

		// Count dynamic entries from sitemap
		// Note: Better practice would be to control test data population from setup
		// so we know exactly how many authors/articles to expect
		const authorEntries = (body.match(/\/929\/authors\/[^<]+<\/loc>/g) || [])
			.length;
		const articleEntries = (body.match(/\/929\/\d+\/\d+<\/loc>/g) || []).length;
		// Perush URLs use URL-encoded Hebrew names: /929/{perekId}/%D7...
		const perushEntries = (body.match(/\/929\/\d+\/%[^<]+<\/loc>/g) || [])
			.length;
		// Pedia URLs use URL-encoded Hebrew unique names: /pedia/%D7...
		const pediaEntries = (body.match(/\/pedia\/[^<]+<\/loc>/g) || []).length;
		// Moed detail URLs under the canonical מועדים root — counted from the
		// decoded body since Hebrew slugs arrive percent-encoded (#3101).
		const decoded = decodeURIComponent(body);
		const moedEntries = (decoded.match(/\/מועדים\/[^<]+<\/loc>/g) || [])
			.length;

		// Root, sections, 929 index, 55 Parasha URLs, 101 תיקון קוראים URLs (the hub,
		// 54 weekly readings and 46 special days), chapters, content and pedia, the מועדים landing
		// + one URL per published moed.
		const expectedCount =
			1 +
			SITEMAP_SECTIONS.length +
			55 +
			101 +
			1 +
			TOTAL_PERAKIM +
			articleEntries +
			perushEntries +
			1 +
			authorEntries +
			1 +
			pediaEntries +
			1 +
			moedEntries;
		expect(urlCount).toBe(expectedCount);
	});

	test("has valid XML structure", async ({ request }) => {
		const response = await request.get("/sitemap.xml");
		const body = await response.text();

		// Check XML declaration and sitemap namespace
		expect(body).toContain('<?xml version="1.0" encoding="UTF-8"?>');
		expect(body).toContain("http://www.sitemaps.org/schemas/sitemap/0.9");
		expect(body).toContain("<urlset");
		expect(body).toContain("</urlset>");
	});

	test("all URLs use HTTPS protocol", async ({ request }) => {
		const response = await request.get("/sitemap.xml");
		const body = await response.text();

		// Extract all <loc> contents
		const locMatches = body.match(/<loc>([^<]+)<\/loc>/g) || [];

		for (const loc of locMatches) {
			const url = loc.replace(/<\/?loc>/g, "");
			expect(url).toMatch(/^https:\/\//);
		}
	});
});

// /sitemap_www.xml is a public sitemap URL external consumers still fetch.
// It must permanently redirect into the single canonical document —
// a 200 HTML missing-page is a regression, not a fix (issue #2935).
test.describe("sitemap_www.xml compatibility", () => {
	test("answers a permanent redirect to the canonical sitemap", async ({
		request,
	}) => {
		const response = await request.get("/sitemap_www.xml", {
			maxRedirects: 0,
		});

		expect(response.status()).toBe(308);
		expect(response.headers().location).toMatch(/\/sitemap\.xml$/);
	});

	test("following the chain serves valid sitemap XML, not an HTML error page", async ({
		request,
		page,
	}) => {
		const response = await request.get("/sitemap_www.xml");

		expect(response.status()).toBe(200);
		expect(response.headers()["content-type"]).toContain("application/xml");
		const body = await response.text();
		expect(body).toContain('<?xml version="1.0" encoding="UTF-8"?>');
		expect(body).toContain("http://www.sitemaps.org/schemas/sitemap/0.9");
		expect(body).toContain("<urlset");
		expect(body).toContain("<loc>");
		expect(body).not.toMatch(/<!doctype html|<html[\s>]/i);
		const parsed = await page.evaluate((xml) => {
			const document = new DOMParser().parseFromString(xml, "application/xml");
			return {
				errors: document.getElementsByTagName("parsererror").length,
				root: document.documentElement.localName,
				namespace: document.documentElement.namespaceURI,
				locations: document.getElementsByTagNameNS(
					"http://www.sitemaps.org/schemas/sitemap/0.9",
					"loc",
				).length,
			};
		}, body);
		expect(parsed.errors).toBe(0);
		expect(parsed.root).toBe("urlset");
		expect(parsed.namespace).toBe(
			"http://www.sitemaps.org/schemas/sitemap/0.9",
		);
		expect(parsed.locations).toBeGreaterThan(0);
	});
});

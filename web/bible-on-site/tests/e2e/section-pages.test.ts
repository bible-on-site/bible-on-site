import type { Page } from "@playwright/test";
import { SITE_ORIGIN } from "../../src/lib/seo/jsonld";
import { expect, test } from "../util/playwright/test-fixture";

/**
 * E2E tests for section pages (e.g. /contact, /tos, /app).
 * These routes render app/[section]/page.tsx and exercise ScrollToSection,
 * ContactSection, TosSection, AppSection.
 */

test.describe("Section pages", () => {
	test("homepage publishes its canonical root without tracking parameters", async ({
		page,
	}) => {
		await page.goto("/?utm_source=canonical-check");
		const canonical = page.locator('link[rel="canonical"]');
		await expect(canonical).toHaveCount(1);
		const href = await canonical.getAttribute("href");
		expect(new URL(href ?? "").href).toBe(new URL("/", SITE_ORIGIN).href);
	});

	test("contact section page loads and shows contact content", async ({
		page,
	}) => {
		await page.goto("/contact");
		await expect(page).toHaveTitle('צור קשר | תנ"ך על הפרק');
		// Section page includes the main heading and contact/donation/tos sections
		const heading = page.getByRole("heading", { name: 'תנ"ך על הפרק' }).first();
		await expect(heading).toBeVisible();
		// Contact section is present on this page
		const contactHeading = page.getByRole("heading", {
			name: "יצירת קשר",
		});
		await expect(contactHeading).toBeVisible();
	});

	test("tos section page loads and shows terms content", async ({ page }) => {
		await page.goto("/tos");
		await expect(page).toHaveTitle('תנאי שימוש | תנ"ך על הפרק');
		const tosHeading = page.getByRole("heading", { name: "תנאי שימוש" });
		await expect(tosHeading).toBeVisible();
	});

	test("app section page loads and shows app section", async ({ page }) => {
		await page.goto("/app");
		await expect(page).toHaveTitle('יישומון | תנ"ך על הפרק');
		const appHeading = page.getByRole("heading", {
			name: 'ישומון תנ"ך על הפרק',
		});
		await expect(appHeading).toBeVisible();
	});

	// The landing pages scroll to the section matching their intent: donation
	// still lands on contact, while the bulletin pages land on their join card
	// (#2941 — see SECTIONS.scrollTarget in app/[section]/page.tsx).
	for (const [section, scrollTarget] of [
		["donation", "contact"],
		["dailyBulletin", "bulletin"],
		["whatsappGroup", "bulletin-whatsapp"],
	] as const) {
		test(`${section} has its own title and canonical and scrolls to ${scrollTarget}`, async ({
			page,
		}) => {
			await page.goto(`/${section}`);
			await expect(page).not.toHaveTitle('תנ"ך על הפרק');
			await expect(page).toHaveTitle(/ \| תנ"ך על הפרק$/);
			const canonical = await page
				.locator('link[rel="canonical"]')
				.getAttribute("href");
			expect(new URL(canonical ?? "", page.url()).pathname).toBe(`/${section}`);
			await expect(page.locator(`#${scrollTarget}`)).toBeInViewport();
		});
	}

	test("dailyBulletin initial HTML links both bulletin landing pages", async ({
		request,
	}) => {
		const response = await request.get("/dailyBulletin");
		expect(response.status()).toBe(200);
		const html = await response.text();
		expect(html).toContain('href="/dailyBulletin/join/email"');
		expect(html).toContain('href="/whatsappGroup"');
		expect(html).toContain('href="/dailyBulletin/join/whatsapp"');
	});

	test("unknown section returns 404", async ({ page }) => {
		const response = await page.goto("/no-such-section");
		expect(response?.status()).toBe(404);
	});

	// Viewport arrival alone also succeeds after a smooth scroll. Count the
	// intermediate positions to verify a glide for the default preference.
	const installScrollSampler = (page: Page) =>
		page.addInitScript(() => {
			const steps: number[] = [];
			const t0 = performance.now();
			const tick = () => {
				const y = Math.round(window.scrollY);
				if (steps.at(-1) !== y) steps.push(y);
				if (performance.now() - t0 < 15000) requestAnimationFrame(tick);
			};
			requestAnimationFrame(tick);
			(window as unknown as { __scrollSteps: number[] }).__scrollSteps = steps;
		});

	// Read the trace only once the sampler has recorded the scroll's final
	// position — polling toBeInViewport alone can beat the last frame.
	const settledSteps = async (page: Page) => {
		await expect
			.poll(async () => {
				const { y, steps } = await page.evaluate(() => ({
					y: Math.round(window.scrollY),
					steps: (window as unknown as { __scrollSteps: number[] })
						.__scrollSteps,
				}));
				return y > 0 && steps.at(-1) === y;
			})
			.toBe(true);
		return page.evaluate(
			() => (window as unknown as { __scrollSteps: number[] }).__scrollSteps,
		);
	};

	test("landing scroll glides smoothly by default", async ({ page }) => {
		await installScrollSampler(page);
		await page.goto("/contact");
		await expect(page.locator("html")).toHaveCSS("scroll-behavior", "smooth");
		await expect(page.locator("#contact")).toBeInViewport();
		const steps = await settledSteps(page);
		// A smooth glide walks through many intermediate positions.
		expect(steps.length).toBeGreaterThan(10);
	});

	test("landing scroll jumps instantly under reduced motion", async ({
		page,
	}) => {
		type ContactScroll = {
			startedBelowViewport: boolean;
			arrivedImmediately: boolean;
		};
		await page.addInitScript(() => {
			const scrollIntoView = Element.prototype.scrollIntoView;
			const scrollWindow = window as Window & {
				__contactScroll?: ContactScroll;
			};
			Element.prototype.scrollIntoView = function (options) {
				if (this.id !== "contact" || scrollWindow.__contactScroll) {
					scrollIntoView.call(this, options);
					return;
				}
				const startedBelowViewport =
					this.getBoundingClientRect().top >= window.innerHeight;
				scrollIntoView.call(this, options);
				const { top, bottom } = this.getBoundingClientRect();
				scrollWindow.__contactScroll = {
					startedBelowViewport,
					arrivedImmediately: top < window.innerHeight && bottom > 0,
				};
			};
		});
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.goto("/contact");
		await expect(page.locator("html")).toHaveCSS("scroll-behavior", "auto");
		await expect(page.locator("#contact")).toBeInViewport();
		// Check the position when the browser returned from the first contact
		// scroll, before later layout changes can adjust the scroll position.
		const contactScroll = await page.evaluate(
			() =>
				(window as Window & { __contactScroll?: ContactScroll })
					.__contactScroll,
		);
		expect(contactScroll).toEqual({
			startedBelowViewport: true,
			arrivedImmediately: true,
		});
	});
});

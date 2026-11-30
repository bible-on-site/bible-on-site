import { expect, test } from "../util/playwright/test-fixture";

// Hebrew roots arrive percent-encoded in the URL; the navigation wait below
// decodes the pathname before comparing it to each item's semantic href.
// Item names are the full accessible names — label plus the visible subtitle
// added in #3731. The קבוצת ווטסאפ row left the drawer in that issue; its
// join action keeps living on the bulletin card.
const MENU_ITEMS = [
	["מסורה על הפרק חלוקת המסורה היהודית הקדומה", "/מסורה"],
	["לוח לימוד יומי לוח עזר פרקים לפי תאריך", "/לוח"],
	["הרבנים איתור מאמרים לפי המחברים", "/929/authors"],
	['תנכפדיה אנציקלופדיה תנ"כית', "/pedia"],
	["עלון יומי הפרק היומי והמאמרים ישירות אליכם", "/dailyBulletin"],
	["תנאי שימוש והצהרות פרטיות ונגישות", "/tos"],
	["יישומון", "/app"],
	["צור קשר", "/contact"],
	["תרומות", "/donation"],
] as const;

// Preserve the original runtime/network evidence when a retry passes (#2005).
test.use({ trace: "retain-on-failure" });

test.describe("NavBar hamburger menu", () => {
	test("opens and closes from the keyboard", async ({ page }) => {
		await page.goto("/");
		const trigger = page.getByRole("button", { name: "תפריט ראשי" });
		const menu = page.locator("#main-menu");
		const firstLink = menu.getByRole("link", { name: "הרבנים" });

		await expect(trigger).toHaveAttribute("aria-expanded", "false");
		// Closed menu links are out of the tab order.
		await expect(menu).toHaveAttribute("inert", "");

		await trigger.focus();
		await page.keyboard.press("Enter");
		await expect(trigger).toHaveAttribute("aria-expanded", "true");
		await expect(menu).not.toHaveAttribute("inert");
		await expect(firstLink).toBeInViewport();

		await page.keyboard.press("Escape");
		await expect(trigger).toHaveAttribute("aria-expanded", "false");
		await expect(trigger).toBeFocused();
	});

	test("exposes the labeled close button and keyboard-focusable store links", async ({
		page,
	}) => {
		await page.goto("/929/authors");
		const trigger = page.getByRole("button", { name: "תפריט ראשי" });
		const menu = page.locator("#main-menu");
		await trigger.click();
		await expect(trigger).toHaveAttribute("aria-expanded", "true");

		await expect(menu.getByRole("button", { name: "סגור" })).toBeVisible();
		await expect(menu.getByRole("link", { name: "App Store" })).toBeVisible();
		await expect(menu.getByRole("link", { name: "Google Play" })).toBeVisible();
		await expect(
			menu.getByRole("link", { name: "Microsoft Store" }),
		).toBeVisible();

		await menu.getByRole("button", { name: "סגור" }).focus();
		await expect(menu.getByRole("button", { name: "סגור" })).toBeFocused();
		for (let step = 0; step < 12; step += 1) {
			const activeText = await page.evaluate(
				() => document.activeElement?.textContent,
			);
			if (activeText === "App Store") break;
			await page.keyboard.press("Tab");
		}
		await expect(menu.getByRole("link", { name: "App Store" })).toBeFocused();

		await menu.getByRole("button", { name: "סגור" }).click();
		await expect(trigger).toHaveAttribute("aria-expanded", "false");
		await expect(trigger).toBeFocused();
	});

	test("closes on overlay click and returns focus to the trigger", async ({
		page,
	}) => {
		await page.goto("/");
		const trigger = page.getByRole("button", { name: "תפריט ראשי" });
		await trigger.click();
		await expect(trigger).toHaveAttribute("aria-expanded", "true");
		// The menu sits at the right edge (RTL); click the overlay on the left.
		await page.mouse.click(10, 400);
		await expect(trigger).toHaveAttribute("aria-expanded", "false");
		await expect(trigger).toBeFocused();
	});

	for (const [name, href] of MENU_ITEMS) {
		test(`after visiting ${href} from the menu, Back and the logo return home`, async ({
			page,
		}) => {
			await page.goto("/");
			const trigger = page.getByRole("button", { name: "תפריט ראשי" });
			await trigger.click();
			if (href === "/donation") {
				// Start observing before the soft navigation begins: the donation
				// glide can otherwise finish while the test is still waiting for
				// the route and closed-menu assertions. The real pointer click below
				// still proves the fixed logo remains hittable; this listener only
				// records the scroll position at that click.
				await page.evaluate(() => {
					type DonationGlideState = {
						clicked: boolean;
						clickScrollY: number | null;
						movingPast50: boolean;
					};
					const state: DonationGlideState = {
						clicked: false,
						clickScrollY: null,
						movingPast50: false,
					};
					(
						window as unknown as { donationGlide: DonationGlideState }
					).donationGlide = state;
					let previousY = window.scrollY;
					const sample = () => {
						const currentY = window.scrollY;
						if (currentY !== previousY && currentY > 50) {
							state.movingPast50 = true;
						}
						previousY = currentY;
						if (!state.clicked) requestAnimationFrame(sample);
					};
					document.addEventListener(
						"click",
						(event) => {
							if (
								event.target instanceof Element &&
								event.target.closest("nav.top-nav a[href='/']")
							) {
								state.clicked = true;
								state.clickScrollY = window.scrollY;
							}
						},
						{ capture: true },
					);
					requestAnimationFrame(sample);
				});
			}
			await page
				.locator("#main-menu")
				.getByRole("link", { name, exact: true })
				.click();
			// Non-ASCII paths (e.g. /לוח) arrive percent-encoded in the URL.
			const reached = (url: URL) => decodeURIComponent(url.pathname) === href;
			await page.waitForURL(reached);
			await expect(trigger).toHaveAttribute("aria-expanded", "false");

			if (href === "/donation") {
				const targetScrollY = await page.evaluate(() => {
					const target = document.getElementById("contact");
					if (!target) return null;
					const scrollMarginTop =
						Number.parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
					const scrollPaddingTop =
						Number.parseFloat(
							getComputedStyle(document.documentElement).scrollPaddingTop,
						) || 0;
					const scrollingElement =
						document.scrollingElement ?? document.documentElement;
					const maxScrollY = Math.max(
						0,
						scrollingElement.scrollHeight - window.innerHeight,
					);
					return Math.min(
						Math.max(
							target.getBoundingClientRect().top +
								window.scrollY -
								scrollMarginTop -
								scrollPaddingTop,
							0,
						),
						maxScrollY,
					);
				});
				if (targetScrollY == null) {
					throw new Error("Missing donation scroll target");
				}
				await page.waitForFunction(
					() =>
						(
							window as unknown as {
								donationGlide?: { movingPast50?: boolean };
							}
						).donationGlide?.movingPast50 === true,
					undefined,
					{ timeout: 10_000 },
				);
				// This is the real pointer path: Playwright's hit-target check fails
				// if the fixed header logo is covered or outside the viewport.
				await page.locator("nav.top-nav a[href='/']").click();
				const click = await page.evaluate(
					() =>
						(
							window as unknown as {
								donationGlide?: {
									clickScrollY?: number | null;
								};
							}
						).donationGlide,
				);
				if (click?.clickScrollY == null) {
					throw new Error("Missing donation logo click scroll position");
				}
				expect(click.clickScrollY).toBeGreaterThan(50);
				// The downward glide is monotonic and scrollIntoView honors both the
				// target margin and root padding, so a click short of the clamped
				// destination cannot be a finished glide regardless of frame timing.
				expect(click.clickScrollY).toBeLessThan(targetScrollY - 1);
			} else {
				await page.locator("nav.top-nav a[href='/']").click();
			}
			await page.waitForURL((url) => url.pathname === "/");
			const homeHeading = page
				.getByRole("heading", { name: 'תנ"ך על הפרק' })
				.first();
			await expect(homeHeading).toBeInViewport();

			await page.goBack();
			await page.waitForURL(reached);
			await page.goBack();
			await page.waitForURL((url) => url.pathname === "/");
			await expect(trigger).toHaveAttribute("aria-expanded", "false");
			await expect(homeHeading).toBeVisible();
		});
	}

	test("the logo keeps the source scroll position for Back", async ({
		page,
	}) => {
		await page.goto("/pedia");
		await page.evaluate(() =>
			window.scrollTo({ top: 700, behavior: "instant" }),
		);
		const sourceScrollY = await page.evaluate(() => window.scrollY);

		await page.locator("nav.top-nav a[href='/']").click();
		await page.waitForURL((url) => url.pathname === "/");
		await expect(
			page.getByRole("heading", { name: 'תנ"ך על הפרק' }).first(),
		).toBeInViewport();

		await page.goBack();
		await page.waitForURL((url) => url.pathname === "/pedia");
		await expect
			.poll(async () =>
				Math.abs((await page.evaluate(() => window.scrollY)) - sourceScrollY),
			)
			.toBeLessThan(20);
	});

	test("after visiting /accessibility from the accessibility menu, Back and the logo return home", async ({
		page,
	}) => {
		// The statement lives in the top-nav accessibility menu — the side
		// navigation deliberately no longer carries it.
		await page.goto("/");
		await page.getByRole("button", { name: "התאמות נגישות" }).click();
		await page
			.getByTestId("accessibility-menu")
			.getByRole("link", { name: "הצהרת נגישות" })
			.click();
		await page.waitForURL((url) => url.pathname === "/accessibility");

		await page.locator("nav.top-nav a[href='/']").click();
		await page.waitForURL((url) => url.pathname === "/");
		const homeHeading = page
			.getByRole("heading", { name: 'תנ"ך על הפרק' })
			.first();
		await expect(homeHeading).toBeInViewport();

		await page.goBack();
		await page.waitForURL((url) => url.pathname === "/accessibility");
		await page.goBack();
		await page.waitForURL((url) => url.pathname === "/");
		await expect(homeHeading).toBeVisible();
	});
});

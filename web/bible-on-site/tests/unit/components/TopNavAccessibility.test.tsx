/**
 * @jest-environment jsdom
 */
import { act, fireEvent, render, screen } from "@testing-library/react";

let mockPathname = "/";
jest.mock("next/navigation", () => ({
	usePathname: () => mockPathname,
}));

jest.mock("next/image", () => ({
	__esModule: true,
	default: (props: Record<string, unknown>) => (
		<span data-testid="mock-image" data-alt={props.alt as string} />
	),
}));

import { TanahpediaLinkPreferences } from "@/app/components/TanahpediaLinkPreferences";
import { TopNavAccessibility } from "@/app/components/TopNavAccessibility";
import {
	DEFAULT_READER_SETTINGS,
	PEREK_FONT_SCALES,
	READER_SETTINGS_EVENT,
	READER_SETTINGS_STORAGE_KEY,
} from "@/lib/reader-settings";
import {
	DEFAULT_SITE_A11Y_SETTINGS,
	SITE_A11Y_EVENT,
	SITE_A11Y_STORAGE_KEY,
} from "@/lib/site-a11y-settings";

const trigger = () => screen.getByRole("button", { name: "התאמות נגישות" });
const panel = () => screen.queryByRole("dialog", { name: "התאמות נגישות" });

const storedSettings = () =>
	JSON.parse(localStorage.getItem(READER_SETTINGS_STORAGE_KEY) ?? "null");

const storedA11y = () =>
	JSON.parse(localStorage.getItem(SITE_A11Y_STORAGE_KEY) ?? "null");

describe("TopNavAccessibility", () => {
	beforeEach(() => {
		mockPathname = "/";
		window.history.replaceState(null, "", "/");
		localStorage.clear();
		document.documentElement.removeAttribute("style");
		delete document.documentElement.dataset.tanakhFont;
		delete document.documentElement.dataset.aliyahCustom;
		delete document.documentElement.dataset.haftaraCustom;
		delete document.documentElement.dataset.a11yContrast;
		delete document.documentElement.dataset.a11yLinks;
	});

	it("renders a labelled disclosure trigger closed by default", () => {
		render(<TopNavAccessibility />);

		const button = trigger();
		expect(button).toBeEnabled();
		expect(button).toHaveAttribute("aria-haspopup", "dialog");
		expect(button).toHaveAttribute("aria-expanded", "false");
		expect(button).toHaveClass("top-nav-accessibility");
		expect(panel()).not.toBeInTheDocument();
	});

	it("opens the menu with display controls, reset and the statement link last", () => {
		render(<TopNavAccessibility />);
		fireEvent.click(trigger());

		const dialog = panel();
		expect(dialog).toBeInTheDocument();
		expect(trigger()).toHaveAttribute("aria-expanded", "true");
		expect(trigger()).toHaveAttribute("aria-controls", dialog?.id);

		for (const name of ["גודל גופן", "ריווח אנכי", "ריווח אופקי"]) {
			expect(screen.getByRole("slider", { name })).toBeInTheDocument();
		}
		expect(
			screen.getByRole("combobox", { name: "גופן פסוקים" }),
		).toBeInTheDocument();
		expect(
			screen.queryByRole("combobox", { name: "קישורים בין ערכי תנכפדיה" }),
		).not.toBeInTheDocument();
		expect(
			screen.getByRole("checkbox", { name: "ניגודיות גבוהה" }),
		).not.toBeChecked();
		expect(
			screen.getByRole("checkbox", { name: "קו תחתון לקישורים" }),
		).not.toBeChecked();
		expect(
			screen.getByRole("button", { name: "איפוס התאמות נגישות" }),
		).toBeInTheDocument();

		// The statement link stays the last item — required ordering (#2396).
		const focusables = Array.from(
			dialog?.querySelectorAll("input, select, button, a[href]") ?? [],
		);
		const last = focusables[focusables.length - 1];
		expect(last).toHaveAttribute("href", "/accessibility");
		expect(last).toHaveTextContent("הצהרת נגישות");
	});

	it.each(["/pedia", "/pedia/places", "/pedia/moshe"])(
		"can restore entry links from the Pedia page at %s",
		(pathname) => {
			mockPathname = pathname;
			window.history.replaceState(null, "", pathname);
			localStorage.setItem(
				READER_SETTINGS_STORAGE_KEY,
				JSON.stringify({
					...DEFAULT_READER_SETTINGS,
					tanahpediaArticles: "off",
					tanahpediaPesukim: "first",
				}),
			);
			render(
				<>
					<TopNavAccessibility />
					<TanahpediaLinkPreferences />
					<article data-tanahpedia-article-scope="">
						<a href="/pedia/aharon">אהרן</a>
					</article>
				</>,
			);
			expect(screen.getByText("אהרן")).not.toHaveAttribute("href");
			fireEvent.click(trigger());
			const density = screen.getByRole("combobox", {
				name: "קישורים בין ערכי תנכפדיה",
			});
			expect(density).toHaveValue("off");

			fireEvent.change(density, { target: { value: "all" } });

			expect(density).toHaveValue("all");
			expect(screen.getByRole("link", { name: "אהרן" })).toHaveAttribute(
				"href",
				"/pedia/aharon",
			);
			expect(storedSettings()).toMatchObject({
				tanahpediaArticles: "all",
				tanahpediaPesukim: "first",
			});
		},
	);

	it("closes on Escape and restores focus to the trigger", () => {
		render(<TopNavAccessibility />);
		fireEvent.click(trigger());
		expect(panel()).toBeInTheDocument();

		fireEvent.keyDown(document, { key: "Escape" });
		expect(panel()).not.toBeInTheDocument();
		expect(trigger()).toHaveFocus();
	});

	it("closes on outside pointerdown without stealing focus", () => {
		render(<TopNavAccessibility />);
		fireEvent.click(trigger());
		fireEvent.pointerDown(document.body);
		expect(panel()).not.toBeInTheDocument();
	});

	it("adjusts display settings: persists, applies CSS vars and announces through the shared event", () => {
		const events: CustomEvent[] = [];
		window.addEventListener(READER_SETTINGS_EVENT, (e) =>
			events.push(e as CustomEvent),
		);
		render(<TopNavAccessibility />);
		fireEvent.click(trigger());

		fireEvent.change(screen.getByRole("slider", { name: "גודל גופן" }), {
			target: { value: "7" },
		});

		expect(storedSettings().fontStep).toBe(7);
		expect(
			document.documentElement.style.getPropertyValue("--perek-font-scale"),
		).toBe(String(PEREK_FONT_SCALES[7]));
		expect(events).toHaveLength(1);
	});

	it("resets all six menu-owned adjustments and reports through a live region", () => {
		// Seed an adjusted display state plus unrelated user data.
		localStorage.setItem(
			READER_SETTINGS_STORAGE_KEY,
			JSON.stringify({
				aliyahCustom: 'חב"ד',
				haftaraCustom: "ashkenazi",
				fontStep: 7,
				lineStep: 4,
				wordStep: 4,
				fontId: 1,
				tanahpediaPesukim: "off",
				tanahpediaArticles: "first",
				v: 2,
			}),
		);
		document.documentElement.dataset.aliyahCustom = 'חב"ד';
		document.documentElement.dataset.haftaraCustom = "ashkenazi";
		localStorage.setItem(
			SITE_A11Y_STORAGE_KEY,
			JSON.stringify({ contrast: true, links: true, v: 1 }),
		);
		localStorage.setItem("recitationSettings", JSON.stringify({ speed: 2 }));
		localStorage.setItem("someOtherUserData", "keep-me");

		render(<TopNavAccessibility />);
		fireEvent.click(trigger());
		expect(
			screen.getByRole("checkbox", { name: "ניגודיות גבוהה" }),
		).toBeChecked();
		fireEvent.click(
			screen.getByRole("button", { name: "איפוס התאמות נגישות" }),
		);

		expect(storedSettings()).toMatchObject({
			aliyahCustom: 'חב"ד',
			haftaraCustom: "ashkenazi",
			fontStep: DEFAULT_READER_SETTINGS.fontStep,
			lineStep: DEFAULT_READER_SETTINGS.lineStep,
			wordStep: DEFAULT_READER_SETTINGS.wordStep,
			fontId: DEFAULT_READER_SETTINGS.fontId,
			tanahpediaPesukim: "off",
			tanahpediaArticles: "first",
		});
		// Independent minhag choices survive in both storage and the
		// pre-paint root attributes the visibility rules consume (#3883).
		expect(document.documentElement.dataset.aliyahCustom).toBe('חב"ד');
		expect(document.documentElement.dataset.haftaraCustom).toBe("ashkenazi");
		expect(storedA11y()).toMatchObject({
			contrast: false,
			links: false,
		});
		expect(
			document.documentElement.style.getPropertyValue("--perek-font-scale"),
		).toBe("1");
		expect(document.documentElement.dataset.a11yContrast).toBeUndefined();
		expect(document.documentElement.dataset.a11yLinks).toBeUndefined();
		expect(
			screen.getByRole("checkbox", { name: "ניגודיות גבוהה" }),
		).not.toBeChecked();
		expect(
			screen.getByRole("checkbox", { name: "קו תחתון לקישורים" }),
		).not.toBeChecked();
		// Unrelated keys untouched.
		expect(localStorage.getItem("recitationSettings")).toContain("speed");
		expect(localStorage.getItem("someOtherUserData")).toBe("keep-me");
		// <output> elements also expose the implicit status role — the live
		// region is the explicit <p role="status">.
		const liveRegion = () =>
			panel()?.querySelector('p[role="status"]') as HTMLElement;
		expect(liveRegion()).toHaveTextContent("אופסו לברירת המחדל");

		// Idempotent second reset reports the already-default state.
		fireEvent.click(
			screen.getByRole("button", { name: "איפוס התאמות נגישות" }),
		);
		expect(liveRegion()).toHaveTextContent("כבר נמצאות בברירת המחדל");
	});

	it("mirrors same-tab writes from the reader settings dialog", () => {
		render(<TopNavAccessibility />);
		fireEvent.click(trigger());

		act(() => {
			window.dispatchEvent(
				new CustomEvent(READER_SETTINGS_EVENT, {
					detail: { ...DEFAULT_READER_SETTINGS, wordStep: 4 },
				}),
			);
		});

		expect(screen.getByRole("slider", { name: "ריווח אופקי" })).toHaveValue(
			"4",
		);
	});

	it("toggles persist, apply to <html> and broadcast the change", () => {
		const events: CustomEvent[] = [];
		window.addEventListener(SITE_A11Y_EVENT, (e) =>
			events.push(e as CustomEvent),
		);
		render(<TopNavAccessibility />);
		fireEvent.click(trigger());

		fireEvent.click(screen.getByRole("checkbox", { name: "ניגודיות גבוהה" }));
		expect(storedA11y()).toMatchObject({ contrast: true, links: false });
		expect(document.documentElement.dataset.a11yContrast).toBe("high");
		expect(document.documentElement.dataset.a11yLinks).toBeUndefined();

		fireEvent.click(
			screen.getByRole("checkbox", { name: "קו תחתון לקישורים" }),
		);
		expect(storedA11y()).toMatchObject({ contrast: true, links: true });
		expect(document.documentElement.dataset.a11yLinks).toBe("underlined");
		expect(events).toHaveLength(2);
	});

	it("hydrates the toggles from stored preferences on open", () => {
		localStorage.setItem(
			SITE_A11Y_STORAGE_KEY,
			JSON.stringify({ contrast: true, links: true, v: 1 }),
		);
		render(<TopNavAccessibility />);
		fireEvent.click(trigger());
		expect(
			screen.getByRole("checkbox", { name: "ניגודיות גבוהה" }),
		).toBeChecked();
		expect(
			screen.getByRole("checkbox", { name: "קו תחתון לקישורים" }),
		).toBeChecked();
	});

	it("ignores a corrupt stored payload and shows defaults", () => {
		localStorage.setItem(SITE_A11Y_STORAGE_KEY, "{not-valid-json");
		render(<TopNavAccessibility />);
		fireEvent.click(trigger());
		expect(
			screen.getByRole("checkbox", { name: "ניגודיות גבוהה" }),
		).not.toBeChecked();
		expect(
			screen.getByRole("checkbox", { name: "קו תחתון לקישורים" }),
		).not.toBeChecked();
	});

	it("mirrors same-tab writes through the site-a11y event", () => {
		render(<TopNavAccessibility />);
		fireEvent.click(trigger());

		act(() => {
			window.dispatchEvent(
				new CustomEvent(SITE_A11Y_EVENT, {
					detail: { ...DEFAULT_SITE_A11Y_SETTINGS, links: true },
				}),
			);
		});

		expect(
			screen.getByRole("checkbox", { name: "קו תחתון לקישורים" }),
		).toBeChecked();
		expect(
			screen.getByRole("checkbox", { name: "ניגודיות גבוהה" }),
		).not.toBeChecked();
	});

	it("mirrors cross-tab writes through the storage event", () => {
		render(<TopNavAccessibility />);
		fireEvent.click(trigger());

		act(() => {
			localStorage.setItem(
				SITE_A11Y_STORAGE_KEY,
				JSON.stringify({ contrast: true, links: false, v: 1 }),
			);
			window.dispatchEvent(
				Object.assign(new Event("storage"), {
					key: SITE_A11Y_STORAGE_KEY,
				}),
			);
		});

		expect(
			screen.getByRole("checkbox", { name: "ניגודיות גבוהה" }),
		).toBeChecked();
		expect(
			screen.getByRole("checkbox", { name: "קו תחתון לקישורים" }),
		).not.toBeChecked();
		// Cross-tab writes re-apply the root attributes in this document too.
		expect(document.documentElement.dataset.a11yContrast).toBe("high");
		expect(document.documentElement.dataset.a11yLinks).toBeUndefined();
	});

	it("mirrors cross-tab reader writes through the storage event", () => {
		render(<TopNavAccessibility />);
		fireEvent.click(trigger());

		act(() => {
			localStorage.setItem(
				READER_SETTINGS_STORAGE_KEY,
				JSON.stringify({ fontStep: 7, v: 2 }),
			);
			window.dispatchEvent(
				Object.assign(new Event("storage"), {
					key: READER_SETTINGS_STORAGE_KEY,
				}),
			);
		});

		expect(screen.getByRole("slider", { name: "גודל גופן" })).toHaveValue("7");
	});

	it("closes the menu and clears the announcement when the route changes", () => {
		const { rerender } = render(<TopNavAccessibility />);
		fireEvent.click(trigger());
		fireEvent.click(
			screen.getByRole("button", { name: "איפוס התאמות נגישות" }),
		);
		expect(
			panel()?.querySelector('p[role="status"]'),
		).not.toBeEmptyDOMElement();

		mockPathname = "/929";
		rerender(<TopNavAccessibility />);

		expect(panel()).not.toBeInTheDocument();
	});

	it.each([
		"/",
		"/לוח",
		"/%D7%9C%D7%95%D7%97",
		"/929/%D7%91%D7%A8%D7%90%D7%A9%D7%99%D7%AA/%D7%AA%D7%95%D7%9B%D7%9F",
		"/calendar?date=2026-10-30",
	])(
		"preserves an opening for destination %s while the route hook catches up",
		(destination) => {
			mockPathname = "/accessibility";
			window.history.replaceState(null, "", "/accessibility");
			const { rerender } = render(<TopNavAccessibility />);
			window.history.pushState(null, "", destination);
			fireEvent.click(trigger());
			expect(panel()).toBeInTheDocument();
			expect(trigger()).toHaveAttribute("aria-expanded", "true");

			mockPathname = new URL(destination, window.location.href).pathname;
			expect(window.location.pathname).toBe(mockPathname);
			rerender(<TopNavAccessibility />);
			expect(panel()).toBeInTheDocument();
			expect(trigger()).toHaveAttribute("aria-expanded", "true");
		},
	);

	it("dismisses an opening when the browser and route hook move to a later page", () => {
		mockPathname = "/accessibility";
		window.history.replaceState(null, "", "/accessibility");
		const { rerender } = render(<TopNavAccessibility />);
		fireEvent.click(trigger());
		expect(panel()).toBeInTheDocument();

		window.history.pushState(null, "", "/");
		mockPathname = "/";
		rerender(<TopNavAccessibility />);
		expect(panel()).not.toBeInTheDocument();
		expect(trigger()).toHaveAttribute("aria-expanded", "false");
	});

	it("docks next to the reader preferences gear on reader routes", () => {
		for (const pathname of [
			"/929/11",
			"/מסורה/1",
			"/masora/1",
			"/פרשה/נח",
			"/parasha/נח",
		]) {
			mockPathname = pathname;
			const { unmount } = render(<TopNavAccessibility />);
			expect(trigger()).toHaveClass("top-nav-accessibility--after-prefs");
			unmount();
		}
		mockPathname = "/search";
		render(<TopNavAccessibility />);
		expect(trigger()).not.toHaveClass("top-nav-accessibility--after-prefs");
		expect(trigger()).not.toHaveClass("top-nav-accessibility--edge");
	});

	it("docks at the left-edge slot where reader routes mount no gear", () => {
		// /929/authors (and its /929/rabbis rewrite alias — the browser keeps
		// the alias in the pathname) suppresses the search button like the
		// rest of the reader section, but mounts no preferences gear —
		// docking at the gear offset would leave an unexplained void.
		for (const pathname of [
			"/929/authors",
			"/929/authors/הרב לדוגמא שליטא",
			"/929/rabbis",
			"/929/rabbis/הרב לדוגמא שליטא",
			"/929",
		]) {
			mockPathname = pathname;
			const { unmount } = render(<TopNavAccessibility />);
			expect(trigger()).toHaveClass("top-nav-accessibility--edge");
			expect(trigger()).not.toHaveClass("top-nav-accessibility--after-prefs");
			unmount();
		}
	});
});

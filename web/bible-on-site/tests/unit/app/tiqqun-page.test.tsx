/** @jest-environment jsdom */
import { act, fireEvent, render, screen, within } from "@testing-library/react";

jest.mock("next/navigation", () => ({
	notFound: () => {
		throw new Error("NEXT_NOT_FOUND");
	},
	usePathname: () => "/תיקון-קוראים/נח",
	useSearchParams: () => new URLSearchParams(),
	useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
}));
jest.mock("@/app/929/[number]/hebrew-font", () => ({
	hebrewSerif: { variable: "serif" },
	taameyD: { variable: "taamey" },
}));
jest.mock("@/app/929/[number]/components/ReaderSettings", () => ({
	__esModule: true,
	default: () => <div data-testid="reader-settings" />,
}));

import TiqqunUnitPage, {
	generateMetadata,
	generateStaticParams,
} from "@/app/tiqqun/[unit]/page";
import TiqqunLanding, {
	generateMetadata as generateLandingMetadata,
} from "@/app/tiqqun/page";
import { DEFAULT_DIVINE_NAME_MASKING } from "@/lib/divine-name-masking";
import { saveDivineNameMaskingSettings } from "@/lib/divine-name-settings";
import {
	DEFAULT_READER_SETTINGS,
	setStoredReaderSettings,
} from "@/lib/reader-settings";
import { DEFAULT_TIQQUN_SETTINGS, saveTiqqunSettings } from "@/lib/tiqqun";

const params = (unit: string) => Promise.resolve({ unit });
const renderUnit = async (unit: string) =>
	render(await TiqqunUnitPage({ params: params(unit) }));

/** The rows of one side of a scroll column. */
function rows(column: number, side: "written" | "pointed") {
	const section = document.querySelector(
		`section[aria-labelledby="column-${column}"]`,
	);
	return Array.from(
		section?.querySelectorAll<HTMLElement>(
			`[data-side="${side}"] [data-row]`,
		) ?? [],
	);
}

const setMasking = (enabled: boolean) =>
	saveDivineNameMaskingSettings({ ...DEFAULT_DIVINE_NAME_MASKING, enabled });

beforeEach(() => {
	saveTiqqunSettings(DEFAULT_TIQQUN_SETTINGS);
	setMasking(false);
});

describe("תיקון קוראים hub", () => {
	it("lists the 54 parashot by sefer, then the special days", async () => {
		render(<TiqqunLanding />);
		expect(screen.getAllByRole("listitem")).toHaveLength(54 + 46);
		expect(
			screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
		).toEqual([
			expect.stringMatching(/^השבת הקרובה, /),
			"ספר בראשית",
			"ספר שמות",
			"ספר ויקרא",
			"ספר במדבר",
			"ספר דברים",
			"ימים מיוחדים",
			"מה זה תיקון קוראים?",
			"איך מתכוננים לקריאה בתורה?",
		]);
		expect(
			screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent),
		).toEqual([
			"תשרי",
			"חנוכה וארבע פרשיות",
			"פסח ושבועות",
			"צומות",
			"ראש חודש ושבתות מיוחדות",
		]);
		expect(screen.getByRole("link", { name: /^שבת הגדול/ })).toHaveTextContent(
			"הפטרה",
		);
		expect(screen.getByRole("link", { name: "פרשה על הפרק" })).toHaveAttribute(
			"href",
			"/פרשה",
		);
		// Not the scroll of ראש חודש, which some years precedes it.
		expect(screen.getByRole("link", { name: /^שבת שקלים/ })).toHaveTextContent(
			"שמות ל יא-טז",
		);
		expect(screen.getByRole("link", { name: /פרשת נח/ })).toHaveAttribute(
			"href",
			"/תיקון-קוראים/נח",
		);
		const metadata = await generateLandingMetadata();
		expect(metadata.alternates?.canonical).toBe("/תיקון-קוראים");
		expect(metadata.title).toBe(
			'תיקון קוראים אונליין לכל פרשות התורה | תנ"ך על הפרק',
		);
	});
});

describe("תיקון קוראים structured data", () => {
	const graph = () =>
		JSON.parse(
			document.querySelector('script[type="application/ld+json"]')
				?.textContent ?? "{}",
		)["@graph"];

	it("describes the hub and the spellings readers search for", () => {
		render(<TiqqunLanding />);
		const [work, page, breadcrumb] = graph();
		expect(work.alternateName).toContain("Tikkun Korim");
		expect(page["@type"]).toBe("CollectionPage");
		expect(page.about["@id"]).toBe(work["@id"]);
		expect(breadcrumb.itemListElement).toHaveLength(2);
	});

	it("places a special day under the hub", async () => {
		await renderUnit("שמחת-תורה");
		const [, page, breadcrumb] = graph();
		expect(page.name).toBe("תיקון קוראים - שמחת תורה");
		expect(breadcrumb.itemListElement.at(-1).name).toBe("שמחת תורה");
	});

	it("places a parasha under the hub", async () => {
		await renderUnit("נח");
		const [, page, breadcrumb] = graph();
		expect(page.name).toBe("תיקון קוראים - פרשת נח");
		expect(page.breadcrumb["@id"]).toBe(breadcrumb["@id"]);
		expect(
			breadcrumb.itemListElement.map((item: { name: string }) => item.name),
		).toEqual(["בית", "תיקון קוראים", "פרשת נח"]);
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
			/^תיקון קוראים לפרשת נח/,
		);
	});
});

describe("the weekly parasha on the hub", () => {
	afterEach(() => {
		delete process.env.MOCK_DATE;
	});

	it.each([
		["one parasha", "2026-12-30T09:00:00Z", 'כ"ג טבת', ["שמות"]],
		["a joined pair", "2020-03-18T09:00:00Z", 'כ"ה אדר', ["ויקהל", "פקודי"]],
	])("opens with %s", (_, now, date, slugs) => {
		process.env.MOCK_DATE = now;
		render(<TiqqunLanding />);
		const card = screen.getByRole("region", { name: /^השבת הקרובה/ });
		expect(card).toHaveTextContent(date);
		const hrefs = slugs.map((slug) => `/תיקון-קוראים/${slug}`);
		expect(
			within(card)
				.getAllByRole("link")
				.map((link) => link.getAttribute("href")),
		).toEqual(hrefs);
		expect(
			Array.from(document.querySelectorAll("[aria-current]"), (link) =>
				link.getAttribute("href"),
			),
		).toEqual(hrefs);
	});
});

describe("תיקון קוראים parasha metadata", () => {
	it("prerenders the canonical slugs and keeps them canonical", async () => {
		expect(generateStaticParams()).toHaveLength(54 + 46);
		const metadata = await generateMetadata({
			params: params(encodeURIComponent("לך-לך")),
		});
		expect(metadata.alternates?.canonical).toBe("/תיקון-קוראים/לך-לך");
		expect(metadata.title).toContain("תיקון קוראים - פרשת לך לך");
	});

	it.each(["3", "%", "פרשה-של-דמיון"])("has no page for %s", async (unit) => {
		await expect(generateMetadata({ params: params(unit) })).rejects.toThrow(
			"NEXT_NOT_FOUND",
		);
	});
});

describe("תיקון קוראים parasha page", () => {
	it("faces the first scroll row with its vocalized reading", async () => {
		await renderUnit("בראשית");
		const [written] = rows(1, "written");
		const [pointed] = rows(1, "pointed");
		expect(rows(1, "written")).toHaveLength(42);
		expect(written).toHaveTextContent("בראשית ברא אלהים את השמים ואת הארץ");
		expect(written).toHaveAttribute("id", "written-parasha-start");
		expect(pointed).toHaveAttribute("id", "pointed-parasha-start");
		expect(pointed).toHaveTextContent("ראשון");
		expect(pointed.textContent?.replace(/[^א-ת ]/g, "")).toContain(
			"בראשית ברא אלהים את השמים ואת הארץ",
		);
		expect(written.querySelector('[data-letter="large"]')).toHaveTextContent(
			/^ב$/,
		);
		expect(screen.queryByRole("link", { name: /^לפרשת וזאת/ })).toBeNull();
		expect(screen.getByRole("link", { name: "לפרשת נח" })).toHaveAttribute(
			"rel",
			"next",
		);
	});

	it("dims the words of the neighbouring parashot", async () => {
		await renderUnit("נח");
		const outside = document.querySelectorAll('[data-outside=""]');
		expect(outside.length).toBeGreaterThan(0);
		expect(
			document
				.getElementById("written-parasha-start")
				?.querySelector("[data-outside]"),
		).toBeNull();
		expect(screen.getByRole("link", { name: "לפרשת בראשית" })).toHaveAttribute(
			"rel",
			"prev",
		);
	});

	it("spaces the Song of the Sea and open sections", async () => {
		await renderUnit("בשלח");
		const song = rows(78, "written");
		expect(
			song.some(
				(row) => row.dataset.spacing === "gap" && row.children.length === 3,
			),
		).toBe(true);
		expect(
			document.querySelector('[data-side="written"] [data-spacing="open"]'),
		).not.toBeNull();
	});

	it("draws the inverted nuns, and masks names on both sides", async () => {
		setMasking(true);
		await renderUnit("בהעלותך");
		const rowsWithNun = Array.from(
			document.querySelectorAll('[data-side="written"] [data-row]'),
		).filter((row) => row.textContent?.includes("׆"));
		expect(rowsWithNun).toHaveLength(2);
		const written = document.querySelector('[data-side="written"]');
		expect(written?.textContent).not.toContain("יהוה");
		expect(written?.textContent).toContain("ה'");
	});

	it("offers the Decalogue in every taamim division", async () => {
		await renderUnit("יתרו");
		for (const mode of ["meshulav", "tachton", "elyon"]) {
			const words = Array.from(
				document.querySelectorAll(
					`[data-side="pointed"] [data-taamim-variant="${mode}"]`,
				),
				(word) => word.textContent?.replace(/[^א-ת]/g, ""),
			).filter(Boolean);
			expect(words.slice(0, 5)).toEqual([
				"אנכי",
				"יהוה",
				"אלהיך",
				"אשר",
				"הוצאתיך",
			]);
		}
	});

	it("shows the chosen side and casing, and remembers them", async () => {
		await renderUnit("וזאת-הברכה");
		expect(screen.queryByRole("link", { name: /^לפרשת בראשית/ })).toBeNull();
		const stage = screen.getByRole("region", {
			name: "עמודי ספר התורה",
		}).parentElement;
		const toStart = screen.getByRole("link", { name: "לתחילת הפרשה" });
		expect(stage).toHaveAttribute("data-view", "scroll");
		expect(toStart).toHaveAttribute("href", "#written-parasha-start");
		const view = within(screen.getByRole("group", { name: "תצוגה" }));
		fireEvent.click(view.getByRole("radio", { name: "זה מול זה" }));
		expect(stage).toHaveAttribute("data-view", "both");
		expect(stage).toHaveAttribute("data-casing", "rollers");
		expect(stage).not.toHaveTextContent("וזאת התורה אשר שם משה");
		fireEvent.click(screen.getByRole("radio", { name: "תיק" }));
		expect(stage).toHaveAttribute("data-casing", "tik");
		expect(stage).toHaveTextContent("וזאת התורה אשר שם משה");
		expect(stage).toHaveTextContent("תורה צוה לנו משה מורשה קהלת יעקב");
		expect(toStart).toHaveAttribute("href", "#pointed-parasha-start");
		expect(JSON.parse(localStorage.getItem("tiqqunSettings") ?? "")).toEqual({
			view: "both",
			casing: "tik",
		});
	});

	it("follows the chosen and the saved division of the aliyot", async () => {
		await renderUnit("ויגש");
		const select = screen.getByRole("combobox", { name: "חלוקת העליות" });
		const list = within(screen.getByRole("region", { name: "עליות" }));
		const fourth = () => list.getByRole("button", { name: /^רביעי/ });
		const marked = () =>
			document
				.querySelector('[data-side="pointed"] [data-starts~="45:28"] b')
				?.textContent?.trim();
		expect(fourth()).toHaveTextContent("בראשית מה יט-כז");
		expect(marked()).toBe("חמישי");
		act(() =>
			setStoredReaderSettings({
				...DEFAULT_READER_SETTINGS,
				aliyahCustom: 'חב"ד',
			}),
		);
		expect(select).toHaveDisplayValue('שבת - חב"ד');
		expect(fourth()).toHaveTextContent("בראשית מה כח - מו ז");
		expect(marked()).toBe("רביעי");
		fireEvent.change(select, { target: { value: "Vayigash:weekday" } });
		expect(list.getAllByRole("button")).toHaveLength(3);
		act(() => setStoredReaderSettings(DEFAULT_READER_SETTINGS));
	});

	it("goes to the row of an aliyah, on the side shown", async () => {
		await renderUnit("מטות");
		const scrollIntoView = jest.fn(function (this: Element) {
			return this.closest("[data-side]")?.getAttribute("data-side");
		});
		Element.prototype.scrollIntoView = scrollIntoView;
		fireEvent.click(screen.getByRole("button", { name: /^שני/ }));
		expect(scrollIntoView).toHaveLastReturnedWith("written");
		fireEvent.click(screen.getByRole("radio", { name: "זה מול זה" }));
		fireEvent.click(screen.getByRole("button", { name: /^שני/ }));
		expect(scrollIntoView).toHaveLastReturnedWith("pointed");
		// The end of a joined reading lies in the next parasha.
		fireEvent.change(screen.getByRole("combobox"), {
			target: { value: "Matot-Masei:shabbat" },
		});
		expect(screen.getByRole("button", { name: /^שביעי/ })).toBeDisabled();
	});

	it("writes the haftarah of one custom at a time on a scroll", async () => {
		await renderUnit("בראשית");
		const haftarah = within(screen.getByRole("region", { name: "הפטרה" }));
		const shown = () =>
			haftarah
				.getAllByRole("region", { name: /^עמודי ההפטרה/ })
				.map((region) => region.getAttribute("aria-label"));
		const customs = haftarah.getAllByRole("button", { pressed: false });
		expect(customs).toHaveLength(2);
		expect(shown()).toEqual(["עמודי ההפטרה - ספרדים"]);
		expect(screen.getByRole("link", { name: "הפטרה" })).toHaveAttribute(
			"href",
			"#haftarah",
		);
		act(() =>
			setStoredReaderSettings({
				...DEFAULT_READER_SETTINGS,
				haftaraCustom: "ashkenazi",
			}),
		);
		expect(shown()).toEqual(["עמודי ההפטרה - אשכנזים"]);
		fireEvent.click(haftarah.getByRole("button", { name: /^תימנים/ }));
		expect(shown()).toEqual(["עמודי ההפטרה - תימנים"]);
		act(() => setStoredReaderSettings(DEFAULT_READER_SETTINGS));

		const parchment = haftarah.getByRole("region", { name: /^עמודי/ });
		const row = parchment.querySelector('[data-side="written"] [data-row]');
		expect(row).toHaveTextContent(/^הן עבדי/);
		if (row) fireEvent.click(row);
		expect(parchment.querySelector("[data-peek]")).toHaveTextContent(/^מב א/);
	});

	it("rests the rollers of a scroll that is wholly in view", async () => {
		let measure = () => {};
		window.ResizeObserver = class {
			constructor(callback: () => void) {
				measure = callback;
			}
			observe() {}
			unobserve() {}
			disconnect() {}
		} as unknown as typeof ResizeObserver;
		await renderUnit("שבת-הגדול");
		const next = screen.getByRole("button", { name: "גלילה לעמוד הבא" });
		expect(next).toBeEnabled();
		act(() => measure());
		expect(next).toBeDisabled();
		Reflect.deleteProperty(window, "ResizeObserver");
	});

	it("rolls one column per press and stops at the ends", async () => {
		await renderUnit("נח");
		const parchment = screen.getByRole("region", { name: "עמודי ספר התורה" });
		// Columns run right to left, 100px each; the second one is open.
		Array.from(parchment.children).forEach((column, index) => {
			column.getBoundingClientRect = () =>
				new DOMRect(100 - index * 100, 0, 100, 100);
		});
		parchment.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
		const scrollBy = jest.fn();
		parchment.scrollBy = scrollBy;
		const [next] = screen.getAllByRole("button", { name: "גלילה לעמוד הבא" });
		const [previous] = screen.getAllByRole("button", {
			name: "גלילה לעמוד הקודם",
		});
		fireEvent.click(next);
		expect(scrollBy).toHaveBeenLastCalledWith({ left: -100 });
		fireEvent.click(previous);
		expect(scrollBy).toHaveBeenLastCalledWith({ left: 100 });

		parchment.getBoundingClientRect = () => new DOMRect(100, 0, 100, 100);
		fireEvent.click(previous);
		expect(scrollBy).toHaveBeenCalledTimes(2);
	});

	it("winds the parchment from one roller to the other", async () => {
		const wound = () =>
			screen
				.getAllByRole("button", { name: /^גלילה לעמוד/ })
				.slice(0, 2)
				.map((roller) => Number(roller.style.getPropertyValue("--wound")));
		const { unmount } = await renderUnit("בראשית");
		expect(wound()).toEqual([0, expect.closeTo(0.988, 2)]);
		unmount();
		await renderUnit("וזאת-הברכה");
		expect(wound()).toEqual([expect.closeTo(0.99, 1), 0]);

		const parchment = screen.getByRole("region", { name: "עמודי ספר התורה" });
		parchment.scrollLeft = -40;
		fireEvent.scroll(parchment);
		expect(parchment.parentElement?.style.getPropertyValue("--turned")).toBe(
			"-40px",
		);
	});

	describe("peeking at a row", () => {
		const peeked = () =>
			Array.from(document.querySelectorAll("[data-peek]"), (row) =>
				row.getAttribute("data-row"),
			);
		beforeEach(() => {
			Element.prototype.scrollIntoView = jest.fn();
		});

		it("shows the vocalized row over the pressed one, one at a time", async () => {
			await renderUnit("בראשית");
			const written = rows(1, "written");
			fireEvent.click(written[2]);
			expect(peeked()).toEqual(["3"]);
			expect(rows(1, "pointed")[2]).toHaveAttribute("data-peek");
			fireEvent.click(written[4]);
			expect(peeked()).toEqual(["5"]);
			fireEvent.click(rows(1, "pointed")[4]);
			expect(peeked()).toEqual([]);
			fireEvent.click(screen.getByRole("region", { name: "עמודי ספר התורה" }));
			expect(peeked()).toEqual([]);
		});

		it("walks down the rows with Enter and closes with Escape", async () => {
			await renderUnit("נח");
			const parchment = screen.getByRole("region", {
				name: "עמודי ספר התורה",
			});
			const start = document.getElementById("pointed-parasha-start");
			fireEvent.keyDown(parchment, { key: "a" });
			expect(peeked()).toEqual([]);
			fireEvent.keyDown(parchment, { key: "Enter" });
			expect(start).toHaveAttribute("data-peek");
			fireEvent.keyDown(parchment, { key: "Enter" });
			expect(start?.nextElementSibling).toHaveAttribute("data-peek");
			fireEvent.keyDown(parchment, { key: "Escape" });
			expect(peeked()).toEqual([]);
		});

		it("leaves selected text and the vocalized views alone", async () => {
			await renderUnit("בראשית");
			const [row] = rows(1, "written");
			getSelection()?.selectAllChildren(row);
			fireEvent.click(row);
			expect(peeked()).toEqual([]);
			getSelection()?.removeAllRanges();
			fireEvent.click(row);
			fireEvent.click(screen.getByRole("radio", { name: "ניקוד וטעמים" }));
			expect(peeked()).toEqual([]);
			fireEvent.click(rows(1, "pointed")[0]);
			fireEvent.keyDown(row, { key: "Enter" });
			expect(peeked()).toEqual([]);
		});
	});

	describe("keeping the reader's place", () => {
		const rect = (top: number) => () => new DOMRect(0, top, 100, 20);

		it("opens on the first row of the parasha when it is off the screen", async () => {
			const scrollIntoView = jest.fn();
			Element.prototype.scrollIntoView = scrollIntoView;
			const visible = jest.fn(function (this: Element) {
				return this.id === "written-parasha-start";
			});
			Element.prototype.checkVisibility = visible;
			const measure = jest
				.spyOn(Element.prototype, "getBoundingClientRect")
				.mockImplementation(rect(5000));
			await renderUnit("נח");
			await new Promise(requestAnimationFrame);
			expect(scrollIntoView.mock.contexts).toEqual([
				document.getElementById("written-parasha-start"),
			]);
			measure.mockRestore();
			Reflect.deleteProperty(Element.prototype, "checkVisibility");
		});

		it("stays at a linked row, and where it is below the last one", async () => {
			const hash = window.location.hash;
			try {
				window.location.hash = "#written-parasha-start";
				// A short parasha still renders complete scroll columns.
				await renderUnit("וילך");
				const start = document.getElementById("written-parasha-start");
				if (!start) throw new Error("Missing linked row");
				start.scrollIntoView = jest.fn();
				start.checkVisibility = jest.fn(() => true);
				start.getBoundingClientRect = rect(5000);
				await new Promise(requestAnimationFrame);
				expect(start.checkVisibility).toHaveBeenCalled();
				expect(start.scrollIntoView).not.toHaveBeenCalled();
			} finally {
				window.location.hash = hash;
			}

			// Every row is above the toolbar. Scope the measurements to this scroll.
			for (const row of document.querySelectorAll<HTMLElement>("[data-row]")) {
				row.getBoundingClientRect = rect(-90);
			}
			const view = within(screen.getByRole("group", { name: "תצוגה" }));
			const scrollBy = jest.spyOn(window, "scrollBy").mockReturnValue();
			try {
				fireEvent.click(view.getByRole("radio", { name: "ספר תורה" }));
				const both = view.getByRole("radio", { name: "זה מול זה" });
				fireEvent.click(both);
				expect(both).toBeChecked();
				expect(scrollBy).not.toHaveBeenCalled();
			} finally {
				scrollBy.mockRestore();
			}
		});

		it("holds the top row where it was when the view changes", async () => {
			await renderUnit("נח");
			const scrollBy = jest.spyOn(window, "scrollBy").mockReturnValue();
			const column = Number(
				document
					.querySelector("section[aria-labelledby]")
					?.getAttribute("aria-labelledby")
					?.replace("column-", ""),
			);
			rows(column, "written").forEach((row, index) => {
				row.getBoundingClientRect = rect(index * 20 - 45);
			});
			rows(column, "pointed").forEach((row, index) => {
				row.getBoundingClientRect = rect(index * 50);
			});
			fireEvent.click(screen.getByRole("radio", { name: "זה מול זה" }));
			// The fourth row was 15px down and is now 150px down. The toolbar has
			// no height here.
			expect(scrollBy).toHaveBeenLastCalledWith({
				top: 135,
				behavior: "instant",
			});
			scrollBy.mockRestore();
		});
	});

	it("fills the screen and leaves it, where the browser can", async () => {
		await renderUnit("נח");
		expect(screen.queryByRole("button", { name: "מסך מלא" })).toBeNull();
		const define = (name: string, value: unknown) =>
			Object.defineProperty(document, name, { configurable: true, value });
		define("fullscreenEnabled", true);
		const exitFullscreen = jest.fn().mockResolvedValue(undefined);
		define("exitFullscreen", exitFullscreen);
		const requestFullscreen = jest.fn().mockRejectedValue(new Error("denied"));
		Element.prototype.requestFullscreen = requestFullscreen;
		act(() => {
			document.dispatchEvent(new Event("fullscreenchange"));
		});
		fireEvent.click(screen.getByRole("button", { name: "מסך מלא" }));
		expect(requestFullscreen).toHaveBeenCalledTimes(1);
		define("fullscreenElement", document.body);
		act(() => {
			document.dispatchEvent(new Event("fullscreenchange"));
		});
		fireEvent.click(screen.getByRole("button", { name: "יציאה ממסך מלא" }));
		expect(exitFullscreen).toHaveBeenCalledTimes(1);
		for (const name of [
			"fullscreenEnabled",
			"exitFullscreen",
			"fullscreenElement",
		])
			Reflect.deleteProperty(document, name);
	});

	it("sews the sheets together every fourth column", async () => {
		await renderUnit("נח");
		const seams = Array.from(
			document.querySelectorAll("[data-seam]"),
			(column) => column.getAttribute("aria-labelledby"),
		);
		expect(seams).toEqual(["column-8", "column-12"]);
	});
});

describe("תיקון קוראים special days", () => {
	const scrollTitles = () =>
		screen
			.queryAllByRole("heading", { level: 2, name: /^ספר / })
			.map((heading) => heading.textContent);

	it("takes out a scroll for each place read", async () => {
		await renderUnit("שמחת-תורה");
		expect(
			screen.getByRole("heading", {
				level: 1,
				name: "תיקון קוראים - שמחת תורה",
			}),
		).toBeInTheDocument();
		expect(scrollTitles()).toEqual(["ספר ראשון", "ספר שני", "ספר שלישי"]);
		expect(
			screen.getByRole("button", { name: /^חתן בראשית/ }),
		).toHaveTextContent("בראשית א א - ב ג");
		// Only the first scroll holds the anchors.
		expect(document.querySelectorAll("#written-parasha-start")).toHaveLength(1);
		const metadata = await generateMetadata({ params: params("שמחת-תורה") });
		expect(metadata.alternates?.canonical).toBe("/תיקון-קוראים/שמחת-תורה");
		expect(metadata.description).toContain("ההפטרה לפי מנהגי העדות");
	});

	it("peeks and keeps the reader's place in a later scroll", async () => {
		Element.prototype.scrollIntoView = jest.fn();
		await renderUnit("ראש-השנה-יום-א");
		const second = screen.getByRole("region", { name: "עמודי ספר שני" });
		fireEvent.keyDown(second, { key: "Enter" });
		expect(second.querySelector("[data-peek]")).toHaveAttribute("data-opening");

		// The first scroll is above the screen and the second one begins on it.
		const rowsIn = (index: number, side: string) =>
			document.querySelectorAll(
				`[data-scroll="${index}"] [data-side="${side}"] [data-row]`,
			);
		const at = (top: number) => () => new DOMRect(0, top, 100, 20);
		for (const row of rowsIn(0, "written"))
			row.getBoundingClientRect = at(-500);
		for (const row of rowsIn(1, "written")) row.getBoundingClientRect = at(30);
		for (const row of rowsIn(1, "pointed")) row.getBoundingClientRect = at(90);
		const scrollBy = jest.spyOn(window, "scrollBy").mockReturnValue();
		fireEvent.click(screen.getByRole("radio", { name: "זה מול זה" }));
		expect(scrollBy).toHaveBeenLastCalledWith({ top: 60, behavior: "instant" });
		scrollBy.mockRestore();
	});

	it("adds the scroll of ראש חודש only when it is chosen", async () => {
		await renderUnit("שבת-שקלים");
		expect(screen.getByText(/בספר הראשון קוראים את פרשת השבוע/)).toBeVisible();
		expect(scrollTitles()).toEqual(["ספר שני"]);
		fireEvent.change(screen.getByRole("combobox"), {
			target: { value: "rosh-chodesh" },
		});
		expect(scrollTitles()).toEqual(["ספר שני", "ספר שלישי"]);
	});

	it("shows a day whose haftarah alone is special", async () => {
		await renderUnit("שבת-הגדול");
		expect(screen.queryByRole("region", { name: "עליות" })).toBeNull();
		expect(screen.getByRole("heading", { name: "הפטרה" })).toBeVisible();
		expect(screen.queryByRole("link", { name: "לתחילת הקריאה" })).toBeNull();
		const metadata = await generateMetadata({ params: params("שבת-הגדול") });
		expect(metadata.description).not.toContain("קריאת התורה");
	});

	it("shows a day without a haftarah", async () => {
		await renderUnit("פורים");
		expect(scrollTitles()).toEqual([]);
		expect(screen.queryByRole("heading", { name: "הפטרה" })).toBeNull();
		expect(screen.queryByRole("combobox")).toBeNull();
		expect(document.getElementById("written-parasha-start")).toHaveTextContent(
			"עמלק",
		);
	});
});

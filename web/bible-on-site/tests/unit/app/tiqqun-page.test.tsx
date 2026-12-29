/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from "@testing-library/react";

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
	it("lists the 54 parashot by sefer", async () => {
		render(<TiqqunLanding />);
		expect(screen.getAllByRole("listitem")).toHaveLength(54);
		expect(
			screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
		).toEqual([
			"ספר בראשית",
			"ספר שמות",
			"ספר ויקרא",
			"ספר במדבר",
			"ספר דברים",
		]);
		expect(screen.getByRole("link", { name: /פרשת נח/ })).toHaveAttribute(
			"href",
			"/תיקון-קוראים/נח",
		);
		const metadata = await generateLandingMetadata();
		expect(metadata.alternates?.canonical).toBe("/תיקון-קוראים");
	});
});

describe("תיקון קוראים parasha metadata", () => {
	it("prerenders the canonical slugs and keeps them canonical", async () => {
		expect(generateStaticParams()).toHaveLength(54);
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

	it("shows the chosen side, and remembers it", async () => {
		await renderUnit("וזאת-הברכה");
		expect(screen.queryByRole("link", { name: /^לפרשת בראשית/ })).toBeNull();
		const scroll = screen.getByRole("region", { name: "עמודי ספר התורה" });
		const toStart = screen.getByRole("link", { name: "לתחילת הפרשה" });
		expect(scroll).toHaveAttribute("data-view", "both");
		expect(toStart).toHaveAttribute("href", "#pointed-parasha-start");
		const view = within(screen.getByRole("group", { name: "תצוגה" }));
		fireEvent.click(view.getByRole("radio", { name: "ללא ניקוד" }));
		expect(scroll).toHaveAttribute("data-view", "scroll");
		expect(toStart).toHaveAttribute("href", "#written-parasha-start");
		expect(JSON.parse(localStorage.getItem("tiqqunSettings") ?? "")).toEqual({
			view: "scroll",
		});
	});
});

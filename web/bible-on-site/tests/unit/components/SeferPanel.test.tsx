/**
 * @jest-environment jsdom
 */

jest.mock("next/image", () => ({
	__esModule: true,
	default: (props: Record<string, unknown>) => (
		<span data-testid="mock-image" data-alt={props.alt as string} />
	),
}));

jest.mock("next/link", () => ({
	__esModule: true,
	default: ({
		children,
		href,
		prefetch: _prefetch,
		onClick,
		...props
	}: React.ComponentProps<"a"> & { prefetch?: boolean }) => (
		<a
			href={href}
			{...props}
			onClick={(event) => {
				onClick?.(event);
				// Browser navigation belongs to Next, which this unit test mocks.
				event.preventDefault();
			}}
		>
			{children}
		</a>
	),
}));

jest.mock("@/lib/authors/url-utils", () => ({
	authorNameToSlug: (name: string) => encodeURIComponent(name),
}));

jest.mock("../../../src/app/929/[number]/actions", () => ({
	getArticleForBook: jest.fn(),
	getArticleProgressUnitsForBook: jest.fn(),
}));
jest.mock("../../../src/app/929/[number]/components/perush-reads", () => ({
	getNoteProgressUnitsForPerekBatch: jest.fn(),
	getPerushNotesForPerekBatch: jest.fn(),
}));

jest.mock("isomorphic-dompurify", () => ({
	__esModule: true,
	default: { sanitize: (html: string) => html },
}));

// scrollToPerushNote stays real by default; individual QA tests simulate the
// element-not-yet-mounted window where it reports failure.
jest.mock(
	"../../../src/app/929/[number]/components/sefer-pasuk-navigation",
	() => {
		const actual = jest.requireActual(
			"../../../src/app/929/[number]/components/sefer-pasuk-navigation",
		);
		return {
			...actual,
			scrollToPerushNote: jest.fn(actual.scrollToPerushNote),
		};
	},
);

import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import DOMPurify from "isomorphic-dompurify";
import {
	getArticleForBook,
	getArticleProgressUnitsForBook,
} from "../../../src/app/929/[number]/actions";
import {
	getNoteProgressUnitsForPerekBatch,
	getPerushNotesForPerekBatch,
} from "../../../src/app/929/[number]/components/perush-reads";
import { SeferPanel } from "../../../src/app/929/[number]/components/SeferPanel";
import {
	getSeferOpenPerush,
	scrollToPerushNote,
} from "../../../src/app/929/[number]/components/sefer-pasuk-navigation";
import {
	getSeferPasukSelection,
	isSeferPasukSelectionMode,
	resetSeferPasukSelectionState,
	toggleSeferPasuk,
} from "../../../src/app/929/[number]/components/sefer-pasuk-selection";
import type { Article } from "../../../src/lib/articles";
import {
	SEFER_PERUSH_SELECTION_STORAGE_KEY,
	setSeferPerushSelection,
} from "../../../src/lib/sefer-perush-selection";

const mockGetArticleForBook = getArticleForBook as jest.MockedFunction<
	typeof getArticleForBook
>;
const mockGetPerushNotesBatch =
	getPerushNotesForPerekBatch as jest.MockedFunction<
		typeof getPerushNotesForPerekBatch
	>;
const mockGetArticleProgressUnits =
	getArticleProgressUnitsForBook as jest.MockedFunction<
		typeof getArticleProgressUnitsForBook
	>;
const mockGetNoteProgressUnitsBatch =
	getNoteProgressUnitsForPerekBatch as jest.MockedFunction<
		typeof getNoteProgressUnitsForPerekBatch
	>;
const mockScrollToPerushNote = scrollToPerushNote as jest.MockedFunction<
	typeof scrollToPerushNote
>;

const RASHI = { id: 1, name: 'רש"י', parshanName: 'רש"י', noteCount: 10 };
const IBN_EZRA = {
	id: 2,
	name: "אבן עזרא",
	parshanName: "אברהם אבן עזרא",
	noteCount: 4,
};

const mockArticles: Article[] = [
	{
		id: 7,
		perekId: 1,
		authorId: 10,
		name: "מאמר ראשון",
		abstract: "<p>תקציר</p>",
		content: "<p>תוכן</p>",
		priority: 1,
		authorName: "הרב ישראל",
		authorImageUrl: "https://example.com/1.jpg",
	},
];

const PROPS = {
	perekId: 1,
	seferName: "בראשית",
	hebrewDateStr: "י׳ בשבט",
	perushim: [RASHI, IBN_EZRA],
	articles: mockArticles,
};

const flushAsync = () => act(async () => {});

/** jsdom lacks the Range layout methods and ResizeObserver ReadingProgress calls. */
const stubReadingProgressLayout = () => {
	Range.prototype.getBoundingClientRect = () =>
		({ top: 0, bottom: 10 }) as DOMRect;
	Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
	global.ResizeObserver = jest.fn(() => ({
		observe: jest.fn(),
		unobserve: jest.fn(),
		disconnect: jest.fn(),
	})) as unknown as typeof ResizeObserver;
	global.requestAnimationFrame = (cb: FrameRequestCallback) => {
		cb(0);
		return 0;
	};
	global.cancelAnimationFrame = jest.fn();
};

const renderPanel = async (ui: React.ReactElement) => {
	let view!: ReturnType<typeof render>;
	await act(async () => {
		view = render(ui);
	});
	return view;
};

const renderPanelInLeafScrollport = async (ui: React.ReactElement) =>
	renderPanel(<div className="flipbook-page-scrollport">{ui}</div>);

const scrollIntoView = jest.fn();
Element.prototype.scrollIntoView = scrollIntoView;

test("does not repeat commentary eligibility work when panel activation changes", async () => {
	const readNoteCount = jest.fn(() => RASHI.noteCount);
	const perushim = [
		{
			...RASHI,
			get noteCount() {
				return readNoteCount();
			},
		},
	];
	const view = await renderPanel(
		<SeferPanel {...PROPS} perushim={perushim} isActive={false} />,
	);
	readNoteCount.mockClear();
	await act(async () =>
		view.rerender(
			<SeferPanel {...PROPS} perushim={perushim} isActive={false} />,
		),
	);
	expect(readNoteCount).not.toHaveBeenCalled();
	await act(async () =>
		view.rerender(<SeferPanel {...PROPS} perushim={perushim} isActive />),
	);
	expect(readNoteCount).not.toHaveBeenCalled();
});

test("loads commentary for the visible chapter and keeps completed notes when paging", async () => {
	setSeferPerushSelection("בראשית", [RASHI.id]);
	const panels = (chapter: number) => (
		<>
			<SeferPanel {...PROPS} isActive={chapter === 1} />
			<SeferPanel {...PROPS} perekId={2} isActive={chapter === 2} />
		</>
	);
	const view = await renderPanel(panels(1));
	expect(mockGetPerushNotesBatch.mock.calls).toEqual([[1, [RASHI.id]]]);
	await act(async () => view.rerender(panels(2)));
	expect(mockGetPerushNotesBatch.mock.calls).toEqual([
		[1, [RASHI.id]],
		[2, [RASHI.id]],
	]);
	await act(async () => view.rerender(panels(1)));
	expect(mockGetPerushNotesBatch).toHaveBeenCalledTimes(2);
});

beforeEach(() => {
	jest.clearAllMocks();
	scrollIntoView.mockClear();
	localStorage.clear();
	sessionStorage.clear();
	resetSeferPasukSelectionState();
	mockGetPerushNotesBatch.mockResolvedValue({});
	mockGetArticleProgressUnits.mockResolvedValue([]);
	mockGetNoteProgressUnitsBatch.mockResolvedValue({});
	mockScrollToPerushNote.mockImplementation(
		jest.requireActual(
			"../../../src/app/929/[number]/components/sefer-pasuk-navigation",
		).scrollToPerushNote,
	);
});

describe("tabs and date header", () => {
	it("renders the date between the two tab switches", async () => {
		await renderPanel(<SeferPanel {...PROPS} />);
		expect(screen.getByRole("tab", { name: "פירושים" })).toBeTruthy();
		expect(screen.getByRole("tab", { name: "מאמרים" })).toBeTruthy();
		expect(screen.getByText("י׳ בשבט")).toBeTruthy();
	});

	it("switches the active panel with tab semantics and persists the choice", async () => {
		await renderPanel(<SeferPanel {...PROPS} />);
		const articlesTab = screen.getByRole("tab", { name: "מאמרים" });
		fireEvent.click(articlesTab);
		expect(articlesTab.getAttribute("aria-selected")).toBe("true");
		expect(
			screen
				.getByRole("tab", { name: "פירושים" })
				.getAttribute("aria-selected"),
		).toBe("false");
		expect(sessionStorage.getItem("seferPanelTab")).toBe("articles");
	});

	it("moves between tabs with arrow keys in RTL order", async () => {
		await renderPanel(<SeferPanel {...PROPS} />);
		const list = screen.getByRole("tablist");
		// RTL: ArrowLeft moves to מאמרים (visually left of the perushim tab).
		fireEvent.keyDown(list, { key: "ArrowLeft" });
		expect(
			screen.getByRole("tab", { name: "מאמרים" }).getAttribute("aria-selected"),
		).toBe("true");
		fireEvent.keyDown(list, { key: "ArrowRight" });
		expect(
			screen
				.getByRole("tab", { name: "פירושים" })
				.getAttribute("aria-selected"),
		).toBe("true");
		fireEvent.keyDown(list, { key: "End" });
		expect(
			screen.getByRole("tab", { name: "מאמרים" }).getAttribute("aria-selected"),
		).toBe("true");
	});
});

describe("perush tag selection and persistence", () => {
	it("renders eligible perushim as tags without pesukim counters", async () => {
		await renderPanel(<SeferPanel {...PROPS} />);
		expect(screen.getByRole("button", { name: 'בחירת רש"י' })).toBeTruthy();
		expect(screen.getByRole("button", { name: "בחירת אבן עזרא" })).toBeTruthy();
		expect(screen.getByRole("button", { name: 'בחירת רש"י' })).toBeTruthy();
		// The old tags carried numeric pesukim counters; the panel row's own
		// בחירת פסוקים control is not a counter.
		expect(screen.queryByText(/\d+ פסוקים/)).toBeNull();
	});

	it("renders chips without a checkmark glyph — selection shows through aria-pressed only (#2994)", async () => {
		await renderPanel(<SeferPanel {...PROPS} />);
		const chip = screen.getByRole("button", { name: 'בחירת רש"י' });
		expect(chip.textContent).not.toContain("✓");
		expect(chip).toHaveAttribute("aria-pressed", "false");
		fireEvent.click(chip);
		await flushAsync();
		const selected = screen.getByRole("button", { name: 'בחירת רש"י' });
		expect(selected).toHaveAttribute("aria-pressed", "true");
		expect(selected.textContent).not.toContain("✓");
	});

	it("writes toggles to the Tanach-wide default while inheriting", async () => {
		await renderPanel(<SeferPanel {...PROPS} />);
		fireEvent.click(screen.getByRole("button", { name: 'בחירת רש"י' }));
		await flushAsync();
		const stored = JSON.parse(
			localStorage.getItem(SEFER_PERUSH_SELECTION_STORAGE_KEY) ?? "{}",
		);
		expect(stored.global).toEqual([1]);
		expect(stored.sefer.בראשית).toEqual([1]);
	});

	it("automatically remembers each sefer and defaults new sefarim without scope controls", async () => {
		const view = await renderPanel(<SeferPanel {...PROPS} />);
		expect(screen.queryByText("התאמה לספר זה")).toBeNull();
		expect(screen.queryByText('בחירת ברירת מחדל לתנ"ך')).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: 'בחירת רש"י' }));
		await flushAsync();
		view.rerender(<SeferPanel {...PROPS} seferName="שמות" />);
		expect(screen.getByRole("button", { name: 'בחירת רש"י' })).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		fireEvent.click(screen.getByRole("button", { name: "בחירת אבן עזרא" }));
		await flushAsync();
		view.rerender(<SeferPanel {...PROPS} seferName="בראשית" />);
		expect(screen.getByRole("button", { name: 'בחירת רש"י' })).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		expect(
			screen.getByRole("button", { name: "בחירת אבן עזרא" }),
		).toHaveAttribute("aria-pressed", "false");
	});

	it("keeps stored ids unavailable on this perek when toggling others", async () => {
		setSeferPerushSelection("בראשית", [99]);
		await renderPanel(<SeferPanel {...PROPS} />);
		fireEvent.click(screen.getByRole("button", { name: 'בחירת רש"י' }));
		await flushAsync();
		const stored = JSON.parse(
			localStorage.getItem(SEFER_PERUSH_SELECTION_STORAGE_KEY) ?? "{}",
		);
		expect(stored.global).toEqual([99, 1]);
	});
});

describe("grouped commentary", () => {
	it("fetches selected perushim in one batch and groups notes by pasuk", async () => {
		setSeferPerushSelection("בראשית", [1, 2]);
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [
				{ pasuk: 2, noteIdx: 0, noteContent: "<p>רשי ב</p>" },
				{ pasuk: 1, noteIdx: 0, noteContent: "<p>רשי א</p>" },
			],
			2: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>אע א</p>" }],
		});
		await renderPanel(<SeferPanel {...PROPS} />);
		await screen.findByText("פסוק א");
		expect(mockGetPerushNotesBatch).toHaveBeenCalledWith(1, [1, 2]);
		const pasukA = screen.getByText("פסוק א");
		const pasukB = screen.getByText("פסוק ב");
		expect(
			pasukA.compareDocumentPosition(pasukB) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		expect(screen.getByText("רשי א")).toBeTruthy();
		expect(screen.getByText("אע א")).toBeTruthy();
		expect(screen.getByText("רשי ב")).toBeTruthy();
	});

	it("does not sanitize unchanged notes again on unrelated panel state changes", async () => {
		setSeferPerushSelection("בראשית", [1]);
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>רשי א</p>" }],
		});
		const sanitizeSpy = jest.spyOn(DOMPurify, "sanitize");
		await renderPanel(<SeferPanel {...PROPS} />);
		await screen.findByText("רשי א");
		expect(sanitizeSpy).toHaveBeenCalledWith("<p>רשי א</p>");
		sanitizeSpy.mockClear();
		fireEvent.click(screen.getByRole("tab", { name: "מאמרים" }));
		await flushAsync();
		expect(sanitizeSpy).not.toHaveBeenCalledWith("<p>רשי א</p>");
		sanitizeSpy.mockRestore();
	});

	it("filters groups by selected pesukim", async () => {
		setSeferPerushSelection("בראשית", [1]);
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [
				{ pasuk: 1, noteIdx: 0, noteContent: "<p>רשי א</p>" },
				{ pasuk: 2, noteIdx: 0, noteContent: "<p>רשי ב</p>" },
			],
		});
		await renderPanel(<SeferPanel {...PROPS} selectedPesukim={new Set([2])} />);
		await screen.findByText("פסוק ב");
		expect(screen.queryByText("פסוק א")).toBeNull();
		expect(screen.getByText("רשי ב")).toBeTruthy();
	});

	it("publishes commentary pesukim for pasuk navigation only on the perushim tab", async () => {
		setSeferPerushSelection("בראשית", [1]);
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [{ pasuk: 3, noteIdx: 0, noteContent: "<p>x</p>" }],
		});
		await renderPanel(<SeferPanel {...PROPS} />);
		await screen.findByText("פסוק ג");
		expect(getSeferOpenPerush(1)?.pesukim.has(3)).toBe(true);
		fireEvent.click(screen.getByRole("tab", { name: "מאמרים" }));
		expect(getSeferOpenPerush(1)).toBeNull();
	});

	it("shows an honest failure and retries the batch", async () => {
		const error = jest.spyOn(console, "error").mockImplementation(() => {});
		try {
			setSeferPerushSelection("בראשית", [1]);
			mockGetPerushNotesBatch.mockRejectedValueOnce(new Error("db down"));
			await renderPanel(<SeferPanel {...PROPS} />);
			await screen.findByText(/טעינת הפירוש רש"י נכשלה/);
			mockGetPerushNotesBatch.mockResolvedValue({
				1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>רשי א</p>" }],
			});
			fireEvent.click(screen.getByRole("button", { name: "נסו שוב" }));
			await screen.findByText("פסוק א");
			expect(mockGetPerushNotesBatch).toHaveBeenCalledTimes(2);
		} finally {
			error.mockRestore();
		}
	});

	it("shows commentary skeletons while the batch is pending", async () => {
		setSeferPerushSelection("בראשית", [1]);
		let resolve!: (
			notes: Awaited<ReturnType<typeof getPerushNotesForPerekBatch>>,
		) => void;
		mockGetPerushNotesBatch.mockReturnValue(
			new Promise((r) => {
				resolve = r;
			}),
		);
		const { container } = await renderPanel(<SeferPanel {...PROPS} />);
		expect(screen.getByText("מתחבר לפירוש...")).toBeTruthy();
		expect(
			container.querySelector('[aria-busy="true"] [data-skeleton]'),
		).not.toBeNull();
		await act(async () => {
			resolve({ 1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>רשי א</p>" }] });
		});
		expect(screen.getByText("פסוק א")).toBeTruthy();
		expect(screen.queryByText("מתחבר לפירוש...")).toBeNull();
	});

	it("shows the empty state when nothing is selected", async () => {
		await renderPanel(<SeferPanel {...PROPS} />);
		expect(screen.getByText(/לא נבחרו פרשנים/)).toBeTruthy();
	});
});

describe("pasuk selection on the scripture page", () => {
	it("filters groups by the selection store when no prop is given", async () => {
		setSeferPerushSelection("בראשית", [1]);
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [
				{ pasuk: 1, noteIdx: 0, noteContent: "<p>רשי א</p>" },
				{ pasuk: 2, noteIdx: 0, noteContent: "<p>רשי ב</p>" },
			],
		});
		toggleSeferPasuk(1, 2);
		await renderPanel(<SeferPanel {...PROPS} />);
		await screen.findByText("פסוק ב");
		expect(screen.queryByText("פסוק א")).toBeNull();
		expect(screen.getByText("מסוננים: 1 פסוקים")).toBeTruthy();
	});

	it("enters and exits selection mode and clears the selection", async () => {
		await renderPanel(<SeferPanel {...PROPS} />);
		expect(screen.getByText("כל פסוקי הפרק")).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: "בחירת פסוקים" }));
		expect(isSeferPasukSelectionMode(1)).toBe(true);
		expect(screen.getByText("סמנו פסוקים על גבי הפרק")).toBeTruthy();

		act(() => toggleSeferPasuk(1, 4));
		expect(screen.getByText("מסוננים: 1 פסוקים")).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: "סיום בחירה" }));
		expect(isSeferPasukSelectionMode(1)).toBe(false);
		// Selection survives the mode exit (item 3: separate concerns).
		expect(screen.getByText("מסוננים: 1 פסוקים")).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: "ניקוי בחירה" }));
		expect(screen.getByText("כל פסוקי הפרק")).toBeTruthy();
	});
});

describe("deep links", () => {
	it("toggles the full perush label without navigating or hiding the selection group", async () => {
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>רשי א</p>" }],
		});
		await renderPanel(<SeferPanel {...PROPS} />);
		fireEvent.click(screen.getByRole("button", { name: 'בחירת רש"י' }));
		expect(screen.queryByText("→ חזרה לפרשנים")).toBeNull();
		expect(screen.queryByRole("link", { name: 'רש"י' })).toBeNull();
		expect(
			screen
				.getByRole("button", { name: 'בחירת רש"י' })
				.getAttribute("aria-pressed"),
		).toBe("true");
		await screen.findByText("פסוק א");
	});

	it("selects only the deep-linked perush without writing storage", async () => {
		setSeferPerushSelection("בראשית", [2]);
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>רשי א</p>" }],
		});
		await renderPanel(<SeferPanel {...PROPS} initialSlug={'רש"י'} />);
		await screen.findByText("פסוק א");
		expect(screen.getByText("→ חזרה לפרשנים")).toBeTruthy();
		// The deep link resolved to רש"י (id 1) — the stored selection is untouched.
		const stored = JSON.parse(
			localStorage.getItem(SEFER_PERUSH_SELECTION_STORAGE_KEY) ?? "{}",
		);
		expect(stored.global).toEqual([2]);
		expect(mockGetPerushNotesBatch).toHaveBeenCalledWith(1, [1]);
		fireEvent.click(screen.getByText("→ חזרה לפרשנים"));
		await screen.findByRole("button", { name: "בחירת אבן עזרא" });
		await flushAsync();
	});

	it("opens a deep-linked article in the מאמרים panel", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: mockArticles[0],
			dedicationLines: [],
		});
		await renderPanel(<SeferPanel {...PROPS} initialSlug="7" />);
		await screen.findByRole("button", { name: "חזרה למאמרים" });
		expect(
			screen.getByRole("tab", { name: "מאמרים" }).getAttribute("aria-selected"),
		).toBe("true");
	});

	it("clears a perush deep link back to the perek book route", async () => {
		const push = jest.spyOn(History.prototype, "pushState");
		try {
			mockGetPerushNotesBatch.mockResolvedValue({
				1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>x</p>" }],
			});
			await renderPanel(
				<SeferPanel {...PROPS} perekId={615} initialSlug={'רש"י'} />,
			);
			await screen.findByText("→ חזרה לפרשנים");
			push.mockClear();
			fireEvent.click(screen.getByText("→ חזרה לפרשנים"));
			await flushAsync();
			expect(push).toHaveBeenCalledWith(
				expect.objectContaining({ route: "/929/615?book" }),
				"",
				"/929/615?book",
			);
		} finally {
			push.mockRestore();
		}
	});
});

describe("QA citation expansion", () => {
	it("opens the cited perush, scrolls to the exact note, and consumes the token", async () => {
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [{ pasuk: 3, noteIdx: 1, noteContent: "<p>הערה מדויקת</p>" }],
		});
		const onNavigate = jest.fn();
		const onExpandConsumed = jest.fn();
		await renderPanel(
			<SeferPanel
				{...PROPS}
				expandSlug={'רש"י'}
				expandToken={1}
				expandNotePasuk={3}
				expandNoteIdx={1}
				onNavigate={onNavigate}
				onExpandConsumed={onExpandConsumed}
			/>,
		);

		await screen.findByText("הערה מדויקת");
		await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
		const note = document.querySelector('[data-reading-unit="1:3:1"]');
		expect(note).toHaveAttribute("data-pasuk-highlight", "");
		expect(note).toHaveAttribute("aria-current", "location");
		expect(onNavigate).toHaveBeenCalledWith('רש"י', false);
		expect(onExpandConsumed).toHaveBeenCalledWith(1);
		expect(
			screen.getByRole("tab", { name: "פירושים" }).getAttribute("aria-selected"),
		).toBe("true");
	});

	it("does not reapply the same token but reapplies an incremented token", async () => {
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [{ pasuk: 3, noteIdx: 1, noteContent: "<p>הערה מדויקת</p>" }],
		});
		const onNavigate = jest.fn();
		const onExpandConsumed = jest.fn();
		const ui = (token: number) => (
			<SeferPanel
				{...PROPS}
				expandSlug={'רש"י'}
				expandToken={token}
				expandNotePasuk={3}
				expandNoteIdx={1}
				onNavigate={onNavigate}
				onExpandConsumed={onExpandConsumed}
			/>
		);
		const view = await renderPanel(ui(1));
		await screen.findByText("הערה מדויקת");
		expect(onNavigate).toHaveBeenCalledTimes(1);

		await act(async () => view.rerender(ui(1)));
		expect(onNavigate).toHaveBeenCalledTimes(1);
		expect(onExpandConsumed).toHaveBeenCalledTimes(1);

		await act(async () => view.rerender(ui(2)));
		expect(onNavigate).toHaveBeenCalledTimes(2);
		expect(onExpandConsumed).toHaveBeenLastCalledWith(2);
	});

	it("clears a pasuk filter that would hide the explicit cited note", async () => {
		toggleSeferPasuk(1, 2);
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [{ pasuk: 3, noteIdx: 1, noteContent: "<p>הערה מחוץ לסינון</p>" }],
		});
		await renderPanel(
			<SeferPanel
				{...PROPS}
				expandSlug={'רש"י'}
				expandToken={1}
				expandNotePasuk={3}
				expandNoteIdx={1}
			/>,
		);

		await screen.findByText("הערה מחוץ לסינון");
		await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
		expect(getSeferPasukSelection(1).size).toBe(0);
	});

	it("does not scroll when the cited note is absent from the loaded perush", async () => {
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [{ pasuk: 3, noteIdx: 0, noteContent: "<p>הערה אחרת</p>" }],
		});
		await renderPanel(
			<SeferPanel
				{...PROPS}
				expandSlug={'רש"י'}
				expandToken={1}
				expandNotePasuk={3}
				expandNoteIdx={1}
			/>,
		);

		await screen.findByText("הערה אחרת");
		await flushAsync();
		expect(scrollIntoView).not.toHaveBeenCalled();
		expect(
			document.querySelector('[data-reading-unit="1:3:0"]'),
		).not.toHaveAttribute("data-pasuk-highlight");
	});

	it("survives the exact-note element not being mounted yet, without scrolling", async () => {
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [{ pasuk: 3, noteIdx: 1, noteContent: "<p>הערה מדויקת</p>" }],
		});
		mockScrollToPerushNote.mockReturnValue(false);
		const onExpandConsumed = jest.fn();
		await renderPanel(
			<SeferPanel
				{...PROPS}
				expandSlug={'רש"י'}
				expandToken={1}
				expandNotePasuk={3}
				expandNoteIdx={1}
				onExpandConsumed={onExpandConsumed}
			/>,
		);

		await screen.findByText("הערה מדויקת");
		await flushAsync();
		expect(mockScrollToPerushNote).toHaveBeenCalledWith(1, 1, 3, 1);
		// The expansion itself still consumes the one-shot token; the pending
		// note retry is the panel's local concern after that.
		expect(onExpandConsumed).toHaveBeenCalledWith(1);
		expect(scrollIntoView).not.toHaveBeenCalled();
		expect(
			document.querySelector('[data-reading-unit="1:3:1"]'),
		).not.toHaveAttribute("data-pasuk-highlight");
	});

	it("opens a cited article through the same expansion contract", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: mockArticles[0],
			dedicationLines: [],
		});
		const onNavigate = jest.fn();
		const onExpandConsumed = jest.fn();
		await renderPanel(
			<SeferPanel
				{...PROPS}
				expandSlug="7"
				expandToken={1}
				onNavigate={onNavigate}
				onExpandConsumed={onExpandConsumed}
			/>,
		);

		await screen.findByRole("button", { name: "חזרה למאמרים" });
		expect(onNavigate).toHaveBeenCalledWith("7", false);
		expect(onExpandConsumed).toHaveBeenCalledWith(1);
		expect(
			screen.getByRole("tab", { name: "מאמרים" }).getAttribute("aria-selected"),
		).toBe("true");
		expect(scrollIntoView).not.toHaveBeenCalled();
	});
});

describe("article fullscreen", () => {
	it("opens the article fullscreen overlay and closes on Escape", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: mockArticles[0],
			dedicationLines: [],
		});
		const view = await renderPanel(<SeferPanel {...PROPS} initialSlug="7" />);
		const toggle = await screen.findByRole("button", { name: "מסך מלא" });
		fireEvent.click(toggle);
		const dialog = await screen.findByRole("dialog");
		expect(dialog).toBeTruthy();
		// The panel turns inert while the modal dialog owns interaction (#2786).
		expect(view.container.firstElementChild).toHaveAttribute("inert");
		// Every body sibling is inert too — nothing outside the dialog stays
		// keyboard-reachable (aria-modal alone does not contain Tab).
		for (const sibling of document.body.children) {
			if (sibling !== dialog) expect(sibling).toHaveAttribute("inert");
		}
		expect(dialog).not.toHaveAttribute("inert");
		// The page behind the modal stops scrolling.
		expect(document.body.style.overflow).toBe("hidden");
		fireEvent.keyDown(document, { key: "Escape" });
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(view.container.firstElementChild).not.toHaveAttribute("inert");
		for (const sibling of document.body.children) {
			expect(sibling).not.toHaveAttribute("inert");
		}
		expect(document.body.style.overflow).toBe("");
	});

	it("exits fullscreen without closing the article when the panel becomes inactive", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: mockArticles[0],
			dedicationLines: [],
		});
		const view = await renderPanel(<SeferPanel {...PROPS} initialSlug="7" />);
		fireEvent.click(await screen.findByRole("button", { name: "מסך מלא" }));
		await screen.findByRole("dialog");

		await act(async () =>
			view.rerender(
				<SeferPanel {...PROPS} initialSlug="7" isActive={false} />,
			),
		);

		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(screen.getByRole("heading", { name: "מאמר ראשון" })).toBeTruthy();
	});

	it("carries the cover color into the body-level fullscreen portal", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: mockArticles[0],
			dedicationLines: [],
		});
		await renderPanel(
			<SeferPanel {...PROPS} initialSlug="7" coverColor="#000080" />,
		);
		fireEvent.click(await screen.findByRole("button", { name: "מסך מלא" }));
		const dialog = await screen.findByRole("dialog");
		expect(dialog.style.getPropertyValue("--cover-color")).toBe("#000080");
	});

	it("ignores non-Escape keys and closes on the overlay's own control", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: mockArticles[0],
			dedicationLines: [],
		});
		await renderPanel(<SeferPanel {...PROPS} initialSlug="7" />);
		fireEvent.click(await screen.findByRole("button", { name: "מסך מלא" }));
		await screen.findByRole("dialog");
		fireEvent.keyDown(document, { key: "x" });
		const dialog = screen.getByRole("dialog");
		fireEvent.keyDown(dialog, { key: "x" });
		expect(dialog).toBeTruthy();
		fireEvent.click(
			within(dialog).getByRole("button", { name: "יציאה ממסך מלא" }),
		);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	});

	it("moves focus to the exit control on enter and back to the twin on exit (#2786)", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: mockArticles[0],
			dedicationLines: [],
		});
		await renderPanel(<SeferPanel {...PROPS} initialSlug="7" />);
		const toggle = await screen.findByRole("button", { name: "מסך מלא" });
		fireEvent.click(toggle);
		const dialog = await screen.findByRole("dialog");
		const exit = within(dialog).getByRole("button", {
			name: "יציאה ממסך מלא",
		});
		expect(document.activeElement).toBe(exit);
		fireEvent.click(exit);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		// Exit returns to the same article — the embedded view is still open
		// and focus lands back on its fullscreen command.
		expect(document.activeElement).toBe(
			screen.getByRole("button", { name: "מסך מלא" }),
		);
		expect(screen.getByRole("heading", { name: "מאמר ראשון" })).toBeTruthy();
	});

	it("keeps no duplicate reachable controls while the dialog is open", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: mockArticles[0],
			dedicationLines: [],
		});
		await renderPanel(<SeferPanel {...PROPS} initialSlug="7" />);
		fireEvent.click(await screen.findByRole("button", { name: "מסך מלא" }));
		const dialog = await screen.findByRole("dialog");
		// Exactly one fullscreen command is keyboard-reachable — the embedded
		// twin sits inside the inert panel.
		expect(
			within(dialog).getByRole("button", { name: "יציאה ממסך מלא" }),
		).toBeTruthy();
		expect(
			screen
				.getAllByRole("button", { name: "יציאה ממסך מלא" })
				.filter((el) => !el.closest("[inert]")),
		).toHaveLength(1);
	});

	it("does not clobber a body sibling that was already inert (#2786)", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: mockArticles[0],
			dedicationLines: [],
		});
		const sibling = document.createElement("div");
		sibling.setAttribute("inert", "");
		document.body.appendChild(sibling);
		try {
			await renderPanel(<SeferPanel {...PROPS} initialSlug="7" />);
			fireEvent.click(await screen.findByRole("button", { name: "מסך מלא" }));
			const dialog = await screen.findByRole("dialog");
			expect(sibling).toHaveAttribute("inert");
			fireEvent.click(
				within(dialog).getByRole("button", { name: "יציאה ממסך מלא" }),
			);
			await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
			// The pre-existing inert belongs to someone else — kept, not removed.
			expect(sibling).toHaveAttribute("inert");
		} finally {
			sibling.remove();
		}
	});

	it("opens fullscreen for an article without body content (#2786)", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: { ...mockArticles[0], content: "" },
			dedicationLines: [],
		});
		await renderPanel(<SeferPanel {...PROPS} initialSlug="7" />);
		fireEvent.click(await screen.findByRole("button", { name: "מסך מלא" }));
		const dialog = await screen.findByRole("dialog");
		expect(
			within(dialog).getByRole("heading", { name: "מאמר ראשון" }),
		).toBeTruthy();
		// Closing works even with no body scroller to snapshot.
		fireEvent.click(
			within(dialog).getByRole("button", { name: "יציאה ממסך מלא" }),
		);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	});

	it("mirrors the embedded reading position into fullscreen (#2786)", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: mockArticles[0],
			dedicationLines: [],
		});
		const view = await renderPanelInLeafScrollport(
			<SeferPanel {...PROPS} initialSlug="7" />,
		);
		await screen.findByRole("button", { name: "מסך מלא" });
		const embeddedBody = view.container.querySelector<HTMLElement>(
			".flipbook-page-scrollport",
		);
		if (!embeddedBody) throw new Error("leaf scrollport missing");
		embeddedBody.scrollTop = 120;
		fireEvent.click(screen.getByRole("button", { name: "מסך מלא" }));
		const dialog = await screen.findByRole("dialog");
		expect(
			dialog.querySelector<HTMLElement>("[data-article-scroll-owner]")
				?.scrollTop,
		).toBe(120);
	});

	it("restores the fullscreen reading position back to the embedded body (#2786)", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: mockArticles[0],
			dedicationLines: [],
		});
		const view = await renderPanelInLeafScrollport(
			<SeferPanel {...PROPS} initialSlug="7" />,
		);
		const embeddedBody = view.container.querySelector<HTMLElement>(
			".flipbook-page-scrollport",
		);
		if (!embeddedBody) throw new Error("leaf scrollport missing");
		fireEvent.click(await screen.findByRole("button", { name: "מסך מלא" }));
		const dialog = await screen.findByRole("dialog");
		const dialogBody = dialog.querySelector<HTMLElement>(
			"[data-article-scroll-owner]",
		);
		expect(dialogBody).not.toBeNull();
		// biome-ignore lint/style/noNonNullAssertion: asserted above
		dialogBody!.scrollTop = 88;
		// Escape raised inside the dialog closes it (the document listener is
		// the fallback for focus outside the dialog).
		fireEvent.keyDown(dialog, { key: "Escape" });
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(embeddedBody.scrollTop).toBe(88);
	});

	it("moves exit focus to the visible passage at a deep restored offset", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: mockArticles[0],
			dedicationLines: [],
		});
		const view = await renderPanelInLeafScrollport(
			<SeferPanel {...PROPS} initialSlug="7" />,
		);
		const embeddedBody = view.container.querySelector<HTMLElement>(
			".flipbook-page-scrollport",
		);
		if (!embeddedBody) throw new Error("leaf scrollport missing");
		const rect = (top: number, bottom: number) =>
			({
				top,
				bottom,
				left: 0,
				right: 300,
				width: 300,
				height: bottom - top,
				x: 0,
				y: top,
				toJSON: () => ({}),
			}) as DOMRect;
		jest.spyOn(embeddedBody, "getBoundingClientRect").mockReturnValue(rect(0, 300));
		const embeddedToggle = await screen.findByRole("button", { name: "מסך מלא" });
		fireEvent.click(embeddedToggle);
		const dialog = await screen.findByRole("dialog");
		const dialogBody = dialog.querySelector<HTMLElement>(
			"[data-article-scroll-owner]",
		);
		if (!dialogBody) throw new Error("fullscreen scroll owner missing");
		dialogBody.scrollTop = 88;
		// jsdom does not derive layout from scrollTop. These mocks do, so the
		// assertion fails if exit focus is chosen before the embedded reading
		// position is restored: at scrollTop 0 the toggle is visible and the
		// passage is still below the leaf; after restoring 88px their visibility
		// flips.
		for (const button of embeddedBody.querySelectorAll("button")) {
			jest.spyOn(button, "getBoundingClientRect").mockImplementation(() =>
				rect(20 - embeddedBody.scrollTop, 60 - embeddedBody.scrollTop),
			);
		}
		const passage = embeddedBody.querySelector<HTMLElement>(
			"[data-article-body] p",
		);
		if (!passage) throw new Error("article passage missing");
		jest.spyOn(passage, "getBoundingClientRect").mockImplementation(() =>
			rect(380 - embeddedBody.scrollTop, 420 - embeddedBody.scrollTop),
		);

		fireEvent.click(
			within(dialog).getByRole("button", { name: "יציאה ממסך מלא" }),
		);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

		expect(embeddedBody.scrollTop).toBe(88);
		expect(embeddedToggle).not.toHaveFocus();
		expect(passage).toHaveFocus();
		expect(passage).toHaveAttribute("tabindex", "-1");
	});

	it.each([
		[null, "-1"],
		[0, "0"],
	])(
		"falls back to the leaf scrollport when the article structure is unavailable (tabindex %s)",
		async (initialTabIndex, expectedTabIndex) => {
			mockGetArticleForBook.mockResolvedValue({
				article: mockArticles[0],
				dedicationLines: [],
			});
			const view = await renderPanelInLeafScrollport(
				<SeferPanel {...PROPS} initialSlug="7" />,
			);
			const embeddedBody = view.container.querySelector<HTMLElement>(
				".flipbook-page-scrollport",
			);
			if (!embeddedBody) throw new Error("leaf scrollport missing");
			if (initialTabIndex != null) embeddedBody.tabIndex = initialTabIndex;
			const rect = (top: number, bottom: number) =>
				({
					top,
					bottom,
					left: 0,
					right: 300,
					width: 300,
					height: bottom - top,
					x: 0,
					y: top,
					toJSON: () => ({}),
				}) as DOMRect;
			jest
				.spyOn(embeddedBody, "getBoundingClientRect")
				.mockReturnValue(rect(0, 300));
			const embeddedToggle = await screen.findByRole("button", { name: "מסך מלא" });
			jest
				.spyOn(embeddedToggle, "getBoundingClientRect")
				.mockReturnValue(rect(-80, -40));
			fireEvent.click(embeddedToggle);
			const dialog = await screen.findByRole("dialog");
			jest.spyOn(embeddedToggle, "closest").mockReturnValue(null);

			fireEvent.click(
				within(dialog).getByRole("button", { name: "יציאה ממסך מלא" }),
			);
			await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

			expect(embeddedBody).toHaveFocus();
			expect(embeddedBody).toHaveAttribute("tabindex", expectedTabIndex);
		},
	);

	it("returns to the articles grid from fullscreen, not just out of it (#2786)", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: mockArticles[0],
			dedicationLines: [],
		});
		await renderPanel(<SeferPanel {...PROPS} initialSlug="7" />);
		fireEvent.click(await screen.findByRole("button", { name: "מסך מלא" }));
		const dialog = await screen.findByRole("dialog");
		fireEvent.click(
			within(dialog).getByRole("button", { name: "חזרה למאמרים" }),
		);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		// The grid is back and the article's own card owns focus.
		const card = await screen.findByRole("link", { name: /מאמר ראשון/ });
		await waitFor(() => expect(document.activeElement).toBe(card));
		expect(
			screen.getByRole("tab", { name: "מאמרים" }).getAttribute("aria-selected"),
		).toBe("true");
	});

	it("returns to the articles grid from the embedded view and focuses the card", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: mockArticles[0],
			dedicationLines: [],
		});
		await renderPanel(<SeferPanel {...PROPS} initialSlug="7" />);
		fireEvent.click(
			await screen.findByRole("button", { name: "חזרה למאמרים" }),
		);
		const card = await screen.findByRole("link", { name: /מאמר ראשון/ });
		await waitFor(() => expect(document.activeElement).toBe(card));
		expect(screen.queryByRole("button", { name: "חזרה למאמרים" })).toBeNull();
	});
});

describe("tab keyboard navigation", () => {
	it("supports Home, ignores other keys, and skips no-op moves", async () => {
		await renderPanel(<SeferPanel {...PROPS} />);
		const list = screen.getByRole("tablist");
		fireEvent.keyDown(list, { key: "ArrowLeft" });
		expect(
			screen.getByRole("tab", { name: "מאמרים" }).getAttribute("aria-selected"),
		).toBe("true");
		fireEvent.keyDown(list, { key: "Home" });
		expect(
			screen
				.getByRole("tab", { name: "פירושים" })
				.getAttribute("aria-selected"),
		).toBe("true");
		// A non-navigation key resolves to nothing; ArrowRight on the visually
		// rightmost tab (perushim, index 0) resolves back to the same index.
		fireEvent.keyDown(list, { key: "x" });
		fireEvent.keyDown(list, { key: "ArrowRight" });
		expect(
			screen
				.getByRole("tab", { name: "פירושים" })
				.getAttribute("aria-selected"),
		).toBe("true");
	});
});

describe("stored tab fallback", () => {
	it("falls back to the default tab when sessionStorage throws", async () => {
		const getItem = jest
			.spyOn(Storage.prototype, "getItem")
			.mockImplementation(() => {
				throw new Error("denied");
			});
		try {
			await renderPanel(<SeferPanel {...PROPS} />);
			expect(
				screen
					.getByRole("tab", { name: "פירושים" })
					.getAttribute("aria-selected"),
			).toBe("true");
		} finally {
			getItem.mockRestore();
		}
	});
});

describe("deep article load failures", () => {
	it("reports the failure and falls back to the article list", async () => {
		const error = jest.spyOn(console, "error").mockImplementation(() => {});
		try {
			mockGetArticleForBook.mockRejectedValue(new Error("boom"));
			await renderPanel(<SeferPanel {...PROPS} initialSlug="7" />);
			await screen.findByRole("link", { name: /מאמר ראשון/ });
			expect(error).toHaveBeenCalledWith(
				"Failed to load book article",
				expect.objectContaining({ perekId: 1, articleId: 7 }),
			);
		} finally {
			error.mockRestore();
		}
	});

	it("clears the deep link when the article no longer exists", async () => {
		mockGetArticleForBook.mockResolvedValue(null);
		await renderPanel(<SeferPanel {...PROPS} initialSlug="7" />);
		await screen.findByRole("link", { name: /מאמר ראשון/ });
		expect(screen.queryByRole("button", { name: "חזרה למאמרים" })).toBeNull();
	});
});

describe("modifier clicks", () => {
	it("keeps perush selection buttons from writing history even with modifiers", async () => {
		const push = jest.spyOn(History.prototype, "pushState");
		try {
			await renderPanel(<SeferPanel {...PROPS} />);
			push.mockClear();
			const tag = screen.getByRole("button", { name: 'בחירת רש"י' });
			for (const modifier of [
				"metaKey",
				"ctrlKey",
				"shiftKey",
				"altKey",
			] as const) {
				fireEvent.click(tag, { [modifier]: true });
				await flushAsync();
			}
			expect(screen.queryByText("→ חזרה לפרשנים")).toBeNull();
			expect(push).not.toHaveBeenCalled();
		} finally {
			push.mockRestore();
		}
	});

	it("leaves article card clicks with modifiers to the real anchor", async () => {
		const push = jest.spyOn(History.prototype, "pushState");
		try {
			await renderPanel(<SeferPanel {...PROPS} />);
			fireEvent.click(screen.getByRole("tab", { name: "מאמרים" }));
			push.mockClear();
			const card = document.getElementById("article-7");
			card?.addEventListener("click", (event) => event.preventDefault());
			expect(card).toBeTruthy();
			for (const modifier of [
				"metaKey",
				"ctrlKey",
				"shiftKey",
				"altKey",
			] as const) {
				fireEvent.click(card as HTMLElement, { [modifier]: true });
			}
			expect(screen.queryByRole("button", { name: "חזרה למאמרים" })).toBeNull();
			expect(push).not.toHaveBeenCalled();
		} finally {
			push.mockRestore();
		}
	});
});

describe("commentary empty states", () => {
	it("reports a selection-filtered empty commentary", async () => {
		setSeferPerushSelection("בראשית", [1]);
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>רשי א</p>" }],
		});
		await renderPanel(<SeferPanel {...PROPS} selectedPesukim={new Set([5])} />);
		await screen.findByText("אין פרשנות מן הפרשנים שנבחרו לפסוקים שנבחרו");
	});
});

describe("panel without a perek", () => {
	it("renders pasuk group headers as plain text and navigates without history", async () => {
		const push = jest.spyOn(History.prototype, "pushState");
		try {
			setSeferPerushSelection("בראשית", [1]);
			mockGetPerushNotesBatch.mockResolvedValue({
				1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>x</p>" }],
			});
			await renderPanel(<SeferPanel {...PROPS} perekId={0} />);
			await screen.findByText("פסוק א");
			expect(screen.queryByRole("button", { name: /מעבר לפסוק/ })).toBeNull();

			fireEvent.click(screen.getByRole("button", { name: 'בחירת רש"י' }));
			await flushAsync();
			expect(screen.queryByText("→ חזרה לפרשנים")).toBeNull();
			expect(push).not.toHaveBeenCalled();
		} finally {
			push.mockRestore();
		}
	});
});

describe("commentary batch lifecycle", () => {
	it("ignores a batch rejection that lands after unmount", async () => {
		setSeferPerushSelection("בראשית", [1]);
		let rejectBatch: (error: unknown) => void = () => {};
		mockGetPerushNotesBatch.mockImplementation(
			() =>
				new Promise((_, reject) => {
					rejectBatch = reject;
				}),
		);
		const error = jest.spyOn(console, "error").mockImplementation(() => {});
		try {
			const view = await renderPanel(<SeferPanel {...PROPS} />);
			view.unmount();
			await act(async () => {
				rejectBatch(new Error("late"));
			});
			expect(screen.queryByText(/נכשלה/)).toBeNull();
		} finally {
			error.mockRestore();
		}
	});
});

describe("pending commentary regression", () => {
	it("retains both responses when selection changes before the first batch resolves", async () => {
		let finishFirst!: (
			notes: Record<number, import("../../../src/lib/perushim").PerushNote[]>,
		) => void;
		mockGetPerushNotesBatch
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						finishFirst = resolve;
					}),
			)
			.mockResolvedValueOnce({
				2: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>תגובה שניה</p>" }],
			});
		await renderPanel(<SeferPanel {...PROPS} />);
		fireEvent.click(screen.getByRole("button", { name: 'בחירת רש"י' }));
		fireEvent.click(screen.getByRole("button", { name: "בחירת אבן עזרא" }));
		await flushAsync();
		await act(async () => {
			finishFirst({
				1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>תגובה ראשונה</p>" }],
			});
		});
		expect(await screen.findByText("תגובה ראשונה")).toBeTruthy();
		expect(screen.getByText("תגובה שניה")).toBeTruthy();
		expect(mockGetPerushNotesBatch).toHaveBeenCalledTimes(2);
	});
	it("reloads notes on chapter changes and discards the previous chapter's late response", async () => {
		let finishOld!: (
			notes: Record<number, import("../../../src/lib/perushim").PerushNote[]>,
		) => void;
		setSeferPerushSelection("בראשית", [1]);
		mockGetPerushNotesBatch
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						finishOld = resolve;
					}),
			)
			.mockResolvedValue({
				1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>פרק חדש</p>" }],
			});
		const view = await renderPanel(<SeferPanel {...PROPS} />);
		view.rerender(<SeferPanel {...PROPS} perekId={2} />);
		expect(await screen.findByText("פרק חדש")).toBeTruthy();
		await act(async () => {
			finishOld({
				1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>פרק ישן</p>" }],
			});
		});
		expect(screen.queryByText("פרק ישן")).toBeNull();
	});
	it("opens the full article body when clicking its abstract, including with parent navigation", async () => {
		// The article's own dedication scope reaches the in-book view too
		// (#2731) — the standalone route renders the same lines.
		mockGetArticleForBook.mockResolvedValue({
			article: mockArticles[0],
			dedicationLines: ["מוקדש לבדיקה"],
		});
		const onNavigate = jest.fn();
		await renderPanel(<SeferPanel {...PROPS} onNavigate={onNavigate} />);
		fireEvent.click(screen.getByRole("tab", { name: "מאמרים" }));
		fireEvent.click(screen.getByText("תקציר"));
		expect(await screen.findByText("תוכן")).toBeTruthy();
		expect(await screen.findByText("מוקדש לבדיקה")).toBeTruthy();
		expect(onNavigate).toHaveBeenCalledWith("7", false);
		expect(mockGetArticleForBook).toHaveBeenCalledWith(7);
	});
});

describe("reading metrics", () => {
	it("warns but keeps the article when progress-unit loading fails", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: mockArticles[0],
			dedicationLines: [],
		});
		mockGetArticleProgressUnits.mockRejectedValue(new Error("metric down"));
		const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
		try {
			await renderPanel(<SeferPanel {...PROPS} />);
			fireEvent.click(screen.getByRole("tab", { name: "מאמרים" }));
			fireEvent.click(screen.getByText("תקציר"));
			expect(await screen.findByText("תוכן")).toBeTruthy();
			expect(warn).toHaveBeenCalledWith(
				"Failed to load article reading progress",
				expect.objectContaining({ articleId: 7 }),
			);
		} finally {
			warn.mockRestore();
		}
	});

	it("warns but keeps the commentary when note progress units fail", async () => {
		setSeferPerushSelection("בראשית", [1]);
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>הערה</p>" }],
		});
		mockGetNoteProgressUnitsBatch.mockRejectedValue(new Error("metric down"));
		const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
		try {
			await renderPanel(<SeferPanel {...PROPS} />);
			expect(await screen.findByText("הערה")).toBeTruthy();
			expect(warn).toHaveBeenCalledWith(
				"Failed to load commentary reading progress",
				expect.objectContaining({ perekId: 1 }),
			);
		} finally {
			warn.mockRestore();
		}
	});

	it("shows the stored reading time on the deep perush header", async () => {
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>רשי א</p>" }],
		});
		const { container } = await renderPanel(
			<SeferPanel
				{...PROPS}
				perushim={[
					{
						...RASHI,
						metric: { wordCount: 300, estimatedSeconds: 82 },
					},
					IBN_EZRA,
				]}
				initialSlug={'רש"י'}
			/>,
		);
		await screen.findByText("פסוק א");
		expect(container.querySelector(".deepMetric")?.textContent).toBe(
			"זמן קריאה משוער: 2 דקות",
		);
	});

	it("shows the stored reading time for a single selected perush scope", async () => {
		setSeferPerushSelection("בראשית", [1]);
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>הערה</p>" }],
		});
		const { container } = await renderPanel(
			<SeferPanel
				{...PROPS}
				perushim={[
					{
						...RASHI,
						metric: { wordCount: 300, estimatedSeconds: 82 },
					},
					IBN_EZRA,
				]}
			/>,
		);
		await screen.findByText("הערה");
		expect(container.querySelector(".scopeMetric")?.textContent).toBe(
			"זמן קריאה משוער: 2 דקות",
		);
	});

	it("aggregates the pasuk selection's stored note counts into the scope estimate", async () => {
		setSeferPerushSelection("בראשית", [1]);
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [
				{ pasuk: 1, noteIdx: 0, noteContent: "<p>רשי א</p>" },
				{ pasuk: 2, noteIdx: 0, noteContent: "<p>רשי ב</p>" },
			],
		});
		mockGetNoteProgressUnitsBatch.mockResolvedValue({
			1: [
				{ key: "1:0", wordCount: 100, cumulativeWords: 100 },
				{ key: "2:0", wordCount: 200, cumulativeWords: 300 },
			],
		});
		toggleSeferPasuk(1, 1);
		stubReadingProgressLayout();
		const { container } = await renderPanel(
			<SeferPanel
				{...PROPS}
				perushim={[
					{ ...RASHI, metric: { wordCount: 500, estimatedSeconds: 137 } },
					IBN_EZRA,
				]}
			/>,
		);
		await screen.findByText("רשי א");
		// Whole-perek metric would read "3 דקות"; the selection aggregates
		// pasuk 1's stored 100 words alone → under a minute (#2607).
		expect(container.querySelector(".scopeMetric")?.textContent).toBe(
			"זמן קריאה משוער: פחות מדקה",
		);
	});

	it("scopes the deep perush estimate to the pasuk selection and labels it", async () => {
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [
				{ pasuk: 1, noteIdx: 0, noteContent: "<p>רשי א</p>" },
				{ pasuk: 2, noteIdx: 0, noteContent: "<p>רשי ב</p>" },
			],
		});
		mockGetNoteProgressUnitsBatch.mockResolvedValue({
			1: [
				{ key: "1:0", wordCount: 100, cumulativeWords: 100 },
				{ key: "2:0", wordCount: 300, cumulativeWords: 400 },
			],
		});
		toggleSeferPasuk(1, 2);
		stubReadingProgressLayout();
		const { container } = await renderPanel(
			<SeferPanel
				{...PROPS}
				perushim={[
					{ ...RASHI, metric: { wordCount: 500, estimatedSeconds: 137 } },
					IBN_EZRA,
				]}
				initialSlug={'רש"י'}
			/>,
		);
		await screen.findByText("רשי ב");
		expect(container.querySelector(".deepScope")?.textContent).toBe(
			"מסוננים: 1 פסוקים",
		);
		// 300 stored words over the selected pasuk → "2 דקות", not the
		// whole-perek "3 דקות" (#2607).
		expect(container.querySelector(".deepMetric")?.textContent).toBe(
			"זמן קריאה משוער: 2 דקות",
		);
	});

	it("aggregates each shown perush's own selection-scoped estimate", async () => {
		setSeferPerushSelection("בראשית", [1, 2]);
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [
				{ pasuk: 1, noteIdx: 0, noteContent: "<p>א</p>" },
				{ pasuk: 2, noteIdx: 0, noteContent: "<p>ב</p>" },
			],
			2: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>ג</p>" }],
		});
		mockGetNoteProgressUnitsBatch.mockResolvedValue({
			1: [
				{ key: "1:0", wordCount: 100, cumulativeWords: 100 },
				{ key: "2:0", wordCount: 200, cumulativeWords: 300 },
			],
			2: [{ key: "1:0", wordCount: 220, cumulativeWords: 220 }],
		});
		const metric = { wordCount: 500, estimatedSeconds: 137 };
		toggleSeferPasuk(1, 1);
		stubReadingProgressLayout();
		const { container } = await renderPanel(
			<SeferPanel
				{...PROPS}
				perushim={[
					{ ...RASHI, metric },
					{ ...IBN_EZRA, metric },
				]}
			/>,
		);
		await screen.findByText("א");
		const badges = container.querySelectorAll(".commentaryPerushMetric");
		// רש"י keeps only pasuk 1's 100 words → פחות מדקה; אבן עזרא's 220
		// → דקה. The shared 500-word metric ("3 דקות") must not leak in.
		expect(badges).toHaveLength(2);
		expect(badges[0].textContent).toBe("זמן קריאה משוער: פחות מדקה");
		expect(badges[1].textContent).toBe("זמן קריאה משוער: דקה");
	});

	it("omits the scope estimate while the selection's note counts are unknown", async () => {
		setSeferPerushSelection("בראשית", [1]);
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>הערה</p>" }],
		});
		// Default note-units {} leaves no stored row for the rendered note —
		// a partial estimate must never present as the selection's count.
		toggleSeferPasuk(1, 1);
		const { container } = await renderPanel(
			<SeferPanel
				{...PROPS}
				perushim={[
					{ ...RASHI, metric: { wordCount: 300, estimatedSeconds: 82 } },
					IBN_EZRA,
				]}
			/>,
		);
		await screen.findByText("הערה");
		expect(container.querySelector(".scopeMetric")).toBeNull();
	});

	it("shows stored reading times beside perush names and article cards", async () => {
		setSeferPerushSelection("בראשית", [1, 2]);
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>א</p>" }],
			2: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>ב</p>" }],
		});
		const metric = { wordCount: 300, estimatedSeconds: 82 };
		const { container } = await renderPanel(
			<SeferPanel
				{...PROPS}
				perushim={[
					{ ...RASHI, metric },
					{ ...IBN_EZRA, metric },
				]}
				articles={[{ ...mockArticles[0], metric }]}
			/>,
		);
		await screen.findByText("א");
		// Two commentary perush-name badges (displayPerushim.length > 1)
		// plus the article card badge mounted on the dormant tab.
		expect(container.querySelectorAll(".commentaryPerushMetric")).toHaveLength(
			2,
		);
		expect(container.querySelector(".articleCardMetric")?.textContent).toBe(
			"זמן קריאה משוער: 2 דקות",
		);
	});

	it("drops article progress units that resolve after unmount", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: mockArticles[0],
			dedicationLines: [],
		});
		let finishUnits!: (units: never[]) => void;
		mockGetArticleProgressUnits.mockImplementation(
			() =>
				new Promise((resolve) => {
					finishUnits = resolve;
				}),
		);
		const view = await renderPanel(<SeferPanel {...PROPS} initialSlug="7" />);
		await screen.findByText("חזרה למאמרים");
		view.unmount();
		await act(async () => {
			finishUnits([]);
		});
	});

	it("ignores note-unit results that land after the chapter changes", async () => {
		setSeferPerushSelection("בראשית", [1]);
		let finishOldUnits!: (batch: Record<number, never[]>) => void;
		mockGetNoteProgressUnitsBatch
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						finishOldUnits = resolve;
					}),
			)
			.mockResolvedValue({});
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>הערה</p>" }],
		});
		const view = await renderPanel(<SeferPanel {...PROPS} />);
		view.rerender(<SeferPanel {...PROPS} perekId={2} />);
		await flushAsync();
		// The stale perek-1 units resolve after the generation rolled — they
		// must be dropped, not merged into perek 2's state.
		await act(async () => {
			finishOldUnits({ 1: [] });
		});
	});

	it("ignores a note-unit rejection that lands after the chapter changes", async () => {
		setSeferPerushSelection("בראשית", [1]);
		let failOldUnits!: (error: unknown) => void;
		mockGetNoteProgressUnitsBatch
			.mockImplementationOnce(
				() =>
					new Promise((_, reject) => {
						failOldUnits = reject;
					}),
			)
			.mockResolvedValue({});
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>הערה</p>" }],
		});
		const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
		try {
			const view = await renderPanel(<SeferPanel {...PROPS} />);
			view.rerender(<SeferPanel {...PROPS} perekId={2} />);
			await flushAsync();
			await act(async () => {
				failOldUnits(new Error("late metric failure"));
			});
			expect(warn).not.toHaveBeenCalledWith(
				"Failed to load commentary reading progress",
				expect.anything(),
			);
		} finally {
			warn.mockRestore();
		}
	});

	it("weights the commentary progress bar by rendered stored notes", async () => {
		setSeferPerushSelection("בראשית", [1]);
		mockGetPerushNotesBatch.mockResolvedValue({
			1: [{ pasuk: 1, noteIdx: 0, noteContent: "<p>הערה</p>" }],
		});
		mockGetNoteProgressUnitsBatch.mockResolvedValue({
			1: [
				{ key: "1:0", wordCount: 5, cumulativeWords: 5 },
				{ key: "9:9", wordCount: 5, cumulativeWords: 10 },
			],
		});
		// The progress component measures rendered units via DOM layout APIs.
		stubReadingProgressLayout();
		const { container } = await renderPanel(<SeferPanel {...PROPS} />);
		expect(await screen.findByText("הערה")).toBeTruthy();
		// Only the rendered note contributes: unit 9:9 is filtered out, so
		// the bar still mounts with the single rendered unit's weight.
		const bar = container.querySelector('[role="progressbar"]');
		expect(bar).not.toBeNull();
		expect(mockGetNoteProgressUnitsBatch).toHaveBeenCalledWith(1, [1]);
	});
});

describe("לקריאה נוספת recommendations (#3752)", () => {
	const furtherArticle: Article = {
		id: 42,
		perekId: 5,
		authorId: 20,
		name: "מאמר מפרק אחר",
		abstract: "<p>תקציר נוסף</p>",
		content: "<p>תוכן</p>",
		priority: 2,
		authorName: "הרב דוגמה",
		authorImageUrl: "https://example.com/2.jpg",
	};

	const switchToArticlesTab = async () => {
		fireEvent.click(screen.getByRole("tab", { name: "מאמרים" }));
		await flushAsync();
	};

	it("renders the recommendation group below the primary article list", async () => {
		await renderPanel(
			<SeferPanel {...PROPS} furtherArticles={[furtherArticle]} />,
		);
		await switchToArticlesTab();

		const heading = screen.getByRole("heading", { name: "לקריאה נוספת" });
		const primaryCard = document.getElementById("article-7");
		const furtherCard = document.getElementById("article-42");
		expect(primaryCard).not.toBeNull();
		expect(furtherCard).not.toBeNull();
		// The recommendation follows the perek's own cards in document order.
		expect(
			// biome-ignore lint/style/noNonNullAssertion: asserted above
			primaryCard!.compareDocumentPosition(furtherCard!) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		// Cards route standalone navigation through the article's OWN primary
		// perek — the recommendation lives on a different chapter (#3752).
		expect(furtherCard?.getAttribute("href")).toBe("/929/5/42");
		expect(primaryCard?.getAttribute("href")).toBe("/929/1/7");
		// Heading and cards share one labelled group region.
		expect(heading.closest("section")?.contains(furtherCard)).toBe(true);
	});

	it("hides the group when the perek has no recommendations", async () => {
		await renderPanel(<SeferPanel {...PROPS} />);
		await switchToArticlesTab();

		expect(screen.queryByRole("heading", { name: "לקריאה נוספת" })).toBeNull();
	});

	it("shows recommendations even when the perek has no articles of its own", async () => {
		await renderPanel(
			<SeferPanel
				{...PROPS}
				articles={[]}
				furtherArticles={[furtherArticle]}
			/>,
		);
		await switchToArticlesTab();

		expect(screen.getByText("אין מאמרים לפרק זה")).toBeTruthy();
		expect(screen.getByRole("heading", { name: "לקריאה נוספת" })).toBeTruthy();
		expect(document.getElementById("article-42")).not.toBeNull();
	});

	it("opens a recommendation embedded and returns to the grid", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: furtherArticle,
			dedicationLines: [],
		});
		await renderPanel(
			<SeferPanel {...PROPS} furtherArticles={[furtherArticle]} />,
		);
		await switchToArticlesTab();

		fireEvent.click(document.getElementById("article-42") as HTMLElement);
		await screen.findByRole("button", { name: "חזרה למאמרים" });
		expect(mockGetArticleForBook).toHaveBeenCalledWith(42);
		expect(screen.getByRole("heading", { name: "מאמר מפרק אחר" })).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: "חזרה למאמרים" }));
		// Back lands on this panel's grid — recommendations still there.
		expect(screen.getByRole("heading", { name: "לקריאה נוספת" })).toBeTruthy();
		expect(document.getElementById("article-42")).not.toBeNull();
	});

	it("resolves a deep-linked recommendation slug through the further list", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: furtherArticle,
			dedicationLines: [],
		});
		await renderPanel(
			<SeferPanel
				{...PROPS}
				furtherArticles={[furtherArticle]}
				initialSlug="42"
			/>,
		);
		await screen.findByRole("button", { name: "חזרה למאמרים" });
		expect(mockGetArticleForBook).toHaveBeenCalledWith(42);
		expect(
			screen.getByRole("tab", { name: "מאמרים" }).getAttribute("aria-selected"),
		).toBe("true");
	});

	it("keeps the viewed perek in the book route when a recommendation opens", async () => {
		mockGetArticleForBook.mockResolvedValue({
			article: furtherArticle,
			dedicationLines: [],
		});
		const onNavigate = jest.fn();
		await renderPanel(
			<SeferPanel
				{...PROPS}
				furtherArticles={[furtherArticle]}
				onNavigate={onNavigate}
			/>,
		);
		await switchToArticlesTab();
		fireEvent.click(document.getElementById("article-42") as HTMLElement);
		await screen.findByRole("button", { name: "חזרה למאמרים" });
		// The parent navigation owns the URL and marks the selection as
		// לקריאה נוספת, so the route keeps the browsed perek (not the
		// article's primary perek) — returning lands on chapter 1.
		expect(onNavigate).toHaveBeenCalledWith("42", true);
	});
});

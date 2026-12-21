/**
 * @jest-environment jsdom
 */
import { act, fireEvent, render, screen } from "@testing-library/react";

jest.mock("next/link", () => ({
	__esModule: true,
	default: ({
		children,
		href,
		...rest
	}: {
		children: React.ReactNode;
		href: string;
	}) => (
		<a href={href} {...rest}>
			{children}
		</a>
	),
}));

import { SearchExperience } from "@/app/search/components/SearchExperience";
import type { SearchResponse, SearchResultType } from "@/lib/search/types";

const RESULTS: SearchResponse = {
	query: "את",
	types: ["perek", "pasuk", "perush", "author", "article", "tanahpedia"],
	results: [
		{
			type: "perek",
			title: "בראשית א",
			snippetHtml: "<mark>את</mark> השמים",
			href: "/929/1",
			score: 90,
		},
	],
	counts: { perek: 1 },
	availability: [],
};

const ALL_TYPES: SearchResultType[] = [
	"perek",
	"pasuk",
	"perush",
	"author",
	"article",
	"tanahpedia",
];

/** Two perek results (one without a snippet) plus an availability notice. */
const TWO_RESULTS: SearchResponse = {
	...RESULTS,
	results: [
		...RESULTS.results,
		{
			type: "perek",
			title: "בראשית ב",
			snippetHtml: null,
			href: "/929/2",
			score: 80,
		},
	],
	counts: { perek: 2 },
	availability: ["חיפוש הפירושים אינו זמין כרגע"],
};

const realFetch = global.fetch;
const mockFetch = jest.fn();

const realPushState = window.history.pushState.bind(window.history);

/** Simulate an external history traversal landing on `url`. */
function popTo(url: string) {
	realPushState(window.history.state, "", url);
	window.dispatchEvent(new Event("popstate"));
}

function renderSearch(
	props: Partial<Parameters<typeof SearchExperience>[0]> = {},
) {
	const query = props.initialQuery ?? "";
	const url = query ? `/search?q=${encodeURIComponent(query)}` : "/search";
	window.history.replaceState(window.history.state, "", url);
	return render(
		<SearchExperience
			initialQuery={query}
			initialTypes={ALL_TYPES}
			initialResults={null}
			{...props}
		/>,
	);
}

async function settle() {
	await act(async () => {
		jest.advanceTimersByTime(350);
	});
}

async function expectFetchWarning(
	message: string,
	action: () => Promise<void>,
) {
	const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
	try {
		await action();
		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn).toHaveBeenCalledWith("[search] fetch failed:", message);
	} finally {
		warn.mockRestore();
	}
}

describe("SearchExperience", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		jest.useFakeTimers();
		mockFetch.mockResolvedValue({
			ok: true,
			json: async () => RESULTS,
		});
		global.fetch = mockFetch;
	});

	afterEach(() => {
		jest.useRealTimers();
		global.fetch = realFetch;
	});

	it("shows result skeletons while the first fetch is pending", async () => {
		mockFetch.mockReturnValue(new Promise(() => {}));
		const { container } = renderSearch({ initialQuery: "את" });
		await act(async () => {});
		expect(screen.getByRole("status")).toHaveTextContent("מחפש...");
		expect(
			container.querySelectorAll("[data-skeleton]").length,
		).toBeGreaterThan(0);
	});

	it("renders the SSR results on first paint", () => {
		renderSearch({
			initialQuery: "את",
			initialResults: RESULTS,
		});
		expect(screen.getByRole("link", { name: /בראשית א/ })).toHaveAttribute(
			"href",
			"/929/1",
		);
		expect(mockFetch).not.toHaveBeenCalled();
	});

	it("renders article estimate badges only for a known non-empty metric", () => {
		renderSearch({
			initialQuery: "בראשית",
			initialResults: {
				...RESULTS,
				results: [
					{
						type: "article",
						title: "מאמר ראשון - הרב לוי",
						snippetHtml: "תקציר <mark>בראשית</mark>",
						href: "/929/1/42?q=%D7%91%D7%A8%D7%90%D7%A9%D7%99%D7%AA",
						score: 100,
						metric: { wordCount: 225, estimatedSeconds: 61 },
					},
					{
						type: "article",
						title: "מאמר ריק - הרב לוי",
						snippetHtml: null,
						href: "/929/1/43?q=%D7%91%D7%A8%D7%90%D7%A9%D7%99%D7%AA",
						score: 90,
						metric: { wordCount: 0, estimatedSeconds: 0 },
					},
					{
						type: "article",
						title: "מאמר ללא מדד - הרב לוי",
						snippetHtml: null,
						href: "/929/1/44?q=%D7%91%D7%A8%D7%90%D7%A9%D7%99%D7%AA",
						score: 80,
						metric: null,
					},
				],
				counts: { article: 3 },
			},
		});
		expect(screen.getByText("זמן קריאה משוער: 2 דקות")).toBeInTheDocument();
		expect(screen.getAllByText(/זמן קריאה משוער/)).toHaveLength(1);
		expect(screen.getByRole("link", { name: /מאמר ריק/ })).toBeInTheDocument();
		expect(
			screen.getByRole("link", { name: /מאמר ללא מדד/ }),
		).toBeInTheDocument();
	});

	it("debounces typing into a settled history entry and fetches results", async () => {
		renderSearch();
		const input = screen.getByRole("searchbox", { name: "מונח חיפוש" });
		fireEvent.change(input, { target: { value: "את" } });
		// Before the debounce, nothing is fetched and the URL is untouched.
		expect(mockFetch).not.toHaveBeenCalled();
		expect(window.location.search).toBe("");
		await settle();
		expect(window.location.search).toBe("?q=%D7%90%D7%AA");
		await act(async () => {});
		expect(mockFetch).toHaveBeenCalledWith(
			expect.stringContaining("/api/search?q="),
			expect.anything(),
		);
		expect(
			await screen.findByRole("link", { name: /בראשית א/ }),
		).toBeInTheDocument();
	});

	it("writes native search entries without cloning router-owned history state", async () => {
		const pushState = jest.spyOn(window.history, "pushState");
		try {
			renderSearch();
			fireEvent.change(screen.getByRole("searchbox", { name: "מונח חיפוש" }), {
				target: { value: "את" },
			});
			await settle();
			expect(pushState).toHaveBeenCalledWith(
				null,
				"",
				"/search?q=%D7%90%D7%AA",
			);
		} finally {
			pushState.mockRestore();
		}
	});

	it("boots from the restored browser URL when the RSC payload is older", async () => {
		window.history.replaceState(
			window.history.state,
			"",
			"/search?q=%D7%91%D7%A8%D7%90%D7%A9%D7%99%D7%AA",
		);
		render(
			<SearchExperience
				initialQuery=""
				initialTypes={ALL_TYPES}
				initialResults={null}
			/>,
		);
		expect(screen.getByRole("searchbox", { name: "מונח חיפוש" })).toHaveValue(
			"בראשית",
		);
		await settle();
		expect(window.location.search).toBe(
			"?q=%D7%91%D7%A8%D7%90%D7%A9%D7%99%D7%AA",
		);
		expect(mockFetch).toHaveBeenCalledWith(
			expect.stringContaining("/api/search?q="),
			expect.anything(),
		);
	});

	it("restores the previous query and cached results on Back", async () => {
		renderSearch();
		const input = screen.getByRole("searchbox", { name: "מונח חיפוש" });
		fireEvent.change(input, { target: { value: "את" } });
		await settle();
		await act(async () => {});
		fireEvent.change(input, { target: { value: "אתה" } });
		await settle();
		await act(async () => {});
		expect(window.location.search).toContain("D7%94");
		expect(mockFetch).toHaveBeenCalledTimes(2);
		// A Back navigation lands on the earlier entry: the URL reverts and a
		// popstate notifies the component to adopt it.
		await act(async () => {
			popTo("/search?q=%D7%90%D7%AA");
		});
		expect((input as HTMLInputElement).value).toBe("את");
		// Results come back from the client cache without a refetch.
		expect(mockFetch).toHaveBeenCalledTimes(2);
		expect(
			await screen.findByRole("link", { name: /בראשית א/ }),
		).toBeInTheDocument();
	});

	it("keeps every filter selected when the restored type parameter is empty", () => {
		window.history.replaceState(
			window.history.state,
			"",
			"/search?q=%D7%90%D7%AA&type=",
		);
		render(
			<SearchExperience
				initialQuery="את"
				initialTypes={ALL_TYPES}
				initialResults={RESULTS}
			/>,
		);
		for (const label of [
			"פרקים",
			"פסוקים",
			"פירושים",
			"רבנים",
			"מאמרים",
			"תנכפדיה",
		]) {
			expect(screen.getByRole("checkbox", { name: label })).toBeChecked();
		}
		expect(screen.getByRole("link", { name: /בראשית א/ })).toBeInTheDocument();
		expect(mockFetch).not.toHaveBeenCalled();
	});

	it("does not push a duplicate entry for an equivalent blank type URL", async () => {
		const pushState = jest.spyOn(window.history, "pushState");
		try {
			window.history.replaceState(
				window.history.state,
				"",
				"/search?q=%D7%90%D7%AA&type=",
			);
			render(
				<SearchExperience
					initialQuery="את"
					initialTypes={ALL_TYPES}
					initialResults={RESULTS}
				/>,
			);
			await settle();
			expect(pushState).not.toHaveBeenCalled();
			expect(window.location.search).toBe("?q=%D7%90%D7%AA&type=");
		} finally {
			pushState.mockRestore();
		}
	});

	it("adds a type filter to the URL and the API call when toggled", async () => {
		renderSearch();
		const input = screen.getByRole("searchbox", { name: "מונח חיפוש" });
		fireEvent.change(input, { target: { value: "את" } });
		await settle();
		await act(async () => {});
		fireEvent.click(screen.getByRole("checkbox", { name: "פסוקים" }));
		await act(async () => {});
		expect(window.location.search).toContain("type=");
		expect(mockFetch).toHaveBeenLastCalledWith(
			expect.stringContaining("type="),
			expect.anything(),
		);
	});

	it("renders the tanahpedia filter chip and a grouped result", () => {
		renderSearch({
			initialQuery: "משה",
			initialResults: {
				...RESULTS,
				results: [
					{
						type: "tanahpedia",
						title: "משה רבנו",
						snippetHtml: "<mark>משה</mark> רבנו",
						href: `/pedia/${encodeURIComponent("משה-רבנו")}`,
						score: 220,
					},
				],
				counts: { tanahpedia: 1 },
			},
		});
		expect(screen.getByRole("checkbox", { name: "תנכפדיה" })).toBeChecked();
		expect(
			screen.getByRole("heading", { name: /תנכפדיה/ }),
		).toBeInTheDocument();
		expect(screen.getByRole("link", { name: /משה רבנו/ })).toHaveAttribute(
			"href",
			`/pedia/${encodeURIComponent("משה-רבנו")}`,
		);
	});

	it("does not fetch an overlong settled query", async () => {
		renderSearch();
		const input = screen.getByRole("searchbox", { name: "מונח חיפוש" });
		fireEvent.change(input, { target: { value: "א".repeat(257) } });
		await settle();
		await act(async () => {});
		expect(mockFetch).not.toHaveBeenCalled();
		expect(screen.getByRole("status")).toHaveTextContent(
			"מונח החיפוש ארוך מדי",
		);
	});

	it("shows the error state when the fetch fails", async () => {
		await expectFetchWarning("search failed: 500", async () => {
			mockFetch.mockResolvedValue({ ok: false, status: 500 });
			renderSearch();
			fireEvent.change(screen.getByRole("searchbox", { name: "מונח חיפוש" }), {
				target: { value: "את" },
			});
			await settle();
			await act(async () => {});
			expect(screen.getByRole("status")).toHaveTextContent("שגיאה בחיפוש");
		});
	});

	it("retries the same query when resubmitted after a failure", async () => {
		await expectFetchWarning("search failed: 500", async () => {
			mockFetch
				.mockResolvedValueOnce({ ok: false, status: 500 })
				.mockResolvedValue({ ok: true, json: async () => RESULTS });
			renderSearch();
			const input = screen.getByRole("searchbox", { name: "מונח חיפוש" });
			fireEvent.change(input, { target: { value: "את" } });
			await settle();
			await act(async () => {});
			expect(screen.getByRole("status")).toHaveTextContent("שגיאה בחיפוש");
			expect(mockFetch).toHaveBeenCalledTimes(1);
			// The URL already holds the failed query, so settle() alone cannot
			// trigger a refetch — resubmitting must bump the retry trigger.
			fireEvent.submit(input.closest("form") as HTMLFormElement);
			await act(async () => {});
			expect(mockFetch).toHaveBeenCalledTimes(2);
			expect(
				await screen.findByRole("link", { name: /בראשית א/ }),
			).toBeInTheDocument();
		});
	});

	it("moves focus through results with arrow keys and back to the input", async () => {
		renderSearch({ initialQuery: "את", initialResults: RESULTS });
		const input = screen.getByRole("searchbox", { name: "מונח חיפוש" });
		input.focus();
		fireEvent.keyDown(input, { key: "ArrowDown" });
		const link = screen.getByRole("link", { name: /בראשית א/ });
		expect(link).toHaveFocus();
		fireEvent.keyDown(link, { key: "ArrowUp" });
		expect(input).toHaveFocus();
	});

	it("clears the query and the URL with Escape in the input", async () => {
		renderSearch();
		const input = screen.getByRole("searchbox", { name: "מונח חיפוש" });
		fireEvent.change(input, { target: { value: "את" } });
		await settle();
		expect(window.location.search).toBe("?q=%D7%90%D7%AA");
		fireEvent.keyDown(input, { key: "Escape" });
		await act(async () => {});
		expect((input as HTMLInputElement).value).toBe("");
		expect(window.location.search).toBe("");
	});

	it("settles immediately on submit, and a redundant submit is a no-op", async () => {
		renderSearch();
		const input = screen.getByRole("searchbox", { name: "מונח חיפוש" });
		fireEvent.change(input, { target: { value: "את" } });
		fireEvent.submit(input.closest("form") as HTMLFormElement);
		expect(window.location.search).toBe("?q=%D7%90%D7%AA");
		await act(async () => {});
		expect(mockFetch).toHaveBeenCalledTimes(1);
		// Same state again: the URL is already canonical, so settle returns
		// early and no second fetch is issued.
		fireEvent.submit(input.closest("form") as HTMLFormElement);
		await act(async () => {});
		expect(mockFetch).toHaveBeenCalledTimes(1);
	});

	it("restores the unfiltered canonical URL when a filter is re-checked", async () => {
		renderSearch();
		const input = screen.getByRole("searchbox", { name: "מונח חיפוש" });
		fireEvent.change(input, { target: { value: "את" } });
		await settle();
		await act(async () => {});
		const box = screen.getByRole("checkbox", { name: "פסוקים" });
		fireEvent.click(box);
		await act(async () => {});
		expect(window.location.search).toContain("type=");
		fireEvent.click(box);
		await act(async () => {});
		expect(window.location.search).toBe("?q=%D7%90%D7%AA");
	});

	it("adopts the filter carried by a restored URL on Back", async () => {
		renderSearch({ initialQuery: "את", initialResults: RESULTS });
		await act(async () => {
			popTo("/search?q=%D7%90%D7%AA&type=perek");
		});
		expect(screen.getByRole("checkbox", { name: "פרקים" })).toBeChecked();
		expect(screen.getByRole("checkbox", { name: "פסוקים" })).not.toBeChecked();
	});

	it("disables the last remaining filter instead of selecting all", async () => {
		renderSearch({ initialQuery: "את", initialResults: RESULTS });
		await act(async () => {
			popTo("/search?q=%D7%90%D7%AA&type=perek");
		});
		const perekBox = screen.getByRole("checkbox", { name: "פרקים" });
		expect(perekBox).toBeChecked();
		expect(perekBox).toBeDisabled();
		// Clicking the disabled chip cannot produce an unrepresentable
		// "zero types" URL that would parse back as all types.
		fireEvent.click(perekBox);
		await act(async () => {});
		expect(perekBox).toBeChecked();
		expect(screen.getByRole("checkbox", { name: "פסוקים" })).not.toBeChecked();
		expect(window.location.search).toContain("type=perek");
	});

	it("ignores ArrowDown when there are no result links", () => {
		renderSearch();
		const input = screen.getByRole("searchbox", { name: "מונח חיפוש" });
		input.focus();
		fireEvent.keyDown(input, { key: "ArrowDown" });
		expect(input).toHaveFocus();
	});

	it("ignores Escape in an empty input", () => {
		renderSearch();
		const input = screen.getByRole("searchbox", { name: "מונח חיפוש" });
		input.focus();
		fireEvent.keyDown(input, { key: "Escape" });
		expect((input as HTMLInputElement).value).toBe("");
		expect(window.location.search).toBe("");
	});

	it("cycles focus between result links and back to the input", () => {
		renderSearch({ initialQuery: "את", initialResults: TWO_RESULTS });
		const input = screen.getByRole("searchbox", { name: "מונח חיפוש" });
		input.focus();
		fireEvent.keyDown(input, { key: "ArrowDown" });
		const first = screen.getByRole("link", { name: /בראשית א/ });
		const second = screen.getByRole("link", { name: "בראשית ב" });
		expect(first).toHaveFocus();
		fireEvent.keyDown(first, { key: "ArrowDown" });
		expect(second).toHaveFocus();
		fireEvent.keyDown(second, { key: "ArrowUp" });
		expect(first).toHaveFocus();
		fireEvent.keyDown(first, { key: "Escape" });
		expect(input).toHaveFocus();
	});

	it("renders availability notices and results without snippets", () => {
		renderSearch({ initialQuery: "את", initialResults: TWO_RESULTS });
		expect(
			screen.getByText("חיפוש הפירושים אינו זמין כרגע"),
		).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "בראשית ב" })).toBeInTheDocument();
	});

	it("drops the response of a fetch aborted by a newer settled state", async () => {
		// The first fetch hangs until its AbortSignal fires.
		mockFetch.mockImplementationOnce(
			(_url: string, init?: { signal?: AbortSignal }) =>
				new Promise((_resolve, reject) => {
					init?.signal?.addEventListener("abort", () =>
						reject(new Error("aborted")),
					);
				}),
		);
		renderSearch();
		const input = screen.getByRole("searchbox", { name: "מונח חיפוש" });
		fireEvent.change(input, { target: { value: "את" } });
		await settle();
		fireEvent.change(input, { target: { value: "אתה" } });
		await settle();
		await act(async () => {});
		// No error state from the abandoned fetch; the newer response wins.
		expect(screen.getByRole("status")).not.toHaveTextContent("שגיאה");
		expect(
			await screen.findByRole("link", { name: /בראשית א/ }),
		).toBeInTheDocument();
	});

	it("shows a pasuk preview on hover over a perush result link", async () => {
		mockFetch.mockImplementation(async (input) => {
			const url = String(input);
			if (url.startsWith("/api/tanah/pasuk/")) {
				return {
					ok: true,
					json: async () => ({
						reference: 'רשי בראשית א ג',
						text: "וַיִּקְרָא",
						noteHtml: "<p>הערת רשי</p>",
					}),
				} as Response;
			}
			return { ok: true, json: async () => RESULTS } as Response;
		});
		renderSearch({
			initialQuery: "את",
			initialResults: {
				...RESULTS,
				results: [
					{
						type: "perush",
						title: 'רש"י בראשית א ג',
						snippetHtml: "<mark>את</mark>",
						href: `/929/1/${encodeURIComponent('רש"י')}?pasuk=3&note=0&q=${encodeURIComponent("את")}`,
						score: 70,
					},
				],
				counts: { perush: 1 },
			},
		});
		fireEvent.mouseEnter(
			screen.getByRole("link", { name: /רש"י בראשית א ג/ }),
		);
		await act(async () => {});
		expect(mockFetch).toHaveBeenCalledWith(
			`/api/tanah/pasuk/1/3?perush=${encodeURIComponent('רש"י')}&note=0`,
		);
		expect(screen.getByRole("tooltip")).toHaveTextContent("הערת רשי");
	});

	it("shows the error state for a non-Error rejection", async () => {
		await expectFetchWarning("plain failure", async () => {
			mockFetch.mockRejectedValue("plain failure");
			renderSearch();
			fireEvent.change(screen.getByRole("searchbox", { name: "מונח חיפוש" }), {
				target: { value: "את" },
			});
			await settle();
			await act(async () => {});
			expect(screen.getByRole("status")).toHaveTextContent("שגיאה בחיפוש");
		});
	});

	it("evicts the oldest cached response past the cache cap", async () => {
		renderSearch();
		const input = screen.getByRole("searchbox", { name: "מונח חיפוש" });
		// Sequential settled states are the point: each fills one cache slot.
		for (let i = 0; i < 31; i++) {
			fireEvent.change(input, { target: { value: `q${i}` } });
			await settle();
			await act(async () => {});
		}
		expect(mockFetch).toHaveBeenCalledTimes(31);
		// q0 was evicted — going Back to it must refetch instead of hitting
		// the cache.
		await act(async () => {
			popTo("/search?q=q0");
		});
		expect(mockFetch).toHaveBeenCalledTimes(32);
	});

	it("adopts an overlong fresh SSR query without fetching", async () => {
		const { rerender } = renderSearch({
			initialQuery: "את",
			initialResults: RESULTS,
		});
		mockFetch.mockClear();
		rerender(
			<SearchExperience
				initialQuery={"א".repeat(257)}
				initialTypes={ALL_TYPES}
				initialResults={null}
			/>,
		);
		await act(async () => {});
		expect(mockFetch).not.toHaveBeenCalled();
		expect(screen.getByRole("status")).toHaveTextContent(
			"מונח החיפוש ארוך מדי",
		);
	});

	it("adopts a fresh SSR payload when the page props change", async () => {
		const { rerender } = renderSearch({
			initialQuery: "את",
			initialResults: RESULTS,
		});
		const input = screen.getByRole("searchbox", { name: "מונח חיפוש" });
		rerender(
			<SearchExperience
				initialQuery="זזז"
				initialTypes={ALL_TYPES}
				initialResults={null}
				initialError
			/>,
		);
		expect((input as HTMLInputElement).value).toBe("זזז");
		expect(screen.getByRole("status")).toHaveTextContent("שגיאה בחיפוש");
		rerender(
			<SearchExperience
				initialQuery=""
				initialTypes={ALL_TYPES}
				initialResults={null}
			/>,
		);
		expect((input as HTMLInputElement).value).toBe("");
	});
});

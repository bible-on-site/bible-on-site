/**
 * @jest-environment jsdom
 */

jest.mock("next/link", () => ({
	__esModule: true,
	default: ({
		children,
		href,
		onClick,
		...props
	}: React.ComponentProps<"a"> & { children: React.ReactNode; href: string }) => (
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

import { act, fireEvent, render, screen } from "@testing-library/react";
import { QaWidget } from "../../../src/app/929/[number]/components/QaWidget";

const okResponse = {
	answers: [
		{
			text: "תשובה ראשונה",
			confidence: 0.85,
			source: {
				type: "perush",
				name: 'רש"י',
				author: 'רש"י',
				perekId: 5,
				perushSlug: 'רש"י',
				pasuk: 3,
				noteIdx: 1,
			},
		},
		{
			text: "תשובה שנייה",
			confidence: 0.5,
			source: {
				type: "article",
				name: "מאמר לדוגמא",
				author: "הרב כהן",
				perekId: 7,
				articleId: 42,
			},
		},
	],
	noAnswer: false,
};

function mockFetchJson(body: unknown, status = 200) {
	(global.fetch as jest.Mock).mockResolvedValue({
		ok: status >= 200 && status < 300,
		status,
		json: async () => body,
	});
}

function fetchBody(): Record<string, unknown> {
	const calls = (global.fetch as jest.Mock).mock.calls;
	expect(calls.length).toBe(1);
	return JSON.parse(calls[0][1].body as string) as Record<string, unknown>;
}

function setFullscreenElement(element: Element | null) {
	Object.defineProperty(document, "fullscreenElement", {
		configurable: true,
		get: () => element,
	});
}

function clearFullscreenElementMock() {
	Reflect.deleteProperty(document, "fullscreenElement");
}

async function renderAndOpen() {
	render(<QaWidget perekId={5} seferPerekIds={[5, 6, 7]} />);
	const fab = await screen.findByRole("button", { name: "שאלה על הפרק" });
	fireEvent.click(fab);
	return fab;
}

async function ask(q = 'מה אמר רש"י?') {
	fireEvent.change(screen.getByRole("textbox", { name: "שאלה על הפרק" }), {
		target: { value: q },
	});
	fireEvent.click(screen.getByRole("button", { name: "שליחת שאלה" }));
	await act(async () => Promise.resolve());
}

describe("QaWidget", () => {
	beforeEach(() => {
		global.fetch = jest.fn();
		jest.spyOn(console, "warn").mockImplementation(() => {});
		delete document.documentElement.dataset.bookView;
		delete document.documentElement.dataset.qaActivePerek;
		document.body.innerHTML = "";
		clearFullscreenElementMock();
	});

	afterEach(() => {
		(console.warn as jest.Mock).mockRestore();
	});

	it("opens the panel from the FAB and closes on Escape", async () => {
		await renderAndOpen();
		expect(screen.getByText("שאלה על הפרק")).toBeTruthy();

		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByText("חיפוש במפרשים ובמאמרים")).toBeNull();
	});

	it("closes when the backdrop is clicked", async () => {
		await renderAndOpen();
		fireEvent.click(screen.getByRole("button", { name: "סגור" }));
		expect(screen.queryByText("חיפוש במפרשים ובמאמרים")).toBeNull();
	});

	it("moves focus into the modal dialog and restores it to the opener", async () => {
		render(<QaWidget perekId={5} seferPerekIds={[5, 6, 7]} />);
		const fab = await screen.findByRole("button", { name: "שאלה על הפרק" });
		fab.focus();
		fireEvent.click(fab);

		expect(
			screen.getByRole("dialog", { name: "שאלה על הפרק" }),
		).toHaveAttribute("aria-modal", "true");
		expect(document.activeElement).toBe(
			screen.getByRole("textbox", { name: "שאלה על הפרק" }),
		);

		fireEvent.keyDown(document, { key: "Escape" });
		expect(document.activeElement).toBe(fab);
	});

	it("keeps the page underneath inert while the modal dialog is open", async () => {
		const { container } = render(
			<QaWidget perekId={5} seferPerekIds={[5, 6, 7]} />,
		);
		const fab = await screen.findByRole("button", { name: "שאלה על הפרק" });
		fireEvent.click(fab);

		expect(container).toHaveAttribute("inert");
		expect(fab).toHaveAttribute("inert");

		fireEvent.keyDown(document, { key: "Escape" });
		expect(container).not.toHaveAttribute("inert");
		expect(fab).not.toHaveAttribute("inert");
	});

	it("portals into the active fullscreen element without inerting that element", async () => {
		const fullscreenHost = document.createElement("div");
		const underlying = document.createElement("div");
		fullscreenHost.appendChild(underlying);
		document.body.appendChild(fullscreenHost);
		setFullscreenElement(fullscreenHost);

		await renderAndOpen();
		const dialog = screen.getByRole("dialog", { name: "שאלה על הפרק" });
		expect(dialog.parentElement).toBe(fullscreenHost);
		expect(fullscreenHost).not.toHaveAttribute("inert");
		expect(underlying).toHaveAttribute("inert");
		expect(dialog).not.toHaveAttribute("inert");

		fireEvent(document, new Event("fullscreenchange"));
		expect(screen.getByRole("dialog", { name: "שאלה על הפרק" })).toBe(dialog);

		setFullscreenElement(null);
		fireEvent(document, new Event("fullscreenchange"));
		expect(screen.queryByRole("dialog", { name: "שאלה על הפרק" })).toBeNull();
		expect(underlying).not.toHaveAttribute("inert");
	});

	it("returns the closed widget portal to the body so flat view keeps its launcher", async () => {
		const fullscreenHost = document.createElement("div");
		document.body.appendChild(fullscreenHost);
		setFullscreenElement(fullscreenHost);

		await renderAndOpen();
		expect(
			screen.getByRole("dialog", { name: "שאלה על הפרק" }).parentElement,
		).toBe(fullscreenHost);

		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByRole("dialog", { name: "שאלה על הפרק" })).toBeNull();
		expect(
			screen.getByRole("button", { name: "שאלה על הפרק" }).parentElement,
		).toBe(document.body);
	});

	it("keeps the fullscreen question, scope, and answers after closing and reopening", async () => {
		const fullscreenHost = document.createElement("div");
		document.body.appendChild(fullscreenHost);
		setFullscreenElement(fullscreenHost);
		mockFetchJson(okResponse);

		await renderAndOpen();
		fireEvent.click(screen.getByLabelText("בספר זה"));
		await ask("שאלה נשמרת");
		expect(screen.getByText("תשובה ראשונה")).toBeTruthy();

		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByRole("dialog", { name: "שאלה על הפרק" })).toBeNull();

		act(() => {
			document.dispatchEvent(new Event("qa-widget-toggle"));
		});
		expect(screen.getByRole("dialog", { name: "שאלה על הפרק" }).parentElement).toBe(
			fullscreenHost,
		);
		expect(screen.getByRole("textbox", { name: "שאלה על הפרק" })).toHaveValue(
			"שאלה נשמרת",
		);
		expect(screen.getByLabelText("בספר זה")).toBeChecked();
		expect(screen.getByText("תשובה ראשונה")).toBeTruthy();
	});

	it("closes a body-level dialog when another element enters fullscreen", async () => {
		await renderAndOpen();
		expect(
			screen.getByRole("dialog", { name: "שאלה על הפרק" }).parentElement,
		).toBe(document.body);

		const fullscreenHost = document.createElement("div");
		document.body.appendChild(fullscreenHost);
		setFullscreenElement(fullscreenHost);
		fireEvent(document, new Event("fullscreenchange"));

		expect(screen.queryByRole("dialog", { name: "שאלה על הפרק" })).toBeNull();
	});

	it("keeps Tab and Shift+Tab inside the modal dialog", async () => {
		await renderAndOpen();
		fireEvent.change(screen.getByRole("textbox", { name: "שאלה על הפרק" }), {
			target: { value: "שאלה" },
		});
		const close = screen.getByRole("button", { name: "סגור חלון התשובות" });
		const send = screen.getByRole("button", { name: "שליחת שאלה" });

		close.focus();
		fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
		expect(document.activeElement).toBe(send);

		fireEvent.keyDown(document, { key: "Tab" });
		expect(document.activeElement).toBe(close);
	});

	it("does not hijack Tab pressed in the middle of the focus order", async () => {
		await renderAndOpen();
		const input = screen.getByRole("textbox", { name: "שאלה על הפרק" });
		// A non-empty question enables the send button, so the input is no
		// longer the last focusable element in the panel.
		fireEvent.change(input, { target: { value: "שאלה" } });
		input.focus();
		const event = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
		document.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(false);
	});

	it("pulls focus back into the dialog when it escaped outside the panel", async () => {
		await renderAndOpen();
		fireEvent.change(screen.getByRole("textbox", { name: "שאלה על הפרק" }), {
			target: { value: "שאלה" },
		});
		const close = screen.getByRole("button", { name: "סגור חלון התשובות" });
		const send = screen.getByRole("button", { name: "שליחת שאלה" });

		(document.activeElement as HTMLElement).blur();
		expect(document.activeElement).toBe(document.body);

		fireEvent.keyDown(document, { key: "Tab" });
		expect(document.activeElement).toBe(close);

		(document.activeElement as HTMLElement).blur();
		fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
		expect(document.activeElement).toBe(send);
	});

	it("toggles the panel open and closed via the qa-widget-toggle event", async () => {
		render(<QaWidget perekId={5} seferPerekIds={[5, 6, 7]} />);
		await screen.findByRole("button", { name: "שאלה על הפרק" });
		act(() => {
			document.dispatchEvent(new Event("qa-widget-toggle"));
		});
		expect(screen.getByText("חיפוש במפרשים ובמאמרים")).toBeTruthy();
		act(() => {
			document.dispatchEvent(new Event("qa-widget-toggle"));
		});
		expect(screen.queryByText("חיפוש במפרשים ובמאמרים")).toBeNull();
	});

	it("sends perekIds=[perekId] for the default scope", async () => {
		mockFetchJson({ answers: [], noAnswer: true });
		await renderAndOpen();
		await ask();
		expect(fetchBody()).toEqual({ question: 'מה אמר רש"י?', perekIds: [5] });
	});

	it("sends seferPerekIds for the sefer scope", async () => {
		mockFetchJson({ answers: [], noAnswer: true });
		await renderAndOpen();
		fireEvent.click(screen.getByLabelText("בספר זה"));
		await ask();
		expect(fetchBody()).toEqual({
			question: 'מה אמר רש"י?',
			perekIds: [5, 6, 7],
		});
	});

	it("omits perekIds for the all-Tanah scope", async () => {
		mockFetchJson({ answers: [], noAnswer: true });
		await renderAndOpen();
		fireEvent.click(screen.getByLabelText('בכל התנ"ך'));
		await ask();
		expect(fetchBody()).toEqual({ question: 'מה אמר רש"י?' });
	});

	it("does not send a request for a blank question", async () => {
		mockFetchJson({ answers: [], noAnswer: true });
		await renderAndOpen();
		const send = screen.getByRole("button", {
			name: "שליחת שאלה",
		}) as HTMLButtonElement;
		expect(send.disabled).toBe(true);
		fireEvent.click(send);
		await act(async () => Promise.resolve());
		expect(global.fetch).not.toHaveBeenCalled();
	});

	it("submits on Enter inside the input", async () => {
		mockFetchJson({ answers: [], noAnswer: true });
		await renderAndOpen();
		const input = screen.getByRole("textbox", { name: "שאלה על הפרק" });
		fireEvent.change(input, { target: { value: "שאלה" } });
		fireEvent.keyDown(input, { key: "Enter" });
		await act(async () => Promise.resolve());
		expect(global.fetch).toHaveBeenCalledTimes(1);
	});

	it("ignores another submission while a request is in flight", async () => {
		let resolveFetch: ((value: unknown) => void) | undefined;
		(global.fetch as jest.Mock).mockImplementation(
			() => new Promise((resolve) => (resolveFetch = resolve)),
		);
		await renderAndOpen();
		const input = screen.getByRole("textbox", { name: "שאלה על הפרק" });
		fireEvent.change(input, { target: { value: "שאלה" } });
		fireEvent.click(screen.getByRole("button", { name: "שליחת שאלה" }));
		await act(async () => Promise.resolve());

		fireEvent.keyDown(input, { key: "Enter" });
		expect(global.fetch).toHaveBeenCalledTimes(1);

		resolveFetch?.({
			ok: true,
			status: 200,
			json: async () => ({ answers: [], noAnswer: true }),
		});
		await act(async () => Promise.resolve());
	});

	it("shows service-unavailable feedback when the client timeout aborts", async () => {
		(global.fetch as jest.Mock).mockImplementation(
			(_url, options: RequestInit) =>
				new Promise((_resolve, reject) => {
					options.signal?.addEventListener("abort", () => {
						reject(new DOMException("Aborted", "AbortError"));
					});
				}),
		);
		await renderAndOpen();
		fireEvent.change(screen.getByRole("textbox", { name: "שאלה על הפרק" }), {
			target: { value: "שאלה" },
		});
		jest.useFakeTimers();
		try {
			fireEvent.click(screen.getByRole("button", { name: "שליחת שאלה" }));
			await act(async () => {
				jest.advanceTimersByTime(15_000);
				await Promise.resolve();
			});
			expect(screen.getByText("שירות התשובות אינו זמין כעת.")).toBeTruthy();
		} finally {
			jest.useRealTimers();
		}
	});

	it("renders answers with citation links and retrieval-match percentages", async () => {
		mockFetchJson(okResponse);
		await renderAndOpen();
		await ask();

		expect(screen.getByText("תשובה ראשונה")).toBeTruthy();
		expect(screen.getByText("תשובה שנייה")).toBeTruthy();
		expect(screen.getByText("התאמה 85%")).toBeTruthy();
		expect(screen.getByText("התאמה 50%")).toBeTruthy();

		const links = screen.getAllByRole("link");
		expect(links.map((l) => l.getAttribute("href"))).toEqual([
			`/929/5/${encodeURIComponent('רש"י')}?pasuk=3&note=1`,
			"/929/7/42",
		]);
		fireEvent.click(links[0]);
		expect(screen.queryByText("חיפוש במפרשים ובמאמרים")).toBeNull();
	});

	it("links a perush answer without a pasuk to the perush page", async () => {
		mockFetchJson({
			answers: [
				{
					text: "תשובה",
					confidence: 0.7,
					source: {
						type: "perush",
						name: 'רמב"ן',
						author: 'רמב"ן',
						perekId: 5,
						perushSlug: 'רמב"ן',
					},
				},
			],
			noAnswer: false,
		});
		await renderAndOpen();
		await ask();
		expect(screen.getByRole("link")).toHaveAttribute(
			"href",
			`/929/5/${encodeURIComponent('רמב"ן')}`,
		);
	});

	it("falls back to the chapter route for incomplete citation metadata", async () => {
		mockFetchJson({
			answers: [
				{
					text: "פירוש חסר מזהה",
					confidence: 0.7,
					source: {
						type: "perush",
						name: 'רש"י',
						author: 'רש"י',
						perekId: 5,
					},
				},
				{
					text: "מאמר חסר מזהה",
					confidence: 0.6,
					source: {
						type: "article",
						name: "מאמר",
						author: "מחבר",
						perekId: 7,
					},
				},
			],
			noAnswer: false,
		});
		await renderAndOpen();
		await ask();
		expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
			"/929/5",
			"/929/7",
		]);
	});

	it("shows the empty state when noAnswer is true", async () => {
		mockFetchJson({ answers: [], noAnswer: true });
		await renderAndOpen();
		await ask();
		expect(screen.getByText("לא נמצאו תשובות מתאימות.")).toBeTruthy();
	});

	it("shows service-unavailable feedback when the request fails", async () => {
		(global.fetch as jest.Mock).mockRejectedValue(new Error("network down"));
		await renderAndOpen();
		await ask();
		expect(screen.getByText("שירות התשובות אינו זמין כעת.")).toBeTruthy();
	});

	it("shows service-unavailable feedback for a non-OK response", async () => {
		mockFetchJson({ answers: [], noAnswer: true }, 502);
		await renderAndOpen();
		await ask();
		expect(screen.getByText("שירות התשובות אינו זמין כעת.")).toBeTruthy();
	});

	it("trims the question before sending", async () => {
		mockFetchJson({ answers: [], noAnswer: true });
		await renderAndOpen();
		await ask("   שאלה עם רווחים   ");
		expect(fetchBody().question).toBe("שאלה עם רווחים");
	});

	describe("in book view", () => {
		beforeEach(() => {
			document.documentElement.dataset.bookView = "";
		});

		it("hides the FAB", async () => {
			render(<QaWidget perekId={5} seferPerekIds={[5, 6, 7]} />);
			await act(async () => Promise.resolve());
			expect(screen.queryByRole("button", { name: "שאלה על הפרק" })).toBeNull();
		});

		it("dispatches qa-navigate-sefer on citation click and closes", async () => {
			mockFetchJson(okResponse);
			const events: CustomEvent[] = [];
			document.addEventListener("qa-navigate-sefer", (e) =>
				events.push(e as CustomEvent),
			);

			render(<QaWidget perekId={5} seferPerekIds={[5, 6, 7]} />);
			await act(async () => Promise.resolve());
			act(() => {
				document.dispatchEvent(new Event("qa-widget-toggle"));
			});

			fireEvent.change(screen.getByRole("textbox", { name: "שאלה על הפרק" }), {
				target: { value: "שאלה" },
			});
			fireEvent.click(screen.getByRole("button", { name: "שליחת שאלה" }));
			await act(async () => Promise.resolve());

			fireEvent.click(screen.getByText('פירוש: רש"י - פסוק ג'));
			expect(events).toHaveLength(1);
			expect(events[0].detail.perekId).toBe(5);
			expect(screen.queryByText("חיפוש במפרשים ובמאמרים")).toBeNull();
		});

		it("renders citations outside the sefer as real links, not book events", async () => {
			const outsideResponse = {
				answers: [
					{
						text: "תשובה מספר אחר",
						confidence: 0.9,
						source: {
							type: "perush",
							name: 'רמב"ן',
							author: 'רמב"ן',
							perekId: 42,
							perushSlug: 'רמב"ן',
							pasuk: 1,
							noteIdx: 0,
						},
					},
				],
				noAnswer: false,
			};
			mockFetchJson(outsideResponse);
			const events: CustomEvent[] = [];
			document.addEventListener("qa-navigate-sefer", (e) =>
				events.push(e as CustomEvent),
			);

			render(<QaWidget perekId={5} seferPerekIds={[5, 6, 7]} />);
			await act(async () => Promise.resolve());
			act(() => {
				document.dispatchEvent(new Event("qa-widget-toggle"));
			});
			fireEvent.change(screen.getByRole("textbox", { name: "שאלה על הפרק" }), {
				target: { value: "שאלה" },
			});
			fireEvent.click(screen.getByRole("button", { name: "שליחת שאלה" }));
			await act(async () => Promise.resolve());

			const link = screen.getByText('פירוש: רמב"ן - פסוק א').closest("a");
			expect(link).not.toBeNull();
			expect(link?.getAttribute("href")).toBe(
				`/929/42/${encodeURIComponent('רמב"ן')}?pasuk=1&note=0`,
			);
			fireEvent.click(link as Element);
			expect(events).toHaveLength(0);
		});

		it("scopes this-perek questions to the published active perek after a page turn", async () => {
			mockFetchJson({ answers: [], noAnswer: true });
			document.documentElement.dataset.qaActivePerek = "9";
			render(<QaWidget perekId={5} seferPerekIds={[5, 6, 7]} />);
			await act(async () => Promise.resolve());
			act(() => {
				document.dispatchEvent(new Event("qa-widget-toggle"));
			});
			fireEvent.change(screen.getByRole("textbox", { name: "שאלה על הפרק" }), {
				target: { value: "שאלה" },
			});
			fireEvent.click(screen.getByRole("button", { name: "שליחת שאלה" }));
			await act(async () => Promise.resolve());
			expect(fetchBody().perekIds).toEqual([9]);
		});

		it("falls back to the server-rendered perek when nothing is published", async () => {
			mockFetchJson({ answers: [], noAnswer: true });
			render(<QaWidget perekId={5} seferPerekIds={[5, 6, 7]} />);
			await act(async () => Promise.resolve());
			act(() => {
				document.dispatchEvent(new Event("qa-widget-toggle"));
			});
			fireEvent.change(screen.getByRole("textbox", { name: "שאלה על הפרק" }), {
				target: { value: "שאלה" },
			});
			fireEvent.click(screen.getByRole("button", { name: "שליחת שאלה" }));
			await act(async () => Promise.resolve());
			expect(fetchBody().perekIds).toEqual([5]);
		});
	});
});

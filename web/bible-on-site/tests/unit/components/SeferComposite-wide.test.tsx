/**
 * @jest-environment jsdom
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, startTransition, useLayoutEffect, useState } from "react";

jest.mock("@/app/929/[number]/components/sefer-composite.module.css", () => ({
	seferOverlay: "seferOverlay",
	visible: "visible",
	hidden: "hidden",
	loadingContainer: "loadingContainer",
	loadingSpinner: "loadingSpinner",
	narrowFallback: "narrowFallback",
}));

const mockUseIsWideEnough = jest.fn(() => true as boolean | undefined);
jest.mock("@/hooks/useIsWideEnough", () => ({
	TABLET_MIN_WIDTH: 768,
	useIsWideEnough: () => mockUseIsWideEnough(),
}));

const mockGet = jest.fn().mockReturnValue(null);
const mockReplace = jest.fn();
let mockPathname = "/929/5";
let mockSeferMountCount = 0;
let mockSuspendSefer = false;
jest.mock("next/navigation", () => ({
	useSearchParams: () => ({
		get: mockGet,
		toString: () => "",
	}),
	useRouter: () => ({ replace: mockReplace }),
	usePathname: () => mockPathname,
}));

jest.mock("@/app/929/[number]/actions", () => ({
	getSeferPresentationData: jest.fn(() => new Promise(() => {})),
}));

jest.mock("next/image", () => ({
	__esModule: true,
	default: (props: Record<string, unknown>) => (
		<span data-testid="mock-image" data-alt={props.alt as string} />
	),
}));

jest.mock("@/app/929/[number]/components/read-mode-toggler.module.css", () => ({
	label: "label",
	input: "input",
	toggleDiv: "toggleDiv",
	bookIcon: "bookIcon",
	noteIcon: "noteIcon",
}));

jest.mock("react", () => ({
	...jest.requireActual("react"),
	startTransition: jest.fn(jest.requireActual("react").startTransition),
	lazy: () => {
		const pending = new Promise(() => {});
		return function MockSefer(props: {
			initialBookPage?: string | null;
			isVisible?: boolean;
		}) {
			(globalThis as Record<string, unknown>).__lastSeferProps = props;
			const [mount] = useState(() => ++mockSeferMountCount);
			if (mockSuspendSefer) throw pending;
			return (
				<div
					data-testid="sefer"
					data-book-page={props.initialBookPage ?? "chapter"}
					data-mount={mount}
					data-visible={String(props.isVisible)}
				/>
			);
		};
	},
}));

import { getSeferPresentationData } from "@/app/929/[number]/actions";
import SeferComposite from "@/app/929/[number]/components/SeferComposite";

const mockGetSeferPresentationData = getSeferPresentationData as jest.Mock;

// Clicks the view toggle during the layout-effect phase: hydration can
// replay a user's click before the URL initialization effect runs.
function OpenDuringHydration({ children }: { children: ReactNode }) {
	useLayoutEffect(() => {
		screen.getByRole("checkbox").click();
	}, []);
	return children;
}

function CheckInitialCommit({ children }: { children: ReactNode }) {
	useLayoutEffect(() => {
		const reader = screen.getByTestId("sefer");
		expect(reader).toHaveAttribute("data-visible", "true");
		expect(reader).toBeVisible();
	}, []);
	return children;
}

describe("SeferComposite (wide screen)", () => {
	const minimalPerek = {
		perekId: 5,
		perekHeb: "ה",
		header: "בראשית ה",
		helek: "תורה",
		sefer: "בראשית",
		source: "mechon-mamre" as const,
		pesukim: [],
	};

	beforeEach(() => {
		mockGet.mockReturnValue(null);
		mockPathname = "/929/5";
		mockReplace.mockClear();
		mockSeferMountCount = 0;
		mockSuspendSefer = false;
		mockUseIsWideEnough.mockReturnValue(true);
		mockGetSeferPresentationData.mockReset();
		mockGetSeferPresentationData.mockImplementation(
			() => new Promise(() => {}),
		);
		localStorage.clear();
		window.history.replaceState(null, "", "/929/5");
	});

	it("does not mount a book deep link on a phone before the viewport effect runs", () => {
		const width = jest.replaceProperty(window, "innerWidth", 390);
		try {
			mockUseIsWideEnough.mockReturnValue(undefined);
			mockGet.mockImplementation((key: string) => (key === "book" ? "" : null));
			render(
				<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
			);
			expect(mockSeferMountCount).toBe(0);
			expect(screen.queryByTestId("sefer")).toBeNull();
		} finally {
			width.restore();
		}
	});

	it("keeps a pasuk citation visible despite a saved sefer preference", () => {
		localStorage.setItem("perekViewMode", "book");
		window.history.replaceState(null, "", "/929/5#pasuk-3");
		render(
			<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
		);
		expect(mockReplace).not.toHaveBeenCalled();
		expect(new URLSearchParams(window.location.search).has("book")).toBe(false);
		expect(window.location.hash).toBe("#pasuk-3");
		expect(screen.queryByTestId("sefer")).toBeNull();
	});

	it("keeps a ranged pasuk citation visible despite a saved sefer preference", () => {
		localStorage.setItem("perekViewMode", "book");
		window.history.replaceState(null, "", "/929/5#pasuk-5-3");
		render(
			<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
		);
		expect(mockReplace).not.toHaveBeenCalled();
		expect(new URLSearchParams(window.location.search).has("book")).toBe(false);
		expect(window.location.hash).toBe("#pasuk-5-3");
		expect(screen.queryByTestId("sefer")).toBeNull();
	});

	it("opens the sefer reader for a saved book preference without a server navigation", async () => {
		localStorage.setItem("perekViewMode", "book");
		render(
			<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
		);
		expect(mockReplace).not.toHaveBeenCalled();
		expect(new URLSearchParams(window.location.search).has("book")).toBe(true);
		expect(await screen.findByTestId("sefer")).toHaveAttribute(
			"data-visible",
			"true",
		);
		expect(screen.getByRole("checkbox")).toBeChecked();
	});

	it("renders ReadModeToggler when wide enough", () => {
		render(
			<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
		);
		expect(screen.getByRole("checkbox")).toBeTruthy();
	});

	it("shows Sefer view when toggled via checkbox", async () => {
		render(
			<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
		);
		const checkbox = screen.getByRole("checkbox");

		await act(async () => {
			fireEvent.click(checkbox);
		});

		expect(mockReplace).not.toHaveBeenCalled();
		expect(window.location.pathname).toBe("/929/5");
		expect(new URLSearchParams(window.location.search).has("book")).toBe(true);
		expect(await screen.findByTestId("sefer")).toBeTruthy();
	});

	it("keeps a book opened before the initial passive effects visible", async () => {
		await act(async () => {
			render(
				<OpenDuringHydration>
					<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />
				</OpenDuringHydration>,
			);
		});

		expect(mockReplace).not.toHaveBeenCalled();
		expect(window.location.pathname).toBe("/929/5");
		expect(new URLSearchParams(window.location.search).has("book")).toBe(true);
		expect(await screen.findByTestId("sefer")).toBeVisible();
	});

	it("shows Sefer view immediately when ?book is in URL", async () => {
		mockGet.mockReturnValue("");
		await act(async () => {
			render(
				<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
			);
		});
		expect(await screen.findByTestId("sefer")).toBeTruthy();
	});

	it("renders a book deep link before viewport and toggle effects run", () => {
		mockUseIsWideEnough.mockReturnValue(undefined);
		mockGet.mockImplementation((key: string) => (key === "book" ? "" : null));
		render(
			<CheckInitialCommit>
				<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />
			</CheckInitialCommit>,
		);
	});

	it("does not persist book view from a shared ?book link", async () => {
		mockGet.mockImplementation((key: string) => (key === "book" ? "" : null));
		await act(async () => {
			render(
				<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
			);
		});
		expect(await screen.findByTestId("sefer")).toBeTruthy();
		expect(localStorage.getItem("perekViewMode")).toBeNull();
	});

	it("loads sefer-wide presentation data only after the book opens", async () => {
		const loadedRef = { entityId: "loaded" };
		mockGetSeferPresentationData.mockResolvedValue({
			entityRefsByPerek: { 5: [loadedRef] },
			imagesByPerek: { 5: [{ id: 3 }] },
			seferDedications: ["sefer dedication"],
			perekDedications: { 5: ["perek dedication"] },
		});
		render(
			<SeferComposite
				perekObj={minimalPerek}
				articles={[]}
				perushim={[]}
				entityRefsByPerek={{ 5: [{ entityId: "initial" } as never] }}
			/>,
		);

		expect(mockGetSeferPresentationData).not.toHaveBeenCalled();
		await act(async () => {
			fireEvent.click(screen.getByRole("checkbox"));
		});
		await act(async () => {});

		expect(mockGetSeferPresentationData).toHaveBeenCalledWith(5);
		const props = (globalThis as unknown as Record<string, unknown>)
			.__lastSeferProps as {
			entityRefsByPerek: Record<number, unknown[]>;
			imagesByPerek: Record<number, unknown[]>;
			seferDedications: string[];
			perekDedications: Record<number, string[]>;
		};
		expect(props.entityRefsByPerek[5]).toEqual([loadedRef]);
		expect(props.imagesByPerek[5]).toEqual([{ id: 3 }]);
		expect(props.seferDedications).toEqual(["sefer dedication"]);
		expect(props.perekDedications[5]).toEqual(["perek dedication"]);
	});

	it("ignores a rejection after the book closes", async () => {
		let rejectLoad!: (error: Error) => void;
		mockGetSeferPresentationData.mockImplementation(
			() =>
				new Promise((_, reject) => {
					rejectLoad = reject;
				}),
		);
		const error = jest.spyOn(console, "error").mockImplementation(() => {});
		try {
			render(
				<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
			);
			const toggle = screen.getByRole("checkbox");

			await act(async () => fireEvent.click(toggle));
			await act(async () => fireEvent.click(toggle));
			await act(async () => {
				rejectLoad(new Error("down"));
				await Promise.resolve();
			});

			expect(error).not.toHaveBeenCalledWith(
				"Failed to load book presentation data",
				expect.any(Error),
			);
		} finally {
			error.mockRestore();
		}
	});

	it("keeps the initial chapter data when loading book data fails", async () => {
		mockGetSeferPresentationData.mockRejectedValue(new Error("down"));
		const error = jest.spyOn(console, "error").mockImplementation(() => {});
		render(
			<SeferComposite
				perekObj={minimalPerek}
				articles={[]}
				perushim={[]}
				entityRefsByPerek={{ 5: [{ entityId: "initial" } as never] }}
			/>,
		);

		await act(async () => {
			fireEvent.click(screen.getByRole("checkbox"));
		});
		await act(async () => {});

		const props = (globalThis as unknown as Record<string, unknown>)
			.__lastSeferProps as {
			entityRefsByPerek: Record<number, unknown[]>;
		};
		expect(props.entityRefsByPerek[5]).toEqual([{ entityId: "initial" }]);
		expect(error).toHaveBeenCalledWith(
			"Failed to load book presentation data",
			expect.any(Error),
		);
		error.mockRestore();
	});

	it("keeps a rapidly reopened book visible after the previous close delay", async () => {
		jest.useFakeTimers();
		try {
			render(
				<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
			);
			const toggle = screen.getByRole("checkbox");
			await act(async () => fireEvent.click(toggle));
			const book = screen.getByTestId("sefer");
			const mount = book.getAttribute("data-mount");
			fireEvent.click(toggle);
			act(() => jest.advanceTimersByTime(100));
			await act(async () => fireEvent.click(toggle));
			expect(book).toBeVisible();
			act(() => jest.advanceTimersByTime(300));
			expect(toggle).toBeChecked();
			expect(document.documentElement).toHaveAttribute("data-book-view");
			expect(book).toBeVisible();
			expect(book.getAttribute("data-mount")).toBe(mount);
		} finally {
			jest.useRealTimers();
		}
	});

	it("retains the existing 300ms close delay", async () => {
		jest.useFakeTimers();
		try {
			render(
				<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
			);
			const toggle = screen.getByRole("checkbox");
			await act(async () => fireEvent.click(toggle));
			const overlay = screen.getByTestId("sefer").parentElement;
			fireEvent.click(toggle);
			expect(toggle).not.toBeChecked();
			expect(document.documentElement).not.toHaveAttribute("data-book-view");
			act(() => jest.advanceTimersByTime(299));
			expect(overlay).toHaveStyle({ display: "initial" });
			act(() => jest.advanceTimersByTime(1));
			expect(overlay).toHaveStyle({ display: "none" });
		} finally {
			jest.useRealTimers();
		}
	});

	it("releases a pending close timer when the reader unmounts", async () => {
		jest.useFakeTimers();
		try {
			const { unmount } = render(
				<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
			);
			const toggle = screen.getByRole("checkbox");
			await act(async () => fireEvent.click(toggle));
			const initialTimers = jest.getTimerCount();
			fireEvent.click(toggle);
			expect(jest.getTimerCount()).toBe(initialTimers + 1);
			unmount();
			expect(jest.getTimerCount()).toBe(initialTimers);
			expect(screen.queryByTestId("sefer")).toBeNull();
			expect(document.documentElement).not.toHaveAttribute("data-book-view");
		} finally {
			jest.useRealTimers();
		}
	});

	it("opens an initial book link when a narrow viewport becomes wide", async () => {
		mockUseIsWideEnough.mockReturnValue(false);
		mockGet.mockImplementation((key: string) => (key === "book" ? "" : null));
		const props = { perekObj: minimalPerek, articles: [], perushim: [] };
		const { rerender } = render(<SeferComposite {...props} />);
		expect(screen.queryByTestId("sefer")).toBeNull();

		mockUseIsWideEnough.mockReturnValue(true);
		rerender(<SeferComposite {...props} />);
		expect(await screen.findByTestId("sefer")).toHaveAttribute(
			"data-visible",
			"true",
		);
		expect(document.documentElement).toHaveAttribute("data-book-view");
	});

	it("keeps the mounted book through a temporary narrow layout", async () => {
		const props = { perekObj: minimalPerek, articles: [], perushim: [] };
		const { rerender } = render(<SeferComposite {...props} />);
		await act(async () => {
			fireEvent.click(screen.getByRole("checkbox"));
		});
		const book = await screen.findByTestId("sefer");
		const mount = book.getAttribute("data-mount");
		expect(book).toHaveAttribute("data-visible", "true");

		mockUseIsWideEnough.mockReturnValue(false);
		rerender(<SeferComposite {...props} />);
		const narrowBook = screen.getByTestId("sefer");
		const overlay = narrowBook.parentElement;
		expect(narrowBook.getAttribute("data-mount")).toBe(mount);
		expect(narrowBook).toHaveAttribute("data-visible", "false");
		expect(overlay).toHaveAttribute("data-narrow-fallback");
		expect(overlay).toHaveAttribute("hidden");
		expect(document.documentElement).not.toHaveAttribute("data-book-view");

		mockUseIsWideEnough.mockReturnValue(true);
		rerender(<SeferComposite {...props} />);
		expect(screen.getByTestId("sefer").getAttribute("data-mount")).toBe(mount);
		expect(screen.getByTestId("sefer")).toHaveAttribute("data-visible", "true");
		expect(screen.getByTestId("sefer").parentElement).not.toHaveAttribute(
			"data-narrow-fallback",
		);
		expect(document.documentElement).toHaveAttribute("data-book-view");
	});

	it.each([true, undefined])(
		"keeps the same deep-linked book when resized before its opening transition commits (width: %s)",
		(initialWidth) => {
			const transitions: Array<() => void> = [];
			const transition = jest.mocked(startTransition);
			const width = jest.replaceProperty(window, "innerWidth", 1024);
			transition.mockImplementation((open) => {
				transitions.push(open);
			});
			try {
				mockUseIsWideEnough.mockReturnValue(initialWidth);
				mockGet.mockReturnValue("");
				const props = { perekObj: minimalPerek, articles: [], perushim: [] };
				const { rerender } = render(<SeferComposite {...props} />);
				const book = screen.getByTestId("sefer");
				expect(book).toBeVisible();
				expect(transitions.length).toBeGreaterThan(0);

				width.replaceValue(600);
				mockUseIsWideEnough.mockReturnValue(false);
				rerender(<SeferComposite {...props} />);

				expect(book.parentElement).toHaveAttribute("data-narrow-fallback");
				expect(screen.getByTestId("sefer")).toBe(book);
				expect(book).not.toBeVisible();

				act(() => {
					for (const open of transitions) open();
				});
				expect(screen.getByTestId("sefer")).toBe(book);
			} finally {
				transition.mockImplementation(jest.requireActual("react").startTransition);
				width.restore();
			}
		},
	);

	it("reopens an already mounted book after closing it", async () => {
		jest.useFakeTimers();
		try {
			render(
				<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
			);
			const toggle = screen.getByRole("checkbox");
			await act(async () => {
				fireEvent.click(toggle);
			});
			const book = await screen.findByTestId("sefer");
			const mount = book.getAttribute("data-mount");
			fireEvent.click(toggle);
			act(() => jest.advanceTimersByTime(1000));
			await act(async () => {
				fireEvent.click(toggle);
			});
			expect(screen.getByTestId("sefer")).toBeVisible();
			expect(screen.getByTestId("sefer").getAttribute("data-mount")).toBe(
				mount,
			);
		} finally {
			jest.useRealTimers();
		}
	});

	it("marks the mounted reader hidden while the overlay closes", async () => {
		render(
			<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
		);
		const toggle = screen.getByRole("checkbox");
		await act(async () => {
			fireEvent.click(toggle);
		});
		const book = await screen.findByTestId("sefer");
		expect(book.getAttribute("data-visible")).toBe("true");
		// The overlay keeps the reader mounted while it animates out; the
		// reader must already treat itself as hidden (title + scroll release).
		await act(async () => {
			fireEvent.click(toggle);
		});
		expect(screen.getByTestId("sefer").getAttribute("data-visible")).toBe(
			"false",
		);
	});

	it("leaves a semantic book route through its chapter page", async () => {
		mockPathname = "/929/בראשית/תוכן";
		mockGet.mockImplementation((name: string) => (name === "book" ? "" : null));
		await act(async () => {
			render(
				<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
			);
		});
		await act(async () => {
			fireEvent.click(screen.getByRole("checkbox"));
		});
		expect(mockReplace).toHaveBeenCalledWith("/929/5", { scroll: false });
	});

	it("passes a new requested spread without remounting the book", async () => {
		mockGet.mockImplementation((name: string) => (name === "book" ? "" : null));
		mockPathname = "/929/בראשית/תוכן";
		const props = { perekObj: minimalPerek, articles: [], perushim: [] };
		const { rerender } = render(<SeferComposite {...props} />);
		const book = await screen.findByTestId("sefer");
		expect(book.getAttribute("data-book-page")).toBe("toc");
		const firstMount = book.getAttribute("data-mount");

		mockPathname = "/929/בראשית/כריכה";
		rerender(<SeferComposite {...props} />);
		expect(screen.getByTestId("sefer").getAttribute("data-book-page")).toBe(
			"front",
		);
		expect(screen.getByTestId("sefer").getAttribute("data-mount")).toBe(
			firstMount,
		);
	});

	it("uses the rewrite's page key when Next exposes its destination pathname", async () => {
		mockPathname = "/929/5";
		mockGet.mockImplementation((name: string) =>
			name === "book" ? "" : name === "bookPage" ? "back" : null,
		);
		render(
			<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
		);
		expect(
			(await screen.findByTestId("sefer")).getAttribute("data-book-page"),
		).toBe("back");
	});

	it("provides a loading indicator for the dynamic Sefer import", () => {
		mockSuspendSefer = true;
		mockGet.mockImplementation((key: string) => (key === "book" ? "" : null));
		const { container } = render(
			<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
		);
		expect(
			container.querySelector('[aria-label="טוען תצוגת ספר..."]'),
		).toBeTruthy();
	});
});

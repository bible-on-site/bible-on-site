/**
 * @jest-environment jsdom
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useLayoutEffect, useState } from "react";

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
let mockPathname = "/מסורה/5";
let mockSeferMountCount = 0;
jest.mock("next/navigation", () => ({
	useSearchParams: () => ({
		get: mockGet,
		toString: () => "",
	}),
	useRouter: () => ({ replace: mockReplace }),
	usePathname: () => mockPathname,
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

jest.mock("next/dynamic", () => {
	return (
		_loader: () => Promise<unknown>,
		opts?: { ssr?: boolean; loading?: () => React.ReactElement },
	) => {
		(globalThis as Record<string, unknown>).__capturedDynamicLoading =
			opts?.loading ?? null;
		return function MockSefer(props: {
			initialBookPage?: string | null;
			initialContent?: { scope: string; kind: string; slug: string } | null;
			isVisible?: boolean;
		}) {
			const [mount] = useState(() => ++mockSeferMountCount);
			return (
				<div
					data-testid="sefer"
					data-book-page={props.initialBookPage ?? "unit"}
					data-mount={mount}
					data-initial-content={JSON.stringify(props.initialContent ?? null)}
					data-visible={String(props.isVisible)}
				/>
			);
		};
	};
});

import { MasoraSeferComposite } from "@/app/masora/[unit]/components/MasoraSeferComposite";

// Clicks the view toggle during the layout-effect phase: hydration can
// replay a user's click before the URL initialization effect runs.
function OpenDuringHydration({ children }: { children: ReactNode }) {
	useLayoutEffect(() => {
		screen.getByRole("checkbox").click();
	}, []);
	return children;
}

describe("MasoraSeferComposite (wide screen)", () => {
	const props = {
		units: [],
		seferName: "בראשית",
		currentUnitId: 5,
		entityRefsByPerek: {},
		perekSources: {},
		articles: [],
		perushim: [],
	};

	beforeEach(() => {
		mockGet.mockReturnValue(null);
		mockPathname = "/מסורה/5";
		mockReplace.mockClear();
		mockSeferMountCount = 0;
		mockUseIsWideEnough.mockReturnValue(true);
		localStorage.clear();
		delete document.documentElement.dataset.bookView;
		window.history.replaceState(null, "", "/מסורה/5");
	});

	it("keeps a pasuk citation visible despite a saved book preference", () => {
		localStorage.setItem("masoraViewMode", "book");
		window.history.replaceState(null, "", "/מסורה/5#pasuk-3-2");
		render(<MasoraSeferComposite {...props} />);
		expect(mockReplace).not.toHaveBeenCalled();
		expect(screen.queryByTestId("sefer")).toBeNull();
	});

	it("renders ReadModeToggler when wide enough", () => {
		render(<MasoraSeferComposite {...props} />);
		expect(screen.getByRole("checkbox")).toBeTruthy();
	});

	it("applies the stored book preference once", () => {
		localStorage.setItem("masoraViewMode", "book");
		render(<MasoraSeferComposite {...props} />);
		expect(mockReplace).toHaveBeenCalledWith("/מסורה/5?book=", {
			scroll: false,
		});
	});

	it("does not re-apply the preference when ?book is already present", () => {
		localStorage.setItem("masoraViewMode", "book");
		mockGet.mockImplementation((key: string) => (key === "book" ? "" : null));
		render(<MasoraSeferComposite {...props} />);
		expect(mockReplace).not.toHaveBeenCalled();
		expect(localStorage.getItem("masoraViewMode")).toBe("book");
	});

	it("shows Sefer view when toggled via checkbox", async () => {
		render(<MasoraSeferComposite {...props} />);
		const checkbox = screen.getByRole("checkbox");

		await act(async () => {
			fireEvent.click(checkbox);
		});

		expect(mockReplace).toHaveBeenCalledWith("/מסורה/5?book=", {
			scroll: false,
		});
		expect(await screen.findByTestId("sefer")).toBeTruthy();
		expect(localStorage.getItem("masoraViewMode")).toBe("book");
		expect(document.documentElement).toHaveAttribute("data-book-view");
	});

	it("keeps a book opened before the initial passive effects visible", async () => {
		await act(async () => {
			render(
				<OpenDuringHydration>
					<MasoraSeferComposite {...props} />
				</OpenDuringHydration>,
			);
		});

		expect(mockReplace).toHaveBeenCalledWith("/מסורה/5?book=", {
			scroll: false,
		});
		expect(await screen.findByTestId("sefer")).toBeVisible();
	});

	it("shows Sefer view immediately when ?book is in URL", async () => {
		mockGet.mockImplementation((key: string) => (key === "book" ? "" : null));
		await act(async () => {
			render(<MasoraSeferComposite {...props} />);
		});
		expect(await screen.findByTestId("sefer")).toBeTruthy();
	});

	it("does not persist book view from a shared ?book link", async () => {
		mockGet.mockImplementation((key: string) => (key === "book" ? "" : null));
		await act(async () => {
			render(<MasoraSeferComposite {...props} />);
		});
		expect(await screen.findByTestId("sefer")).toBeTruthy();
		expect(localStorage.getItem("masoraViewMode")).toBeNull();
	});

	it("keeps a rapidly reopened book visible after the previous close delay", async () => {
		jest.useFakeTimers();
		try {
			render(<MasoraSeferComposite {...props} />);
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
			render(<MasoraSeferComposite {...props} />);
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
			const { unmount } = render(<MasoraSeferComposite {...props} />);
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

	it("keeps the mounted book through a temporary narrow layout", async () => {
		const { rerender } = render(<MasoraSeferComposite {...props} />);
		await act(async () => {
			fireEvent.click(screen.getByRole("checkbox"));
		});
		const book = await screen.findByTestId("sefer");
		const mount = book.getAttribute("data-mount");
		expect(book).toHaveAttribute("data-visible", "true");

		mockUseIsWideEnough.mockReturnValue(false);
		rerender(<MasoraSeferComposite {...props} />);
		const narrowBook = screen.getByTestId("sefer");
		expect(narrowBook.getAttribute("data-mount")).toBe(mount);
		expect(narrowBook).toHaveAttribute("data-visible", "false");
		expect(narrowBook.parentElement).toHaveAttribute("data-narrow-fallback");
		expect(narrowBook.parentElement).toHaveAttribute("hidden");
		expect(document.documentElement).not.toHaveAttribute("data-book-view");

		mockUseIsWideEnough.mockReturnValue(true);
		rerender(<MasoraSeferComposite {...props} />);
		expect(screen.getByTestId("sefer").getAttribute("data-mount")).toBe(mount);
		expect(screen.getByTestId("sefer")).toHaveAttribute("data-visible", "true");
		expect(screen.getByTestId("sefer").parentElement).not.toHaveAttribute(
			"data-narrow-fallback",
		);
		expect(document.documentElement).toHaveAttribute("data-book-view");
	});

	it("reopens an already mounted book after closing it", async () => {
		jest.useFakeTimers();
		try {
			render(<MasoraSeferComposite {...props} />);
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

	it("untoggles back to the unit page from a book-chrome route", async () => {
		jest.useFakeTimers();
		try {
			mockPathname = "/מסורה/1/תוכן";
			mockGet.mockImplementation((key: string) => (key === "book" ? "" : null));
			await act(async () => {
				render(<MasoraSeferComposite {...props} />);
			});
			await act(async () => {
				fireEvent.click(screen.getByRole("checkbox"));
			});
			act(() => jest.advanceTimersByTime(1000));
			expect(mockReplace).toHaveBeenCalledWith("/מסורה/5", {
				scroll: false,
			});
			expect(localStorage.getItem("masoraViewMode")).toBe("seo");
		} finally {
			jest.useRealTimers();
		}
	});

	it("uses the bookPage query when the pathname is not a chrome route", async () => {
		mockGet.mockImplementation((key: string) =>
			key === "book" ? "" : key === "bookPage" ? "back" : null,
		);
		render(<MasoraSeferComposite {...props} />);
		expect(
			(await screen.findByTestId("sefer")).getAttribute("data-book-page"),
		).toBe("back");
	});

	it("uses the toc query when no bookPage is present", async () => {
		mockGet.mockImplementation((key: string) =>
			key === "book" ? "" : key === "toc" ? "" : null,
		);
		render(<MasoraSeferComposite {...props} />);
		expect(
			(await screen.findByTestId("sefer")).getAttribute("data-book-page"),
		).toBe("toc");
	});

	it("seeds a Torah perush deep link into the book", async () => {
		mockGet.mockImplementation((key: string) =>
			key === "book" ? "" : key === "perush" ? 'רש"י' : null,
		);
		render(<MasoraSeferComposite {...props} />);
		expect(
			JSON.parse(
				(await screen.findByTestId("sefer")).getAttribute(
					"data-initial-content",
				) as string,
			),
		).toEqual({ scope: "torah", kind: "perush", slug: 'רש"י' });
	});

	it("seeds a Torah article deep link into the book", async () => {
		mockGet.mockImplementation((key: string) =>
			key === "book" ? "" : key === "article" ? "some-article" : null,
		);
		render(<MasoraSeferComposite {...props} />);
		expect(
			JSON.parse(
				(await screen.findByTestId("sefer")).getAttribute(
					"data-initial-content",
				) as string,
			),
		).toEqual({ scope: "torah", kind: "article", slug: "some-article" });
	});

	it("provides a loading indicator for the dynamic Sefer import", () => {
		render(<MasoraSeferComposite {...props} />);
		const loadingFn = (globalThis as Record<string, unknown>)
			.__capturedDynamicLoading as (() => React.ReactElement) | null;
		if (!loadingFn) throw new Error("expected loadingFn to be defined");
		const { container } = render(loadingFn());
		expect(
			container.querySelector('[aria-label="טוען תצוגת ספר..."]'),
		).toBeTruthy();
	});
});

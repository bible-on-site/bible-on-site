/** @jest-environment jsdom */
import catalog from "@/data/db/client-catalog.generated.json";
import { loadSefer } from "@/data/load-sefer";

jest.mock("@/data/load-sefer", () => ({
	loadSefer: jest.fn(() => Promise.resolve({})),
}));
jest.mock("html-flip-book-react", () => ({}), { virtual: true });
jest.mock(
	"@/app/929/[number]/components/LoadedSefer",
	() => ({ __esModule: true, default: () => null }),
);

import { warmSeferBookResources } from "@/app/929/[number]/components/sefer-book-warmup";

const mockLoadSefer = jest.mocked(loadSefer);

function setLocation(url: string) {
	window.history.replaceState(null, "", url);
}

beforeEach(() => {
	mockLoadSefer.mockClear();
	localStorage.clear();
	setLocation("/929/300");
});

describe("warmSeferBookResources", () => {
	it("warms chunks and the sefer JSON when the URL declares book mode", () => {
		setLocation("/929/300?book");
		warmSeferBookResources();
		const file = catalog.books.find(
			(book) => 300 >= book.perekFrom && 300 <= book.perekTo,
		)?.file;
		expect(file).toBeTruthy();
		expect(mockLoadSefer).toHaveBeenCalledWith(file);
	});

	it("warms when the stored preference is book even without the query", () => {
		localStorage.setItem("perekViewMode", "book");
		warmSeferBookResources();
		expect(mockLoadSefer).toHaveBeenCalled();
	});

	it("does not warm for a plain flat-page navigation", () => {
		warmSeferBookResources();
		expect(mockLoadSefer).not.toHaveBeenCalled();
	});

	it("does not warm when a pasuk citation overrides the stored preference", () => {
		localStorage.setItem("perekViewMode", "book");
		setLocation("/929/300#pasuk-3");
		warmSeferBookResources();
		expect(mockLoadSefer).not.toHaveBeenCalled();
	});

	it("warms despite a pasuk citation when the URL declares book mode", () => {
		setLocation("/929/300?book#pasuk-3");
		warmSeferBookResources();
		expect(mockLoadSefer).toHaveBeenCalled();
	});

	it("does not warm below the tablet viewport width", () => {
		const original = window.innerWidth;
		window.innerWidth = 500;
		try {
			setLocation("/929/300?book");
			warmSeferBookResources();
			expect(mockLoadSefer).not.toHaveBeenCalled();
		} finally {
			window.innerWidth = original;
		}
	});

	it("skips the JSON warm when the path carries no perek id", () => {
		setLocation("/929?book");
		expect(() => warmSeferBookResources()).not.toThrow();
		expect(mockLoadSefer).not.toHaveBeenCalled();
	});

	it("skips the JSON warm for a perek outside every catalog book", () => {
		setLocation("/929/99999?book");
		warmSeferBookResources();
		expect(mockLoadSefer).not.toHaveBeenCalled();
	});

	it("does not warm for a stored seo preference", () => {
		localStorage.setItem("perekViewMode", "seo");
		warmSeferBookResources();
		expect(mockLoadSefer).not.toHaveBeenCalled();
	});

	it("swallows a speculative warm rejection — the real load owns the error", async () => {
		setLocation("/929/300?book");
		mockLoadSefer.mockReturnValueOnce(
			Promise.reject(new Error("network down")),
		);
		warmSeferBookResources();
		// Let the rejection settle; an unhandled rejection would fail the test run.
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(mockLoadSefer).toHaveBeenCalled();
	});
});

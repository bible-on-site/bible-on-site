/** @jest-environment jsdom */
import { BOOK_VIEW_BOOTSTRAP_JS } from "@/lib/book-view-bootstrap";

function runBootstrap() {
	// biome-ignore lint/security/noGlobalEval: the test evaluates the exact inline bootstrap the layout serves
	eval(BOOK_VIEW_BOOTSTRAP_JS);
}

function setLocation(url: string) {
	window.history.replaceState(null, "", url);
}

beforeEach(() => {
	localStorage.clear();
	delete document.documentElement.dataset.bookView;
	setLocation("/929/300");
});

describe("book view bootstrap", () => {
	it("hides the flat chapter when the URL declares book mode", () => {
		setLocation("/929/300?book");
		runBootstrap();
		expect(document.documentElement.dataset.bookView).toBe("");
	});

	it("hides the flat chapter for a stored book preference", () => {
		localStorage.setItem("perekViewMode", "book");
		runBootstrap();
		expect(document.documentElement.dataset.bookView).toBe("");
	});

	it("leaves the flat chapter visible for a plain navigation", () => {
		runBootstrap();
		expect(document.documentElement.dataset.bookView).toBeUndefined();
	});

	it("leaves the flat chapter visible when a pasuk citation overrides the preference", () => {
		localStorage.setItem("perekViewMode", "book");
		setLocation("/929/300#pasuk-3");
		runBootstrap();
		expect(document.documentElement.dataset.bookView).toBeUndefined();
	});

	it("hides the flat chapter despite a pasuk citation when the URL declares book mode", () => {
		setLocation("/929/300?book#pasuk-3");
		runBootstrap();
		expect(document.documentElement.dataset.bookView).toBe("");
	});

	it("leaves the flat chapter visible below the tablet viewport width", () => {
		const original = window.innerWidth;
		window.innerWidth = 500;
		try {
			setLocation("/929/300?book");
			runBootstrap();
			expect(document.documentElement.dataset.bookView).toBeUndefined();
		} finally {
			window.innerWidth = original;
		}
	});

	it("survives a localStorage failure", () => {
		jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
			throw new Error("denied");
		});
		expect(() => runBootstrap()).not.toThrow();
		jest.restoreAllMocks();
	});
});

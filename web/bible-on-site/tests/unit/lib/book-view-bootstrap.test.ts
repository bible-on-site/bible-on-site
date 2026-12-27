/**
 * @jest-environment jsdom
 * @jest-environment-options {"runScripts": "dangerously"}
 */
import { BOOK_VIEW_BOOTSTRAP_JS } from "@/lib/book-view-bootstrap";

// Execute the bootstrap exactly the way the document does: an inline script
// element. No eval, no Function constructor — the same parser path that
// production serves.
function runBootstrap() {
	const el = document.createElement("script");
	el.dataset.bookFile = "/generated/sefarim/example.json";
	el.textContent = BOOK_VIEW_BOOTSTRAP_JS;
	document.body.appendChild(el);
}

function setLocation(url: string) {
	window.history.replaceState(null, "", url);
}

beforeEach(() => {
	localStorage.clear();
	delete document.documentElement.dataset.bookView;
	delete document.documentElement.dataset.bookViewOwned;
	document.head.querySelector('link[rel="preload"]')?.remove();
	setLocation("/929/300");
});

describe("book view bootstrap", () => {
	it("hides the flat chapter when the URL declares book mode", () => {
		setLocation("/929/300?book");
		runBootstrap();
		expect(document.documentElement.dataset.bookView).toBe("");
		const preload = document.head.querySelector<HTMLLinkElement>(
			'link[rel="preload"]',
		);
		expect(preload).toHaveAttribute("href", "/generated/sefarim/example.json");
		expect(preload?.as).toBe("fetch");
		expect(preload?.crossOrigin).toBe("anonymous");
	});

	it("hides the flat chapter for a stored book preference", () => {
		localStorage.setItem("perekViewMode", "book");
		runBootstrap();
		expect(document.documentElement.dataset.bookView).toBe("");
	});

	it("leaves the flat chapter visible for a plain navigation", () => {
		runBootstrap();
		expect(document.documentElement.dataset.bookView).toBeUndefined();
		expect(document.head.querySelector('link[rel="preload"]')).toBeNull();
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

	it("un-hides the flat chapter when a script error arrives before ownership", () => {
		setLocation("/929/300?book");
		runBootstrap();
		expect(document.documentElement.dataset.bookView).toBe("");
		window.dispatchEvent(new Event("error"));
		expect(document.documentElement.dataset.bookView).toBeUndefined();
	});

	it("keeps the flat chapter hidden through errors once the composite owns it", () => {
		setLocation("/929/300?book");
		runBootstrap();
		document.documentElement.dataset.bookViewOwned = "";
		window.dispatchEvent(new Event("error"));
		expect(document.documentElement.dataset.bookView).toBe("");
	});

	it("survives a localStorage failure", () => {
		jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
			throw new Error("denied");
		});
		expect(() => runBootstrap()).not.toThrow();
		jest.restoreAllMocks();
	});
});

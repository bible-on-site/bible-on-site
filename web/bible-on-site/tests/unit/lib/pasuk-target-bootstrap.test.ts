/**
 * @jest-environment jsdom
 * @jest-environment-options {"runScripts": "dangerously"}
 */
import { PASUK_TARGET_BOOTSTRAP_JS } from "@/lib/pasuk-target-bootstrap";

function runBootstrap(article: HTMLElement) {
	const script = document.createElement("script");
	script.textContent = PASUK_TARGET_BOOTSTRAP_JS;
	article.appendChild(script);
}

function setLocation(url: string) {
	window.history.replaceState(null, "", url);
}

function articleWithVerse() {
	const article = document.createElement("article");
	const verse = document.createElement("span");
	verse.id = "pasuk-12";
	article.appendChild(verse);
	document.body.appendChild(article);
	return { article, verse };
}

const scrollIntoView = jest.fn();

beforeEach(() => {
	document.body.innerHTML = "";
	localStorage.clear();
	setLocation("/929/350");
	scrollIntoView.mockClear();
	Element.prototype.scrollIntoView = scrollIntoView;
});

describe("pasuk target bootstrap", () => {
	it("marks a valid direct-child hash target before hydration", () => {
		setLocation("/929/350#pasuk-12");
		const { article, verse } = articleWithVerse();

		runBootstrap(article);

		expect(verse).toHaveAttribute("data-pasuk-highlight", "");
		expect(verse).toHaveAttribute("aria-current", "location");
		expect(scrollIntoView).toHaveBeenCalledWith({
			behavior: "instant",
			block: "start",
		});
	});

	it("keeps the runtime digit classes intact", () => {
		setLocation("/929/350#pasuk-12");
		const { article, verse } = articleWithVerse();

		runBootstrap(article);

		expect(verse).toHaveAttribute("aria-current", "location");
		expect(PASUK_TARGET_BOOTSTRAP_JS).toContain(String.raw`[1-9]\d*`);
		expect(PASUK_TARGET_BOOTSTRAP_JS.toLowerCase()).not.toContain("</script");
	});

	it.each(["#pasuk-0", "#pasuk-12-extra", "#pasuk", "#other-12"])(
		"ignores unsupported hash %s",
		(hash) => {
			setLocation(`/929/350${hash}`);
			const { article, verse } = articleWithVerse();

			runBootstrap(article);

			expect(verse).not.toHaveAttribute("data-pasuk-highlight");
			expect(verse).not.toHaveAttribute("aria-current");
		},
	);

	it("does not select a same-id element outside the article", () => {
		setLocation("/929/350#pasuk-12");
		const article = document.createElement("article");
		const outside = document.createElement("span");
		outside.id = "pasuk-12";
		document.body.append(outside, article);

		runBootstrap(article);

		expect(outside).not.toHaveAttribute("data-pasuk-highlight");
		expect(outside).not.toHaveAttribute("aria-current");
	});

	it("survives a missing target without throwing", () => {
		setLocation("/929/350#pasuk-12");
		const article = document.createElement("article");
		document.body.appendChild(article);

		expect(() => runBootstrap(article)).not.toThrow();
		expect(document.querySelector("[aria-current]")).toBeNull();
	});
});

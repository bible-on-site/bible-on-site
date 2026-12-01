/** @jest-environment jsdom */
import {
	applyTanahpediaLinkPreferences,
	normalizeTanahpediaEntryKey,
	setTanahpediaLinkEnabled,
	tanahpediaEntryKeyFromHref,
} from "@/lib/tanahpedia/link-preferences";

const preferences = (
	tanahpediaPesukim: "off" | "first" | "all" = "all",
	tanahpediaArticles: "off" | "first" | "all" = "all",
) => ({ tanahpediaPesukim, tanahpediaArticles });

const hrefs = () =>
	[...document.querySelectorAll("a")].map((a) => a.getAttribute("href"));

beforeEach(() => {
	document.body.innerHTML = "";
});

function appendAnchor(
	attributes: Record<string, string>,
	parent: ParentNode = document.body,
	text = "entry",
): HTMLAnchorElement {
	const anchor = document.createElement("a");
	for (const [name, value] of Object.entries(attributes))
		anchor.setAttribute(name, value);
	anchor.textContent = text;
	parent.append(anchor);
	return anchor;
}

function appendScope(
	tagName: "article" | "div",
	scopeAttribute: string,
): HTMLElement {
	const scope = document.createElement(tagName);
	scope.setAttribute(scopeAttribute, "");
	document.body.append(scope);
	return scope;
}

describe("tanahpediaEntryKeyFromHref", () => {
	it("normalizes canonical and legacy alias entry targets", () => {
		const encoded = encodeURIComponent("ישראל");
		expect(
			tanahpediaEntryKeyFromHref(`/pedia/${encoded}/`, "http://localhost/"),
		).toBe("ישראל");
		expect(
			tanahpediaEntryKeyFromHref(
				"/tanahpedia/jerusalem?from=article",
				"http://localhost/",
			),
		).toBe("ירושלים");
		expect(
			tanahpediaEntryKeyFromHref("/pedia/jerusalem", "http://localhost/"),
		).toBe("ירושלים");
		expect(
			tanahpediaEntryKeyFromHref(
				`/tanahpedia/entry/${encoded}#entry-occurrences-heading`,
				"http://localhost/",
			),
		).toBe("ישראל");
		expect(normalizeTanahpediaEntryKey(encoded)).toBe("ישראל");
		expect(
			tanahpediaEntryKeyFromHref(
				`https://xn--febl3a.co.il/pedia/${encoded}`,
				"https://xn--febl3a.com/",
			),
		).toBe("ישראל");
	});

	it.each(["#fn-1", "  #section", "?mode=compact", "", "  "])(
		"leaves same-page navigation %j outside link density",
		(href) => {
			expect(
				tanahpediaEntryKeyFromHref(href, "http://localhost/pedia/entry"),
			).toBeNull();
		},
	);

	it("rejects external, non-entry and malformed targets", () => {
		expect(
			tanahpediaEntryKeyFromHref(
				"https://example.com/pedia/ישראל",
				"http://localhost/",
			),
		).toBeNull();
		expect(
			tanahpediaEntryKeyFromHref("/929/1", "http://localhost/"),
		).toBeNull();
		expect(
			tanahpediaEntryKeyFromHref(
				`/tanahpedia/${encodeURIComponent("ישראל")}`,
				"http://localhost/",
			),
		).toBeNull();
		expect(
			tanahpediaEntryKeyFromHref(
				`/tanahpedia/entry/${encodeURIComponent("מקומות")}`,
				"http://localhost/",
			),
		).toBeNull();
		expect(
			tanahpediaEntryKeyFromHref("/pedia/a/b", "http://localhost/"),
		).toBeNull();
		expect(
			tanahpediaEntryKeyFromHref(
				`/pedia/${encodeURIComponent("מקומות")}`,
				"http://localhost/",
			),
		).toBeNull();
		expect(
			tanahpediaEntryKeyFromHref(
				"ftp://xn--febl3a.co.il/pedia/ישראל",
				"https://xn--febl3a.com/",
			),
		).toBeNull();
		const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
		try {
			expect(
				tanahpediaEntryKeyFromHref("/pedia/%E0%A4%A", "http://localhost/"),
			).toBe("%E0%A4%A");
			expect(
				tanahpediaEntryKeyFromHref("http://[", "http://localhost/"),
			).toBeNull();
			expect(warn).toHaveBeenCalledWith(
				"Malformed Tanahpedia entry escape",
				expect.anything(),
			);
			expect(warn).toHaveBeenCalledWith(
				"Malformed Tanahpedia entry reference",
				expect.anything(),
			);
		} finally {
			warn.mockRestore();
		}
	});
});

describe("applyTanahpediaLinkPreferences", () => {
	it("keeps only first pesukim occurrences independently in repeated scopes", () => {
		const firstScope = appendScope("article", "data-tanahpedia-pesukim-scope");
		appendAnchor(
			{ "data-tanahpedia-entry": "אלהים", href: "/pedia/x" },
			firstScope,
			"א1",
		);
		appendAnchor(
			{ "data-tanahpedia-entry": "ישראל", href: "/pedia/y" },
			firstScope,
			"י1",
		);
		appendAnchor(
			{ "data-tanahpedia-entry": "אלהים", href: "/pedia/x" },
			firstScope,
			"א2",
		);
		const secondScope = appendScope("article", "data-tanahpedia-pesukim-scope");
		appendAnchor(
			{ "data-tanahpedia-entry": "אלהים", href: "/pedia/x" },
			secondScope,
			"א again",
		);
		applyTanahpediaLinkPreferences(document, preferences("first", "all"));
		expect(hrefs()).toEqual(["/pedia/x", "/pedia/y", null, "/pedia/x"]);
	});

	it("treats canonical and query-variant /pedia URLs as one article entry while leaving other links usable", () => {
		const scope = document.createElement("div");
		scope.setAttribute("data-tanahpedia-article-scope", "");
		for (const [href, text] of [
			[`/pedia/${encodeURIComponent("ישראל")}`, "canonical"],
			["/929/1", "citation"],
			[
				`https://example.com/pedia/${encodeURIComponent("ישראל")}`,
				"external",
			],
			[`/pedia/${encodeURIComponent("ישראל")}?x=1`, "query repeat"],
			[`/pedia/${encodeURIComponent("אלהים")}`, "second entry"],
			["#footnote-1", "footnote"],
		]) {
			const anchor = document.createElement("a");
			anchor.href = href;
			anchor.textContent = text;
			scope.append(anchor);
		}
		document.body.append(scope);
		applyTanahpediaLinkPreferences(document, preferences("off", "first"));
		expect(hrefs()).toEqual([
			`/pedia/${encodeURIComponent("ישראל")}`,
			"/929/1",
			`https://example.com/pedia/${encodeURIComponent("ישראל")}`,
			null,
			`/pedia/${encodeURIComponent("אלהים")}`,
			"#footnote-1",
		]);
	});

	it("turns every eligible occurrence off and restores canonical hrefs plus the original tabindex", () => {
		const scope = appendScope("div", "data-tanahpedia-article-scope");
		appendAnchor(
			{ href: "/pedia/ישראל", tabindex: "0" },
			scope,
			"first",
		);
		appendAnchor({ href: "/pedia/ישראל?x=1" }, scope, "second");
		applyTanahpediaLinkPreferences(document, preferences("all", "off"));
		expect(hrefs()).toEqual([null, null]);
		expect(document.querySelector("a")?.hasAttribute("tabindex")).toBe(false);

		applyTanahpediaLinkPreferences(document, preferences("all", "all"));
		expect(hrefs()).toEqual([
			`/pedia/${encodeURIComponent("ישראל")}`,
			`/pedia/${encodeURIComponent("ישראל")}`,
		]);
		expect(document.querySelector("a")?.getAttribute("tabindex")).toBe("0");
	});

	it("uses the root element itself as a scope and re-enters first occurrences statelessly", () => {
		const scope = appendScope("article", "data-tanahpedia-pesukim-scope");
		appendAnchor(
			{ "data-tanahpedia-entry": "א", href: "/pedia/a" },
			scope,
			"1",
		);
		appendAnchor(
			{ "data-tanahpedia-entry": "א", href: "/pedia/a" },
			scope,
			"2",
		);
		applyTanahpediaLinkPreferences(scope, preferences("first", "all"));
		expect(hrefs()).toEqual(["/pedia/a", null]);
		applyTanahpediaLinkPreferences(scope, preferences("first", "all"));
		expect(hrefs()).toEqual(["/pedia/a", null]);
	});
});

describe("setTanahpediaLinkEnabled", () => {
	it("does not restore a stored non-entry javascript destination", () => {
		const anchor = appendAnchor({
			"data-tanahpedia-link-disabled": "",
			"data-tanahpedia-original-href": "javascript:alert(1)",
		});
		setTanahpediaLinkEnabled(anchor, true);
		expect(anchor.getAttribute("href")).toBeNull();
	});

	it("restores an author-targeted entry fragment", () => {
		const anchor = appendAnchor({
			href: "/pedia/אברהם#entry-occurrences-heading",
		});
		setTanahpediaLinkEnabled(anchor, false);
		expect(anchor.getAttribute("href")).toBeNull();
		setTanahpediaLinkEnabled(anchor, true);
		expect(anchor.getAttribute("href")).toBe(
			`/pedia/${encodeURIComponent("אברהם")}#entry-occurrences-heading`,
		);
	});

	it("restores a percent-encoded Hebrew section fragment", () => {
		const fragment = encodeURIComponent("מקורות-ראשונים");
		const anchor = appendAnchor({ href: `/pedia/אברהם#${fragment}` });
		setTanahpediaLinkEnabled(anchor, false);
		setTanahpediaLinkEnabled(anchor, true);
		expect(anchor.getAttribute("href")).toBe(
			`/pedia/${encodeURIComponent("אברהם")}#${fragment}`,
		);
	});

	it("does not restore a malformed percent-encoded fragment", () => {
		const anchor = appendAnchor({ href: "/pedia/אברהם#%E0%A4%A" });
		const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
		try {
			setTanahpediaLinkEnabled(anchor, false);
			setTanahpediaLinkEnabled(anchor, true);
			expect(anchor.getAttribute("href")).toBe(
				`/pedia/${encodeURIComponent("אברהם")}`,
			);
			expect(warn).toHaveBeenCalledWith(
				"Malformed Tanahpedia fragment escape",
				expect.anything(),
			);
		} finally {
			warn.mockRestore();
		}
	});

	it("does not restore a non-identifier fragment", () => {
		const anchor = appendAnchor({
			href: "/pedia/אברהם#x'onmouseover=alert(1)",
		});
		setTanahpediaLinkEnabled(anchor, false);
		setTanahpediaLinkEnabled(anchor, true);
		expect(anchor.getAttribute("href")).toBe(
			`/pedia/${encodeURIComponent("אברהם")}`,
		);
	});

	it("is idempotent and does not invent a tabindex when none existed", () => {
		const anchor = appendAnchor({ href: "/pedia/a" });
		setTanahpediaLinkEnabled(anchor, false);
		setTanahpediaLinkEnabled(anchor, false);
		expect(anchor.getAttribute("href")).toBeNull();
		setTanahpediaLinkEnabled(anchor, true);
		setTanahpediaLinkEnabled(anchor, true);
		expect(anchor.getAttribute("href")).toBe("/pedia/a");
		expect(anchor.hasAttribute("tabindex")).toBe(false);
	});
});

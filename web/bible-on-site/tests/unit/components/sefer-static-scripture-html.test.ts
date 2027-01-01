/** @jest-environment jsdom */
import {
	buildSeferStaticScriptureHtml,
	seferStaticTanahpediaHref,
} from "@/app/929/[number]/components/sefer-static-scripture-html";

const classes = {
	verse: "sefer-verse",
	pasuk: "sefer-pasuk",
	pasukNum: "sefer-pasuk-num",
	qri: "sefer-qri",
	tanahpediaLink: "sefer-tanahpedia-link",
};

function sourceArticle(innerHTML: string): HTMLElement {
	const article = document.createElement("article");
	article.innerHTML = innerHTML;
	return article;
}

function rendered(html: string): HTMLElement {
	const container = document.createElement("article");
	container.innerHTML = html;
	return container;
}

describe("buildSeferStaticScriptureHtml", () => {
	it("reuses flat pesukim markup with sefer shell attributes and classes", () => {
		const source = sourceArticle(`
			<span id="pasuk-1" data-pasuk-highlight data-pasuk-target="">
				<span class="flat-num">א</span>
				<span class="flat-qri"><span data-qri-label=""></span>קְרִי</span>
				<a href="/pedia/%D7%99%D7%A8%D7%95%D7%A9%D7%9C%D7%9D" class="flat-link" data-tanahpedia-entry="ירושלם" tabindex="0"><span data-niqqud="1">יְרוּשָׁלַ‍ִם</span></a>
			</span>
			<figure><img src="illustration.webp" alt=""></figure>
			<script>window.test = true</script>
			<span id="pasuk-2"><span class="flat-num">ב</span> שָׁם </span>
		`);

		const html = buildSeferStaticScriptureHtml(source, classes);
		expect(html).not.toBeNull();
		const container = rendered(html as string);
		const first = container.querySelector('[data-sefer-pasuk="1"]');
		expect(first).not.toBeNull();
		expect(first).toHaveClass("sefer-verse");
		expect(first).not.toHaveAttribute("id");
		expect(first).not.toHaveAttribute("data-pasuk-highlight");
		expect(first).not.toHaveAttribute("data-pasuk-target");
		const number = first?.querySelector(".sefer-pasuk > .sefer-pasuk-num");
		expect(number).toHaveTextContent("א");
		expect(container.querySelector("[data-qri-label]")?.parentElement).toHaveClass(
			"sefer-qri",
		);
		const anchor = container.querySelector("a[data-tanahpedia-entry]");
		expect(anchor).toHaveClass("sefer-tanahpedia-link");
		expect(anchor).toHaveAttribute("href", "/pedia/%D7%99%D7%A8%D7%95%D7%A9%D7%9C%D7%9D");
		expect(anchor).toHaveAttribute("tabindex", "0");
		expect(container.querySelector("script")).toBeNull();
		expect(container.querySelector("figure")).toBeNull();
		expect(container.querySelector("[id]")).toBeNull();
		expect(container.querySelector('[data-sefer-pasuk="2"]')).toHaveTextContent("ב שָׁם");
		expect(container.querySelector("[data-niqqud='1']")).toHaveTextContent(
			"יְרוּשָׁלַ‍ִם",
		);
	});

	it("returns null when the flat article has no pasuk targets", () => {
		expect(buildSeferStaticScriptureHtml(sourceArticle("<p>intro</p>"), classes)).toBeNull();
	});

	it("ignores malformed pasuk-like identifiers", () => {
		expect(
			buildSeferStaticScriptureHtml(
				sourceArticle('<span id="pasuk-extra">text</span>'),
				classes,
			),
		).toBeNull();
	});

	it("keeps pasuk text when its number element is absent", () => {
		const html = buildSeferStaticScriptureHtml(
			sourceArticle('<span id="pasuk-1">א ב</span>'),
			classes,
		);
		const container = rendered(html as string);
		expect(container.querySelector('[data-sefer-pasuk="1"]')).toHaveTextContent("א ב");
		expect(container.querySelector(".sefer-pasuk-num")).toBeNull();
	});
});

describe("seferStaticTanahpediaHref", () => {
	it("finds an internal entry href from nested cloned content", () => {
		const container = rendered(`
			<a href="/pedia/%D7%90%D7%95%D7%A8" data-tanahpedia-entry="אור"><span>אוֹר</span></a>
		`);
		expect(
			seferStaticTanahpediaHref(container.querySelector("span")),
		).toBe("/pedia/%D7%90%D7%95%D7%A8");
	});

	it("rejects non-entry, external, disabled, and missing targets", () => {
		const container = rendered(`
			<a href="https://example.com/pedia/x" data-tanahpedia-entry="חוץ"><span>חוץ</span></a>
			<a href="/pedia/disabled" data-tanahpedia-entry="כבוי" data-tanahpedia-link-disabled><span>כבוי</span></a>
			<span>plain</span>
		`);
		const spans = container.querySelectorAll("span");
		expect(seferStaticTanahpediaHref(spans[0])).toBeNull();
		expect(seferStaticTanahpediaHref(spans[1])).toBeNull();
		expect(seferStaticTanahpediaHref(spans[2])).toBeNull();
		expect(seferStaticTanahpediaHref(null)).toBeNull();
	});
});

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
	countArticleHtmlBlocks,
	countHtmlBlocks,
	countTextWords,
	decodeEntities,
	estimateReadingSeconds,
	htmlToPlainText,
	htmlToReadableSegments,
	normalizeForCount,
	pasukCountedText,
	READING_METRICS_CALC_VERSION,
	READING_METRICS_UNICODE_VERSION,
	READING_WORDS_PER_MINUTE,
	stripScriptsAndStyles,
} from "../../../../shared/reading-metrics/index";

describe("estimateReadingSeconds", () => {
	it("computes ceil(wordCount * 60 / wpm)", () => {
		expect(estimateReadingSeconds(220)).toBe(60);
		expect(estimateReadingSeconds(221)).toBe(61);
		expect(estimateReadingSeconds(1)).toBe(1);
		expect(estimateReadingSeconds(440)).toBe(120);
	});

	it("returns 0 for a verified-empty body", () => {
		expect(estimateReadingSeconds(0)).toBe(0);
		expect(estimateReadingSeconds(-5)).toBe(0);
	});

	it("uses the shared Hebrew baseline of 220 wpm", () => {
		expect(READING_WORDS_PER_MINUTE).toBe(220);
		expect(READING_METRICS_CALC_VERSION).toBe(2);
	});
});

describe("normalizeForCount", () => {
	it("strips niqqud and taamim without splitting words", () => {
		expect(normalizeForCount("בְּרֵאשִׁ֖ית")).toBe("בראשית");
		expect(normalizeForCount("בָּרָ֣א אֱלֹהִ֑ים")).toBe("ברא אלהים");
	});

	it("drops quotes so abbreviations stay single words", () => {
		expect(normalizeForCount('תנ"ך')).toBe("תנך");
		expect(normalizeForCount('שליט"א')).toBe("שליטא");
		expect(normalizeForCount("שמואל א'")).toBe("שמואל א");
	});

	it("treats maqaf and hyphen as intra-word joiners", () => {
		expect(normalizeForCount("בית־לחם")).toBe("בית־לחם");
		expect(normalizeForCount("well-known")).toBe("well-known");
	});

	it("collapses punctuation and whitespace to separators", () => {
		expect(normalizeForCount("  שלום,   עולם! ")).toBe("שלום עולם");
		expect(normalizeForCount("א:ב")).toBe("א ב");
		expect(normalizeForCount("א ב")).toBe("א ב");
	});

	it("uses the pinned Unicode 18 contract for late-assigned letters and numbers", () => {
		// Arabic Extended-B, Wancho and Garay postdate the stale Rust
		// unicode_categories table. Host regexes must not decide these — the
		// generated table does.
		expect(countTextWords("\u{0870}")).toBe(1);
		expect(countTextWords("\u{1e2c0}")).toBe(1);
		expect(countTextWords("\u{10d40}")).toBe(1);
		expect(READING_METRICS_UNICODE_VERSION).toBe("18.0.0");
	});

	it("applies pinned canonical decomposition including algorithmic Hangul", () => {
		expect(normalizeForCount("\u{2126}")).toBe("Ω");
		expect(normalizeForCount("\u{212b}")).toBe("A");
		expect(normalizeForCount("가")).toBe("가");
		expect(normalizeForCount("각")).toBe("각");
	});

	it("matches the Rust Unicode normalization parity digest", () => {
		// Prime-strided coverage of the whole scalar space plus the sensitive
		// cases above. The Rust unit test hashes this exact UTF-8 stream.
		const hash = createHash("sha256");
		const update = (codePoint: number) => {
			hash.update(codePoint.toString(16));
			hash.update("=");
			hash.update(normalizeForCount(String.fromCodePoint(codePoint)));
			hash.update("\n");
		};
		for (let codePoint = 0; codePoint <= 0x10ffff; codePoint += 251) {
			if (codePoint >= 0xd800 && codePoint <= 0xdfff) continue;
			update(codePoint);
		}
		for (const codePoint of [
			0x0870, 0x1e2c0, 0x10d40, 0x2126, 0x212b, 0xac00, 0xac01, 0xd7a3,
		]) {
			update(codePoint);
		}
		expect(hash.digest("hex")).toBe(
			"2c83629f9dc2d9be814b61002fba04d821eca2c57993fea759cb6b8dd7535cbe",
		);
	});
});

describe("countTextWords", () => {
	it("counts Hebrew prose", () => {
		expect(countTextWords("בראשית ברא אלהים")).toBe(3);
	});

	it("counts maqaf-joined words as one", () => {
		expect(countTextWords("בית־לחם")).toBe(1);
		expect(countTextWords("וכל־הארץ")).toBe(1);
	});

	it("counts a standalone dash as no word", () => {
		expect(countTextWords("א - ב")).toBe(2);
		expect(countTextWords("א -ב")).toBe(2);
		expect(countTextWords("-")).toBe(0);
		expect(countTextWords("־")).toBe(0);
	});

	it("handles mixed scripts, digits and quotes", () => {
		expect(countTextWords("hello world")).toBe(2);
		expect(countTextWords("שנת 2024")).toBe(2);
		expect(countTextWords("word's end")).toBe(2);
	});

	it("returns 0 for empty input", () => {
		expect(countTextWords("")).toBe(0);
		expect(countTextWords("   ")).toBe(0);
		expect(countTextWords("…")).toBe(0);
	});
});

describe("htmlToPlainText", () => {
	it("strips markup and decodes entities", () => {
		expect(htmlToPlainText("<b>bold</b> and <i>it</i>")).toBe("bold and it");
		expect(htmlToPlainText("fish &lt; meat &amp; &gt; veg")).toBe(
			"fish < meat & > veg",
		);
		// NBSP decodes to its character; normalizeForCount maps it to a space
		// for counting.
		expect(htmlToPlainText("a&nbsp;b")).toBe(`a${String.fromCharCode(160)}b`);
		expect(countTextWords(htmlToPlainText("a&nbsp;b"))).toBe(2);
		expect(htmlToPlainText("&#65;&#x42;")).toBe("AB");
	});

	it("removes script and style blocks with their content", () => {
		expect(htmlToPlainText("x<script>alert(1)</script>y")).toBe("xy");
		expect(htmlToPlainText("x<SCRIPT>alert(1)</SCRIPT>y")).toBe("xy");
		expect(htmlToPlainText("a<style>x{}</style>b")).toBe("ab");
		expect(htmlToPlainText("a<scriptx>y</scriptx>b")).toBe("ayb");
	});

	it("keeps literal angle brackets that cannot start tags", () => {
		expect(htmlToPlainText("a < b")).toBe("a < b");
		expect(htmlToPlainText("dangling <")).toBe("dangling <");
		expect(htmlToPlainText("unclosed <b text")).toBe("unclosed <b text");
	});

	it("treats block boundaries as separators", () => {
		expect(htmlToPlainText("<p>one</p><p>two</p>")).toBe("one two");
		expect(htmlToPlainText("a<br>b")).toBe("a b");
		expect(htmlToPlainText("<div>x</div>tail")).toBe("x tail");
	});
});

describe("htmlToReadableSegments", () => {
	it("splits at block closes and void breaks", () => {
		expect(htmlToReadableSegments("<p>א</p><p>ב</p>")).toEqual(["א", "ב"]);
		expect(htmlToReadableSegments("a<br>b")).toEqual(["a", "b"]);
		expect(htmlToReadableSegments("<ul><li>x</li><li>y</li></ul>")).toEqual([
			"x",
			"y",
		]);
	});

	it("keeps inline markup inside one block", () => {
		expect(htmlToReadableSegments("<p>a <b>bold</b> c</p>")).toEqual([
			"a bold c",
		]);
	});
});

describe("decodeEntities", () => {
	it("decodes named and numeric entities", () => {
		expect(decodeEntities("&quot;q&quot;")).toBe('"q"');
		expect(decodeEntities("&#39; &#x27;")).toBe("' '");
	});

	it("decodes every surrogate reference independently as U+FFFD", () => {
		expect(decodeEntities("&#xD800;")).toBe("\ufffd");
		expect(decodeEntities("&#55296;")).toBe("\ufffd");
		expect(decodeEntities("&#xD800;&#xDC00;")).toBe("\ufffd\ufffd");
		expect(countTextWords(decodeEntities("&#xD800;&#xDC00;"))).toBe(0);
	});

	it("keeps exact adjacent-surrogate hash and count parity with Rust", () => {
		const adjacent = htmlToPlainText("<p>a&#xD800;&#xDC00;b</p>");
		expect(adjacent).toBe("a\ufffd\ufffdb");
		expect(createHash("sha256").update(adjacent, "utf8").digest("hex")).toBe(
			"df6bc292638d56dc79730424c8c70e0b90271d0ee49a96462e3b1c2fbc37b810",
		);
		expect(countTextWords(adjacent)).toBe(2);
		const isolated = htmlToPlainText("<p>a&#xD800;b</p>");
		expect(isolated).toBe("a\ufffdb");
		expect(createHash("sha256").update(isolated, "utf8").digest("hex")).toBe(
			"05087813392efc16fe8ff448920c6328e53af865df39419436659d9ffda90f7b",
		);
		expect(countTextWords(isolated)).toBe(2);
	});

	it("still decodes non-surrogate astral numeric references as scalars", () => {
		expect(decodeEntities("&#x10000;")).toBe("\u{10000}");
		expect(countTextWords(decodeEntities("&#x10000;"))).toBe(1);
	});

	it("leaves unknown, unterminated and out-of-range entities literal", () => {
		expect(decodeEntities("&bogus;")).toBe("&bogus;");
		expect(decodeEntities("&#x110000;")).toBe("&#x110000;");
		expect(decodeEntities("no &amp entity here")).toBe("no &amp entity here");
	});
});

describe("stripScriptsAndStyles", () => {
	it("is a no-op without '<'", () => {
		expect(stripScriptsAndStyles("plain text")).toBe("plain text");
	});

	it("keeps positions after characters whose lowercase mapping expands", () => {
		// U+0130 lowercases to a multi-code-unit sequence; positions in a
		// lowercased copy would no longer be positions in the original string.
		expect(stripScriptsAndStyles("İ<script>hidden</script> גלוי")).toBe(
			"İ גלוי",
		);
		expect(htmlToPlainText("<p>İ</p><script>hidden</script><p>גלוי</p>")).toBe(
			"İ גלוי",
		);
	});

	it("skips closing-tag lookalikes followed by Unicode or identifier chars", () => {
		expect(
			stripScriptsAndStyles(
				'<script>const s = "</scriptש";</script><p>גלוי</p>',
			),
		).toBe("<p>גלוי</p>");
		expect(
			htmlToPlainText('<script>const s = "</scriptש";</script><p>גלוי</p>'),
		).toBe("גלוי");
		expect(stripScriptsAndStyles("<style>/* </stylex> */</style>גלוי")).toBe(
			"גלוי",
		);
		expect(stripScriptsAndStyles('keep<script>const s = "</scriptש";')).toBe(
			"keep",
		);
	});

	it("consumes closing tags with trailing whitespace or slash through '>'", () => {
		expect(stripScriptsAndStyles("<script>hidden</script  \n>גלוי")).toBe(
			"גלוי",
		);
		expect(stripScriptsAndStyles("<style>hidden</style\t/>גלוי")).toBe("גלוי");
		expect(stripScriptsAndStyles("keep<script>x</script  ")).toBe("keep");
		expect(stripScriptsAndStyles("keep<script>x</script")).toBe("keep");
	});

	it("consumes unterminated script/style raw text through EOF", () => {
		expect(htmlToPlainText("<p>before</p><script>var x")).toBe("before");
		expect(htmlToPlainText("<p>before</p><style>.hidden{}")).toBe("before");
		expect(
			htmlToPlainText(
				"<p>before</p><script>hidden</scriptx><p>also hidden</p>",
			),
		).toBe("before");
		expect(
			htmlToPlainText(
				"<p>before</p><script>hidden</scriptש><p>also hidden</p>",
			),
		).toBe("before");
		expect(htmlToReadableSegments("<p>before</p><script>var x")).toEqual([
			"before",
		]);
		expect(countHtmlBlocks("<p>before</p><script>var x")).toEqual({
			wordCount: 1,
			blocks: [1],
		});
	});

	it("does not treat close lookalikes inside opening-tag attributes as raw-text closes", () => {
		const scripted =
			'<script type="</script>"><p>Hidden words</p></script><p>Visible words</p>';
		expect(stripScriptsAndStyles(scripted)).toBe("<p>Visible words</p>");
		expect(htmlToPlainText(scripted)).toBe("Visible words");
		expect(
			htmlToPlainText(
				"<style data-close='</style>'>hidden</style><p>Visible words</p>",
			),
		).toBe("Visible words");
		expect(
			htmlToPlainText(
				'<p>before</p><script type="unterminated>hidden</script><p>still hidden</p>',
			),
		).toBe("before");
	});

	it("still resumes after a valid script/style close tag", () => {
		expect(
			htmlToPlainText("<p>before</p><script>hidden</SCRIPT><p>after</p>"),
		).toBe("before after");
		expect(
			htmlToPlainText("<p>before</p><script>hidden</script ><p>after</p>"),
		).toBe("before after");
		expect(
			htmlToPlainText("<p>before</p><style>hidden</style><p>after</p>"),
		).toBe("before after");
	});

	it("keeps hyphenated script/style custom elements visible", () => {
		const html =
			"<style-note><p>First paragraph</p></style-note><p>Second paragraph</p>";
		expect(htmlToPlainText(html)).toBe("First paragraph Second paragraph");
		expect(countHtmlBlocks(html)).toEqual({
			wordCount: 4,
			blocks: [2, 2],
		});
		expect(
			htmlToPlainText("<script-note><p>Visible words</p></script-note>"),
		).toBe("Visible words");
		const customWithQuotedGt =
			'<style-note title="Score > target"></style-note><style>p { color: black }</style><p>Visible words</p>';
		expect(htmlToPlainText(customWithQuotedGt)).toBe("Visible words");
		expect(countHtmlBlocks(customWithQuotedGt)).toEqual({
			wordCount: 2,
			blocks: [2],
		});
		expect(htmlToPlainText('<style-note title="Score > target')).toBe(
			'<style-note title="Score > target',
		);
	});

	it("skips HTML comments so commented script tags do not hide following text", () => {
		const commented = "<!-- <script>draft</script --><p>Visible words</p>";
		expect(stripScriptsAndStyles(commented)).toBe(commented);
		expect(htmlToPlainText(commented)).toBe("Visible words");
		expect(
			htmlToPlainText(
				"<!-- <script>draft</script --><script>hidden</script><p>גלוי</p>",
			),
		).toBe("גלוי");
		expect(
			htmlToPlainText("<p>Before</p><!-- <script>draft</script> <p>Hidden</p>"),
		).toBe("Before");
		expect(
			htmlToPlainText("<script><!-- hidden // --></script><p>גלוי</p>"),
		).toBe("גלוי");
	});

	it("ignores comment openers inside quoted tag attributes", () => {
		expect(
			htmlToPlainText(
				'<p title="<!--">Visible words</p><style>.note { color: red }</style>',
			),
		).toBe("Visible words");
		expect(
			htmlToPlainText(
				"<p title='<!--'>Visible words</p><script>hidden()</script><!-- end -->",
			),
		).toBe("Visible words");
		expect(
			stripScriptsAndStyles(
				'<p title="a>b<!--">Visible words</p><style>.note { color: red }</style>',
			),
		).toBe('<p title="a>b<!--">Visible words</p>');
		expect(
			htmlToPlainText(
				"<p title=o'clock>Visible words</p><style>.note { color: red }</style>",
			),
		).toBe("Visible words");
		expect(
			htmlToPlainText(
				"<a href=https://example.org/?q='tis>Visible words</a><style>p { color: red }</style>",
			),
		).toBe("Visible words");
		expect(
			htmlToPlainText(
				'<a href=https://example.org/?q=\'tis title="<!--">Visible words</a><style>p { color: red }</style>',
			),
		).toBe("Visible words");
	});
});

describe("countHtmlBlocks", () => {
	it("returns zero blocks for empty content", () => {
		expect(countHtmlBlocks(null)).toEqual({ wordCount: 0, blocks: [] });
		expect(countHtmlBlocks("<p></p>")).toEqual({ wordCount: 0, blocks: [] });
	});

	it("counts blocks in document order with a matching total", () => {
		const html = "<p>אחת שתים</p><p>שלוש</p><ul><li>ארבע חמש</li></ul>";
		expect(countHtmlBlocks(html)).toEqual({
			wordCount: 5,
			blocks: [2, 1, 2],
		});
	});

	it("drops word-free blocks so only reading units are stored", () => {
		expect(countHtmlBlocks("<p>אחת</p><p></p><p>שתים</p>").blocks).toEqual([
			1, 1,
		]);
	});
});

describe("countArticleHtmlBlocks", () => {
	it("excludes canonical footnotes while ordinary headings and lists count", () => {
		const html =
			'<h2>כותרת רגילה</h2><p>ערך<sup id="fnref:1"><a class="footnote-ref" href="#fn:1">1</a></sup></p><ol><li>ראשון</li><li>שני</li></ol><ol class="footnotes"><li id="fn:1">הערה ארוכה <a class="footnote-backref" href="#fnref:1">↩</a></li></ol>';
		expect(countArticleHtmlBlocks(html).blocks).toEqual([2, 1, 1, 1]);
		expect(countArticleHtmlBlocks(html).countedText).not.toContain(
			"הערה ארוכה",
		);
	});

	it("excludes an unquoted English endnotes label exactly like the DOM parser", () => {
		const html =
			"<p>גוף</p><section aria-label=Endnotes><p>הערה ארוכה</p></section>";
		expect(countArticleHtmlBlocks(html)).toMatchObject({
			wordCount: 1,
			blocks: [1],
		});
	});

	it("excludes the legacy labelled footnote section and backlinks", () => {
		const html =
			'<p>גוף<sup id="ps90-ref-1"><a href="#ps90-note-1" role="doc-noteref">1</a></sup></p><section aria-label="הערות שוליים"><h3>הערות שוליים</h3><ol><li id="ps90-note-1" role="doc-footnote">הערה <a role="doc-backlink" href="#ps90-ref-1">↩</a></li></ol></section>';
		expect(countArticleHtmlBlocks(html)).toMatchObject({
			wordCount: 1,
			blocks: [1],
		});
	});

	it("excludes role-only endnote lists", () => {
		const html = '<p>גוף</p><ol role="doc-endnotes"><li>הערה ארוכה</li></ol>';
		expect(countArticleHtmlBlocks(html)).toMatchObject({
			wordCount: 1,
			blocks: [1],
		});
		expect(countArticleHtmlBlocks(html).countedText).not.toContain(
			"הערה ארוכה",
		);
	});

	it("excludes an unquoted doc-endnotes role exactly like the DOM parser", () => {
		const html = "<p>גוף</p><ol role=doc-endnotes><li>הערה ארוכה</li></ol>";
		expect(countArticleHtmlBlocks(html)).toMatchObject({
			wordCount: 1,
			blocks: [1],
		});
	});

	it("ignores commented-out endnotes and data attributes", () => {
		const htmlFixtures = [
			"<p>גוף</p><!-- <ol role=doc-endnotes><li>הערה ארוכה</li></ol> --><p>עוד גוף</p>",
			'<p>גוף</p><section data-aria-label=Endnotes data-role=doc-endnotes class="notendnotes"><p>עוד גוף</p></section>',
		];
		for (const html of htmlFixtures) {
			expect(countArticleHtmlBlocks(html)).toMatchObject({
				wordCount: 3,
				blocks: [1, 2],
			});
		}
	});
});

describe("pasukCountedText", () => {
	it("counts qri words and skips section marks", () => {
		const pasuk = {
			segments: [
				{ type: "qri" as const, value: "בְּרֵאשִׁ֖ית" },
				{ type: "qri" as const, value: "בָּרָ֣א" },
				{ type: "stuma" as const },
				{ type: "qri" as const, value: "אֱלֹהִ֑ים" },
			],
		};
		expect(countTextWords(pasukCountedText(pasuk))).toBe(3);
	});

	it("skips a ktiv paired with a differing qri but keeps orphan ktiv", () => {
		const paired = {
			segments: [
				{ type: "ktiv" as const, value: "abc", qriOffset: 1 },
				{ type: "qri" as const, value: "def" },
			],
		};
		expect(pasukCountedText(paired)).toBe("def");
		const orphan = {
			segments: [{ type: "ktiv" as const, value: "abc", qriOffset: 0 }],
		};
		expect(pasukCountedText(orphan)).toBe("abc");
	});

	it("glues a maqaf-final segment to the next word", () => {
		const pasuk = {
			segments: [
				{ type: "qri" as const, value: "בית־" },
				{ type: "qri" as const, value: "לחם" },
			],
		};
		expect(pasukCountedText(pasuk)).toBe("בית־לחם");
		expect(countTextWords(pasukCountedText(pasuk))).toBe(1);
	});

	it("handles segments without values", () => {
		const pasuk = {
			segments: [
				{ type: "ptuha" as const },
				{ type: "qri" as const, value: "א" },
			],
		};
		expect(pasukCountedText(pasuk)).toBe("א");
	});
});

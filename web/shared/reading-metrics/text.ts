/**
 * HTML → readable-text extraction for the shared reading-metrics contract
 * (#2607). Mirrors the corpus normalization the search index already applies
 * (`data/sefaria/pipelines/perushim-view/src/commands/search_text.rs`, ported
 * from the app's `SearchText.PlainText`): script/style blocks vanish entirely,
 * structural boundaries break text, the remaining markup drops silently, and
 * entities decode last so an encoded tag can never turn back into markup.
 *
 * The metrics contract needs block granularity on top of that stream, so the
 * scanner emits one segment per readable block instead of a single string.
 */

/**
 * Block-level elements whose close tag ends a readable block — the unit
 * stored as `*_metric_block` rows for word-weighted progress mapping.
 * Inline formatting tags (b/i/span/a/sup/…) are not boundaries.
 *
 * Exported so the website's DOM-side progress mapper splits rendered text
 * at exactly the boundaries this scanner splits stored HTML at (#3710).
 */
export const READABLE_BLOCK_TAGS = [
	"address",
	"article",
	"aside",
	"blockquote",
	"dd",
	"details",
	"dialog",
	"div",
	"dl",
	"dt",
	"fieldset",
	"figcaption",
	"figure",
	"footer",
	"form",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"header",
	"hr",
	"li",
	"main",
	"nav",
	"ol",
	"p",
	"pre",
	"section",
	"summary",
	"table",
	"tbody",
	"td",
	"tfoot",
	"th",
	"thead",
	"tr",
	"ul",
];

const BLOCK_TAGS = new Set(READABLE_BLOCK_TAGS);

/** Void tags that break text on their own (no close tag needed). */
const VOID_BREAK_TAGS = new Set(["br", "hr"]);

/** ASCII letter — a char-code range beats a one-char regex scan. */
function isAsciiLetter(ch: string): boolean {
	return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z");
}

/** Tag-name characters: ASCII letters and digits. */
function isTagNameChar(ch: string): boolean {
	return isAsciiLetter(ch) || (ch >= "0" && ch <= "9");
}

const NAMED_ENTITIES: Record<string, string> = {
	lt: "<",
	gt: ">",
	amp: "&",
	quot: '"',
	apos: "'",
	nbsp: " ",
};

/**
 * Decode the entities that appear in stored content: the standard XML set,
 * `nbsp`, and numeric (decimal/hex) references. Unknown or out-of-range
 * entities stay literal — a malformed `&#x110000;` must not throw. Following
 * HTML numeric-reference error behavior, every surrogate-valued reference is
 * independently replaced by U+FFFD, so adjacent surrogate entities can never
 * recombine into an astral scalar.
 */
export function decodeEntities(text: string): string {
	if (!text.includes("&")) return text;
	return text.replace(
		/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g,
		(entity, body: string) => {
			if (body.startsWith("#x") || body.startsWith("#X")) {
				return decodeNumeric(entity, body.slice(2), 16);
			}
			if (body.startsWith("#")) {
				return decodeNumeric(entity, body.slice(1), 10);
			}
			return NAMED_ENTITIES[body] ?? entity;
		},
	);
}

function decodeNumeric(entity: string, digits: string, radix: 10 | 16): string {
	const codePoint = Number.parseInt(digits, radix);
	if (codePoint >= 0xd800 && codePoint <= 0xdfff) return "\ufffd";
	return codePoint >= 0 && codePoint <= 0x10ffff
		? String.fromCodePoint(codePoint)
		: entity;
}

/**
 * Finds a lowercase ASCII needle case-insensitively in the original string.
 * Matching a lowercased copy would report positions in the wrong string:
 * Unicode lowercase mappings can change UTF-16 length (for example U+0130),
 * so those positions no longer slice the original text correctly.
 */
function indexOfAsciiCaseInsensitive(
	text: string,
	needle: string,
	fromIndex: number,
): number {
	const lastStart = text.length - needle.length;
	for (let start = fromIndex; start <= lastStart; start += 1) {
		let matched = true;
		for (let offset = 0; offset < needle.length; offset += 1) {
			const code = text.charCodeAt(start + offset);
			const asciiLower = code >= 65 && code <= 90 ? code + 32 : code;
			if (asciiLower !== needle.charCodeAt(offset)) {
				matched = false;
				break;
			}
		}
		if (matched) return start;
	}
	return -1;
}

function isAsciiWhitespace(code: number): boolean {
	return (
		code === 0x20 ||
		code === 0x09 ||
		code === 0x0a ||
		code === 0x0c ||
		code === 0x0d
	);
}

/**
 * Locate the index just past the `>` of a valid `</${name}...>` closing tag
 * starting at or after `from`. A closing-tag prefix followed by a non-delimiter
 * (such as `</scriptx` or `</scriptש`) is skipped so lookalikes inside
 * script/style text do not terminate the block early.
 */
function findClosingTagEnd(
	text: string,
	closePrefix: string,
	from: number,
): number {
	let search = from;
	for (;;) {
		const closePos = indexOfAsciiCaseInsensitive(text, closePrefix, search);
		if (closePos === -1) return -1;
		const afterName = closePos + closePrefix.length;
		if (afterName >= text.length) return -1;
		const nextCode = text.charCodeAt(afterName);
		if (nextCode === 0x3e /* '>' */) return afterName + 1;
		if (isAsciiWhitespace(nextCode) || nextCode === 0x2f /* '/' */) {
			const gtPos = text.indexOf(">", afterName);
			return gtPos === -1 ? -1 : gtPos + 1;
		}
		search = afterName;
	}
}

function matchScriptOrStyleOpen(text: string, lt: number): string | null {
	for (const name of ["script", "style"]) {
		const nameStart = lt + 1;
		const nameEnd = nameStart + name.length;
		if (nameEnd > text.length) continue;
		let matched = true;
		for (let offset = 0; offset < name.length; offset += 1) {
			const code = text.charCodeAt(nameStart + offset);
			const asciiLower = code >= 65 && code <= 90 ? code + 32 : code;
			if (asciiLower !== name.charCodeAt(offset)) {
				matched = false;
				break;
			}
		}
		if (!matched) continue;
		// Only EOF, `>`, `/`, or HTML whitespace end the raw-text element name.
		// Hyphenated custom elements such as `<style-note>` are ordinary tags.
		if (nameEnd >= text.length) return name;
		const nextCode = text.charCodeAt(nameEnd);
		if (
			nextCode === 0x3e /* '>' */ ||
			nextCode === 0x2f /* '/' */ ||
			isAsciiWhitespace(nextCode)
		) {
			return name;
		}
	}
	return null;
}

type TagScanState = "normal" | "beforeValue" | "unquotedValue" | "quotedValue";

/**
 * Advance from `from` (inside a tag body after `<` and its leading char) past
 * the closing `>` of a tag, ignoring `>` and comment-like text inside quoted
 * attribute values. Reports `terminated: true` only when a real unquoted `>`
 * was found.
 */
function scanTagEnd(
	text: string,
	from: number,
): { end: number; terminated: boolean } {
	let j = from;
	let state: TagScanState = "normal";
	let quote = 0;
	while (j < text.length) {
		const code = text.charCodeAt(j);
		if (state === "quotedValue") {
			if (code === quote) state = "normal";
		} else if (code === 0x3e /* '>' */) {
			return { end: j + 1, terminated: true };
		} else if (state === "normal") {
			if (code === 0x3d /* '=' */) state = "beforeValue";
		} else if (state === "beforeValue") {
			if (code === 0x22 /* '"' */ || code === 0x27 /* "'" */) {
				quote = code;
				state = "quotedValue";
			} else if (!isAsciiWhitespace(code)) {
				state = "unquotedValue";
			}
		} else if (isAsciiWhitespace(code)) {
			state = "normal";
		}
		j += 1;
	}
	return { end: text.length, terminated: false };
}

/**
 * Remove every `<script>…</script>` and `<style>…</style>` block, skipping
 * HTML comments (only outside tags and quoted attributes) so tag-like text
 * inside `<!-- … -->` cannot consume `-->` and `<!--` inside attributes cannot
 * suppress stripping of later blocks.
 */
export function stripScriptsAndStyles(text: string): string {
	if (!text.includes("<")) return text;
	let out = "";
	let i = 0;
	while (i < text.length) {
		const lt = text.indexOf("<", i);
		if (lt === -1) {
			out += text.slice(i);
			break;
		}
		out += text.slice(i, lt);
		if (text.startsWith("<!--", lt)) {
			const commentEnd = text.indexOf("-->", lt + 4);
			if (commentEnd === -1) {
				out += text.slice(lt);
				break;
			}
			const afterComment = commentEnd + 3;
			out += text.slice(lt, afterComment);
			i = afterComment;
			continue;
		}
		const name = matchScriptOrStyleOpen(text, lt);
		if (name !== null) {
			const at = lt + 1 + name.length;
			if (at >= text.length) break;
			// The raw-text scan starts only after the opening tag; a close-looking
			// sequence inside one of its quoted attributes is still attribute text.
			const { end: openEnd, terminated } = scanTagEnd(text, at);
			if (!terminated) {
				i = text.length;
				continue;
			}
			const close = `</${name}`;
			const closeEnd = findClosingTagEnd(text, close, openEnd);
			// Raw script/style text has no recovery boundary: without a valid
			// close tag it consumes the remainder of the document through EOF.
			i = closeEnd === -1 ? text.length : closeEnd;
			continue;
		}
		const next = text[lt + 1];
		if (
			next !== undefined &&
			(isAsciiLetter(next) || next === "/" || next === "!" || next === "?")
		) {
			const { end: tagEnd } = scanTagEnd(text, lt + 2);
			out += text.slice(lt, tagEnd);
			i = tagEnd;
			continue;
		}
		out += "<";
		i = lt + 1;
	}
	return out;
}

interface TagMatch {
	/** Index just past the tag's `>`. */
	end: number;
	/** Lowercased tag name ("" when the construct carried none). */
	name: string;
	closing: boolean;
}

/**
 * Parse a tag starting at `text[start] === '<'`. Returns null when the '<'
 * is literal text (not followed by a letter, '/', '!' or '?'). An
 * unterminated tag consumes to EOF and reports `terminated: false` through
 * `end === text.length` while `name` may be partial — callers then re-emit
 * the consumed span as literal text, matching the corpus convention.
 */
function parseTagAt(
	text: string,
	start: number,
): (TagMatch & { terminated: boolean }) | null {
	const next = text[start + 1];
	if (
		next === undefined ||
		!(isAsciiLetter(next) || next === "/" || next === "!" || next === "?")
	) {
		return null;
	}
	let i = start + 1;
	let closing = false;
	if (text[i] === "/") {
		closing = true;
		i += 1;
	}
	let name = "";
	while (i < text.length && isTagNameChar(text[i])) {
		name += text[i].toLowerCase();
		i += 1;
	}
	const { end, terminated } = scanTagEnd(text, i);
	return { end, name, closing, terminated };
}

/**
 * Split authored/stored HTML into readable-text segments: one per readable
 * block, in document order. Entities decode inside each segment, scripts and
 * styles never reach a segment, and every block-boundary tag (closing a
 * block element, `<br>`, `<hr>`) ends the current segment.
 */
export function htmlToReadableSegments(html: string): string[] {
	const cleaned = stripScriptsAndStyles(html);
	const segments: string[] = [];
	let current = "";
	const flush = () => {
		if (current.length > 0) {
			segments.push(current);
			current = "";
		}
	};
	let i = 0;
	while (i < cleaned.length) {
		const c = cleaned[i];
		if (c !== "<") {
			current += c;
			i += 1;
			continue;
		}
		if (cleaned.startsWith("<!--", i)) {
			const commentEnd = cleaned.indexOf("-->", i + 4);
			if (commentEnd === -1) break;
			i = commentEnd + 3;
			continue;
		}
		const tag = parseTagAt(cleaned, i);
		if (!tag) {
			current += c;
			i += 1;
			continue;
		}
		if (!tag.terminated) {
			// '<tag' dangling at EOF stays literal text.
			current += cleaned.slice(i);
			break;
		}
		if (
			(tag.closing && BLOCK_TAGS.has(tag.name)) ||
			VOID_BREAK_TAGS.has(tag.name)
		) {
			flush();
		}
		i = tag.end;
	}
	flush();
	return segments.map(decodeEntities);
}

/** Parsed open tag used for footnote-boundary recognition. */
interface FootnoteTag {
	end: number;
	name: string;
	attributes: Map<string, string>;
}

/**
 * Quote-aware open-tag scan used only for the footnote boundary. It is small,
 * but unlike a regex it knows real attribute boundaries and skips comments,
 * so `data-role` or commented-out markup cannot masquerade as endnotes.
 */
function parseFootnoteTagAt(html: string, start: number): FootnoteTag | null {
	const next = html[start + 1];
	if (!next || !isAsciiLetter(next)) return null;
	let i = start + 1;
	let name = "";
	while (i < html.length && isTagNameChar(html[i])) {
		name += html[i].toLowerCase();
		i += 1;
	}
	let quote = "";
	while (i < html.length) {
		const c = html[i];
		if (quote) {
			if (c === quote) quote = "";
		} else if (c === '"' || c === "'") {
			quote = c;
		} else if (c === ">") {
			i += 1;
			break;
		}
		i += 1;
	}
	const raw = html.slice(start, i);
	return { end: i, name, attributes: parseTagAttributes(raw, name) };
}

function htmlWhitespace(c: string | undefined): boolean {
	return c !== undefined && String.fromCharCode(32, 9, 10, 13, 12).includes(c);
}

/** Parse attributes structurally so quoted values cannot invent markers. */
function parseTagAttributes(raw: string, name: string): Map<string, string> {
	const attributes = new Map<string, string>();
	let i = 1 + name.length;
	while (i < raw.length) {
		while (i < raw.length && htmlWhitespace(raw[i])) i += 1;
		if (raw[i] === ">" || raw[i] === "/") {
			i += 1;
			continue;
		}
		const nameStart = i;
		while (
			i < raw.length &&
			!(
				htmlWhitespace(raw[i]) ||
				raw[i] === "=" ||
				raw[i] === "/" ||
				raw[i] === ">"
			)
		)
			i += 1;
		const attributeName = raw.slice(nameStart, i).toLowerCase();
		while (i < raw.length && htmlWhitespace(raw[i])) i += 1;
		let value = "";
		if (raw[i] === "=") {
			i += 1;
			while (i < raw.length && htmlWhitespace(raw[i])) i += 1;
			if (raw[i] === '"' || raw[i] === "'") {
				const quote = raw[i++];
				const valueStart = i;
				while (i < raw.length && raw[i] !== quote) i += 1;
				value = raw.slice(valueStart, i);
				if (raw[i] === quote) i += 1;
			} else {
				const valueStart = i;
				while (i < raw.length && !(htmlWhitespace(raw[i]) || raw[i] === ">"))
					i += 1;
				value = raw.slice(valueStart, i);
			}
		}
		if (attributeName) attributes.set(attributeName, value);
	}
	return attributes;
}

export interface FootnoteContainerLike {
	tagName: string;
	className?: string | null;
	role?: string | null;
	ariaLabel?: string | null;
}

const FOOTNOTE_CONTAINER_TAGS = new Set([
	"ol",
	"ul",
	"section",
	"aside",
	"div",
]);
const FOOTNOTE_ARIA_LABELS = new Set([
	"הערות",
	"הערות שוליים",
	"footnotes",
	"endnotes",
]);

export function isFootnoteContainer(element: FootnoteContainerLike): boolean {
	const tag = element.tagName.toLowerCase();
	if (!FOOTNOTE_CONTAINER_TAGS.has(tag)) return false;
	const classes = (element.className ?? "")
		.split(/\s+/)
		.map((value) => value.toLowerCase());
	if (classes.includes("footnotes") || classes.includes("endnotes"))
		return true;
	if ((element.role ?? "").toLowerCase() === "doc-endnotes") return true;
	const label = element.ariaLabel?.toLowerCase();
	return (
		tag === "section" && label !== undefined && FOOTNOTE_ARIA_LABELS.has(label)
	);
}

export function isFootnoteReferenceMarkup(markup: string): boolean {
	return /doc-noteref|footnote-ref|href\s*=\s*["']#[^"']*(?:fn:|note-)/i.test(
		markup,
	);
}

function isFootnoteTag(tag: FootnoteTag): boolean {
	return isFootnoteContainer({
		tagName: tag.name,
		className: tag.attributes.get("class") ?? null,
		role: tag.attributes.get("role") ?? null,
		ariaLabel: tag.attributes.get("aria-label") ?? null,
	});
}
function footnoteContainerStart(html: string): number {
	let i = 0;
	while (i < html.length) {
		if (html[i] !== "<") {
			i += 1;
			continue;
		}
		if (html.startsWith("<!--", i)) {
			const commentEnd = html.indexOf("-->", i + 4);
			if (commentEnd === -1) return -1;
			i = commentEnd + 3;
			continue;
		}
		const tag = parseFootnoteTagAt(html, i);
		if (!tag) {
			i += 1;
			continue;
		}
		if (isFootnoteTag(tag)) return i;
		i = Math.max(tag.end, i + 1);
	}
	return -1;
}

/**
 * Remove recognized footnote/endnote apparatus from an article before
 * counting (#3876). Canonical editor output ends at `ol.footnotes`; the
 * legacy long-form article format wraps its notes in a section labelled
 * הערות שוליים. Inline references are not reading prose either, but only
 * recognized footnote-reference sups are stripped — ordinary superscript
 * stays counted with the prose.
 */
export function stripArticleFootnoteContent(html: string): string {
	const start = footnoteContainerStart(html);
	const main = start === -1 ? html : html.slice(0, start);
	return main.replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi, (sup) =>
		isFootnoteReferenceMarkup(sup) ? "" : sup,
	);
}

/** Flat readable text of an HTML fragment — the segments joined by spaces. */
export function htmlToPlainText(html: string): string {
	return htmlToReadableSegments(html).join(" ");
}

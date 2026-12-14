import type { PoolConnection } from "mysql2/promise";
import { type DefaultTreeAdapterTypes, parseFragment } from "parse5";
import { canonicalJson } from "~/lib/canonical-json";
import {
	type ArticleMentionBase,
	type ArticleMentionChangeInput,
	type ArticleMentionLink,
	MAX_ARTICLE_MENTION_CONTEXT,
	MAX_ARTICLE_MENTION_QUOTE,
} from "~/lib/tanahpedia/contribution-article-mentions";
import { contributionIdentifierKey } from "~/lib/tanahpedia/contribution-identifiers";
import {
	articleContentFingerprint,
	ARTICLE_LINK_ORIGIN as PUBLIC_WEBSITE,
	syncArticleContentWrite,
} from "../article-content-write.server";
import { txExecute, txQuery, txQueryOne } from "../db";

type Node = DefaultTreeAdapterTypes.Node;
type Anchor = Omit<ArticleMentionLink, "entryId">;
type Occurrence = { anchor: Anchor; linked: boolean };
type ArticleMentions = ArticleMentionChangeInput["after"];
type LinkPosition = ArticleMentionBase["existing"][number];

const ENTRY_PATH = /^\/pedia\/([^/]+)\/?$/u;
const HIDDEN_TAGS = new Set([
	"audio",
	"canvas",
	"embed",
	"iframe",
	"math",
	"noscript",
	"object",
	"script",
	"select",
	"style",
	"svg",
	"template",
	"textarea",
	"title",
	"video",
]);
const BLOCK_TAGS = new Set([
	"article",
	"blockquote",
	"br",
	"dd",
	"div",
	"dl",
	"dt",
	"figcaption",
	"figure",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"hr",
	"li",
	"ol",
	"p",
	"pre",
	"section",
	"table",
	"td",
	"th",
	"tr",
	"ul",
]);
const ESCAPED_SOURCE =
	/&(?:#[xX][\da-fA-F]+;?|#\d+;?|[A-Za-z][A-Za-z\d]*;?)|\r\n?|\0/g;

function hidden(node: DefaultTreeAdapterTypes.Element): boolean {
	return (
		HIDDEN_TAGS.has(node.tagName) ||
		node.attrs.some((attr) => attr.name === "hidden")
	);
}

function visibleText(node: Node): string {
	if ("value" in node) return node.value;
	if (!("childNodes" in node) || ("tagName" in node && hidden(node))) return "";
	const text = node.childNodes.map(visibleText).join("");
	return "tagName" in node && BLOCK_TAGS.has(node.tagName)
		? `\n${text}\n`
		: text;
}

export function articleMentionText(html: string): string {
	return visibleText(parseFragment(html))
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

/** Map decoded text boundaries back to exact raw HTML. In a character
 * reference that decodes to two characters, only its outer boundaries can
 * be linked. Verify the result against the parser's actual text node. */
function textBoundaries(raw: string, text: string) {
	if (raw === text) return (offset: number) => offset;
	const boundaries: (number | undefined)[] = [0];
	let decoded = "";
	let cursor = 0;
	function appendLiteral(end: number) {
		decoded += raw.slice(cursor, end);
		while (cursor < end) boundaries.push(++cursor);
	}
	for (const match of raw.matchAll(ESCAPED_SOURCE)) {
		const source = match[0];
		appendLiteral(match.index);
		const end = match.index + source.length;
		const replacement = source.startsWith("&")
			? visibleText(parseFragment(source))
			: source.startsWith("\r")
				? "\n"
				: "\uFFFD";
		if (replacement === source) {
			appendLiteral(end);
			continue;
		}
		// A legacy character reference without a semicolon can be followed
		// by literal letters, e.g. &notit is decoded as ¬it.
		let literalLength = 0;
		while (
			literalLength < replacement.length - 1 &&
			replacement.at(-1 - literalLength) === source.at(-1 - literalLength)
		)
			literalLength++;
		const interiorLength = replacement.length - literalLength - 1;
		for (let index = 0; index < interiorLength; index++)
			boundaries.push(undefined);
		cursor = end - literalLength;
		boundaries.push(cursor);
		while (cursor < end) boundaries.push(++cursor);
		decoded += replacement;
	}
	appendLiteral(raw.length);
	return decoded === text ? (offset: number) => boundaries[offset] : null;
}

function articleTextNodes(root: Node) {
	const nodes: Array<{
		node: DefaultTreeAdapterTypes.TextNode;
		block: { text: string };
		blockOffset: number;
		linked: boolean;
	}> = [];
	const anchors: DefaultTreeAdapterTypes.Element[] = [];
	let block = { text: "" };
	function visit(node: Node, linked: boolean) {
		if ("value" in node) {
			nodes.push({ node, block, blockOffset: block.text.length, linked });
			block.text += node.value;
			return;
		}
		if (!("childNodes" in node) || ("tagName" in node && hidden(node))) return;
		const tag = "tagName" in node ? node.tagName : "";
		if ("tagName" in node && tag === "a") anchors.push(node);
		const boundary = BLOCK_TAGS.has(tag);
		if (boundary) block = { text: "" };
		for (const child of node.childNodes) visit(child, linked || tag === "a");
		if (boundary) block = { text: "" };
	}
	visit(root, false);
	return { nodes, anchors };
}

function isWordPart(character: string | undefined): boolean {
	return character?.search(/[\p{L}\p{M}\p{N}_]/u) === 0;
}

const HEBREW_PREFIX_LETTERS = new Set("ובכלמשה");
const HEBREW_ABBREVIATION_MARKS = new Set(["'", '"', "׳", "״"]);

function isHebrewMark(code: number): boolean {
	return (
		(code >= 0x0591 && code <= 0x05bd) ||
		code === 0x05bf ||
		code === 0x05c1 ||
		code === 0x05c2 ||
		code === 0x05c4 ||
		code === 0x05c5 ||
		code === 0x05c7 ||
		code === 0xfb1e
	);
}

function isHebrewLetter(code: number): boolean {
	return code >= 0x05d0 && code <= 0x05ea;
}

function skipHebrewMarks(text: string, position: number, end: number): number {
	while (position < end && isHebrewMark(text.charCodeAt(position))) position++;
	return position;
}

function skipHebrewMarksBack(
	text: string,
	position: number,
	start: number,
): number {
	while (position >= start && isHebrewMark(text.charCodeAt(position)))
		position--;
	return position;
}

function isJoiningHebrewQuote(text: string, index: number): boolean {
	if (!HEBREW_ABBREVIATION_MARKS.has(text[index])) return false;
	const before = skipHebrewMarksBack(
		text,
		index - 1,
		Math.max(0, index - MAX_ARTICLE_MENTION_QUOTE),
	);
	const after = skipHebrewMarks(
		text,
		index + 1,
		index + MAX_ARTICLE_MENTION_QUOTE,
	);
	return (
		isHebrewLetter(text.charCodeAt(before)) &&
		isHebrewLetter(text.charCodeAt(after))
	);
}

function adjacentWordParts(text: string, boundary: number): boolean {
	return isWordPart(text[boundary - 1]) && isWordPart(text[boundary]);
}

function splitsWord(text: string, boundary: number): boolean {
	// A quote between Hebrew letters belongs to the word, including at
	// either edge of the selected span. Terminal quotes stay boundaries.
	return (
		adjacentWordParts(text, boundary) ||
		isJoiningHebrewQuote(text, boundary - 1) ||
		isJoiningHebrewQuote(text, boundary)
	);
}

function startsWithHebrewStem(
	text: string,
	start: number,
	end: number,
): boolean {
	if (!isHebrewLetter(text.charCodeAt(start))) return false;
	const next = skipHebrewMarks(text, start + 1, end);
	return (
		next < end &&
		(isHebrewLetter(text.charCodeAt(next)) ||
			HEBREW_ABBREVIATION_MARKS.has(text[next]))
	);
}

/** UTF-16 offsets after up to two fused Hebrew prefix letters and their marks. */
export function articleMentionPrefixEnds(quote: string): number[] {
	const ends: number[] = [];
	let start = 0;
	for (let count = 0; count < 2; count++) {
		if (!HEBREW_PREFIX_LETTERS.has(quote[start])) break;
		const end = skipHebrewMarks(quote, start + 1, quote.length);
		if (!startsWithHebrewStem(quote, end, quote.length)) break;
		ends.push(end);
		start = end;
	}
	return ends;
}

function startsAfterHebrewPrefix(text: string, start: number, end: number) {
	const earliestPrefix = Math.max(0, start - MAX_ARTICLE_MENTION_QUOTE);
	let wordStart = start;
	for (let count = 0; count < 2; count++) {
		wordStart = skipHebrewMarksBack(text, wordStart - 1, earliestPrefix);
		if (
			wordStart < earliestPrefix ||
			!HEBREW_PREFIX_LETTERS.has(text[wordStart])
		)
			return false;
		if (!splitsWord(text, wordStart))
			return startsWithHebrewStem(text, start, end);
	}
	return false;
}

function wordRange(
	text: string,
	start: number,
	end: number,
	includePrefixed: boolean,
): boolean {
	return (
		!splitsWord(text, end) &&
		(!splitsWord(text, start) ||
			(includePrefixed && startsAfterHebrewPrefix(text, start, end)))
	);
}

function mentionContext(text: string, start: number, end: number) {
	return {
		prefix: text
			.slice(Math.max(0, start - MAX_ARTICLE_MENTION_CONTEXT), start)
			.replace(/^[\uDC00-\uDFFF]/u, ""),
		suffix: text
			.slice(end, end + MAX_ARTICLE_MENTION_CONTEXT)
			.replace(/[\uD800-\uDBFF]$/u, ""),
	};
}

function createOccurrenceFinder(
	html: string,
	includeLinked: boolean,
	includePrefixed = false,
) {
	const { nodes } = articleTextNodes(
		parseFragment(html, { sourceCodeLocationInfo: true }),
	);
	function find(
		quote: string,
		{ trimPrefix = 0, legacyWholeWords = false } = {},
	): Occurrence[] {
		if (!quote.trim() || quote.length > MAX_ARTICLE_MENTION_QUOTE) return [];
		if (trimPrefix && !articleMentionPrefixEnds(quote).includes(trimPrefix))
			return [];
		const occurrences: Occurrence[] = [];
		for (const { node, block, blockOffset, linked } of nodes) {
			const { sourceCodeLocation: location, value: text } = node;
			if (!location || !text.includes(quote)) continue;
			if (linked && !includeLinked) continue;
			const raw = html.slice(location.startOffset, location.endOffset);
			const boundary = textBoundaries(raw, text);
			if (!boundary) continue;
			let start = text.indexOf(quote);
			while (start !== -1) {
				const end = start + quote.length;
				const rawStart = boundary(start + trimPrefix);
				const rawEnd = boundary(end);
				const contextStart = blockOffset + start;
				const contextEnd = blockOffset + end;
				if (
					rawStart !== undefined &&
					rawEnd !== undefined &&
					(legacyWholeWords
						? !adjacentWordParts(block.text, contextStart) &&
							!adjacentWordParts(block.text, contextEnd)
						: wordRange(block.text, contextStart, contextEnd, includePrefixed))
				) {
					const surface = raw.slice(rawStart, rawEnd);
					if (!surface.includes("<")) {
						occurrences.push({
							linked,
							anchor: {
								spanStart: location.startOffset + rawStart,
								spanEnd: location.startOffset + rawEnd,
								quote: quote.slice(trimPrefix),
								...mentionContext(
									block.text,
									contextStart + trimPrefix,
									contextEnd,
								),
							},
						});
					}
				}
				start = text.indexOf(quote, start + 1);
			}
		}
		return occurrences.sort((a, b) => a.anchor.spanStart - b.anchor.spanStart);
	}

	function isUniqueVisibleContext({ quote, prefix, suffix }: Anchor): boolean {
		// A formatted phrase can span several text nodes. Even when it cannot
		// be wrapped in a link, it still counts as a possible stale match.
		let found = false;
		for (const { text } of new Set(nodes.map(({ block }) => block))) {
			for (
				let start = text.indexOf(quote);
				start !== -1;
				start = text.indexOf(quote, start + 1)
			) {
				const end = start + quote.length;
				if (!wordRange(text, start, end, includePrefixed)) continue;
				const context = mentionContext(text, start, end);
				if (context.prefix !== prefix || context.suffix !== suffix) continue;
				if (found) return false;
				found = true;
			}
		}
		return found;
	}

	return { find, isUniqueVisibleContext };
}

/** Parse once when looking for several phrases in the same article. */
export function articleMentionOccurrenceFinder(
	html: string,
	{ includePrefixed = false }: { includePrefixed?: boolean } = {},
) {
	const { find } = createOccurrenceFinder(html, false, includePrefixed);
	return (quote: string, trimPrefix = 0) =>
		find(quote, { trimPrefix }).map(({ anchor }) => anchor);
}

export function findArticleMentionOccurrences(
	html: string,
	quote: string,
	options?: { includePrefixed?: boolean },
): Anchor[] {
	return articleMentionOccurrenceFinder(html, options)(quote);
}

function storedEntryName(
	anchor: DefaultTreeAdapterTypes.Element,
): string | null {
	const href = anchor.attrs
		.find((attribute) => attribute.name === "href")
		?.value.trim();
	if (!href) return null;
	const url = URL.parse(href, PUBLIC_WEBSITE);
	const canonicalName =
		url?.origin === PUBLIC_WEBSITE && ENTRY_PATH.exec(url.pathname)?.[1];
	const legacyName =
		anchor.attrs.some(
			(attribute) =>
				attribute.name === "data-link-type" && attribute.value === "internal",
		) && /^[^#/:?]+$/u.test(href)
			? href
			: null;
	const name = canonicalName || legacyName;
	if (!name) return null;
	try {
		return decodeURIComponent(name);
	} catch {
		return null;
	}
}

async function readStoredArticleLinks(
	conn: PoolConnection,
	html: string,
	current: boolean,
): Promise<LinkPosition[]> {
	const { anchors } = articleTextNodes(
		parseFragment(html, { sourceCodeLocationInfo: true }),
	);
	const locations = anchors.flatMap((anchor) => {
		const slug = storedEntryName(anchor);
		const { startTag, endTag } = anchor.sourceCodeLocation ?? {};
		return slug && startTag && endTag && startTag.endOffset < endTag.startOffset
			? [{ slug, spanStart: startTag.endOffset, spanEnd: endTag.startOffset }]
			: [];
	});
	if (!locations.length) return [];
	const names = [...new Set(locations.map((location) => location.slug))].sort();
	const rows = await txQuery<{ id: string; uniqueName: string }>(
		conn,
		`SELECT id, unique_name AS uniqueName FROM tanahpedia_entry WHERE unique_name IN (${names.map(() => "?").join(",")}) ORDER BY id${current ? " FOR SHARE" : ""}`,
		names,
	);
	const knownEntries = new Map(
		rows.map(({ id, uniqueName }) => [uniqueName.toLowerCase(), id]),
	);
	return locations
		.flatMap(({ slug, spanStart, spanEnd }) => {
			const entryId = knownEntries.get(slug.toLowerCase());
			return entryId ? [{ entryId, spanStart, spanEnd }] : [];
		})
		.sort((a, b) => a.spanStart - b.spanStart || a.spanEnd - b.spanEnd);
}

export async function readArticleMentionSource(
	conn: PoolConnection,
	id: string,
	current: boolean | "share" = false,
) {
	const lock =
		current === "share" ? " FOR SHARE" : current ? " FOR UPDATE" : "";
	const article = await txQueryOne<{
		title: string;
		perekId: number;
		authorId: number;
		content: string | null;
	}>(
		conn,
		`SELECT name AS title, perek_id AS perekId, author_id AS authorId, content FROM tanah_article WHERE id = ?${lock}`,
		[id],
	);
	if (!article) throw new Error(`לא נמצא מאמר #${id}`);
	const html = article.content ?? "";
	const contentHash = articleContentFingerprint(html);
	const existing = await readStoredArticleLinks(conn, html, Boolean(current));
	return {
		articleId: id,
		title: article.title,
		perekId: article.perekId,
		authorId: article.authorId,
		html,
		contentHash,
		existing,
	};
}

type ArticleSource = Awaited<ReturnType<typeof readArticleMentionSource>>;

function overlaps(a: LinkPosition, b: LinkPosition): boolean {
	return a.spanStart < b.spanEnd && b.spanStart < a.spanEnd;
}

function sameLink(a: LinkPosition, b: LinkPosition): boolean {
	return (
		contributionIdentifierKey(a.entryId) ===
			contributionIdentifierKey(b.entryId) &&
		a.spanStart === b.spanStart &&
		a.spanEnd === b.spanEnd
	);
}

function sameAnchor(a: Anchor, b: Anchor): boolean {
	return (
		a.spanStart === b.spanStart &&
		a.spanEnd === b.spanEnd &&
		a.quote === b.quote &&
		a.prefix === b.prefix &&
		a.suffix === b.suffix
	);
}

function mentionBase(
	source: ArticleSource,
	links: ArticleMentionLink[],
): ArticleMentionBase {
	return {
		contentHash: source.contentHash,
		perekId: source.perekId,
		authorId: source.authorId,
		existing: source.existing.filter((existing) =>
			links.some((link) => overlaps(existing, link)),
		),
	};
}

export async function readArticleMentionState(
	conn: PoolConnection,
	id: string,
	context: ArticleMentions,
) {
	return mentionBase(
		await readArticleMentionSource(conn, id, true),
		context.links,
	);
}

async function entryLabels(
	conn: PoolConnection,
	source: ArticleSource,
	links: ArticleMentionLink[],
) {
	const ids = [...new Set(links.map((link) => link.entryId))].sort();
	const rows = await txQuery<{ id: string; title: string; uniqueName: string }>(
		conn,
		`SELECT id, title, unique_name AS uniqueName FROM tanahpedia_entry WHERE id IN (${ids.map(() => "?").join(",")}) ORDER BY id FOR SHARE`,
		ids,
	);
	const entries = new Map(
		rows.map((row) => [contributionIdentifierKey(row.id), row]),
	);
	const labels: Record<string, string> = { articleTitle: source.title };
	for (const id of ids) {
		const row = entries.get(contributionIdentifierKey(id));
		if (!row) throw new Error(`ערך היעד של הקישור אינו קיים (${id})`);
		labels[`entryTitle:${id}`] = row.title;
		labels[`entryUniqueName:${id}`] = row.uniqueName;
	}
	return labels;
}

/** Detect destination changes as well as article edits before reusing a review. */
export async function readArticleMentionComparison(
	conn: PoolConnection,
	id: string,
	context: ArticleMentions,
) {
	const source = await readArticleMentionSource(conn, id, "share");
	return {
		before: mentionBase(source, context.links),
		labels: await entryLabels(conn, source, context.links),
	};
}

function assertFreeLinks(
	existing: LinkPosition[],
	links: ArticleMentionLink[],
) {
	for (const [index, link] of links.entries()) {
		if (index > 0 && overlaps(links[index - 1], link))
			throw new Error(
				`הקישור המוצע עבור "${link.quote}" חופף לקישור אחר בהצעה`,
			);
		if (
			existing.some((other) => overlaps(other, link) && !sameLink(other, link))
		)
			throw new Error(
				`הביטוי "${link.quote}" חופף לקישור ידני קיים. בחר מופע אחר או הסר את ההצעה לקישור זה.`,
			);
	}
}

function resolveLinks(
	source: ArticleSource,
	after: ArticleMentions,
	options: { refresh?: boolean; previous?: ArticleMentions },
) {
	// Existing hyperlinks are unavailable for insertion but still participate
	// in context matches so they cannot redirect a proposal to a duplicate.
	const { find, isUniqueVisibleContext } = createOccurrenceFinder(
		source.html,
		true,
		true,
	);
	const cache = new Map<string, Occurrence[]>();
	const previousByStart = new Map(
		options.previous?.links.map((link) => [link.spanStart, link]),
	);
	function choose({ anchor, linked }: Occurrence, entryId: string) {
		const proposed = { entryId, ...anchor };
		if (
			linked &&
			!source.existing.some((existing) => sameLink(existing, proposed))
		)
			throw new Error(
				`הביטוי "${anchor.quote}" חופף לקישור ידני קיים. בחר מופע אחר או הסר את ההצעה לקישור זה.`,
			);
		return proposed;
	}
	return after.links
		.map((link) => {
			let locations = cache.get(link.quote);
			if (!locations) {
				locations = find(link.quote);
				cache.set(link.quote, locations);
			}
			const previous = previousByStart.get(link.spanStart);
			const wasReviewed =
				previous?.entryId === link.entryId && sameAnchor(previous, link);
			const selectionHash =
				link.selectedContentHash ??
				(wasReviewed ? options.previous?.contentHash : after.contentHash);
			if (source.contentHash === selectionHash) {
				const exact = locations.find((candidate) =>
					sameAnchor(candidate.anchor, link),
				);
				if (exact) return choose(exact, link.entryId);
				// A saved range may precede the Hebrew quote-boundary check.
				// Keep it only on its original HTML revision with its exact
				// range, context and target. Never use this path to rebase it.
				if (
					wasReviewed &&
					source.contentHash === options.previous?.contentHash
				) {
					const legacy = find(link.quote, { legacyWholeWords: true }).find(
						({ anchor }) => sameAnchor(anchor, link),
					);
					if (legacy) return choose(legacy, link.entryId);
				}
			}
			if (options.refresh || wasReviewed) {
				const matches = locations.filter(
					({ anchor }) =>
						anchor.prefix === link.prefix && anchor.suffix === link.suffix,
				);
				if (matches.length === 1 && isUniqueVisibleContext(link))
					return choose(matches[0], link.entryId);
			}
			throw new Error(
				`לא ניתן לזהות בוודאות את המופע של "${link.quote}" במאמר הנוכחי. בחר את המופע מחדש או הסר את הקישור.`,
			);
		})
		.sort((a, b) => a.spanStart - b.spanStart || a.spanEnd - b.spanEnd);
}

async function prepareFromSource(
	conn: PoolConnection,
	source: ArticleSource,
	input: ArticleMentionChangeInput,
	options: { refresh?: boolean; previous?: ArticleMentions },
) {
	const links = resolveLinks(source, input.after, options);
	const before = mentionBase(source, links);
	assertFreeLinks(before.existing, links);
	return {
		kind: input.kind,
		targetId: input.targetId,
		before,
		after: { contentHash: source.contentHash, links },
		labels: await entryLabels(conn, source, links),
	};
}

export async function prepareArticleMentionChange(
	conn: PoolConnection,
	input: ArticleMentionChangeInput,
	options: { refresh?: boolean; previous?: ArticleMentions } = {},
) {
	return prepareFromSource(
		conn,
		await readArticleMentionSource(conn, input.targetId, "share"),
		input,
		options,
	);
}

export async function applyArticleMentionChange(
	conn: PoolConnection,
	change: ArticleMentionChangeInput & {
		before: ArticleMentionBase;
		labels: Record<string, string>;
	},
): Promise<void> {
	const source = await readArticleMentionSource(conn, change.targetId, true);
	const prepared = await prepareFromSource(conn, source, change, {
		previous: change.after,
	});
	if (
		canonicalJson(prepared.before) !== canonicalJson(change.before) ||
		canonicalJson(prepared.labels) !== canonicalJson(change.labels)
	)
		throw new Error("המאמר או ערך יעד השתנו. רענן את השינויים לפני המיזוג.");
	const parts: string[] = [];
	let cursor = 0;
	for (const link of prepared.after.links) {
		if (prepared.before.existing.some((existing) => sameLink(existing, link)))
			continue;
		const slug = encodeURIComponent(
			prepared.labels[`entryUniqueName:${link.entryId}`],
		);
		parts.push(
			source.html.slice(cursor, link.spanStart),
			'<a href="',
			PUBLIC_WEBSITE,
			"/pedia/",
			slug,
			'">',
			source.html.slice(link.spanStart, link.spanEnd),
			"</a>",
		);
		cursor = link.spanEnd;
	}
	if (!parts.length) return;
	parts.push(source.html.slice(cursor));
	const html = parts.join("");
	const updated = await txExecute(
		conn,
		"UPDATE tanah_article SET content = ? WHERE id = ? AND SHA2(COALESCE(content, ''), 256) = ?",
		[html, Number(change.targetId), prepared.before.contentHash],
	);
	if (updated.affectedRows !== 1)
		throw new Error("תוכן המאמר השתנה. רענן את השינויים לפני המיזוג.");
	await syncArticleContentWrite(conn, Number(change.targetId), html);
}

/**
 * Word-weighted reading-position progress (#2607) — pure geometry, no React.
 *
 * The persisted `*_metric_block` / `tanah_perek_pasuk_metric` /
 * `tanah_note_metric` rows give each readable unit a word count and a
 * cumulative word offset. This module maps a scroll position to a fraction
 * of the counted words by locating the rendered unit that straddles the
 * reading anchor and interpolating inside it by its text-line boxes —
 * images, media gaps and other uncounted chrome inside a unit never read
 * as progress.
 *
 * The anchor moves linearly from the scroll content's top at rest to its
 * bottom at max scroll (`scrollTop * scrollHeight / (scrollHeight -
 * clientHeight)`), so a flat 0% → 100% sweep is preserved while the
 * *distribution* between the ends follows counted words rather than
 * pixels. Back-scrolling lowers the value — this is current reading
 * position, not a completion record.
 */

import { READABLE_BLOCK_TAGS } from "../../../../shared/reading-metrics/text";

/** Line-box geometry of one rendered text fragment, in content-axis px. */
export interface UnitLineBox {
	top: number;
	height: number;
}

/** One progress unit laid out for lookup: stored words + measured boxes. */
export interface PositionedUnit {
	/**
	 * Words counted before this unit *in rendered (DOM) order* — recomputed
	 * by {@link positionUnits}, because a mixed view (e.g. the Sefer
	 * commentary pane interleaving several perushim by pasuk) orders notes
	 * differently than any single stored `cumulative_words` sequence.
	 */
	wordsBefore: number;
	/** Words this unit contributes. */
	wordCount: number;
	/** Text line boxes in scroll-content coordinates, ordered top→bottom. */
	lines: UnitLineBox[];
	/** Element top — lets an empty/line-less unit still bound the axis. */
	top: number;
	/** Element bottom — same purpose for the axis tail. */
	bottom: number;
}

/**
 * The reading anchor in scroll-content coordinates for a scroller state.
 * The scroll ratio `scrollTop / (scrollHeight - clientHeight)` is scaled
 * onto the *measured content extent*: `contentTop` at rest, `contentBottom`
 * fully scrolled — so chrome and sibling sections outside the counted text
 * never decide when the bar completes. Non-scrollable content returns
 * `contentBottom` — everything is already in the viewport, i.e. fully
 * "read". The extent defaults to the whole scroller, preserving the
 * original document-scroller mapping.
 */
export function readingAnchor(
	scrollTop: number,
	scrollHeight: number,
	clientHeight: number,
	contentTop = 0,
	contentBottom = scrollHeight,
	completionScrollTop?: number,
): number {
	const scrollable = scrollHeight - clientHeight;
	if (scrollable <= 0) return contentBottom;
	// Counted reference apparatus below the prose must not delay completion:
	// once the counted bottom has reached the viewport bottom, further
	// scrolling keeps the anchor pinned there (#3876).
	const range = Math.min(
		scrollable,
		Math.max(completionScrollTop ?? scrollable, 0),
	);
	if (range <= 0) return contentBottom;
	const clamped = Math.min(Math.max(scrollTop, 0), range);
	const ratio = clamped / range;
	return contentTop + ratio * (contentBottom - contentTop);
}

/**
 * Counted words passed at `anchor` px down the content axis.
 *
 * Units before the anchor contribute their full `wordCount`; the unit
 * straddling the anchor contributes the fraction of its words whose text
 * lines are passed — each line box counts equally (a one-word last line is
 * a fair approximation and needs no client-side word counting). An anchor
 * inside a chrome gap between two line boxes resolves to the lines already
 * passed, so tall illustrations or media inside a unit do not inflate it.
 */
export function wordsPassedAt(
	anchor: number,
	units: readonly PositionedUnit[],
): number {
	let passed = 0;
	for (const unit of units) {
		if (unit.bottom <= anchor) {
			passed = unit.wordsBefore + unit.wordCount;
			continue;
		}
		if (unit.top > anchor) break;
		if (unit.lines.length === 0) {
			// No measurable text (e.g. display:none): bound by position only —
			// an anchor inside counts the unit as passed, matching bottom<=top.
			passed = unit.wordsBefore + unit.wordCount;
			break;
		}
		let inside = 0;
		for (const line of unit.lines) {
			const depth = (anchor - line.top) / Math.max(line.height, 1);
			inside += Math.min(Math.max(depth, 0), 1);
		}
		passed = unit.wordsBefore + (inside / unit.lines.length) * unit.wordCount;
		break;
	}
	return passed;
}

/** `wordsPassedAt` normalized to the content's total word count. */
export function progressFraction(
	anchor: number,
	units: readonly PositionedUnit[],
	totalWords: number,
): number {
	if (totalWords <= 0 || units.length === 0) return 0;
	return Math.min(Math.max(wordsPassedAt(anchor, units) / totalWords, 0), 1);
}

/**
 * Pair measured geometry with each unit's stored word count, then order by
 * `top` and recompute `wordsBefore` along the *rendered* sequence. Sorting
 * keeps progress honest when a view's DOM order differs from the stored
 * per-kind ordering — the Sefer commentary pane interleaves perushim by
 * pasuk, and every other surface is already in stored order anyway.
 */
export function positionUnits(
	pairs: readonly {
		top: number;
		bottom: number;
		lines: UnitLineBox[];
		wordCount: number;
	}[],
): PositionedUnit[] {
	const sorted = [...pairs].sort(
		(a, b) => a.top - b.top || a.bottom - b.bottom,
	);
	let running = 0;
	return sorted.map((pair) => {
		const unit: PositionedUnit = {
			wordsBefore: running,
			wordCount: pair.wordCount,
			top: pair.top,
			bottom: pair.bottom,
			lines: pair.lines,
		};
		running += pair.wordCount;
		return unit;
	});
}

/** Selector matching every segment boundary inside a rendered HTML body. */
const BLOCK_SELECTOR = `${READABLE_BLOCK_TAGS.join(",")},br`;

/** A segment counts only when it carries at least one letter or digit. */
const WORD_CHAR = /[\p{L}\p{N}]/u;

/**
 * Split a rendered HTML container into the readable-text segments the
 * counter produced server-side — one segment per run of text between
 * block-boundary closes and `br`/`hr` breaks, in document order.
 *
 * DOM equivalent of `htmlToReadableSegments`: a text node belongs to the
 * segment after as many boundaries as precede it. A block element that
 * *contains* the text node does not precede it (`compareDocumentPosition`
 * reports CONTAINED_BY, not PRECEDING), so nested blocks split exactly
 * where the scanner's close tags did.
 */
const FOOTNOTE_CONTAINER_TAGS = new Set(["ol", "ul", "section", "aside", "div"]);
const FOOTNOTE_ARIA_LABELS = new Set([
	"הערות",
	"הערות שוליים",
	"footnotes",
	"endnotes",
]);

/**
 * DOM form of `stripArticleFootnoteContent`'s container recognition. Keep the
 * two twins aligned: class/role mark all five container tags, while the
 * legacy aria-label form is section-only.
 */
function isFootnoteContainer(element: Element): boolean {
	const tag = element.tagName.toLowerCase();
	if (!FOOTNOTE_CONTAINER_TAGS.has(tag)) return false;
	const classes = (element.getAttribute("class") ?? "")
		.split(/\s+/)
		.map((value) => value.toLowerCase());
	if (classes.includes("footnotes") || classes.includes("endnotes")) return true;
	if ((element.getAttribute("role") ?? "").toLowerCase() === "doc-endnotes") {
		return true;
	}
	const label = element.getAttribute("aria-label");
	return (
		tag === "section" &&
		label !== null &&
		FOOTNOTE_ARIA_LABELS.has(label.toLowerCase())
	);
}

function closestFootnoteContainer(root: Element, element: Element | null): Element | null {
	for (let current = element; current; current = current.parentElement) {
		if (current !== root && isFootnoteContainer(current)) return current;
		if (current === root) break;
	}
	return null;
}

/** Whether a sup is a footnote reference rather than ordinary superscript. */
function isFootnoteReferenceSup(sup: Element): boolean {
	// The writer applies this recognition to the serialized sup. Serializing
	// the DOM node back keeps the DOM twin on the same rule, including refs
	// nested inside the sup.
	return /doc-noteref|footnote-ref|href\s*=\s*["']#[^"']*(?:fn:|note-)/i.test(
		sup.outerHTML,
	);
}

export function readableDomSegments(
	root: Element,
	excludeFootnotes = false,
): Text[][] {
	const boundaries = Array.from(root.querySelectorAll(BLOCK_SELECTOR));
	const walker = root.ownerDocument.createTreeWalker(
		root,
		NodeFilter.SHOW_TEXT,
	);
	const segments: Text[][] = [[]];
	let boundaryIdx = 0;
	let node = walker.nextNode();
	while (node) {
		const text = node as Text;
		// script/style bodies are stripped by sanitization already, but a
		// stray one must not grow a readable segment the counter never saw.
		const inert = text.parentElement?.closest("script,style,noscript");
		if (excludeFootnotes && closestFootnoteContainer(root, text.parentElement)) {
			// The stored counter cuts the source at the first recognized
			// container, so nothing at or after that point has a metric row.
			break;
		}
		const sup = text.parentElement?.closest("sup");
		const footnoteReference =
			excludeFootnotes && sup !== null && sup !== undefined && isFootnoteReferenceSup(sup);
		if (!inert && !footnoteReference) {
			while (
				boundaryIdx < boundaries.length &&
				(text.compareDocumentPosition(boundaries[boundaryIdx]) &
					Node.DOCUMENT_POSITION_PRECEDING) !==
					0
			) {
				boundaryIdx += 1;
				// Each boundary closes a segment — even an empty one — so the
				// next text node lands in a fresh bucket.
				segments.push([]);
			}
			segments[segments.length - 1].push(text);
		}
		node = walker.nextNode();
	}
	return segments.filter((segment) =>
		segment.some((text) => WORD_CHAR.test(text.data)),
	);
}

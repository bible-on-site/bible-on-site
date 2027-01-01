/**
 * Shared reading-metrics counter (#2607) — the single implementation behind
 * every persisted `*_metric` / `*_metric_block` row. Consumers never recount:
 * they read the stored decoration. See docs/data/reading-metrics.md.
 */
import { countTextWords } from "./count";
import {
	htmlToPlainText,
	htmlToReadableSegments,
	stripArticleFootnoteContent,
} from "./text";

export {
	countTextWords,
	normalizeForCount,
} from "./count";
export { READING_METRICS_UNICODE_VERSION } from "./unicode-data";
export type { CorpusPasuk, CorpusSegment } from "./perek";
export { pasukCountedText } from "./perek";
export {
	estimateReadingSeconds,
	READING_METRICS_CALC_VERSION,
	READING_WORDS_PER_MINUTE,
} from "./policy";
export {
	decodeEntities,
	htmlToPlainText,
	htmlToReadableSegments,
	stripArticleFootnoteContent,
	READABLE_BLOCK_TAGS,
	stripScriptsAndStyles,
} from "./text";

export interface BlockCounts {
	/** Total readable words — the `word_count` persisted on the metric row. */
	wordCount: number;
	/** Word count per readable block, in document order (empty blocks dropped). */
	blocks: number[];
}

/**
 * Count authored/stored HTML into whole-content words plus per-block counts.
 * A block is a top-level readable unit (paragraph, list item, section…);
 * blocks that carry no words are dropped so `blocks` only lists units that
 * consume reading time — their ordinals are the stored `block_idx` values.
 */
export function countHtmlBlocks(html: string | null | undefined): BlockCounts {
	if (!html) return { wordCount: 0, blocks: [] };
	const blocks = htmlToReadableSegments(html)
		.map((segment) => countTextWords(segment))
		.filter((count) => count > 0);
	return {
		wordCount: blocks.reduce((sum, count) => sum + count, 0),
		blocks,
	};
}

/**
 * Article counting boundary (#3876): footnote/endnote apparatus is reference
 * material outside the article estimate and progress units. `countedText` is
 * the canonical source-text form used for `source_hash`.
 */
export function countArticleHtmlBlocks(
	html: string | null | undefined,
): BlockCounts & {
	countedText: string;
} {
	const countedHtml = stripArticleFootnoteContent(html ?? "");
	return {
		...countHtmlBlocks(countedHtml),
		countedText: htmlToPlainText(countedHtml),
	};
}

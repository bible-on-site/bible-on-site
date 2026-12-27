/**
 * Hebrew-aware word counting for the shared reading-metrics contract (#2607).
 * Operates on plain text — HTML handling lives in text.ts, canonical-scripture
 * segment handling in perek.ts.
 *
 * Token policy (documented in docs/data/reading-metrics.md):
 * - Canonically decompose and drop all combining marks (Unicode M*) — niqqud
 *   and taamim never become words and never split one.
 * - Quote-like characters (ASCII ' and ", Hebrew geresh ׳ / gershayim ״, and
 *   the typographic quotes) drop entirely — abbreviations like תנ"ך and
 *   שליט"א stay single words.
 * - Maqaf (־) and the ASCII hyphen join the words around them: בית־לחם and
 *   authored hyphens count as one word, matching the authored-text convention
 *   that uses '-' in place of a typographic dash or maqaf.
 * - Letters and digits (any script) are word characters; everything else —
 *   whitespace incl. NBSP, punctuation, sof pasuq — is a separator.
 * - A run reduced to only joiner characters ("-", "־") is not a word.
 *
 * Unicode classification and canonical decomposition use the generated tables
 * in unicode-data.ts, pinned to one Unicode version with the Rust port. Do not
 * replace them with host `\p{L}`/`\p{N}`/normalize(): persisted metrics must
 * not drift when a JS engine updates its Unicode data.
 */
import {
	CANONICAL_DECOMPOSITION_KEYS,
	CANONICAL_DECOMPOSITION_OFFSETS,
	CANONICAL_DECOMPOSITION_VALUES,
	COMBINING_MARK_RANGES,
	WORD_CHAR_RANGES,
} from "./unicode-data";

const JOINER = new Set(["-", "־"]);

function isQuoteLikeCodePoint(codePoint: number): boolean {
	return (
		codePoint === 0x27 ||
		codePoint === 0x22 ||
		codePoint === 0x05f3 ||
		codePoint === 0x05f4 ||
		codePoint === 0x2018 ||
		codePoint === 0x2019 ||
		codePoint === 0x201c ||
		codePoint === 0x201d
	);
}

function isJoinerCodePoint(codePoint: number): boolean {
	return codePoint === 0x2d || codePoint === 0x05be;
}

const HANGUL_SYLLABLE_BASE = 0xac00;
const HANGUL_LEADING_BASE = 0x1100;
const HANGUL_VOWEL_BASE = 0x1161;
const HANGUL_TRAILING_BASE = 0x11a7;
const HANGUL_VOWEL_COUNT = 21;
const HANGUL_TRAILING_COUNT = 28;
const HANGUL_SYLLABLES_PER_LEADING = HANGUL_VOWEL_COUNT * HANGUL_TRAILING_COUNT;
const HANGUL_SYLLABLE_COUNT = 19 * HANGUL_SYLLABLES_PER_LEADING;

/** Binary-search inclusive-start/exclusive-end code-point ranges. */
function inRanges(ranges: Uint32Array, codePoint: number): boolean {
	let low = 0;
	let high = ranges.length / 2;
	while (low < high) {
		const middle = (low + high) >> 1;
		const start = ranges[middle * 2];
		const end = ranges[middle * 2 + 1];
		if (codePoint < start) {
			high = middle;
		} else if (codePoint >= end) {
			low = middle + 1;
		} else {
			return true;
		}
	}
	return false;
}

function decompositionIndex(codePoint: number): number {
	let low = 0;
	let high = CANONICAL_DECOMPOSITION_KEYS.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		const key = CANONICAL_DECOMPOSITION_KEYS[middle];
		if (codePoint < key) {
			high = middle;
		} else if (codePoint > key) {
			low = middle + 1;
		} else {
			return middle;
		}
	}
	return -1;
}

/**
 * Emit the recursive canonical decomposition of one Unicode scalar value.
 * Hangul uses its algorithmic decomposition; the generated table carries the
 * non-Hangul mappings. Canonical combining-mark reordering is intentionally
 * irrelevant here: normalizeForCount drops every mark before emitting text, so
 * mark order cannot affect the counted token stream.
 */
function forEachCanonicalDecomposition(
	codePoint: number,
	visit: (decomposed: number) => void,
): void {
	const syllableIndex = codePoint - HANGUL_SYLLABLE_BASE;
	if (syllableIndex >= 0 && syllableIndex < HANGUL_SYLLABLE_COUNT) {
		visit(
			HANGUL_LEADING_BASE +
				Math.floor(syllableIndex / HANGUL_SYLLABLES_PER_LEADING),
		);
		visit(
			HANGUL_VOWEL_BASE +
				Math.floor(
					(syllableIndex % HANGUL_SYLLABLES_PER_LEADING) /
						HANGUL_TRAILING_COUNT,
				),
		);
		const trailingIndex = syllableIndex % HANGUL_TRAILING_COUNT;
		if (trailingIndex !== 0) {
			visit(HANGUL_TRAILING_BASE + trailingIndex);
		}
		return;
	}

	const index = decompositionIndex(codePoint);
	if (index === -1) {
		visit(codePoint);
		return;
	}
	const start = CANONICAL_DECOMPOSITION_OFFSETS[index];
	const end = CANONICAL_DECOMPOSITION_OFFSETS[index + 1];
	for (let offset = start; offset < end; offset += 1) {
		forEachCanonicalDecomposition(
			CANONICAL_DECOMPOSITION_VALUES[offset],
			visit,
		);
	}
}

/**
 * Normalize text to its counted token stream: letter/digit runs that may
 * carry intra-word joiners. Separators collapse to single spaces.
 */
export function normalizeForCount(text: string): string {
	const parts: string[] = [];
	let separated = false;
	for (const c of text) {
		// for-of yields one non-empty string per code point, including paired
		// astral characters, so index 0 always carries the full code point.
		const codePoint = c.codePointAt(0) as number;
		forEachCanonicalDecomposition(codePoint, (decomposedCodePoint) => {
			if (inRanges(COMBINING_MARK_RANGES, decomposedCodePoint)) return;
			if (isQuoteLikeCodePoint(decomposedCodePoint)) return;
			if (
				inRanges(WORD_CHAR_RANGES, decomposedCodePoint) ||
				isJoinerCodePoint(decomposedCodePoint)
			) {
				if (separated && parts.length > 0) parts.push(" ");
				separated = false;
				parts.push(String.fromCodePoint(decomposedCodePoint));
			} else {
				separated = true;
			}
		});
	}
	return parts.join("");
}

/** Count the words in one already-normalized token string. */
function tokensOf(normalized: string): string[] {
	if (normalized.length === 0) return [];
	return normalized
		.split(" ")
		.map((token) => {
			// Trim joiners at the edges: "well-known" stays one token while
			// "-word" (a dash punctuation) and bare "-" reduce/drop correctly.
			let start = 0;
			let end = token.length;
			while (start < end && JOINER.has(token[start])) start += 1;
			while (end > start && JOINER.has(token[end - 1])) end -= 1;
			return token.slice(start, end);
		})
		.filter((token) => token.length > 0);
}

/** Word count of plain (markup-free) text under the shared counting contract. */
export function countTextWords(text: string): number {
	return tokensOf(normalizeForCount(text)).length;
}

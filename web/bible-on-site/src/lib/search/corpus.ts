/**
 * In-memory search corpus built from the bundled Tanah text
 * (`src/data/db/sefaria-dump-*.tanah_view.json`), which the server already
 * keeps in memory for perek pages. Perakim and pesukim indexes are built
 * lazily on first search and cached on `globalThis` for the process lifetime
 * (same pattern as `sefarim.ts`), so hot reloads in dev don't rebuild it.
 */

import { toLetters } from "gematry";
import { sefarim } from "@/data/db/sefarim";
import { warmDerived } from "@/data/db/warm-derived";
import { getPerekByPerekId } from "@/data/perek-dto";
import { pasukPlainText } from "@/lib/tanach/pasuk-plain-text";
import { normalizeSearchText } from "./normalize";
import { prepareQuery, scorePrepared, scorePreparedTokenRanges } from "./score";

export const TOTAL_PERAKIM = 929;

export interface PerekIndexEntry {
	perekId: number;
	/** Canonical display source, e.g. "בראשית לב", "שמואל ב ה". */
	source: string;
	header: string;
	normalizedSource: string;
	normalizedHeader: string;
}

/**
 * Scoring needs only the normalized text; the display text and canonical
 * reference of the few returned hits are re-derived per query from the
 * corpus by (perekId, pasukNum) in `service.ts`, so the index does not keep
 * a second copy of every verse in the server heap.
 */
export interface PasukIndexEntry {
	perekId: number;
	pasukNum: number;
	normalized: string;
}

/**
 * Flattened word `[start, length]` pairs for every pasuk, plus the token span
 * belonging to each entry. Positions stay inside one pasuk, whose normalized
 * length is far below the Uint16 bound, so this compact representation adds
 * no duplicate token strings to the process.
 */
export interface PasukTokenOffsets {
	tokenOffsets: Uint16Array;
	entryTokenStarts: Uint32Array;
	entryTokenCounts: Uint16Array;
}

interface PasukSearchIndex {
	entries: PasukIndexEntry[];
	tokens?: PasukTokenOffsets;
}

const corpusKey = Symbol.for("bible-on-site.search-corpus");
const server = globalThis as typeof globalThis & {
	[corpusKey]?: {
		perakim?: PerekIndexEntry[];
		pesukim?: PasukSearchIndex;
	};
};
const cache = server[corpusKey] ?? {};
server[corpusKey] = cache;

function buildPerekIndex(): PerekIndexEntry[] {
	const entries: PerekIndexEntry[] = [];
	for (let perekId = 1; perekId <= TOTAL_PERAKIM; perekId++) {
		const perek = getPerekByPerekId(perekId);
		entries.push({
			perekId,
			source: perek.source,
			header: perek.header,
			normalizedSource: normalizeSearchText(perek.source),
			normalizedHeader: normalizeSearchText(perek.header),
		});
	}
	return entries;
}

function buildPasukIndex(): PasukIndexEntry[] {
	const entries: PasukIndexEntry[] = [];
	for (const sefer of sefarim) {
		const books = "additionals" in sefer ? sefer.additionals : [sefer];
		for (const book of books) {
			book.perakim.forEach((perek, perekIdx) => {
				const perekId = book.perekFrom + perekIdx;
				perek.pesukim.forEach((pasuk, pasukIdx) => {
					entries.push({
						perekId,
						pasukNum: pasukIdx + 1,
						normalized: normalizeSearchText(pasukPlainText(pasuk)),
					});
				});
			});
		}
	}
	return entries;
}

function countTokens(normalized: string): number {
	let count = 0;
	let inToken = false;
	for (let index = 0; index < normalized.length; index++) {
		if (normalized[index] === " ") {
			inToken = false;
		} else if (!inToken) {
			count++;
			inToken = true;
		}
	}
	return count;
}

function buildPasukTokenOffsets(entries: PasukIndexEntry[]): PasukTokenOffsets {
	const totalTokens = entries.reduce(
		(sum, entry) => sum + countTokens(entry.normalized),
		0,
	);
	const tokenOffsets = new Uint16Array(totalTokens * 2);
	const entryTokenStarts = new Uint32Array(entries.length);
	const entryTokenCounts = new Uint16Array(entries.length);
	let cursor = 0;
	entries.forEach((entry, entryIndex) => {
		if (entry.normalized.length > 0xffff) {
			throw new Error("Normalized pasuk exceeds the compact token range");
		}
		entryTokenStarts[entryIndex] = cursor;
		let tokenStart = -1;
		for (let index = 0; index <= entry.normalized.length; index++) {
			if (index < entry.normalized.length && entry.normalized[index] !== " ") {
				if (tokenStart < 0) tokenStart = index;
				continue;
			}
			if (tokenStart >= 0) {
				tokenOffsets[cursor * 2] = tokenStart;
				tokenOffsets[cursor * 2 + 1] = index - tokenStart;
				cursor++;
				tokenStart = -1;
			}
		}
		entryTokenCounts[entryIndex] = cursor - entryTokenStarts[entryIndex];
	});
	return { tokenOffsets, entryTokenStarts, entryTokenCounts };
}

/**
 * Cold-start cost is dominated by building these indexes from the corpus on
 * the event loop; production reads the verified build artifact instead
 * (`warm-derived.ts`), keeping every entry identical while the fallback keeps
 * the live computation for dev/test and any stale or missing artifact.
 */
export function getPerekIndex(): PerekIndexEntry[] {
	if (!cache.perakim)
		cache.perakim = warmDerived()?.perakim ?? buildPerekIndex();
	return cache.perakim;
}

function getPasukSearchIndex(): PasukSearchIndex {
	let index = cache.pesukim;
	if (!index) {
		const entries = warmDerived()?.pesukim ?? buildPasukIndex();
		index = { entries };
		cache.pesukim = index;
	}
	return index;
}

export function getPasukIndex(): PasukIndexEntry[] {
	return getPasukSearchIndex().entries;
}

/** Word positions parallel to {@link getPasukIndex}, tokenized once on first use. */
export function getPasukTokenOffsets(): PasukTokenOffsets {
	const index = getPasukSearchIndex();
	if (!index.tokens) {
		index.tokens = buildPasukTokenOffsets(index.entries);
	}
	return index.tokens;
}

/**
 * Rewrite numeric words in the query as Hebrew letters, so "בראשית 1"
 * matches the canonical source "בראשית א" (mirrors the app).
 */
export function referenceQuery(query: string): string {
	return normalizeSearchText(query)
		.split(" ")
		.map((word) => {
			const number = Number.parseInt(word, 10);
			return Number.isInteger(number) && number > 0 && number <= TOTAL_PERAKIM
				? toLetters(number)
				: word;
		})
		.join(" ");
}

export interface Scored<T> {
	entry: T;
	score: number;
}

/** Search perakim by canonical source ("בראשית לב") and header text. */
export function searchPerakim(
	query: string,
	limit: number,
): Scored<PerekIndexEntry>[] {
	const ref = prepareQuery(referenceQuery(query));
	const phrase = prepareQuery(query);
	return getPerekIndex()
		.map((entry) => ({
			entry,
			score: Math.max(
				scorePrepared(entry.normalizedSource, ref),
				scorePrepared(entry.normalizedHeader, phrase),
			),
		}))
		.filter((hit) => hit.score > 0)
		.sort(
			(left, right) =>
				right.score - left.score || left.entry.perekId - right.entry.perekId,
		)
		.slice(0, limit);
}

/** Search all pesukim by (normalized) text. */
export function searchPesukim(
	query: string,
	limit: number,
): Scored<PasukIndexEntry>[] {
	const prepared = prepareQuery(query);
	const entries = getPasukIndex();
	const tokens = getPasukTokenOffsets();
	return entries
		.map((entry, entryIndex) => ({
			entry,
			score: scorePreparedTokenRanges(
				entry.normalized,
				tokens.tokenOffsets,
				tokens.entryTokenStarts[entryIndex],
				tokens.entryTokenCounts[entryIndex],
				prepared,
			),
		}))
		.filter((hit) => hit.score > 0)
		.sort(
			(left, right) =>
				right.score - left.score ||
				left.entry.perekId - right.entry.perekId ||
				left.entry.pasukNum - right.entry.pasukNum,
		)
		.slice(0, limit);
}

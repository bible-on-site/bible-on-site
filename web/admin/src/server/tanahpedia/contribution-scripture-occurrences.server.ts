import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { ContributionAgentToolInputError } from "../../lib/tanahpedia/contribution-agent-tool-errors";
import type { PlaceOccurrenceContext } from "../../lib/tanahpedia/contribution-place-profile";
import { toHebrewLetters } from "../../utils/hebrew";

export interface ScriptureOccurrence {
	perekId: number;
	pasukNumber: number;
	/** Zero-based inclusive indexes into the canonical segment array. */
	segmentStart: number;
	segmentEnd: number;
	text: string;
}

type CitedOccurrence = ScriptureOccurrence & { citation: string };
type SearchInput = {
	spellings: readonly string[];
	book?: string;
	cursor?: number;
	limit?: number;
};

type CorpusVerse = {
	segments: readonly {
		type: string;
		value?: string;
		ktivOffset?: number;
		qriOffset?: number;
		qriSpan?: number;
	}[];
};
type CorpusVolume = {
	name: string;
	perekFrom: number;
	perakim: readonly { pesukim: readonly CorpusVerse[] }[];
};
type CorpusBook = CorpusVolume & { additionals?: readonly CorpusVolume[] };

// Keep the positions of structural segments and the distinction between qri
// and ktiv. Only the spoken text, written alternatives and coordinates are
// needed by admin; audio timing and other source metadata stay in the corpus.
type Segment =
	| string
	| [written: string, qriOffset?: number, qriSpan?: number]
	| null;
type Chapter = {
	perekId: number;
	book: string;
	parentBook?: string;
	chapter: number;
	verses: Segment[][];
};

export function packScriptureCorpus(books: readonly CorpusBook[]): Chapter[] {
	return books.flatMap((book) => {
		const volumes = book.additionals ?? [book];
		// An exact volume name takes priority for catalogs such as Ezra/Nehemiah.
		const parentBook = volumes.some((volume) => volume.name === book.name)
			? {}
			: { parentBook: book.name };
		return volumes.flatMap((volume) =>
			volume.perakim.map((perek, i) => ({
				perekId: volume.perekFrom + i,
				book: volume.name,
				...parentBook,
				chapter: i + 1,
				verses: perek.pesukim.map(({ segments }) =>
					segments.map(({ type, value, qriOffset = 1, qriSpan = 1 }, index) => {
						if (!value) return null;
						if (type === "qri") return value;
						if (type !== "ktiv") return null;
						const readingStart = index + qriOffset;
						let readingEnd = readingStart + qriSpan;
						// Some source editions identify extended qri only by
						// the contiguous reading segments' backreferences.
						while (
							segments[readingEnd]?.type === "qri" &&
							segments[readingEnd].ktivOffset === index - readingEnd
						)
							readingEnd++;
						return [value, qriOffset, readingEnd - readingStart];
					}),
				),
			})),
		);
	});
}

const consonants = (word: string) => {
	let letters = "";
	let needsCompatibilityNormalization = false;
	for (const ch of word) {
		if (ch >= "א" && ch <= "ת") letters += ch;
		else if (
			(ch >= "\u2135" && ch <= "\u2138") ||
			(ch >= "\ufb1d" && ch <= "\ufb4f")
		)
			needsCompatibilityNormalization = true;
	}
	// Compatibility-encoded Hebrew characters are the only Unicode characters
	// whose NFKD decomposition produces additional Hebrew letters. Keep that
	// exact path for them; the common pointed-text path only drops combining marks.
	return needsCompatibilityNormalization
		? word.normalize("NFKD").replace(/[^א-ת]/gu, "")
		: letters;
};
const surface = (segment: Segment) =>
	typeof segment === "string" ? segment : (segment?.[0] ?? "");
const keyOf = (value: ScriptureOccurrence) =>
	`${value.perekId}:${value.pasukNumber}:${value.segmentStart}:${value.segmentEnd}`;

function wordSeparator(text: string): string {
	return text && !text.endsWith("־") ? " " : "";
}

function joinSegments(words: readonly string[]): string {
	return words.reduce((text, word) => text + wordSeparator(text) + word, "");
}

function spokenText(verse: readonly Segment[]) {
	return joinSegments(
		verse.filter((value): value is string => typeof value === "string"),
	);
}

function assertPage(cursor: number, limit: number, maximum: number) {
	if (
		!Number.isSafeInteger(cursor) ||
		cursor < 0 ||
		!Number.isSafeInteger(limit) ||
		limit < 1 ||
		limit > maximum
	)
		throw new Error("Invalid Scripture page");
}

function parseSpellings(spellings: readonly string[]): string[][] {
	if (
		!Array.isArray(spellings) ||
		spellings.length < 1 ||
		spellings.length > 16
	)
		throw new Error("Supply 1-16 Hebrew place spellings");
	return spellings.map((spelling) => {
		if (
			typeof spelling !== "string" ||
			spelling.length > 160 ||
			!/^[\u0591-\u05c7א-ת\s-]+$/u.test(spelling)
		)
			throw new Error("A place spelling must contain only Hebrew words");
		const words = spelling
			.trim()
			.split(/[\s־-]+/u)
			.map(consonants);
		if (words.length > 8 || words.some((word) => !word))
			throw new Error("A place spelling must contain 1-8 Hebrew words");
		return words;
	});
}

type Posting = { chapter: Chapter; verse: number; segment: number };
type IndexedOccurrence = CitedOccurrence & { verseText: string };

function cite(chapter: Chapter, pasuk: number) {
	return `${chapter.book} ${toHebrewLetters(chapter.chapter)} ${toHebrewLetters(pasuk)}`;
}

function selectedText(verse: readonly Segment[], start: number, end: number) {
	const segments = verse.slice(start, end + 1);
	if (segments.some((segment) => !surface(segment))) return null;
	for (let i = 0; i < segments.length - 1; i++) {
		// Ktiv and qri alternatives are consecutive in the source but do not
		// form two successive words. Keep each available as its own anchor.
		if (Array.isArray(segments[i])) return null;
	}
	return joinSegments(segments.map(surface));
}

export function createScriptureOccurrenceIndex(chapters: readonly Chapter[]) {
	const byPerek = new Map(
		chapters.map((chapter) => [chapter.perekId, chapter]),
	);
	const books = new Set(
		chapters.flatMap(({ book, parentBook }) =>
			parentBook ? [book, parentBook] : [book],
		),
	);
	const words = new Map<string, Posting[]>();
	const consonantsBySurface = new Map<string, string>();
	for (const chapter of chapters) {
		for (const [verse, segments] of chapter.verses.entries()) {
			for (const [segment, value] of segments.entries()) {
				const text = surface(value);
				let word = consonantsBySurface.get(text);
				if (word === undefined) {
					word = consonants(text);
					consonantsBySurface.set(text, word);
				}
				if (!word) continue;
				const entries = words.get(word) ?? [];
				entries.push({ chapter, verse, segment });
				words.set(word, entries);
			}
		}
	}

	const reversedEntries = [...words.entries()]
		.map(([word, postings]) => ({
			reversed: [...word].reverse().join(""),
			word,
			postings,
		}))
		.sort((left, right) =>
			left.reversed < right.reversed
				? -1
				: left.reversed > right.reversed
					? 1
					: 0,
		);
	function lowerBound(prefix: string) {
		let low = 0,
			high = reversedEntries.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (reversedEntries[middle].reversed < prefix) low = middle + 1;
			else high = middle;
		}
		return low;
	}
	function suffixPostings(form: string) {
		const prefix = [...form].reverse().join("");
		const matches: Posting[] = [];
		for (
			let index = lowerBound(prefix);
			index < reversedEntries.length &&
			reversedEntries[index].reversed.startsWith(prefix);
			index++
		) {
			const { word, postings } = reversedEntries[index];
			// The historical Jerusalem importer searches these overt prefixes.
			if (!/^[ובכלמשה]*$/u.test(word.slice(0, -form.length))) continue;
			matches.push(...postings);
		}
		return matches;
	}
	const orderedCache = new Map<
		string,
		{ match: CitedOccurrence; verse: Segment[] }[]
	>();
	function pageOrdered(
		ordered: { match: CitedOccurrence; verse: Segment[] }[],
		cursor: number,
		limit: number,
	) {
		return {
			items: ordered.slice(cursor, cursor + limit).map(({ match, verse }) => ({
				...match,
				verseText: spokenText(verse),
			})),
			total: ordered.length,
			nextCursor: cursor + limit < ordered.length ? cursor + limit : null,
		};
	}

	function search({ spellings, book, cursor = 0, limit = 20 }: SearchInput): {
		items: IndexedOccurrence[];
		total: number;
		nextCursor: number | null;
	} {
		const forms = parseSpellings(spellings);
		if (book !== undefined && !books.has(book))
			throw new ContributionAgentToolInputError("invalid_arguments");
		assertPage(cursor, limit, 100);
		const cacheKey = JSON.stringify([forms, book ?? null]);
		const cached = orderedCache.get(cacheKey);
		if (cached) {
			orderedCache.delete(cacheKey);
			orderedCache.set(cacheKey, cached);
			return pageOrdered(cached, cursor, limit);
		}
		const matches = new Map<
			string,
			{ match: CitedOccurrence; verse: Segment[] }
		>();
		for (const form of forms) {
			for (const posting of suffixPostings(form[0])) {
				const { chapter, verse: verseIndex, segment } = posting;
				if (
					book !== undefined &&
					chapter.book !== book &&
					chapter.parentBook !== book
				)
					continue;
				const verse = chapter.verses[verseIndex];
				const end = segment + form.length - 1;
				if (end >= verse.length) continue;
				if (
					form
						.slice(1)
						.some(
							(expectedWord, i) =>
								consonants(surface(verse[segment + i + 1])) !== expectedWord,
						)
				)
					continue;
				const text = selectedText(verse, segment, end);
				if (!text) continue;
				const match = {
					perekId: chapter.perekId,
					pasukNumber: verseIndex + 1,
					segmentStart: segment,
					segmentEnd: end,
					text,
					citation: cite(chapter, verseIndex + 1),
				};
				matches.set(keyOf(match), { match, verse });
			}
		}
		const ordered = [...matches.values()].sort(
			({ match: a }, { match: b }) =>
				a.perekId - b.perekId ||
				a.pasukNumber - b.pasukNumber ||
				a.segmentStart - b.segmentStart ||
				a.segmentEnd - b.segmentEnd,
		);
		orderedCache.set(cacheKey, ordered);
		if (orderedCache.size > 16) {
			const oldest = orderedCache.keys().next().value;
			if (oldest !== undefined) orderedCache.delete(oldest);
		}
		return pageOrdered(ordered, cursor, limit);
	}

	function readChapter(perekId: number, cursor = 0, limit = 10) {
		assertPage(cursor, limit, 25);
		const chapter = byPerek.get(perekId);
		if (!chapter) throw new Error("Unknown canonical Scripture chapter");
		const total = chapter.verses.length;
		return {
			perekId,
			book: chapter.book,
			chapter: chapter.chapter,
			citation: `${chapter.book} ${toHebrewLetters(chapter.chapter)}`,
			items: chapter.verses
				.slice(cursor, cursor + limit)
				.map((verse, offset) => {
					const pasukNumber = cursor + offset + 1;
					return {
						pasukNumber,
						citation: cite(chapter, pasukNumber),
						text: spokenText(verse),
					};
				}),
			total,
			nextCursor: cursor + limit < total ? cursor + limit : null,
		};
	}

	function locateOccurrence({
		perekId,
		pasukNumber,
		segmentStart,
		segmentEnd,
		text,
	}: ScriptureOccurrence) {
		const chapter = byPerek.get(perekId);
		const verse = chapter?.verses[pasukNumber - 1];
		if (
			!chapter ||
			!Number.isSafeInteger(pasukNumber) ||
			!verse ||
			!Number.isSafeInteger(segmentStart) ||
			!Number.isSafeInteger(segmentEnd) ||
			segmentStart < 0 ||
			segmentEnd < segmentStart ||
			segmentEnd >= verse.length ||
			!text ||
			selectedText(verse, segmentStart, segmentEnd) !== text
		)
			return null;
		return { chapter, verse };
	}

	function readContext(
		occurrence: ScriptureOccurrence,
	): PlaceOccurrenceContext | null {
		const location = locateOccurrence(occurrence);
		if (!location) return null;
		const { verse } = location;
		const { segmentStart, segmentEnd, text } = occurrence;
		const lastSegment = verse[segmentEnd];
		// A selected ktiv replaces every segment of its paired qri.
		const written = Array.isArray(lastSegment) ? lastSegment : null;
		const readingStart = written ? segmentEnd + (written[1] ?? 1) : -1;
		const readingEnd = readingStart + (written?.[2] ?? 1);
		const earlier: string[] = [];
		const later: string[] = [];
		for (const [position, segment] of verse.entries()) {
			if (
				(position >= readingStart && position < readingEnd) ||
				(position >= segmentStart && position <= segmentEnd)
			)
				continue;
			if (Array.isArray(segment) && segment[1] !== 0) continue;
			const word = surface(segment);
			if (word) (position < segmentStart ? earlier : later).push(word);
		}
		const before = joinSegments(earlier);
		const after = joinSegments(later);
		return {
			before: before + wordSeparator(before),
			after: after ? wordSeparator(text) + after : "",
		};
	}

	function contexts(
		occurrences: readonly ScriptureOccurrence[],
	): Record<string, PlaceOccurrenceContext> {
		return Object.fromEntries(
			occurrences.flatMap((occurrence) => {
				const context = readContext(occurrence);
				return context ? [[keyOf(occurrence), context] as const] : [];
			}),
		);
	}

	function validate(
		occurrences: readonly ScriptureOccurrence[],
	): CitedOccurrence[] {
		if (!Array.isArray(occurrences) || occurrences.length > 1600)
			throw new Error(
				"At most 1600 scripture occurrences can be reviewed together",
			);
		const seen = new Set<string>();
		return occurrences.map((occurrence) => {
			const location = locateOccurrence(occurrence);
			if (!location)
				throw new Error(
					"Scripture occurrence does not match the exact canonical word span",
				);
			const { perekId, pasukNumber, segmentStart, segmentEnd, text } =
				occurrence;
			const match = {
				perekId,
				pasukNumber,
				segmentStart,
				segmentEnd,
				text,
				citation: cite(location.chapter, pasukNumber),
			};
			const key = keyOf(match);
			if (seen.has(key)) throw new Error("Duplicate scripture occurrence");
			seen.add(key);
			return match;
		});
	}

	return { search, validate, readChapter, contexts };
}

const corpusName = "sefaria-dump-5784-sivan-4.tanah_view.json";

async function loadIndex() {
	const packedPath = resolve("scripture-occurrences.json");
	try {
		const content = await readFile(packedPath, "utf8");
		return createScriptureOccurrenceIndex(JSON.parse(content) as Chapter[]);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	// Dev, local tests and local builds can read the same tracked corpus
	// directly. Container builds install the compact corpus above.
	const corpusPath = resolve("../bible-on-site/src/data/db", corpusName);
	const books = JSON.parse(await readFile(corpusPath, "utf8")) as CorpusBook[];
	return createScriptureOccurrenceIndex(packScriptureCorpus(books));
}

let index: ReturnType<typeof loadIndex> | undefined;
function scriptureIndex() {
	index ??= loadIndex().catch((error) => {
		index = undefined;
		throw error;
	});
	return index;
}

export async function searchScriptureOccurrences(input: SearchInput) {
	return (await scriptureIndex()).search(input);
}

export async function readScriptureChapter(
	perekId: number,
	cursor?: number,
	limit?: number,
) {
	return (await scriptureIndex()).readChapter(perekId, cursor, limit);
}

export async function validateScriptureOccurrences(
	occurrences: readonly ScriptureOccurrence[],
): Promise<CitedOccurrence[]> {
	return (await scriptureIndex()).validate(occurrences);
}

export async function readScriptureOccurrenceContexts(
	occurrences: readonly ScriptureOccurrence[],
): Promise<Record<string, PlaceOccurrenceContext>> {
	return (await scriptureIndex()).contexts(occurrences);
}

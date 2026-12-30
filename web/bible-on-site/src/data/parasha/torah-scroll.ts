import type { Segment } from "@/data/db/tanah-view-types";
import { getPerekByPerekId } from "@/data/perek-dto";
import { pointedSegment, segmentFlags } from "@/lib/tanach/niqqud";
import type { ReadingUnit, ScriptureCoordinate } from "@/lib/reading/contract";
import {
	compareCoordinates,
	rangeContainsCoordinate,
} from "@/lib/reading/ranges";
import { DEFAULT_ALIYAH_SCHEME, getStandaloneReading } from "./parasha-aliyot";
import layoutData from "./torah-scroll-layout.json";

/**
 * The Sefer Torah layout: 245 columns of 42 rows, each row bounded by the
 * exact canonical word it begins and ends on. Like the aliyot this is a
 * Torah-only boundary layer over the canonical corpus — it never copies
 * scripture. The source table is imported and verified by
 * `devops/import-torah-scroll-layout.mjs`; provenance, the row grammar and
 * the letter-count proof are in docs/data/torah-scroll-layout.md.
 */

export type SpecialLetterForm = "large" | "small" | "broken";

interface SourceLayout {
	version: number;
	provenance: Record<string, string>;
	rowsPerColumn: number;
	/** Scroll letters, where they differ from the corpus (ktiv). */
	spelling: Record<string, string>;
	specialLetters: Record<string, { letter: number; form: SpecialLetterForm }>;
	columns: string[][];
}

const source = layoutData as unknown as SourceLayout;

export const SCROLL_ROWS_PER_COLUMN = source.rowsPerColumn;
export const SCROLL_COLUMN_COUNT = source.columns.length;

/** One word of the scroll, with the vocalized word read from it. */
export interface ScrollWord {
	perekId: number;
	pasuk: number;
	/** 0-based index into the pasuk's segments. */
	segmentIndex: number;
	/** Vocalized qri, as displayed facing the scroll. */
	pointed: string;
	flags?: string;
	/** Letters as written in the scroll; empty when written with the
	 * previous word (צורישדי). Keeps the dots the scribe adds. */
	written: string;
	special?: { letter: number; form: SpecialLetterForm };
	/** Whether the word belongs to the requested parasha. */
	inUnit: boolean;
}

export interface ScrollRow {
	/** Word groups parted by a closed-section or song space. Empty rows
	 * (between sefarim, around the songs) have none. */
	blocks: ScrollWord[][];
	/** An open section ends the row, leaving its remainder blank. */
	isOpen: boolean;
	/** Pesukim beginning in the row. */
	pesukim: { perekId: number; pasuk: number }[];
	/** Shabbat aliyah labels beginning in the row. */
	aliyot: string[];
	/** Natural width of the written words, in ems. */
	width: number;
}

export interface ScrollColumn {
	/** 1-based column number, 1–245. */
	number: number;
	rows: ScrollRow[];
	/** Width of the longest row in ems. */
	width: number;
	/** 0-based row the parasha begins on, in the column that opens it. */
	unitStartRow?: number;
}

/** Letter widths of the site typeface (Al Heperek), in ems. */
const LETTER_WIDTHS: Record<string, number> = {
	א: 0.64,
	ב: 0.58,
	ג: 0.47,
	ד: 0.57,
	ה: 0.6,
	ו: 0.25,
	ז: 0.32,
	ח: 0.6,
	ט: 0.62,
	י: 0.25,
	כ: 0.55,
	ך: 0.57,
	ל: 0.51,
	מ: 0.64,
	ם: 0.61,
	נ: 0.4,
	ן: 0.25,
	ס: 0.61,
	ע: 0.61,
	פ: 0.59,
	ף: 0.61,
	צ: 0.56,
	ץ: 0.56,
	ק: 0.59,
	ר: 0.54,
	ש: 0.71,
	ת: 0.63,
};
const WORD_SPACE = 0.3;
/** Room the common column gives its rows; songs may need a wider one. */
const COLUMN_WIDTH = 19.5;

export const INVERTED_NUN = "׆";

function parseCoordinate(text: string): Required<ScriptureCoordinate> {
	const [perekId, pasuk, segmentIndex] = text.split(":").map(Number);
	return { perekId, pasuk, segmentIndex };
}

function blocksOf(row: string): string[] {
	return row.replace(/\.$/, "").split(/[|/]/).filter(Boolean);
}

function pointedValue(
	segments: Segment[],
	index: number,
): Pick<ScrollWord, "pointed" | "flags"> {
	const segment = segments[index] as Extract<Segment, { value: string }>;
	if (segment.type === "qri")
		return { pointed: pointedSegment(segment), flags: segmentFlags(segment) };
	const readings = segments.flatMap((candidate, candidateIndex) =>
		candidate.type === "qri" &&
		candidate.ktivOffset !== undefined &&
		candidateIndex + candidate.ktivOffset === index
			? [candidate]
			: [],
	);
	return {
		pointed: readings.map(pointedSegment).join(" "),
		flags: readings
			.map((part) =>
				segmentFlags(part).padEnd(
					part.value.replace(/[^א-ת]/gu, "").length,
					"0",
				),
			)
			.join(""),
	};
}

function blockWords(block: string, unit: ReadingUnit): ScrollWord[] {
	const [start, end] = block.split("-").map(parseCoordinate);
	const words: ScrollWord[] = [];
	for (let perekId = start.perekId; perekId <= end.perekId; perekId++) {
		const { pesukim } = getPerekByPerekId(perekId);
		pesukim.forEach(({ segments }, pasukIndex) => {
			segments.forEach((segment, segmentIndex) => {
				const coordinate = { perekId, pasuk: pasukIndex + 1, segmentIndex };
				if (
					compareCoordinates(coordinate, start, "start") < 0 ||
					compareCoordinates(coordinate, end, "start") > 0 ||
					(segment.type !== "ktiv" && segment.type !== "qri") ||
					// Read from the ktiv word that already represents it.
					(segment.type === "qri" && segment.ktivOffset !== undefined)
				) {
					return;
				}
				const key = `${perekId}:${pasukIndex + 1}:${segmentIndex}`;
				const isNun = segment.value.includes(INVERTED_NUN);
				words.push({
					...coordinate,
					...(isNun
						? { pointed: INVERTED_NUN }
						: pointedValue(segments, segmentIndex)),
					written: isNun
						? INVERTED_NUN
						: (source.spelling[key] ??
							segment.value.replace(/[^א-ת\u05C4]/g, "")),
					...(source.specialLetters[key]
						? { special: source.specialLetters[key] }
						: {}),
					inUnit: unit.ranges.some((range) =>
						rangeContainsCoordinate(range, coordinate),
					),
				});
			});
		});
	}
	return words;
}

function writtenWidth(blocks: ScrollWord[][]): number {
	const words = blocks.flat().filter((word) => word.written !== "");
	let width = Math.max(words.length - 1, 0) * WORD_SPACE;
	for (const word of words) {
		for (const letter of word.written) width += LETTER_WIDTHS[letter] ?? 0;
	}
	return width;
}

function columnOverlapsUnit(rows: string[], unit: ReadingUnit): boolean {
	const blocks = rows.flatMap(blocksOf);
	const start = parseCoordinate(blocks[0].split("-")[0]);
	const end = parseCoordinate(blocks[blocks.length - 1].split("-")[1]);
	return unit.ranges.some(
		(range) =>
			compareCoordinates(range.start, end, "start") <= 0 &&
			compareCoordinates(range.end, start, "end") >= 0,
	);
}

/** The whole scroll columns a parasha is written on, in reading order. */
export function getScrollColumnsForUnit(unit: ReadingUnit): ScrollColumn[] {
	const aliyot = getStandaloneReading(unit.unitId).schemes[
		DEFAULT_ALIYAH_SCHEME
	];
	const [{ start }] = unit.ranges;
	const isUnitStart = (word: ScrollWord) =>
		word.perekId === start.perekId &&
		word.pasuk === start.pasuk &&
		word.segmentIndex === 0;
	return source.columns.flatMap((sourceRows, index) => {
		if (!columnOverlapsUnit(sourceRows, unit)) return [];
		const rows = sourceRows.map((sourceRow): ScrollRow => {
			const blocks = blocksOf(sourceRow).map((block) =>
				blockWords(block, unit),
			);
			const pesukim = blocks
				.flat()
				.filter((word) => word.segmentIndex === 0)
				.map(({ perekId, pasuk }) => ({ perekId, pasuk }));
			return {
				blocks,
				isOpen: sourceRow.endsWith("."),
				pesukim,
				// The maftir may begin on the same pasuk as שביעי.
				aliyot: pesukim.flatMap(({ perekId, pasuk }) =>
					aliyot
						.filter(
							({ range: { start } }) =>
								start.perekId === perekId && start.pasuk === pasuk,
						)
						.map(({ label }) => label),
				),
				width: writtenWidth(blocks),
			};
		});
		const unitStartRow = rows.findIndex((row) =>
			row.blocks.flat().some(isUnitStart),
		);
		return [
			{
				...(unitStartRow >= 0 ? { unitStartRow } : {}),
				number: index + 1,
				rows,
				width: Math.max(COLUMN_WIDTH, ...rows.map((row) => row.width)),
			},
		];
	});
}

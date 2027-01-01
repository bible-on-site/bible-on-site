import type { ScriptureRange } from "@/lib/reading/contract";
import {
	COLUMN_WIDTH,
	isWord,
	type ScrollColumn,
	type ScrollRow,
	type ScrollWord,
	scanText,
	toRow,
} from "./torah-scroll";

/**
 * The haftarah as the columns of a scroll. Unlike a Sefer Torah, no
 * tradition says where its columns and rows begin, so they are laid out here
 * for even rows. The open and closed sections of the text are kept.
 */

/** Rows a column may take before another one is opened. */
const MAX_ROWS = 32;
/** The space of a closed section inside a row, in ems. */
const SECTION_SPACE = 3;

/** Words read without a blank row end; each block opens a closed section. */
type Passage = ScrollWord[][];

function passagesOf(range: ScriptureRange): Passage[] {
	const passages: Passage[] = [[[]]];
	const items = scanText(
		{ perekId: range.start.perekId, pasuk: 1, segmentIndex: 0 },
		{
			perekId: range.end.perekId,
			pasuk: Number.POSITIVE_INFINITY,
			segmentIndex: 0,
		},
		[range],
	);
	for (const item of items) {
		if (!item.inUnit) continue;
		if (isWord(item)) passages.at(-1)?.at(-1)?.push(item);
		else if (item.section === "ptuha") passages.push([[]]);
		else passages.at(-1)?.push([]);
	}
	return passages
		.map((blocks) => blocks.filter((words) => words.length > 0))
		.filter((blocks) => blocks.length > 0);
}

/** Breaks a passage where its rows come out as even as they can. */
function breakRows(passage: Passage): ScrollRow[] {
	const words = passage.flat();
	const openings = new Set(passage.map(([first]) => words.indexOf(first)));
	const rowOf = (from: number, to: number): ScrollRow => {
		const blocks: ScrollWord[][] = [];
		for (let index = from; index < to; index++) {
			if (index === from || openings.has(index)) blocks.push([]);
			blocks.at(-1)?.push(words[index]);
		}
		// A row that ends with its section stays blank to the edge.
		return toRow(blocks, to === words.length || openings.has(to));
	};
	// The best rows from every word to the end of the passage.
	const best = [{ cost: 0, rows: [] as ScrollRow[] }];
	for (let from = words.length - 1; from >= 0; from--) {
		let choice: (typeof best)[number] | undefined;
		for (let to = from + 1; to <= words.length; to++) {
			const row = rowOf(from, to);
			const room =
				COLUMN_WIDTH - row.width - (row.blocks.length - 1) * SECTION_SPACE;
			if (room < 0 && to > from + 1) break;
			const isFilled = row.isOpen || row.blocks.length > 1;
			const rest = best[words.length - to];
			const cost = rest.cost + (isFilled ? 0 : room ** 2);
			if (!choice || cost < choice.cost)
				choice = { cost, rows: [row, ...rest.rows] };
		}
		if (choice) best.push(choice);
	}
	return best[words.length].rows;
}

/** The columns of a haftarah, of about the same height. */
export function getHaftarahColumns(ranges: ScriptureRange[]): ScrollColumn[] {
	const rows = ranges.flatMap(passagesOf).flatMap(breakRows);
	const count = Math.ceil(rows.length / MAX_ROWS);
	const perColumn = Math.ceil(rows.length / count);
	return Array.from({ length: count }, (_, index) => ({
		...(index === 0 ? { unitStartRow: 0 } : {}),
		number: index + 1,
		rows: rows.slice(index * perColumn, (index + 1) * perColumn),
		width: COLUMN_WIDTH,
	}));
}

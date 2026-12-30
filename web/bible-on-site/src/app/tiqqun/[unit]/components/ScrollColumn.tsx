import { toLetters } from "gematry";
import type { CSSProperties, ReactNode } from "react";
import { DivineNameText } from "@/app/929/[number]/components/DivineNameText";
import {
	TaamimVariantSpace,
	TaamimVariantText,
} from "@/app/929/[number]/components/TaamimSegmentText";
import { getHaftarahColumns } from "@/data/parasha/haftarah-scroll";
import {
	type ParashaHaftara,
	rangesRefSpans,
} from "@/data/parasha/parasha-units";
import {
	type ScrollColumn as Column,
	SCROLL_COLUMN_COUNT,
	type ScrollRow,
	type ScrollWord,
} from "@/data/parasha/torah-scroll";
import { getPerekByPerekId } from "@/data/perek-dto";
import { containsDivineName } from "@/lib/divine-name-masking";
import { isTaamimSegment } from "@/lib/taamim";
import { UNIT_START_ANCHOR } from "@/lib/tiqqun";
import styles from "../tiqqun.module.css";
import { HaftarahReader } from "./HaftarahReader";
import { AliyahLabels, TiqqunScroll } from "./TiqqunReader";
import { WrittenName } from "./WrittenName";

const MAX_LETTER_STRETCH = 1.12;
/** Room for the hyphen הסתר שם השם may add to a name, in ems. */
const HYPHEN_WIDTH = 0.35;

/** Parchment sheets are sewn together every few columns; four is common. */
const COLUMNS_PER_SHEET = 4;

type Side = "pointed" | "written";

function writtenWord({ written, pointed, special }: ScrollWord): ReactNode {
	if (containsDivineName(pointed)) {
		return <WrittenName pointed={pointed} written={written} />;
	}
	if (!special) return written;
	return (
		<>
			{written.slice(0, special.letter)}
			<span data-letter={special.form}>{written[special.letter]}</span>
			{written.slice(special.letter + 1)}
		</>
	);
}

/** The vocalized word, with the space (if any) that parts it from the next. */
function PointedWord({ word, isLast }: { word: ScrollWord; isLast: boolean }) {
	const { perekId, pasuk, pointed: value } = word;
	// Taamim variants address segments from 1.
	const segmentIndex = word.segmentIndex + 1;
	if (isTaamimSegment(perekId, pasuk, segmentIndex)) {
		const props = { perekId, pasuk, segmentIndex, value };
		return (
			<>
				<TaamimVariantText {...props} />
				{!isLast && <TaamimVariantSpace {...props} />}
			</>
		);
	}
	return (
		<>
			{containsDivineName(value) ? <DivineNameText value={value} /> : value}
			{isLast || value.endsWith("־") ? null : " "}
		</>
	);
}

function Word({
	word,
	side,
	isLast,
}: {
	word: ScrollWord;
	side: Side;
	isLast: boolean;
}) {
	const body =
		side === "written" ? (
			<>
				{writtenWord(word)}
				{isLast ? null : " "}
			</>
		) : (
			<PointedWord word={word} isLast={isLast} />
		);
	return word.inUnit ? body : <span data-outside="">{body}</span>;
}

function Block({ words, side }: { words: ScrollWord[]; side: Side }) {
	const shown =
		side === "written" ? words.filter((word) => word.written !== "") : words;
	return (
		<span className={styles.block}>
			{shown.map((word, index) => (
				<Word
					key={`${word.perekId}:${word.pasuk}:${word.segmentIndex}`}
					word={word}
					side={side}
					isLast={index === shown.length - 1}
				/>
			))}
		</span>
	);
}

/** The pesukim opening on a row, as aliyot are looked up by them. */
const rowStarts = (row: ScrollRow) =>
	row.pesukim.map(({ perekId, pasuk }) => `${perekId}:${pasuk}`);

/** Perek and pasuk letters beside the row, as printed tiqqunim place them. */
function RowMargin({ row }: { row: ScrollRow }) {
	return (
		<span className={styles.margin}>
			<AliyahLabels starts={rowStarts(row)} />
			{row.pesukim
				.map(({ perekId, pasuk }) =>
					pasuk === 1
						? `${getPerekByPerekId(perekId).perekHeb} ${toLetters(pasuk)}`
						: toLetters(pasuk),
				)
				.join(", ")}
		</span>
	);
}

/**
 * How far a scribe draws the letters of a full row out (or in) to meet the
 * column edge, before the word spaces take the rest.
 */
function letterStretch(row: ScrollRow, column: Column): number {
	if (row.isOpen || row.blocks.length !== 1) return 1;
	const hyphens = row.blocks[0].filter(
		({ pointed, written }) =>
			!written.includes("יהוה") && containsDivineName(pointed),
	).length;
	const width = row.width + hyphens * HYPHEN_WIDTH;
	return Math.min(column.width / width, MAX_LETTER_STRETCH);
}

function Rows({
	column,
	side,
	isAnchored,
}: {
	column: Column;
	side: Side;
	isAnchored: boolean;
}) {
	return (
		<div className={styles[side]} data-side={side}>
			{column.rows.map((row, index) => (
				<div
					// biome-ignore lint/suspicious/noArrayIndexKey: rows are positional
					key={index}
					style={
						{
							"--row": index + 1,
							...(side === "written" && {
								"--stretch": letterStretch(row, column).toFixed(3),
							}),
						} as CSSProperties
					}
					className={styles.row}
					data-row={index + 1}
					data-starts={rowStarts(row).join(" ") || undefined}
					data-opening={index === column.unitStartRow ? "" : undefined}
					id={
						isAnchored && index === column.unitStartRow
							? `${side}-${UNIT_START_ANCHOR}`
							: undefined
					}
					data-spacing={
						row.blocks.length > 1 ? "gap" : row.isOpen ? "open" : undefined
					}
				>
					{side === "pointed" && <RowMargin row={row} />}
					{row.blocks.map((words) => (
						<Block
							key={`${words[0].perekId}:${words[0].pasuk}:${words[0].segmentIndex}`}
							words={words}
							side={side}
						/>
					))}
				</div>
			))}
		</div>
	);
}

/** The columns of one Torah scroll, between its rollers. */
export function ScrollStage({
	columns,
	index = 0,
	titleOffset,
}: {
	columns: Column[];
	index?: number;
	titleOffset?: number;
}) {
	return (
		<TiqqunScroll
			index={index}
			titleOffset={titleOffset}
			rolledBefore={(columns[0].number - 1) / SCROLL_COLUMN_COUNT}
			rolledAfter={1 - columns[columns.length - 1].number / SCROLL_COLUMN_COUNT}
		>
			{columns.map((column) => (
				<ScrollColumn key={column.number} column={column} scroll={index} />
			))}
		</TiqqunScroll>
	);
}

/** The haftarah of every custom, each written on a scroll of its own. */
export function HaftarahStage({
	haftarot,
	notes,
}: {
	haftarot: ParashaHaftara[];
	notes: string[];
}) {
	return (
		<HaftarahReader
			notes={notes}
			variants={haftarot.map(({ id, label, customs, note, ranges }) => ({
				id,
				label,
				customs,
				note,
				refSpan: rangesRefSpans(ranges).join(" + "),
				columns: getHaftarahColumns(ranges).map((column) => (
					<ScrollColumn key={column.number} column={column} scroll={id} />
				)),
			}))}
		/>
	);
}

/** One scroll column: the vocalized side facing the scroll side. */
export function ScrollColumn({
	column,
	scroll = 0,
}: {
	column: Column;
	/** Its scroll on the page; the first Torah scroll holds the anchors. */
	scroll?: number | string;
}) {
	const isAnchored = scroll === 0;
	const titleId = `column-${isAnchored ? "" : `${scroll}-`}${column.number}`;
	return (
		<section
			className={styles.column}
			data-seam={column.number % COLUMNS_PER_SHEET === 0 ? "" : undefined}
			style={{ "--column-ems": column.width.toFixed(2) } as CSSProperties}
			aria-labelledby={titleId}
		>
			<h2 id={titleId} className={styles.columnTitle}>
				עמוד {toLetters(column.number)}
			</h2>
			<div className={styles.sides}>
				<Rows column={column} side="pointed" isAnchored={isAnchored} />
				<Rows column={column} side="written" isAnchored={isAnchored} />
			</div>
		</section>
	);
}

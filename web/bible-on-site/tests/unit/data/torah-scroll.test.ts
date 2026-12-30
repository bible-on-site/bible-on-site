/** @jest-environment node */
/**
 * The Sefer Torah layout against the canonical corpus: every word sits in
 * exactly one row, and the letters written add up to a kosher scroll.
 */
import { getAllParashaUnits } from "@/data/parasha/parasha-units";
import {
	getScrollColumnsForUnit,
	INVERTED_NUN,
	SCROLL_COLUMN_COUNT,
	SCROLL_ROWS_PER_COLUMN,
	type ScrollColumn,
	type ScrollWord,
} from "@/data/parasha/torah-scroll";
import { getPerekByPerekId } from "@/data/perek-dto";

const units = getAllParashaUnits();
const unitBySlug = (slug: string) => {
	const unit = units.find((candidate) => candidate.slug === slug);
	if (!unit) throw new Error(`no parasha ${slug}`);
	return unit;
};
const wordsOf = (column: ScrollColumn) =>
	column.rows.flatMap((row) => row.blocks.flat());
const keyOf = ({ perekId, pasuk, segmentIndex }: ScrollWord) =>
	`${perekId}:${pasuk}:${segmentIndex}`;

const columnsByUnit = units.map((unit) => ({
	unit,
	columns: getScrollColumnsForUnit(unit),
}));
const scroll = [
	...new Map(
		columnsByUnit.flatMap(({ columns }) =>
			columns.map((column) => [column.number, column] as const),
		),
	).values(),
];
const allWords = scroll.flatMap(wordsOf);

describe("Torah scroll layout", () => {
	it("has 245 columns of 42 rows, all reached through the parashot", () => {
		expect(scroll.map((column) => column.number)).toEqual(
			Array.from({ length: 245 }, (_, index) => index + 1),
		);
		expect(SCROLL_COLUMN_COUNT).toBe(245);
		expect(SCROLL_ROWS_PER_COLUMN).toBe(42);
		expect(scroll.every((column) => column.rows.length === 42)).toBe(true);
	});

	it("puts every Torah word in exactly one row, in order", () => {
		const expected: string[] = [];
		for (let perekId = 1; perekId <= 187; perekId++) {
			getPerekByPerekId(perekId).pesukim.forEach((pasuk, pasukIndex) => {
				pasuk.segments.forEach((segment, segmentIndex) => {
					if (
						segment.type === "ktiv" ||
						(segment.type === "qri" && segment.ktivOffset === undefined)
					) {
						expected.push(`${perekId}:${pasukIndex + 1}:${segmentIndex}`);
					}
				});
			});
		}
		expect(allWords.map(keyOf)).toEqual(expected);
	});

	it("writes the 304,805 letters of a kosher scroll, sefer by sefer", () => {
		const seferEnds = [50, 90, 117, 153, 187];
		const letters = [0, 0, 0, 0, 0];
		for (const { perekId, written } of allWords) {
			letters[seferEnds.findIndex((end) => perekId <= end)] += written.replace(
				/[^א-ת]/g,
				"",
			).length;
		}
		expect(letters).toEqual([78064, 63529, 44790, 63530, 54892]);
	});

	it("opens every column with ו except the fixed exceptions", () => {
		expect(
			scroll.flatMap((column) => {
				const [first] = wordsOf(column);
				return first.written.startsWith("ו")
					? []
					: [[column.number, first.written]];
			}),
		).toEqual([
			[1, "בראשית"],
			[59, "יהודה"],
			[78, "הבאים"],
			[102, "שמר"],
			[132, "שני"],
			[184, "מה"],
		]);
	});

	it("keeps each word's vocalized reading", () => {
		expect(allWords.every((word) => word.pointed !== "")).toBe(true);
		expect(allWords.find((word) => keyOf(word) === "115:2:4")).toMatchObject({
			written: "ואמרת", pointed: "וְאָֽמַרְתָּ֣", flags: "1",
		});
	});

	it("assigns every word to exactly one parasha", () => {
		const owned = columnsByUnit.flatMap(({ columns }) =>
			columns
				.flatMap(wordsOf)
				.filter((word) => word.inUnit)
				.map(keyOf),
		);
		expect(owned).toHaveLength(allWords.length);
		expect(new Set(owned).size).toBe(allWords.length);
	});

	it("marks where each parasha begins, and its aliyot", () => {
		for (const { unit, columns } of columnsByUnit) {
			const starts = columns.filter(
				(column) => column.unitStartRow !== undefined,
			);
			expect(starts).toHaveLength(1);
			expect(starts[0].number).toBe(columns[0].number);
			expect(
				wordsOf(columns[0]).some(
					(word) =>
						word.inUnit && word.perekId === unit.ranges[0].start.perekId,
				),
			).toBe(true);
			expect(
				columns.flatMap((column) => column.rows.flatMap((row) => row.aliyot)),
			).toHaveLength(unit.slug === "וזאת-הברכה" ? 7 : 8);
		}
	});

	it("draws the special letters where they belong", () => {
		const specials = allWords.filter((word) => word.special);
		expect(specials).toHaveLength(20);
		for (const { written, special } of specials) {
			expect(written[special?.letter ?? -1]).toMatch(/[א-ת]/);
		}
		expect(specials[0]).toMatchObject({
			written: "בראשית",
			special: { letter: 0, form: "large" },
		});
		expect(
			specials.find((word) => word.special?.form === "broken")?.written,
		).toBe("שלום");
	});

	it("wraps ויהי בנסע הארן in the two inverted nuns", () => {
		const nuns = allWords.filter((word) => word.written === INVERTED_NUN);
		expect(nuns.map(({ perekId, pasuk }) => [perekId, pasuk])).toEqual([
			[127, 34],
			[127, 36],
		]);
	});

	it("lays out both songs with their gaps and leaves space between sefarim", () => {
		const sea = scroll[77];
		expect(sea.rows.some((row) => row.blocks.length === 3)).toBe(true);
		const haazinu = getScrollColumnsForUnit(unitBySlug("האזינו"));
		expect(
			haazinu
				.flatMap((column) => column.rows)
				.filter((row) => row.blocks.length === 2).length,
		).toBeGreaterThanOrEqual(67);
		const shmot = getScrollColumnsForUnit(unitBySlug("שמות"))[0];
		expect(
			shmot.rows
				.slice((shmot.unitStartRow ?? 0) - 4, shmot.unitStartRow)
				.map((row) => row.blocks.length),
		).toEqual([0, 0, 0, 0]);
	});

	it("keeps the written spelling and the reading of a ktiv-qri word apart", () => {
		const word = allWords.find(
			(candidate) => candidate.perekId === 8 && candidate.written === "הוצא",
		);
		expect(word?.pointed.replace(/[^א-ת]/g, "")).toBe("היצא");
	});

	it("follows the scroll where the corpus spelling differs", () => {
		const [word] = allWords.filter(
			({ perekId, pasuk, segmentIndex }) =>
				perekId === 187 && pasuk === 11 && segmentIndex === 1,
		);
		expect(word.written).toBe("האתת");
		expect(word.pointed.replace(/[^א-ת]/g, "")).toBe("האתות");
	});

	it.each([
		[16, 38, "יוליד", "יצחק"],
		[82, 23, "הם", "הזה"],
		[83, 13, "או", "במשך"],
		[83, 15, "העם", "ויאמר"],
		[83, 29, "יהוה", "לעלת"],
		[83, 32, "אתה", "לעלת"],
		[88, 15, "תהיה", "מעט"],
	])(
		"breaks column %i row %i where the printed tiqqun does",
		(column, row, first, last) => {
			const words = scroll[column - 1].rows[row - 1].blocks.flat();
			expect(words[0].written).toBe(first);
			expect(words.at(-1)?.written).toBe(last);
		},
	);
});

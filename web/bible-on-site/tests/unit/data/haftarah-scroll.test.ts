/** @jest-environment node */
/** Every haftarah of the table, laid out on scroll columns. */
import { getHaftarahColumns } from "@/data/parasha/haftarah-scroll";
import {
	getAllParashaUnits,
	getParashaEntry,
	getParashaOccasions,
} from "@/data/parasha/parasha-units";
import { getPerekByPerekId } from "@/data/perek-dto";

const haftarot = [
	...getAllParashaUnits().flatMap(
		({ unitId }) => getParashaEntry(unitId).haftarot,
	),
	...getParashaOccasions().flatMap((occasion) => occasion.haftarot),
];
const columnsOf = (id: string) => {
	const haftarah = haftarot.find((candidate) => candidate.id === id);
	if (!haftarah) throw new Error(`no haftarah ${id}`);
	return getHaftarahColumns(haftarah.ranges);
};

describe("the haftarah as a scroll", () => {
	it("writes every pasuk once, in order, on rows that fit the column", () => {
		expect(haftarot.length).toBeGreaterThan(100);
		for (const { id, ranges } of haftarot) {
			const columns = getHaftarahColumns(ranges);
			const rows = columns.flatMap((column) => column.rows);
			const pesukim = rows.flatMap((row) => row.pesukim);
			const expected = ranges.flatMap(({ start, end }) => {
				const found = [];
				for (let perekId = start.perekId; perekId <= end.perekId; perekId++) {
					const from = perekId === start.perekId ? start.pasuk : 1;
					const to =
						perekId === end.perekId
							? end.pasuk
							: getPerekByPerekId(perekId).pesukim.length;
					for (let pasuk = from; pasuk <= to; pasuk++)
						found.push({ perekId, pasuk });
				}
				return found;
			});
			expect({ id, pesukim }).toEqual({ id, pesukim: expected });
			for (const row of rows) {
				expect(row.width).toBeLessThanOrEqual(columns[0].width);
				expect(row.blocks.length).toBeGreaterThan(0);
			}
			const heights = columns.map((column) => column.rows.length);
			expect(Math.max(...heights)).toBeLessThanOrEqual(32);
			expect(columns[0].unitStartRow).toBe(0);
		}
	});

	it("stretches few rows by more than a sixth", () => {
		const rows = haftarot
			.flatMap(({ ranges }) => getHaftarahColumns(ranges))
			.flatMap((column) =>
				column.rows
					.filter((row) => !row.isOpen && row.blocks.length === 1)
					.map((row) => row.width / column.width),
			);
		const loose = rows.filter((share) => share < 0.85);
		expect(loose.length / rows.length).toBeLessThan(0.02);
	});

	it("ends the row at an open section", () => {
		const [column] = columnsOf(haftarot[0].id);
		expect(column.rows.some((row) => row.isOpen)).toBe(true);
	});
});

/** @jest-environment node */
import { resolveParashaSegment } from "@/data/parasha/parasha-slugs";
import {
	getAllParashaUnits,
	getParashaUnitById,
	rangesRefSpans,
} from "@/data/parasha/parasha-units";
import {
	getOccasionReadings,
	getParashaDivisions,
} from "@/data/parasha/tiqqun-readings";
import { getScrollColumns } from "@/data/parasha/torah-scroll";
import { rangeContainsCoordinate } from "@/lib/reading/ranges";

const occasions = [...getOccasionReadings().values()];
const aliyot = (slug: string, division = 0) =>
	getOccasionReadings()
		.get(slug)
		?.divisions[division].aliyot.map(({ label, refSpan }) => [label, refSpan]);

describe("special-day readings", () => {
	it("names 46 days, none of which shadows a parasha", () => {
		expect(occasions).toHaveLength(46);
		for (const { occasion } of occasions) {
			expect(occasion.slug).toMatch(/^[א-ת]+(-[א-ת]+)*$/);
			expect(resolveParashaSegment(occasion.slug)).toBeNull();
		}
	});

	it("puts every aliyah on the scroll it is read from", () => {
		for (const { occasion, scrolls, divisions } of occasions) {
			for (const { aliyot } of divisions) {
				const labels = aliyot.map(({ label }) => label);
				expect(new Set(labels).size).toBe(labels.length);
				for (const { start, scroll } of aliyot) {
					const [perekId, pasuk] = start.split(":").map(Number);
					expect(
						scrolls[scroll ?? -1].some((range) =>
							rangeContainsCoordinate(range, { perekId, pasuk }),
						),
					).toBe(true);
				}
			}
			for (const ranges of scrolls) {
				expect(getScrollColumns(ranges)[0].unitStartRow).toBeDefined();
			}
			expect(divisions.length > 0 || occasion.haftarot.length > 0).toBe(true);
		}
	});

	it("joins aliyot that follow one another into one reading", () => {
		const spans = (slug: string) =>
			getOccasionReadings().get(slug)?.scrolls.map(rangesRefSpans);
		expect(spans("ראש-השנה-יום-א")).toEqual([
			["בראשית כא א-לד"],
			["במדבר כט א-ו"],
		]);
		// The fast-day reading skips from פרק לב to פרק לד.
		expect(spans("תענית-ציבור-מנחה")?.[0]).toHaveLength(2);
	});

	it("calls up five on a festival, six on יום כיפור and seven on Shabbat", () => {
		const counts = (slug: string) =>
			getOccasionReadings()
				.get(slug)
				?.divisions.map(({ aliyot }) => aliyot.length);
		expect(counts("ראש-השנה-יום-א")).toEqual([6, 8]);
		expect(counts("יום-כיפור-שחרית")).toEqual([7, 8]);
		expect(counts("פסח-יום-א")).toEqual([6, 8]);
		expect(counts("ראש-חודש")).toEqual([4, 4]);
	});

	it("keeps the customs of חנוכה apart", () => {
		expect(aliyot("חנוכה-יום-ב")?.at(-1)).toEqual(["שלישי", "במדבר ז יח-כג"]);
		expect(aliyot("חנוכה-יום-ב", 1)?.at(-1)).toEqual([
			"שלישי",
			"במדבר ז כד-כט",
		]);
	});

	it("reads each day's own offering on חול המועד סוכות", () => {
		expect(new Set(aliyot("הושענא-רבה")?.map(([, span]) => span)).size).toBe(1);
		expect(aliyot("הושענא-רבה", 1)?.[0][1]).toBe("במדבר כט כו-כח");
	});
});

describe("divisions of the parashot", () => {
	it("starts each parasha with its Shabbat division", () => {
		for (const unit of getAllParashaUnits()) {
			const [first] = getParashaDivisions(unit);
			expect(first.label).toBe("שבת");
			expect(first.aliyot).toHaveLength(unit.slug === "וזאת-הברכה" ? 7 : 8);
			expect(first.aliyot.every(({ scroll }) => scroll === 0)).toBe(true);
		}
	});

	it("offers weekday, custom and joined divisions", () => {
		const masei = getParashaDivisions(getParashaUnitById(43));
		expect(masei.map(({ label }) => label)).toEqual(
			expect.arrayContaining(["חול", "שבת - עדות המזרח", "מטות-מסעי, שבת"]),
		);
		const joined = masei.find(({ id }) => id === "Matot-Masei:shabbat");
		expect(joined?.aliyot[0].scroll).toBeNull();
		expect(joined?.aliyot.at(-1)?.scroll).toBe(0);
	});
});

import type { ReadingUnit } from "@/lib/reading/contract";
import { DayOfWeek, HebrewDate } from "@/util/hebdates-util";
import { getAllParashaUnits } from "./parasha-units";

/**
 * פרשת השבוע on the Israel schedule. The same algorithm and join table as
 * app/BibleOnSite/Helpers/SedraSchedule.cs, pinned by the same fixture: a
 * Hebrew year is a run of Shabbatot, each a festival or the next one or two
 * parashot, and the kind of year decides which pairs are joined.
 */
const VAYAKHEL = 21;
const TAZRIA = 26;
const ACHREI = 28;
const BEHAR = 31;
const MATOT = 41;
const NITZAVIM = 50;
const VAYEILECH = 51;
const HAAZINU = 52;
const VEZOT_HABERACHA = 53;

/** שמחת תורה; the cycle restarts on the Shabbat after it. */
const SIMCHAT_TORAH = 22;

/** Parashot joined with the one after them, by the length of the year in
 * days and the weekday of Rosh Hashana. */
const JOINED: Record<string, number[]> = {
	"353-1": [VAYAKHEL, TAZRIA, ACHREI, BEHAR, MATOT, NITZAVIM],
	"353-6": [VAYAKHEL, TAZRIA, ACHREI, BEHAR, MATOT],
	"354-2": [VAYAKHEL, TAZRIA, ACHREI, BEHAR, MATOT, NITZAVIM],
	"354-4": [VAYAKHEL, TAZRIA, ACHREI, MATOT],
	"355-1": [VAYAKHEL, TAZRIA, ACHREI, BEHAR, MATOT, NITZAVIM],
	"355-4": [TAZRIA, ACHREI, BEHAR, MATOT],
	"355-6": [VAYAKHEL, TAZRIA, ACHREI, BEHAR, MATOT, NITZAVIM],
	"383-1": [MATOT, NITZAVIM],
	"383-4": [],
	"383-6": [MATOT, NITZAVIM],
	"384-2": [],
	"385-1": [],
	"385-4": [NITZAVIM],
	"385-6": [MATOT, NITZAVIM],
};

/** Whether a festival takes the place of the parasha on this Shabbat. */
function isFestival(date: HebrewDate): boolean {
	const { day } = date;
	switch (date.getUniformMonth()) {
		case 1:
			return day <= 2 || day === 10 || (day >= 15 && day <= SIMCHAT_TORAH);
		case 7:
			return day >= 15 && day <= 21;
		case 9:
			return day === 6;
		default:
			return false;
	}
}

const shabbatOf = (date: HebrewDate) =>
	date.add(DayOfWeek.SATURDAY - date.getDay());

/**
 * The parasha, or joined pair, of the first Shabbat on or after the date that
 * is not a festival.
 */
export function getWeeklyParasha(date: HebrewDate): {
	shabbat: HebrewDate;
	units: ReadingUnit[];
} {
	const from = shabbatOf(date);
	const newYear = HebrewDate.fromHebrewComponents(from.year, "M01", 1);
	const length = HebrewDate.fromHebrewComponents(
		from.year + 1,
		"M01",
		1,
	).deltaDays(newYear);
	const joined = JOINED[`${length}-${newYear.getDay()}`];
	// A year that opens on Monday or Tuesday still has וילך to read.
	let next = newYear.getDay() <= DayOfWeek.TUESDAY ? VAYEILECH : HAAZINU;
	for (let shabbat = shabbatOf(newYear); ; shabbat = shabbat.add(7)) {
		if (isFestival(shabbat)) continue;
		// וזאת הברכה is read on שמחת תורה and never on a weekly Shabbat.
		if (next === VEZOT_HABERACHA) next = 0;
		const count = joined.includes(next) ? 2 : 1;
		if (shabbat.deltaDays(from) >= 0) {
			return {
				shabbat,
				units: getAllParashaUnits().slice(next, next + count),
			};
		}
		next += count;
	}
}

import { toLetters } from "gematry";
import {
	HebrewDate,
	hebcalDateToNumber,
	isHebrewLeapYear,
	parseNumericalDateToHebcalDate,
	uniformMonthToTemporalMonthCode,
} from "@/util/hebdates-util";
import catalog from "./db/client-catalog.generated.json";
import { cycles } from "./db/cycles";

/**
 * Daily-learning (929) schedule for the לוח לימוד יומי calendar.
 *
 * Confirmed cycles come from the canonical perakim date arrays
 * (client-catalog.generated.json, backed by the same schedule the app queries
 * in tanah_perek_date). Each confirmed cycle spans exactly 1299 days:
 * perek 1 on its first day and perek 929 on day 1298, with three unscheduled
 * days between one cycle's end and the next cycle's start.
 *
 * Review days are dates inside a cycle with no scheduled perek (weekend or
 * shifted study days in the schedule data). They review all perakim studied
 * in the same calendar week (Sunday through the review day) — never a newly
 * assigned chapter. When a gap leaves a week without any study day, the
 * review falls back to the most recently scheduled perek.
 *
 * Cycles beyond the confirmed data follow the established scheduling rules:
 * every cycle starts on Sunday exactly 1302 days after the previous one, with
 * perakim assigned Sunday–Thursday and Friday/Saturday as review days.
 * Projected cycles are clearly marked so the UI can distinguish them.
 */

export const CYCLE_DAYS = 1299;
export const CYCLE_SPAN_DAYS = 1302; // 1299-day cycle + 3 unscheduled gap days
export const PERAKIM_PER_CYCLE = 929;
export const STUDY_DAYS_PER_WEEK = 5; // Sunday–Thursday in projected cycles

export interface StudyCycle {
	/** 1-based cycle number. */
	number: number;
	/** Hebrew date of the first study day (perek 1). */
	start: HebrewDate;
	/** Hebrew date of the last study day (perek 929). */
	end: HebrewDate;
	/** True for cycles derived from the scheduling rules rather than stored data. */
	projected: boolean;
}

export type CalendarDayStatus = "study" | "review" | "none";

export interface CalendarDay {
	date: HebrewDate;
	/** Hebrew date as YYYYMMDD (uniform month numbering). */
	dateNumber: number;
	/** Day of month (1-30). */
	day: number;
	/** Day of week: 0=Sunday … 6=Saturday. */
	dayOfWeek: number;
	status: CalendarDayStatus;
	/** Scheduled perek on study days; last perek of the review set on review days. */
	perekId?: number;
	/** Every perek the review covers — the week's studied perakim (#2365). */
	reviewPerekIds?: number[];
	/** Owning cycle number, when the date falls inside a cycle. */
	cycle?: number;
	/** True when the owning cycle is projected beyond confirmed data. */
	projected?: boolean;
}

export interface MonthCell {
	/** Day payload; undefined for the leading blanks before the 1st of the month. */
	day?: CalendarDay;
	/** Weekday column (0 = Sunday) of a blank placeholder cell. */
	blankColumn?: number;
}

interface ScheduleEntry {
	perekId: number;
	dateNumber: number;
	date: HebrewDate;
}

interface ConfirmedCycle {
	start: HebrewDate;
	end: HebrewDate;
	/** Numeric schedule entries in perek-assignment order. */
	entryInputs: Omit<ScheduleEntry, "date">[];
	/** Chronological entries, parsed only when a day in this cycle is resolved. */
	entries?: ScheduleEntry[];
}

let confirmedCycles: ConfirmedCycle[] | undefined;

function getConfirmedCycles(): ConfirmedCycle[] {
	if (confirmedCycles) {
		return confirmedCycles;
	}
	const perCycle: Omit<ScheduleEntry, "date">[][] = cycles.map(() => []);
	for (const { perekId, date } of catalog.schedule) {
		date.forEach((dateNumber, cycleIndex) => {
			perCycle[cycleIndex]?.push({
				perekId,
				dateNumber,
			});
		});
	}
	confirmedCycles = cycles.map((startNumber, index) => {
		const start = parseNumericalDateToHebcalDate(startNumber);
		return {
			start,
			end: start.add(CYCLE_DAYS - 1),
			// perCycle is built with exactly cycles.length slots.
			entryInputs: perCycle[index],
		};
	});
	return confirmedCycles;
}

function cycleEntries(cycle: ConfirmedCycle): ScheduleEntry[] {
	if (!cycle.entries) {
		cycle.entries = cycle.entryInputs
			.map((entry) => ({
				...entry,
				date: parseNumericalDateToHebcalDate(entry.dateNumber),
			}))
			// Keep entries in chronological order; the source arrays are in perek
			// order which is the schedule's assignment order.
			.sort((a, b) => a.date.deltaDays(b.date));
	}
	return cycle.entries;
}

/** Number of cycles backed by confirmed schedule data. */
export function getConfirmedCycleCount(): number {
	return cycles.length;
}

/**
 * Returns the cycle for a 1-based cycle number, projecting forward
 * (1302-day cadence) for numbers beyond the confirmed data.
 */
export function getCycle(cycleNumber: number): StudyCycle {
	if (cycleNumber < 1) {
		throw new Error(`Invalid cycle number: ${cycleNumber}`);
	}
	const confirmed = getConfirmedCycles();
	if (cycleNumber <= confirmed.length) {
		const { start, end } = confirmed[cycleNumber - 1];
		return { number: cycleNumber, start, end, projected: false };
	}
	let number = confirmed.length;
	let start = confirmed[confirmed.length - 1].start;
	while (number < cycleNumber) {
		start = start.add(CYCLE_SPAN_DAYS);
		number += 1;
	}
	return {
		number: cycleNumber,
		start,
		end: start.add(CYCLE_DAYS - 1),
		projected: true,
	};
}

/**
 * Returns the cycle that contains the given Hebrew date, or null when the
 * date is outside every cycle (before the program or in an inter-cycle gap).
 */
export function getCycleForDate(date: HebrewDate): StudyCycle | null {
	const confirmed = getConfirmedCycles();
	for (let index = 0; index < confirmed.length; index += 1) {
		const { start, end } = confirmed[index];
		const offset = date.deltaDays(start);
		if (offset < 0) {
			return null;
		}
		if (offset < CYCLE_DAYS) {
			return { number: index + 1, start, end, projected: false };
		}
	}
	// Beyond confirmed data: walk projected cycles.
	let cycleNumber = confirmed.length;
	let start = confirmed[confirmed.length - 1].start;
	for (;;) {
		cycleNumber += 1;
		start = start.add(CYCLE_SPAN_DAYS);
		const offset = date.deltaDays(start);
		if (offset < 0) {
			return null;
		}
		if (offset < CYCLE_DAYS) {
			return {
				number: cycleNumber,
				start,
				end: start.add(CYCLE_DAYS - 1),
				projected: true,
			};
		}
	}
}

/**
 * The day a canonical perek is studied in the given cycle (#3612): the stored
 * schedule entry for confirmed cycles; projected cycles follow the same
 * Sunday–Thursday cadence resolveProjectedDay applies (perek 1 on the cycle's
 * first Sunday, five study days a week, perek 929 on day 1298) — its exact
 * inverse.
 */
export function getPerekDateInCycle(
	perekId: number,
	cycle: StudyCycle,
): HebrewDate {
	if (perekId < 1 || perekId > PERAKIM_PER_CYCLE) {
		throw new Error(`Invalid perekId: ${perekId}`);
	}
	if (!cycle.projected) {
		// The schedule array indexes each perek's dates by confirmed cycle.
		const scheduled = catalog.schedule[perekId - 1].date[cycle.number - 1];
		/* istanbul ignore if: every confirmed cycle dates all 929 perakim */
		if (scheduled === undefined) {
			throw new Error(
				`No schedule for perek ${perekId} in cycle ${cycle.number}`,
			);
		}
		return parseNumericalDateToHebcalDate(scheduled);
	}
	const index = perekId - 1;
	return cycle.start.add(
		Math.floor(index / STUDY_DAYS_PER_WEEK) * 7 +
			(index % STUDY_DAYS_PER_WEEK),
	);
}

/**
 * Completed Hebrew years since the program's first study day — the day perek 1
 * of cycle 1 was scheduled (the canonical first entry in cycles.json, not a
 * launch date or the current cycle's start). A year counts only once the
 * Hebrew-calendar anniversary (same month code and day, evaluated inside that
 * Hebrew year) has arrived, so the value turns over on the anniversary and is
 * never rounded up (#2397).
 */
export function getProgrammeYearsElapsed(today: HebrewDate): number {
	const start = getCycle(1).start;
	const years = today.year - start.year;
	if (years <= 0) return 0;
	const anniversary = HebrewDate.fromHebrewComponents(
		today.year,
		start.monthCode,
		start.day,
	);
	return today.deltaDays(anniversary) < 0 ? years - 1 : years;
}

/**
 * Resolves the daily-learning state of a single Hebrew date without any
 * clamping: dates outside the program resolve to "none" instead of silently
 * acquiring a perek.
 */
export function resolveCalendarDay(date: HebrewDate): CalendarDay {
	const dateNumber = hebcalDateToNumber(date);
	const base: Omit<CalendarDay, "status"> = {
		date,
		dateNumber,
		day: date.day,
		dayOfWeek: date.getDay(),
	};

	const confirmed = getConfirmedCycles();
	for (let index = 0; index < confirmed.length; index += 1) {
		const cycle = confirmed[index];
		const offset = date.deltaDays(cycle.start);
		if (offset < 0) {
			break;
		}
		if (offset < CYCLE_DAYS) {
			return resolveInCycle(date, base, cycle, index + 1);
		}
	}

	// Beyond confirmed data: project cycles until the date is reached.
	let cycleNumber = confirmed.length;
	let start = confirmed[confirmed.length - 1].start;
	for (;;) {
		cycleNumber += 1;
		start = start.add(CYCLE_SPAN_DAYS);
		const offset = date.deltaDays(start);
		if (offset < 0) {
			return { ...base, status: "none" };
		}
		if (offset < CYCLE_DAYS) {
			return resolveProjectedDay(base, offset, cycleNumber);
		}
	}
}

function resolveInCycle(
	date: HebrewDate,
	base: Omit<CalendarDay, "status">,
	cycle: ConfirmedCycle,
	cycleNumber: number,
): CalendarDay {
	const entries = cycleEntries(cycle);
	// Index of the first entry dated on/after the bound. Entries are sorted
	// chronologically; the numeric date format is NOT chronological in leap
	// years (Adar II's uniform month 14 sorts above Nisan 7), so bounds must be
	// computed on the HebrewDate values, not the numbers.
	const lowerBound = (bound: HebrewDate): number => {
		let lo = 0;
		let hi = entries.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (entries[mid].date.deltaDays(bound) < 0) {
				lo = mid + 1;
			} else {
				hi = mid;
			}
		}
		return lo;
	};

	const dayIndex = lowerBound(date);
	const dayEntry = entries[dayIndex];
	if (dayEntry?.dateNumber === base.dateNumber) {
		return {
			...base,
			status: "study",
			perekId: dayEntry.perekId,
			cycle: cycleNumber,
		};
	}
	// In-cycle day without its own chapter: review the whole studied week
	// (Sunday of this week through yesterday), not just the last perek (#2365).
	const weekStart = date.add(-base.dayOfWeek);
	const weekStartIndex = lowerBound(weekStart);
	const weekPerekIds = entries
		.slice(weekStartIndex, dayIndex)
		.map((entry) => entry.perekId);
	/* istanbul ignore else: confirmed cycles never leave a study-less week */
	if (weekPerekIds.length > 0) {
		return {
			...base,
			status: "review",
			perekId: weekPerekIds[weekPerekIds.length - 1],
			reviewPerekIds: weekPerekIds,
			cycle: cycleNumber,
		};
	}
	// A gap that left no study day this week: fall back to the last perek.
	/* istanbul ignore next: defensive fallback, unreachable in confirmed data */
	const previousEntry = entries[dayIndex - 1];
	/* istanbul ignore next: defensive fallback, unreachable in confirmed data */
	if (previousEntry !== undefined) {
		return {
			...base,
			status: "review",
			perekId: previousEntry.perekId,
			reviewPerekIds: [previousEntry.perekId],
			cycle: cycleNumber,
		};
	}
	/* istanbul ignore next: every cycle starts with perek 1 on day 0 */
	return { ...base, status: "none" };
}

function resolveProjectedDay(
	base: Omit<CalendarDay, "status">,
	offset: number,
	cycleNumber: number,
): CalendarDay {
	const week = Math.floor(offset / 7);
	const dayOfWeekIndex = offset % 7;
	const isStudyDay = dayOfWeekIndex < STUDY_DAYS_PER_WEEK;
	const perekIndex = isStudyDay
		? week * STUDY_DAYS_PER_WEEK + dayOfWeekIndex
		: week * STUDY_DAYS_PER_WEEK + (STUDY_DAYS_PER_WEEK - 1);
	/* istanbul ignore if: offset < CYCLE_DAYS guarantees perekIndex < 929 */
	if (perekIndex >= PERAKIM_PER_CYCLE) {
		return { ...base, status: "none", cycle: cycleNumber, projected: true };
	}
	const reviewPerekIds = isStudyDay
		? undefined
		: Array.from(
				{
					length: Math.min(
						STUDY_DAYS_PER_WEEK,
						PERAKIM_PER_CYCLE - week * STUDY_DAYS_PER_WEEK,
					),
				},
				(_, i) => week * STUDY_DAYS_PER_WEEK + i + 1,
			);
	return {
		...base,
		status: isStudyDay ? "study" : "review",
		perekId: perekIndex + 1,
		reviewPerekIds,
		cycle: cycleNumber,
		projected: true,
	};
}

/**
 * Uniform month order within a Hebrew year.
 * Leap years place Adar I (13) and Adar II (14) between Shevat (5) and Nisan (7).
 */
export function getMonthOrder(year: number): number[] {
	return isHebrewLeapYear(year)
		? [1, 2, 3, 4, 5, 13, 14, 7, 8, 9, 10, 11, 12]
		: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
}

/** Builds all calendar cells for a uniform Hebrew month of a year. */
export function buildMonth(year: number, uniformMonth: number): MonthCell[] {
	const first = parseNumericalDateToHebcalDate(
		year * 10000 + uniformMonth * 100 + 1,
	);
	const cells: MonthCell[] = Array.from(
		{ length: first.getDay() },
		(_, column) => ({ blankColumn: column }),
	);
	let current = first;
	while (current.getUniformMonth() === uniformMonth && current.year === year) {
		cells.push({ day: resolveCalendarDay(current) });
		current = current.next();
	}
	return cells;
}

export interface MonthRef {
	year: number;
	/** Uniform month number (see getMonthOrder). */
	month: number;
}

/** Returns the month following the given one, crossing year boundaries. */
export function nextMonth({ year, month }: MonthRef): MonthRef {
	const order = getMonthOrder(year);
	const index = order.indexOf(month);
	if (index === -1) {
		throw new Error(`Month ${month} does not exist in year ${year}`);
	}
	return index + 1 < order.length
		? { year, month: order[index + 1] }
		: { year: year + 1, month: 1 };
}

/** Returns the month preceding the given one, crossing year boundaries. */
export function prevMonth({ year, month }: MonthRef): MonthRef {
	const order = getMonthOrder(year);
	const index = order.indexOf(month);
	if (index === -1) {
		throw new Error(`Month ${month} does not exist in year ${year}`);
	}
	return index > 0
		? { year, month: order[index - 1] }
		: // Every Hebrew year ends with Elul (uniform month 12).
			{ year: year - 1, month: 12 };
}

/**
 * Orders two month references chronologically:
 * negative when a precedes b, zero when equal, positive otherwise.
 */
export function compareMonths(a: MonthRef, b: MonthRef): number {
	if (a.year !== b.year) {
		return a.year - b.year;
	}
	const order = getMonthOrder(a.year);
	return order.indexOf(a.month) - order.indexOf(b.month);
}

/** Hebrew month name for a uniform month (e.g. "אדר א" in a leap year). */
export function getMonthName(year: number, uniformMonth: number): string {
	const monthCode = uniformMonthToTemporalMonthCode(
		uniformMonth,
		isHebrewLeapYear(year),
	);
	return HebrewDate.fromHebrewComponents(year, monthCode, 1).toMonthName();
}

/** Hebrew year in letters following the site convention (e.g. ה'תשפ"ו). */
export function getYearLabel(year: number): string {
	return year >= 5000
		? `ה'${toLetters(year - 5000, { addQuotes: true })}`
		: toLetters(year, { addQuotes: true });
}

/** "חשוון ה'תשפ"ו" style month label. */
export function getMonthLabel({ year, month }: MonthRef): string {
	return `${getMonthName(year, month)} ${getYearLabel(year)}`;
}

/** Full Hebrew date label for a day (e.g. כ"ט כסלו ה'תשע"ה). */
export function getDateLabel(date: HebrewDate): string {
	return date.toTraditionalHebrewString();
}

/**
 * Hebrew numeral for a cycle's display (#2725): a lone letter takes a
 * trailing ASCII geresh (א', ד', י'), longer values take ASCII gershayim
 * before the final letter (י"א, ט"ו). Canonical source references keep
 * plain letters per the formatting rule — this is the cycle-label form.
 */
export function getCycleNumeral(cycleNumber: number): string {
	const letters = toLetters(cycleNumber, { addQuotes: true });
	return letters.length === 1 ? `${letters}'` : letters;
}

/**
 * Short cycle name without the date range — "מחזור ד'" or
 * "מחזור י\"א (משוער)". The single authority every user-facing cycle
 * display draws from (#2725): picker options, the download scope caption
 * and the full label below. Numeric cycle values stay numeric in keys,
 * selector values and URLs.
 */
export function getCycleName(cycle: StudyCycle): string {
	const projectedSuffix = cycle.projected ? " (משוער)" : "";
	return `מחזור ${getCycleNumeral(cycle.number)}${projectedSuffix}`;
}

/** Cycle display text: "מחזור ד'" with its date range. */
export function getCycleLabel(cycle: StudyCycle): string {
	return `${getCycleName(cycle)}: ${cycle.start.toTraditionalHebrewString()} - ${cycle.end.toTraditionalHebrewString()}`;
}

/**
 * The date-range portion of a cycle label, with the projected marker when
 * the cycle is derived rather than stored — e.g. a PDF cover subtitle under
 * a "מחזור N" document title (#2727).
 */
export function getCycleRangeLabel(cycle: StudyCycle): string {
	const projectedSuffix = cycle.projected ? " (משוער)" : "";
	return `${cycle.start.toTraditionalHebrewString()} - ${cycle.end.toTraditionalHebrewString()}${projectedSuffix}`;
}

/**
 * Readable sefer/perek reference such as "שמואל ב ה", built from the
 * lightweight client catalog volumes — no scripture bodies are loaded.
 */
export function getPerekSource(perekId: number): string {
	const volume = catalog.volumes.find(
		(v) => v.perekFrom <= perekId && v.perekTo >= perekId,
	);
	/* istanbul ignore next: catalog covers 1..929 */
	if (!volume) {
		throw new Error(`No volume found for perekId: ${perekId}`);
	}
	return `${volume.name} ${toLetters(perekId - volume.perekFrom + 1)}`;
}

/**
 * Readable label for a set of reviewed perakim (#2365).
 * A contiguous run inside one sefer collapses to "ספר א-ה"; a run that
 * crosses a sefer boundary spells both ends out ("בראשית נ - שמות א");
 * non-contiguous material lists each run so the label never implies
 * perakim that were not actually studied.
 */
export function getPerekRangeLabel(perekIds: readonly number[]): string {
	if (perekIds.length === 0) {
		return "";
	}
	const runs: number[][] = [[perekIds[0]]];
	for (const id of perekIds.slice(1)) {
		const run = runs[runs.length - 1];
		if (id === run[run.length - 1] + 1) {
			run.push(id);
		} else {
			runs.push([id]);
		}
	}
	return runs
		.map((run) => {
			const first = run[0];
			const last = run[run.length - 1];
			if (first === last) {
				return getPerekSource(first);
			}
			const firstVolume = catalog.volumes.find(
				(v) => v.perekFrom <= first && v.perekTo >= first,
			);
			const lastVolume = catalog.volumes.find(
				(v) => v.perekFrom <= last && v.perekTo >= last,
			);
			if (firstVolume && firstVolume === lastVolume) {
				return `${firstVolume.name} ${toLetters(first - firstVolume.perekFrom + 1)}-${toLetters(last - firstVolume.perekFrom + 1)}`;
			}
			return `${getPerekSource(first)} - ${getPerekSource(last)}`;
		})
		.map((label, i) => (i === 0 ? label : `ו${label}`))
		.join(" ");
}

/**
 * The visible source line a calendar day carries (#2975): the whole studied
 * week's range on review days, the chapter source on study days, empty when
 * nothing is scheduled. One contract for the monthly cells, the grouped
 * mini-month cells and the calendar-PDF day labels — identical text
 * everywhere the source is shown.
 */
export function getDaySourceLabel(day: CalendarDay): string {
	if (day.perekId === undefined) {
		return "";
	}
	return day.status === "review" && day.reviewPerekIds?.length
		? getPerekRangeLabel(day.reviewPerekIds)
		: getPerekSource(day.perekId);
}

/**
 * True when `friday` and `shabbat` are the adjacent review cells of one
 * merged block (#2365): both review days of the same cycle covering the
 * identical studied set, sitting at week columns 5 and 6.
 */
export function isMergedReviewPair(
	friday: CalendarDay | undefined,
	shabbat: CalendarDay | undefined,
): shabbat is CalendarDay {
	if (
		friday?.status !== "review" ||
		shabbat?.status !== "review" ||
		friday.dayOfWeek !== 5 ||
		shabbat.dayOfWeek !== 6 ||
		friday.cycle === undefined ||
		friday.cycle !== shabbat.cycle
	) {
		return false;
	}
	const a = friday.reviewPerekIds;
	const b = shabbat.reviewPerekIds;
	return (
		a !== undefined &&
		b !== undefined &&
		a.length === b.length &&
		a.every((id, i) => id === b[i])
	);
}

/** MonthRef of the Hebrew month containing a cycle's first day. */
export function getCycleStartMonth(cycle: StudyCycle): MonthRef {
	return { year: cycle.start.year, month: cycle.start.getUniformMonth() };
}

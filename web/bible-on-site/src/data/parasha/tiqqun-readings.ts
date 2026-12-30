import {
	ALIYAH_MINHAG_OPTIONS,
	type AliyahMinhagId,
} from "@/lib/minhag-preferences";
import type { ReadingUnit, ScriptureRange } from "@/lib/reading/contract";
import { canonicalPasukCount } from "@/lib/reading/queries";
import {
	compareCoordinates,
	rangeContainsCoordinate,
} from "@/lib/reading/ranges";
import type { TiqqunAliyah, TiqqunDivision } from "@/lib/tiqqun";
import {
	ALIYAH_SCHEMES,
	type AliyahBoundary,
	getJoinedReadingsForUnit,
	getStandaloneReading,
	type ParashaAliyahReading,
} from "./parasha-aliyot";
import aliyotData from "./parasha-aliyot.json";
import {
	getParashaOccasions,
	type ParashaOccasion,
	rangesRefSpans,
	resolveRange,
	type SourceRange,
} from "./parasha-units";

/**
 * What תיקון קוראים lays out on scroll columns: a parasha or a special day,
 * with every documented division of its aliyot. Parashot reuse the divisions
 * of פרשה על הפרק (parasha-aliyot.ts); special days read the `occasions` of
 * the same table, imported by devops/import-parasha-aliyot.mjs.
 */

interface SourceOccasionReading {
	slug: string;
	divisions: {
		id: string;
		label: string;
		customs?: AliyahMinhagId[];
		source: string;
		aliyot: (SourceRange & { label: string; scroll: number })[];
	}[];
}

/** The pasuk an aliyah opens on, as rows of the scroll are looked up by it. */
const startKey = ({ start }: ScriptureRange) =>
	`${start.perekId}:${start.pasuk}`;

function toAliyah(
	label: string,
	range: ScriptureRange,
	scroll: number | null,
): TiqqunAliyah {
	return {
		label,
		refSpan: rangesRefSpans([range]).join(""),
		start: startKey(range),
		scroll,
	};
}

/** Divisions of a parasha: its schemes and customs, then joined readings. */
export function getParashaDivisions(unit: ReadingUnit): TiqqunDivision[] {
	const divisionsOf = (reading: ParashaAliyahReading): TiqqunDivision[] => {
		const title =
			reading.kind === "joined" ? `${reading.unitNames.join("-")}, ` : "";
		const division = (
			id: string,
			label: string,
			boundaries: AliyahBoundary[],
			customs: readonly AliyahMinhagId[],
		): TiqqunDivision => ({
			id: `${reading.id}:${id}`,
			label: `${title}${label}`,
			customs,
			aliyot: boundaries.map(({ label, range }) =>
				toAliyah(
					label,
					range,
					// A joined reading goes on into the other parasha.
					unit.ranges.some((own) => rangeContainsCoordinate(own, range.start))
						? 0
						: null,
				),
			),
		});
		return ALIYAH_SCHEMES.flatMap(({ id, label }) => {
			const boundaries = reading.schemes[id];
			if (!boundaries) return [];
			return [
				division(id, label, boundaries, []),
				...(reading.schemeVariants[id] ?? []).map((variant) =>
					division(
						`${id}:${variant.id}`,
						`${label} - ${variant.label}`,
						variant.boundaries,
						ALIYAH_MINHAG_OPTIONS.filter(
							(option) => option.id === variant.id,
						).map((option) => option.id),
					),
				),
			];
		});
	};
	return [
		getStandaloneReading(unit.unitId),
		...getJoinedReadingsForUnit(unit.unitId),
	].flatMap(divisionsOf);
}

export interface OccasionReading {
	occasion: ParashaOccasion;
	/** One list of ranges per Torah scroll taken out, in reading order. */
	scrolls: ScriptureRange[][];
	divisions: TiqqunDivision[];
}

/** Whether a range opens on the pasuk right after another one ends. */
const follows = ({ start }: ScriptureRange, { end }: ScriptureRange) =>
	start.perekId === end.perekId
		? start.pasuk === end.pasuk + 1
		: start.perekId === end.perekId + 1 &&
			start.pasuk === 1 &&
			end.pasuk === canonicalPasukCount(end.perekId);

/** Sorts ranges and joins those that touch or overlap. */
function mergeRanges(ranges: ScriptureRange[]): ScriptureRange[] {
	const merged: ScriptureRange[] = [];
	for (const range of [...ranges].sort((a, b) =>
		compareCoordinates(a.start, b.start, "start"),
	)) {
		const last = merged.at(-1);
		if (
			!last ||
			(compareCoordinates(range.start, last.end, "start") > 0 &&
				!follows(range, last))
		) {
			merged.push({ ...range });
		} else if (compareCoordinates(range.end, last.end, "end") > 0) {
			last.end = range.end;
		}
	}
	return merged;
}

/**
 * Groups the ranges of all divisions into the scrolls they are read from.
 * A division may take out fewer scrolls than another (a Shabbat that is also
 * ראש חודש adds one), so the fullest division sets the scrolls, and every
 * aliyah goes to the one that is opened nearest to it.
 */
function resolveOccasion(occasion: ParashaOccasion): OccasionReading {
	const source = (
		aliyotData.occasions as unknown as SourceOccasionReading[]
	).find(({ slug }) => slug === occasion.slug);
	const divisions = (source?.divisions ?? []).map(
		({ id, label, customs = [], aliyot }) => ({
			id,
			label,
			customs,
			aliyot: aliyot.map((aliyah) => ({
				label: aliyah.label,
				scroll: aliyah.scroll,
				range: resolveRange(aliyah),
			})),
		}),
	);
	const openings = divisions
		.map(({ aliyot }) =>
			aliyot.filter(
				({ scroll }, index) => scroll !== aliyot[index - 1]?.scroll,
			),
		)
		.reduce((most, next) => (next.length > most.length ? next : most), []);
	const scrolls = openings.map((): ScriptureRange[] => []);
	const nearestScroll = ({ start }: ScriptureRange) => {
		const distances = openings.map(({ range }) =>
			Math.abs(range.start.perekId - start.perekId),
		);
		return distances.indexOf(Math.min(...distances));
	};
	return {
		occasion,
		divisions: divisions.map((division) => ({
			...division,
			aliyot: division.aliyot.map(({ label, range }) => {
				const scroll = nearestScroll(range);
				scrolls[scroll].push(range);
				return toAliyah(label, range, scroll);
			}),
		})),
		scrolls: scrolls.map(mergeRanges),
	};
}

let readings: Map<string, OccasionReading> | null = null;

/** Every special day by slug, in the order of the table. */
export function getOccasionReadings(): Map<string, OccasionReading> {
	readings ??= new Map(
		getParashaOccasions().map((occasion) => [
			occasion.slug,
			resolveOccasion(occasion),
		]),
	);
	return readings;
}

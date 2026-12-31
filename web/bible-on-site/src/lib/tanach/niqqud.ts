import type {
	KtivSegment,
	QriSegment,
	Sefarim,
} from "../../data/db/tanah-view-types";

const LETTER =
	/[א-ת][\u034f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u200c\u200d]*/gu;
const CHANGE =
	/[A-Z][\u034f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u200c\u200d]*/gu;

/** The shared table addresses every raw segment, including ktiv and section breaks.
 * Only transport a matching qri's delta; the original stays authoritative for
 * recitation hashes, scripture coordinates and all other readers of .value. */
export function attachNiqqud(
	books: Sefarim,
	edition: { version: number; chapters: string[][] },
): void {
	if (edition.version !== 1 || !Array.isArray(edition.chapters)) return;
	for (const book of books) {
		for (const volume of "perakim" in book
			? [book]
			: (book.additionals ?? [])) {
			volume.perakim.forEach((perek, index) => {
				const chapter = edition.chapters[volume.perekFrom - 1 + index];
				if (!Array.isArray(chapter)) return;
				perek.pesukim.forEach((pasuk, verse) => {
					const row = chapter[verse];
					if (typeof row !== "string") return;
					const tokens = row.split(".");
					pasuk.segments.forEach((segment, i) => {
						const token = tokens[i];
						if (segment.type !== "qri" || !token || token.length <= 4) return;
						const delta = matchingDelta(segment.value, token);
						if (delta) segment.niqqud = delta;
					});
				});
			});
		}
	}
}

function matchingDelta(value: string, token: string): string | undefined {
	let hash = 0;
	let letters = 0;
	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i);
		hash = (31 * hash + code) & 0xffff;
		if (code >= 0x05d0 && code <= 0x05ea) letters++;
	}
	if (token.slice(0, 4) !== hash.toString(16).padStart(4, "0")) return;
	const delta = token.slice(4);
	const flags = niqqudFlags(delta);
	if (flags.length > letters || /[^0-7]/.test(flags)) return;
	if (
		flags.length < delta.length &&
		!validChanges(delta.slice(flags.length + 1), letters)
	)
		return;
	if (/[4-7]/.test(flags)) {
		const pointed = pointedSegment({ type: "qri", value, niqqud: delta });
		const pair = pointed.match(LETTER)?.filter((_, i) => Number(flags[i]) & 4);
		if (pair?.length !== 2 || !pair[0].includes("֨") || !pair[1].includes("֙"))
			return;
	}
	return delta;
}

function validChanges(changes: string, letters: number): boolean {
	const groups = changes.match(CHANGE);
	if (!groups || groups.join("") !== changes) return false;
	let last = 0;
	for (const group of groups) {
		const position = group.charCodeAt(0) - 64;
		if (position <= last || position > letters) return false;
		last = position;
	}
	return true;
}

function niqqudFlags(delta: string): string {
	const end = delta.indexOf("@");
	return end < 0 ? delta : delta.slice(0, end);
}

export function segmentFlags(segment: KtivSegment | QriSegment): string {
	return segment.type === "qri" && segment.niqqud
		? niqqudFlags(segment.niqqud)
		: "";
}

/** Apply only mark substitutions. Nonletters, including maqaf and paseq,
 * do not advance the 1-based letter cursor and are never replaced. */
export function pointedSegment(segment: KtivSegment | QriSegment): string {
	const { value } = segment;
	if (segment.type !== "qri" || !segment.niqqud?.includes("@")) return value;
	const changes = segment.niqqud.match(CHANGE) as string[];
	let index = 0;
	let letter = 0;
	return value.replace(LETTER, (cluster) => {
		const change = changes[index];
		if (!change || ++letter !== change.charCodeAt(0) - 64) return cluster;
		index++;
		return cluster[0] + change.slice(1);
	});
}

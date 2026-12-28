import type { PerushNote } from "@/lib/perushim";
import type { ReadingProgressUnit } from "@/lib/reading-metrics/types";

async function readPerushim<T>({
	read,
	perekId,
	perushIds,
}: {
	read: "notes" | "units";
	perekId: number;
	perushIds: number[];
}): Promise<Record<number, T[]>> {
	const response = await fetch(
		`/api/tanah/perush-reads/${perekId}?read=${read}&perushIds=${perushIds.join(",")}`,
	);
	if (!response.ok) {
		throw new Error(`Commentary ${read} read failed: ${response.status}`);
	}
	return response.json();
}

/** Keys are perush ids; a perush with no notes on the perek has no key. */
export function getPerushNotesForPerekBatch(
	perekId: number,
	perushIds: number[],
) {
	return readPerushim<PerushNote>({ read: "notes", perekId, perushIds });
}

/** Stored note-level units that weight the commentary reading progress. */
export function getNoteProgressUnitsForPerekBatch(
	perekId: number,
	perushIds: number[],
) {
	return readPerushim<ReadingProgressUnit>({
		read: "units",
		perekId,
		perushIds,
	});
}

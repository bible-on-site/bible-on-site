import type { PerushNote } from "@/lib/perushim";
import type { ReadingProgressUnit } from "@/lib/reading-metrics/types";

function buildPerushReadsUrl(
	read: "notes" | "units",
	perekId: number,
	perushIds: number[],
): string {
	if (!Number.isInteger(perekId) || perekId < 1 || perekId > 929) {
		throw new RangeError(`Invalid perekId: ${perekId}`);
	}
	const params = new URLSearchParams({
		read,
		perushIds: perushIds.map((id) => String(Math.trunc(id))).join(","),
	});
	return `/api/tanah/perush-reads/${encodeURIComponent(String(perekId))}?${params.toString()}`;
}

async function readPerushim<T>({
	read,
	perekId,
	perushIds,
}: {
	read: "notes" | "units";
	perekId: number;
	perushIds: number[];
}): Promise<Record<number, T[]>> {
	const response = await fetch(buildPerushReadsUrl(read, perekId, perushIds));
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

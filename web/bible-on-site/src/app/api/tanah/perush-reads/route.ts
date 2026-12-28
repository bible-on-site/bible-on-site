import { NextResponse } from "next/server";
import { getPerushNotesBatch } from "@/lib/perushim";
import { getPerushProgressUnitsBatch } from "@/lib/reading-metrics/service";

const MAX_PERUSH_IDS = 100;

interface PerushReadRequest {
	read?: unknown;
	perekId?: unknown;
	perushIds?: unknown;
}

/**
 * Commentary reads for the in-book panel. A route handler rather than a
 * server action: Next.js runs a client's server actions one at a time, so
 * the text the reader asked for would wait behind background chapter reads.
 */
export async function POST(request: Request) {
	let body: PerushReadRequest;
	try {
		body = (await request.json()) as PerushReadRequest;
	} catch {
		return NextResponse.json(null, { status: 400 });
	}
	const { read, perekId, perushIds: rawPerushIds } = body;
	if (
		typeof perekId !== "number" ||
		!Number.isInteger(perekId) ||
		perekId < 1 ||
		perekId > 929
	) {
		return NextResponse.json(null, { status: 404 });
	}
	if (
		(read !== "notes" && read !== "units") ||
		!Array.isArray(rawPerushIds) ||
		rawPerushIds.length === 0
	) {
		return NextResponse.json(null, { status: 400 });
	}
	const perushIds = [...new Set(rawPerushIds)];
	if (
		perushIds.length > MAX_PERUSH_IDS ||
		!perushIds.every(
			(id): id is number =>
				typeof id === "number" && Number.isInteger(id) && id > 0,
		)
	) {
		return NextResponse.json(null, { status: 400 });
	}
	return NextResponse.json(
		read === "notes"
			? await getPerushNotesBatch(perekId, perushIds)
			: Object.fromEntries(
					await getPerushProgressUnitsBatch(perekId, perushIds),
				),
		{ headers: { "Cache-Control": "no-store" } },
	);
}

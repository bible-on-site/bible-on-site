import { NextResponse } from "next/server";
import { getPerushNotesBatch } from "@/lib/perushim";
import { getPerushProgressUnitsBatch } from "@/lib/reading-metrics/service";

const MAX_PERUSH_IDS = 100;

/**
 * Commentary reads for the in-book panel. A route handler rather than a
 * server action: Next.js runs a client's server actions one at a time, so
 * the text the reader asked for would wait behind background chapter reads.
 */
export async function GET(
	request: Request,
	{ params }: { params: Promise<{ perekId: string }> },
) {
	const perekId = Number((await params).perekId);
	if (!Number.isInteger(perekId) || perekId < 1 || perekId > 929) {
		return NextResponse.json(null, { status: 404 });
	}
	const query = new URL(request.url).searchParams;
	const read = query.get("read");
	const perushIds = [
		...new Set((query.get("perushIds") ?? "").split(",").map(Number)),
	];
	if (
		perushIds.length > MAX_PERUSH_IDS ||
		!perushIds.every((id) => Number.isInteger(id) && id > 0) ||
		(read !== "notes" && read !== "units")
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

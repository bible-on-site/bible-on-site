import { NextResponse } from "next/server";
import { get3DModelById } from "@/lib/tanahpedia/service";

function xml(value: string) {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

/** A lightweight generated still for a published model row. It deliberately
 * never reads the GLB/glTF payload: hover previews remain cheap, while the
 * full entry remains the place for an interactive viewer. */
export async function GET(
	_request: Request,
	{ params }: { params: Promise<{ id: string }> },
) {
	const { id } = await params;
	const model = await get3DModelById(id);
	if (!model) return NextResponse.json(null, { status: 404 });
	const label = xml(model.label?.trim() || "מודל תלת-ממד");
	const format = xml(model.format.toUpperCase());
	const svg = [
		'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180" role="img" aria-label="',
		label,
		'">',
		'<defs><linearGradient id="g" x1="0" x2="1" y1="0" y2="1"><stop stop-color="#eef2ff"/><stop offset="1" stop-color="#dbeafe"/></linearGradient></defs>',
		'<rect width="320" height="180" rx="12" fill="url(#g)"/>',
		'<g fill="none" stroke="#4338ca" stroke-width="5" stroke-linejoin="round" opacity=".88">',
		'<path d="M160 28 235 72v70l-75 38-75-38V72z" fill="#c7d2fe" fill-opacity=".45"/>',
		'<path d="M85 72l75 36 75-36M160 108v72"/>',
		"</g>",
		'<text x="160" y="151" direction="rtl" text-anchor="middle" font-family="system-ui,sans-serif" font-size="17" font-weight="700" fill="#312e81">',
		label,
		"</text>",
		'<text x="160" y="170" text-anchor="middle" font-family="system-ui,sans-serif" font-size="11" fill="#4f46e5">',
		format,
		"</text>",
		"</svg>",
	].join("");
	return new Response(svg, {
		headers: {
			"content-type": "image/svg+xml; charset=utf-8",
			"cache-control": "public, max-age=3600, stale-while-revalidate=86400",
		},
	});
}

import { isIPv4 } from "node:net";
import { type NextRequest, NextResponse } from "next/server";
import bookPageSlugs from "@/data/book-page-slugs.json";
import { resolveParashaSegment } from "@/data/parasha/parasha-slugs";
import { TIQQUN_ROOT } from "@/lib/tiqqun";
import { indexNowKey } from "@/lib/seo/indexnow";
import {
	pediaPathFromLegacy,
	resolveCategoryRoute,
} from "@/lib/tanahpedia/category-slug";

/**
 * Agent-readiness policy (#3257): the public corpus is open for
 * search, AI answers, and model training (זיכוי הרבים). Learning
 * from the content in model weights is welcome in itself. The policy is
 * published through /robots.txt Content-Signal, /llms.txt and the
 * discovery Link headers below.
 *
 * Training crawlers, including Bytespider, share browser access to
 * public content. The unrelated SEO/scraper bucket below stays blocked.
 */
const BLOCKED_BOTS =
	/MJ12bot|AhrefsBot|SemrushBot|DotBot|PetalBot|BLEXBot|MegaIndex|Sogou|DataForSeoBot/i;

const BOT_BLOCKING_ENABLED = process.env.BOT_BLOCKING_ENABLED !== "false";

// Direct page loads in the December 2026 crawl rotated this exact Chrome
// signature across these 33 /24s. nginx overwrites X-Real-IP with $remote_addr.
// This is only a hint for the client-side GA gate. Never restrict access here.
const CRAWL_NETWORK =
	/^(?:43\.172\.19[4-8]|43\.173\.1(?:7[3-9]|8[0-2])|161\.120\.1(?:6[13]|7[12457-9]|8[0-8]))\./;
const CRAWL_BROWSER =
	/^Mozilla\/5\.0 \(Windows NT 10\.0; Win64; x64\) AppleWebKit\/537\.36 \(KHTML, like Gecko\) Chrome\/1(?:[2-4]\d|5[0-4])\.0\.0\.0 Safari\/537\.36$/;

function pageResponse(request: NextRequest): NextResponse {
	const response = NextResponse.next();
	const { headers } = request;
	const ip = headers.get("x-real-ip");
	if (
		ip &&
		CRAWL_NETWORK.test(ip) &&
		isIPv4(ip) &&
		request.method === "GET" &&
		!headers.get("referer") &&
		(headers.get("sec-fetch-dest") ?? "document") === "document" &&
		!/\.[a-z0-9]+$/i.test(request.nextUrl.pathname) &&
		CRAWL_BROWSER.test(headers.get("user-agent") ?? "")
	) {
		// Keep the per-navigation hint out of shared caches and the static HTML.
		response.headers.append("Server-Timing", "ga-candidate");
		response.headers.set("Cache-Control", "private, no-store");
	}
	return response;
}

// Response-only handling preserves the statically rendered base readings.
const PARASHA_VIEW_PARAMS = [
	"perush",
	"article",
	"haftaraPerush",
	"haftaraArticle",
	"book",
	"bookPage",
	"toc",
	"haftara",
	"reading",
	"scheme",
	"variant",
] as const;

/**
 * Canonical Tanahpedia URL for a request, or `null` when it is already canonical.
 * `/tanahpedia/...` is a permanent alias of `/pedia/...`, and English category
 * segments resolve to their Hebrew slug.
 */
export function canonicalPediaTarget(url: URL): string | null {
	const [root, second] = url.pathname.split("/").filter(Boolean);
	if (root !== "tanahpedia" && root !== "pedia") return null;

	const search = url.searchParams;
	const filters = {
		role: search.get("role") ?? undefined,
		kind: search.get("kind") ?? undefined,
		purity: search.get("purity") ?? undefined,
	};

	if (second === "jerusalem") return "/pedia/ירושלים";
	if (root === "tanahpedia")
		return pediaPathFromLegacy(second ?? null, filters);
	if (!second) return null;

	const resolved = resolveCategoryRoute(second, filters);
	if (!resolved) return null;

	const hasFilters =
		Boolean(filters.role) || Boolean(filters.kind) || Boolean(filters.purity);
	return !resolved.isCanonicalSlug || hasFilters
		? resolved.canonicalPath
		: null;
}

/**
 * Canonical `/פרשה` target for a request, or `null` when it is already
 * canonical (or not a parasha route).
 *
 * Public parasha URLs are the canonical Hebrew-name slugs (issue
 * #2738): numeric unit ids, researched aliases (`שלח לך`, `פרשת X`
 * forms, maqaf/niqqud/space variants), and the ASCII `/parasha` route
 * dir all permanent-redirect to `/פרשה/{slug}`. Segments arrive
 * URI-decoded once (the caller decodes the whole pathname in one step,
 * mirroring the noindex check below); the target path keeps decoded
 * Hebrew segments and `new URL` percent-encodes them exactly once.
 * Unresolvable segments under the ASCII root still consolidate to the
 * Hebrew root so the 404 surfaces on the canonical host path, while
 * unknowns already under `/פרשה` fall through to the router's 404 -
 * never a redirect loop. Book-chrome three-segment paths
 * (`/פרשה/{sefer}/{cover-slug}`) are untouched here.
 */
export function canonicalParashaTarget(segments: string[]): string | null {
	return canonicalUnitTarget(segments, "/פרשה", "parasha");
}

/** The same contract for the /תיקון-קוראים parasha pages. */
export function canonicalTiqqunTarget(segments: string[]): string | null {
	return canonicalUnitTarget(segments, TIQQUN_ROOT, "tiqqun");
}

function canonicalUnitTarget(
	segments: string[],
	publicRoot: string,
	routeDir: string,
): string | null {
	const [root, second, ...rest] = segments;
	if (`/${root}` !== publicRoot && root !== routeDir) return null;

	if (root === routeDir) {
		// The ASCII route dir is internal: consolidate every depth to the
		// public Hebrew root, canonicalizing a unit segment when it resolves.
		if (segments.length === 1) return publicRoot;
		const resolved =
			segments.length === 2 ? resolveParashaSegment(second) : null;
		return resolved
			? `${publicRoot}/${resolved.slug}`
			: `${publicRoot}/${[second, ...rest].join("/")}`;
	}

	// Hebrew root: only unit paths (exactly two segments) can redirect.
	if (segments.length !== 2) return null;
	const resolved = resolveParashaSegment(second);
	if (!resolved || resolved.kind === "canonical") return null;
	return `${publicRoot}/${resolved.slug}`;
}

/**
 * The `Link` headers public read responses advertise: the agent guide
 * (`rel="help"`), the machine-readable API catalog and the canonical
 * sitemap. Route Handlers with their own Link header bypass this:
 * Next.js does not merge that header with proxy response headers.
 */
const DISCOVERY_LINKS = [
	'</llms.txt>; rel="help"; type="text/markdown"',
	'</.well-known/api-catalog>; rel="api-catalog"',
	'</.well-known/ard.json>; rel="ard"; type="application/ard+json"',
	'</sitemap.xml>; rel="sitemap"; type="application/xml"',
] as const;

export async function proxy(
	request: NextRequest,
): Promise<NextResponse | undefined> {
	const { pathname } = request.nextUrl;

	if (
		pathname.startsWith("/api/health") ||
		pathname.startsWith("/_next/") ||
		pathname.startsWith("/favicon") ||
		/\.(css|js|png|jpg|svg|ico|woff2?)$/.test(pathname)
	) {
		return undefined;
	}

	// IndexNow ownership proof: serve `/<INDEXNOW_KEY>.txt` at the site root
	// on whichever host the request arrived on (.co.il and .com alike). The
	// body is the bare key, as the protocol's file verification expects.
	const key = indexNowKey();
	if (key !== null && pathname === `/${key}.txt`) {
		return new NextResponse(key, {
			headers: { "content-type": "text/plain; charset=utf-8" },
		});
	}

	if (BOT_BLOCKING_ENABLED) {
		const ua = request.headers.get("user-agent") ?? "";
		if (BLOCKED_BOTS.test(ua)) {
			return new NextResponse("Forbidden", { status: 403 });
		}
	}

	const canonicalTarget = canonicalPediaTarget(request.nextUrl);
	if (canonicalTarget) {
		return NextResponse.redirect(
			new URL(canonicalTarget, request.nextUrl),
			308,
		);
	}

	let segments: string[];
	try {
		segments = decodeURIComponent(pathname).split("/").filter(Boolean);
	} catch {
		return undefined;
	}
	const parashaTarget =
		canonicalParashaTarget(segments) ?? canonicalTiqqunTarget(segments);
	if (parashaTarget) {
		const destination = new URL(parashaTarget, request.nextUrl);
		// Reader-mode and content-selection params survive the redirect.
		destination.search = request.nextUrl.search;
		return NextResponse.redirect(destination, 308);
	}
	const isParasha = segments[0] === "פרשה" || segments[0] === "parasha";
	const isBookChrome =
		segments.length === 3 &&
		["בראשית", "שמות", "ויקרא", "במדבר", "דברים"].includes(segments[1]) &&
		Object.values(bookPageSlugs).includes(segments[2]);
	if (
		isParasha &&
		(isBookChrome ||
			PARASHA_VIEW_PARAMS.some((param) =>
				request.nextUrl.searchParams.has(param),
			))
	) {
		const response = pageResponse(request);
		response.headers.set("X-Robots-Tag", "noindex, follow");
		return response;
	}

	// Agent discovery headers on public read responses: HTML-bound
	// pages (everything outside /api/) advertise the agent guide and
	// machine catalogs. GET/HEAD only - writes/POSTs (incl. Server
	// Actions) and API calls never take this branch.
	if (
		(request.method === "GET" || request.method === "HEAD") &&
		!pathname.startsWith("/api/") &&
		pathname !== "/.well-known/api-catalog"
	) {
		const response = pageResponse(request);
		for (const link of DISCOVERY_LINKS) {
			response.headers.append("Link", link);
		}
		return response;
	}

	return undefined;
}

export const config = {
	matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};

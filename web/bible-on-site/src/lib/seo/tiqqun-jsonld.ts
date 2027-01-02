import type { Graph, Thing } from "schema-dts";
import { TIQQUN_LABEL, TIQQUN_ROOT, tiqqunHref } from "../tiqqun";
import {
	absUrl,
	breadcrumbNode,
	buildGraph,
	nodeId,
	ORG_ID,
	WEBSITE_ID,
} from "./jsonld";

/** Other spellings readers search for; the visible label stays the same. */
export const TIQQUN_ALTERNATE_NAMES = [
	"תקון קוראים",
	"Tikkun Korim",
	"Tikun Korim",
];

const TIQQUN_WORK_ID = nodeId(TIQQUN_ROOT, "tiqqun");

/** Structured data of the hub, or of one parasha or special day. */
export function buildTiqqunGraph(
	description: string,
	reading?: { slug: string; name: string },
): Graph {
	const path = reading ? tiqqunHref(reading.slug) : TIQQUN_ROOT;
	const name = reading ? `${TIQQUN_LABEL} - ${reading.name}` : TIQQUN_LABEL;
	const breadcrumb = breadcrumbNode(
		[
			{ name: "בית", path: "/" },
			{ name: TIQQUN_LABEL, path: TIQQUN_ROOT },
			...(reading ? [{ name: reading.name, path }] : []),
		],
		path,
	);
	const work = {
		"@type": "CreativeWork",
		"@id": TIQQUN_WORK_ID,
		name: TIQQUN_LABEL,
		alternateName: TIQQUN_ALTERNATE_NAMES,
		url: absUrl(TIQQUN_ROOT),
		inLanguage: "he",
		isAccessibleForFree: true,
		publisher: { "@id": ORG_ID },
	};
	const page = {
		"@type": reading ? "WebPage" : "CollectionPage",
		"@id": nodeId(path, "webpage"),
		url: absUrl(path),
		name,
		description,
		inLanguage: "he",
		isPartOf: { "@id": WEBSITE_ID },
		about: { "@id": TIQQUN_WORK_ID },
		breadcrumb: { "@id": nodeId(path, "breadcrumb") },
	};
	return buildGraph([work, page, breadcrumb] as Thing[]);
}

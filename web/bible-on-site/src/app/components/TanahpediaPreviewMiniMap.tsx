"use client";

import dynamic from "next/dynamic";
import type { PlaceMapMarker } from "@/lib/tanahpedia/types";
import styles from "./tanahpedia-entry-preview.module.css";

const hasMapboxToken = Boolean(process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN);

/* Importing the map component through next/dynamic keeps Leaflet/Mapbox out
 * of the reader bundle; the library chunk is requested only after a hover
 * preview that actually contains mapped coordinates opens. */
const MiniMapClient = dynamic(
	() =>
		hasMapboxToken
			? import("../pedia/components/MapboxPlacesMapClient")
			: import("../pedia/components/PlacesMapClient"),
	{ ssr: false },
);

export function TanahpediaPreviewMiniMap({
	markers,
}: {
	markers: PlaceMapMarker[];
}) {
	return (
		<div className={styles.previewMapFrame}>
			<MiniMapClient markers={markers} compact />
		</div>
	);
}

"use client";

import { useEffect, useRef, useState } from "react";
import type { PlaceMapMarker } from "@/lib/tanahpedia/types";
import "mapbox-gl/dist/mapbox-gl.css";
import styles from "./PlacesMap.module.css";

const JERUSALEM: [number, number] = [35.2351364, 31.7780132];
const IDENTIFICATION_COLORS = [
	"#4338ca",
	"#b45309",
	"#047857",
	"#be123c",
	"#7c3aed",
];

function identificationColor(id: string) {
	let hash = 0;
	for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
	return IDENTIFICATION_COLORS[hash % IDENTIFICATION_COLORS.length];
}

function pinCoordinates(marker: PlaceMapMarker): [number, number] | null {
	return marker.lng == null || marker.lat == null
		? null
		: [marker.lng, marker.lat];
}

function markerCoordinates(marker: PlaceMapMarker): [number, number][] {
	const pin = pinCoordinates(marker);
	return [...(pin ? [pin] : []), ...(marker.polygon?.coordinates[0] ?? [])];
}

export default function MapboxPlacesMapClient({
	markers,
	compact = false,
}: {
	markers: PlaceMapMarker[];
	compact?: boolean;
}) {
	const containerRef = useRef<HTMLDivElement>(null);
	const [error, setError] = useState(false);

	useEffect(() => {
		const container = containerRef.current;
		const token = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN;
		if (!container || !token) return;

		let cancelled = false;
		let map: import("mapbox-gl").Map | null = null;
		let popup: import("mapbox-gl").Popup | null = null;
		void import("mapbox-gl")
			.then((mapboxModule) => {
				if (cancelled) return;
				const mapboxgl = mapboxModule.default ?? mapboxModule;
				if (!mapboxgl.supported()) {
					setError(true);
					return;
				}
				const activeMap = new mapboxgl.Map({
					accessToken: token,
					container,
					interactive: !compact,
					style: "mapbox://styles/mapbox/standard",
					center: JERUSALEM,
					zoom: 11.5,
					language: "he",
					config: {
						basemap: {
							show3dObjects: false,
							showAdminBoundaries: false,
							showPointOfInterestLabels: false,
							showLandmarkIcons: false,
							showLandmarkIconLabels: false,
						},
					},
				});
				map = activeMap;
				if (compact) {
					// A hover-preview map must not trap the reader's page scroll.
					activeMap.scrollZoom.disable();
				} else {
					activeMap.addControl(
						new mapboxgl.NavigationControl({ showCompass: false }),
						"top-left",
					);
				}

				const pinGroups = new Map<string, PlaceMapMarker[]>();
				for (const marker of markers) {
					const coordinates = pinCoordinates(marker);
					if (!coordinates) continue;
					const key = coordinates.join(",");
					pinGroups.set(key, [...(pinGroups.get(key) ?? []), marker]);
				}
				const groups = [...pinGroups.values()];
				const polygonFeatures = markers.flatMap((marker, index) =>
					marker.polygon
						? [
								{
									type: "Feature" as const,
									geometry: marker.polygon,
									properties: {
										markerIndex: index,
										color: identificationColor(marker.placeId),
									},
								},
							]
						: [],
				);

				const popupContent = (group: PlaceMapMarker[]) => {
					const content = document.createElement("div");
					content.className = styles.mapboxPopup;
					content.dir = "rtl";
					for (const marker of group) {
						const place = document.createElement("div");
						place.className = styles.mapboxPlace;
						const title = marker.entryUniqueName
							? document.createElement("a")
							: document.createElement("strong");
						title.textContent = marker.placeName;
						if (title instanceof HTMLAnchorElement) {
							title.href = `/pedia/${encodeURIComponent(marker.entryUniqueName ?? "")}`;
						}
						place.append(title);
						if (marker.modernName) {
							const modernName = document.createElement("span");
							modernName.textContent = marker.modernName;
							place.append(modernName);
						}
						content.append(place);
					}
					return content;
				};
				const showPopup = (
					group: PlaceMapMarker[],
					lngLat: [number, number],
				) => {
					popup?.remove();
					popup = new mapboxgl.Popup({ offset: 14, closeOnClick: false })
						.setLngLat(lngLat)
						.setDOMContent(popupContent(group))
						.addTo(activeMap);
				};

				activeMap.on("load", () => {
					activeMap.addSource("tanahpedia-place-polygons", {
						type: "geojson",
						data: {
							type: "FeatureCollection",
							features: polygonFeatures,
						},
					});
					activeMap.addLayer({
						id: "tanahpedia-place-polygon-fill",
						type: "fill",
						source: "tanahpedia-place-polygons",
						paint: {
							"fill-color": ["get", "color"],
							"fill-opacity": 0.16,
						},
					});
					activeMap.addLayer({
						id: "tanahpedia-place-polygon-outline",
						type: "line",
						source: "tanahpedia-place-polygons",
						paint: {
							"line-color": ["get", "color"],
							"line-width": 2,
						},
					});
					activeMap.addSource("tanahpedia-places", {
						type: "geojson",
						data: {
							type: "FeatureCollection",
							features: groups.map((group, index) => ({
								type: "Feature",
								geometry: {
									type: "Point",
									coordinates: pinCoordinates(group[0]) as [number, number],
								},
								properties: {
									index,
									color: identificationColor(group[0].placeId),
								},
							})),
						},
					});
					activeMap.addLayer({
						id: "tanahpedia-place-points",
						type: "circle",
						source: "tanahpedia-places",
						slot: "top",
						paint: {
							"circle-radius": 9,
							"circle-color": ["get", "color"],
							"circle-stroke-color": "#ffffff",
							"circle-stroke-width": 3,
						},
					});
				});
				for (const layer of [
					"tanahpedia-place-points",
					"tanahpedia-place-polygon-fill",
				]) {
					activeMap.on("mouseenter", layer, () => {
						activeMap.getCanvas().style.cursor = "pointer";
					});
					activeMap.on("mouseleave", layer, () => {
						activeMap.getCanvas().style.cursor = "";
					});
				}
				activeMap.on("click", "tanahpedia-place-points", (event) => {
					const index = Number(event.features?.[0]?.properties?.index);
					const group = groups[index];
					if (!group) return;
					const coordinates = pinCoordinates(group[0]);
					if (!coordinates) return;
					showPopup(group, coordinates);
				});
				activeMap.on("click", "tanahpedia-place-polygon-fill", (event) => {
					// Both layer handlers fire for a pin inside a boundary. The visible pin
					// is the interactive target; do not replace its popup with the area's.
					if (
						activeMap.queryRenderedFeatures(event.point, {
							layers: ["tanahpedia-place-points"],
						}).length
					)
						return;
					const indices = [
						...new Set(
							(event.features ?? [])
								.map((feature) => Number(feature.properties?.markerIndex))
								.filter((index) => Number.isInteger(index)),
						),
					];
					const group = indices
						.map((index) => markers[index])
						.filter((marker): marker is PlaceMapMarker => Boolean(marker));
					if (group.length === 0 || !event.lngLat) return;
					showPopup(group, [event.lngLat.lng, event.lngLat.lat]);
				});

				const coordinates = markers.flatMap(markerCoordinates);
				if (coordinates.length === 1) {
					activeMap.setCenter(coordinates[0]);
					activeMap.setZoom(12.5);
				} else if (coordinates.length > 1) {
					const bounds = new mapboxgl.LngLatBounds();
					for (const coordinate of coordinates) bounds.extend(coordinate);
					activeMap.fitBounds(bounds, {
						padding: 64,
						maxZoom: 12.5,
						duration: 0,
					});
				}
			})
			.catch(() => {
				if (!cancelled) setError(true);
			});

		return () => {
			cancelled = true;
			popup?.remove();
			map?.remove();
		};
	}, [markers, compact]);

	if (error) {
		return (
			<p
				className={
					compact ? `${styles.mapError} ${styles.compactMapError}` : styles.mapError
				}
				role="alert"
			>
				לא ניתן לטעון את המפה כרגע. אפשר לעבור לערכי המקומות ברשימה שבהמשך.
			</p>
		);
	}

	return (
		<section
			ref={containerRef}
			className={compact ? styles.compactMapRoot : styles.mapRoot}
			aria-label="מפת מקומות בתנכפדיה"
		/>
	);
}

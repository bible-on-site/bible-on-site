"use client";

import { useEffect, useRef } from "react";
import type { PlaceMapMarker } from "@/lib/tanahpedia/types";
import "leaflet/dist/leaflet.css";
import styles from "./PlacesMap.module.css";

function escapeHtml(s: string): string {
	return s
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

const POLYGON_COLORS = ["#4338ca", "#b45309", "#047857", "#be123c", "#7c3aed"];

function identificationColor(id: string) {
	let hash = 0;
	for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
	return POLYGON_COLORS[hash % POLYGON_COLORS.length];
}

function markerPopupHtml(marker: PlaceMapMarker): string {
	const primary = escapeHtml(marker.placeName);
	const secondary = marker.modernName
		? ` <span dir="ltr">(${escapeHtml(marker.modernName)})</span>`
		: "";
	const url = marker.entryUniqueName
		? `/pedia/${encodeURIComponent(marker.entryUniqueName)}`
		: null;
	const inner = url
		? `<a href="${escapeHtml(url)}">${primary}</a>${secondary}`
		: `${primary}${secondary}`;
	return `<div dir="rtl">${inner}</div>`;
}

function polygonLatLngs(marker: PlaceMapMarker): [number, number][] {
	return (
		marker.polygon?.coordinates[0]?.map(
			([lng, lat]) => [lat, lng] as [number, number],
		) ?? []
	);
}

export default function PlacesMapClient({
	markers,
	compact = false,
}: {
	markers: PlaceMapMarker[];
	compact?: boolean;
}) {
	const containerRef = useRef<HTMLDivElement>(null);
	const mapRef = useRef<import("leaflet").Map | null>(null);

	useEffect(() => {
		const el = containerRef.current;
		if (!el) return undefined;

		let cancelled = false;

		void import("leaflet").then((leafletMod) => {
			const L = leafletMod.default ?? leafletMod;
			if (cancelled || !el) return;

			if (mapRef.current) {
				mapRef.current.remove();
				mapRef.current = null;
			}

			const map = L.map(el, {
				dragging: !compact,
				touchZoom: !compact,
				doubleClickZoom: !compact,
				boxZoom: !compact,
				keyboard: !compact,
				scrollWheelZoom: !compact,
				zoomControl: !compact,
			}).setView([31.46, 35.25], 8);
			mapRef.current = map;

			L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
				attribution:
					'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
				maxZoom: 19,
			}).addTo(map);

			const latLngs: [number, number][] = [];
			for (const m of markers) {
				const color = identificationColor(m.placeId);
				if (m.polygon) {
					const polygon = L.geoJSON(m.polygon, {
						interactive: !compact,
						style: {
							color,
							weight: 2,
							fillColor: color,
							fillOpacity: 0.14,
						},
					}).addTo(map);
					if (!compact) polygon.bindPopup(markerPopupHtml(m));
					latLngs.push(...polygonLatLngs(m));
				}
				if (m.lat == null || m.lng == null) continue;
				latLngs.push([m.lat, m.lng]);
				const icon = L.divIcon({
					className: styles.markerIconWrap,
					html: `<span class="${styles.markerDot}" style="background:${color}" aria-hidden="true"></span>`,
					iconSize: [16, 16],
					iconAnchor: [8, 8],
				});
				const pin = L.marker([m.lat, m.lng], {
					icon,
					interactive: !compact,
					keyboard: !compact,
				}).addTo(map);
				if (!compact) pin.bindPopup(markerPopupHtml(m));
			}

			if (latLngs.length === 0) {
				map.setView([31.46, 35.25], 8);
			} else if (latLngs.length === 1) {
				map.setView(latLngs[0], 10);
			} else {
				const bounds = L.latLngBounds(latLngs);
				map.fitBounds(bounds, { padding: [28, 28] });
			}
		});

		return () => {
			cancelled = true;
			if (mapRef.current) {
				mapRef.current.remove();
				mapRef.current = null;
			}
		};
	}, [markers, compact]);

	return (
		<div
			ref={containerRef}
			className={compact ? styles.compactMapRoot : styles.mapRoot}
			role="presentation"
		/>
	);
}

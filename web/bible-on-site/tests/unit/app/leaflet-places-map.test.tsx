/**
 * @jest-environment jsdom
 */
import { render, waitFor } from "@testing-library/react";
import PlacesMapClient from "../../../src/app/pedia/components/PlacesMapClient";
import type { PlaceMapMarker } from "../../../src/lib/tanahpedia/types";

function mockLayer() {
	const layer = {
		addTo: jest.fn(),
		bindPopup: jest.fn(),
	};
	layer.addTo.mockReturnValue(layer);
	layer.bindPopup.mockReturnValue(layer);
	return layer;
}

const mockTileLayers: ReturnType<typeof mockLayer>[] = [];
const mockGeoJsonLayers: ReturnType<typeof mockLayer>[] = [];
const mockMarkerLayers: ReturnType<typeof mockLayer>[] = [];
const mockMaps: Array<{
	setView: jest.Mock;
	fitBounds: jest.Mock;
	remove: jest.Mock;
}> = [];

const mockMapConstructor = jest.fn(
	(_element: HTMLElement, _options?: Record<string, unknown>) => {
		const map = {
			setView: jest.fn(),
			fitBounds: jest.fn(),
			remove: jest.fn(),
		};
		map.setView.mockReturnValue(map);
		mockMaps.push(map);
		return map;
	},
);
const mockTileLayer = jest.fn(() => {
	const layer = mockLayer();
	mockTileLayers.push(layer);
	return layer;
});
const mockGeoJSON = jest.fn(
	(_geojson: unknown, _options?: Record<string, unknown>) => {
		const layer = mockLayer();
		mockGeoJsonLayers.push(layer);
		return layer;
	},
);
const mockMarker = jest.fn(() => {
	const layer = mockLayer();
	mockMarkerLayers.push(layer);
	return layer;
});
const mockDivIcon = jest.fn((options: unknown) => options);
const mockLatLngBounds = jest.fn((latLngs: unknown) => ({ latLngs }));

jest.mock("leaflet", () => ({
	__esModule: true,
	default: {
		map: mockMapConstructor,
		tileLayer: mockTileLayer,
		geoJSON: mockGeoJSON,
		marker: mockMarker,
		divIcon: mockDivIcon,
		latLngBounds: mockLatLngBounds,
	},
}));

const jerusalem: PlaceMapMarker = {
	placeId: "jerusalem",
	placeName: "ירושלים",
	modernName: "ירושלים כיום",
	polygon: null,
	lat: 31.778,
	lng: 35.235,
	entryUniqueName: "ירושלים",
};

beforeEach(() => {
	jest.clearAllMocks();
	mockTileLayers.length = 0;
	mockGeoJsonLayers.length = 0;
	mockMarkerLayers.length = 0;
	mockMaps.length = 0;
});

it("disables map and marker interaction for a compact preview map", async () => {
	render(<PlacesMapClient markers={[jerusalem]} compact />);

	await waitFor(() => expect(mockMapConstructor).toHaveBeenCalled());
	expect(mockMapConstructor.mock.calls[0][1]).toMatchObject({
		dragging: false,
		touchZoom: false,
		doubleClickZoom: false,
		boxZoom: false,
		keyboard: false,
		scrollWheelZoom: false,
		zoomControl: false,
	});
	expect(mockMarker).toHaveBeenCalledWith(
		[jerusalem.lat, jerusalem.lng],
		expect.objectContaining({ interactive: false, keyboard: false }),
	);
	expect(mockMarkerLayers[0].bindPopup).not.toHaveBeenCalled();
});

it("keeps the full map interactive with a place-link popup", async () => {
	const view = render(<PlacesMapClient markers={[jerusalem]} />);

	await waitFor(() => expect(mockMapConstructor).toHaveBeenCalled());
	expect(mockMapConstructor.mock.calls[0][1]).toMatchObject({
		dragging: true,
		keyboard: true,
		scrollWheelZoom: true,
		zoomControl: true,
	});
	expect(mockMarker).toHaveBeenCalledWith(
		[jerusalem.lat, jerusalem.lng],
		expect.objectContaining({ interactive: true, keyboard: true }),
	);
	const popupHtml = mockMarkerLayers[0].bindPopup.mock.calls[0][0] as string;
	expect(popupHtml).toContain(`href="/pedia/${encodeURIComponent("ירושלים")}"`);
	expect(popupHtml).toContain("ירושלים כיום");

	view.unmount();
	expect(mockMaps[0].remove).toHaveBeenCalled();
});

it("makes compact polygon shapes non-interactive while still using their bounds", async () => {
	const polygon: NonNullable<PlaceMapMarker["polygon"]> = {
		type: "Polygon",
		coordinates: [
			[
				[35.2, 31.7],
				[35.3, 31.7],
				[35.3, 31.8],
				[35.2, 31.8],
				[35.2, 31.7],
			],
		],
	};
	render(
		<PlacesMapClient
			markers={[{ ...jerusalem, lat: null, lng: null, polygon }]}
			compact
		/>,
	);

	await waitFor(() => expect(mockGeoJSON).toHaveBeenCalled());
	expect(mockGeoJSON.mock.calls[0][1]).toMatchObject({ interactive: false });
	expect(mockGeoJsonLayers[0].bindPopup).not.toHaveBeenCalled();
	expect(mockLatLngBounds).toHaveBeenCalledWith([
		[31.7, 35.2],
		[31.7, 35.3],
		[31.8, 35.3],
		[31.8, 35.2],
		[31.7, 35.2],
	]);
	expect(mockMaps[0].fitBounds).toHaveBeenCalledWith(
		expect.objectContaining({
			latLngs: expect.arrayContaining([[31.7, 35.2]]),
		}),
		{ padding: [28, 28] },
	);
});

it("renders a full polygon-only popup without link or modern name", async () => {
	const emptyPolygon: NonNullable<PlaceMapMarker["polygon"]> = {
		type: "Polygon",
		coordinates: [],
	};
	render(
		<PlacesMapClient
			markers={[
				{
					...jerusalem,
					modernName: null,
					entryUniqueName: null,
					lat: null,
					lng: null,
					polygon: emptyPolygon,
				},
			]}
		/>,
	);

	await waitFor(() => expect(mockGeoJSON).toHaveBeenCalled());
	expect(mockGeoJSON.mock.calls[0][1]).toMatchObject({ interactive: true });
	expect(mockGeoJsonLayers[0].bindPopup).toHaveBeenCalledWith(
		'<div dir="rtl">ירושלים</div>',
	);
});

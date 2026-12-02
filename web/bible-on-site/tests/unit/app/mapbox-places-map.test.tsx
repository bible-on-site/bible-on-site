import { act, render, screen, waitFor } from "@testing-library/react";
import MapboxPlacesMapClient from "../../../src/app/pedia/components/MapboxPlacesMapClient";
import type { PlaceMapMarker } from "../../../src/lib/tanahpedia/types";

type MapEvent = {
	features?: { properties?: { index?: number; markerIndex?: number } }[];
	point?: { x: number; y: number };
	lngLat?: { lng: number; lat: number };
};
type MapHandler = (event: MapEvent) => void;

const mockMaps: Array<{
	handlers: Record<string, MapHandler>;
	addControl: jest.Mock;
	addSource: jest.Mock;
	addLayer: jest.Mock;
	getCanvas: jest.Mock;
	setCenter: jest.Mock;
	setZoom: jest.Mock;
	fitBounds: jest.Mock;
	scrollZoom: { disable: jest.Mock };
	queryRenderedFeatures: jest.Mock;
	remove: jest.Mock;
}> = [];
const mockPopups: Array<{
	setLngLat: jest.Mock;
	setDOMContent: jest.Mock;
	addTo: jest.Mock;
	remove: jest.Mock;
}> = [];
const mockBounds: Array<{ extend: jest.Mock }> = [];
const mockSupported = jest.fn(() => true);

const mockMapConstructor = jest.fn().mockImplementation(() => {
	const canvas = { style: { cursor: "" } };
	const map = {
		handlers: {} as Record<string, MapHandler>,
		addControl: jest.fn(),
		addSource: jest.fn(),
		addLayer: jest.fn(),
		getCanvas: jest.fn(() => canvas),
		setCenter: jest.fn(),
		setZoom: jest.fn(),
		fitBounds: jest.fn(),
		scrollZoom: { disable: jest.fn() },
		queryRenderedFeatures: jest.fn(() => []),
		remove: jest.fn(),
		on: jest.fn(
			(
				event: string,
				layerOrHandler: string | MapHandler,
				handler?: MapHandler,
			) => {
				map.handlers[handler ? `${event}:${layerOrHandler}` : event] =
					handler ?? (layerOrHandler as MapHandler);
			},
		),
	};
	mockMaps.push(map);
	return map;
});
const mockPopupConstructor = jest.fn().mockImplementation(() => {
	const popup = {
		setLngLat: jest.fn(),
		setDOMContent: jest.fn(),
		addTo: jest.fn(),
		remove: jest.fn(),
	};
	popup.setLngLat.mockReturnValue(popup);
	popup.setDOMContent.mockReturnValue(popup);
	popup.addTo.mockReturnValue(popup);
	mockPopups.push(popup);
	return popup;
});
const mockBoundsConstructor = jest.fn().mockImplementation(() => {
	const bounds = { extend: jest.fn() };
	mockBounds.push(bounds);
	return bounds;
});

jest.mock("mapbox-gl", () => ({
	__esModule: true,
	default: {
		supported: mockSupported,
		Map: mockMapConstructor,
		Popup: mockPopupConstructor,
		LngLatBounds: mockBoundsConstructor,
		NavigationControl: jest.fn(),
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
	mockMaps.length = 0;
	mockPopups.length = 0;
	mockBounds.length = 0;
	mockSupported.mockReturnValue(true);
	process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN = "test-public-token";
});

afterEach(() => {
	delete process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN;
});

it("shows the mapped place with a Hebrew link and cleans up the map", async () => {
	const view = render(<MapboxPlacesMapClient markers={[jerusalem]} />);
	await waitFor(() => expect(mockMaps).toHaveLength(1));
	const map = mockMaps[0];
	expect(mockMapConstructor).toHaveBeenCalledWith(
		expect.objectContaining({
			language: "he",
			config: {
				basemap: expect.objectContaining({
					showPointOfInterestLabels: false,
					showAdminBoundaries: false,
				}),
			},
		}),
	);
	expect(map.setCenter).toHaveBeenCalledWith([jerusalem.lng, jerusalem.lat]);
	expect(map.setZoom).toHaveBeenCalledWith(12.5);

	act(() => map.handlers.load({}));
	expect(map.addSource).toHaveBeenCalledWith(
		"tanahpedia-places",
		expect.objectContaining({
			data: expect.objectContaining({
				features: [
					expect.objectContaining({
						geometry: { type: "Point", coordinates: [35.235, 31.778] },
					}),
				],
			}),
		}),
	);
	expect(map.addLayer).toHaveBeenCalledWith(
		expect.objectContaining({ id: "tanahpedia-place-points", slot: "top" }),
	);

	act(() => map.handlers["mouseenter:tanahpedia-place-points"]({}));
	expect(map.getCanvas().style.cursor).toBe("pointer");
	act(() => map.handlers["mouseleave:tanahpedia-place-points"]({}));
	expect(map.getCanvas().style.cursor).toBe("");
	act(() =>
		map.handlers["click:tanahpedia-place-points"]({
			features: [{ properties: { index: 0 } }],
		}),
	);
	const content = mockPopups[0].setDOMContent.mock.calls[0][0] as HTMLElement;
	expect(content.querySelector("a")?.getAttribute("href")).toBe(
		`/pedia/${encodeURIComponent("ירושלים")}`,
	);
	expect(content.textContent).toContain("ירושלים כיום");

	view.unmount();
	expect(mockPopups[0].remove).toHaveBeenCalled();
	expect(map.remove).toHaveBeenCalled();
});

it("disables interaction and navigation controls for a compact preview map", async () => {
	render(<MapboxPlacesMapClient markers={[jerusalem]} compact />);
	await waitFor(() => expect(mockMaps).toHaveLength(1));
	const map = mockMaps[0];
	expect(mockMapConstructor).toHaveBeenCalledWith(
		expect.objectContaining({ interactive: false }),
	);
	expect(map.scrollZoom.disable).toHaveBeenCalledTimes(1);
	expect(map.addControl).not.toHaveBeenCalled();
});

it("groups coincident places and fits bounds for distinct locations", async () => {
	const other: PlaceMapMarker = {
		...jerusalem,
		placeId: "plain",
		placeName: "מקום ללא ערך",
		modernName: null,
		entryUniqueName: null,
	};
	const north: PlaceMapMarker = {
		...jerusalem,
		placeId: "north",
		lat: 32.8,
		lng: 35.5,
	};
	render(<MapboxPlacesMapClient markers={[jerusalem, other, north]} />);
	await waitFor(() => expect(mockMaps).toHaveLength(1));
	const map = mockMaps[0];
	expect(mockBounds[0].extend).toHaveBeenCalledTimes(3);
	expect(map.fitBounds).toHaveBeenCalledWith(
		mockBounds[0],
		expect.objectContaining({ maxZoom: 12.5 }),
	);
	act(() => map.handlers.load({}));
	expect(map.addSource.mock.calls[1][1].data.features).toHaveLength(2);
	act(() =>
		map.handlers["click:tanahpedia-place-points"]({
			features: [{ properties: { index: 0 } }],
		}),
	);
	const content = mockPopups[0].setDOMContent.mock.calls[0][0] as HTMLElement;
	expect(content.querySelectorAll("a")).toHaveLength(1);
	expect(content.querySelector("strong")?.textContent).toBe("מקום ללא ערך");
	act(() =>
		map.handlers["click:tanahpedia-place-points"]({
			features: [{ properties: { index: 1 } }],
		}),
	);
	expect(mockPopups[0].remove).toHaveBeenCalled();
	act(() =>
		map.handlers["click:tanahpedia-place-points"]({
			features: [{ properties: { index: 99 } }],
		}),
	);
	expect(mockPopups).toHaveLength(2);
});

it("keeps pin clicks authoritative when the pin lies inside a polygon", async () => {
	const polygon: NonNullable<PlaceMapMarker["polygon"]> = {
		type: "Polygon" as const,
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
	const boundaryOnly: PlaceMapMarker = {
		placeId: "boundary-only",
		placeName: "תחום בלבד",
		modernName: "Boundary only",
		polygon,
		lat: null,
		lng: null,
		entryUniqueName: "תחום",
	};
	const pin: PlaceMapMarker = {
		...jerusalem,
		placeId: "pin",
		placeName: "סיכה",
		polygon: null,
	};
	render(<MapboxPlacesMapClient markers={[boundaryOnly, pin]} />);
	await waitFor(() => expect(mockMaps).toHaveLength(1));
	const map = mockMaps[0];
	act(() => map.handlers.load({}));
	expect(map.addSource.mock.calls[0][1].data.features).toHaveLength(1);
	expect(map.addSource.mock.calls[1][1].data.features).toHaveLength(1);

	const event = {
		point: { x: 10, y: 10 },
		lngLat: { lng: 35.24, lat: 31.77 },
		features: [{ properties: { markerIndex: 0 } }],
	};
	map.queryRenderedFeatures.mockReturnValue([{ layer: { id: "point" } }]);
	act(() => map.handlers["click:tanahpedia-place-polygon-fill"](event));
	expect(map.queryRenderedFeatures).toHaveBeenCalledWith(event.point, {
		layers: ["tanahpedia-place-points"],
	});
	expect(mockPopups).toHaveLength(0);

	map.queryRenderedFeatures.mockReturnValue([]);
	act(() =>
		map.handlers["click:tanahpedia-place-polygon-fill"]({
			point: event.point,
			lngLat: event.lngLat,
		}),
	);
	act(() =>
		map.handlers["click:tanahpedia-place-polygon-fill"]({
			point: event.point,
			features: event.features,
		}),
	);
	expect(mockPopups).toHaveLength(0);

	act(() => map.handlers["click:tanahpedia-place-polygon-fill"](event));
	expect(mockPopups).toHaveLength(1);
	const content = mockPopups[0].setDOMContent.mock.calls[0][0] as HTMLElement;
	expect(content.textContent).toContain("תחום בלבד");
	expect(content.querySelector("a")?.getAttribute("href")).toBe(
		`/pedia/${encodeURIComponent("תחום")}`,
	);
});

it("shows a fallback message when Mapbox cannot render", async () => {
	mockSupported.mockReturnValue(false);
	render(<MapboxPlacesMapClient markers={[jerusalem]} compact />);
	expect(await screen.findByRole("alert")).toHaveTextContent(
		"לא ניתן לטעון את המפה כרגע",
	);
	expect(mockMapConstructor).not.toHaveBeenCalled();
});

it("shows the fallback when map initialization fails", async () => {
	mockMapConstructor.mockImplementationOnce(() => {
		throw new Error("WebGL initialization failed");
	});
	render(<MapboxPlacesMapClient markers={[jerusalem]} />);
	expect(await screen.findByRole("alert")).toHaveTextContent(
		"לא ניתן לטעון את המפה כרגע",
	);
});

it("does not initialize Mapbox without a public token", () => {
	delete process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN;
	render(<MapboxPlacesMapClient markers={[jerusalem]} />);
	expect(mockMapConstructor).not.toHaveBeenCalled();
});

it("keeps an empty map at its default view", async () => {
	render(<MapboxPlacesMapClient markers={[]} />);
	await waitFor(() => expect(mockMaps).toHaveLength(1));
	const map = mockMaps[0];
	expect(map.setCenter).not.toHaveBeenCalled();
	expect(map.fitBounds).not.toHaveBeenCalled();
	act(() => map.handlers.load({}));
	expect(map.addSource.mock.calls[1][1].data.features).toEqual([]);
});

it("ignores incomplete click features without opening a popup", async () => {
	render(<MapboxPlacesMapClient markers={[jerusalem]} />);
	await waitFor(() => expect(mockMaps).toHaveLength(1));
	for (const event of [
		{},
		{ features: [] },
		{ features: [{}] },
		{ features: [{ properties: {} }] },
	]) {
		act(() => mockMaps[0].handlers["click:tanahpedia-place-points"](event));
	}
	expect(mockPopups).toHaveLength(0);
});

it("cancels initialization when unmounted before the Mapbox import resolves", async () => {
	const view = render(<MapboxPlacesMapClient markers={[jerusalem]} />);
	view.unmount();
	await act(async () => {});
	expect(mockMapConstructor).not.toHaveBeenCalled();
});

import { describe, expect, it } from "vitest";
import {
	parseTrustedGeoJsonPolygon,
	parseTrustedGeoJsonPolygonColumn,
	validateUntrustedGeoJsonPolygon,
} from "../../../../../shared/tanahpedia/geojson";

const square = {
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
const selfIntersectingPolygon = {
	type: "Polygon",
	coordinates: [
		[
			[0, 0],
			[2, 2],
			[0, 2],
			[2, 0],
			[0, 0],
		],
	],
};
function circularRing(
	centerX: number,
	centerY: number,
	radius: number,
	vertexCount: number,
) {
	const ring: [number, number][] = [];
	for (let index = 0; index < vertexCount; index++) {
		const angle = (Math.PI * 2 * index) / vertexCount;
		ring.push([
			centerX + radius * Math.cos(angle),
			centerY + radius * Math.sin(angle),
		]);
	}
	ring.push([...ring[0]]);
	return ring;
}

function densifiedRing(vertices: [number, number][], segmentsPerEdge: number) {
	const ring: [number, number][] = [];
	for (let index = 0; index < vertices.length - 1; index++) {
		const [startX, startY] = vertices[index];
		const [endX, endY] = vertices[index + 1];
		for (let step = 0; step < segmentsPerEdge; step++) {
			const ratio = step / segmentsPerEdge;
			ring.push([
				startX + (endX - startX) * ratio,
				startY + (endY - startY) * ratio,
			]);
		}
	}
	ring.push([...vertices[0]]);
	return ring;
}

describe("validateUntrustedGeoJsonPolygon", () => {
	it("accepts and canonicalizes a valid polygon", () => {
		const result = validateUntrustedGeoJsonPolygon({
			...square,
			unexpected: true,
		});
		expect(result).toEqual({ valid: true, polygon: square });
	});

	it("accepts a valid hole inside the exterior ring", () => {
		const result = validateUntrustedGeoJsonPolygon({
			type: "Polygon",
			coordinates: [
				...square.coordinates,
				[
					[35.21, 31.71],
					[35.22, 31.71],
					[35.22, 31.72],
					[35.21, 31.72],
					[35.21, 31.71],
				],
			],
		});
		expect(result.valid).toBe(true);
	});

	it.each([
		[
			"an unclosed ring",
			{ ...square, coordinates: [[...square.coordinates[0].slice(0, 4)]] },
		],
		[
			"a self-intersecting ring",
			{
				type: "Polygon",
				coordinates: [
					[
						[0, 0],
						[2, 2],
						[0, 2],
						[2, 0],
						[0, 0],
					],
				],
			},
		],
		[
			"a degenerate collinear ring",
			{
				type: "Polygon",
				coordinates: [
					[
						[0, 0],
						[1, 0],
						[2, 0],
						[0, 0],
					],
				],
			},
		],
		[
			"a ring with repeated vertices",
			{
				type: "Polygon",
				coordinates: [
					[
						[0, 0],
						[1, 0],
						[1, 0],
						[1, 1],
						[0, 1],
						[0, 0],
					],
				],
			},
		],
		[
			"out-of-range coordinates",
			{
				type: "Polygon",
				coordinates: [
					[
						[0, 0],
						[181, 0],
						[181, 1],
						[0, 1],
						[0, 0],
					],
				],
			},
		],
		[
			"a hole outside the exterior",
			{
				type: "Polygon",
				coordinates: [
					...square.coordinates,
					[
						[40, 40],
						[41, 40],
						[41, 41],
						[40, 41],
						[40, 40],
					],
				],
			},
		],
		[
			"nested holes",
			{
				type: "Polygon",
				coordinates: [
					[
						[0, 0],
						[10, 0],
						[10, 10],
						[0, 10],
						[0, 0],
					],
					[
						[2, 2],
						[8, 2],
						[8, 8],
						[2, 8],
						[2, 2],
					],
					[
						[3, 3],
						[4, 3],
						[4, 4],
						[3, 4],
						[3, 3],
					],
				],
			},
		],
	])("rejects %s", (_label, polygon) => {
		expect(validateUntrustedGeoJsonPolygon(polygon).valid).toBe(false);
	});

	it("accepts a detailed polygon with a detailed hole", () => {
		const result = validateUntrustedGeoJsonPolygon({
			type: "Polygon",
			coordinates: [circularRing(35, 32, 1, 32), circularRing(35, 32, 0.2, 16)],
		});
		expect(result.valid).toBe(true);
	});

	it("rejects a detailed ring with a non-adjacent self-intersection", () => {
		const ring = densifiedRing(
			[
				[0, 0],
				[4, 4],
				[0, 3],
				[4, 0],
				[1, -1],
				[0, 0],
			],
			3,
		);
		expect(
			validateUntrustedGeoJsonPolygon({ type: "Polygon", coordinates: [ring] }),
		).toEqual({ valid: false, error: "invalid linear ring" });
	});

	it("rejects a detailed hole that intersects a detailed exterior", () => {
		expect(
			validateUntrustedGeoJsonPolygon({
				type: "Polygon",
				coordinates: [
					circularRing(35, 32, 1, 32),
					circularRing(35.9, 32, 0.2, 12),
				],
			}),
		).toEqual({ valid: false, error: "hole intersects exterior ring" });
	});

	it("rejects detailed holes that intersect each other", () => {
		expect(
			validateUntrustedGeoJsonPolygon({
				type: "Polygon",
				coordinates: [
					circularRing(35, 32, 2, 32),
					circularRing(34.7, 32, 0.4, 12),
					circularRing(35.1, 32, 0.4, 12),
				],
			}),
		).toEqual({ valid: false, error: "polygon holes intersect" });
	});

	it("canonicalizes a structurally valid trusted polygon", () => {
		const noisy = { ...square, unexpected: true };
		const parsed = parseTrustedGeoJsonPolygon(noisy);

		expect(parsed).toEqual(square);
		expect(parsed).not.toBe(noisy);
		expect(parsed?.coordinates[0]).not.toBe(noisy.coordinates[0]);
		expect(parsed?.coordinates[0][0]).not.toBe(noisy.coordinates[0][0]);
	});

	it("lets trusted parsing skip expensive topology that strict validation rejects", () => {
		expect(parseTrustedGeoJsonPolygon(selfIntersectingPolygon)).toEqual(
			selfIntersectingPolygon,
		);
		expect(validateUntrustedGeoJsonPolygon(selfIntersectingPolygon)).toEqual({
			valid: false,
			error: "invalid linear ring",
		});
	});

	it("lets trusted parsing skip hole topology checks", () => {
		const holeOutside = {
			type: "Polygon",
			coordinates: [
				...square.coordinates,
				[
					[40, 40],
					[41, 40],
					[41, 41],
					[40, 41],
					[40, 40],
				],
			],
		};

		expect(parseTrustedGeoJsonPolygon(holeOutside)).toEqual(holeOutside);
		expect(validateUntrustedGeoJsonPolygon(holeOutside)).toEqual({
			valid: false,
			error: "hole outside exterior ring",
		});
	});

	it("parses the trusted JSON column representation without accepting malformed structure", () => {
		expect(parseTrustedGeoJsonPolygonColumn(JSON.stringify(square))).toEqual(
			square,
		);
		expect(parseTrustedGeoJsonPolygonColumn(square)).toEqual(square);
		expect(
			parseTrustedGeoJsonPolygonColumn('{"type":"Polygon","coordinates":[]}'),
		).toBeNull();
		expect(parseTrustedGeoJsonPolygonColumn("{")).toBeNull();
		expect(parseTrustedGeoJsonPolygonColumn(null)).toBeNull();
	});
});

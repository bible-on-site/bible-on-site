import { describe, expect, it } from "vitest";
import {
	parseGeoJsonPolygonColumn,
	validateGeoJsonPolygon,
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

describe("validateGeoJsonPolygon", () => {
	it("accepts and canonicalizes a valid polygon", () => {
		const result = validateGeoJsonPolygon({ ...square, unexpected: true });
		expect(result).toEqual({ valid: true, polygon: square });
	});

	it("accepts a valid hole inside the exterior ring", () => {
		const result = validateGeoJsonPolygon({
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
		expect(validateGeoJsonPolygon(polygon).valid).toBe(false);
	});

	it("parses the JSON column representation without accepting malformed geometry", () => {
		expect(parseGeoJsonPolygonColumn(JSON.stringify(square))).toEqual(square);
		expect(
			parseGeoJsonPolygonColumn('{"type":"Polygon","coordinates":[]}'),
		).toBeNull();
		expect(parseGeoJsonPolygonColumn(null)).toBeNull();
	});
});

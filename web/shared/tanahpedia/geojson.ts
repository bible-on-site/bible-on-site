/** GeoJSON positions at the API/editor boundary: longitude first, latitude second. */
export type GeoJsonPosition = [number, number];
export interface GeoJsonPolygon {
	type: "Polygon";
	coordinates: GeoJsonPosition[][];
}

export type GeoJsonPolygonValidation =
	| { valid: true; polygon: GeoJsonPolygon }
	| { valid: false; error: string };

const positionEquals = (a: GeoJsonPosition, b: GeoJsonPosition) =>
	a[0] === b[0] && a[1] === b[1];

function validPosition(value: unknown): value is GeoJsonPosition {
	return (
		Array.isArray(value) &&
		value.length === 2 &&
		value.every((coordinate) => Number.isFinite(coordinate)) &&
		value[0] >= -180 &&
		value[0] <= 180 &&
		value[1] >= -90 &&
		value[1] <= 90
	);
}

function orientation(
	a: GeoJsonPosition,
	b: GeoJsonPosition,
	c: GeoJsonPosition,
) {
	return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(a: GeoJsonPosition, b: GeoJsonPosition, p: GeoJsonPosition) {
	return (
		orientation(a, b, p) === 0 &&
		p[0] >= Math.min(a[0], b[0]) &&
		p[0] <= Math.max(a[0], b[0]) &&
		p[1] >= Math.min(a[1], b[1]) &&
		p[1] <= Math.max(a[1], b[1])
	);
}

function segmentsIntersect(
	a: GeoJsonPosition,
	b: GeoJsonPosition,
	c: GeoJsonPosition,
	d: GeoJsonPosition,
) {
	const o1 = orientation(a, b, c);
	const o2 = orientation(a, b, d);
	const o3 = orientation(c, d, a);
	const o4 = orientation(c, d, b);
	if (o1 === 0 && onSegment(a, b, c)) return true;
	if (o2 === 0 && onSegment(a, b, d)) return true;
	if (o3 === 0 && onSegment(c, d, a)) return true;
	if (o4 === 0 && onSegment(c, d, b)) return true;
	return o1 > 0 !== o2 > 0 && o3 > 0 !== o4 > 0;
}

function ringSegments(ring: GeoJsonPosition[]) {
	return ring
		.slice(0, -1)
		.map((point, index) => [point, ring[index + 1]] as const);
}

function selfIntersects(ring: GeoJsonPosition[]) {
	const segments = ringSegments(ring);
	for (let i = 0; i < segments.length; i++) {
		for (let j = i + 1; j < segments.length; j++) {
			// Consecutive ring edges (including the closing/opening pair) share a vertex.
			if (j === i + 1 || (i === 0 && j === segments.length - 1)) continue;
			if (segmentsIntersect(...segments[i], ...segments[j])) return true;
		}
	}
	return false;
}

function pointInRing(point: GeoJsonPosition, ring: GeoJsonPosition[]) {
	let inside = false;
	for (let i = 0, j = ring.length - 2; i < ring.length - 1; j = i++) {
		const a = ring[i];
		const b = ring[j];
		if (
			a[1] > point[1] !== b[1] > point[1] &&
			point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]
		)
			inside = !inside;
	}
	return inside;
}

function ringArea(ring: GeoJsonPosition[]) {
	let twiceArea = 0;
	for (let i = 0; i < ring.length - 1; i++) {
		twiceArea += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
	}
	return twiceArea / 2;
}

function validateRing(ring: unknown): ring is GeoJsonPosition[] {
	if (
		!Array.isArray(ring) ||
		ring.length < 4 ||
		!ring.every(validPosition) ||
		!positionEquals(
			ring[0] as GeoJsonPosition,
			ring[ring.length - 1] as GeoJsonPosition,
		)
	)
		return false;
	const positions = ring.slice(0, -1) as GeoJsonPosition[];
	if (
		new Set(positions.map((position) => position.join(","))).size !==
		positions.length
	)
		return false;
	const typedRing = ring as GeoJsonPosition[];
	return ringArea(typedRing) !== 0 && !selfIntersects(typedRing);
}

/** Strictly validate a GeoJSON Polygon. Rings must be closed, non-self-intersecting
 * linear rings; holes must not intersect the exterior or each other and at least
 * one point of every hole must lie inside the exterior ring. */
export function validateGeoJsonPolygon(
	value: unknown,
): GeoJsonPolygonValidation {
	if (
		typeof value !== "object" ||
		value === null ||
		(value as { type?: unknown }).type !== "Polygon" ||
		!Array.isArray((value as { coordinates?: unknown }).coordinates) ||
		(value as { coordinates: unknown[] }).coordinates.length === 0
	)
		return { valid: false, error: "expected a GeoJSON Polygon object" };
	const coordinates = (value as { coordinates: unknown[] }).coordinates;
	if (!coordinates.every(validateRing))
		return { valid: false, error: "invalid linear ring" };

	const polygon: GeoJsonPolygon = {
		type: "Polygon",
		coordinates: (coordinates as GeoJsonPosition[][]).map((ring) =>
			ring.map((position) => [position[0], position[1]]),
		),
	};
	const [exterior, ...holes] = polygon.coordinates;
	const holeSetsIntersect = holes.some((hole) =>
		ringSegments(hole).some(([a, b]) =>
			ringSegments(exterior).some(([c, d]) => segmentsIntersect(a, b, c, d)),
		),
	);
	if (holeSetsIntersect)
		return { valid: false, error: "hole intersects exterior ring" };
	for (const [holeIndex, hole] of holes.entries()) {
		if (!pointInRing(hole[0], exterior))
			return { valid: false, error: "hole outside exterior ring" };
		for (const [otherIndex, other] of holes.entries()) {
			if (otherIndex === holeIndex) continue;
			if (
				ringSegments(hole).some(([a, b]) =>
					ringSegments(other).some(([c, d]) => segmentsIntersect(a, b, c, d)),
				)
			)
				return { valid: false, error: "polygon holes intersect" };
			if (pointInRing(hole[0], other) || pointInRing(other[0], hole))
				return { valid: false, error: "polygon holes nest" };
		}
	}
	return { valid: true, polygon };
}

/** Parse the JSON column's driver representation without weakening validation. */
export function parseGeoJsonPolygonColumn(
	value: unknown,
): GeoJsonPolygon | null {
	if (value == null) return null;
	let parsed: unknown = value;
	if (typeof value === "string") {
		try {
			parsed = JSON.parse(value);
		} catch {
			return null;
		}
	}
	const validation = validateGeoJsonPolygon(parsed);
	return validation.valid ? validation.polygon : null;
}

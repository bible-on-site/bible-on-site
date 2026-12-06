/** GeoJSON positions at the API/editor boundary: longitude first, latitude second. */
export type GeoJsonPosition = [number, number];
export type GeoJsonPolygon = {
	type: "Polygon";
	coordinates: GeoJsonPosition[][];
};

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

type RingSegment = {
	a: GeoJsonPosition;
	b: GeoJsonPosition;
	index: number;
	minX: number;
	maxX: number;
	minY: number;
	maxY: number;
};

type SegmentNode = {
	minX: number;
	maxX: number;
	minY: number;
	maxY: number;
	segments?: RingSegment[];
	left?: SegmentNode;
	right?: SegmentNode;
};

function ringSegments(ring: GeoJsonPosition[]): RingSegment[] {
	return ring.slice(0, -1).map((point, index) => {
		const next = ring[index + 1];
		return {
			a: point,
			b: next,
			index,
			minX: Math.min(point[0], next[0]),
			maxX: Math.max(point[0], next[0]),
			minY: Math.min(point[1], next[1]),
			maxY: Math.max(point[1], next[1]),
		};
	});
}

function segmentBounds(segments: RingSegment[]) {
	let minX = Infinity;
	let maxX = -Infinity;
	let minY = Infinity;
	let maxY = -Infinity;
	for (const segment of segments) {
		minX = Math.min(minX, segment.minX);
		maxX = Math.max(maxX, segment.maxX);
		minY = Math.min(minY, segment.minY);
		maxY = Math.max(maxY, segment.maxY);
	}
	return { minX, maxX, minY, maxY };
}

const SEGMENT_LEAF_SIZE = 8;

function buildSegmentNode(segments: RingSegment[]): SegmentNode {
	const bounds = segmentBounds(segments);
	if (segments.length <= SEGMENT_LEAF_SIZE) {
		return { ...bounds, segments };
	}
	const width = bounds.maxX - bounds.minX;
	const height = bounds.maxY - bounds.minY;
	const coordinate =
		width >= height
			? (segment: RingSegment) => (segment.minX + segment.maxX) / 2
			: (segment: RingSegment) => (segment.minY + segment.maxY) / 2;
	const sorted = [...segments].sort(
		(left, right) => coordinate(left) - coordinate(right),
	);
	const middle = Math.ceil(sorted.length / 2);
	return {
		...bounds,
		left: buildSegmentNode(sorted.slice(0, middle)),
		right: buildSegmentNode(sorted.slice(middle)),
	};
}

function segmentBoxesOverlap(
	segment: Pick<RingSegment, "minX" | "maxX" | "minY" | "maxY">,
	other: Pick<RingSegment, "minX" | "maxX" | "minY" | "maxY">,
) {
	return (
		segment.minX <= other.maxX &&
		segment.maxX >= other.minX &&
		segment.minY <= other.maxY &&
		segment.maxY >= other.minY
	);
}

class SegmentSpatialIndex {
	private readonly root: SegmentNode;

	constructor(readonly segments: RingSegment[]) {
		this.root = buildSegmentNode(segments);
	}

	candidates(segment: RingSegment): RingSegment[] {
		const matches: RingSegment[] = [];
		this.collectCandidates(segment, this.root, matches);
		return matches;
	}

	private collectCandidates(
		segment: RingSegment,
		node: SegmentNode,
		matches: RingSegment[],
	) {
		if (!segmentBoxesOverlap(segment, node)) return;
		if (node.segments) {
			matches.push(...node.segments);
			return;
		}
		if (node.left) this.collectCandidates(segment, node.left, matches);
		if (node.right) this.collectCandidates(segment, node.right, matches);
	}
}

function exactSegmentsIntersect(first: RingSegment, second: RingSegment) {
	return (
		segmentBoxesOverlap(first, second) &&
		segmentsIntersect(first.a, first.b, second.a, second.b)
	);
}

type RingGeometry = {
	ring: GeoJsonPosition[];
	segments: RingSegment[];
	index: SegmentSpatialIndex;
};

function indexedSegmentsIntersect(first: RingGeometry, second: RingGeometry) {
	const [outer, inner] =
		first.segments.length <= second.segments.length
			? [first, second]
			: [second, first];
	return outer.segments.some((segment) =>
		inner.index
			.candidates(segment)
			.some((candidate) => exactSegmentsIntersect(segment, candidate)),
	);
}

function selfIntersects(geometry: RingGeometry) {
	const { segments, index } = geometry;
	for (const segment of segments) {
		for (const candidate of index.candidates(segment)) {
			if (candidate.index <= segment.index) continue;
			// Consecutive ring edges (including the closing/opening pair) share a vertex.
			if (
				candidate.index === segment.index + 1 ||
				(segment.index === 0 && candidate.index === segments.length - 1)
			)
				continue;
			if (exactSegmentsIntersect(segment, candidate)) return true;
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

function validRingShape(ring: unknown): ring is GeoJsonPosition[] {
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
	return (
		new Set(positions.map((position) => position.join(","))).size ===
		positions.length
	);
}

function strictRingGeometry(ring: GeoJsonPosition[]): RingGeometry | null {
	const segments = ringSegments(ring);
	const geometry = {
		ring,
		segments,
		index: new SegmentSpatialIndex(segments),
	};
	return ringArea(ring) !== 0 && !selfIntersects(geometry) ? geometry : null;
}

/** Validate cheap polygon structure and return a canonical copy. This phase
 * intentionally does not inspect ring area, self-intersections, or hole topology. */
function validateGeoJsonPolygonShape(value: unknown): GeoJsonPolygonValidation {
	if (
		typeof value !== "object" ||
		value === null ||
		(value as { type?: unknown }).type !== "Polygon" ||
		!Array.isArray((value as { coordinates?: unknown }).coordinates) ||
		(value as { coordinates: unknown[] }).coordinates.length === 0
	)
		return { valid: false, error: "expected a GeoJSON Polygon object" };
	const coordinates = (value as { coordinates: unknown[] }).coordinates;
	const polygon: GeoJsonPolygon = { type: "Polygon", coordinates: [] };
	for (const ring of coordinates) {
		if (!validRingShape(ring))
			return { valid: false, error: "invalid linear ring" };
		polygon.coordinates.push(
			ring.map((position): GeoJsonPosition => [position[0], position[1]]),
		);
	}
	return { valid: true, polygon };
}

/** Canonicalize a polygon from a trusted, already write-validated source.
 * This deliberately performs only the cheap structural shape checks; use
 * validateUntrustedGeoJsonPolygon for untrusted input or any write boundary. */
export function parseTrustedGeoJsonPolygon(
	value: unknown,
): GeoJsonPolygon | null {
	const shape = validateGeoJsonPolygonShape(value);
	return shape.valid ? shape.polygon : null;
}

/** Parse a trusted JSON column's driver representation. Database writes are
 * strictly validated, so reads must not repeatedly pay for topology validation. */
export function parseTrustedGeoJsonPolygonColumn(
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
	return parseTrustedGeoJsonPolygon(parsed);
}

/** Strictly validate untrusted GeoJSON Polygon input at write boundaries. Rings
 * must be closed, non-self-intersecting linear rings; holes must not intersect
 * the exterior or each other and at least one point of every hole must lie
 * inside the exterior ring. */
export function validateUntrustedGeoJsonPolygon(
	value: unknown,
): GeoJsonPolygonValidation {
	const shape = validateGeoJsonPolygonShape(value);
	if (!shape.valid) return shape;
	const { polygon } = shape;
	const geometries: RingGeometry[] = [];
	for (const ring of polygon.coordinates) {
		const geometry = strictRingGeometry(ring);
		if (!geometry) return { valid: false, error: "invalid linear ring" };
		geometries.push(geometry);
	}

	const [exterior, ...holes] = geometries;
	const holeSetsIntersect = holes.some((hole) =>
		indexedSegmentsIntersect(hole, exterior),
	);
	if (holeSetsIntersect)
		return { valid: false, error: "hole intersects exterior ring" };
	for (const [holeIndex, hole] of holes.entries()) {
		if (!pointInRing(hole.ring[0], exterior.ring))
			return { valid: false, error: "hole outside exterior ring" };
		for (const [otherIndex, other] of holes.entries()) {
			if (otherIndex === holeIndex) continue;
			if (indexedSegmentsIntersect(hole, other))
				return { valid: false, error: "polygon holes intersect" };
			if (
				pointInRing(hole.ring[0], other.ring) ||
				pointInRing(other.ring[0], hole.ring)
			)
				return { valid: false, error: "polygon holes nest" };
		}
	}
	return { valid: true, polygon };
}

/**
 * Draws the round silver of the תיק as SVG paths. Every part is a solid of
 * revolution seen from slightly above, so what goes around it narrows towards
 * the sides and sags in front.
 */

/** One size of the drawing, in pixels. */
export interface TikShape {
	width: number;
	/** How far the front of the rim hangs below its sides. */
	sag: number;
	/** Height of the bands with the inscriptions. */
	band: number;
	petal: number;
	/** Height of the roof, from the coronet to the tip of the cone. */
	roof: number;
	/** Repeats of the vine around the visible half. */
	vines: number;
	/** Half the angle that an inscription takes, in radians. */
	plaque: number;
	step: number;
}

type Point = [x: number, y: number];

const QUARTER = Math.PI / 2;
const range = (count: number) => Array.from({ length: count }, (_, i) => i);
/** Evenly spaced values from `from` to `to`, both included. */
const spread = (from: number, to: number, count: number) =>
	range(count).map((i) => from + ((to - from) * i) / (count - 1));

const toPath = (points: Point[], end = "") =>
	`M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}${end}`;

/** Radius (share of the case's) and height (share of the roof's), bottom up:
 * a low shoulder, a neck, and the cone. */
const ROOF: Point[] = [
	[0.97, 0],
	[0.94, 0.07],
	[0.86, 0.14],
	[0.74, 0.2],
	[0.6, 0.245],
	[0.47, 0.27],
	[0.44, 0.3],
	[0.39, 0.34],
	[0.31, 0.42],
	[0.235, 0.52],
	[0.17, 0.63],
	[0.11, 0.76],
	[0.06, 0.89],
	[0.02, 1],
];
const RINGS = [5, 6, 8, 10];
const GORES = 13;
/** Shades across a gore, which make it bulge. */
const LOBE = [-17, -5, 4, 9, 11, 9, 4, -5];

/** Brightness of polished silver facing the angle `turn`, in percent. */
function shine(turn: number) {
	const glint = (at: number, spreadOf: number) =>
		Math.exp(-(((turn - at) / spreadOf) ** 2));
	return (
		34 + 34 * Math.cos(turn) + 26 * glint(0.45, 0.3) + 16 * glint(-0.75, 0.3)
	);
}

export function drawTik(shape: TikShape) {
	const { width, sag, band, petal, roof, vines, plaque, step } = shape;
	const middle = width / 2;
	/** The point at an angle around a ring of the given radius and height. */
	const at = (turn: number, y: number, radius = 1): Point => [
		middle + middle * radius * Math.sin(turn),
		y + sag * radius * Math.cos(turn),
	];
	const arc = (y: number, radius = 1, from = -QUARTER, to = QUARTER) =>
		spread(from, to, 41).map((turn) => at(turn, y, radius));
	/** The surface between two heights of a drum. */
	const drum = (top: number, bottom: number, radius = 1) =>
		toPath([...arc(top, radius), ...arc(bottom, radius).reverse()], "z");

	const onRoof = ([radius, height]: Point, turn: number) =>
		at(turn, roof * (1 - height), radius);
	const strips = GORES * LOBE.length;
	const edges = spread(-QUARTER, QUARTER, strips + 1);
	const gores = range(strips).map((i) => ({
		d: toPath(
			[
				...ROOF.map((ring) => onRoof(ring, edges[i])),
				...ROOF.map((ring) => onRoof(ring, edges[i + 1])).reverse(),
			],
			"z",
		),
		fill: `hsl(216 9% ${Math.max(
			18,
			Math.min(
				99,
				shine((edges[i] + edges[i + 1]) / 2) + LOBE[i % LOBE.length],
			),
		).toFixed(0)}%)`,
	}));
	const rings = RINGS.map((i) =>
		toPath(spread(-QUARTER, QUARTER, 31).map((turn) => onRoof(ROOF[i], turn))),
	);

	const unit = Math.PI / vines;
	const units = range(vines).map((i) => -QUARTER + unit * (i + 0.5));
	/** An ellipse on the drum; its width is a share of one vine's repeat. */
	const bead =
		(y: number, wide: number, high: number, tilt = 0) =>
		(turn: number) =>
			toPath(
				spread(0, 2 * Math.PI, 13).map((a) =>
					at(
						turn + unit * wide * Math.cos(a),
						y + band * (high * Math.sin(a) + tilt * Math.cos(a)),
					),
				),
				"z",
			);
	const repeat = (draw: (turn: number) => string, turns = units) =>
		turns.map(draw).join("");
	/** The vine and beads around a band whose upper edge is at `y`. */
	const relief = (y: number) => {
		const center = y + band / 2;
		return {
			vine: toPath(
				spread(-QUARTER, QUARTER, vines * 16 + 1).map((turn) =>
					at(
						turn,
						center + band * 0.17 * Math.sin((2 * Math.PI * turn) / unit),
					),
				),
			),
			leaves:
				repeat((turn) =>
					bead(center - band * 0.14, 0.13, 0.07, 0.09)(turn - unit * 0.3),
				) +
				repeat((turn) =>
					bead(center + band * 0.14, 0.13, 0.07, 0.09)(turn + unit * 0.3),
				),
			rosettes: repeat(bead(center, 0.13, 0.15)),
			beads:
				repeat(bead(center, 0.05, 0.06)) +
				repeat(
					bead(center, 0.05, 0.06),
					units.map((turn) => turn + unit / 2).slice(0, -1),
				),
			grooves: toPath(arc(y + band * 0.12)) + toPath(arc(y + band * 0.88)),
			plaque: toPath(
				[
					...arc(y + band * 0.17, 1, -plaque, plaque),
					at(plaque + unit * 0.3, center),
					...arc(y + band * 0.83, 1, -plaque, plaque).reverse(),
					at(-plaque - unit * 0.3, center),
				],
				"z",
			),
		};
	};

	const flutes = vines * 5;
	const ledge = sag + band;
	return {
		roof: { height: roof + sag, gores, rings },
		coronet: {
			height: petal + band + sag,
			petals: repeat((turn) =>
				toPath(
					[
						[-0.5, 0],
						[-0.45, 0.42],
						[-0.3, 0.68],
						[-0.12, 0.84],
						[0, 1],
						[0.12, 0.84],
						[0.3, 0.68],
						[0.45, 0.42],
						[0.5, 0],
					].map(([x, high]) => at(turn + unit * x, petal * (1 - high) + 1)),
					"z",
				),
			),
			gems: repeat((turn) =>
				bead(petal * 0.6, 0.09, (petal * 0.14) / band)(turn),
			),
			drum: drum(petal, petal + band),
			lips: [toPath(arc(petal, 1)), toPath(arc(petal + band - 2, 1))],
			relief: relief(petal),
		},
		base: {
			height: ledge + step + 4,
			ledge: drum(-sag, 0, 0.985),
			floor: toPath(arc(0, 0.93), "z"),
			drum: drum(0, band, 0.985),
			lips: [
				toPath(arc(1, 0.985)),
				toPath(arc(band, 0.99)),
				toPath(arc(band + step, 1)),
			],
			step: drum(band, band + step),
			flutes: range(flutes)
				.map((i) => -QUARTER + (Math.PI * (i + 0.2)) / flutes)
				.map((turn) => {
					const next = turn + (Math.PI * 0.5) / flutes;
					return toPath(
						[
							at(turn, band + 3),
							at(next, band + 3),
							at(next, band + step - 2),
							at(turn, band + step - 2),
						],
						"z",
					);
				})
				.join(""),
			relief: relief(0),
		},
	};
}

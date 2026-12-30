import type { CSSProperties, ReactNode } from "react";
import cloth from "../../cloth.module.css";
import styles from "../tiqqun.module.css";
import { drawTik, type TikShape } from "./tik-drawing";

/** The stylesheet repeats these heights as `--roof`, `--band` and so on. */
const SHAPES: Record<"wide" | "narrow", TikShape> = {
	wide: {
		width: 1400,
		sag: 64,
		band: 72,
		petal: 34,
		roof: 300,
		vines: 26,
		plaque: 0.38,
		step: 20,
	},
	narrow: {
		width: 380,
		sag: 24,
		band: 40,
		petal: 14,
		roof: 150,
		vines: 14,
		plaque: 0.98,
		step: 12,
	},
};
const DRAWINGS = (["wide", "narrow"] as const).map((size) => ({
	size,
	width: SHAPES[size].width,
	...drawTik(SHAPES[size]),
}));
type Drawing = (typeof DRAWINGS)[number];

const OUTLINE = { stroke: "#434954", strokeWidth: 0.9 };
const GOLD = { fill: "none", stroke: "url(#tik-gold)" };

/** One part of the case, drawn for wide and for narrow screens. */
function Part({
	name,
	children,
}: {
	name: "roof" | "coronet" | "base";
	children: (drawing: Drawing) => ReactNode;
}) {
	return DRAWINGS.map((drawing) => (
		<svg
			key={drawing.size}
			className={styles[name]}
			data-size={drawing.size}
			viewBox={`0 0 ${drawing.width} ${drawing[name].height}`}
			preserveAspectRatio="none"
			aria-hidden="true"
			focusable="false"
		>
			{children(drawing)}
		</svg>
	));
}

function Relief({ relief }: { relief: Drawing["base"]["relief"] }) {
	return (
		<>
			<g fill="none" stroke="#434954" strokeOpacity=".7">
				<path d={relief.grooves} />
				<path d={relief.vine} />
				<path fill="#fff" fillOpacity=".5" d={relief.leaves} />
				<path fill="#fff" fillOpacity=".55" d={relief.rosettes} />
			</g>
			<path fill="#d9ae58" stroke="#694a14" strokeWidth=".5" d={relief.beads} />
			<path fill="#0f5450" stroke="#d0a04a" strokeWidth="2" d={relief.plaque} />
		</>
	);
}

/** Words engraved around a band; each sits as low as the band does there. */
function Inscription({ children }: { children: string }) {
	const words = children.split(" ");
	const letters = children.length;
	let before = 0;
	return (
		<p className={styles.inscription}>
			{words.map((word) => {
				const center = (2 * before + word.length) / letters - 1;
				before += word.length + 1;
				return [
					<span
						key={word}
						className={`${styles.word} ${cloth.embroidered}`}
						style={{ "--at": center.toFixed(3) } as CSSProperties}
					>
						{word}
					</span>,
					" ",
				];
			})}
		</p>
	);
}

/** A silver pomegranate (רימון) with two bells under it. */
function Rimon() {
	return (
		<svg
			className={styles.rimon}
			viewBox="0 0 60 84"
			aria-hidden="true"
			focusable="false"
		>
			<g {...OUTLINE} fill="url(#tik-silver)">
				<path d="M25 58h10l5 26H20z" />
				{[17, 43].map((x) => (
					<g key={x}>
						<path d={`M${x} 52v10`} />
						<path
							fill="url(#tik-gold)"
							d={`M${x} 61c4 0 4 5 5 9h-10c1-4 1-9 5-9z`}
						/>
					</g>
				))}
				<path fill="url(#tik-gold)" d="M20 18 15 2l8 6 7-8 7 8 8-6-5 16z" />
				<path
					fill="url(#tik-ball)"
					d="M30 15c17 0 24 11 24 23 0 14-11 22-24 22S6 52 6 38c0-12 7-23 24-23z"
				/>
				<path
					fill="none"
					strokeOpacity=".5"
					d="M22 17c-9 12-9 30 2 42M38 17c9 12 9 30-2 42M7 35q23 12 46 0"
				/>
			</g>
		</svg>
	);
}

/**
 * The silver of the תיק around its open front. Unlike a scroll on two
 * staves it is one round body: a single base below, and above it a coronet
 * under a roof that rises to one large cone.
 */
export function TikCase() {
	return (
		<>
			<svg
				className={styles.metals}
				width="0"
				height="0"
				aria-hidden="true"
				focusable="false"
			>
				<defs>
					<linearGradient id="tik-silver">
						<stop stopColor="#30343c" />
						<stop offset=".07" stopColor="#737a86" />
						<stop offset=".2" stopColor="#dfe3e8" />
						<stop offset=".36" stopColor="#a4abb6" />
						<stop offset=".52" stopColor="#c9ced6" />
						<stop offset=".7" stopColor="#ffffff" />
						<stop offset=".84" stopColor="#a1a8b3" />
						<stop offset=".95" stopColor="#5a606b" />
						<stop offset="1" stopColor="#2a2e35" />
					</linearGradient>
					<linearGradient id="tik-gold">
						<stop stopColor="#5b3d0d" />
						<stop offset=".2" stopColor="#e2bb68" />
						<stop offset=".45" stopColor="#b98a36" />
						<stop offset=".7" stopColor="#fff2c4" />
						<stop offset="1" stopColor="#5b3d0d" />
					</linearGradient>
					<radialGradient id="tik-ball" cx=".62" cy=".32" r=".75">
						<stop stopColor="#ffffff" />
						<stop offset=".35" stopColor="#c3c9d1" />
						<stop offset=".8" stopColor="#6d747f" />
						<stop offset="1" stopColor="#3b4049" />
					</radialGradient>
					{/* The lining on the floor, under the shadow of the scroll. */}
					<linearGradient id="tik-floor" x2="0" y2="1">
						<stop stopColor="#021413" />
						<stop offset="1" stopColor="#1d7a72" />
					</linearGradient>
					{/* A drum turns from the light towards its lower edge. */}
					<linearGradient id="tik-shade" x2="0" y2="1">
						<stop offset=".5" stopOpacity="0" />
						<stop offset="1" stopOpacity=".4" />
					</linearGradient>
				</defs>
			</svg>
			<div className={styles.top}>
				<span className={styles.tip}>
					<Rimon />
				</span>
				<Part name="roof">
					{({ roof }) => (
						<>
							{roof.gores.map(({ d, fill }) => (
								<path key={d} d={d} fill={fill} stroke={fill} />
							))}
							<g {...GOLD} strokeWidth="5">
								{roof.rings.map((d) => (
									<path key={d} d={d} />
								))}
							</g>
						</>
					)}
				</Part>
				<span className={styles.rimonim}>
					<Rimon />
					<Rimon />
				</span>
				<Part name="coronet">
					{({ coronet }) => (
						<>
							<path {...OUTLINE} fill="url(#tik-silver)" d={coronet.petals} />
							<path fill="#d9ae58" stroke="#694a14" d={coronet.gems} />
							<path fill="url(#tik-silver)" d={coronet.drum} />
							<path fill="url(#tik-shade)" d={coronet.drum} />
							<Relief relief={coronet.relief} />
							<g {...GOLD} strokeWidth="4">
								{coronet.lips.map((d) => (
									<path key={d} d={d} />
								))}
							</g>
						</>
					)}
				</Part>
				{/* What the congregation says when the scroll is shown to it. */}
				<Inscription>וזאת התורה אשר שם משה לפני בני ישראל</Inscription>
			</div>
			<div className={styles.foot}>
				<Part name="base">
					{({ base }) => (
						<>
							<path fill="url(#tik-silver)" d={base.step} />
							<path fill="#fff" fillOpacity=".6" d={base.flutes} />
							<path fill="url(#tik-silver)" d={base.ledge} />
							<path fill="url(#tik-floor)" d={base.floor} />
							<path fill="url(#tik-silver)" d={base.drum} />
							<path fill="url(#tik-shade)" d={base.drum} />
							<Relief relief={base.relief} />
							<g {...GOLD} strokeWidth="4">
								{base.lips.map((d) => (
									<path key={d} d={d} />
								))}
							</g>
						</>
					)}
				</Part>
				<Inscription>תורה צוה לנו משה מורשה קהלת יעקב</Inscription>
			</div>
		</>
	);
}

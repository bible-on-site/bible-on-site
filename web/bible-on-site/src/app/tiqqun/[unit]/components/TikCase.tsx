import cloth from "../../cloth.module.css";
import styles from "../tiqqun.module.css";

const CONE = "M290 0h20c14 90 90 160 290 220H0C200 160 276 90 290 0z";
const OUTLINE = { stroke: "#434954", strokeWidth: 0.9 };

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
				<path d="M30 15c17 0 24 11 24 23 0 14-11 22-24 22S6 52 6 38c0-12 7-23 24-23z" />
				<path
					fill="none"
					strokeOpacity=".6"
					d="M22 17c-9 12-9 30 2 42M38 17c9 12 9 30-2 42"
				/>
			</g>
		</svg>
	);
}

/**
 * The silver of the תיק around its open front. Unlike a scroll on two
 * staves it is one body: a single base below, and above it a coronet with
 * one large cone.
 */
export function TikCase() {
	return (
		<>
			<div className={styles.top}>
				<svg
					className={styles.cone}
					viewBox="0 0 600 220"
					preserveAspectRatio="none"
					aria-hidden="true"
					focusable="false"
				>
					<defs>
						<clipPath id="tik-cone">
							<path d={CONE} />
						</clipPath>
						<linearGradient id="tik-silver">
							<stop stopColor="#5f6570" />
							<stop offset=".2" stopColor="#e6e9ed" />
							<stop offset=".42" stopColor="#a1a8b3" />
							<stop offset=".62" stopColor="#ffffff" />
							<stop offset=".84" stopColor="#8d949f" />
							<stop offset="1" stopColor="#525863" />
						</linearGradient>
						<linearGradient id="tik-gold" x2="0" y2="1">
							<stop stopColor="#fbeebf" />
							<stop offset=".6" stopColor="#c9983f" />
							<stop offset="1" stopColor="#f0d58c" />
						</linearGradient>
					</defs>
					<path {...OUTLINE} fill="url(#tik-silver)" d={CONE} />
					{/* Ribs from the tip to the coronet. */}
					<g
						fill="none"
						stroke="#434954"
						strokeOpacity=".6"
						vectorEffect="non-scaling-stroke"
					>
						<path d="M295 0c-8 80-45 155-175 220M297 0c-4 85-22 160-88 220M300 0v220M303 0c4 85 22 160 88 220M305 0c8 80 45 155 175 220" />
					</g>
					{/* Gold bands around it. */}
					<g
						fill="none"
						stroke="url(#tik-gold)"
						strokeWidth="6"
						clipPath="url(#tik-cone)"
					>
						<path d="M240 62q60 14 120 0" />
						<path d="M160 120q140 24 280 0" />
						<path d="M40 174q260 34 520 0" />
					</g>
				</svg>
				<span className={styles.tip}>
					<Rimon />
				</span>
				<span className={styles.rimonim}>
					<Rimon />
					<Rimon />
				</span>
				<div className={styles.coronet}>
					{/* What the congregation says when the scroll is shown to it. */}
					<p className={styles.plaque}>
						<span className={cloth.embroidered}>
							וזאת התורה אשר שם משה לפני בני ישראל
						</span>
					</p>
				</div>
			</div>
			<div className={styles.base}>
				<p className={styles.plaque}>
					<span className={cloth.embroidered}>
						תורה צוה לנו משה מורשה קהלת יעקב
					</span>
				</p>
			</div>
		</>
	);
}

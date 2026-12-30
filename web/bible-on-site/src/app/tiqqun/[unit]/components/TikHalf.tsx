import styles from "../tiqqun.module.css";

/** Devarim 33:4, engraved half on each side of the case. */
const INSCRIPTIONS = {
	right: ["תורה צוה", "לנו משה"],
	left: ["מורשה", "קהלת יעקב"],
} as const;

/**
 * The silver above and below one half of an open תיק: a coronet and dome
 * carrying a rimon with its bells, and the foot the case stands on.
 */
export function TikHalf({ side }: { side: keyof typeof INSCRIPTIONS }) {
	const silver = `tik-silver-${side}`;
	const gold = `tik-gold-${side}`;
	const fill = `url(#${silver})`;
	return (
		<>
			<svg
				className={styles.crown}
				viewBox="0 0 160 220"
				preserveAspectRatio="none"
				aria-hidden="true"
				focusable="false"
			>
				<defs>
					<linearGradient id={silver}>
						<stop stopColor="#5f6570" />
						<stop offset=".2" stopColor="#e6e9ed" />
						<stop offset=".42" stopColor="#a1a8b3" />
						<stop offset=".62" stopColor="#ffffff" />
						<stop offset=".84" stopColor="#8d949f" />
						<stop offset="1" stopColor="#525863" />
					</linearGradient>
					<linearGradient id={gold} x2="0" y2="1">
						<stop stopColor="#fbeebf" />
						<stop offset=".6" stopColor="#c9983f" />
						<stop offset="1" stopColor="#f0d58c" />
					</linearGradient>
				</defs>
				<g stroke="#434954" strokeWidth=".9">
					{/* The rimon: staff, tiers and its own small crown. */}
					<path fill={fill} d="M76 34h8v50h-8z" />
					<path fill={`url(#${gold})`} d="m70 14 5 5 5-13 5 13 5-5-3 13H73z" />
					<path
						fill={fill}
						d="M80 26c14 0 18 8 16 15-2 8-10 9-16 9s-14-1-16-9c-2-7 2-15 16-15z"
					/>
					<path
						fill={fill}
						d="M80 52c9 0 12 5 11 10-1 6-6 8-11 8s-10-2-11-8c-1-5 2-10 11-10z"
					/>
					<path fill={`url(#${gold})`} d="M66 49h28v4H66zM68 70h24v4H68z" />
					{/* The dome, ribbed. */}
					<path
						fill={fill}
						d="M80 74c8 12 22 14 36 26 13 11 16 24 14 36H30c-2-12 1-25 14-36 14-12 28-14 36-26z"
					/>
					<path
						fill="none"
						d="M80 76v60M74 84c-14 12-24 28-24 52M86 84c14 12 24 28 24 52M66 92c-18 11-28 24-29 44M94 92c18 11 28 24 29 44"
					/>
					{/* The coronet, flaring into petals. */}
					<path
						fill={fill}
						d="m10 206-8-66c8-12 18-12 24 0 6-14 22-14 28 0 6-16 46-16 52 0 6-14 22-14 28 0 6-12 16-12 24 0l-8 66z"
					/>
					<path
						fill="#0f5450"
						stroke={`url(#${gold})`}
						strokeWidth="2.4"
						d="M30 198v-30c0-14 22-20 50-20s50 6 50 20v30z"
					/>
					<path
						fill="none"
						strokeOpacity=".7"
						d="M14 196c8-10 8-22 0-34M146 196c-8-10-8-22 0-34M8 150c6-4 10-4 14 0M138 150c4-4 8-4 14 0"
					/>
					<path fill={`url(#${gold})`} d="M6 204h148v14H6z" />
				</g>
				<g fill={fill} stroke="#434954" strokeWidth=".6">
					{[62, 98].map((x) => (
						<g key={x}>
							<path d={`M${x} 50v8`} />
							<circle cx={x} cy="61" r="3.6" />
						</g>
					))}
					{[14, 36, 58, 80, 102, 124, 146].map((x) => (
						<circle key={x} cx={x} cy="211" r="3.4" />
					))}
				</g>
				<text className={styles.inscription} textAnchor="middle">
					{INSCRIPTIONS[side].map((line, index) => (
						<tspan key={line} x="80" y={172 + index * 18}>
							{line}
						</tspan>
					))}
				</text>
			</svg>
			<svg
				className={styles.foot}
				viewBox="0 0 160 44"
				preserveAspectRatio="none"
				aria-hidden="true"
				focusable="false"
			>
				<g stroke="#434954" strokeWidth=".9">
					<path fill={`url(#${gold})`} d="M6 0h148v9H6z" />
					<path fill={fill} d="M10 9h140c0 12 8 14 8 25H2c0-11 8-13 8-25z" />
					<path fill={fill} d="M0 34h160v9H0z" />
					<path
						fill="none"
						strokeOpacity=".7"
						d="M40 9c0 12-6 14-6 25M80 9v25M120 9c0 12 6 14 6 25"
					/>
				</g>
			</svg>
		</>
	);
}

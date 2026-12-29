"use client";

import {
	type CSSProperties,
	type ReactNode,
	useRef,
	useSyncExternalStore,
} from "react";
import {
	parseTiqqunSettings,
	readTiqqunSettings,
	saveTiqqunSettings,
	subscribeTiqqunSettings,
	TIQQUN_CASINGS,
	TIQQUN_VIEWS,
	type TiqqunSettings,
	UNIT_START_ANCHOR,
} from "@/lib/tiqqun";
import styles from "../tiqqun.module.css";

function Choice<K extends keyof TiqqunSettings>({
	legend,
	name,
	options,
	settings,
}: {
	legend: string;
	name: K;
	options: readonly { id: TiqqunSettings[K]; label: string }[];
	settings: TiqqunSettings;
}) {
	return (
		<fieldset className={styles.choice}>
			<legend className={styles.visuallyHidden}>{legend}</legend>
			{options.map(({ id, label }) => {
				const choose = () => saveTiqqunSettings({ ...settings, [name]: id });
				return (
					<label key={id}>
						<input
							type="radio"
							name={`tiqqun-${name}`}
							checked={settings[name] === id}
							onChange={choose}
							// A press before hydration already checked the radio, so
							// pressing it again fires a click but no change.
							onClick={choose}
						/>
						<span>{label}</span>
					</label>
				);
			})}
		</fieldset>
	);
}

/** Rolls the parchment to the column before (-1) or after (1) the open one. */
function rollBy(parchment: Element, step: -1 | 1) {
	const margin = Number.parseFloat(getComputedStyle(parchment).paddingRight);
	const edge = parchment.getBoundingClientRect().right - (margin || 0);
	// Columns open at the right edge of the parchment.
	const offsets = Array.from(
		parchment.children,
		(column) => column.getBoundingClientRect().right - edge,
	);
	const distances = offsets.map(Math.abs);
	const open = distances.indexOf(Math.min(...distances));
	const left = offsets[open + step];
	// Smoothness follows the stylesheet, which honours reduced motion.
	if (left !== undefined) parchment.scrollBy({ left });
}

/**
 * The Sefer Torah: parchment between its two rollers, bare or
 * inside an upright case. Both sides of every
 * column are prerendered, and the reader's choice only shows or hides them,
 * so rows never re-flow.
 */
export function TiqqunReader({
	children,
	rolledBefore,
	rolledAfter,
}: {
	children: ReactNode;
	/** Shares of the whole scroll wound on each roller, 0 to 1. */
	rolledBefore: number;
	rolledAfter: number;
}) {
	const settings = parseTiqqunSettings(
		useSyncExternalStore(
			subscribeTiqqunSettings,
			readTiqqunSettings,
			/* istanbul ignore next: server snapshot */ () => null,
		),
	);
	const stage = useRef<HTMLDivElement>(null);
	const parchment = useRef<HTMLElement>(null);
	const roller = (step: -1 | 1, label: string, share: number) => (
		<button
			type="button"
			className={styles.roller}
			aria-label={label}
			// A roll's thickness grows with the root of the length wound on it.
			style={{ "--wound": Math.sqrt(share).toFixed(3) } as CSSProperties}
			onClick={() => {
				if (parchment.current) rollBy(parchment.current, step);
			}}
		>
			<span className={styles.roll} />
		</button>
	);
	return (
		<>
			<div className={styles.toolbar}>
				<Choice
					legend="תצוגה"
					name="view"
					options={TIQQUN_VIEWS}
					settings={settings}
				/>
				<Choice
					legend="מראה הספר"
					name="casing"
					options={TIQQUN_CASINGS}
					settings={settings}
				/>
				<a
					className={styles.toStart}
					href={`#${settings.view === "scroll" ? "written" : "pointed"}-${UNIT_START_ANCHOR}`}
				>
					לתחילת הפרשה
				</a>
			</div>
			<div
				className={styles.stage}
				data-view={settings.view}
				data-casing={settings.casing}
				ref={stage}
			>
				{roller(-1, "גלילה לעמוד הקודם", rolledBefore)}
				<section
					className={styles.scroll}
					aria-label="עמודי ספר התורה"
					// Keyboard users scroll the parchment with the arrow keys.
					// biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable region
					tabIndex={0}
					ref={parchment}
					onScroll={(event) =>
						stage.current?.style.setProperty(
							"--turned",
							`${event.currentTarget.scrollLeft}px`,
						)
					}
				>
					{children}
				</section>
				{roller(1, "גלילה לעמוד הבא", rolledAfter)}
			</div>
		</>
	);
}

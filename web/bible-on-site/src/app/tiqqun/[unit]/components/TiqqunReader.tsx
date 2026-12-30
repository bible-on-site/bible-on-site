"use client";

import {
	type CSSProperties,
	createContext,
	type ReactNode,
	useContext,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { ALL_MINHAGIM } from "@/lib/minhag-preferences";
import {
	getStoredReaderSettings,
	READER_SETTINGS_EVENT,
} from "@/lib/reader-settings";
import {
	aliyahLabelsAt,
	parseTiqqunSettings,
	readTiqqunSettings,
	saveTiqqunSettings,
	scrollTitle,
	selectDivision,
	subscribeTiqqunSettings,
	TIQQUN_CASINGS,
	TIQQUN_VIEWS,
	type TiqqunDivision,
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

function useTiqqunSettings(): TiqqunSettings {
	return parseTiqqunSettings(
		useSyncExternalStore(
			subscribeTiqqunSettings,
			readTiqqunSettings,
			/* istanbul ignore next: server snapshot */ () => null,
		),
	);
}

function subscribeReaderSettings(onChange: () => void) {
	window.addEventListener(READER_SETTINGS_EVENT, onChange);
	window.addEventListener("storage", onChange);
	return () => {
		window.removeEventListener(READER_SETTINGS_EVENT, onChange);
		window.removeEventListener("storage", onChange);
	};
}

const Division = createContext<TiqqunDivision | undefined>(undefined);
const Scroll = createContext(0);

/** Labels of the aliyot that open on a row, in the chosen division. */
export function AliyahLabels({ starts }: { starts: string[] }) {
	const division = useContext(Division);
	const scroll = useContext(Scroll);
	return starts
		.flatMap((start) => aliyahLabelsAt(division, scroll, start))
		.map((label) => <b key={label}>{label}</b>);
}

/** Brings the row an aliyah opens on into view, on the side shown. */
function goToRow(page: Element | null, scroll: number, start: string) {
	const side =
		parseTiqqunSettings(readTiqqunSettings()).view === "scroll"
			? "written"
			: "pointed";
	page
		?.querySelector(
			`[data-scroll="${scroll}"] [data-side="${side}"] [data-starts~="${start}"]`,
		)
		?.scrollIntoView({ block: "center", inline: "start" });
}

/**
 * One page of the tiqqun: the toolbar, the division of the aliyot, and the
 * scrolls given as children.
 */
export function TiqqunReader({
	children,
	divisions,
	startLabel,
}: {
	children: ReactNode;
	divisions: TiqqunDivision[];
	startLabel: string;
}) {
	const settings = useTiqqunSettings();
	const custom = useSyncExternalStore(
		subscribeReaderSettings,
		() => getStoredReaderSettings().aliyahCustom,
		/* istanbul ignore next: server snapshot */ () => ALL_MINHAGIM,
	);
	const [chosen, setChosen] = useState<string | null>(null);
	const page = useRef<HTMLDivElement>(null);
	const division = selectDivision(divisions, chosen, custom);
	return (
		<div ref={page}>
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
					{startLabel}
				</a>
			</div>
			<section className={styles.aliyot} aria-label="עליות">
				{divisions.length > 1 && (
					<label className={styles.division}>
						חלוקת העליות
						<select
							value={division?.id}
							onChange={(event) => setChosen(event.target.value)}
						>
							{divisions.map(({ id, label }) => (
								<option key={id} value={id}>
									{label}
								</option>
							))}
						</select>
					</label>
				)}
				<ol className={styles.aliyahList}>
					{division?.aliyot.map(({ label, refSpan, start, scroll }) => (
						<li key={label}>
							<button
								type="button"
								disabled={scroll === null}
								onClick={() => goToRow(page.current, scroll ?? 0, start)}
							>
								<b>{label}</b> {refSpan}
							</button>
						</li>
					))}
				</ol>
			</section>
			<Division value={division}>{children}</Division>
		</div>
	);
}

/**
 * The Sefer Torah: parchment between its two rollers, bare or
 * inside an upright case. Both sides of every
 * column are prerendered, and the reader's choice only shows or hides them,
 * so rows never re-flow.
 */
export function TiqqunScroll({
	children,
	rolledBefore,
	rolledAfter,
	index,
	titleOffset,
}: {
	children: ReactNode;
	/** Shares of the whole scroll wound on each roller, 0 to 1. */
	rolledBefore: number;
	rolledAfter: number;
	/** Place of the scroll on the page. */
	index: number;
	/** Scrolls read before those of the page; omitted, no title is shown. */
	titleOffset?: number;
}) {
	const settings = useTiqqunSettings();
	const division = useContext(Division);
	// Scrolls the chosen division takes out, in order.
	const inUse = [...new Set(division?.aliyot.map(({ scroll }) => scroll))];
	const place = inUse.indexOf(index);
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
		<div data-scroll={index} hidden={place < 0}>
			{titleOffset !== undefined && (
				<h2 className={styles.scrollTitle}>
					{scrollTitle(Math.max(place, 0) + titleOffset)}
				</h2>
			)}
			<div
				className={styles.stage}
				data-view={settings.view}
				data-casing={settings.casing}
				ref={stage}
			>
				{roller(-1, "גלילה לעמוד הקודם", rolledBefore)}
				<section
					className={styles.scroll}
					aria-label={
						titleOffset === undefined
							? "עמודי ספר התורה"
							: `עמודי ${scrollTitle(Math.max(place, 0) + titleOffset)}`
					}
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
					<Scroll value={index}>{children}</Scroll>
				</section>
				{roller(1, "גלילה לעמוד הבא", rolledAfter)}
			</div>
		</div>
	);
}

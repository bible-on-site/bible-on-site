"use client";

import {
	type CSSProperties,
	createContext,
	type ReactNode,
	type RefObject,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { getFullscreenElement } from "@/lib/fullscreen";
import { ALL_MINHAGIM } from "@/lib/minhag-preferences";
import {
	getStoredReaderSettings,
	READER_SETTINGS_EVENT,
} from "@/lib/reader-settings";
import {
	aliyahLabelsAt,
	parseTiqqunSettings,
	readTiqqunSettings,
	scrollTitle,
	selectDivision,
	subscribeTiqqunSettings,
	type TiqqunDivision,
	type TiqqunSettings,
	UNIT_START_ANCHOR,
} from "@/lib/tiqqun";
import styles from "../tiqqun.module.css";
import { TikCase } from "./TikCase";
import { TiqqunToolbar } from "./TiqqunToolbar";

/** How far each column is from the opening edge, and which is open. */
function measureColumns(parchment: Element) {
	const margin = Number.parseFloat(getComputedStyle(parchment).paddingRight);
	const edge = parchment.getBoundingClientRect().right - (margin || 0);
	// Columns open at the right edge of the parchment.
	const offsets = Array.from(
		parchment.children,
		(column) => column.getBoundingClientRect().right - edge,
	);
	const distances = offsets.map(Math.abs);
	return { offsets, open: distances.indexOf(Math.min(...distances)) };
}

/** Rolls the parchment to the column before (-1) or after (1) the open one. */
function rollBy(parchment: Element, step: -1 | 1) {
	const { offsets, open } = measureColumns(parchment);
	const left = offsets[open + step];
	// Smoothness follows the stylesheet, which honours reduced motion.
	if (left !== undefined) parchment.scrollBy({ left });
}

const PEEK = "data-peek";
const rowsOf = (parchment: Element, side: "written" | "pointed") =>
	Array.from(parchment.querySelectorAll(`[data-side="${side}"] [data-row]`));

/**
 * Lays the vocalized row over its scroll row, one row at a time; the open
 * row, or an index without a row, closes it.
 */
function peekAt(parchment: Element, index: number) {
	const row = rowsOf(parchment, "pointed")[index];
	const shown = parchment.querySelector(`[${PEEK}]`);
	shown?.removeAttribute(PEEK);
	if (row !== shown) row?.setAttribute(PEEK, "");
}

function peekFromPointer(parchment: Element, target: EventTarget) {
	// The end of a text selection is not a press on the row.
	if (!(target instanceof Element) || getSelection()?.isCollapsed === false)
		return;
	const row = target.closest("[data-row]");
	if (!row) return;
	const side = row.closest('[data-side="written"]') ? "written" : "pointed";
	peekAt(parchment, rowsOf(parchment, side).indexOf(row));
}

/** Enter walks down the rows from the start of the reading; Escape closes. */
function peekFromKeyboard(parchment: Element, key: string) {
	const rows = rowsOf(parchment, "pointed");
	const shown = rows.findIndex((row) => row.hasAttribute(PEEK));
	if (key === "Escape") peekAt(parchment, -1);
	if (key !== "Enter") return;
	const start = rows.findIndex((row) => row.hasAttribute("data-opening"));
	const next = shown < 0 ? start : shown + 1;
	peekAt(parchment, next);
	rows[next]?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** The side a view shows, or the leading one of the two. */
const leadingSide = ({ view }: TiqqunSettings) =>
	view === "scroll" ? "written" : "pointed";

/** A row of the open column of a scroll, and its height on the screen. */
interface Place {
	parchment: Element;
	index: number;
	top: number;
}

/** The row at the top of the screen, looked up before the view changes. */
function findPlace(page: Element, settings: TiqqunSettings) {
	const [toolbar] = page.children;
	const edge = toolbar.getBoundingClientRect().bottom;
	const parchments = Array.from(page.querySelectorAll("[data-parchment]"));
	for (const [order, parchment] of parchments.entries()) {
		const column = parchment.children[measureColumns(parchment).open];
		const tops = rowsOf(column, leadingSide(settings)).map(
			(row) => row.getBoundingClientRect().top,
		);
		const index = tops.findIndex((top) => top >= edge);
		if (index < 0) continue;
		// Above the first row there is no place to keep.
		return order + index > 0 ? { parchment, index, top: tops[index] } : null;
	}
	return null;
}

const HeldPlace = createContext<RefObject<Place | null>>({ current: null });

function useTiqqunSettings(): TiqqunSettings {
	return parseTiqqunSettings(
		useSyncExternalStore(
			subscribeTiqqunSettings,
			readTiqqunSettings,
			/* istanbul ignore next: server snapshot */ () => null,
		),
	);
}

export function subscribeReaderSettings(onChange: () => void) {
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
	const side = leadingSide(parseTiqqunSettings(readTiqqunSettings()));
	page
		?.querySelector(
			`[data-scroll="${scroll}"] [data-side="${side}"] [data-starts~="${start}"]`,
		)
		?.scrollIntoView({ block: "center", inline: "start" });
}

/**
 * One page of the tiqqun: the toolbar, the division of the aliyot, and the
 * scrolls given as children. A day may have a haftarah alone, and no aliyot.
 */
export function TiqqunReader({
	title,
	children,
	divisions,
	startLabel,
	hasHaftarah,
}: {
	title: string;
	children: ReactNode;
	divisions: TiqqunDivision[];
	startLabel?: string;
	hasHaftarah: boolean;
}) {
	const settings = useTiqqunSettings();
	const custom = useSyncExternalStore(
		subscribeReaderSettings,
		() => getStoredReaderSettings().aliyahCustom,
		/* istanbul ignore next: server snapshot */ () => ALL_MINHAGIM,
	);
	const [chosen, setChosen] = useState<string | null>(null);
	const page = useRef<HTMLDivElement>(null);
	const heldPlace = useRef<Place>(null);
	const division = selectDivision(divisions, chosen, custom);
	return (
		<div className={styles.reader} ref={page}>
			<TiqqunToolbar
				title={title}
				startLabel={startLabel}
				settings={settings}
				fullscreenTarget={page}
				onBeforeChoose={() => {
					heldPlace.current = page.current && findPlace(page.current, settings);
				}}
			/>
			{division && (
				<section className={styles.aliyot} aria-label="עליות">
					{divisions.length > 1 && (
						<label className={styles.division}>
							חלוקת העליות
							<select
								value={division.id}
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
						{division.aliyot.map(({ label, refSpan, start, scroll }) => (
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
						{hasHaftarah && (
							<li>
								<a href="#haftarah">
									<b>הפטרה</b>
								</a>
							</li>
						)}
					</ol>
				</section>
			)}
			<HeldPlace value={heldPlace}>
				<Division value={division}>{children}</Division>
			</HeldPlace>
		</div>
	);
}

/**
 * A scroll: parchment between its two rollers, bare or
 * inside an upright case. Both sides of every
 * column are prerendered, and the reader's choice only shows or hides them,
 * so rows never re-flow.
 */
export function Stage({
	children,
	label,
	rolledBefore,
	rolledAfter,
}: {
	children: ReactNode;
	label: string;
	/** Shares of the whole scroll wound on each roller, 0 to 1. */
	rolledBefore: number;
	rolledAfter: number;
}) {
	const { view, casing } = useTiqqunSettings();
	const hintId = useId();
	const held = useContext(HeldPlace);
	const stage = useRef<HTMLDivElement>(null);
	const parchment = useRef<HTMLElement>(null);
	const openColumn = useRef(0);
	// Nothing is left to roll where every column is in view.
	const [isWhole, setIsWhole] = useState(false);
	useEffect(() => {
		const element = parchment.current;
		if (!element || !("ResizeObserver" in window)) return;
		const observer = new ResizeObserver(() =>
			setIsWhole(element.scrollWidth <= element.clientWidth),
		);
		observer.observe(element);
		return () => observer.disconnect();
	}, []);

	// Columns move with the view and the casing; the open one and its row stay put.
	useLayoutEffect(() => {
		const element = parchment.current;
		if (!element) return;
		peekAt(element, -1);
		const left = measureColumns(element).offsets[openColumn.current];
		element.scrollBy?.({ left, behavior: "instant" });
		const row =
			held.current?.parchment === element &&
			rowsOf(
				element.children[openColumn.current],
				leadingSide({ view, casing }),
			)[held.current.index];
		if (!held.current || !row) return;
		const top = row.getBoundingClientRect().top - held.current.top;
		held.current = null;
		(getFullscreenElement() ?? window).scrollBy({ top, behavior: "instant" });
	}, [view, casing, held]);

	// Most readings begin far down a column. A fresh visit opens on that row;
	// a link to a row or a restored position is left alone.
	useEffect(() => {
		const frame = requestAnimationFrame(() => {
			const row = Array.from(
				parchment.current?.querySelectorAll(`[id$="${UNIT_START_ANCHOR}"]`) ??
					[],
			).find((side) => side.checkVisibility?.({ visibilityProperty: true }));
			if (!row || window.scrollY > 0 || window.location.hash) return;
			if (row.getBoundingClientRect().bottom > window.innerHeight * 0.75)
				row.scrollIntoView({ block: "start", behavior: "instant" });
		});
		return () => cancelAnimationFrame(frame);
	}, []);

	const roller = (step: -1 | 1, label: string, share: number) => (
		<button
			type="button"
			className={styles.roller}
			aria-label={label}
			disabled={isWhole}
			// A roll's thickness grows with the root of the length wound on it.
			style={{ "--wound": Math.sqrt(share).toFixed(3) } as CSSProperties}
			onClick={() => {
				if (parchment.current) rollBy(parchment.current, step);
			}}
		>
			<span className={styles.roll} />
			<span className={styles.arrow} data-step={step} aria-hidden="true">
				<svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
					<path d={step < 0 ? "M9 5l7 7-7 7" : "M15 5l-7 7 7 7"} />
				</svg>
			</span>
		</button>
	);
	return (
		<div
			className={styles.stage}
			data-view={view}
			data-casing={casing}
			ref={stage}
		>
			<p id={hintId} className={styles.hint}>
				לחיצה על שורה מציגה אותה בניקוד ובטעמים
			</p>
			{casing === "tik" ? (
				<TikCase />
			) : (
				// Engraved on the discs of the staves (Mishlei 3:18).
				<p className={styles.visuallyHidden}>
					עץ חיים היא למחזיקים בה ותמכיה מאשר
				</p>
			)}
			{roller(-1, "גלילה לעמוד הקודם", rolledBefore)}
			<section
				className={styles.scroll}
				aria-label={label}
				aria-describedby={view === "scroll" ? hintId : undefined}
				// Keyboard users scroll the parchment with the arrow keys.
				// biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable region
				tabIndex={0}
				data-parchment=""
				ref={parchment}
				onScroll={({ currentTarget }) => {
					openColumn.current = measureColumns(currentTarget).open;
					stage.current?.style.setProperty(
						"--turned",
						`${currentTarget.scrollLeft}px`,
					);
				}}
				onClick={({ currentTarget, target }) => {
					if (view === "scroll") peekFromPointer(currentTarget, target);
				}}
				onKeyDown={({ currentTarget, key }) => {
					if (view === "scroll") peekFromKeyboard(currentTarget, key);
				}}
			>
				{children}
			</section>
			{roller(1, "גלילה לעמוד הבא", rolledAfter)}
		</div>
	);
}

/** One of the Torah scrolls taken out, shown while the division uses it. */
export function TiqqunScroll({
	children,
	index,
	titleOffset,
	...rolled
}: {
	children: ReactNode;
	rolledBefore: number;
	rolledAfter: number;
	/** Place of the scroll on the page. */
	index: number;
	/** Scrolls read before those of the page; omitted, no title is shown. */
	titleOffset?: number;
}) {
	const division = useContext(Division);
	// Scrolls the chosen division takes out, in order.
	const inUse = [...new Set(division?.aliyot.map(({ scroll }) => scroll))];
	const place = inUse.indexOf(index);
	const title =
		titleOffset === undefined
			? undefined
			: scrollTitle(Math.max(place, 0) + titleOffset);
	return (
		<div data-scroll={index} hidden={place < 0}>
			{title && <h2 className={styles.scrollTitle}>{title}</h2>}
			<Stage label={`עמודי ${title ?? "ספר התורה"}`} {...rolled}>
				<Scroll value={index}>{children}</Scroll>
			</Stage>
		</div>
	);
}

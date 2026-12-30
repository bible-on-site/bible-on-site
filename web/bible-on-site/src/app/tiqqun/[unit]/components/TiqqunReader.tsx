"use client";

import {
	type CSSProperties,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useRef,
	useSyncExternalStore,
} from "react";
import { getFullscreenElement } from "@/lib/fullscreen";
import {
	parseTiqqunSettings,
	readTiqqunSettings,
	subscribeTiqqunSettings,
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

/** Enter walks down the rows from the start of the parasha; Escape closes. */
function peekFromKeyboard(parchment: Element, key: string) {
	const rows = rowsOf(parchment, "pointed");
	const shown = rows.findIndex((row) => row.hasAttribute(PEEK));
	if (key === "Escape") peekAt(parchment, -1);
	if (key !== "Enter") return;
	const start = rows.findIndex(({ id }) => id.endsWith(UNIT_START_ANCHOR));
	const next = shown < 0 ? start : shown + 1;
	peekAt(parchment, next);
	rows[next]?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/**
 * The Sefer Torah: parchment between its two rollers, bare or
 * inside an upright case. Both sides of every
 * column are prerendered, and the reader's choice only shows or hides them,
 * so rows never re-flow.
 */
export function TiqqunReader({
	title,
	children,
	rolledBefore,
	rolledAfter,
}: {
	title: string;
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
	const { view, casing } = settings;
	const reader = useRef<HTMLDivElement>(null);
	const stage = useRef<HTMLDivElement>(null);
	const parchment = useRef<HTMLElement>(null);
	const openColumn = useRef(0);
	const place = useRef<{ index: number; top: number }>(null);

	/** Notes the row at the top of the screen before the view changes. */
	const holdPlace = () => {
		const bar = reader.current?.firstElementChild;
		const column = parchment.current?.children[openColumn.current];
		if (!bar || !column) return;
		const edge = bar.getBoundingClientRect().bottom;
		const side = view === "scroll" ? "written" : "pointed";
		const tops = rowsOf(column, side).map(
			(row) => row.getBoundingClientRect().top,
		);
		const index = tops.findIndex((top) => top >= edge);
		// Above the first row there is no place to keep.
		place.current = index > 0 ? { index, top: tops[index] } : null;
	};

	// Columns move with the view and the casing; the open one and its row stay put.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the casing moves the rows
	useLayoutEffect(() => {
		const element = parchment.current;
		if (!element) return;
		peekAt(element, -1);
		const left = measureColumns(element).offsets[openColumn.current];
		element.scrollBy?.({ left, behavior: "instant" });
		const row =
			place.current &&
			rowsOf(
				element.children[openColumn.current],
				view === "scroll" ? "written" : "pointed",
			)[place.current.index];
		if (!place.current || !row) return;
		const top = row.getBoundingClientRect().top - place.current.top;
		place.current = null;
		(getFullscreenElement() ?? window).scrollBy({ top, behavior: "instant" });
	}, [view, casing]);

	// Most parashot begin far down a column. A fresh visit opens on that row;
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
		<div className={styles.reader} ref={reader}>
			<TiqqunToolbar
				title={title}
				settings={settings}
				fullscreenTarget={reader}
				onBeforeChoose={holdPlace}
			/>
			<div
				className={styles.stage}
				data-view={view}
				data-casing={casing}
				ref={stage}
			>
				<p id="tiqqun-peek-hint" className={styles.hint}>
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
					aria-label="עמודי ספר התורה"
					aria-describedby={view === "scroll" ? "tiqqun-peek-hint" : undefined}
					// Keyboard users scroll the parchment with the arrow keys.
					// biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable region
					tabIndex={0}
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
		</div>
	);
}

"use client";

import { useCallback, useEffect, useRef } from "react";
import {
	type PositionedUnit,
	positionUnits,
	progressFraction,
	readableDomSegments,
	readingAnchor,
	type UnitLineBox,
} from "@/lib/reading-metrics/progress";
import type { ReadingProgressUnit } from "@/lib/reading-metrics/types";
import styles from "./reading-progress.module.css";

export const READING_PROGRESS_LABEL = "התקדמות קריאה";

interface ReadingProgressProps {
	/**
	 * Ordered stored units for the rendered content (`*_metric_block`,
	 * pasuk or note rows). Empty → renders nothing: unknown metrics must
	 * not fabricate a progress bar.
	 */
	units: ReadingProgressUnit[];
	/**
	 * Selector locating the scroll container *above* this bar (resolved
	 * with `closest`, so the bar must render inside it). Omit for the
	 * document scroller (window).
	 */
	scroller?: string;
	/**
	 * Selector locating the element this bar's content queries are scoped
	 * to — also resolved with `closest`. Defaults to the scroller element,
	 * or `document` for the document scroller.
	 */
	scope?: string;
	/**
	 * Selector for the measured content root inside the scope — the
	 * element that wraps exactly the counted text (perek pesukim, article
	 * body, note list, entry body). May name the scroller itself when the
	 * scrollable body is the counted text (nested perush scrollers); the
	 * drift detector then keys on scrollHeight, so plain scrolling never
	 * registers as a layout change.
	 */
	content: string;
	/**
	 * Selector template locating each keyed unit's element inside the
	 * content root — `{key}` takes the full unit key, `{k1}`/`{k2}` the
	 * colon-split parts (e.g. `[data-perush-pasuk="{k1}"][data-perush-note="{k2}"]`).
	 * Omit for positional mode: the content root is segmented into
	 * readable DOM blocks that align with the stored `*_metric_block`
	 * rows by document order.
	 */
	unitSelector?: string;
	/** Exclude recognized footnote/endnote apparatus from positional HTML mapping. */
	excludeFootnotes?: boolean;
	/** Sticky offset from the scroll container's top edge (e.g. `"72px"`). */
	stickyTop?: string;
	/** Extra class for the track (layout hooks only — geometry stays internal). */
	className?: string;
}

interface ScrollGeometry {
	scrollTop: number;
	scrollHeight: number;
	clientHeight: number;
	/** Convert a viewport-space Y into scroll-content coordinates. */
	toContentY(clientTop: number): number;
}

function documentGeometry(): ScrollGeometry {
	const el = document.scrollingElement ?? document.documentElement;
	return {
		scrollTop: el.scrollTop,
		scrollHeight: el.scrollHeight,
		clientHeight: el.clientHeight,
		toContentY: (clientTop) => clientTop + el.scrollTop,
	};
}

function elementGeometry(el: Element): ScrollGeometry {
	// One synchronous measure/paint pass shares this origin across every text
	// fragment. Refresh it on the next pass, including after scrolling/resizing.
	const top = el.getBoundingClientRect().top;
	const scrollTop = el.scrollTop;
	return {
		scrollTop,
		scrollHeight: el.scrollHeight,
		clientHeight: el.clientHeight,
		toContentY: (clientTop) => clientTop - top + scrollTop,
	};
}

/** Text-line boxes of an element/range, in scroll-content coordinates. */
function lineBoxes(rects: DOMRectList, toContentY: (y: number) => number) {
	const lines: UnitLineBox[] = [];
	for (const rect of Array.from(rects)) {
		if (rect.width < 1 || rect.height < 1) continue;
		lines.push({ top: toContentY(rect.top), height: rect.height });
	}
	return lines.sort((a, b) => a.top - b.top);
}

/**
 * Slim word-weighted reading-position bar (#2607). Sticks to the top of its
 * scroll container and fills as counted words pass the reading anchor.
 * Positions are measured once per layout shift (resize, content or font
 * change, async note load) — scroll events only redo the anchor math, so
 * no layout reads run on the scroll path.
 */
export function ReadingProgress({
	units,
	scroller,
	scope,
	content,
	unitSelector,
	excludeFootnotes = false,
	stickyTop = "0px",
	className,
}: ReadingProgressProps) {
	const trackRef = useRef<HTMLDivElement>(null);
	const fillRef = useRef<HTMLDivElement>(null);
	const barRef = useRef<HTMLDivElement>(null);

	const locateScroller = useCallback((): Element | null => {
		const host = trackRef.current;
		if (!host || !scroller) return null;
		return host.closest(scroller);
	}, [scroller]);

	const locateContent = useCallback((): Element | null => {
		const host = trackRef.current;
		if (!host) return null;
		const scrollerEl = locateScroller();
		const scopeEl = scope ? host.closest(scope) : scrollerEl;
		if (scopeEl) {
			return scopeEl.matches(content)
				? scopeEl
				: scopeEl.querySelector(content);
		}
		if (document.documentElement.matches(content))
			return document.documentElement;
		return document.querySelector(content);
	}, [content, scope, locateScroller]);

	useEffect(() => {
		const track = trackRef.current;
		const bar = barRef.current;
		if (!track || !bar || units.length === 0) return;
		const scrollerEl = locateScroller();
		const contentEl = locateContent();
		if (!contentEl) return;

		const geometry = () =>
			scrollerEl ? elementGeometry(scrollerEl) : documentGeometry();

		let positioned: PositionedUnit[] = [];
		/** Content-root top from the last measure — a cheap drift detector. */
		let measuredTop = Number.NaN;
		/**
		 * Content scroll height from the last measure — the drift signal
		 * when the content root IS the scroller, whose own top is the
		 * scroll position rather than a layout coordinate.
		 */
		let measuredScrollHeight = Number.NaN;
		let measuredWidth = Number.NaN;
		let measuredHeight = Number.NaN;
		let frame = 0;
		let startFrame = 0;
		let disposed = false;
		let started = false;
		let observer: ResizeObserver | null = null;

		const measure = () => {
			// Detached display:none trees (the SEO chapter while the book is
			// open, inactive commentary panes, unopened flipbook leaves) have
			// no meaningful line geometry. Measuring every unit there only
			// multiplies forced-layout work; the resize observer remeasures
			// when the content enters the rendering tree. jsdom does not
			// implement checkVisibility, so tests fall back to measuring.
			if (
				typeof contentEl.checkVisibility === "function" &&
				!contentEl.checkVisibility()
			) {
				positioned = [];
				measuredTop = Number.NaN;
				measuredScrollHeight = Number.NaN;
				measuredWidth = Number.NaN;
				measuredHeight = Number.NaN;
				return;
			}
			const geo = geometry();
			measuredScrollHeight = geo.scrollHeight;
			const contentRect = contentEl.getBoundingClientRect();
			measuredWidth = contentRect.width;
			measuredHeight = contentRect.height;
			// A content root identical to the scroller anchors at its own
			// origin; reading its rect would yield scrollTop, and the drift
			// detector below keys on scrollHeight for that configuration.
			measuredTop =
				contentEl === scrollerEl
					? 0
					: geo.toContentY(contentRect.top);
			const geos: {
				top: number;
				bottom: number;
				lines: UnitLineBox[];
				wordCount: number;
			}[] = [];
			if (unitSelector) {
				bar.dataset.positioning = "keyed";
				for (const unit of units) {
					const [k1, k2] = (unit.key ?? "").split(":");
					const selector = unitSelector
						.replace(/\{key\}/g, unit.key ?? "")
						.replace(/\{k1\}/g, k1 ?? "")
						.replace(/\{k2\}/g, k2 ?? "");
					const el = contentEl.querySelector(selector);
					if (!el) {
						geos.push({
							top: measuredTop,
							bottom: measuredTop,
							lines: [],
							wordCount: unit.wordCount,
						});
						continue;
					}
					const range = document.createRange();
					range.selectNodeContents(el);
					const rect = el.getBoundingClientRect();
					geos.push({
						top: geo.toContentY(rect.top),
						bottom: geo.toContentY(rect.bottom),
						lines: lineBoxes(range.getClientRects(), geo.toContentY),
						wordCount: unit.wordCount,
					});
				}
			} else {
				const segments = readableDomSegments(contentEl, excludeFootnotes);
				bar.dataset.positioning =
					segments.length === units.length ? "blocks" : "fallback";
				if (segments.length === units.length) {
					for (let i = 0; i < segments.length; i += 1) {
						const segment = segments[i];
						const range = document.createRange();
						range.setStartBefore(segment[0]);
						range.setEndAfter(segment[segment.length - 1]);
						const rect = range.getBoundingClientRect();
						geos.push({
							top: geo.toContentY(rect.top),
							bottom: geo.toContentY(rect.bottom),
							lines: lineBoxes(range.getClientRects(), geo.toContentY),
							wordCount: units[i].wordCount,
						});
					}
				} else {
					// DOM segmentation diverged from the stored block rows (e.g.
					// sanitization dropped a whole block): fall back to honest
					// position progress over the counted content element itself —
					// still scoped to the counted text, never to page chrome.
					const first = segments[0]?.[0];
					const lastSegment = segments[segments.length - 1];
					const last = lastSegment?.[lastSegment.length - 1];
					const range = document.createRange();
					if (first && last) {
						range.setStartBefore(first);
						range.setEndAfter(last);
					} else {
						range.selectNodeContents(contentEl);
					}
					const rect = range.getBoundingClientRect();
					positioned = [
						{
							wordsBefore: 0,
							wordCount: totalWords,
							top: geo.toContentY(rect.top),
							bottom: geo.toContentY(rect.bottom),
							lines: lineBoxes(range.getClientRects(), geo.toContentY),
						},
					];
					return;
				}
			}
			positioned = positionUnits(geos);
		};

		const totalWords = units.reduce((sum, u) => sum + u.wordCount, 0);

		const paint = () => {
			frame = 0;
			if (!fillRef.current || !barRef.current) return;
			if (positioned.length === 0) {
				fillRef.current.style.transform = "scaleX(0)";
				barRef.current.setAttribute("aria-valuenow", "0");
				return;
			}
			const geo = geometry();
			// Layout drift above the content (late images, font swap,
			// header growth) invalidates the cached axis silently. When
			// the content root is the scroller itself there is no content
			// above to drift — inner growth (async notes, late images)
			// shows up as scrollHeight instead, so plain scrolling never
			// triggers a remeasure.
			const drifted =
				contentEl === scrollerEl
					? Math.abs(geo.scrollHeight - measuredScrollHeight) > 0.5
					: Math.abs(
							geo.toContentY(contentEl.getBoundingClientRect().top) -
								measuredTop,
						) > 0.5;
			if (drifted) measure();
			// The anchor sweeps the *counted content* extent — nav/perushim
			// sections below the text can not hold the bar short of 100%, and
			// reaching the last counted unit completes it even when more
			// scrollable page remains.
			const contentTop = positioned[0]?.top ?? measuredTop;
			const contentBottom =
				positioned[positioned.length - 1]?.bottom ?? measuredTop;
			// Article footnotes are the bounded case this exception exists for
			// (#3876): generic readers keep their historical whole-scroller
			// mapping, while calc-v2 article prose pins completion at its own end.
			const anchor = readingAnchor(
				geo.scrollTop,
				geo.scrollHeight,
				geo.clientHeight,
				contentTop,
				contentBottom,
				excludeFootnotes
					? Math.max(contentBottom - geo.clientHeight, 0)
					: undefined,
			);
			const fraction = progressFraction(anchor, positioned, totalWords);
			const percent = Math.round(fraction * 1000) / 10;
			fillRef.current.style.transform = `scaleX(${percent / 100})`;
			barRef.current.setAttribute("aria-valuenow", String(percent));
		};

		const requestPaint = () => {
			if (frame === 0) frame = requestAnimationFrame(paint);
		};

		const scrollTarget: HTMLElement | Document = scrollerEl
			? (scrollerEl as HTMLElement)
			: document;
		const onResize = () => {
			if (disposed) return;
			measure();
			paint();
		};

		const start = () => {
			startFrame = 0;
			if (disposed || started) return;
			started = true;
			measure();
			paint();

			scrollTarget.addEventListener("scroll", requestPaint, {
				passive: true,
			});
			window.addEventListener("resize", onResize);
			// ResizeObserver always reports the initial observation. That entry
			// carries no new information immediately after a visible measure() with
			// the same size, so skip only that redundant acknowledgement. Hidden
			// content has no measurement; its first delivered entry may be the
			// reveal itself and must be measured rather than discarded.
			let skipInitialObservation = Number.isFinite(measuredWidth);
			const onObservedResize = (entries: ResizeObserverEntry[]) => {
				if (disposed) return;
				if (skipInitialObservation) {
					skipInitialObservation = false;
					const unchanged = entries.some((entry) => {
						const borderBox = entry.borderBoxSize?.[0];
						const width = borderBox?.inlineSize ?? entry.contentRect.width;
						const height = borderBox?.blockSize ?? entry.contentRect.height;
						return (
							Math.abs(width - measuredWidth) <= 0.5 &&
							Math.abs(height - measuredHeight) <= 0.5
						);
					});
					if (unchanged) return;
				}
				onResize();
			};
			observer = new ResizeObserver(onObservedResize);
			observer.observe(contentEl);
		};

		// Late-loading webfonts rewrap lines and move every line box. Attach
		// before the deferred startup frames so an already-settled font set is
		// handled without a duplicate measurement: the initial pass below uses
		// those final fonts, while a later resolution requires a remeasure.
		const onFontsReady = () => {
			if (disposed || !started) return;
			onResize();
		};
		document.fonts?.ready.then(onFontsReady).catch(() => {});

		// Reading position is decorative. Wait for one painted frame before
		// walking every text fragment so this noncritical measurement cannot
		// hold back the first visible content of a heavy reader page.
		startFrame = requestAnimationFrame(() => {
			startFrame = requestAnimationFrame(start);
		});

		return () => {
			disposed = true;
			if (frame !== 0) cancelAnimationFrame(frame);
			if (startFrame !== 0) cancelAnimationFrame(startFrame);
			scrollTarget.removeEventListener("scroll", requestPaint);
			window.removeEventListener("resize", onResize);
			observer?.disconnect();
		};
	}, [units, unitSelector, excludeFootnotes, locateScroller, locateContent]);

	if (units.length === 0) return null;

	return (
		<div
			ref={trackRef}
			className={`${styles.track} ${className ?? ""}`}
			style={{ top: stickyTop }}
		>
			<div
				ref={barRef}
				className={styles.bar}
				role="progressbar"
				aria-label={READING_PROGRESS_LABEL}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={0}
			>
				<div ref={fillRef} className={styles.fill} />
			</div>
		</div>
	);
}

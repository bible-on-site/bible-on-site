"use client";

import { type RefObject, useEffect, useSyncExternalStore } from "react";
import {
	getSeferScrollSyncServerSnapshot,
	getSeferScrollSyncSnapshot,
	subscribeSeferScrollSync,
} from "@/lib/sefer-scroll-sync-settings";
import {
	consumeExplicitPasukJump,
	findOpenPerushPanel,
	OPEN_PERUSH_ATTR,
	PERUSH_PASUK_ATTR,
	SEFER_COMMENTARY_SCROLL_ATTR,
	SEFER_PASUK_ATTR,
	SEFER_SCRIPTURE_SCROLL_ATTR,
} from "./sefer-pasuk-navigation";

/**
 * Continuous pasuk alignment between the two facing Sefer panes (#3889).
 *
 * The engine deliberately works only inside the two scroll containers of one
 * canonical perek. It never asks the flipbook to turn, writes no URL/history
 * state, and re-measures positions on every scroll frame so commentary
 * switches, asynchronous note loading and resizing do not leave stale geometry
 * behind.
 */

/** Both panes use the same small reading line below their top edge. */
export const SEFER_SCROLL_SYNC_ANCHOR_OFFSET = 16;
const SCROLL_WRITE_TOLERANCE_PX = 0.5;

type PaneSide = "scripture" | "commentary";

export interface SeferScrollPanes {
	scripture: HTMLElement;
	commentary: HTMLElement;
}

const TARGET_ATTR: Record<PaneSide, string> = {
	scripture: SEFER_PASUK_ATTR,
	commentary: PERUSH_PASUK_ATTR,
};

const OTHER_SIDE: Record<PaneSide, PaneSide> = {
	scripture: "commentary",
	commentary: "scripture",
};

function pasukNumber(element: Element, attr: string): number | null {
	const value = Number(element.getAttribute(attr));
	return Number.isInteger(value) && value > 0 ? value : null;
}

interface PasukElementEntry {
	element: Element;
	pasuk: number;
}

function pasukElementEntries(
	container: HTMLElement,
	attr: string,
): PasukElementEntry[] {
	return [...container.querySelectorAll(`[${attr}]`)]
		.map((element) => ({ element, pasuk: pasukNumber(element, attr) }))
		.filter((entry): entry is PasukElementEntry =>
			Number.isInteger(entry.pasuk),
		);
}

/**
 * Pasuk whose start has reached the reading line. Pasuk elements are inline
 * and can span several lines, so their top edge — not their bottom — is the
 * stable canonical position in both directions.
 */
export function pasukAtScrollAnchor(
	container: HTMLElement,
	attr: string,
	elements = pasukElementEntries(container, attr),
): number | null {
	const containerRect = container.getBoundingClientRect();
	const anchor = containerRect.top + SEFER_SCROLL_SYNC_ANCHOR_OFFSET;
	const maxScrollTop = Math.max(
		0,
		container.scrollHeight - container.clientHeight,
	);
	const atBottom =
		maxScrollTop > 0 &&
		container.scrollTop >= maxScrollTop - SCROLL_WRITE_TOLERANCE_PX;
	// Pasuk tops are monotone in reading order. Measure only the O(log n)
	// binary-search path on ordinary scroll frames instead of forcing layout
	// work for every pasuk in the chapter.
	let low = 0;
	let high = elements.length - 1;
	let currentIndex = -1;
	while (low <= high) {
		const middle = Math.floor((low + high) / 2);
		const rect = elements[middle].element.getBoundingClientRect();
		// A scrollTop write can round to a whole CSS pixel even when the
		// target's layout position is fractional.
		if (rect.top <= anchor + SCROLL_WRITE_TOLERANCE_PX) {
			currentIndex = middle;
			low = middle + 1;
		} else {
			high = middle - 1;
		}
	}
	const current = currentIndex >= 0 ? elements[currentIndex].pasuk : null;
	let deepestVisible: number | null = null;
	if (atBottom) {
		for (let index = elements.length - 1; index >= 0; index--) {
			const { element, pasuk } = elements[index];
			const rect = element.getBoundingClientRect();
			if (rect.bottom <= containerRect.top) break;
			if (rect.top < containerRect.bottom) {
				deepestVisible = pasuk;
				break;
			}
		}
	}
	// A clamped bottom can leave the closing pesukim below the reading line
	// even though they are the deepest content the reader can reach. Once the
	// scrollable pane exhausts its range, let the deepest visible pasuk speak
	// for that position; ordinary positions still use the stable top edge.
	return atBottom ? (deepestVisible ?? current) : current;
}

/**
 * Aligns a target's top edge with the reading line, clamped to the scrollable
 * range. Returns the written scrollTop, or null when the target already sits
 * there (important because a no-op write emits no scroll event to suppress).
 */
export function alignElementToScrollAnchor(
	container: HTMLElement,
	target: Element,
): number | null {
	const containerRect = container.getBoundingClientRect();
	const targetRect = target.getBoundingClientRect();
	const maxScrollTop = Math.max(
		0,
		container.scrollHeight - container.clientHeight,
	);
	const next = Math.min(
		Math.max(
			container.scrollTop +
				targetRect.top -
				containerRect.top -
				SEFER_SCROLL_SYNC_ANCHOR_OFFSET,
			0,
		),
		maxScrollTop,
	);
	if (Math.abs(next - container.scrollTop) <= SCROLL_WRITE_TOLERANCE_PX)
		return null;
	container.scrollTop = next;
	return next;
}

function commentaryPaneIsOpen(commentary: HTMLElement): boolean {
	const panel = commentary.closest(`[${OPEN_PERUSH_ATTR}]`);
	return panel?.hasAttribute("inert") === false;
}

/**
 * The mounted scroll containers of one canonical perek, regardless of the
 * active side-panel tab. The containers stay mounted while מאמרים is active;
 * `createSeferScrollSync` checks the live inert state before every alignment
 * instead of relying on the moment its listeners were attached.
 */
function findSeferScrollContainers(
	perekId: number,
	root: ParentNode,
): SeferScrollPanes | null {
	const scripture = root.querySelector<HTMLElement>(
		`[data-sefer-perek="${perekId}"] [${SEFER_SCRIPTURE_SCROLL_ATTR}]`,
	);
	const commentary = findOpenPerushPanel(
		perekId,
		root,
	)?.querySelector<HTMLElement>(`[${SEFER_COMMENTARY_SCROLL_ATTR}]`);
	if (!scripture || !commentary) return null;
	return { scripture, commentary };
}

/** The two scroll containers of one canonical perek inside `root`. */
export function findSeferScrollPanes(
	perekId: number,
	root: ParentNode = document,
): SeferScrollPanes | null {
	const panes = findSeferScrollContainers(perekId, root);
	// The perush tabpanel stays mounted while the reader is in מאמרים. An
	// inert panel is not an open commentary and must not participate.
	if (!panes || !commentaryPaneIsOpen(panes.commentary)) return null;
	return panes;
}

type AnimationFrameWindow = Pick<
	Window,
	"requestAnimationFrame" | "cancelAnimationFrame"
>;

/**
 * Attaches bidirectional synchronization until the returned cleanup runs.
 *
 * Scroll events cannot tell user scrolling apart from programmatic writes.
 * Every sync write records its final scrollTop; the matching scroll event is
 * consumed exactly once. A different position means a real user interruption
 * and is processed normally. Alignment is reasserted on every user scroll —
 * not only on pasuk changes — so after a sparse commentary gap the reader can
 * scroll the still-visible group and pull the perek back without oscillation.
 */
export function createSeferScrollSync(
	panes: SeferScrollPanes,
	win: AnimationFrameWindow = window,
): () => void {
	const expectedScrollTop = new Map<PaneSide, number>();
	let writingSide: PaneSide | null = null;
	let pendingSource: PaneSide | null = null;
	let frame: number | null = null;
	let mutationReleaseFrame: number | null = null;
	let commentaryLayoutMuted = false;
	let destroyed = false;
	// Pane identity keys the cache: a perek turn attaches a fresh sync closure,
	// while commentary child-list mutations invalidate their own entry below.
	const pasukElementsBySide = new Map<PaneSide, PasukElementEntry[]>();
	const pasukTargetsBySide = new Map<PaneSide, Map<number, Element>>();
	const pasukElements = (side: PaneSide) => {
		const cached = pasukElementsBySide.get(side);
		if (cached) return cached;
		const entries = pasukElementEntries(panes[side], TARGET_ATTR[side]);
		pasukElementsBySide.set(side, entries);
		return entries;
	};
	const pasukTarget = (side: PaneSide, pasuk: number) => {
		let targets = pasukTargetsBySide.get(side);
		if (!targets) {
			targets = new Map();
			for (const { element, pasuk: elementPasuk } of pasukElements(side)) {
				if (!targets.has(elementPasuk)) targets.set(elementPasuk, element);
			}
			pasukTargetsBySide.set(side, targets);
		}
		return targets.get(pasuk) ?? null;
	};

	const alignFrom = (source: PaneSide) => {
		if (!commentaryPaneIsOpen(panes.commentary)) return;
		const pasuk = pasukAtScrollAnchor(
			panes[source],
			TARGET_ATTR[source],
			pasukElements(source),
		);
		if (pasuk == null) return;
		const targetSide = OTHER_SIDE[source];
		const target = pasukTarget(targetSide, pasuk);
		// Sparse commentary deliberately stays put on pesukim it does not cover.
		if (!target) return;
		writingSide = targetSide;
		let written: number | null = null;
		try {
			written = alignElementToScrollAnchor(panes[targetSide], target);
		} finally {
			writingSide = null;
		}
		if (written != null) expectedScrollTop.set(targetSide, written);
	};

	const releaseCommentaryMutation = () => {
		mutationReleaseFrame = null;
		commentaryLayoutMuted = false;
	};

	const flush = () => {
		frame = null;
		const source = pendingSource;
		pendingSource = null;
		if (!destroyed && source) alignFrom(source);
		// Clamp scroll events from a DOM shortening can arrive with the layout
		// pass after this alignment. Keep commentary input muted through one more
		// frame, then hand control back to the reader.
		if (commentaryLayoutMuted && mutationReleaseFrame == null) {
			mutationReleaseFrame = win.requestAnimationFrame(
				releaseCommentaryMutation,
			);
		}
	};

	const noteScriptureMutation = () => {
		// First-paint static pesukim are replaced wholesale when interactive
		// pasuk controls mount. Cached detached elements would otherwise keep
		// measuring at the viewport origin and select the wrong pasuk.
		pasukElementsBySide.delete("scripture");
		pasukTargetsBySide.delete("scripture");
	};

	const noteCommentaryMutation = () => {
		pasukElementsBySide.delete("commentary");
		pasukTargetsBySide.delete("commentary");
		commentaryLayoutMuted = true;
		if (mutationReleaseFrame != null) {
			win.cancelAnimationFrame(mutationReleaseFrame);
			mutationReleaseFrame = null;
		}
		// Selection/filter changes rewrite the commentary under its current
		// scroll position. Scripture is the stable source during that layout
		// change; the resulting clamp is not reader input.
		pendingSource = "scripture";
		if (frame == null) frame = win.requestAnimationFrame(flush);
	};

	const schedule = (source: PaneSide) => {
		if (destroyed || writingSide === source) return;
		if (!commentaryPaneIsOpen(panes.commentary)) return;
		if (source === "commentary" && commentaryLayoutMuted) return;
		// Explicit pasuk navigation is a deliberate destination, not continuous
		// reader input. In particular a clamped jump near the end of a perek must
		// not feed back into the source pane and displace the clicked note.
		if (consumeExplicitPasukJump(panes[source])) {
			expectedScrollTop.delete(source);
			return;
		}
		const expected = expectedScrollTop.get(source);
		if (expected != null) {
			expectedScrollTop.delete(source);
			if (
				Math.abs(panes[source].scrollTop - expected) <=
				SCROLL_WRITE_TOLERANCE_PX
			)
				return;
		}
		pendingSource = source;
		if (frame != null) return;
		frame = win.requestAnimationFrame(flush);
	};

	const onScriptureScroll = () => schedule("scripture");
	const onCommentaryScroll = () => schedule("commentary");
	const scriptureObserver = new MutationObserver(noteScriptureMutation);
	scriptureObserver.observe(panes.scripture, {
		childList: true,
		subtree: true,
	});
	const commentaryObserver = new MutationObserver(noteCommentaryMutation);
	commentaryObserver.observe(panes.commentary, {
		childList: true,
		subtree: true,
	});
	panes.scripture.addEventListener("scroll", onScriptureScroll, {
		passive: true,
	});
	panes.commentary.addEventListener("scroll", onCommentaryScroll, {
		passive: true,
	});
	return () => {
		destroyed = true;
		scriptureObserver.disconnect();
		commentaryObserver.disconnect();
		panes.scripture.removeEventListener("scroll", onScriptureScroll);
		panes.commentary.removeEventListener("scroll", onCommentaryScroll);
		if (frame != null) win.cancelAnimationFrame(frame);
		if (mutationReleaseFrame != null)
			win.cancelAnimationFrame(mutationReleaseFrame);
	};
}

/**
 * Mounted inside the Sefer reader so only this null-rendering child — not the
 * expensive book tree — re-renders when the preference changes. FlipBook
 * mounts its pages after the first commit, so the effect observes root until
 * both containers exist; afterwards the engine queries targets and the live
 * inert state lazily, so opening commentary needs no publication round-trip
 * before the very first synchronized scroll.
 */
export function SeferScrollSync({
	rootRef,
	perekId,
	isVisible,
}: {
	rootRef: RefObject<HTMLElement | null>;
	perekId?: number;
	isVisible: boolean;
}) {
	const settings = useSyncExternalStore(
		subscribeSeferScrollSync,
		getSeferScrollSyncSnapshot,
		getSeferScrollSyncServerSnapshot,
	);
	useEffect(() => {
		if (!settings.enabled || !isVisible || perekId == null) return;
		const root = rootRef.current;
		if (!root) return;
		let cleanup: (() => void) | undefined;
		let observer: MutationObserver | undefined;
		const attach = () => {
			if (cleanup) return;
			const panes = findSeferScrollContainers(perekId, root);
			if (!panes) return;
			cleanup = createSeferScrollSync(panes);
			observer?.disconnect();
		};
		attach();
		if (!cleanup) {
			observer = new MutationObserver(attach);
			observer.observe(root, { childList: true, subtree: true });
		}
		return () => {
			observer?.disconnect();
			cleanup?.();
		};
	}, [settings.enabled, isVisible, perekId, rootRef]);
	return null;
}

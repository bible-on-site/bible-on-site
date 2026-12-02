"use client";

import Image from "next/image";
import Link from "next/link";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import type { TanahpediaPreviewData } from "@/lib/tanahpedia/preview-types";
import { TanahpediaPreviewMiniMap } from "./TanahpediaPreviewMiniMap";
import {
	TANAHPEDIA_LINK_DISABLED_ATTR,
	TANAHPEDIA_LINKS_APPLIED_EVENT,
} from "@/lib/tanahpedia/link-preferences";
import {
	anchorFullyClipped,
	computePreviewPosition,
	entityPreviewLink,
	entityPreviewPointerEnabled,
	nextFocusableAfter,
	preferredPreviewSide,
	previewFocusableElements,
	previewSnippetChildren,
	previewUniqueNameFromHref,
} from "./tanahpedia-entry-preview";
import styles from "./tanahpedia-entry-preview.module.css";

interface OpenPreview {
	anchor: HTMLAnchorElement;
	data: TanahpediaPreviewData;
}

const previewCache = new Map<string, TanahpediaPreviewData | null>();

async function fetchPreview(
	uniqueName: string,
): Promise<TanahpediaPreviewData | null> {
	if (previewCache.has(uniqueName)) return previewCache.get(uniqueName) ?? null;
	try {
		const res = await fetch(
			`/api/tanahpedia/preview/${encodeURIComponent(uniqueName)}`,
		);
		// Failures are not cached: a transient error must not disable the
		// preview for the rest of the session - the next hover retries.
		if (!res.ok) return null;
		const data: TanahpediaPreviewData = await res.json();
		// A degraded payload is useful now but must not become the session-wide
		// cache entry: the next hover can recover the media/facts that failed.
		if (!data.enrichmentIncomplete) previewCache.set(uniqueName, data);
		return data;
	} catch (error) {
		console.warn("Tanahpedia preview fetch failed", { uniqueName, error });
		return null;
	}
}

const TOOLTIP_ID = "tanahpedia-entry-preview";
// Grace period long enough for the pointer to cross the anchor-popover gap.
const HIDE_DELAY_MS = 200;


function PreviewImageAttribution({
	image,
}: {
	image: NonNullable<TanahpediaPreviewData["image"]>;
}) {
	const source = image.sourceName ? (
		image.sourceUrl ? (
			<a href={image.sourceUrl} target="_blank" rel="noopener noreferrer">
				{image.sourceName}
			</a>
		) : (
			image.sourceName
		)
	) : image.sourceUrl ? (
		<a href={image.sourceUrl} target="_blank" rel="noopener noreferrer">
			פריט המקור
		</a>
	) : null;
	const license = image.isPublicDomain ? (
		"נחלת הכלל"
	) : image.licenseName ? (
		image.licenseUrl ? (
			<a href={image.licenseUrl} target="_blank" rel="noopener noreferrer">
				{image.licenseName}
			</a>
		) : (
			image.licenseName
		)
	) : image.licenseUrl ? (
		<a href={image.licenseUrl} target="_blank" rel="noopener noreferrer">
			קישור לרישיון
		</a>
	) : null;
	const rows = [
		image.creator ? { label: "יוצר/צלם", value: image.creator } : null,
		source ? { label: "מקור", value: source } : null,
		license ? { label: "רישיון", value: license } : null,
		image.modifications ? { label: "שינויים", value: image.modifications } : null,
	].filter((row) => row !== null);
	if (rows.length === 0) return null;
	return (
		<details className={styles.previewImageInfo}>
			<summary aria-label="פרטי התמונה והקרדיט">ⓘ</summary>
			<dl>
				{rows.map((row) => (
					<div key={row.label} className={styles.previewImageInfoRow}>
						<dt>{row.label}</dt>
						<dd>{row.value}</dd>
					</div>
				))}
			</dl>
		</details>
	);
}

/**
 * Wikipedia-style entity preview (#3712): one document-level delegate for
 * every entity link - React-rendered `TanahpediaLink` anchors (marked
 * `data-tanahpedia-entry`) and pipeline-injected `a.tanahpedia-mention`
 * anchors inside stored commentary HTML. The preview opens on hover and on
 * keyboard focus, is anchored beside the link with no layout shift, and
 * dismisses on Escape, pointer leave or blur. On touch-primary devices the
 * whole delegate stays silent so a tap still navigates.
 */
export function TanahpediaEntryPreview() {
	const [open, setOpen] = useState<OpenPreview | null>(null);
	const [position, setPosition] = useState<{
		x: number;
		y: number;
		scrollable: boolean;
	} | null>(null);
	const popoverRef = useRef<HTMLDivElement>(null);
	const activeAnchor = useRef<HTMLAnchorElement | null>(null);
	// True while the pointer rests on the active anchor or inside the popover.
	const pointerInside = useRef(false);
	const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	// Escape restores focus to the trigger without treating that restoration as
	// a new keyboard request to reopen the preview.
	const suppressFocusOpen = useRef<HTMLAnchorElement | null>(null);

	const clearHideTimer = useCallback(() => {
		if (hideTimer.current) {
			clearTimeout(hideTimer.current);
			hideTimer.current = null;
		}
	}, []);

	const close = useCallback(() => {
		activeAnchor.current = null;
		pointerInside.current = false;
		setOpen(null);
	}, []);

	const scheduleHide = useCallback(() => {
		clearHideTimer();
		hideTimer.current = setTimeout(() => {
			activeAnchor.current = null;
			setOpen(null);
		}, HIDE_DELAY_MS);
	}, [clearHideTimer]);

	// Re-anchor the mounted popover to its anchor's current rect.
	const place = useCallback((anchor: HTMLAnchorElement) => {
		const popover = popoverRef.current;
		if (!popover) return;
		if (anchorFullyClipped(anchor)) {
			// Scrolled behind a clipping container: hide without losing the
			// anchor so scrolling back re-anchors the same preview.
			setPosition(null);
			return;
		}
		const rect = anchor.getBoundingClientRect();
		const viewport = { width: window.innerWidth, height: window.innerHeight };
		const side = preferredPreviewSide(rect, viewport);
		// Cap before measuring: rich media can make the natural card taller than
		// either side. The capped card scrolls on its roomier side instead of
		// clamping back over the link that opened it.
		popover.style.maxHeight = `${side.maxHeight}px`;
		setPosition({
			...computePreviewPosition(
				rect,
				{ width: popover.offsetWidth, height: popover.offsetHeight },
				viewport,
				{ preferredSide: side.side },
			),
			scrollable: popover.scrollHeight > popover.clientHeight + 1,
		});
	}, []);

	const show = useCallback(
		(anchor: HTMLAnchorElement) => {
			if (!entityPreviewPointerEnabled(window)) return;
			clearHideTimer();
			if (activeAnchor.current === anchor) return;
			activeAnchor.current = anchor;
			// Hover state belongs to the previous anchor; the pointer
			// handler re-marks it when the switch came from a pointer.
			pointerInside.current = false;
			setOpen(null);
			const uniqueName = previewUniqueNameFromHref(anchor.href);
			if (!uniqueName) {
				activeAnchor.current = null;
				return;
			}
			fetchPreview(uniqueName).then((data) => {
				if (activeAnchor.current !== anchor) return;
				if (data) {
					setOpen({ anchor, data });
				} else {
					// A failed fetch shows nothing: release the anchor so the
					// next hover refetches instead of early-returning on the
					// same-anchor guard.
					activeAnchor.current = null;
				}
			});
		},
		[clearHideTimer],
	);

	useEffect(() => {
		const insidePopover = (node: EventTarget | null) =>
			node instanceof Node && (popoverRef.current?.contains(node) ?? false);
		const previewFocused = () => {
			const activeElement = document.activeElement;
			return (
				(activeAnchor.current != null &&
					activeElement === activeAnchor.current) ||
				insidePopover(activeElement)
			);
		};

		const onPointerOver = (e: MouseEvent) => {
			if (insidePopover(e.target)) {
				pointerInside.current = true;
				clearHideTimer();
				return;
			}
			const anchor = entityPreviewLink(e.target);
			if (!anchor) return;
			show(anchor);
			pointerInside.current = anchor === activeAnchor.current;
		};
		const onPointerOut = (e: MouseEvent) => {
			const to = e.relatedTarget;
			if (insidePopover(e.target)) {
				// Moving within the popover ignores; leaving it ends the hover.
				if (insidePopover(to)) return;
				pointerInside.current = false;
				if (!previewFocused()) scheduleHide();
				return;
			}
			const anchor = entityPreviewLink(e.target);
			if (!anchor || anchor !== activeAnchor.current) return;
			if (to instanceof Node && (anchor.contains(to) || insidePopover(to))) {
				return;
			}
			pointerInside.current = false;
			// A focused anchor keeps its preview after the pointer leaves.
			if (!previewFocused()) scheduleHide();
		};
		const onFocusIn = (e: FocusEvent) => {
			if (insidePopover(e.target)) {
				clearHideTimer();
				return;
			}
			const anchor = entityPreviewLink(e.target);
			if (!anchor) return;
			if (suppressFocusOpen.current === anchor) {
				suppressFocusOpen.current = null;
				return;
			}
			show(anchor);
		};
		const onFocusOut = (e: FocusEvent) => {
			if (insidePopover(e.target)) {
				if (insidePopover(e.relatedTarget)) return;
				if (
					e.relatedTarget !== activeAnchor.current &&
					!pointerInside.current
				) {
					scheduleHide();
				}
				return;
			}
			const anchor = entityPreviewLink(e.target);
			if (!anchor || anchor !== activeAnchor.current) return;
			// Keyboard focus may move from the trigger into the portalled card;
			// that is continuation, not dismissal.
			if (insidePopover(e.relatedTarget)) return;
			// A hovered anchor keeps its preview after losing focus.
			if (!pointerInside.current) scheduleHide();
		};
		const onKeyDown = (e: KeyboardEvent) => {
			const anchor = activeAnchor.current;
			if (!anchor) return;
			if (e.key === "Escape") {
				const focusWasInside = insidePopover(e.target);
				close();
				if (focusWasInside) {
					suppressFocusOpen.current = anchor;
					anchor.focus();
					queueMicrotask(() => {
						if (suppressFocusOpen.current === anchor) {
							suppressFocusOpen.current = null;
						}
					});
				}
				return;
			}
			if (e.key !== "Tab") return;
			const popover = popoverRef.current;
			if (!popover) return;
			const focusable = previewFocusableElements(popover);
			if (focusable.length === 0) return;
			const first = focusable[0];
			const last = focusable[focusable.length - 1];
			const activeElement = document.activeElement;
			if (activeElement === anchor && !e.shiftKey) {
				// The portal lives at the end of body, so native Tab order cannot
				// discover the card next. Make the hover-card sequence explicit:
				// trigger → card controls → the content that followed the trigger.
				e.preventDefault();
				first.focus();
				return;
			}
			if (!insidePopover(activeElement)) return;
			if (e.shiftKey && activeElement === first) {
				e.preventDefault();
				anchor.focus();
				return;
			}
			if (!e.shiftKey && activeElement === last) {
				const next = nextFocusableAfter(anchor, popover);
				if (!next) return;
				e.preventDefault();
				next.focus();
			}
		};
		const onClick = (e: MouseEvent) => {
			const popoverNavigation =
				e.target instanceof Element &&
				insidePopover(e.target) &&
				e.target.closest("a") != null;
			if (entityPreviewLink(e.target) || popoverNavigation) close();
		};
		const onScrollOrResize = (event?: Event) => {
			// The card itself scrolls tall rich content; that internal scroll is
			// not the reader scrolling away and must not dismiss it.
			if (event?.target && insidePopover(event.target)) return;
			const anchor = activeAnchor.current;
			// Scrolling may be the browser bringing a freshly focused anchor
			// into view: a focused preview re-anchors rather than closing.
			if (anchor && previewFocused()) {
				place(anchor);
				return;
			}
			close();
		};
		// Density preference/content updates can unlink or remove the active
		// anchor. A tooltip must never survive the visible link it describes.
		const onLinksApplied = () => {
			const anchor = activeAnchor.current;
			if (
				anchor &&
				(!anchor.isConnected ||
					anchor.hasAttribute(TANAHPEDIA_LINK_DISABLED_ATTR))
			)
				close();
		};

		document.addEventListener("mouseover", onPointerOver);
		document.addEventListener("mouseout", onPointerOut);
		document.addEventListener("focusin", onFocusIn);
		document.addEventListener("focusout", onFocusOut);
		document.addEventListener("keydown", onKeyDown);
		document.addEventListener("click", onClick);
		document.addEventListener("scroll", onScrollOrResize, true);
		document.addEventListener(TANAHPEDIA_LINKS_APPLIED_EVENT, onLinksApplied);
		window.addEventListener("resize", onScrollOrResize);
		// Listeners attach only after hydration: an entity anchor that holds
		// focus already was focused before they existed and never fires
		// focusin for them - pick it up once here.
		const alreadyFocused = entityPreviewLink(document.activeElement);
		if (alreadyFocused) show(alreadyFocused);
		return () => {
			document.removeEventListener("mouseover", onPointerOver);
			document.removeEventListener("mouseout", onPointerOut);
			document.removeEventListener("focusin", onFocusIn);
			document.removeEventListener("focusout", onFocusOut);
			document.removeEventListener("keydown", onKeyDown);
			document.removeEventListener("click", onClick);
			document.removeEventListener("scroll", onScrollOrResize, true);
			document.removeEventListener(
				TANAHPEDIA_LINKS_APPLIED_EVENT,
				onLinksApplied,
			);
			window.removeEventListener("resize", onScrollOrResize);
		};
	}, [show, scheduleHide, clearHideTimer, close, place]);

	useEffect(
		() => () => {
			if (hideTimer.current) clearTimeout(hideTimer.current);
		},
		[],
	);

	// Measure and place the popover in the layout phase so it never paints
	// unpositioned; the anchor keeps an aria-describedby for its duration.
	useLayoutEffect(() => {
		if (!open) return;
		open.anchor.setAttribute("aria-describedby", TOOLTIP_ID);
		const reposition = () => place(open.anchor);
		reposition();
		// Lazy media can change the card after the first layout pass; re-anchor
		// the grown or capped card rather than leaving part of it offscreen.
		const observer =
			typeof ResizeObserver === "undefined"
				? null
				: new ResizeObserver(reposition);
		if (popoverRef.current) observer?.observe(popoverRef.current);
		return () => {
			observer?.disconnect();
			open.anchor.removeAttribute("aria-describedby");
			setPosition(null);
		};
	}, [open, place]);

	if (!open) return null;
	return createPortal(
		<div
			ref={popoverRef}
			id={TOOLTIP_ID}
			role="tooltip"
			className={styles.popover}
			style={{
				left: position?.x ?? 0,
				top: position?.y ?? 0,
				visibility: position ? "visible" : "hidden",
			}}
			tabIndex={position?.scrollable ? 0 : undefined}
		>
			<div className={styles.popoverTitle}>{open.data.title}</div>
			<div className={styles.popoverSnippet}>
				{previewSnippetChildren(open.data.snippet)}
			</div>
			{(open.data.image || open.data.model) && (
				<div className={styles.previewMedia}>
					{open.data.image && (
						<figure className={styles.previewFigure}>
							<Image
								src={open.data.image.url}
								alt={open.data.image.altText}
								width={open.data.image.width ?? 320}
								height={open.data.image.height ?? 180}
								unoptimized
								loading="lazy"
								decoding="async"
								className={styles.previewImage}
							/>
							<figcaption className={styles.previewCredit}>
								{(open.data.image.caption || open.data.image.credit) && (
									<span>
										{open.data.image.caption ?? open.data.image.credit}
										{open.data.image.caption && open.data.image.credit
											? ` · ${open.data.image.credit}`
											: ""}
									</span>
								)}
								<PreviewImageAttribution image={open.data.image} />
							</figcaption>
						</figure>
					)}
					{open.data.model && (
						<figure className={styles.previewFigure}>
							<Image
								src={open.data.model.thumbnailUrl}
								alt={`תצוגה מקדימה של ${open.data.model.label}`}
								width={160}
								height={90}
								unoptimized
								loading="lazy"
								decoding="async"
								className={styles.previewImage}
							/>
							<figcaption className={styles.previewCredit}>
								{open.data.model.label}
							</figcaption>
						</figure>
					)}
				</div>
			)}
			{open.data.facts && open.data.facts.length > 0 && (
				<dl className={styles.previewFacts}>
					{open.data.facts.map((fact) => (
						<div
							key={`${fact.label}-${fact.value}`}
							className={styles.previewFact}
						>
							<dt>{fact.label}</dt>
							<dd dir="auto">
								{fact.entryUniqueName ? (
									<Link
										href={`/pedia/${encodeURIComponent(fact.entryUniqueName)}`}
									>
										{fact.value}
									</Link>
								) : (
									fact.value
								)}
							</dd>
						</div>
					))}
				</dl>
			)}
			{open.data.markers && open.data.markers.length > 0 && (
				<fieldset className={styles.previewMap}>
					<legend className={styles.previewMapLegend}>מפת זיהוי המקום</legend>
					<TanahpediaPreviewMiniMap markers={open.data.markers} />
				</fieldset>
			)}
		</div>,
		open.anchor.closest("[role=\"dialog\"]") ?? document.body,
	);
}

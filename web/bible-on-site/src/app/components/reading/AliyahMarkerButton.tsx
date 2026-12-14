"use client";

import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import {
	ALL_MINHAGIM,
	type AliyahDetailLayer,
	type AliyahMinhagPreference,
	aliyahVariantDataAttributes,
	filterAliyahDetailLayers,
	isAliyahMinhagPreference,
} from "@/lib/minhag-preferences";
import { READER_SETTINGS_EVENT } from "@/lib/reader-settings";
import {
	computePreviewPosition,
	type PreviewPosition,
} from "@/app/components/tanahpedia-entry-preview";
import styles from "./reading-unit-text.module.css";

const asAliyahPreference = (value: unknown): AliyahMinhagPreference =>
	isAliyahMinhagPreference(value) ? value : ALL_MINHAGIM;

/**
 * Interactive shell for an aliyah boundary pill. SSR keeps the CSS-only
 * inline detail as a no-JS fallback; after hydration the visible detail is
 * portaled to <body> so reading-pane clipping cannot cut it off.
 */
export function AliyahMarkerButton({
	markerKey,
	label,
	role,
	tag,
	category,
	selected,
	detail,
	includesBaseLayer,
	variantIds,
	fallbackCustomIds,
	detailLayers,
}: {
	markerKey: string;
	label: string;
	role?: "aliyah" | "maftir";
	tag?: string;
	category?: string;
	selected?: boolean;
	detail?: string;
	includesBaseLayer?: boolean;
	variantIds?: readonly string[];
	fallbackCustomIds?: readonly string[];
	detailLayers?: readonly (AliyahDetailLayer & { detail?: string })[];
}) {
	const buttonRef = useRef<HTMLButtonElement>(null);
	const tooltipRef = useRef<HTMLSpanElement>(null);
	const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
		null,
	);
	const [hovered, setHovered] = useState(false);
	const [focused, setFocused] = useState(false);
	const [tapped, setTapped] = useState(false);
	const [enhanced, setEnhanced] = useState(false);
	const [position, setPosition] = useState<PreviewPosition | null>(null);
	const [aliyahCustom, setAliyahCustom] =
		useState<AliyahMinhagPreference>(ALL_MINHAGIM);
	const [exemptKey, setExemptKey] = useState<string | null>(null);

	useEffect(() => {
		const readRootPreference = () =>
			asAliyahPreference(document.documentElement.dataset.aliyahCustom);
		setAliyahCustom(readRootPreference());
		const settingsChanged = (event: Event) => {
			// Same-tab writes carry their next value even when storage itself
			// is blocked; cross-tab storage events fall back to the root attr.
			const detail = (event as CustomEvent<{ aliyahCustom?: unknown }>).detail;
			setAliyahCustom(
				asAliyahPreference(
					detail?.aliyahCustom ?? document.documentElement.dataset.aliyahCustom,
				),
			);
		};
		const storageChanged = () => setAliyahCustom(readRootPreference());
		window.addEventListener(READER_SETTINGS_EVENT, settingsChanged);
		window.addEventListener("storage", storageChanged);
		return () => {
			window.removeEventListener(READER_SETTINGS_EVENT, settingsChanged);
			window.removeEventListener("storage", storageChanged);
		};
	}, []);

	useEffect(() => {
		const button = buttonRef.current;
		/* istanbul ignore next -- the ref mounts with the button */
		if (!button) return;
		const updateExemption = () =>
			setExemptKey(button.getAttribute("data-aliyah-exempt-key"));
		// AliyahLegend owns the explicit-selection scan and can run before or
		// after this button's own effects, especially in the lazy flipbook.
		updateExemption();
		const observer = new MutationObserver(updateExemption);
		observer.observe(button, {
			attributes: true,
			attributeFilter: ["data-aliyah-exempt-key"],
		});
		return () => observer.disconnect();
	}, []);

	// SSR/no-JS keeps the complete flattened detail. Once hydrated, a saved
	// custom narrows merged detail lines to the layers that still describe
	// the visible marker; an explicit exemption re-includes its picked layer.
	const visibleDetail = useMemo(() => {
		if (!detail) return undefined;
		if (!detailLayers?.length || aliyahCustom === ALL_MINHAGIM) return detail;
		const lines = filterAliyahDetailLayers(
			detailLayers,
			aliyahCustom,
			exemptKey,
		)
			.map((layer) => layer.detail)
			.filter((line): line is string => Boolean(line));
		return lines.length > 0 ? lines.join("\n") : undefined;
	}, [aliyahCustom, detail, detailLayers, exemptKey]);
	const open = Boolean(visibleDetail) && (hovered || focused || tapped);

	useEffect(() => {
		setEnhanced(true);
	}, []);

	const cancelHoverClose = useCallback(() => {
		if (hoverCloseTimerRef.current !== null) {
			clearTimeout(hoverCloseTimerRef.current);
			hoverCloseTimerRef.current = null;
		}
	}, []);

	// The marker, its detail, and the pointer path across their gap form one
	// hover region: leaving either element starts a short grace period that
	// re-entering either one cancels, so mouse users can reach the detail to
	// scroll it while moving away entirely still dismisses it.
	const scheduleHoverClose = useCallback(() => {
		cancelHoverClose();
		hoverCloseTimerRef.current = setTimeout(() => {
			hoverCloseTimerRef.current = null;
			setHovered(false);
		}, 300);
	}, [cancelHoverClose]);

	useEffect(() => cancelHoverClose, [cancelHoverClose]);

	const closeDetail = useCallback(() => {
		cancelHoverClose();
		setHovered(false);
		setFocused(false);
		setTapped(false);
		setPosition(null);
	}, [cancelHoverClose]);

	useLayoutEffect(() => {
		if (!open || !visibleDetail) return;
		const button = buttonRef.current;
		const tooltip = tooltipRef.current;
		/* istanbul ignore next -- the portal and button mount in the same commit */
		if (!button || !tooltip) return;
		const gap = 5;
		const margin = 8;
		const visualViewport = window.visualViewport;
		const viewport = visualViewport
			? { width: visualViewport.width, height: visualViewport.height }
			: { width: window.innerWidth, height: window.innerHeight };
		// Pinch zoom exposes only part of the layout viewport. Measure against
		// those visual bounds before asking the shared helper for placement.
		tooltip.style.maxWidth = `min(70vw, 22em, ${Math.max(0, viewport.width - margin * 2)}px)`;
		tooltip.style.maxHeight = `min(calc(100vh - 16px), ${Math.max(0, viewport.height - margin * 2)}px)`;
		const offsetX = visualViewport?.offsetLeft ?? 0;
		const offsetY = visualViewport?.offsetTop ?? 0;
		const anchor = button.getBoundingClientRect();
		const positioned = computePreviewPosition(
			{
				top: anchor.top - offsetY,
				bottom: anchor.bottom - offsetY,
				left: anchor.left - offsetX,
				width: anchor.width,
			},
			{ width: tooltip.offsetWidth, height: tooltip.offsetHeight },
			viewport,
			{ gap, margin },
		);
		setPosition({
			x: positioned.x + offsetX,
			y: positioned.y + offsetY,
		});
	}, [open, visibleDetail]);

	useEffect(() => {
		if (!open) return;
		const detailContains = (target: EventTarget | null) =>
			target instanceof Node &&
			(buttonRef.current?.contains(target) ||
				tooltipRef.current?.contains(target));
		const closeIfOutside = (event: Event) => {
			if (!detailContains(event.target)) closeDetail();
		};
		const closeIfScrollOutside = (event: Event) => {
			if (
				!(
					event.target instanceof Node &&
					tooltipRef.current?.contains(event.target)
				)
			) {
				closeDetail();
			}
		};
		const closeOnEscape = (event: KeyboardEvent) => {
			if (event.key === "Escape") closeDetail();
		};
		// Book leaves and plain articles scroll in different containers; leaving
		// the detail up after either moves would detach it from its marker. The
		// detail's own overflow scroll is internal and stays open.
		document.addEventListener("scroll", closeIfScrollOutside, true);
		window.addEventListener("resize", closeDetail);
		document.addEventListener("fullscreenchange", closeDetail);
		document.addEventListener("pointerdown", closeIfOutside, true);
		document.addEventListener("keydown", closeOnEscape);
		return () => {
			document.removeEventListener("scroll", closeIfScrollOutside, true);
			window.removeEventListener("resize", closeDetail);
			document.removeEventListener("fullscreenchange", closeDetail);
			document.removeEventListener("pointerdown", closeIfOutside, true);
			document.removeEventListener("keydown", closeOnEscape);
		};
	}, [open, closeDetail]);

	return (
		<>
			<button
				ref={buttonRef}
				type="button"
				className={`${styles.aliyahBreakLabel} ${
					enhanced ? styles.aliyahBreakLabelEnhanced : ""
				}`}
				data-aliyah-marker=""
				data-aliyah-key={markerKey}
				data-aliyah-role={role}
				data-aliyah-category={category}
				data-aliyah-selected={selected ? "" : undefined}
				data-aliyah-base={includesBaseLayer ? "" : undefined}
				data-aliyah-variant={variantIds?.length ? "" : undefined}
				{...aliyahVariantDataAttributes([
					...(variantIds ?? []),
					...(fallbackCustomIds ?? []),
				])}
				aria-label={visibleDetail ?? [tag, label].filter(Boolean).join(" ")}
				onMouseEnter={() => {
					cancelHoverClose();
					setHovered(true);
				}}
				onMouseLeave={scheduleHoverClose}
				onFocus={() => setFocused(true)}
				onBlur={() => {
					setFocused(false);
					setTapped(false);
				}}
				onKeyDown={(event) => {
					if (!open || (event.key !== "ArrowDown" && event.key !== "ArrowUp"))
						return;
					const tooltip = tooltipRef.current;
					/* istanbul ignore next -- the portal and button mount in the same commit */
					if (!tooltip) return;
					// Focus stays on the owning marker, so arrow keys must scroll the
					// overflowing detail explicitly instead of scrolling the page. A
					// detail that fits cannot move; trapping the key there would only
					// block the page from scrolling.
					if (tooltip.scrollHeight <= tooltip.clientHeight) return;
					event.preventDefault();
					tooltip.scrollTop += event.key === "ArrowDown" ? 48 : -48;
				}}
				onClick={() => {
					// Some touch browsers do not focus a button on tap. Pin the detail
					// there too, and let Enter/Space reactivate it after Escape while
					// the button itself still has focus.
					setTapped(true);
				}}
			>
				{tag && (
					<span className={styles.aliyahMarkerTag} aria-hidden="true">
						{tag}
					</span>
				)}{" "}
				<span className={styles.aliyahMarkerOrdinal}>{label}</span>
				{visibleDetail && (
					<span className={styles.aliyahMarkerDetail} aria-hidden="true">
						{visibleDetail}
					</span>
				)}
			</button>
			{open &&
				visibleDetail &&
				createPortal(
					<span
						ref={tooltipRef}
						className={`${styles.aliyahMarkerDetail} ${styles.aliyahMarkerDetailPortal}`}
						data-aliyah-detail-portal=""
						dir="rtl"
						aria-hidden="true"
						onMouseEnter={cancelHoverClose}
						onMouseLeave={scheduleHoverClose}
						style={{
							left: position?.x ?? 0,
							top: position?.y ?? 0,
							visibility: position ? "visible" : "hidden",
						}}
					>
						{visibleDetail}
					</span>,
					document.fullscreenElement &&
						buttonRef.current &&
						document.fullscreenElement.contains(buttonRef.current)
						? document.fullscreenElement
						: document.body,
				)}
		</>
	);
}

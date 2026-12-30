"use client";
import { useEffect, useState } from "react";

// Minimum viewport width for tablet+ features (sefer view, etc.)
export const TABLET_MIN_WIDTH = 768;

/**
 * Hook to check if viewport is at least a specified width.
 * Returns undefined during SSR/initial render, then the actual value after hydration.
 *
 * @param minWidth - Minimum viewport width in pixels
 * @returns true if viewport >= minWidth, false if smaller, undefined during SSR
 */
export function useIsWideEnough(minWidth: number): boolean | undefined {
	const [isWideEnough, setIsWideEnough] = useState<boolean | undefined>(
		undefined,
	);

	useEffect(() => {
		if (typeof window.matchMedia === "function") {
			const query = window.matchMedia(`(min-width: ${minWidth}px)`);
			// Android Chrome can freeze the media-query object across a foldable
			// display migration even after innerWidth reflects the new display.
			// Treat media-query changes as triggers and measure the live viewport.
			const applyViewportWidth = () =>
				setIsWideEnough(window.innerWidth >= minWidth);
			applyViewportWidth();
			query.addEventListener("change", applyViewportWidth);
			// The same migration can also omit every media-query, resize,
			// visibility, focus and observer event, so reconcile at a low frequency.
			const reconciliation = window.setInterval(applyViewportWidth, 500);
			return () => {
				query.removeEventListener("change", applyViewportWidth);
				window.clearInterval(reconciliation);
			};
		}

		const checkViewport = () => {
			setIsWideEnough(window.innerWidth >= minWidth);
		};

		checkViewport();

		window.addEventListener("resize", checkViewport);
		return () => window.removeEventListener("resize", checkViewport);
	}, [minWidth]);

	return isWideEnough;
}

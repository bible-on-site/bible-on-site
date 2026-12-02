type FullscreenDocument = Document & {
	webkitFullscreenElement?: Element | null;
};

/**
 * Standard and vendor-prefixed fullscreen state changes. The flip-book package
 * exports the same primitives, but its package map exposes them only through
 * an ESM `import` condition that this repository's CommonJS Jest runtime cannot
 * resolve; keep the tiny DOM wrapper local so reader settings remain unit-testable.
 */
export const FULLSCREEN_STATE_EVENTS = [
	"fullscreenchange",
	"webkitfullscreenchange",
	"fullscreenerror",
	"webkitfullscreenerror",
] as const;

/** Element currently in fullscreen (standard or vendor-prefixed), if any. SSR-safe. */
export function getFullscreenElement(): Element | null {
	if (typeof document === "undefined") return null;
	const doc = document as FullscreenDocument;
	return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

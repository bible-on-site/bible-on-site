/** תיקון קוראים — the scroll-layout view of the Torah reading. */
export const TIQQUN_ROOT = "/תיקון-קוראים";
export const TIQQUN_LABEL = "תיקון קוראים";

export const tiqqunHref = (parashaSlug: string) =>
	`${TIQQUN_ROOT}/${parashaSlug}`;

/** Suffix of the row ids where the parasha begins, one per side. */
export const UNIT_START_ANCHOR = "parasha-start";

/** Strips a (possibly masked) pointed word down to what is written. */
export const writtenLetters = (pointed: string) =>
	pointed.replace(/[^א-ת'-]/g, "");

export const TIQQUN_VIEWS = [
	{ id: "scroll", label: "ספר תורה" },
	{ id: "both", label: "זה מול זה" },
	{ id: "pointed", label: "ניקוד וטעמים" },
] as const;
export type TiqqunView = (typeof TIQQUN_VIEWS)[number]["id"];

/**
 * What holds the scroll. Named by the object rather than by community:
 * the upright case is a Mizrahi and Yemenite custom, while other Sephardi
 * communities read from bare rollers as Ashkenazim do.
 */
export const TIQQUN_CASINGS = [
	{ id: "rollers", label: "עצי חיים" },
	{ id: "tik", label: "תיק" },
] as const;
export type TiqqunCasing = (typeof TIQQUN_CASINGS)[number]["id"];

export interface TiqqunSettings {
	view: TiqqunView;
	casing: TiqqunCasing;
}

export const DEFAULT_TIQQUN_SETTINGS: TiqqunSettings = {
	view: "scroll",
	casing: "rollers",
};

export const TIQQUN_SETTINGS_KEY = "tiqqunSettings";
const CHANGE_EVENT = "tiqqun-settings-changed";

/** Parses stored settings, falling back per field on anything unknown. */
export function parseTiqqunSettings(stored: string | null): TiqqunSettings {
	let raw: Partial<TiqqunSettings> | null = null;
	try {
		raw = JSON.parse(stored ?? "null");
	} catch {
		// Corrupt storage reads as no preference.
	}
	return {
		view:
			TIQQUN_VIEWS.find(({ id }) => id === raw?.view)?.id ??
			DEFAULT_TIQQUN_SETTINGS.view,
		casing:
			TIQQUN_CASINGS.find(({ id }) => id === raw?.casing)?.id ??
			DEFAULT_TIQQUN_SETTINGS.casing,
	};
}

/** Raw stored string — a primitive, so it is a stable store snapshot. */
export function readTiqqunSettings(): string | null {
	try {
		return localStorage.getItem(TIQQUN_SETTINGS_KEY);
	} catch {
		return null;
	}
}

export function saveTiqqunSettings(settings: TiqqunSettings): void {
	try {
		localStorage.setItem(TIQQUN_SETTINGS_KEY, JSON.stringify(settings));
	} catch {
		// Private mode: the choice cannot be kept.
	}
	window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function subscribeTiqqunSettings(onChange: () => void): () => void {
	window.addEventListener(CHANGE_EVENT, onChange);
	window.addEventListener("storage", onChange);
	return () => {
		window.removeEventListener(CHANGE_EVENT, onChange);
		window.removeEventListener("storage", onChange);
	};
}

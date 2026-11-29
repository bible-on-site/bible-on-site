/**
 * Persisted preference for synchronized scrolling between a Sefer perek and
 * its facing commentary. Missing and invalid stored values deliberately read
 * as off so existing readers keep the two panes independent (#3889).
 */

export const SEFER_SCROLL_SYNC_KEY = "seferScrollSync";
export const SEFER_SCROLL_SYNC_EVENT = "sefer-scroll-sync-changed";

export type SeferScrollSyncSettings = {
	enabled: boolean;
};

export const DEFAULT_SEFER_SCROLL_SYNC_SETTINGS: SeferScrollSyncSettings = {
	enabled: false,
};

export function normalizeSeferScrollSyncSettings(
	raw: unknown,
): SeferScrollSyncSettings {
	const candidate = (raw ?? {}) as Partial<SeferScrollSyncSettings>;
	return { enabled: candidate.enabled === true };
}

/** Private-mode fallback and the stable object identity useSyncExternalStore needs. */
let memoryFallback: SeferScrollSyncSettings | null = null;
let snapshot = DEFAULT_SEFER_SCROLL_SYNC_SETTINGS;

export function getSeferScrollSyncSettings(): SeferScrollSyncSettings {
	/* istanbul ignore next: SSR */
	if (typeof window === "undefined") return DEFAULT_SEFER_SCROLL_SYNC_SETTINGS;
	try {
		return normalizeSeferScrollSyncSettings(
			JSON.parse(localStorage.getItem(SEFER_SCROLL_SYNC_KEY) ?? "null"),
		);
	} catch {
		return memoryFallback ?? DEFAULT_SEFER_SCROLL_SYNC_SETTINGS;
	}
}

export function saveSeferScrollSyncSettings(enabled: boolean): void {
	const next = { enabled };
	try {
		localStorage.setItem(SEFER_SCROLL_SYNC_KEY, JSON.stringify(next));
		memoryFallback = null;
	} catch {
		// Private mode cannot persist, but the choice still applies to this session.
		memoryFallback = next;
	}
	snapshot = next;
	window.dispatchEvent(
		new CustomEvent<SeferScrollSyncSettings>(SEFER_SCROLL_SYNC_EVENT, {
			detail: next,
		}),
	);
}

/** Reads latest storage while preserving object identity for unchanged values. */
export function getSeferScrollSyncSnapshot(): SeferScrollSyncSettings {
	const latest = getSeferScrollSyncSettings();
	if (snapshot.enabled !== latest.enabled) snapshot = latest;
	return snapshot;
}

/* istanbul ignore next: SSR renders the default; hydration catches up before use. */
export function getSeferScrollSyncServerSnapshot(): SeferScrollSyncSettings {
	return DEFAULT_SEFER_SCROLL_SYNC_SETTINGS;
}

export function subscribeSeferScrollSync(onChange: () => void): () => void {
	const onStorage = (event: StorageEvent) => {
		if (event.key === SEFER_SCROLL_SYNC_KEY) onChange();
	};
	window.addEventListener(SEFER_SCROLL_SYNC_EVENT, onChange);
	window.addEventListener("storage", onStorage);
	return () => {
		window.removeEventListener(SEFER_SCROLL_SYNC_EVENT, onChange);
		window.removeEventListener("storage", onStorage);
	};
}

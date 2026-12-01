export type RecitationSettings = {
	speed: number;
	volume: number;
	/** null preserves the recording's original pauses; milliseconds otherwise. */
	versePauseMs: number | null;
	/** Keep the active pasuk/word in view while recitation plays. */
	autoScroll: boolean;
};
export const RECITATION_SETTINGS_KEY = "perekRecitationSettings";
export const RECITATION_SETTINGS_EVENT = "recitation-settings-changed";
export const OPEN_READER_SETTINGS_EVENT = "open-reader-settings";
export const DEFAULT_RECITATION_SETTINGS: RecitationSettings = {
	speed: 1,
	volume: 1,
	versePauseMs: null,
	autoScroll: true,
};
const bounded = (value: unknown, fallback: number, min: number, max: number) =>
	typeof value === "number" && Number.isFinite(value)
		? Math.min(max, Math.max(min, value))
		: fallback;
export function normalizeRecitationSettings(raw: unknown): RecitationSettings {
	const s = (raw ?? {}) as Partial<RecitationSettings>;
	return {
		speed: bounded(s.speed, 1, 0.5, 2),
		volume: bounded(s.volume, 1, 0, 1),
		versePauseMs:
			s.versePauseMs == null ? null : bounded(s.versePauseMs, 0, 0, 5000),
		// Missing values in settings written before #3890 intentionally mean
		// on: playback-follow was the established behavior.
		autoScroll: typeof s.autoScroll === "boolean" ? s.autoScroll : true,
	};
}
/** Private-mode fallback: a rejected write still owns this session's choice. */
let memoryFallback: RecitationSettings | null = null;
export function getRecitationSettings(): RecitationSettings {
	// A rejected write still owns this session's choice even when reads keep
	// returning the older persisted value (or null) instead of throwing.
	if (memoryFallback) return memoryFallback;
	try {
		return normalizeRecitationSettings(
			JSON.parse(localStorage.getItem(RECITATION_SETTINGS_KEY) ?? "null"),
		);
	} catch {
		return DEFAULT_RECITATION_SETTINGS;
	}
}
export function saveRecitationSettings(settings: RecitationSettings): void {
	const next = normalizeRecitationSettings(settings);
	try {
		localStorage.setItem(RECITATION_SETTINGS_KEY, JSON.stringify(next));
		memoryFallback = null;
	} catch (error) {
		// Private mode cannot persist, but the choice still applies to this session.
		console.warn("Could not persist recitation settings", error);
		memoryFallback = next;
	}
	window.dispatchEvent(
		new CustomEvent(RECITATION_SETTINGS_EVENT, { detail: next }),
	);
}
/** Playback-follow preference as a primitive — stable snapshot identity across parses. */
export function getRecitationAutoScrollSnapshot(): boolean {
	return getRecitationSettings().autoScroll;
}
export function getRecitationAutoScrollServerSnapshot(): boolean {
	return DEFAULT_RECITATION_SETTINGS.autoScroll;
}
export function subscribeRecitationSettings(onChange: () => void): () => void {
	const onStorage = (event: StorageEvent) => {
		if (event.key === null || event.key === RECITATION_SETTINGS_KEY) onChange();
	};
	window.addEventListener(RECITATION_SETTINGS_EVENT, onChange);
	window.addEventListener("storage", onStorage);
	return () => {
		window.removeEventListener(RECITATION_SETTINGS_EVENT, onChange);
		window.removeEventListener("storage", onStorage);
	};
}
export type SettingsSection = "display" | "recitation" | "references";
export type OpenReaderSettingsDetail = {
	section: SettingsSection;
	opener: HTMLElement;
	/** Show only `section`, without the category tabs. */
	scoped: boolean;
};
export function openReaderSettings(
	section: SettingsSection,
	opener: HTMLElement,
	scoped = false,
) {
	window.dispatchEvent(
		new CustomEvent<OpenReaderSettingsDetail>(OPEN_READER_SETTINGS_EVENT, {
			detail: { section, opener, scoped },
		}),
	);
}

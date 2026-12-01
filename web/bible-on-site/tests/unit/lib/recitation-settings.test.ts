import {
	DEFAULT_RECITATION_SETTINGS,
	getRecitationAutoScrollServerSnapshot,
	getRecitationAutoScrollSnapshot,
	getRecitationSettings,
	normalizeRecitationSettings,
	RECITATION_SETTINGS_EVENT,
	RECITATION_SETTINGS_KEY,
	saveRecitationSettings,
	subscribeRecitationSettings,
} from "@/lib/recitation-settings";

beforeEach(() => {
	localStorage.clear();
	// A successful write clears any session fallback a blocked-write test left.
	saveRecitationSettings(DEFAULT_RECITATION_SETTINGS);
	localStorage.clear();
});
afterEach(() => jest.restoreAllMocks());
test("defaults preserve original pauses and malformed/old settings migrate safely", () => {
	expect(getRecitationSettings()).toEqual(DEFAULT_RECITATION_SETTINGS);
	localStorage.setItem(RECITATION_SETTINGS_KEY, "bad JSON");
	expect(getRecitationSettings()).toEqual(DEFAULT_RECITATION_SETTINGS);
	expect(normalizeRecitationSettings({ speed: 1.5 })).toEqual({
		speed: 1.5,
		volume: 1,
		versePauseMs: null,
		autoScroll: true,
	});
	expect(
		normalizeRecitationSettings({
			speed: NaN,
			volume: Infinity,
			versePauseMs: NaN,
			autoScroll: false,
		}),
	).toEqual({ speed: 1, volume: 1, versePauseMs: 0, autoScroll: false });
	expect(
		normalizeRecitationSettings({ speed: -1, volume: 2, versePauseMs: 99999 }),
	).toEqual({ speed: 0.5, volume: 1, versePauseMs: 5000, autoScroll: true });
});
test("a muted volume, zero pause and auto-scroll choice roundtrip and notify mounted players", () => {
	const changed = jest.fn();
	window.addEventListener(RECITATION_SETTINGS_EVENT, changed);
	saveRecitationSettings({
		speed: 2,
		volume: 0,
		versePauseMs: 0,
		autoScroll: false,
	});
	expect(getRecitationSettings()).toEqual({
		speed: 2,
		volume: 0,
		versePauseMs: 0,
		autoScroll: false,
	});
	expect(changed.mock.calls[0][0].detail).toEqual(getRecitationSettings());
	window.removeEventListener(RECITATION_SETTINGS_EVENT, changed);
});
test("private-mode storage still allows current-session settings", () => {
	jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
		throw new Error("blocked");
	});
	expect(getRecitationSettings()).toEqual(DEFAULT_RECITATION_SETTINGS);
	jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
		throw new Error("blocked");
	});
	const choice = { speed: 1, volume: 1, versePauseMs: null, autoScroll: false };
	const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
	expect(() => saveRecitationSettings(choice)).not.toThrow();
	expect(warn).toHaveBeenCalledWith(
		"Could not persist recitation settings",
		expect.anything(),
	);
	expect(getRecitationSettings()).toEqual(choice);
});

test("a blocked write keeps applying over readable stale storage", () => {
	localStorage.setItem(
		RECITATION_SETTINGS_KEY,
		JSON.stringify({ ...DEFAULT_RECITATION_SETTINGS, autoScroll: true }),
	);
	jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
		throw new Error("write blocked");
	});
	const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
	saveRecitationSettings({ ...DEFAULT_RECITATION_SETTINGS, autoScroll: false });
	expect(warn).toHaveBeenCalledWith(
		"Could not persist recitation settings",
		expect.anything(),
	);
	expect(getRecitationSettings().autoScroll).toBe(false);
	jest.restoreAllMocks();
	saveRecitationSettings({ ...DEFAULT_RECITATION_SETTINGS, autoScroll: true });
	expect(getRecitationSettings().autoScroll).toBe(true);
});
test("the server snapshot is the stable default playback-follow choice", () => {
	expect(getRecitationAutoScrollServerSnapshot()).toBe(
		DEFAULT_RECITATION_SETTINGS.autoScroll,
	);
});

test("cross-tab storage writes notify only for the recitation key", () => {
	const changed = jest.fn();
	const unsubscribe = subscribeRecitationSettings(changed);
	const storageEvent = (key: string | null) =>
		Object.assign(new Event("storage"), { key });

	window.dispatchEvent(storageEvent("unrelated"));
	expect(changed).not.toHaveBeenCalled();
	localStorage.setItem(
		RECITATION_SETTINGS_KEY,
		JSON.stringify({ ...DEFAULT_RECITATION_SETTINGS, autoScroll: false }),
	);
	window.dispatchEvent(storageEvent(RECITATION_SETTINGS_KEY));
	expect(changed).toHaveBeenCalledTimes(1);
	expect(getRecitationAutoScrollSnapshot()).toBe(false);
	// A cross-tab clear (null key) also invalidates the cached read.
	localStorage.clear();
	window.dispatchEvent(storageEvent(null));
	expect(changed).toHaveBeenCalledTimes(2);
	expect(getRecitationAutoScrollSnapshot()).toBe(true);
	unsubscribe();

	saveRecitationSettings(DEFAULT_RECITATION_SETTINGS);
	expect(changed).toHaveBeenCalledTimes(2);
});

test("same-tab saves notify subscribed controls with the new value", () => {
	const changed = jest.fn();
	const unsubscribe = subscribeRecitationSettings(changed);
	saveRecitationSettings({ ...DEFAULT_RECITATION_SETTINGS, autoScroll: false });
	expect(changed).toHaveBeenCalledTimes(1);
	expect(getRecitationAutoScrollSnapshot()).toBe(false);
	unsubscribe();
});

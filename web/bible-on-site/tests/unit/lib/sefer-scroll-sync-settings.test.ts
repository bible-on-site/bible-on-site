import {
	DEFAULT_SEFER_SCROLL_SYNC_SETTINGS,
	getSeferScrollSyncSettings,
	getSeferScrollSyncSnapshot,
	normalizeSeferScrollSyncSettings,
	SEFER_SCROLL_SYNC_EVENT,
	SEFER_SCROLL_SYNC_KEY,
	saveSeferScrollSyncSettings,
	subscribeSeferScrollSync,
} from "@/lib/sefer-scroll-sync-settings";

beforeEach(() => {
	localStorage.clear();
	// Return to the persisted default before each test. If the write itself is
	// mocked as blocked in a test, that test restores the mock in afterEach.
	saveSeferScrollSyncSettings(false);
});
afterEach(() => jest.restoreAllMocks());

test("missing, malformed and invalid values default off for existing readers", () => {
	const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
	expect(getSeferScrollSyncSettings()).toEqual(
		DEFAULT_SEFER_SCROLL_SYNC_SETTINGS,
	);
	expect(normalizeSeferScrollSyncSettings(null)).toEqual({ enabled: false });
	expect(normalizeSeferScrollSyncSettings({ enabled: "true" })).toEqual({
		enabled: false,
	});
	expect(normalizeSeferScrollSyncSettings({ enabled: true })).toEqual({
		enabled: true,
	});
	localStorage.setItem(SEFER_SCROLL_SYNC_KEY, "bad JSON");
	expect(getSeferScrollSyncSettings()).toEqual(
		DEFAULT_SEFER_SCROLL_SYNC_SETTINGS,
	);
	expect(warn).toHaveBeenCalledWith(
		"Failed to read Sefer scroll-sync settings",
		expect.any(Error),
	);
});

test("persists the choice, keeps snapshot identity, and notifies subscribers", () => {
	const before = getSeferScrollSyncSnapshot();
	expect(before.enabled).toBe(false);
	const changed = jest.fn();
	const unsubscribe = subscribeSeferScrollSync(changed);

	saveSeferScrollSyncSettings(true);
	expect(getSeferScrollSyncSettings()).toEqual({ enabled: true });
	expect(
		JSON.parse(localStorage.getItem(SEFER_SCROLL_SYNC_KEY) ?? "null"),
	).toEqual({ enabled: true });
	expect(changed).toHaveBeenCalledTimes(1);
	const enabledSnapshot = getSeferScrollSyncSnapshot();
	expect(enabledSnapshot.enabled).toBe(true);
	expect(getSeferScrollSyncSnapshot()).toBe(enabledSnapshot);
	unsubscribe();

	saveSeferScrollSyncSettings(false);
	expect(changed).toHaveBeenCalledTimes(1);
});

test("cross-tab storage writes notify only for the scroll-sync key", () => {
	const changed = jest.fn();
	const unsubscribe = subscribeSeferScrollSync(changed);
	const storageEvent = (key: string) =>
		Object.assign(new Event("storage"), { key });

	window.dispatchEvent(storageEvent("unrelated"));
	expect(changed).not.toHaveBeenCalled();
	localStorage.setItem(
		SEFER_SCROLL_SYNC_KEY,
		JSON.stringify({ enabled: true }),
	);
	window.dispatchEvent(storageEvent(SEFER_SCROLL_SYNC_KEY));
	expect(changed).toHaveBeenCalledTimes(1);
	expect(getSeferScrollSyncSnapshot().enabled).toBe(true);
	unsubscribe();
});

test("private-mode storage still applies the choice for the current session", () => {
	jest.spyOn(console, "warn").mockImplementation(() => {});
	jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
		throw new Error("blocked");
	});
	jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
		throw new Error("blocked");
	});
	expect(getSeferScrollSyncSettings()).toEqual(
		DEFAULT_SEFER_SCROLL_SYNC_SETTINGS,
	);
	expect(() => saveSeferScrollSyncSettings(true)).not.toThrow();
	expect(getSeferScrollSyncSettings()).toEqual({ enabled: true });
	expect(getSeferScrollSyncSnapshot().enabled).toBe(true);
});

test("a blocked write keeps applying over readable stale storage", () => {
	const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
	localStorage.setItem(
		SEFER_SCROLL_SYNC_KEY,
		JSON.stringify({ enabled: false }),
	);
	jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
		throw new Error("write blocked");
	});
	saveSeferScrollSyncSettings(true);
	expect(getSeferScrollSyncSettings()).toEqual({ enabled: true });
	expect(getSeferScrollSyncSnapshot().enabled).toBe(true);
	expect(warn).toHaveBeenCalledWith(
		"Failed to persist Sefer scroll-sync settings",
		expect.any(Error),
	);
});

test("same-tab changes carry the new value on the event", () => {
	const changed = jest.fn();
	window.addEventListener(SEFER_SCROLL_SYNC_EVENT, changed);
	saveSeferScrollSyncSettings(true);
	expect((changed.mock.calls[0][0] as CustomEvent).detail).toEqual({
		enabled: true,
	});
	window.removeEventListener(SEFER_SCROLL_SYNC_EVENT, changed);
});

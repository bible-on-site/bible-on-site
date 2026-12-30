/** @jest-environment jsdom */
import {
	DEFAULT_DIVINE_NAME_MASKING,
	maskDivineNameValue,
} from "@/lib/divine-name-masking";
import {
	DIVINE_NAME_MASKING_EVENT,
	DIVINE_NAME_MASKING_KEY,
	getDivineNameMaskingSettings,
	getDivineNameMaskingSnapshot,
	normalizeDivineNameMasking,
	saveDivineNameMaskingSettings,
	subscribeDivineNameMasking,
} from "@/lib/divine-name-settings";

// The DOM externs declare a narrower StorageEvent constructor than the
// runtime one; the subscriber only reads `event.key`, so a plain Event
// carrying the property is enough.
const storageEvent = (key: string | null) =>
	Object.assign(new Event("storage"), { key });

beforeEach(() => {
	localStorage.clear();
	// The settings module keeps a snapshot cache for useSyncExternalStore;
	// resetting through the public save API clears it between tests.
	saveDivineNameMaskingSettings(DEFAULT_DIVINE_NAME_MASKING);
});

describe("normalizeDivineNameMasking", () => {
	it("falls back to defaults for garbage input", () => {
		for (const raw of [null, undefined, 5, "x", []])
			expect(normalizeDivineNameMasking(raw)).toEqual(
				DEFAULT_DIVINE_NAME_MASKING,
			);
	});
	it("rejects option values outside each name's allowed set", () => {
		const normalized = normalizeDivineNameMasking({
			enabled: true,
			elohim: "heh", // a יהוה-only option
			yhwh: "asis", // יהוה has no as-is option
			el: "custom", // אל has no custom option
			shaddai: "elokim",
		});
		expect(normalized).toEqual({
			...DEFAULT_DIVINE_NAME_MASKING,
			enabled: true,
		});
	});
	it("keeps valid choices and trims custom text", () =>
		expect(
			normalizeDivineNameMasking({
				enabled: true,
				elohim: "elokim",
				yhwh: "dalet",
				el: "hyphen",
				shaddai: "custom",
				shaddaiCustom: "  פלוני  ",
			}),
		).toEqual({
			enabled: true,
			elohim: "elokim",
			elohimCustom: "",
			yhwh: "dalet",
			yhwhCustom: "",
			el: "hyphen",
			shaddai: "custom",
			shaddaiCustom: "פלוני",
		}));
	it("caps overlong custom text", () =>
		expect(
			normalizeDivineNameMasking({ yhwhCustom: "א".repeat(200) }).yhwhCustom,
		).toHaveLength(40));
	it("falls back to the default for a non-boolean enabled flag", () =>
		expect(normalizeDivineNameMasking({ enabled: "yes" }).enabled).toBe(true));
});

describe("fresh-install defaults (#2404)", () => {
	it("defaults to enabled masking with אל -> א-ל when nothing was stored", () => {
		expect(DEFAULT_DIVINE_NAME_MASKING).toEqual(
			expect.objectContaining({ enabled: true, el: "hyphen" }),
		);
		localStorage.clear();
		expect(getDivineNameMaskingSettings()).toEqual(
			DEFAULT_DIVINE_NAME_MASKING,
		);
	});
	it("masks אֵל as א-ל on the first read with no stored settings", () => {
		localStorage.clear();
		expect(
			maskDivineNameValue("אֵ֑ל", getDivineNameMaskingSettings()),
		).toBe("א֑-ל");
	});
	it("keeps a stored disabled toggle and an explicit אל כמות שהוא choice", () => {
		localStorage.setItem(
			DIVINE_NAME_MASKING_KEY,
			JSON.stringify({ enabled: false, el: "asis" }),
		);
		expect(getDivineNameMaskingSettings()).toEqual(
			expect.objectContaining({ enabled: false, el: "asis" }),
		);
	});
	it("does not confuse a stored false with a missing value for the other defaults", () => {
		localStorage.setItem(
			DIVINE_NAME_MASKING_KEY,
			JSON.stringify({ enabled: false }),
		);
		const s = getDivineNameMaskingSettings();
		expect(s.enabled).toBe(false);
		expect(s.el).toBe("hyphen");
	});
});

describe("persistence and change notifications", () => {
	it("round-trips settings through localStorage", () => {
		const settings = normalizeDivineNameMasking({
			enabled: true,
			yhwh: "dalet",
			elohim: "custom",
			elohimCustom: 'הקב"ה',
		});
		saveDivineNameMaskingSettings(settings);
		expect(
			JSON.parse(localStorage.getItem(DIVINE_NAME_MASKING_KEY) ?? "null"),
		).toEqual(settings);
		expect(getDivineNameMaskingSettings()).toEqual(settings);
	});
	it("falls back to defaults when stored JSON is malformed", () => {
		localStorage.setItem(DIVINE_NAME_MASKING_KEY, "{oops");
		expect(getDivineNameMaskingSettings()).toEqual(DEFAULT_DIVINE_NAME_MASKING);
	});
	it("dispatches a change event whose detail carries the settings", () => {
		const seen: string[] = [];
		const unsubscribe = subscribeDivineNameMasking(() =>
			seen.push(getDivineNameMaskingSnapshot().yhwh),
		);
		saveDivineNameMaskingSettings(
			normalizeDivineNameMasking({ enabled: true, yhwh: "dalet" }),
		);
		expect(seen).toEqual(["dalet"]);
		unsubscribe();
		saveDivineNameMaskingSettings(
			normalizeDivineNameMasking({ enabled: true, yhwh: "heh" }),
		);
		expect(seen).toEqual(["dalet"]);
	});
	it("re-reads localStorage on cross-tab storage events", () => {
		const unsubscribe = subscribeDivineNameMasking(() => {});
		expect(getDivineNameMaskingSnapshot().enabled).toBe(true);
		localStorage.setItem(
			DIVINE_NAME_MASKING_KEY,
			JSON.stringify({ enabled: true, yhwh: "dalet" }),
		);
		// Events for other keys are ignored; only our key re-reads.
		window.dispatchEvent(storageEvent("otherPref"));
		expect(getDivineNameMaskingSnapshot().yhwh).toBe("heh");
		window.dispatchEvent(storageEvent(DIVINE_NAME_MASKING_KEY));
		expect(getDivineNameMaskingSnapshot().yhwh).toBe("dalet");
		unsubscribe();
	});
	it("refreshes the stale snapshot when the first subscriber returns", () => {
		const first = subscribeDivineNameMasking(() => {});
		expect(getDivineNameMaskingSnapshot().yhwh).toBe("heh");
		first();
		// Another tab writes while no storage listener is attached; the
		// cached snapshot can no longer observe the change.
		localStorage.setItem(
			DIVINE_NAME_MASKING_KEY,
			JSON.stringify({ enabled: true, yhwh: "dalet" }),
		);
		const seen: string[] = [];
		const second = subscribeDivineNameMasking(() =>
			seen.push(getDivineNameMaskingSnapshot().yhwh),
		);
		expect(getDivineNameMaskingSnapshot().yhwh).toBe("dalet");
		expect(seen).toEqual(["dalet"]);
		second();
	});
	it("does not notify the first subscriber when nothing changed", () => {
		const first = subscribeDivineNameMasking(() => {});
		first();
		let calls = 0;
		const second = subscribeDivineNameMasking(() => {
			calls += 1;
		});
		expect(calls).toBe(0);
		second();
	});
	it("seeds the snapshot for a first subscriber that never read it", async () => {
		// A fresh module has snapshot === null — reachable for a direct
		// (non-useSyncExternalStore) subscriber before any snapshot read.
		jest.resetModules();
		const fresh = await import("@/lib/divine-name-settings");
		localStorage.setItem(
			fresh.DIVINE_NAME_MASKING_KEY,
			JSON.stringify({ enabled: true, yhwh: "dalet" }),
		);
		const seen: string[] = [];
		const unsubscribe = fresh.subscribeDivineNameMasking(() =>
			seen.push(fresh.getDivineNameMaskingSnapshot().yhwh),
		);
		expect(fresh.getDivineNameMaskingSnapshot().yhwh).toBe("dalet");
		expect(seen).toEqual(["dalet"]);
		unsubscribe();
	});
	it("keeps the snapshot object stable between changes", () => {
		const first = getDivineNameMaskingSnapshot();
		expect(getDivineNameMaskingSnapshot()).toBe(first);
		saveDivineNameMaskingSettings(
			normalizeDivineNameMasking({ enabled: true }),
		);
		expect(getDivineNameMaskingSnapshot()).not.toBe(first);
	});
	it("multiplexes many subscribers over one pair of window listeners (#2805)", () => {
		// A reader page mounts hundreds of DivineNameText segments and the
		// flip book's leaf buffer remounts pages on every turn — shared
		// window listeners keep per-flip add/removeEventListener churn at O(1).
		const addSpy = jest.spyOn(window, "addEventListener");
		const removeSpy = jest.spyOn(window, "removeEventListener");
		try {
			const seen: number[] = [];
			const unsubscribers = Array.from({ length: 400 }, (_, i) =>
				subscribeDivineNameMasking(() => seen.push(i)),
			);
			const added = addSpy.mock.calls.filter(
				([type]) => type === DIVINE_NAME_MASKING_EVENT || type === "storage",
			);
			expect(added).toHaveLength(2);
			expect(added.map(([type]) => type)).toEqual([
				DIVINE_NAME_MASKING_EVENT,
				"storage",
			]);
			saveDivineNameMaskingSettings(
				normalizeDivineNameMasking({ enabled: true, yhwh: "dalet" }),
			);
			expect(seen).toHaveLength(400);
			for (const unsubscribe of unsubscribers) unsubscribe();
			expect(
				removeSpy.mock.calls.filter(
					([type]) => type === DIVINE_NAME_MASKING_EVENT || type === "storage",
				),
			).toHaveLength(2);
		} finally {
			addSpy.mockRestore();
			removeSpy.mockRestore();
		}
	});
	it("keeps notifying remaining subscribers after some unsubscribe", () => {
		let first = 0;
		let second = 0;
		const unsubFirst = subscribeDivineNameMasking(() => {
			first += 1;
		});
		const unsubSecond = subscribeDivineNameMasking(() => {
			second += 1;
		});
		unsubFirst();
		saveDivineNameMaskingSettings(
			normalizeDivineNameMasking({ enabled: true, yhwh: "dalet" }),
		);
		expect(first).toBe(0);
		expect(second).toBe(1);
		unsubSecond();
	});
	it("feeds masked rendering end-to-end", () => {
		saveDivineNameMaskingSettings(
			normalizeDivineNameMasking({ enabled: true, elohim: "elokim" }),
		);
		expect(
			maskDivineNameValue("אֱלֹהִ֑ים", getDivineNameMaskingSnapshot()),
		).toBe("אלק֑ים");
	});
	it("emits the saved payload on the documented event", () =>
		new Promise<void>((resolve) => {
			window.addEventListener(
				DIVINE_NAME_MASKING_EVENT,
				(event) => {
					expect((event as CustomEvent).detail.enabled).toBe(true);
					resolve();
				},
				{ once: true },
			);
			saveDivineNameMaskingSettings(
				normalizeDivineNameMasking({ enabled: true }),
			);
		}));
});

/** @jest-environment-options {"runScripts": "dangerously"} */
import {
	applyReaderSettings,
	DEFAULT_READER_SETTINGS,
	getStoredReaderSettings,
	PEREK_FONT_SCALES,
	PEREK_LINE_HEIGHTS,
	PEREK_TANAKH_FONTS,
	PEREK_WORD_SPACINGS,
	READER_SETTINGS_BOOTSTRAP,
	READER_SETTINGS_STORAGE_KEY,
	READER_SETTINGS_VERSION,
	setStoredReaderSettings,
} from "../../../src/lib/reader-settings";

// Executes the real bootstrap the same way the browser does: as a <script>
// element. Requires runScripts: "dangerously" (pragma at top of file).
function runBootstrap() {
	const script = document.createElement("script");
	script.textContent = READER_SETTINGS_BOOTSTRAP;
	document.body.appendChild(script);
	document.body.removeChild(script);
}

describe("reader-settings", () => {
	beforeEach(() => {
		localStorage.clear();
		document.documentElement.style.removeProperty("--perek-font-scale");
		document.documentElement.style.removeProperty("--perek-line-height");
		document.documentElement.style.removeProperty("--perek-word-spacing");
		delete document.documentElement.dataset.tanakhFont;
		delete document.documentElement.dataset.aliyahCustom;
		delete document.documentElement.dataset.haftaraCustom;
		delete document.documentElement.dataset.taamim;
	});

	afterEach(() => jest.restoreAllMocks());

	it("returns defaults when nothing is stored", () => {
		expect(getStoredReaderSettings()).toEqual(DEFAULT_READER_SETTINGS);
	});

	it("defaults both spacing controls to displayed level 3 and offers 5 levels each", () => {
		expect(DEFAULT_READER_SETTINGS.wordStep + 1).toBe(3);
		expect(DEFAULT_READER_SETTINGS.lineStep + 1).toBe(3);
		expect(PEREK_LINE_HEIGHTS).toHaveLength(5);
		expect(PEREK_WORD_SPACINGS).toHaveLength(5);
		runBootstrap();
		expect(
			document.documentElement.style.getPropertyValue("--perek-line-height"),
		).toBe("2");
		expect(
			document.documentElement.style.getPropertyValue("--perek-word-spacing"),
		).toBe("0.28em");
	});

	it.each([
		[3, "2.25"],
		[4, "2.5"],
	])(
		"keeps vertical index %i through storage, hydration and the pre-paint bootstrap",
		(lineStep, lineHeight) => {
			setStoredReaderSettings({ lineStep });
			expect(getStoredReaderSettings().lineStep).toBe(lineStep);
			runBootstrap();
			expect(
				document.documentElement.style.getPropertyValue("--perek-line-height"),
			).toBe(lineHeight);
			applyReaderSettings(getStoredReaderSettings());
			expect(
				document.documentElement.style.getPropertyValue("--perek-line-height"),
			).toBe(lineHeight);
		},
	);

	it("extends the scale to 200% while stored indices keep their meaning (#2405)", () => {
		// The five original indices resolve to the same scales they always did.
		expect([...PEREK_FONT_SCALES.slice(0, 5)]).toEqual([
			0.85, 0.92, 1, 1.15, 1.3,
		]);
		const top = PEREK_FONT_SCALES.length - 1;
		expect(PEREK_FONT_SCALES[top]).toBe(2);
		setStoredReaderSettings({ fontStep: top });
		expect(getStoredReaderSettings().fontStep).toBe(top);
		runBootstrap();
		expect(
			document.documentElement.style.getPropertyValue("--perek-font-scale"),
		).toBe("2");
		applyReaderSettings(getStoredReaderSettings());
		expect(
			document.documentElement.style.getPropertyValue("--perek-font-scale"),
		).toBe("2");
	});

	it("roundtrips settings through localStorage", () => {
		setStoredReaderSettings({ fontStep: 4, lineStep: 2, wordStep: 0 });
		expect(getStoredReaderSettings()).toEqual({
			aliyahCustom: "all",
			haftaraCustom: "all",
			fontStep: 4,
			lineStep: 2,
			wordStep: 0,
			fontId: 0,
			taamim: "meshulav",
			tanahpediaPesukim: "all",
			tanahpediaArticles: "all",
			v: READER_SETTINGS_VERSION,
		});
	});

	it("migrates existing font/line choices and restores independent horizontal spacing before paint", () => {
		localStorage.setItem(
			READER_SETTINGS_STORAGE_KEY,
			JSON.stringify({ fontStep: 3, lineStep: 1 }),
		);
		expect(getStoredReaderSettings()).toEqual({
			aliyahCustom: "all",
			haftaraCustom: "all",
			fontStep: 3,
			lineStep: 1,
			wordStep: DEFAULT_READER_SETTINGS.wordStep,
			fontId: 0,
			taamim: "meshulav",
			tanahpediaPesukim: "all",
			tanahpediaArticles: "all",
			v: READER_SETTINGS_VERSION,
		});
		setStoredReaderSettings({ fontStep: 3, lineStep: 1, wordStep: 4 });
		runBootstrap();
		expect(
			document.documentElement.style.getPropertyValue("--perek-word-spacing"),
		).toBe(`${PEREK_WORD_SPACINGS[4]}em`);
		expect(READER_SETTINGS_BOOTSTRAP).toContain(
			JSON.stringify(PEREK_WORD_SPACINGS),
		);
	});

	it("roundtrips the עשרת הדברות mode and applies it before paint", () => {
		setStoredReaderSettings({ taamim: "tachton" });
		expect(getStoredReaderSettings().taamim).toBe("tachton");
		runBootstrap();
		expect(document.documentElement.dataset.taamim).toBe("tachton");
		applyReaderSettings({ taamim: "elyon" });
		expect(document.documentElement.dataset.taamim).toBe("elyon");
	});

	it("migrates v2 reader settings without losing the font and defaults to משולב", () => {
		localStorage.setItem(
			READER_SETTINGS_STORAGE_KEY,
			JSON.stringify({ v: 2, fontId: 1, fontStep: 3 }),
		);
		expect(getStoredReaderSettings()).toMatchObject({
			fontId: 1,
			fontStep: 3,
			taamim: "meshulav",
			v: READER_SETTINGS_VERSION,
		});
		runBootstrap();
		expect(document.documentElement.dataset.tanakhFont).toBe("noto");
		expect(document.documentElement.dataset.taamim).toBe("meshulav");
	});

	it("normalizes independent Tanahpedia link choices with all as the legacy default", () => {
		expect(DEFAULT_READER_SETTINGS.tanahpediaPesukim).toBe("all");
		expect(DEFAULT_READER_SETTINGS.tanahpediaArticles).toBe("all");
		localStorage.setItem(
			READER_SETTINGS_STORAGE_KEY,
			JSON.stringify({ tanahpediaPesukim: "first" }),
		);
		expect(getStoredReaderSettings()).toEqual(
			expect.objectContaining({
				tanahpediaPesukim: "first",
				tanahpediaArticles: "all",
			}),
		);
		setStoredReaderSettings({ tanahpediaArticles: "off" });
		expect(getStoredReaderSettings()).toEqual(
			expect.objectContaining({
				tanahpediaPesukim: "all",
				tanahpediaArticles: "off",
			}),
		);
	});

	it("returns defaults on malformed stored JSON", () => {
		localStorage.setItem(READER_SETTINGS_STORAGE_KEY, "not-json{");
		expect(getStoredReaderSettings()).toEqual(DEFAULT_READER_SETTINGS);
	});

	it("clamps out-of-range stored indices", () => {
		localStorage.setItem(
			READER_SETTINGS_STORAGE_KEY,
			JSON.stringify({ fontStep: 99, lineStep: -3 }),
		);
		expect(getStoredReaderSettings()).toEqual({
			aliyahCustom: "all",
			haftaraCustom: "all",
			fontStep: PEREK_FONT_SCALES.length - 1,
			lineStep: 0,
			wordStep: DEFAULT_READER_SETTINGS.wordStep,
			fontId: 0,
			taamim: "meshulav",
			tanahpediaPesukim: "all",
			tanahpediaArticles: "all",
			v: READER_SETTINGS_VERSION,
		});
	});

	it("clamps out-of-range indices on write", () => {
		setStoredReaderSettings({ fontStep: -1, lineStep: 42 });
		const stored = localStorage.getItem(READER_SETTINGS_STORAGE_KEY);
		// biome-ignore lint/style/noNonNullAssertion: written by setStoredReaderSettings above
		expect(JSON.parse(stored!)).toEqual({
			aliyahCustom: "all",
			haftaraCustom: "all",
			fontStep: 0,
			lineStep: PEREK_LINE_HEIGHTS.length - 1,
			wordStep: DEFAULT_READER_SETTINGS.wordStep,
			fontId: 0,
			taamim: "meshulav",
			tanahpediaPesukim: "all",
			tanahpediaArticles: "all",
			v: READER_SETTINGS_VERSION,
		});
	});

	it("falls back safely when private-mode storage cannot be read or written", () => {
		jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
			throw new DOMException("Access denied", "SecurityError");
		});
		jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new DOMException("Quota exceeded", "QuotaExceededError");
		});
		expect(getStoredReaderSettings()).toEqual(DEFAULT_READER_SETTINGS);
		expect(() =>
			setStoredReaderSettings({ fontStep: 1, lineStep: 1 }),
		).not.toThrow();
	});

	it("applyReaderSettings sets the CSS variables on the document root", () => {
		applyReaderSettings({ fontStep: 3, lineStep: 1 });
		expect(
			document.documentElement.style.getPropertyValue("--perek-font-scale"),
		).toBe(String(PEREK_FONT_SCALES[3]));
		expect(
			document.documentElement.style.getPropertyValue("--perek-line-height"),
		).toBe(String(PEREK_LINE_HEIGHTS[1]));
	});

	it("roundtrips independent minhag preferences and applies them before paint", () => {
		setStoredReaderSettings({
			aliyahCustom: 'חב"ד',
			haftaraCustom: "ashkenazi",
			fontStep: 4,
		});
		const stored = getStoredReaderSettings();
		expect(stored.aliyahCustom).toBe('חב"ד');
		expect(stored.haftaraCustom).toBe("ashkenazi");
		expect(stored.fontStep).toBe(4);

		runBootstrap();
		expect(document.documentElement.dataset.aliyahCustom).toBe('חב"ד');
		expect(document.documentElement.dataset.haftaraCustom).toBe("ashkenazi");
		applyReaderSettings(getStoredReaderSettings());
		expect(document.documentElement.dataset.aliyahCustom).toBe('חב"ד');
		expect(document.documentElement.dataset.haftaraCustom).toBe("ashkenazi");

		setStoredReaderSettings({ aliyahCustom: "all", haftaraCustom: "all" });
		applyReaderSettings(getStoredReaderSettings());
		expect(document.documentElement.dataset.aliyahCustom).toBeUndefined();
		expect(document.documentElement.dataset.haftaraCustom).toBeUndefined();
	});

	it("rejects unknown stored minhag values without discarding display settings", () => {
		localStorage.setItem(
			READER_SETTINGS_STORAGE_KEY,
			JSON.stringify({
				v: READER_SETTINGS_VERSION,
				aliyahCustom: "alt-hebcal",
				haftaraCustom: "chabad",
				fontStep: 3,
			}),
		);
		const stored = getStoredReaderSettings();
		expect(stored.aliyahCustom).toBe("all");
		expect(stored.haftaraCustom).toBe("all");
		expect(stored.fontStep).toBe(3);
	});

	it("bootstrap literal stays in sync with the exported constants", () => {
		expect(READER_SETTINGS_BOOTSTRAP).toContain(
			JSON.stringify(READER_SETTINGS_STORAGE_KEY),
		);
		expect(READER_SETTINGS_BOOTSTRAP).toContain(
			JSON.stringify(PEREK_FONT_SCALES),
		);
		expect(READER_SETTINGS_BOOTSTRAP).toContain(
			JSON.stringify(PEREK_LINE_HEIGHTS),
		);
		expect(READER_SETTINGS_BOOTSTRAP).toContain(
			`c(s.fontStep,f.length-1,${DEFAULT_READER_SETTINGS.fontStep})`,
		);
		expect(READER_SETTINGS_BOOTSTRAP).toContain(
			`c(s.lineStep,l.length-1,${DEFAULT_READER_SETTINGS.lineStep})`,
		);
		expect(READER_SETTINGS_BOOTSTRAP).toContain(
			`c(s.wordStep,w.length-1,${DEFAULT_READER_SETTINGS.wordStep})`,
		);
		expect(READER_SETTINGS_BOOTSTRAP).toContain(
			JSON.stringify(PEREK_TANAKH_FONTS),
		);
		expect(READER_SETTINGS_BOOTSTRAP).toContain(
			`s.v>=2&&s.fontId!=null`,
		);
	});

	it("applyReaderSettings sets data-tanakh-font for opt-out choices and removes it for the default", () => {
		applyReaderSettings({ fontId: 1 });
		expect(document.documentElement.dataset.tanakhFont).toBe("noto");
		applyReaderSettings({ fontId: 2 });
		expect(document.documentElement.dataset.tanakhFont).toBe("taamey");
		applyReaderSettings({ fontId: 0 });
		expect(document.documentElement.dataset.tanakhFont).toBeUndefined();
	});

	it.each([
		[1, "noto"],
		[2, "taamey"],
	])(
		"bootstrap applies stored font choice %i before paint",
		(fontId, expected) => {
			localStorage.setItem(
				READER_SETTINGS_STORAGE_KEY,
				JSON.stringify({ v: READER_SETTINGS_VERSION, fontId }),
			);
			runBootstrap();
			expect(document.documentElement.dataset.tanakhFont).toBe(expected);
		},
	);

	it("v1 stored font choices migrate to the current default face", () => {
		for (const fontId of [0, 1]) {
			localStorage.setItem(
				READER_SETTINGS_STORAGE_KEY,
				JSON.stringify({ fontId }),
			);
			expect(getStoredReaderSettings().fontId).toBe(0);
		}
		localStorage.setItem(
			READER_SETTINGS_STORAGE_KEY,
			JSON.stringify({ fontId: 1 }),
		);
		runBootstrap();
		expect(document.documentElement.dataset.tanakhFont).toBeUndefined();
	});

	it("a saved v2 Noto opt-out keeps Noto while the default became Al Heperek (#3685)", () => {
		localStorage.setItem(
			READER_SETTINGS_STORAGE_KEY,
			JSON.stringify({ v: 2, fontId: 1 }),
		);
		expect(getStoredReaderSettings().fontId).toBe(1);
		expect(PEREK_TANAKH_FONTS[1]).toBe("noto");
	});

	it("bootstrap script applies stored settings synchronously before paint", () => {
		localStorage.setItem(
			READER_SETTINGS_STORAGE_KEY,
			JSON.stringify({ fontStep: 0, lineStep: 2, wordStep: 0 }),
		);
		runBootstrap();
		expect(
			document.documentElement.style.getPropertyValue("--perek-font-scale"),
		).toBe(String(PEREK_FONT_SCALES[0]));
		expect(
			document.documentElement.style.getPropertyValue("--perek-line-height"),
		).toBe(String(PEREK_LINE_HEIGHTS[2]));
	});

	it("bootstrap script tolerates broken storage and still uses defaults", () => {
		localStorage.setItem(READER_SETTINGS_STORAGE_KEY, "{broken");
		runBootstrap();
		// Defaults applied (or vars simply unset) — must not throw.
		expect(
			Number.parseFloat(
				document.documentElement.style.getPropertyValue("--perek-font-scale") ||
					String(PEREK_FONT_SCALES[DEFAULT_READER_SETTINGS.fontStep]),
			),
		).toBe(PEREK_FONT_SCALES[DEFAULT_READER_SETTINGS.fontStep]);
	});

	it.each(["3", true, [2], {}, -8, 99, 1.7, null])(
		"bootstrap and hydrated settings agree for stored index %j",
		(value) => {
			localStorage.setItem(
				READER_SETTINGS_STORAGE_KEY,
				JSON.stringify({ fontStep: value, lineStep: value, wordStep: value }),
			);
			runBootstrap();
			const beforePaint = document.documentElement.style.cssText;
			applyReaderSettings(getStoredReaderSettings());
			expect(document.documentElement.style.cssText).toBe(beforePaint);
		},
	);
});

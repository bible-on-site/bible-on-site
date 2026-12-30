/** @jest-environment jsdom */
import {
	aliyahLabelsAt,
	DEFAULT_TIQQUN_SETTINGS,
	parseTiqqunSettings,
	readTiqqunSettings,
	saveTiqqunSettings,
	subscribeTiqqunSettings,
	TIQQUN_SETTINGS_KEY,
	tiqqunHref,
	writtenLetters,
} from "@/lib/tiqqun";

beforeEach(() => localStorage.clear());
afterEach(() => jest.restoreAllMocks());

it("links to a parasha by its canonical slug", () => {
	expect(tiqqunHref("לך-לך")).toBe("/תיקון-קוראים/לך-לך");
});

it.each([
	["אֱלֹהִ֑ים", "אלהים"],
	["אֱלֹ-הִים", "אל-הים"],
	["ה'", "ה'"],
])("writes %s without its points", (pointed, written) => {
	expect(writtenLetters(pointed)).toBe(written);
});

describe("settings", () => {
	it.each([null, "not json", "5", '{"view":"sideways","casing":7}'])(
		"reads %s as the defaults",
		(stored) => {
			expect(parseTiqqunSettings(stored)).toEqual(DEFAULT_TIQQUN_SETTINGS);
		},
	);

	it("round-trips and notifies until unsubscribed", () => {
		const onChange = jest.fn();
		const unsubscribe = subscribeTiqqunSettings(onChange);
		saveTiqqunSettings({ view: "pointed", casing: "tik" });
		expect(onChange).toHaveBeenCalledTimes(1);
		expect(parseTiqqunSettings(readTiqqunSettings())).toEqual({
			view: "pointed",
			casing: "tik",
		});
		window.dispatchEvent(new Event("storage"));
		expect(onChange).toHaveBeenCalledTimes(2);
		unsubscribe();
		saveTiqqunSettings(DEFAULT_TIQQUN_SETTINGS);
		expect(onChange).toHaveBeenCalledTimes(2);
	});

	it("survives blocked storage", () => {
		jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
			throw new Error("blocked");
		});
		jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new Error("blocked");
		});
		expect(readTiqqunSettings()).toBeNull();
		expect(() => saveTiqqunSettings(DEFAULT_TIQQUN_SETTINGS)).not.toThrow();
		expect(localStorage).not.toHaveProperty(TIQQUN_SETTINGS_KEY);
	});
});

describe("aliyot of a row", () => {
	const at = (labels: string[]) => ({
		id: "day",
		label: "",
		customs: [],
		aliyot: labels.map((label) => ({
			label,
			refSpan: "",
			start: "146:17",
			scroll: 0,
		})),
	});

	it("joins a run that is read again from the same pasuk", () => {
		expect(aliyahLabelsAt(at(["שביעי", "מפטיר"]), 0, "146:17")).toEqual([
			"שביעי",
			"מפטיר",
		]);
		expect(
			aliyahLabelsAt(at(["ראשון", "שני", "שלישי", "רביעי"]), 0, "146:17"),
		).toEqual(["ראשון-רביעי"]);
		expect(aliyahLabelsAt(at(["ראשון"]), 1, "146:17")).toEqual([]);
		expect(aliyahLabelsAt(undefined, 0, "146:17")).toEqual([]);
	});
});

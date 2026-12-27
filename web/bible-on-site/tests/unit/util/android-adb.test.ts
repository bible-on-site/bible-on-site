import {
	findUiNodeCenter,
	parseInputShown,
} from "../../util/playwright/android-adb";

describe("parseInputShown", () => {
	it("reads the platform IME visibility bit", () => {
		expect(
			parseInputShown(
				"Input Method State:\n  mRequestedShowExplicitly=false\n  mInputShown=true\n  mSystemReady=true\n",
			),
		).toBe(true);
		expect(parseInputShown("  mInputShown=false\r\n")).toBe(false);
	});

	it("rejects dumpsys output without the IME visibility bit", () => {
		expect(() => parseInputShown("Input Method State:")).toThrow("mInputShown");
	});
});

describe("findUiNodeCenter", () => {
	it("returns the center of a clickable exact-text node", () => {
		const xml =
			'<hierarchy><node text="Got it" clickable="true" bounds="[1296,1408][1832,1504]" /></hierarchy>';
		expect(findUiNodeCenter(xml, "Got it")).toEqual({ x: 1564, y: 1456 });
	});

	it("matches a content description and decodes XML entities", () => {
		const xml =
			'<hierarchy><node text="" content-desc="Don&apos;t use" clickable="true" bounds="[0,10][100,30]" /></hierarchy>';
		expect(findUiNodeCenter(xml, "Don't use")).toEqual({ x: 50, y: 20 });
	});

	it("ignores missing, non-clickable and differently labeled nodes", () => {
		const xml =
			'<hierarchy><node text="Got it" clickable="false" bounds="[0,0][10,10]" /><node text="Other" clickable="true" bounds="[0,0][10,10]" /></hierarchy>';
		expect(findUiNodeCenter(xml, "Got it")).toBeNull();
	});
});

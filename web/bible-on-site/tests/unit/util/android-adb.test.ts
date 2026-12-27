import { parseInputShown } from "../../util/playwright/android-adb";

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

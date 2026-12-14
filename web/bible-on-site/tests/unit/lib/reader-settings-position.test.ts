import { computeReaderSettingsPosition } from "@/lib/reader-settings-position";

describe("computeReaderSettingsPosition", () => {
	it("opens below the opener while the panel fits there", () => {
		expect(
			computeReaderSettingsPosition(
				{ left: 40, top: 50, bottom: 100 },
				{ width: 340, height: 200 },
				{ width: 800, height: 800 },
			),
		).toEqual({ left: 40, top: 108, maxHeight: 200 });
	});

	it("opens above a bottom-toolbar opener when below has less space", () => {
		expect(
			computeReaderSettingsPosition(
				{ left: 24, top: 700, bottom: 740 },
				{ width: 340, height: 400 },
				{ width: 800, height: 800 },
			),
		).toEqual({ left: 24, top: 292, maxHeight: 400 });
	});

	it("keeps the horizontal edge inside narrow viewports", () => {
		expect(
			computeReaderSettingsPosition(
				{ left: 350, top: 20, bottom: 60 },
				{ width: 336, height: 200 },
				{ width: 360, height: 800 },
			).left,
		).toBe(12);
	});

	it("clamps a tall upward panel to the space above the opener", () => {
		const position = computeReaderSettingsPosition(
			{ left: 24, top: 500, bottom: 540 },
			{ width: 340, height: 500 },
			{ width: 800, height: 600 },
		);
		expect(position).toEqual({ left: 24, top: 12, maxHeight: 480 });
	});

	it("shrinks a downward panel to the available space when neither side fits it", () => {
		const position = computeReaderSettingsPosition(
			{ left: 24, top: 10, bottom: 40 },
			{ width: 340, height: 750 },
			{ width: 800, height: 800 },
		);
		expect(position).toEqual({ left: 24, top: 48, maxHeight: 740 });
	});
});

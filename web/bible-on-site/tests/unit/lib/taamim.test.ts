import { readFileSync } from "node:fs";
import { join } from "node:path";
import mapping from "../../../../shared/taamim/aseret-hadibrot.json";
import {
	getTaamimPassage,
	isTaamimSegment,
	rangeOverlapsTaamimPassage,
	rangesOverlapTaamimPassage,
	taamimSegmentValue,
	taamimSegmentVariants,
} from "@/lib/taamim";

describe("taamim mapping", () => {
	it("contains both source passages with canonical coordinate coverage", () => {
		expect(mapping.passages).toHaveLength(2);
		expect(mapping.passages.map((p) => [p.perekId, p.startPasuk, p.endPasuk])).toEqual([
			[70, 2, 14],
			[158, 6, 18],
		]);
		expect(mapping.passages[0].segments).toHaveLength(172);
		expect(mapping.passages[1].segments).toHaveLength(190);
	});

	it("selects source-verified lower and upper words without changing canonical identity", () => {
		expect(isTaamimSegment(70, 2, 1)).toBe(true);
		expect(isTaamimSegment(70, 15, 1)).toBe(false);
		expect(taamimSegmentValue(70, 2, 1, "אָֽנֹכִי֙", "meshulav")).toBe("אָֽנֹכִי֙");
		expect(taamimSegmentValue(70, 2, 1, "אָֽנֹכִי֙", "tachton")).toBe("אָֽנֹכִי֙");
		expect(taamimSegmentValue(70, 2, 1, "אָֽנֹכִי֙", "elyon")).toBe("אָֽנֹכִ֖י");
	});

	it("exposes passage metadata and falls back for unmapped coordinates", () => {
		expect(getTaamimPassage(70)?.reference).toBe("שמות כ ב-יד");
		expect(getTaamimPassage(71)).toBeNull();
		expect(taamimSegmentValue(71, 2, 1, "canonical", "tachton")).toBe("canonical");
		expect(taamimSegmentVariants(71, 2, 1, "canonical")).toEqual({
			meshulav: "canonical",
			tachton: "canonical",
			elyon: "canonical",
		});
	});

	it("keeps maqaf movement in the shared mapping", () => {
		const variants = taamimSegmentVariants(70, 3, 1, "לֹֽ֣א");
		expect(variants.tachton).toBe("לֹֽא־");
		expect(variants.elyon).toBe("לֹ֣א");
	});

	it("uses raw canonical segment coordinates around parasha markers", () => {
		expect(isTaamimSegment(70, 13, 3)).toBe(false); // stuma
		expect(taamimSegmentValue(70, 13, 4, "לֹ֣֖א", "elyon")).toBe("לֹ֖א");
		expect(taamimSegmentValue(158, 18, 6, "וְלֹ֨א", "tachton")).toBe("וְלֹ֨א");
	});

	it("detects overlapping, clipped, adjacent, and non-overlapping ranges", () => {
		const clipped = {
			start: { perekId: 70, pasuk: 14, segmentIndex: 3 },
			end: { perekId: 70, pasuk: 14, segmentIndex: 4 },
		};
		expect(rangeOverlapsTaamimPassage(clipped)).toBe(true);
		expect(rangesOverlapTaamimPassage([clipped])).toBe(true);
		expect(
			rangeOverlapsTaamimPassage({
				start: { perekId: 70, pasuk: 1 },
				end: { perekId: 70, pasuk: 1, segmentIndex: 99 },
			}),
		).toBe(false);
		expect(
			rangeOverlapsTaamimPassage({
				start: { perekId: 70, pasuk: 15 },
				end: { perekId: 70, pasuk: 18 },
			}),
		).toBe(false);
	});

	it("keeps variant visibility rules in the global stylesheet and references comma-free", () => {
		const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
		expect(css).toContain('[data-taamim-variant="tachton"]');
		expect(css).toContain(
			'html[data-taamim="elyon"] [data-taamim-variant="elyon"]',
		);
		expect(mapping.passages.map((p) => p.reference)).toEqual([
			"שמות כ ב-יד",
			"דברים ה ו-יח",
		]);
	});
});

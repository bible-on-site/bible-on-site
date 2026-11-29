import {
	ALIYAH_MINHAG_OPTIONS,
	aliyahVariantDataAttributes,
	filterAliyahDetailLayers,
	HAFTARA_MINHAG_OPTIONS,
	haftaraVariantVisibility,
	isAliyahMinhagPreference,
	isHaftaraMinhagPreference,
} from "../../../src/lib/minhag-preferences";
import { PARASHA_CUSTOM_LABELS } from "../../../src/data/parasha/parasha-units";

describe("minhag preferences", () => {
	it("uses the published Haftarah custom identifiers and Hebrew labels", () => {
		expect(
			Object.fromEntries(
				HAFTARA_MINHAG_OPTIONS.map((option) => [option.id, option.label]),
			),
		).toEqual(PARASHA_CUSTOM_LABELS);
	});

	it("accepts only all or published aliyah custom identifiers", () => {
		expect(isAliyahMinhagPreference("all")).toBe(true);
		for (const option of ALIYAH_MINHAG_OPTIONS) {
			expect(isAliyahMinhagPreference(option.id)).toBe(true);
		}
		expect(isAliyahMinhagPreference("alt-hebcal")).toBe(false);
		expect(isAliyahMinhagPreference("ספרד")).toBe(false);
		expect(isAliyahMinhagPreference(undefined)).toBe(false);
	});

	it("accepts only all or published Haftarah custom identifiers", () => {
		expect(isHaftaraMinhagPreference("all")).toBe(true);
		expect(isHaftaraMinhagPreference("sefaradi")).toBe(true);
		expect(isHaftaraMinhagPreference("ashkenazi")).toBe(true);
		expect(isHaftaraMinhagPreference("temani")).toBe(true);
		expect(isHaftaraMinhagPreference("chabad")).toBe(false);
	});

	it("maps represented aliyah variants to stable data attributes", () => {
		expect(aliyahVariantDataAttributes(['חב"ד', "עדות המזרח"])).toEqual({
			"data-aliyah-custom-chabad": "",
			"data-aliyah-custom-edot-hamizrah": "",
		});
		expect(aliyahVariantDataAttributes(["אשכנז"])).toEqual({
			"data-aliyah-custom-ashkenaz": "",
		});
		expect(aliyahVariantDataAttributes(undefined)).toEqual({});
	});

	it("filters merged detail layers to the divisions a saved custom still describes", () => {
		const layers = [
			{
				key: "x:shabbat",
				includesBaseLayer: true,
				fallbackCustomIds: ["אשכנז"],
			},
			{
				key: "x:shabbat:fully-substituted",
				includesBaseLayer: true,
				fallbackCustomIds: [],
			},
			{ key: 'x:shabbat:חב"ד', variantIds: ['חב"ד'] },
			{ key: "x:shabbat:alt-hebcal", variantIds: ["alt-hebcal"] },
			{ key: "legacy:shabbat", includesBaseLayer: true },
			{ key: "unclassified" },
		];

		expect(
			filterAliyahDetailLayers(layers, "אשכנז").map((layer) => layer.key),
		).toEqual(["x:shabbat", "legacy:shabbat", "unclassified"]);
		expect(
			filterAliyahDetailLayers(layers, 'חב"ד').map((layer) => layer.key),
		).toEqual(['x:shabbat:חב"ד', "legacy:shabbat", "unclassified"]);
		expect(
			filterAliyahDetailLayers(layers, "all").map((layer) => layer.key),
		).toHaveLength(6);
	});

	it("keeps an explicitly exempt division detail despite the saved custom", () => {
		const layers = [
			{
				key: "x:shabbat",
				includesBaseLayer: true,
				fallbackCustomIds: ["אשכנז"],
			},
			{ key: 'x:shabbat:חב"ד', variantIds: ['חב"ד'] },
		];

		expect(
			filterAliyahDetailLayers(
				layers,
				"אשכנז",
				'x:shabbat:חב"ד',
			).map((layer) => layer.key),
		).toEqual(["x:shabbat", 'x:shabbat:חב"ד']);
	});

	it("shows shared Haftarah variants for every community they include", () => {
		const visibility = haftaraVariantVisibility([
			{ id: "shared", customs: ["sefaradi", "ashkenazi"] },
			{ id: "temani", customs: ["temani"] },
		]);
		expect([...visibility.sefaradi]).toEqual(["shared"]);
		expect([...visibility.ashkenazi]).toEqual(["shared"]);
		expect([...visibility.temani]).toEqual(["temani"]);
	});

	it("keeps published variants available when a catalogue has no explicit match", () => {
		const visibility = haftaraVariantVisibility([
			{ id: "one", customs: ["sefaradi"] },
			{ id: "two", customs: ["ashkenazi"] },
		]);
		expect([...visibility.temani].sort()).toEqual(["one", "two"]);
	});
});

import { buildPerekGraph, buildReadingUnitGraph } from "@/lib/seo/core-jsonld";
import {
	imagesFromRows,
	indexImagesByVerse,
	imagesForReadingUnit,
	primaryPerekImage,
	primaryReadingImage,
	type ImageRow,
} from "@/lib/seo/perek-illustrations";
import { getPerekByPerekId } from "@/data/perek-dto";
import {
	getParashaUnitById,
	PARASHA_DIVISION,
} from "@/data/parasha/parasha-units";

const row: ImageRow = {
	id: 1,
	perek_id: 1,
	alt_text: "איור",
	caption: "כיתוב",
	caption_markdown: null,
	description: null,
	credit: null,
	role: "display",
	format: "webp",
	width: 1600,
	height: 900,
	s3_key: "perakim/1/first.webp",
};
function catalog() {
	return imagesFromRows(
		[
			row,
			{ ...row, id: 2, s3_key: "perakim/1/second.webp" },
			{ ...row, id: 3, perek_id: 2, s3_key: "perakim/2/third.webp" },
		],
		[
			{ image_id: 1, perek_id: 1, pasuk_from: 1, pasuk_to: 3 },
			{ image_id: 2, perek_id: 2, pasuk_from: 3, pasuk_to: 5 },
			{ image_id: 2, perek_id: 2, pasuk_from: 8, pasuk_to: 9 },
		],
		[
			{ division: "perek", unit_id: 1, image_id: 2 },
			{ division: "parasha", unit_id: 1, image_id: 2 },
			{ division: "parasha", unit_id: 2, image_id: 1 },
		],
	);
}

it("selects explicit chapter primaries without reordering the gallery", () => {
	const images = catalog();
	expect(images[1].map((image) => image.id)).toEqual([1, 2]);
	expect(primaryPerekImage(images[1], 1)?.id).toBe(2);
	expect(primaryPerekImage(images[1], 2)?.id).toBe(1);
	expect(primaryPerekImage([], 1)).toBeUndefined();
	const graph = buildPerekGraph(getPerekByPerekId(1), images[1]);
	const page = (graph["@graph"] as unknown as Record<string, unknown>[]).find(
		(node) => node["@type"] === "WebPage",
	) as Record<string, unknown>;
	expect(page.primaryImageOfPage).toMatchObject({
		contentUrl: images[1][1].src,
		representativeOfPage: true,
	});
});
it("indexes cross-chapter images by verse coordinates and excludes unrelated or missing ranges", () => {
	const indexed = indexImagesByVerse(catalog());
	const unit = {
		division: "masora" as const,
		unitId: 100,
		ranges: [
			{ start: { perekId: 2, pasuk: 4 }, end: { perekId: 2, pasuk: 8 } },
			{ start: { perekId: 2, pasuk: 5 }, end: { perekId: 2, pasuk: 5 } },
		],
	};
	const images = imagesForReadingUnit(indexed, unit);
	expect(images.map((image) => image.id)).toEqual([2]);
	expect(
		imagesForReadingUnit(indexed, {
			...unit,
			ranges: [
				{ start: { perekId: 2, pasuk: 10 }, end: { perekId: 2, pasuk: 11 } },
			],
		}),
	).toEqual([]);
	expect(primaryReadingImage(images, unit)?.id).toBe(2);
	expect(
		imagesForReadingUnit(indexed, {
			...unit,
			ranges: [
				{ start: { perekId: 1, pasuk: 1 }, end: { perekId: 3, pasuk: 1 } },
			],
		}).map((image) => image.id),
	).toEqual([1, 2]);
});
it("keeps a cross-chapter image when disjoint unit ranges reject some coordinates", () => {
	const images = imagesFromRows(
		[row],
		[
			{ image_id: 1, perek_id: 1, pasuk_from: 1, pasuk_to: 2 },
			{ image_id: 1, perek_id: 2, pasuk_from: 1, pasuk_to: 2 },
		],
	);
	const indexed = indexImagesByVerse(images);
	const unit = {
		division: "masora" as const,
		unitId: 101,
		ranges: [
			{ start: { perekId: 2, pasuk: 1 }, end: { perekId: 2, pasuk: 2 } },
			{ start: { perekId: 1, pasuk: 1 }, end: { perekId: 1, pasuk: 2 } },
		],
	};
	expect(imagesForReadingUnit(indexed, unit).map((image) => image.id)).toEqual([
		1,
	]);
});
it("keeps weekly choices independent of perek and Masora choices and emits a primary ImageObject", () => {
	const images = catalog(),
		unit = getParashaUnitById(1),
		matches = imagesForReadingUnit(indexImagesByVerse(images), unit);
	expect(primaryReadingImage(matches, unit)?.id).toBe(2);
	expect(
		primaryReadingImage(matches, { division: "masora", unitId: 1 })?.id,
	).toBe(1);
	expect(
		primaryReadingImage([], { division: "parasha", unitId: 1 }),
	).toBeUndefined();
	const graph = buildReadingUnitGraph(unit, PARASHA_DIVISION, matches);
	const page = (graph["@graph"] as unknown as Record<string, unknown>[]).find(
		(node) => node["@type"] === "WebPage",
	) as Record<string, unknown>;
	expect(page.primaryImageOfPage).toMatchObject({
		contentUrl: images[1][1].src,
		width: 1600,
		height: 900,
	});
	const empty = (
		buildReadingUnitGraph(unit, PARASHA_DIVISION, [])[
			"@graph"
		] as unknown as Record<string, unknown>[]
	).find((node) => node["@type"] === "WebPage") as Record<string, unknown>;
	expect(empty.primaryImageOfPage).toBeUndefined();
});

it("uses editorial priority and image ID for reading fallbacks across chapters without sorting the gallery", () => {
	const images = imagesFromRows([
		{ ...row, id: 30, perek_id: 51, sort_order: 2 },
		{ ...row, id: 20, perek_id: 52, sort_order: 1 },
		{ ...row, id: 10, perek_id: 53, sort_order: 1 },
	]);
	const gallery = [...images[51], ...images[52], ...images[53]];
	expect(
		primaryReadingImage(gallery, { division: "parasha", unitId: 13 })?.id,
	).toBe(10);
	expect(gallery.map((image) => image.id)).toEqual([30, 20, 10]);
	expect(
		primaryReadingImage([gallery[1], gallery[0]], {
			division: "masora",
			unitId: 1,
		})?.id,
	).toBe(20);
	expect(
		primaryReadingImage([gallery[2], gallery[1]], {
			division: "masora",
			unitId: 1,
		})?.id,
	).toBe(10);
});

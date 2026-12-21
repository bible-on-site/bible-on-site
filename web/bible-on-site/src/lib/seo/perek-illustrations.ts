import { assetsUrl } from "../assets-url";
import type { DivisionId, ReadingUnit } from "../reading/contract";

export interface PrimaryImageScope {
	division: DivisionId;
	unitId: number;
}
export interface PrimaryImageRow {
	division: DivisionId;
	unit_id: number;
	image_id: number;
}

export interface ImageVerseRange {
	perekId: number;
	pasukFrom: number;
	pasukTo: number;
}

export interface PerekIllustrationPlacement {
	introduction: PerekIllustration[];
	byPasuk: Map<number, PerekIllustration[]>;
	priorityImageId: number | null;
}

export interface ImageRangeRow {
	image_id: number;
	perek_id: number;
	pasuk_from: number;
	pasuk_to: number;
}

export interface PerekIllustration {
	id: number;
	sortOrder?: number;
	primaryFor?: PrimaryImageScope[];
	src: string;
	width: number;
	height: number;
	avifSrcSet: string;
	socialSrc: string;
	socialWidth: number;
	socialHeight: number;
	alt: string;
	caption: string;
	captionMarkdown: string | null;
	verseRanges: ImageVerseRange[];
	description: string | null;
	credit: string | null;
}

export interface ImageRow {
	id: number;
	sort_order?: number;
	perek_id: number;
	alt_text: string;
	caption: string;
	caption_markdown: string | null;
	description: string | null;
	credit: string | null;
	role: "display" | "social" | null;
	format: "avif" | "webp" | "jpeg" | null;
	width: number | null;
	height: number | null;
	s3_key: string | null;
}

interface Variant {
	role: "display" | "social";
	format: "avif" | "webp" | "jpeg";
	width: number;
	height: number;
	s3_key: string;
}

/** URLs use the same bucket/endpoint/CDN conventions as author images. */
export function perekImageUrl(key: string): string {
	const encodedKey = key.split("/").map(encodeURIComponent).join("/");
	return assetsUrl(encodedKey);
}

export function imagesFromRows(
	rows: ImageRow[],
	rangeRows: ImageRangeRow[] = [],
	primaryRows: PrimaryImageRow[] = [],
): Record<number, PerekIllustration[]> {
	const primaryScopes = new Map<number, PrimaryImageScope[]>();
	for (const choice of primaryRows) {
		const scopes = primaryScopes.get(choice.image_id) ?? [];
		scopes.push({ division: choice.division, unitId: choice.unit_id });
		primaryScopes.set(choice.image_id, scopes);
	}
	const ranges = new Map<number, ImageVerseRange[]>();
	for (const row of rangeRows) {
		const imageRanges = ranges.get(row.image_id) ?? [];
		imageRanges.push({
			perekId: row.perek_id,
			pasukFrom: row.pasuk_from,
			pasukTo: row.pasuk_to,
		});
		ranges.set(row.image_id, imageRanges);
	}
	const grouped = new Map<
		number,
		{ perekId: number; row: ImageRow; variants: Variant[] }
	>();
	for (const row of rows) {
		let entry = grouped.get(row.id);
		if (!entry) {
			entry = { perekId: row.perek_id, row, variants: [] };
			grouped.set(row.id, entry);
		}
		if (row.role && row.format && row.width && row.height && row.s3_key) {
			entry.variants.push({
				role: row.role,
				format: row.format,
				width: row.width,
				height: row.height,
				s3_key: row.s3_key,
			});
		}
	}
	const result: Record<number, PerekIllustration[]> = {};
	for (const { perekId, row, variants } of grouped.values()) {
		const display = variants
			.filter((v) => v.role === "display" && v.format === "webp")
			.sort((a, b) => b.width - a.width)[0];
		if (!display) continue;
		const social = variants.find(
			(v) => v.role === "social" && v.format === "jpeg",
		);
		const avifSrcSet = variants
			.filter((v) => v.role === "display" && v.format === "avif")
			.sort((a, b) => a.width - b.width)
			.map((v) => `${perekImageUrl(v.s3_key)} ${v.width}w`)
			.join(", ");
		if (!result[perekId]) result[perekId] = [];
		result[perekId].push({
			id: row.id,
			...(row.sort_order === undefined ? {} : { sortOrder: row.sort_order }),
			...(primaryScopes.has(row.id)
				? {
						primaryFor: primaryScopes.get(row.id),
					}
				: {}),
			src: perekImageUrl(display.s3_key),
			width: display.width,
			height: display.height,
			avifSrcSet,
			socialSrc: social
				? perekImageUrl(social.s3_key)
				: perekImageUrl(display.s3_key),
			socialWidth: social?.width ?? display.width,
			socialHeight: social?.height ?? display.height,
			alt: row.alt_text,
			caption: row.caption,
			captionMarkdown: row.caption_markdown,
			verseRanges: ranges.get(row.id) ?? [],
			description: row.description,
			credit: row.credit,
		});
	}
	return result;
}

/** Primary selection never changes the visible gallery's order. */
export function primaryPerekImage(
	images: PerekIllustration[],
	perekId: number,
): PerekIllustration | undefined {
	return (
		images.find((image) =>
			image.primaryFor?.some(
				(scope) => scope.division === "perek" && scope.unitId === perekId,
			),
		) ?? images[0]
	);
}

/** Build once per cached catalog, including images anchored in another chapter. */
export function indexImagesByVerse(
	allImages: Record<number, PerekIllustration[]>,
): Record<number, PerekIllustration[]> {
	const result: Record<number, PerekIllustration[]> = {};
	for (const image of Object.values(allImages).flat()) {
		for (const id of new Set(image.verseRanges.map((range) => range.perekId))) {
			result[id] ??= [];
			result[id].push(image);
		}
	}
	return result;
}

/** Use the covered-verse index to keep SSG work proportional to the reading. */
export function imagesForReadingUnit(
	imagesByVerseChapter: Record<number, PerekIllustration[]>,
	unit: Pick<ReadingUnit, "division" | "unitId" | "ranges">,
): PerekIllustration[] {
	const seen = new Set<number>();
	const candidates: PerekIllustration[] = [];
	for (const range of unit.ranges)
		for (let id = range.start.perekId; id <= range.end.perekId; id++)
			candidates.push(...(imagesByVerseChapter[id] ?? []));
	return candidates.filter((image) => {
		if (seen.has(image.id)) return false;
		seen.add(image.id);
		return image.verseRanges.some((imageRange) =>
			unit.ranges.some((range) => {
				const perekId = imageRange.perekId;
				if (perekId < range.start.perekId || perekId > range.end.perekId)
					return false;
				return (
					imageRange.pasukTo >=
						(perekId === range.start.perekId ? range.start.pasuk : 1) &&
					imageRange.pasukFrom <=
						(perekId === range.end.perekId
							? range.end.pasuk
							: Number.MAX_SAFE_INTEGER)
				);
			}),
		);
	});
}

export function primaryReadingImage(
	images: PerekIllustration[],
	unit: Pick<ReadingUnit, "division" | "unitId">,
): PerekIllustration | undefined {
	return (
		images.find((image) =>
			image.primaryFor?.some(
				(scope) =>
					scope.division === unit.division && scope.unitId === unit.unitId,
			),
		) ??
		images.reduce<PerekIllustration | undefined>((best, image) => {
			if (!best) return image;
			const priority = (image.sortOrder ?? 0) - (best.sortOrder ?? 0);
			return priority < 0 || (priority === 0 && image.id < best.id)
				? image
				: best;
		}, undefined)
	);
}

/** Keep client payloads scoped to the displayed sefer, not all 929 chapters. */
export function selectPerekImages(
	allImages: Record<number, PerekIllustration[]>,
	perekIds: number[],
): Record<number, PerekIllustration[]> {
	return Object.fromEntries(
		perekIds
			.filter((id) => allImages[id]?.length)
			.map((id) => [id, allImages[id]]),
	);
}

/** Split chapter illustrations between the introduction and their first covered pasuk. */
export function partitionPerekIllustrations(
	images: PerekIllustration[],
	perekId: number,
	pasukCount: number,
): PerekIllustrationPlacement {
	const introduction: PerekIllustration[] = [];
	const byPasuk = new Map<number, PerekIllustration[]>();
	for (const image of images) {
		const starts = image.verseRanges
			.filter(
				(range) =>
					range.perekId === perekId &&
					Number.isInteger(range.pasukFrom) &&
					Number.isInteger(range.pasukTo) &&
					range.pasukFrom >= 1 &&
					range.pasukFrom <= range.pasukTo &&
					range.pasukTo <= pasukCount,
			)
			.map((range) => range.pasukFrom);
		if (starts.length === 0) {
			introduction.push(image);
			continue;
		}
		const pasukNumber = Math.min(...starts);
		const pasukImages = byPasuk.get(pasukNumber) ?? [];
		pasukImages.push(image);
		byPasuk.set(pasukNumber, pasukImages);
	}
	const firstInlinePasuk = Math.min(...byPasuk.keys());
	return {
		introduction,
		byPasuk,
		priorityImageId:
			introduction[0]?.id ?? byPasuk.get(firstInlinePasuk)?.[0]?.id ?? null,
	};
}

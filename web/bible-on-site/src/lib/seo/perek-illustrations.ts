import { assetsUrl } from "../assets-url";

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
): Record<number, PerekIllustration[]> {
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

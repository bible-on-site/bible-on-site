import "@tanstack/react-start/server-only";
import { createHash } from "node:crypto";
import sharp from "sharp";
import type { BulletinImage } from "~/lib/daily-bulletin";
import { query } from "./db";
import { getAssetPublicUrl, readAssetObject, writeAssetObject } from "./s3";

interface ImageVariantRow {
	id: number;
	alt_text: string;
	caption: string;
	caption_markdown: string | null;
	credit: string | null;
	width: number | null;
	height: number | null;
	s3_key: string | null;
}

interface DisplayVariant {
	width: number;
	height: number;
	s3_key: string;
}

interface ImageRangeRow {
	image_id: number;
	perek_id: number;
	pasuk_from: number;
	pasuk_to: number;
}

/**
 * Snapshot one chapter's published illustrations in editorial order. The
 * display WebP is the required published variant. It is resized to the same
 * print width as reader PDF exports so multi-image perakim stay inside the
 * synchronous Lambda payload limit. The resulting JPEG is published under a
 * content hash, so email clients (including legacy Outlook) and the offline
 * PDF share one immutable, widely supported asset.
 */
export async function bulletinPerekImages(
	perekId: number,
): Promise<BulletinImage[]> {
	const [rows, rangeRows] = await Promise.all([
		query<ImageVariantRow>(
			`SELECT i.id, i.alt_text, i.caption, i.caption_markdown, i.credit,
				v.width, v.height, v.s3_key
			 FROM tanah_perek_image i
			 LEFT JOIN tanah_perek_image_variant v ON v.image_id = i.id
			   AND v.role = 'display' AND v.format = 'webp'
			 WHERE i.perek_id = ? AND i.is_active = 1
			 ORDER BY i.sort_order, i.id, v.width DESC`,
			[perekId],
		),
		query<ImageRangeRow>(
			`SELECT r.image_id, r.perek_id, r.pasuk_from, r.pasuk_to
			 FROM tanah_perek_image_range r
			 JOIN tanah_perek_image i ON i.id = r.image_id
			 WHERE i.perek_id = ? AND i.is_active = 1
			 ORDER BY r.image_id, r.perek_id, r.pasuk_from`,
			[perekId],
		),
	]);
	const grouped = new Map<
		number,
		{ row: ImageVariantRow; variants: DisplayVariant[] }
	>();
	for (const row of rows) {
		const entry = grouped.get(row.id) ?? { row, variants: [] };
		if (row.width && row.height && row.s3_key) {
			entry.variants.push({
				width: row.width,
				height: row.height,
				s3_key: row.s3_key,
			});
		}
		grouped.set(row.id, entry);
	}
	return Promise.all(
		[...grouped.values()].map(async ({ row, variants }) => {
			if (!variants.length) {
				throw new Error(`לאיור של הפרק (${row.id}) חסר נוסח WebP לתצוגה`);
			}
			const variant = variants.reduce((largest, current) =>
				current.width > largest.width ? current : largest,
			);
			let data: Buffer;
			try {
				data = await readAssetObject(variant.s3_key);
			} catch (error) {
				throw new Error(`לא ניתן היה לטעון את האיור של הפרק (${row.id})`, {
					cause: error,
				});
			}
			const { data: jpeg, info } = await sharp(data)
				.resize({ width: 1000, withoutEnlargement: true })
				.jpeg({ quality: 80 })
				.toBuffer({ resolveWithObject: true });
			const digest = createHash("sha256").update(jpeg).digest("hex");
			const jpegKey = `${variant.s3_key.replace(/\.webp$/i, "")}-${digest}.jpg`;
			await writeAssetObject(jpegKey, jpeg, "image/jpeg");
			return {
				id: row.id,
				src: getAssetPublicUrl(jpegKey),
				width: info.width,
				height: info.height,
				alt: row.alt_text,
				caption: row.caption,
				captionMarkdown: row.caption_markdown,
				credit: row.credit,
				dataBase64: jpeg.toString("base64"),
				ext: "jpg" as const,
				verseRanges: rangeRows
					.filter((range) => range.image_id === row.id)
					.map((range) => ({
						perekId: range.perek_id,
						pasukFrom: range.pasuk_from,
						pasukTo: range.pasuk_to,
					})),
			};
		}),
	);
}

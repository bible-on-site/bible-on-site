import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	query: vi.fn(),
	getAssetPublicUrl: vi.fn(),
	readAssetObject: vi.fn(),
	writeAssetObject: vi.fn(),
	sharp: vi.fn(),
}));
vi.mock("sharp", () => ({ default: mocks.sharp }));
vi.mock("~/server/db", () => ({ query: mocks.query }));
vi.mock("~/server/s3", () => ({
	getAssetPublicUrl: mocks.getAssetPublicUrl,
	readAssetObject: mocks.readAssetObject,
	writeAssetObject: mocks.writeAssetObject,
}));

import { bulletinPerekImages } from "~/server/daily-bulletin-images.server";

function variant(id: number, width: number, key: string) {
	return {
		id,
		alt_text: `איור ${id}`,
		caption: `כיתוב ${id}`,
		caption_markdown: id === 1 ? `**מודגש** ${id}` : null,
		credit: id === 1 ? "מאייר" : null,
		width,
		height: width / 2,
		s3_key: key,
	};
}

describe("bulletinPerekImages", () => {
	beforeEach(() => {
		for (const mock of Object.values(mocks)) mock.mockReset();
		mocks.query.mockResolvedValue([]);
		mocks.getAssetPublicUrl.mockImplementation((key: string) => `cdn/${key}`);
		mocks.readAssetObject.mockResolvedValue(Buffer.from("image"));
		mocks.writeAssetObject.mockResolvedValue(undefined);
		mocks.sharp.mockImplementation((input: Buffer) => {
			const chain = {
				resize: vi.fn(),
				jpeg: vi.fn(),
				toBuffer: vi.fn(),
			};
			chain.resize.mockReturnValue(chain);
			chain.jpeg.mockReturnValue(chain);
			chain.toBuffer.mockResolvedValue({
				data: Buffer.concat([Buffer.from("jpeg:"), input]),
				info: { width: 1000, height: 500 },
			});
			return chain;
		});
	});

	it("returns an empty snapshot for an unillustrated chapter", async () => {
		await expect(bulletinPerekImages(1)).resolves.toEqual([]);
		expect(mocks.readAssetObject).not.toHaveBeenCalled();
		const [imagesSql, rangesSql] = mocks.query.mock.calls.map(([sql]) =>
			String(sql),
		);
		expect(imagesSql).toContain("i.is_active = 1");
		expect(imagesSql).toContain("v.role = 'display'");
		expect(imagesSql).toContain("v.format = 'webp'");
		expect(imagesSql).toContain("ORDER BY i.sort_order, i.id");
		expect(rangesSql).toContain("ORDER BY r.image_id, r.perek_id");
	});

	it("keeps editorial order, verse associations, captions and the largest WebP bytes", async () => {
		mocks.query.mockImplementation((sql: string) =>
			Promise.resolve(
				sql.includes("image_variant")
					? [
							variant(1, 1600, "perakim/1/a/display.webp"),
							variant(2, 1600, "perakim/1/b/display.webp"),
							variant(1, 640, "perakim/1/a/small.webp"),
						]
					: [
							{
								image_id: 1,
								perek_id: 1,
								pasuk_from: 2,
								pasuk_to: 4,
							},
							{
								image_id: 1,
								perek_id: 2,
								pasuk_from: 1,
								pasuk_to: 2,
							},
						],
			),
		);
		mocks.readAssetObject.mockImplementation((key: string) =>
			Promise.resolve(Buffer.from(key.includes("/a/") ? "first" : "second")),
		);

		const images = await bulletinPerekImages(1);

		expect(images.map((image) => image.id)).toEqual([1, 2]);
		expect(images[0].src).toMatch(
			/^cdn\/perakim\/1\/a\/display-[a-f0-9]{64}\.jpg$/,
		);
		expect(images[0]).toMatchObject({
			width: 1000,
			height: 500,
			alt: "איור 1",
			caption: "כיתוב 1",
			captionMarkdown: "**מודגש** 1",
			credit: "מאייר",
			dataBase64: Buffer.from("jpeg:first").toString("base64"),
			ext: "jpg",
			verseRanges: [
				{ perekId: 1, pasukFrom: 2, pasukTo: 4 },
				{ perekId: 2, pasukFrom: 1, pasukTo: 2 },
			],
		});
		expect(images[1]).toMatchObject({
			dataBase64: Buffer.from("jpeg:second").toString("base64"),
			captionMarkdown: null,
			credit: null,
			verseRanges: [],
		});
		expect(mocks.readAssetObject).toHaveBeenCalledWith(
			"perakim/1/a/display.webp",
		);
		expect(mocks.readAssetObject).toHaveBeenCalledWith(
			"perakim/1/b/display.webp",
		);
		expect(mocks.writeAssetObject).toHaveBeenCalledTimes(2);
		const firstWrite = mocks.writeAssetObject.mock.calls[0];
		expect(firstWrite?.[0]).toMatch(
			/^perakim\/1\/a\/display-[a-f0-9]{64}\.jpg$/,
		);
		expect(firstWrite?.[1]).toEqual(Buffer.from("jpeg:first"));
		expect(firstWrite?.[2]).toBe("image/jpeg");
		for (const call of mocks.sharp.mock.results) {
			const chain = call.value as {
				resize: ReturnType<typeof vi.fn>;
				jpeg: ReturnType<typeof vi.fn>;
			};
			expect(chain.resize).toHaveBeenCalledWith({
				width: 1000,
				withoutEnlargement: true,
			});
			expect(chain.jpeg).toHaveBeenCalledWith({ quality: 80 });
		}
	});

	it("fails preparation when a published illustration lacks its required display WebP", async () => {
		mocks.query.mockImplementation((sql: string) =>
			Promise.resolve(
				sql.includes("image_variant")
					? [
							{ ...variant(1, 0, ""), width: null, height: null, s3_key: null },
							{ ...variant(2, 640, ""), height: null, s3_key: null },
							{ ...variant(3, 640, "perakim/1/c/display.webp"), s3_key: null },
						]
					: [],
			),
		);

		await expect(bulletinPerekImages(1)).rejects.toThrow(
			"לאיור של הפרק (1) חסר נוסח WebP לתצוגה",
		);
		expect(mocks.readAssetObject).not.toHaveBeenCalled();
	});

	it("fails preparation instead of silently dropping an unreadable illustration", async () => {
		mocks.query.mockImplementation((sql: string) =>
			Promise.resolve(
				sql.includes("image_variant")
					? [variant(1, 1600, "perakim/1/a/display.webp")]
					: [],
			),
		);
		mocks.readAssetObject.mockRejectedValue(new Error("S3 missing"));

		await expect(bulletinPerekImages(1)).rejects.toThrow(
			"לא ניתן היה לטעון את האיור של הפרק (1)",
		);
	});
});

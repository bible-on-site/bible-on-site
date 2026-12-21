import {
	type ImageRow,
	type ImageVerseRange,
	imagesFromRows,
	partitionPerekIllustrations,
	type PerekIllustration,
	perekImageUrl,
	selectPerekImages,
} from "../../../../src/lib/seo/perek-illustrations";

const base: ImageRow = {
	id: 4,
	perek_id: 1,
	alt_text: "איור לדוגמה",
	caption: "כיתוב לדוגמה",
	caption_markdown: null,
	description: "תיאור לדוגמה",
	credit: null,
	role: null,
	format: null,
	width: null,
	height: null,
	s3_key: null,
};

it("groups multiple images per chapter and retains ordered variants", () => {
	const rows: ImageRow[] = [
		base,
		{
			...base,
			role: "display",
			format: "avif",
			width: 640,
			height: 360,
			s3_key: "perakim/1/a-640.avif",
		},
		{
			...base,
			role: "display",
			format: "webp",
			width: 800,
			height: 450,
			s3_key: "perakim/1/a-800.webp",
		},
		{
			...base,
			role: "display",
			format: "webp",
			width: 1600,
			height: 900,
			s3_key: "perakim/1/a.webp",
		},
		{
			...base,
			role: "display",
			format: "avif",
			width: 1600,
			height: 900,
			s3_key: "perakim/1/a-1600.avif",
		},
		{
			...base,
			role: "social",
			format: "jpeg",
			width: 1200,
			height: 630,
			s3_key: "perakim/1/a-social.jpg",
		},
		{
			...base,
			id: 5,
			role: "display",
			format: "webp",
			width: 800,
			height: 450,
			s3_key: "perakim/1/b.webp",
		},
	];
	const images = imagesFromRows(rows);
	expect(images[1]).toHaveLength(2);
	expect(images[1][0].avifSrcSet).toMatch(
		/a-640.avif 640w, .*a-1600.avif 1600w/,
	);
	expect(images[1][0].socialSrc).toContain("a-social.jpg");
	expect(images[1][0].socialWidth).toBe(1200);
	expect(images[1][0].width).toBe(1600);
	expect(images[1][1].socialSrc).toBe(images[1][1].src);
	expect(selectPerekImages(images, [1, 2])).toEqual({ 1: images[1] });
});

it("uses the configured local S3 endpoint without duplicating its trailing slash", () => {
	const oldEndpoint = process.env.S3_ENDPOINT;
	const oldBucket = process.env.S3_BUCKET;
	try {
		process.env.S3_ENDPOINT = "http://localhost:4566/";
		process.env.S3_BUCKET = "test-assets";
		expect(perekImageUrl("perakim/1/example.webp")).toBe(
			"http://localhost:4566/test-assets/perakim/1/example.webp",
		);
	} finally {
		if (oldEndpoint === undefined) delete process.env.S3_ENDPOINT;
		else process.env.S3_ENDPOINT = oldEndpoint;
		if (oldBucket === undefined) delete process.env.S3_BUCKET;
		else process.env.S3_BUCKET = oldBucket;
	}
});

it("does not publish an image without a WebP display fallback", () => {
	expect(
		imagesFromRows([
			{
				...base,
				role: "display",
				format: "avif",
				width: 640,
				height: 360,
				s3_key: "x.avif",
			},
		]),
	).toEqual({});
});

function illustration(
	id: number,
	verseRanges: ImageVerseRange[],
): PerekIllustration {
	return {
		id,
		src: `https://images.example.com/${id}.webp`,
		width: 1600,
		height: 900,
		avifSrcSet: "",
		socialSrc: `https://images.example.com/${id}.jpg`,
		socialWidth: 1600,
		socialHeight: 900,
		alt: `איור ${id}`,
		caption: `כיתוב ${id}`,
		captionMarkdown: null,
		verseRanges,
		description: null,
		credit: null,
	};
}

describe("partitionPerekIllustrations", () => {
	it("keeps an unillustrated chapter empty", () => {
		expect(partitionPerekIllustrations([], 1, 31)).toEqual({
			introduction: [],
			byPasuk: new Map(),
			priorityImageId: null,
		});
	});

	it("places one image before its earliest covered pasuk", () => {
		const image = illustration(1, [
			{ perekId: 1, pasukFrom: 8, pasukTo: 10 },
			{ perekId: 1, pasukFrom: 3, pasukTo: 4 },
			{ perekId: 2, pasukFrom: 1, pasukTo: 2 },
		]);
		const placement = partitionPerekIllustrations([image], 1, 31);
		expect(placement.introduction).toEqual([]);
		expect(placement.byPasuk.get(3)).toEqual([image]);
		expect(placement.byPasuk.size).toBe(1);
		expect(placement.priorityImageId).toBe(1);
	});

	it("keeps editorial order for images starting at the same pasuk", () => {
		const first = illustration(1, [{ perekId: 1, pasukFrom: 5, pasukTo: 5 }]);
		const second = illustration(2, [{ perekId: 1, pasukFrom: 5, pasukTo: 6 }]);
		const later = illustration(3, [{ perekId: 1, pasukFrom: 8, pasukTo: 8 }]);
		const placement = partitionPerekIllustrations(
			[first, second, later],
			1,
			31,
		);
		expect(placement.byPasuk.get(5)).toEqual([first, second]);
		expect(placement.byPasuk.get(8)).toEqual([later]);
		expect(placement.priorityImageId).toBe(1);
	});

	it.each([
		["missing", []],
		["another perek", [{ perekId: 2, pasukFrom: 1, pasukTo: 1 }]],
		["a zero start", [{ perekId: 1, pasukFrom: 0, pasukTo: 1 }]],
		["an inverted range", [{ perekId: 1, pasukFrom: 4, pasukTo: 3 }]],
		["an out-of-chapter end", [{ perekId: 1, pasukFrom: 1, pasukTo: 32 }]],
		["a fractional start", [{ perekId: 1, pasukFrom: 1.5, pasukTo: 2 }]],
		["a fractional end", [{ perekId: 1, pasukFrom: 1, pasukTo: 2.5 }]],
	])(
		"keeps an image with %s range metadata in the introduction",
		(_, ranges) => {
			const image = illustration(1, ranges as ImageVerseRange[]);
			const placement = partitionPerekIllustrations([image], 1, 31);
			expect(placement.introduction).toEqual([image]);
			expect(placement.byPasuk.size).toBe(0);
			expect(placement.priorityImageId).toBe(1);
		},
	);

	it("uses a valid range when another range is unusable", () => {
		const image = illustration(1, [
			{ perekId: 1, pasukFrom: 1, pasukTo: 32 },
			{ perekId: 1, pasukFrom: 7, pasukTo: 8 },
		]);
		const placement = partitionPerekIllustrations([image], 1, 31);
		expect(placement.introduction).toEqual([]);
		expect(placement.byPasuk.get(7)).toEqual([image]);
	});

	it("prioritizes the first introduction image in document order", () => {
		const intro = illustration(1, []);
		const inline = illustration(2, [{ perekId: 1, pasukFrom: 1, pasukTo: 1 }]);
		expect(
			partitionPerekIllustrations([inline, intro], 1, 31).priorityImageId,
		).toBe(1);
	});
});

it("attaches verse ranges to images without duplicating variants", () => {
	const rows: ImageRow[] = [
		{
			...base,
			role: "display",
			format: "webp",
			width: 1600,
			height: 900,
			s3_key: "a.webp",
		},
		{
			...base,
			role: "display",
			format: "avif",
			width: 640,
			height: 360,
			s3_key: "a.avif",
		},
		{
			...base,
			id: 5,
			role: "display",
			format: "webp",
			width: 1600,
			height: 900,
			s3_key: "b.webp",
		},
	];
	const images = imagesFromRows(rows, [
		{ image_id: 4, perek_id: 1, pasuk_from: 30, pasuk_to: 31 },
		{ image_id: 4, perek_id: 2, pasuk_from: 1, pasuk_to: 3 },
	]);
	expect(images[1][0].avifSrcSet).toMatch(/a.avif 640w$/);
	expect(images[1][0].verseRanges).toHaveLength(2);
});

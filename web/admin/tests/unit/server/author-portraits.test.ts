/**
 * Active portrait selection in admin (#3867): released transparent PNG for
 * manifest authors whose legacy JPEG is unchanged, versioned legacy JPEG for
 * replaced ones, plain legacy fallback outside the manifest — plus cache
 * coherence across uploads so a replacement is visible without staleness.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { sendMock } = vi.hoisted(() => ({ sendMock: vi.fn() }));

vi.mock("@aws-sdk/client-s3", () => ({
	S3Client: class {
		send = sendMock;
	},
	PutObjectCommand: class {
		constructor(public input: Record<string, unknown>) {}
	},
	DeleteObjectCommand: class {
		constructor(public input: Record<string, unknown>) {}
	},
	GetObjectCommand: class {
		constructor(public input: Record<string, unknown>) {}
	},
	HeadObjectCommand: class {
		constructor(public input: Record<string, unknown>) {}
	},
}));

vi.mock("@aws-sdk/s3-request-presigner", () => ({
	getSignedUrl: vi.fn(),
}));

vi.mock("@tanstack/react-start", () => ({
	createServerFn: () => ({
		validator: (validate: (data: unknown) => unknown) => ({
			handler:
				(fn: (args: { data: unknown }) => unknown) =>
				(args: { data: unknown }) =>
					fn({ data: validate(args.data) }),
		}),
		handler: (fn: () => unknown) => () => fn(),
	}),
}));

const RELEASE_ETAG = "0123456789abcdef0123456789abcdef";
const REPLACED_ETAG = "fedcba9876543210fedcba9876543210";
const PNG_KEY = "authors/caricatures/abc123/high-res/5.png";

function manifestBody() {
	return JSON.stringify({
		version: 1,
		portraits: { "5": { key: PNG_KEY, legacyEtag: RELEASE_ETAG } },
	});
}

function manifestGetObject(body = manifestBody()) {
	return {
		Body: { transformToString: () => Promise.resolve(body) },
	};
}

function getObjectCallCount() {
	return sendMock.mock.calls.filter(
		([command]) => command.constructor.name === "GetObjectCommand",
	).length;
}

async function loadS3() {
	vi.resetModules();
	const module = await import("~/server/s3");
	module.__resetPortraitCachesForTests();
	return module;
}

function routeSend(handlers: {
	onGet?: () => unknown;
	onHead?: (key: string) => unknown;
}) {
	sendMock.mockImplementation(
		(command: { constructor: { name: string }; input?: { Key?: string } }) => {
			const name = command.constructor.name;
			if (name === "GetObjectCommand") {
				if (handlers.onGet) return handlers.onGet();
				return Promise.resolve(manifestGetObject());
			}
			if (name === "HeadObjectCommand") {
				if (handlers.onHead) return handlers.onHead(command.input?.Key ?? "");
				return Promise.resolve({ ETag: `"${RELEASE_ETAG}"` });
			}
			return Promise.resolve({});
		},
	);
}

describe("active portrait resolution", () => {
	beforeEach(() => {
		sendMock.mockReset();
		vi.stubEnv("S3_ENDPOINT", "");
		vi.stubEnv("ASSETS_BASE_URL", "");
		vi.stubEnv("S3_BUCKET", "bucket-x");
		vi.stubEnv("AWS_REGION", "il-central-1");
		vi.stubEnv("S3_REGION", "");
	});

	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it("serves the released PNG when the legacy JPEG is unchanged", async () => {
		routeSend({});
		const { resolveAuthorPortraitUrl } = await loadS3();
		await expect(resolveAuthorPortraitUrl(5)).resolves.toBe(
			`https://bucket-x.s3.il-central-1.amazonaws.com/${PNG_KEY}`,
		);
	});

	it("serves the versioned legacy JPEG after a replacement", async () => {
		routeSend({
			onHead: () => Promise.resolve({ ETag: `"${REPLACED_ETAG}"` }),
		});
		const { resolveAuthorPortraitUrl } = await loadS3();
		await expect(resolveAuthorPortraitUrl(5)).resolves.toBe(
			`https://bucket-x.s3.il-central-1.amazonaws.com/authors/high-res/5.jpg?v=${REPLACED_ETAG}`,
		);
	});

	it("keeps the released PNG when the legacy probe fails", async () => {
		routeSend({
			onHead: () => Promise.reject(new Error("network down")),
		});
		const { resolveAuthorPortraitUrl } = await loadS3();
		await expect(resolveAuthorPortraitUrl(5)).resolves.toBe(
			`https://bucket-x.s3.il-central-1.amazonaws.com/${PNG_KEY}`,
		);
	});

	it("falls back to the legacy JPEG for authors outside the manifest", async () => {
		routeSend({
			onHead: () => Promise.resolve({ ETag: `"${REPLACED_ETAG}"` }),
		});
		const { resolveAuthorPortraitUrl } = await loadS3();
		// id 9 is not in the manifest — versioned fallback for cache-safe editing
		await expect(resolveAuthorPortraitUrl(9)).resolves.toBe(
			`https://bucket-x.s3.il-central-1.amazonaws.com/authors/high-res/9.jpg?v=${REPLACED_ETAG}`,
		);
	});

	it("serves the plain legacy URL when no object exists at all", async () => {
		routeSend({
			onHead: () => Promise.reject(new Error("NotFound")),
		});
		const { resolveAuthorPortraitUrl } = await loadS3();
		await expect(resolveAuthorPortraitUrl(9)).resolves.toBe(
			"https://bucket-x.s3.il-central-1.amazonaws.com/authors/high-res/9.jpg",
		);
	});

	it("falls back to legacy for every author when the manifest is absent", async () => {
		routeSend({
			onGet: () => Promise.reject(new Error("NoSuchKey")),
			onHead: () => Promise.resolve({ ETag: `"${REPLACED_ETAG}"` }),
		});
		const { resolveAuthorPortraitUrl } = await loadS3();
		await expect(resolveAuthorPortraitUrl(5)).resolves.toBe(
			`https://bucket-x.s3.il-central-1.amazonaws.com/authors/high-res/5.jpg?v=${REPLACED_ETAG}`,
		);
	});

	it.each([
		{
			reason: "an unsupported version",
			body: JSON.stringify({
				version: 2,
				portraits: { "5": { key: PNG_KEY, legacyEtag: RELEASE_ETAG } },
			}),
		},
		{
			reason: "a non-object portraits field",
			body: JSON.stringify({ version: 1, portraits: "invalid" }),
		},
	])("falls back to legacy when the manifest has $reason", async ({ body }) => {
		routeSend({
			onGet: () => Promise.resolve(manifestGetObject(body)),
			onHead: () => Promise.resolve({ ETag: `"${RELEASE_ETAG}"` }),
		});
		const { resolveAuthorPortraitUrl } = await loadS3();
		await expect(resolveAuthorPortraitUrl(5)).resolves.toBe(
			`https://bucket-x.s3.il-central-1.amazonaws.com/authors/high-res/5.jpg?v=${RELEASE_ETAG}`,
		);
	});

	it("falls back to legacy when the manifest object has no body", async () => {
		routeSend({
			onGet: () => Promise.resolve({}),
			onHead: () => Promise.resolve({ ETag: `"${REPLACED_ETAG}"` }),
		});
		const { resolveAuthorPortraitUrl } = await loadS3();
		await expect(resolveAuthorPortraitUrl(5)).resolves.toBe(
			`https://bucket-x.s3.il-central-1.amazonaws.com/authors/high-res/5.jpg?v=${REPLACED_ETAG}`,
		);
	});

	it("ignores malformed portrait entries while keeping valid manifest rows", async () => {
		const body = JSON.stringify({
			version: 1,
			portraits: {
				"5": { key: PNG_KEY, legacyEtag: RELEASE_ETAG },
				"6": { key: 6, legacyEtag: REPLACED_ETAG },
				"7": {
					key: "authors/caricatures/def456/high-res/7.png",
					legacyEtag: "not-an-etag",
				},
				"8": {
					key: "authors/caricatures/def456/high-res/8.png",
					legacyEtag: 42,
				},
			},
		});
		routeSend({
			onGet: () => Promise.resolve(manifestGetObject(body)),
			onHead: (key) => {
				if (key.endsWith("/5.jpg")) {
					return Promise.resolve({ ETag: `"${RELEASE_ETAG}"` });
				}
				return Promise.reject(new Error("NotFound"));
			},
		});
		const { resolveAuthorPortraitUrls } = await loadS3();
		await expect(resolveAuthorPortraitUrls([5, 6, 7, 8])).resolves.toEqual([
			`https://bucket-x.s3.il-central-1.amazonaws.com/${PNG_KEY}`,
			"https://bucket-x.s3.il-central-1.amazonaws.com/authors/high-res/6.jpg",
			"https://bucket-x.s3.il-central-1.amazonaws.com/authors/high-res/7.jpg",
			"https://bucket-x.s3.il-central-1.amazonaws.com/authors/high-res/8.jpg",
		]);
	});

	it("normalizes multipart ETags and treats malformed ETags as unprobeable", async () => {
		routeSend({
			onHead: (key) => {
				if (key.endsWith("/10.jpg")) {
					return Promise.resolve({
						ETag: `"${REPLACED_ETAG.toUpperCase()}-7"`,
					});
				}
				if (key.endsWith("/11.jpg")) {
					return Promise.resolve({ ETag: "not-an-etag" });
				}
				return Promise.resolve({ ETag: `"${REPLACED_ETAG}"` });
			},
		});
		const { resolveAuthorPortraitUrl } = await loadS3();
		await expect(resolveAuthorPortraitUrl(10)).resolves.toBe(
			`https://bucket-x.s3.il-central-1.amazonaws.com/authors/high-res/10.jpg?v=${REPLACED_ETAG}-7`,
		);
		await expect(resolveAuthorPortraitUrl(11)).resolves.toBe(
			"https://bucket-x.s3.il-central-1.amazonaws.com/authors/high-res/11.jpg",
		);
	});

	it("shares one in-flight manifest read across concurrent resolutions", async () => {
		routeSend({});
		const { resolveAuthorPortraitUrl } = await loadS3();
		const first = resolveAuthorPortraitUrl(5);
		const second = resolveAuthorPortraitUrl(6);
		expect(getObjectCallCount()).toBe(1);
		await expect(Promise.all([first, second])).resolves.toEqual([
			`https://bucket-x.s3.il-central-1.amazonaws.com/${PNG_KEY}`,
			`https://bucket-x.s3.il-central-1.amazonaws.com/authors/high-res/6.jpg?v=${RELEASE_ETAG}`,
		]);
	});

	it("reads the manifest once for a batch resolution", async () => {
		routeSend({});
		const { resolveAuthorPortraitUrls } = await loadS3();
		const urls = await resolveAuthorPortraitUrls([5, 5, 5]);
		expect(urls.every((url) => url.endsWith(".png"))).toBe(true);
		expect(getObjectCallCount()).toBe(1);
	});

	it("shows the replacement right after upload without a re-probe", async () => {
		routeSend({});
		const { resolveAuthorPortraitUrl, uploadAuthorImage } = await loadS3();
		// Baseline: PNG selected because the release JPEG is unchanged.
		await expect(resolveAuthorPortraitUrl(5)).resolves.toBe(
			`https://bucket-x.s3.il-central-1.amazonaws.com/${PNG_KEY}`,
		);
		// The write returns the replacement's fresh ETag; resolution must
		// switch to the versioned legacy JPEG immediately.
		sendMock.mockImplementation(
			(command: { constructor: { name: string } }) => {
				if (command.constructor.name === "PutObjectCommand") {
					return Promise.resolve({ ETag: `"${REPLACED_ETAG}"` });
				}
				if (command.constructor.name === "GetObjectCommand") {
					return Promise.resolve(manifestGetObject());
				}
				return Promise.resolve({ ETag: `"${REPLACED_ETAG}"` });
			},
		);
		await uploadAuthorImage({
			data: {
				authorId: 5,
				fileName: "new.jpg",
				contentType: "image/jpeg",
				base64Data: Buffer.from("jpeg").toString("base64"),
			},
		});
		await expect(resolveAuthorPortraitUrl(5)).resolves.toBe(
			`https://bucket-x.s3.il-central-1.amazonaws.com/authors/high-res/5.jpg?v=${REPLACED_ETAG}`,
		);
	});

	it("still writes replacements to the legacy key, never the PNG asset", async () => {
		routeSend({});
		const { uploadAuthorImage } = await loadS3();
		sendMock.mockImplementation(() =>
			Promise.resolve({ ETag: `"${REPLACED_ETAG}"` }),
		);
		await uploadAuthorImage({
			data: {
				authorId: 5,
				fileName: "new.jpg",
				contentType: "image/jpeg",
				base64Data: Buffer.from("jpeg").toString("base64"),
			},
		});
		const put = sendMock.mock.calls.find(
			([command]) => command.constructor.name === "PutObjectCommand",
		);
		expect(put?.[0].input.Key).toBe("authors/high-res/5.jpg");
	});
});

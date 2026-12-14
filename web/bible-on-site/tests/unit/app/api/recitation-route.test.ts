/** @jest-environment node */
jest.mock("@/data/perek-dto", () => ({ getPerekByPerekId: jest.fn() }));

import { createHash } from "node:crypto";
import { brotliCompressSync } from "node:zlib";
import { GET } from "@/app/api/recitation/[perekId]/route";
import { getPerekByPerekId } from "@/data/perek-dto";
import packageJson from "../../../../package.json";

const originalEnv = process.env;
const chapter = () => ({
	perekId: 1,
	recitation: {
		version: 1,
		audioSha256: "a".repeat(64),
		textSha256: createHash("sha256").update("1:1:בראשית").digest("hex"),
		durationMs: 5000,
		audioUrl:
			"https://bible-on-site-assets.s3.il-central-1.amazonaws.com/recordings/1_record.mp3",
		alignmentStatus: "ready",
	},
	pesukim: [
		{
			segments: [
				{
					type: "qri",
					value: "בראשית",
					recordingTimeFrame: { from: "00:00:01.442", to: "00:00:02.144" },
				},
			],
		},
	],
});

const derivedKey = Symbol.for("bible-on-site.warm-derived");
const globalStore = globalThis as Record<symbol, unknown>;
const strippedChapter = () => {
	const data = chapter();
	delete (data.pesukim[0].segments[0] as { recordingTimeFrame?: unknown })
		.recordingTimeFrame;
	return data;
};
const unrecordedStrippedChapter = () => {
	const data = strippedChapter() as Omit<
		ReturnType<typeof strippedChapter>,
		"recitation"
	> & { recitation?: unknown };
	delete data.recitation;
	return data;
};
const derivedTrack = (overrides: Record<string, unknown> = {}) => ({
	perekId: 1,
	version: 1,
	audioKey: "recordings/1_record.mp3",
	audioSha256: "a".repeat(64),
	textSha256: chapter().recitation.textSha256,
	durationMs: 5000,
	alignmentStatus: "ready",
	words: [{ pasuk: 1, segment: 1, text: "בראשית", startMs: 1442, endMs: 2144 }],
	...overrides,
});
const seedDerived = (tracks: unknown[]) => {
	const derived = {
		corpusSha256: "test",
		perakim: [],
		pesukim: [],
		recitations: tracks,
	};
	Reflect.set(globalStore, derivedKey, derived);
};

const request = (perekId = "1") =>
	GET(new Request(`http://localhost/api/recitation/${perekId}`), {
		params: Promise.resolve({ perekId }),
	});
beforeEach(() => {
	Reflect.deleteProperty(globalThis, derivedKey);
	process.env = { ...originalEnv };
	delete process.env.S3_ENDPOINT;
	delete process.env.S3_BUCKET;
	delete process.env.S3_REGION;
	(getPerekByPerekId as jest.Mock).mockReturnValue(chapter());
});
afterEach(() => {
	Reflect.deleteProperty(globalThis, derivedKey);
	process.env = originalEnv;
	jest.restoreAllMocks();
});

test("uses canonical segment timestamps without public sidecar files", async () => {
	const response = await request();
	expect(response.headers.get("X-Website-Version")).toBe(packageJson.version);
	const data = await response.json();
	expect(data.audioUrl).toBe(chapter().recitation.audioUrl);
	expect(data.words).toEqual([
		{ pasuk: 1, segment: 1, text: "בראשית", startMs: 1442, endMs: 2144 },
	]);
	process.env.S3_ENDPOINT = "http://localhost:4566/";
	process.env.S3_BUCKET = "bible-on-site-assets-test";
	expect((await (await request()).json()).audioUrl).toBe(
		"http://localhost:4566/bible-on-site-assets-test/recordings/1_record.mp3",
	);
});

test("warm-derived timings serve a stripped runtime corpus", async () => {
	(getPerekByPerekId as jest.Mock).mockReturnValue(strippedChapter());
	seedDerived([
		derivedTrack({
			sourceMetadata: brotliCompressSync(
				JSON.stringify({
					acceptancePolicy: { version: 1, diagnostics: { anchorCoverage: 1 } },
				}),
			).toString("base64"),
		}),
	]);
	const response = await request();
	expect(response.status).toBe(200);
	const data = await response.json();
	expect(data.words).toEqual([
		{ pasuk: 1, segment: 1, text: "בראשית", startMs: 1442, endMs: 2144 },
	]);
	expect(data.audioUrl).toBe(chapter().recitation.audioUrl);
	expect(data.acceptancePolicy).toEqual({
		version: 1,
		diagnostics: { anchorCoverage: 1 },
	});
});

test("warm-derived timings preserve a corrected recording object key", async () => {
	const sha = "a".repeat(64);
	const correctedKey = `recordings/corrected/${sha}/1_record.mp3`;
	const stripped = strippedChapter();
	stripped.recitation.audioUrl = `https://bible-on-site-assets.s3.il-central-1.amazonaws.com/${correctedKey}`;
	(getPerekByPerekId as jest.Mock).mockReturnValue(stripped);
	seedDerived([derivedTrack({ audioKey: correctedKey })]);
	const response = await request();
	expect(response.status).toBe(200);
	expect((await response.json()).audioUrl).toBe(stripped.recitation.audioUrl);
});

test("warm-derived object keys must agree with the stripped corpus", async () => {
	jest.spyOn(console, "error").mockImplementation(() => {});
	(getPerekByPerekId as jest.Mock).mockReturnValue(strippedChapter());
	seedDerived([
		derivedTrack({
			audioKey: `recordings/corrected/${"a".repeat(64)}/1_record.mp3`,
		}),
	]);
	expect((await request()).status).toBe(500);
});

test("warm-derived pending tracks reconstruct unaligned canonical placeholders", async () => {
	const stripped = strippedChapter();
	stripped.recitation.alignmentStatus = "pending";
	(getPerekByPerekId as jest.Mock).mockReturnValue(stripped);
	seedDerived([derivedTrack({ alignmentStatus: "pending", words: [] })]);
	const response = await request();
	expect(response.status).toBe(200);
	expect((await response.json()).words).toEqual([
		{ pasuk: 1, segment: 1, text: "בראשית", startMs: null, endMs: null },
	]);
});

test("an unrecorded stripped perek still returns 404 from complete warm-derived data", async () => {
	const stripped = unrecordedStrippedChapter();
	(getPerekByPerekId as jest.Mock).mockReturnValue(stripped);
	seedDerived([]);
	expect((await request()).status).toBe(404);
});

test("warm-derived cannot invent a recording the corpus does not publish", async () => {
	jest.spyOn(console, "error").mockImplementation(() => {});
	const stripped = unrecordedStrippedChapter();
	(getPerekByPerekId as jest.Mock).mockReturnValue(stripped);
	seedDerived([derivedTrack()]);
	expect((await request()).status).toBe(500);
});

test("warm-derived timings cannot survive changed canonical text", async () => {
	jest.spyOn(console, "error").mockImplementation(() => {});
	const stripped = strippedChapter();
	stripped.pesukim[0].segments[0].value = "שונה";
	(getPerekByPerekId as jest.Mock).mockReturnValue(stripped);
	seedDerived([derivedTrack()]);
	expect((await request()).status).toBe(500);
});

test("an unrecorded stripped perek still returns 404 without warm-derived data", async () => {
	const stripped = unrecordedStrippedChapter();
	(getPerekByPerekId as jest.Mock).mockReturnValue(stripped);
	expect((await request()).status).toBe(404);
});

test("a stripped runtime corpus fails closed without warm-derived timings", async () => {
	jest.spyOn(console, "error").mockImplementation(() => {});
	(getPerekByPerekId as jest.Mock).mockReturnValue(strippedChapter());
	expect((await request()).status).toBe(500);
});

test("a recorded perek missing from warm-derived data cannot be hidden", async () => {
	jest.spyOn(console, "error").mockImplementation(() => {});
	(getPerekByPerekId as jest.Mock).mockReturnValue(strippedChapter());
	seedDerived([]);
	expect((await request()).status).toBe(500);
});

test("warm-derived metadata must agree with the stripped corpus", async () => {
	jest.spyOn(console, "error").mockImplementation(() => {});
	(getPerekByPerekId as jest.Mock).mockReturnValue(strippedChapter());
	seedDerived([derivedTrack({ durationMs: 5001 })]);
	expect((await request()).status).toBe(500);
});

test.each(["0", "930", "../1", "1.0", "01"])(
	"invalid chapter %s cannot access data",
	async (id) => {
		expect((await request(id)).status).toBe(400);
		expect(getPerekByPerekId).not.toHaveBeenCalled();
	},
);
test("missing recording metadata returns 404", async () => {
	(getPerekByPerekId as jest.Mock).mockReturnValue({
		...chapter(),
		recitation: undefined,
	});
	expect((await request()).status).toBe(404);
});
test("changed canonical text cannot reuse stale timing metadata", async () => {
	jest.spyOn(console, "error").mockImplementation(() => {});
	const data = chapter();
	data.pesukim[0].segments[0].value = "שונה";
	(getPerekByPerekId as jest.Mock).mockReturnValue(data);
	expect((await request()).status).toBe(500);
});
test("ready chapters cannot contain unaligned placeholders", async () => {
	jest.spyOn(console, "error").mockImplementation(() => {});
	const data = chapter();
	data.pesukim[0].segments[0].recordingTimeFrame = {
		from: "00:00:00",
		to: "00:00:00",
	};
	(getPerekByPerekId as jest.Mock).mockReturnValue(data);
	expect((await request()).status).toBe(500);
});

test("qri segments without Hebrew letters do not create recording words", async () => {
	const data = chapter();
	data.pesukim[0].segments.push({
		type: "qri",
		value: "׀",
		recordingTimeFrame: { from: "00:00:02.144", to: "00:00:02.500" },
	});
	(getPerekByPerekId as jest.Mock).mockReturnValue(data);
	const response = await request();
	expect(response.status).toBe(200);
	expect((await response.json()).words).toEqual([
		{ pasuk: 1, segment: 1, text: "בראשית", startMs: 1442, endMs: 2144 },
	]);
});

test.each(["00:60:00", "00:00:60", "1:02:03", "00:00:01.44", "invalid"])(
	"invalid canonical recording timestamp %s returns a safe server error",
	async (timestamp) => {
		jest.spyOn(console, "error").mockImplementation(() => {});
		const data = chapter();
		data.pesukim[0].segments[0].recordingTimeFrame.from = timestamp;
		(getPerekByPerekId as jest.Mock).mockReturnValue(data);
		expect((await request()).status).toBe(500);
	},
);

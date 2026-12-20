/** @jest-environment node */
import type { WarmDerived } from "@/data/db/warm-derived";
import { recordingKey } from "@/lib/recitation";
import { recitationPackage, recordingUrl } from "@/lib/recitation-package";

const derivedKey = Symbol.for("bible-on-site.warm-derived");
const environment = process.env;
const globalStore = globalThis as Record<symbol, unknown>;

type ComputedTrack = ReturnType<typeof recitationPackage>["tracks"][number];

function derivedFrom(tracks: ComputedTrack[]): WarmDerived {
	return {
		corpusSha256: "test",
		perakim: [],
		pesukim: [],
		// The stored artifact strips the deploy-time URL origin; the consumer
		// re-attaches the immutable object key using live storage settings.
		recitations: tracks.map(({ audioUrl, ...track }) => ({
			version: 1,
			audioKey: recordingKey(track.perekId, track.audioSha256, audioUrl),
			...track,
		})),
	};
}

beforeEach(() => {
	process.env = { ...environment };
	delete process.env.ASSETS_BASE_URL;
	delete process.env.S3_ENDPOINT;
	delete process.env.S3_BUCKET;
	delete process.env.S3_REGION;
});
afterEach(() => {
	Reflect.deleteProperty(globalThis, derivedKey);
	process.env = environment;
});

describe("recitationPackage with the build artifact", () => {
	it("preserves a corrected edition object key while re-deriving its origin", () => {
		process.env.ASSETS_BASE_URL = "https://cdn.example";
		const sha = "c".repeat(64);
		const canonical = `https://bible-on-site-assets.s3.il-central-1.amazonaws.com/recordings/corrected/${sha}/294_record.mp3`;
		expect(recordingUrl(294, sha, canonical)).toBe(
			`https://cdn.example/recordings/corrected/${sha}/294_record.mp3`,
		);
		expect(recordingUrl(294, sha)).toBe(
			"https://cdn.example/recordings/294_record.mp3",
		);
		expect(() =>
			recordingUrl(294, sha, canonical.replace(sha, "0".repeat(64))),
		).toThrow("Invalid recording object key");
		expect(() => recordingUrl(294, "not-a-sha", canonical)).toThrow(
			"Invalid recitation audio hash",
		);
	});

	it("re-attaches runtime recording URLs to stored tracks", () => {
		process.env.ASSETS_BASE_URL = "https://cdn.example";
		globalStore[derivedKey] = derivedFrom([
			{
				perekId: 2,
				audioUrl: `https://build-time.invalid/recordings/corrected/${"a".repeat(64)}/2_record.mp3`,
				audioSha256: "a".repeat(64),
				textSha256: "b".repeat(64),
				durationMs: 5000,
				alignmentStatus: "ready",
				words: [
					{
						pasuk: 1,
						segment: 1,
						text: "בראשית",
						startMs: 101,
						endMs: 599,
					},
				],
			},
		]);
		expect(recitationPackage().tracks).toEqual([
			{
				perekId: 2,
				audioUrl: `https://cdn.example/recordings/corrected/${"a".repeat(64)}/2_record.mp3`,
				audioSha256: "a".repeat(64),
				textSha256: "b".repeat(64),
				durationMs: 5000,
				alignmentStatus: "ready",
				words: [
					{ pasuk: 1, segment: 1, text: "בראשית", startMs: 101, endMs: 599 },
				],
			},
		]);
	});

	it("produces a body byte-identical to the computed package", () => {
		// The artifact path must serialize exactly like the live computation —
		// same key order, same values — so response bodies and etags stay stable.
		const computed = recitationPackage();
		globalStore[derivedKey] = derivedFrom(computed.tracks);
		expect(JSON.stringify(recitationPackage())).toBe(JSON.stringify(computed));
	}, 30_000);
});

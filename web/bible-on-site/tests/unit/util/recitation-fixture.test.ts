import type { Pasuk } from "../../../src/data/db/tanah-view-types";
import { parseRecitation } from "../../../src/lib/recitation";
import {
	canonicalRecitationTextSha256,
	createRecitationFixtureManifest,
	createSeededRecitationFixture,
	findPerekInSefer,
	RECITATION_FIXTURE_DURATION_MS,
	recitationFixtureAvailability,
	seededRecitationWords,
	spokenCanonicalWords,
} from "../../util/playwright/recitation-fixture";

const pesukim: Pasuk[] = [
	{
		segments: [
			{ type: "qri", value: "בראשית" },
			{ type: "qri", value: "ברא" },
			{ type: "stuma" },
			{ type: "qri", value: "-" },
			{ type: "ktiv", value: "כתיב", qriOffset: 1 },
			{ type: "qri", value: "את" },
		],
	},
	{
		segments: [
			{ type: "qri", value: "ובוא" },
			{ type: "qri", value: "כל" },
		],
	},
	{
		segments: [
			{ type: "qri", value: "השלום" },
			{ type: "qri", value: "אחרון" },
		],
	},
];

describe("recitation fixture", () => {
	it("extracts exactly the spoken Hebrew qri words in canonical order", () => {
		expect(spokenCanonicalWords(pesukim)).toEqual([
			{ pasuk: 1, segment: 1, text: "בראשית" },
			{ pasuk: 1, segment: 2, text: "ברא" },
			{ pasuk: 1, segment: 6, text: "את" },
			{ pasuk: 2, segment: 1, text: "ובוא" },
			{ pasuk: 2, segment: 2, text: "כל" },
			{ pasuk: 3, segment: 1, text: "השלום" },
			{ pasuk: 3, segment: 2, text: "אחרון" },
		]);
	});

	it("creates deterministic non-overlapping timings with the final pasuk near the fixture end", () => {
		const first = seededRecitationWords(pesukim);
		const second = seededRecitationWords(pesukim);
		expect(first).toEqual(second);
		expect(first).toHaveLength(spokenCanonicalWords(pesukim).length);
		expect(first[0].startMs).toBe(500);
		for (const [index, word] of first.entries()) {
			expect(word.endMs).toBeGreaterThan(word.startMs);
			if (index > 0)
				expect(word.startMs).toBeGreaterThanOrEqual(first[index - 1].endMs);
		}
		expect(first[first.length - 1].endMs).toBe(
			RECITATION_FIXTURE_DURATION_MS - 500,
		);
	});

	it("rejects a duration too short for every canonical word", () => {
		expect(() => seededRecitationWords(pesukim, 1001)).toThrow(
			"duration cannot fit",
		);
	});

	it("binds the canonical text identity used by production validation", () => {
		expect(canonicalRecitationTextSha256(pesukim)).toMatch(/^[a-f0-9]{64}$/);
		expect(canonicalRecitationTextSha256(pesukim)).toBe(
			canonicalRecitationTextSha256(pesukim.map((pasuk) => ({ ...pasuk }))),
		);
	});

	for (const format of ["mp3", "ogg-opus"] as const) {
		it(`creates a valid deterministic ${format} manifest`, () => {
			const manifest = createRecitationFixtureManifest({
				perekId: 829,
				pesukim,
				format,
			});
			expect(() => parseRecitation(manifest, 829, pesukim)).not.toThrow();
			expect(manifest.durationMs).toBe(RECITATION_FIXTURE_DURATION_MS);
			const audioUrl = new URL(manifest.audioUrl);
			expect(audioUrl.hostname).toBe("127.0.0.1");
			expect(audioUrl.port).not.toBe("");
			expect(audioUrl.pathname).toBe("/recordings/829_record.mp3");
			if (format === "ogg-opus") {
				expect(manifest.playback?.format).toBe("ogg-opus");
				expect(manifest.playback?.audioUrl).toContain(
					`${audioUrl.origin}/recordings/opus-24k/`,
				);
			} else {
				expect(manifest.playback).toBeUndefined();
			}
		});
	}

	it("binds manifest audio URLs to a caller-owned fixture origin", () => {
		const manifest = createRecitationFixtureManifest({
			perekId: 829,
			pesukim,
			audioOrigin: "http://127.0.0.1:49123",
		});
		expect(new URL(manifest.audioUrl).origin).toBe("http://127.0.0.1:49123");
		expect(() => parseRecitation(manifest, 829, pesukim)).not.toThrow();
	});

	it("builds one seeded relationship shared by routes and real-device proxying", () => {
		const seeded = createSeededRecitationFixture(829, {
			audioOrigin: "http://127.0.0.1:49124",
		});
		expect(seeded.audio.path).toBe(new URL(seeded.manifest.audioUrl).pathname);
		expect(seeded.audio.bytes.length).toBeGreaterThan(1000);
		expect(seeded.audio.contentType).toBe("audio/mpeg");
		expect(findPerekInSefer(seeded.sefer, 829)?.perek.recitation).toMatchObject(
			{
				audioUrl: seeded.manifest.audioUrl,
				alignmentStatus: "ready",
			},
		);
		expect(() =>
			parseRecitation(
				seeded.manifest,
				829,
				findPerekInSefer(seeded.sefer, 829)?.perek.pesukim ?? [],
			),
		).not.toThrow();
	});

	it("creates a valid pending manifest without timings or derived playback", () => {
		const manifest = createRecitationFixtureManifest({
			perekId: 829,
			pesukim,
			alignment: "pending",
		});
		expect(() => parseRecitation(manifest, 829, pesukim)).not.toThrow();
		expect(manifest.alignmentStatus).toBe("pending");
		expect(manifest.playback).toBeUndefined();
		expect(
			manifest.words.every(
				(word) => word.startMs === null && word.endMs === null,
			),
		).toBe(true);
	});

	it("copies only availability metadata into the browser sefer payload", () => {
		const manifest = createRecitationFixtureManifest({ perekId: 829, pesukim });
		expect(recitationFixtureAvailability(manifest)).toEqual({
			version: 1,
			audioUrl: manifest.audioUrl,
			audioSha256: manifest.audioSha256,
			textSha256: manifest.textSha256,
			durationMs: manifest.durationMs,
			alignmentStatus: "ready",
		});
	});

	it("finds perakim in plain and split sefer payloads", () => {
		const perek = { header: "", date: [], star_rise: [], pesukim };
		expect(
			findPerekInSefer(
				{
					name: "ספר",
					tanachUsName: "Book",
					helek: "תורה",
					pesukimCount: 3,
					perekFrom: 10,
					perekTo: 10,
					perakim: [perek],
				},
				10,
			)?.perek,
		).toBe(perek);
		expect(
			findPerekInSefer(
				{
					name: "שמואל",
					helek: "נביאים",
					pesukimCount: 3,
					perekFrom: 1,
					perekTo: 2,
					additionals: [
						{
							helek: "נביאים",
							letter: "א",
							name: "שמואל א",
							tanachUsName: "I Samuel",
							pesukimCount: 3,
							perekFrom: 1,
							perekTo: 1,
							perakim: [],
						},
						{
							helek: "נביאים",
							letter: "ב",
							name: "שמואל ב",
							tanachUsName: "II Samuel",
							pesukimCount: 3,
							perekFrom: 2,
							perekTo: 2,
							perakim: [perek],
						},
					],
				},
				2,
			)?.perek,
		).toBe(perek);
	});
});

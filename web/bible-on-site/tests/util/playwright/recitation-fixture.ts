import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import type { Page } from "@playwright/test";
import type {
	Pasuk,
	Perek,
	RecitationRecording,
	SefarimItem,
} from "../../../src/data/db/tanah-view-types";
import type { Recitation } from "../../../src/lib/recitation";
import { webServerPort, webServerUrl } from "./server-endpoint";
import { TestType } from "./types";

export const RECITATION_FIXTURE_DURATION_MS = 120_000;

const FIRST_WORD_MS = 500;
const FINAL_TAIL_MS = 500;
const NOMINAL_WORD_MS = 180;
const NOMINAL_VERSE_GAP_MS = 120;

function fixtureAudioOrigin() {
	return webServerUrl(webServerPort(TestType.E2E));
}

const audioFixtures = {
	mp3: {
		bytes: readFileSync(
			resolve(process.cwd(), "../../data/recitation/fixtures/silence-120s.mp3"),
		),
		contentType: "audio/mpeg",
	},
	"ogg-opus": {
		bytes: readFileSync(
			resolve(process.cwd(), "../../data/recitation/fixtures/silence-120s.ogg"),
		),
		contentType: "audio/ogg",
	},
} as const;

export type RecitationFixtureFormat = keyof typeof audioFixtures;
export type RecitationFixtureAlignment = "ready" | "pending";

export interface SpokenCanonicalWord {
	pasuk: number;
	segment: number;
	text: string;
}

export interface TimedCanonicalWord extends SpokenCanonicalWord {
	startMs: number;
	endMs: number;
}

function sha256(bytes: Uint8Array) {
	return createHash("sha256").update(bytes).digest("hex");
}

function hasHebrewLetter(value: string) {
	for (const char of value) {
		const code = char.codePointAt(0);
		if (code !== undefined && code >= 0x05d0 && code <= 0x05ea) return true;
	}
	return false;
}

/** Canonical spoken qri segments in exact reading order. */
export function spokenCanonicalWords(pesukim: Pasuk[]): SpokenCanonicalWord[] {
	return pesukim.flatMap((verse, pasukIndex) =>
		verse.segments.flatMap((segment, segmentIndex) =>
			segment.type === "qri" && hasHebrewLetter(segment.value)
				? [
						{
							pasuk: pasukIndex + 1,
							segment: segmentIndex + 1,
							text: segment.value,
						},
					]
				: [],
		),
	);
}

/** The text identity the recitation pipeline and loader bind to a manifest. */
export function canonicalRecitationTextSha256(pesukim: Pasuk[]) {
	return sha256(
		Buffer.from(
			spokenCanonicalWords(pesukim)
				.map((word) => `${word.pasuk}:${word.segment}:${word.text}`)
				.join("\n"),
		),
	);
}

/**
 * Deterministic timing for a synthetic chapter. Early pesukim start promptly
 * so interaction tests can observe highlights; unused recording span is moved
 * before the final pasuk, so resuming from the final pasuk reaches the end of
 * the two-minute fixture quickly instead of testing a long silence tail.
 */
export function seededRecitationWords(
	pesukim: Pasuk[],
	durationMs = RECITATION_FIXTURE_DURATION_MS,
): TimedCanonicalWord[] {
	const canonical = spokenCanonicalWords(pesukim);
	if (canonical.length === 0)
		throw new Error("Recitation fixture requires spoken canonical words");
	const verses = [...new Set(canonical.map((word) => word.pasuk))];
	const availableMs = durationMs - FIRST_WORD_MS - FINAL_TAIL_MS;
	if (availableMs <= 0)
		throw new Error("Recitation fixture duration is too short");
	const nominalMs =
		canonical.length * NOMINAL_WORD_MS +
		Math.max(0, verses.length - 1) * NOMINAL_VERSE_GAP_MS;
	const scale = Math.min(1, availableMs / nominalMs);
	const wordMs = Math.max(1, Math.floor(NOMINAL_WORD_MS * scale));
	const verseGapMs = Math.max(0, Math.floor(NOMINAL_VERSE_GAP_MS * scale));
	const usedMs =
		canonical.length * wordMs + Math.max(0, verses.length - 1) * verseGapMs;
	if (usedMs > availableMs)
		throw new Error(
			"Recitation fixture duration cannot fit the canonical words",
		);
	const spareMs = availableMs - usedMs;
	const words: TimedCanonicalWord[] = [];
	let cursorMs = FIRST_WORD_MS;
	for (const [verseIndex, pasuk] of verses.entries()) {
		if (verseIndex === verses.length - 1 && verses.length > 1)
			cursorMs += spareMs;
		for (const word of canonical.filter((entry) => entry.pasuk === pasuk)) {
			const startMs = cursorMs;
			const endMs = startMs + wordMs;
			words.push({ ...word, startMs, endMs });
			cursorMs = endMs;
		}
		if (verseIndex < verses.length - 1) cursorMs += verseGapMs;
	}
	return words;
}

/** A complete deterministic manifest bound to the checked-in fixture audio. */
export function createRecitationFixtureManifest({
	perekId,
	pesukim,
	format = "mp3",
	alignment = "ready",
	audioOrigin = fixtureAudioOrigin(),
}: {
	perekId: number;
	pesukim: Pasuk[];
	format?: RecitationFixtureFormat;
	alignment?: RecitationFixtureAlignment;
	/** Loopback origin that will serve the checked-in audio bytes. */
	audioOrigin?: string;
}): Recitation {
	const words = seededRecitationWords(pesukim);
	const mp3Sha256 = sha256(audioFixtures.mp3.bytes);
	const opusSha256 = sha256(audioFixtures["ogg-opus"].bytes);
	const origin = audioOrigin;
	const playback =
		format === "ogg-opus"
			? {
					format: "ogg-opus" as const,
					bitrate: 24000,
					audioSha256: opusSha256,
					audioUrl: `${origin}/recordings/opus-24k/${opusSha256}.ogg`,
				}
			: undefined;
	const manifest: Recitation = {
		version: 1,
		perekId,
		audioUrl: `${origin}/recordings/${perekId}_record.mp3`,
		audioSha256: mp3Sha256,
		textSha256: canonicalRecitationTextSha256(pesukim),
		durationMs: RECITATION_FIXTURE_DURATION_MS,
		alignmentStatus: "ready",
		words,
		playback,
	};
	if (alignment === "ready") return manifest;
	return {
		...manifest,
		playback: undefined,
		alignmentStatus: alignment,
		words: words.map(({ startMs: _startMs, endMs: _endMs, ...word }) => ({
			...word,
			startMs: null,
			endMs: null,
		})),
	};
}

/** Availability metadata stored in the browser's stripped sefer payload. */
export function recitationFixtureAvailability(
	manifest: Recitation,
): RecitationRecording {
	return {
		version: manifest.version,
		audioUrl: manifest.audioUrl,
		audioSha256: manifest.audioSha256,
		textSha256: manifest.textSha256,
		durationMs: manifest.durationMs,
		alignmentStatus: manifest.alignmentStatus,
	};
}

interface PerekContainer {
	perekFrom: number;
	perakim: Perek[];
}

function perekContainers(sefer: SefarimItem): PerekContainer[] {
	return "perakim" in sefer ? [sefer] : [...sefer.additionals];
}

/** Locate a canonical perek inside either a plain or split sefer payload. */
export function findPerekInSefer(sefer: SefarimItem, perekId: number) {
	for (const container of perekContainers(sefer)) {
		const index = perekId - container.perekFrom;
		if (index >= 0 && index < container.perakim.length) {
			return { container, index, perek: container.perakim[index] };
		}
	}
	return null;
}

function generatedSefarimDirectory() {
	return resolve(process.cwd(), "public/generated/sefarim");
}

function readGeneratedSefer(filename: string): SefarimItem {
	return JSON.parse(
		brotliDecompressSync(
			readFileSync(join(generatedSefarimDirectory(), filename)),
		).toString("utf8"),
	) as SefarimItem;
}

export interface SeededRecitationFixture {
	filename: string;
	sefer: SefarimItem;
	manifest: Recitation;
	audio: {
		path: string;
		bytes: Uint8Array;
		contentType: string;
	};
}

function loadGeneratedFixturePerek(perekId: number) {
	const catalog = JSON.parse(
		readFileSync(
			resolve(process.cwd(), "src/data/db/client-catalog.generated.json"),
			"utf8",
		),
	) as {
		books: { perekFrom: number; perekTo: number; file: string }[];
	};
	const book = catalog.books.find(
		(candidate) =>
			perekId >= candidate.perekFrom && perekId <= candidate.perekTo,
	);
	if (!book)
		throw new Error(`Generated reader catalog does not cover perek ${perekId}`);
	const filename = book.file.split("/").pop();
	if (!filename)
		throw new Error(`Generated reader catalog has invalid file ${book.file}`);
	const sefer = readGeneratedSefer(filename);
	const found = findPerekInSefer(sefer, perekId);
	if (!found)
		throw new Error(
			`Generated reader asset for perek ${perekId} was not found; the reader catalog generator must run before E2E`,
		);
	return { filename, sefer, ...found };
}

/**
 * Build the complete deterministic fixture relationship once so Playwright
 * page routes and real-device proxy verification cannot drift apart.
 */
export function createSeededRecitationFixture(
	perekId: number,
	{
		format = "mp3",
		alignment = "ready",
		audioOrigin = fixtureAudioOrigin(),
	}: {
		format?: RecitationFixtureFormat;
		alignment?: RecitationFixtureAlignment;
		audioOrigin?: string;
	} = {},
): SeededRecitationFixture {
	const loaded = loadGeneratedFixturePerek(perekId);
	const manifest = createRecitationFixtureManifest({
		perekId,
		pesukim: loaded.perek.pesukim,
		format,
		alignment,
		audioOrigin,
	});
	loaded.perek.recitation = recitationFixtureAvailability(manifest);
	const fixture = audioFixtures[format];
	const audioPath =
		format === "ogg-opus"
			? `/recordings/opus-24k/${sha256(fixture.bytes)}.ogg`
			: `/recordings/${perekId}_record.mp3`;
	return {
		filename: loaded.filename,
		sefer: loaded.sefer,
		manifest,
		audio: {
			path: audioPath,
			bytes: fixture.bytes,
			contentType: fixture.contentType,
		},
	};
}

async function routeSeferPayload(
	page: Page,
	filename: string,
	sefer: SefarimItem,
) {
	await page.route(`**/generated/sefarim/${filename}`, (route) =>
		route.fulfill({ json: sefer }),
	);
}

/**
 * Seed a complete browser-visible recitation relationship: the generated
 * sefer payload marks the perek recorded, the manifest API serves synthetic
 * deterministic word timings, and the media URL serves checked-in silence.
 * No production recording metadata or network audio is involved.
 */
export async function seedRecitationFixture(
	page: Page,
	perekId: number,
	{
		format = "mp3",
		alignment = "ready",
	}: {
		format?: RecitationFixtureFormat;
		alignment?: RecitationFixtureAlignment;
	} = {},
): Promise<Recitation> {
	const seeded = createSeededRecitationFixture(perekId, { format, alignment });
	await routeSeferPayload(page, seeded.filename, seeded.sefer);
	await page.route(`**/api/recitation/${perekId}`, (route) =>
		route.fulfill({ json: seeded.manifest }),
	);
	await page.route(`**${seeded.audio.path}`, (route) =>
		route.fulfill({
			body: Buffer.from(seeded.audio.bytes),
			contentType: seeded.audio.contentType,
			headers: { "content-length": String(seeded.audio.bytes.length) },
		}),
	);
	return seeded.manifest;
}

/** Force the recorded/no-recorded boundary independent of production data. */
export async function seedMissingRecitationFixture(
	page: Page,
	perekId: number,
) {
	const loaded = loadGeneratedFixturePerek(perekId);
	delete loaded.perek.recitation;
	await routeSeferPayload(page, loaded.filename, loaded.sefer);
}

import { createHash } from "node:crypto";
import { brotliDecompressSync } from "node:zlib";
import { warmDerived } from "@/data/db/warm-derived";
import type { PerekObj } from "@/data/perek-dto";
import { assetsUrl } from "./assets-url";
import { parseRecitation, recordingKey } from "./recitation";
import { opusPlayback } from "./recitation-playback";

function milliseconds(value: string): number {
	if (
		typeof value !== "string" ||
		!/^\d{2}:[0-5]\d:[0-5]\d(?:\.\d{3})?$/.test(value)
	)
		throw new Error("Invalid recording timestamp");
	const [hours, minutes, seconds] = value.split(":");
	return Math.round(
		(Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000,
	);
}

function hasHebrewLetter(value: string) {
	for (const char of value) {
		const code = char.codePointAt(0);
		if (code !== undefined && code >= 0x05d0 && code <= 0x05ea) return true;
	}
	return false;
}

function canonicalWords(pesukim: PerekObj["pesukim"]) {
	return pesukim.flatMap((verse, p) =>
		verse.segments.flatMap((segment, s) =>
			segment.type === "qri" && hasHebrewLetter(segment.value)
				? [{ pasuk: p + 1, segment: s + 1, text: segment.value }]
				: [],
		),
	);
}

function canonicalTextSha256(pesukim: PerekObj["pesukim"]) {
	return createHash("sha256")
		.update(
			canonicalWords(pesukim)
				.map((word) => `${word.pasuk}:${word.segment}:${word.text}`)
				.join("\n"),
		)
		.digest("hex");
}

function loadArtifactRecitation(
	perek: Pick<PerekObj, "perekId" | "pesukim" | "recitation">,
) {
	const derived = warmDerived();
	if (!derived) return undefined;
	const track = derived.recitations.find(
		(candidate) => candidate.perekId === perek.perekId,
	);
	if (!track) {
		if (perek.recitation)
			throw new Error("Recorded perek is missing from warm-derived data");
		return null;
	}
	if (!perek.recitation)
		throw new Error("Warm-derived data has a recording the corpus lacks");
	for (const field of [
		"version",
		"audioSha256",
		"textSha256",
		"durationMs",
		"alignmentStatus",
	] as const) {
		if (track[field] !== perek.recitation[field])
			throw new Error("Warm-derived recording metadata differs from corpus");
	}
	if (
		track.audioKey !==
		recordingKey(
			perek.perekId,
			perek.recitation.audioSha256,
			perek.recitation.audioUrl,
		)
	)
		throw new Error("Warm-derived recording object key differs from corpus");
	if (canonicalTextSha256(perek.pesukim) !== track.textSha256)
		throw new Error("Canonical text changed after alignment");
	const words =
		track.alignmentStatus === "ready"
			? track.words
			: canonicalWords(perek.pesukim).map((word) => ({
					...word,
					startMs: null,
					endMs: null,
				}));
	const {
		words: _trackWords,
		sourceMetadata: packedSourceMetadata,
		audioKey,
		...trackMetadata
	} = track;
	const sourceMetadata = packedSourceMetadata
		? JSON.parse(
				brotliDecompressSync(
					Buffer.from(packedSourceMetadata, "base64"),
				).toString("utf8"),
			)
		: {};
	return parseRecitation(
		{
			...trackMetadata,
			...sourceMetadata,
			version: track.version,
			perekId: perek.perekId,
			audioUrl: assetsUrl(audioKey),
			audioSha256: track.audioSha256,
			textSha256: track.textSha256,
			durationMs: track.durationMs,
			alignmentStatus: track.alignmentStatus,
			words,
			playback: opusPlayback(perek.perekId, track.audioSha256),
		},
		perek.perekId,
		perek.pesukim,
	);
}

/** Read recording metadata and timings, preferring the validated build artifact. */
export function loadRecitation(
	perek: Pick<PerekObj, "perekId" | "pesukim" | "recitation">,
) {
	const artifact = loadArtifactRecitation(perek);
	if (artifact !== undefined) return artifact;
	if (!perek.recitation) return null;
	const words = perek.pesukim.flatMap((verse, p) =>
		verse.segments.flatMap((segment, s) => {
			if (segment.type !== "qri" || !hasHebrewLetter(segment.value)) return [];
			if (!segment.recordingTimeFrame)
				throw new Error("Canonical qri segment is missing recordingTimeFrame");
			const start = milliseconds(segment.recordingTimeFrame.from);
			const end = milliseconds(segment.recordingTimeFrame.to);
			return [
				{
					pasuk: p + 1,
					segment: s + 1,
					text: segment.value,
					startMs: end > start ? start : null,
					endMs: end > start ? end : null,
				},
			];
		}),
	);
	if (canonicalTextSha256(perek.pesukim) !== perek.recitation.textSha256)
		throw new Error("Canonical text changed after alignment");
	return parseRecitation(
		{
			...perek.recitation,
			perekId: perek.perekId,
			words,
			playback: opusPlayback(perek.perekId, perek.recitation.audioSha256),
		},
		perek.perekId,
		perek.pesukim,
	);
}

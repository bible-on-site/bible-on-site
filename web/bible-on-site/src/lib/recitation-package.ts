import { warmDerived } from "@/data/db/warm-derived";
import { getPerekByPerekId } from "@/data/perek-dto";
import { assetsUrl } from "./assets-url";
import { recordingKey } from "./recitation";
import { loadRecitation } from "./recitation-loader";

export function recordingUrl(
	perekId: number,
	audioSha256: string,
	sourceUrl?: string,
) {
	return assetsUrl(recordingKey(perekId, audioSha256, sourceUrl));
}

/** Independent app extension: only approved intervals leave the canonical DB. */
export function recitationPackage() {
	// The validated track metadata is corpus-deterministic, so production
	// serves the build artifact; `audioUrl` stays runtime-derived from the
	// live storage settings and is re-attached here in the same key order the
	// computed path produces — the response body is byte-identical (#2997).
	const derived = warmDerived();
	if (derived) {
		return {
			version: 1,
			tracks: derived.recitations.map((track) => ({
				perekId: track.perekId,
				audioUrl: assetsUrl(track.audioKey),
				audioSha256: track.audioSha256,
				textSha256: track.textSha256,
				durationMs: track.durationMs,
				alignmentStatus: track.alignmentStatus,
				words: track.alignmentStatus === "ready" ? track.words : [],
			})),
		};
	}
	const tracks = [];
	for (let perekId = 1; perekId <= 929; perekId++) {
		const data = loadRecitation(getPerekByPerekId(perekId));
		if (!data) continue;
		tracks.push({
			perekId,
			audioUrl: recordingUrl(perekId, data.audioSha256, data.audioUrl),
			audioSha256: data.audioSha256,
			textSha256: data.textSha256,
			durationMs: data.durationMs,
			alignmentStatus: data.alignmentStatus,
			words: data.alignmentStatus === "ready" ? data.words : [],
		});
	}
	return { version: 1, tracks };
}

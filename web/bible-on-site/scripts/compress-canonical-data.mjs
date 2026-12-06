import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants } from "node:zlib";

// The server reads this Brotli copy instead of the 40 MB original: a cold file
// cache made the first Sefer request wait ~1s on the raw read (issue #2881).
// Runtime scripture does not need recitation alignment diagnostics or per-word
// timing objects. Production serves the validated timing data from
// warm-derived.generated.json.br instead, while this copy keeps the small
// published-recording metadata callers use for availability. The generated
// recitationSha256 binds the full source recording manifest and timing sequence
// back into this corpus's digest, so a metadata- or timing-only source change
// still invalidates the warm artifact.
const source = new URL(
	"../src/data/db/sefaria-dump-5784-sivan-4.tanah_view.json",
	import.meta.url,
);

const RECORDING_FIELDS = [
	"version",
	"audioUrl",
	"audioSha256",
	"textSha256",
	"durationMs",
	"alignmentStatus",
];

function assertRecording(recording) {
	for (const field of RECORDING_FIELDS) {
		if (recording?.[field] === undefined)
			throw new Error(`Canonical recording is missing ${field}`);
	}
}

function stableJson(value) {
	if (Array.isArray(value)) return value.map(stableJson);
	if (!value || typeof value !== "object") return value;
	return Object.fromEntries(
		Object.entries(value)
			.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
			.map(([key, child]) => [key, stableJson(child)]),
	);
}

/** Fingerprint the exact source recording manifest and canonical timing sequence. */
export function recitationSha256(perek) {
	const timings = [];
	for (const [pasukIndex, pasuk] of (perek.pesukim ?? []).entries()) {
		for (const [segmentIndex, segment] of pasuk.segments.entries()) {
			if (segment.type !== "qri") continue;
			const timing = segment.recordingTimeFrame;
			if (!timing?.from || !timing?.to)
				throw new Error("Canonical qri segment is missing recordingTimeFrame");
			timings.push([
				pasukIndex + 1,
				segmentIndex + 1,
				segment.value,
				timing.from,
				timing.to,
			]);
		}
	}
	return createHash("sha256")
		.update(
			JSON.stringify(stableJson({ recitation: perek.recitation, timings })),
		)
		.digest("hex");
}

/** Remove recitation payload bulk while preserving scripture and availability metadata. */
export function stripRuntimeRecitationData(value) {
	if (Array.isArray(value)) return value.map(stripRuntimeRecitationData);
	if (!value || typeof value !== "object") return value;
	const entries = [];
	for (const [key, child] of Object.entries(value)) {
		if (key === "recordingTimeFrame") continue;
		if (key === "recitation" && child && typeof child === "object") {
			assertRecording(child);
			entries.push([
				key,
				{
					version: child.version,
					audioUrl: child.audioUrl,
					audioSha256: child.audioSha256,
					textSha256: child.textSha256,
					durationMs: child.durationMs,
					alignmentStatus: child.alignmentStatus,
					recitationSha256: recitationSha256({ ...value, recitation: child }),
				},
			]);
			continue;
		}
		entries.push([key, stripRuntimeRecitationData(child)]);
	}
	return Object.fromEntries(entries);
}

function scanCanonical(
	value,
	scan = { scripture: 0, recordings: 0, timings: 0 },
) {
	if (Array.isArray(value)) {
		for (const child of value) scanCanonical(child, scan);
		return scan;
	}
	if (!value || typeof value !== "object") return scan;
	if (["qri", "ktiv", "stuma", "ptuha"].includes(value.type))
		scan.scripture += 1;
	if (value.recordingTimeFrame) scan.timings += 1;
	if (value.recitation) scan.recordings += 1;
	for (const child of Object.values(value)) scanCanonical(child, scan);
	return scan;
}

function validateStrippedCorpus(original, stripped) {
	const before = scanCanonical(original);
	const after = scanCanonical(stripped);
	if (
		before.scripture !== after.scripture ||
		before.recordings !== after.recordings ||
		after.timings !== 0 ||
		before.timings === 0
	)
		throw new Error(
			`Runtime canonical transform mismatch: scripture ${before.scripture}/${after.scripture}, recordings ${before.recordings}/${after.recordings}, timings ${before.timings}/${after.timings}`,
		);
}

function main() {
	const bytes = readFileSync(source);
	const original = JSON.parse(bytes.toString("utf8"));
	const stripped = stripRuntimeRecitationData(original);
	validateStrippedCorpus(original, stripped);
	const runtimeBytes = Buffer.from(JSON.stringify(stripped));
	writeFileSync(
		new URL(`${source.href}.br`),
		brotliCompressSync(runtimeBytes, {
			params: {
				[constants.BROTLI_PARAM_QUALITY]: 9,
				[constants.BROTLI_PARAM_SIZE_HINT]: runtimeBytes.length,
			},
		}),
	);
	console.log(
		`Wrote runtime canonical corpus: ${(bytes.length / 1024 / 1024).toFixed(1)} MB source, ${(runtimeBytes.length / 1024 / 1024).toFixed(1)} MB stripped JSON`,
	);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

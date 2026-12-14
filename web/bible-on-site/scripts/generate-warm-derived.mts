/**
 * Precomputes the deterministic warm-up data behind GET /api/health/ready
 * (issue #2997): the perek/pasuk search indexes and the recitation track
 * metadata are pure functions of the raw canonical corpus, but building them
 * costs ~2.5 s of synchronous CPU on every cold start — several times more on
 * the 0.5 vCPU task. This script runs the SAME production functions at build
 * time (every validation — word timing order, canonical text hash, recording
 * manifest — now fails the build rather than a deployment) and writes
 * `warm-derived.generated.json.br` next to the compressed runtime corpus.
 * The server verifies the artifact's `corpusSha256` against the shipped
 * corpus bytes. Although runtime scripture no longer carries timing objects,
 * compress-canonical-data embeds a per-recording manifest and timing
 * fingerprint in the stripped corpus, so metadata- or timing-only source
 * edits still invalidate this artifact. Provenance fields needed by the exact
 * public perek payload stay compressed per recording rather than re-expanding
 * them into resident memory.
 *
 * Runs in `prebuild` after compress-canonical-data.mjs produced the corpus
 * .br; cwd must be the website package so src modules resolve data the same
 * way the standalone server does.
 */

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants } from "node:zlib";
import {
	WARM_DERIVED_ARTIFACT_PATH,
	WARM_DERIVED_CORPUS_PATH,
} from "../src/data/db/warm-derived";

// The compressed runtime corpus intentionally omits recordingTimeFrame bulk.
// Build recitation timings from the raw canonical JSON instead; IS_TEST_ENV is
// the existing sefarim.ts branch that reads that raw module and also prevents
// a previously generated artifact from seeding this run's "live" compute.
process.env.NODE_ENV = "production";
process.env.IS_TEST_ENV = "1";
// Recitation object keys are stored without an origin and re-derived at runtime
// from live storage settings; the placeholder only needs to pass URL validation.
process.env.ASSETS_BASE_URL = "https://warm-derived.invalid";

const website = fileURLToPath(new URL("..", import.meta.url));
const corpusBr = readFileSync(`${website}/${WARM_DERIVED_CORPUS_PATH}`);

const { getPerekIndex, getPasukIndex } = await import(
	"../src/lib/search/corpus"
);
const { getPerekByPerekId } = await import("../src/data/perek-dto");
const { recordingKey } = await import("../src/lib/recitation");
const { loadRecitation } = await import("../src/lib/recitation-loader");

const publicFields = new Set([
	"perekId",
	"version",
	"audioUrl",
	"audioSha256",
	"textSha256",
	"durationMs",
	"alignmentStatus",
	"words",
	"playback",
]);
const recitations = [];
for (let perekId = 1; perekId <= 929; perekId++) {
	const data = loadRecitation(getPerekByPerekId(perekId));
	if (!data) continue;
	const sourceMetadata = Object.fromEntries(
		Object.entries(data).filter(([key]) => !publicFields.has(key)),
	);
	const words = data.alignmentStatus === "ready" ? data.words : [];
	recitations.push({
		perekId,
		version: data.version,
		audioKey: recordingKey(perekId, data.audioSha256, data.audioUrl),
		audioSha256: data.audioSha256,
		textSha256: data.textSha256,
		durationMs: data.durationMs,
		alignmentStatus: data.alignmentStatus,
		words,
		...(Object.keys(sourceMetadata).length
			? {
					sourceMetadata: brotliCompressSync(JSON.stringify(sourceMetadata), {
						params: { [constants.BROTLI_PARAM_QUALITY]: 9 },
					}).toString("base64"),
				}
			: {}),
	});
}

const artifact = {
	corpusSha256: createHash("sha256").update(corpusBr).digest("hex"),
	perakim: getPerekIndex(),
	pesukim: getPasukIndex(),
	recitations,
};

// Sanity bounds, not a schema: absurd sizes mean the corpus or a helper
// regressed — fail the build before a bad artifact ships.
if (
	artifact.perakim.length !== 929 ||
	artifact.pesukim.length < 20_000 ||
	artifact.recitations.length === 0
)
	throw new Error(
		`Warm-derived data looks wrong: ${artifact.perakim.length} perakim, ${artifact.pesukim.length} pesukim, ${artifact.recitations.length} recitations`,
	);

const json = Buffer.from(JSON.stringify(artifact));
writeFileSync(
	`${website}/${WARM_DERIVED_ARTIFACT_PATH}`,
	brotliCompressSync(json, {
		params: {
			[constants.BROTLI_PARAM_QUALITY]: 9,
			[constants.BROTLI_PARAM_SIZE_HINT]: json.length,
		},
	}),
);
console.log(
	`Wrote ${WARM_DERIVED_ARTIFACT_PATH}: ${artifact.pesukim.length} pesukim, ${artifact.recitations.length} recitations`,
);

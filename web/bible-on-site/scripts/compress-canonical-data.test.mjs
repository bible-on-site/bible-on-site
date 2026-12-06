import assert from "node:assert/strict";
import test from "node:test";
import {
	recitationSha256,
	stripRuntimeRecitationData,
} from "./compress-canonical-data.mjs";

const perek = {
	header: "בריאת העולם",
	recitation: {
		version: 1,
		audioUrl: "https://assets.example/recordings/1_record.mp3",
		audioSha256: "a".repeat(64),
		textSha256: "b".repeat(64),
		durationMs: 5000,
		alignmentStatus: "ready",
		pipeline: { version: 3 },
		acceptancePolicy: {
			humanReviews: [{ candidateWords: [{ text: "בראשית" }] }],
		},
	},
	pesukim: [
		{
			segments: [
				{
					type: "qri",
					value: "בְּרֵאשִׁית",
					recordingTimeFrame: { from: "00:00:00.101", to: "00:00:00.599" },
				},
				{ type: "ktiv", value: "בראשית", qriOffset: 1 },
			],
		},
	],
};

test("strips timing objects and recitation diagnostics while preserving scripture and metadata", () => {
	const stripped = stripRuntimeRecitationData({ perakim: [perek] }).perakim[0];
	assert.deepEqual(stripped.pesukim, [
		{
			segments: [
				{ type: "qri", value: "בְּרֵאשִׁית" },
				{ type: "ktiv", value: "בראשית", qriOffset: 1 },
			],
		},
	]);
	assert.equal(stripped.recitation.audioSha256, "a".repeat(64));
	assert.equal(stripped.recitation.alignmentStatus, "ready");
	assert.match(stripped.recitation.recitationSha256, /^[a-f0-9]{64}$/);
	assert.equal(stripped.recitation.pipeline, undefined);
	assert.equal(stripped.recitation.acceptancePolicy, undefined);
});

test("recording fingerprint changes with any metadata or timing value", () => {
	const changedTiming = structuredClone(perek);
	changedTiming.pesukim[0].segments[0].recordingTimeFrame.to = "00:00:00.600";
	assert.notEqual(recitationSha256(changedTiming), recitationSha256(perek));
	const changedMetadata = structuredClone(perek);
	changedMetadata.recitation.acceptancePolicy.humanReviews = [];
	assert.notEqual(recitationSha256(changedMetadata), recitationSha256(perek));
});

test("source recordings and timings are required", () => {
	assert.throws(
		() => stripRuntimeRecitationData({ recitation: { version: 1 } }),
		/missing audioUrl/,
	);
	const missing = structuredClone(perek);
	delete missing.pesukim[0].segments[0].recordingTimeFrame;
	assert.throws(() => recitationSha256(missing), /missing recordingTimeFrame/);
});

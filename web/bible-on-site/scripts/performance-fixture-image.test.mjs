import assert from "node:assert/strict";
import test from "node:test";
import {
	fixtureImageOptimizerUrl,
	imageFixtureVerificationRequired,
	verifyOptimizedFixtureImage,
} from "./performance-fixture-image.mjs";

const fixtureEnv = {
	S3_ENDPOINT: "http://localhost:4566/",
	S3_BUCKET: "bible-on-site-assets-test",
};

test("imageFixtureVerificationRequired only runs for explicitly provisioned performance jobs", () => {
	assert.equal(
		imageFixtureVerificationRequired({ PERF_REQUIRE_IMAGE_FIXTURE: "1" }),
		true,
	);
	assert.equal(
		imageFixtureVerificationRequired({ PERF_REQUIRE_IMAGE_FIXTURE: "true" }),
		false,
	);
	assert.equal(imageFixtureVerificationRequired({}), false);
});

test("fixtureImageOptimizerUrl targets the seeded portrait through the local optimizer", () => {
	assert.equal(
		fixtureImageOptimizerUrl("http://127.0.0.1:3001/", fixtureEnv),
		"http://127.0.0.1:3001/_next/image?url=http%3A%2F%2Flocalhost%3A4566%2Fbible-on-site-assets-test%2Fauthors%2Fhigh-res%2F1.jpg&w=128&q=75",
	);
});

test("verifyOptimizedFixtureImage accepts an optimized image response", async () => {
	const calls = [];
	const result = await verifyOptimizedFixtureImage(
		"http://127.0.0.1:3001",
		fixtureEnv,
		async (url, options) => {
			calls.push([url, options]);
			return new Response(new Uint8Array([1, 2, 3]), {
				status: 200,
				headers: { "content-type": "image/webp" },
			});
		},
	);

	assert.equal(calls.length, 1);
	assert.equal(calls[0][1].cache, "no-store");
	assert.equal(result.contentType, "image/webp");
	assert.equal(result.byteLength, 3);
});

test("verifyOptimizedFixtureImage rejects an optimizer error", async () => {
	await assert.rejects(
		verifyOptimizedFixtureImage(
			"http://127.0.0.1:3001",
			fixtureEnv,
			async () => new Response("missing", { status: 404 }),
		),
		/HTTP 404/,
	);
});

test("verifyOptimizedFixtureImage rejects a non-image response", async () => {
	await assert.rejects(
		verifyOptimizedFixtureImage(
			"http://127.0.0.1:3001",
			fixtureEnv,
			async () =>
				new Response("error", {
					status: 200,
					headers: { "content-type": "text/plain" },
				}),
		),
		/text\/plain/,
	);
});

test("verifyOptimizedFixtureImage requires the fixture bucket configuration", async () => {
	await assert.rejects(
		verifyOptimizedFixtureImage(
			"http://127.0.0.1:3001",
			{ S3_ENDPOINT: "http://localhost:4566" },
			async () => new Response(new Uint8Array([1])),
		),
		/requires S3_BUCKET/,
	);
});

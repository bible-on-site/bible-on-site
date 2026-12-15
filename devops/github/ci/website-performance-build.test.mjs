import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseDocument } from "yaml";

const document = parseDocument(
	readFileSync(
		new URL("../../../.github/workflows/ci.yml", import.meta.url),
		"utf8",
	),
);
assert.deepEqual(document.errors, []);
const workflow = document.toJS();
const steps = workflow.jobs.website_performance.steps;
const build = steps.find((step) => step.id === "bun-build");

test("the performance production build uses the local asset endpoint it serves", () => {
	assert.ok(
		build,
		"website_performance must identify its production build step",
	);
	assert.equal(build.env?.S3_ENDPOINT, "http://localhost:4566");
	assert.equal(build.env?.S3_BUCKET, "bible-on-site-assets-test");
	assert.match(build.run, /bun run build/);

	const testEnv = readFileSync(
		new URL("../../../web/bible-on-site/.test.env", import.meta.url),
		"utf8",
	);
	assert.match(testEnv, /^S3_ENDPOINT=http:\/\/localhost:4566$/m);
	assert.match(testEnv, /^S3_BUCKET=bible-on-site-assets-test$/m);
});

test("the performance job initializes RustFS and seeds it before building", () => {
	const rustfs = steps.find((step) => step.id === "rustfs");
	assert.ok(rustfs, "website_performance must start RustFS");
	assert.equal(rustfs.background, true);
	assert.match(rustfs.run, /docker compose .* up -d --wait --wait-timeout 180/);
	assert.match(rustfs.run, /rustfs-init/);

	const rustfsIndex = steps.indexOf(rustfs);
	const waitIndex = steps.findIndex((step) => step.wait === "rustfs");
	const seedIndex = steps.findIndex(
		(step) => step.name === "Populate S3 test assets",
	);
	const buildIndex = steps.indexOf(build);
	assert.ok(waitIndex > rustfsIndex);
	assert.ok(seedIndex > waitIndex);
	assert.ok(buildIndex > seedIndex);
	assert.equal(
		steps[seedIndex]["working-directory"],
		`\${{ env.DATA_DIRECTORY }}`,
	);
	assert.match(steps[seedIndex].run, /cargo make s3-populate-test/);
});

test("the performance job builds both fixture seeders without depending on perushim availability", () => {
	const crates = steps.find((step) => step.id === "crates");
	assert.ok(crates, "website_performance must pre-build the data seeders");
	assert.equal(crates.background, true);
	assert.match(
		crates.run,
		/cargo build --release -p db-populator -p s3-populator/,
	);

	const cratesWaitIndex = steps.findIndex((step) => step.wait === "crates");
	const seedIndex = steps.findIndex(
		(step) => step.name === "Populate S3 test assets",
	);
	assert.ok(cratesWaitIndex > steps.indexOf(crates));
	assert.ok(seedIndex > cratesWaitIndex);

	for (const uses of [
		"dtolnay/rust-toolchain@stable",
		"taiki-e/install-action@v2",
		"Swatinem/rust-cache@v2",
	]) {
		const step = steps.find((candidate) => candidate.uses === uses);
		assert.ok(step, `${uses} must exist in website_performance`);
		assert.equal(
			step.if,
			undefined,
			`${uses} must not depend on perushim data`,
		);
	}
});

test("the provisioned CI performance suite explicitly requires the image fixture", () => {
	const perf = steps.find((step) => step.id === "bun-perf-test");
	assert.ok(
		perf,
		"website_performance must identify its performance test step",
	);
	assert.equal(perf.env?.PERF_REQUIRE_IMAGE_FIXTURE, "1");
	assert.ok(steps.indexOf(perf) > steps.indexOf(build));
});

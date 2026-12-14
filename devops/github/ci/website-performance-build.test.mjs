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
const build = workflow.jobs.website_performance.steps.find(
	(step) => step.id === "bun-build",
);

test("the performance production build uses the local asset endpoint it serves", () => {
	assert.ok(build, "website_performance must identify its production build step");
	assert.equal(build.env?.S3_ENDPOINT, "http://localhost:4566");
	assert.match(build.run, /bun run build/);
});

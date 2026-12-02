import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

const workflowText = readFileSync(
	new URL("../../../.github/workflows/shared-dockerize.yml", import.meta.url),
	"utf8",
);
const workflow = parse(workflowText);
const steps = workflow.jobs.package.steps;
const buildxStep = steps.find(
	(entry) => entry.name === "Set up Docker Buildx (cache exporter)",
);
const dockerizeStep = steps.find((entry) =>
	entry.name?.startsWith("Dockerize "),
);

test("only the API uses a cache-exporting container builder", () => {
	assert.ok(buildxStep, "the API Buildx setup step must exist");
	assert.equal(buildxStep.if, "${{ env.IS_CARGO == 'true' }}");
	assert.match(dockerizeStep.run, /steps\.buildx_container\.outputs\.name/);
	assert.match(dockerizeStep.run, /type=gha,scope=\$\{CACHE_SCOPE\}/);
});

test("the website builds directly into the Docker daemon without a remote deps cache", () => {
	assert.match(dockerizeStep.run, /--builder default/);
	assert.doesNotMatch(dockerizeStep.run, /deps_cache|website-deps-cache/);
	assert.ok(
		!steps.some((entry) => entry.name?.includes("website dependency cache")),
		"website dependency cache steps must stay removed",
	);
	assert.doesNotMatch(workflowText, /website-deps-cache/);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { parse } from "yaml";

const workflow = parse(
	readFileSync(
		new URL("../../../.github/workflows/app-package.yml", import.meta.url),
		"utf8",
	),
);

const largeUploads = [
	["package_windows", "Upload MSIX artifact"],
	["package_android", "Upload AAB artifact"],
	["package_ios", "Upload IPA artifact"],
];

describe("app package artifact compression", () => {
	test("multi-GB package uploads skip recompressing already compressed bytes", () => {
		for (const [jobName, stepName] of largeUploads) {
			const step = workflow.jobs?.[jobName]?.steps?.find(
				(candidate) => candidate.name === stepName,
			);
			assert.ok(step, `${jobName} must keep ${stepName}`);
			assert.equal(step.uses, "actions/upload-artifact@v7");
			assert.equal(
				step.with?.["compression-level"],
				0,
				`${jobName}/${stepName} must not zlib-recompress multi-GB compressed packages`,
			);
		}
	});
});

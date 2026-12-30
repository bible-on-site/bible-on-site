import assert from "node:assert/strict";
import { test } from "node:test";
import {
	buildChildEnv,
	escapeDecode,
	inputEnvName,
	makeLineTransformer,
	parseCommand,
	transformLine,
} from "./filtered-action-runner.mjs";

test("escapeDecode reverses the actions/core escaping", () => {
	assert.equal(escapeDecode("plain"), "plain");
	assert.equal(escapeDecode("line1%0Aline2"), "line1\nline2");
	assert.equal(escapeDecode("cr%0Dlf"), "cr\rlf");
	assert.equal(escapeDecode("100%25"), "100%");
	// Encoded-percent-then-text round-trips: original `%0A` (literal text)
	// encodes to %250A and must decode back to the literal, not a newline.
	assert.equal(escapeDecode("%250A"), "%0A");
});

test("parseCommand reads bare and property-carrying commands", () => {
	assert.deepEqual(parseCommand("::notice::hello"), { command: "notice", message: "hello" });
	assert.deepEqual(parseCommand("::warning file=x.ts,line=3::oops"), {
		command: "warning",
		message: "oops",
	});
	assert.equal(parseCommand("plain output"), null);
	assert.equal(parseCommand("::set-env name=x::y"), null);
});

test("transformLine demotes every notice to decoded plain text", () => {
	assert.deepEqual(transformLine("::notice::Submitting snapshot..."), ["Submitting snapshot..."]);
	const blob = "::notice::{\"manifests\":%0A  \"a\"%0A}";
	assert.deepEqual(transformLine(blob), ['{"manifests":\n  "a"\n}']);
});

test("transformLine demotes the documented no-package false positive", () => {
	const line =
		"::warning::No package found for component in dependency graph app/BibleOnSite/BibleOnSite.csproj: 11.0.101 net11.0-android unknown - DotNet";
	const [out] = transformLine(line);
	assert.ok(out.startsWith("No package found for component in dependency graph"));
	assert.ok(!out.startsWith("::"));
});

test("transformLine passes unknown warnings, errors and structural commands through untouched", () => {
	for (const line of [
		"::warning::Component Detection download failed: HTTP 502",
		"::error::Failed to submit snapshot",
		"::group::scan",
		"::endgroup::",
		"::set-output name=x::y",
		"plain stdout text",
	]) {
		assert.deepEqual(transformLine(line), [line]);
	}
});

test("makeLineTransformer joins chunks and flushes the partial tail", () => {
	const written = [];
	const transformer = makeLineTransformer((line) => written.push(line));
	transformer.push("::notice::Submitting snap");
	transformer.push("shot...\nplain\n::warning::No pack");
	transformer.push("age found for component in dependency graph x\n");
	transformer.flush();
	assert.deepEqual(written, [
		"Submitting snapshot...",
		"plain",
		"No package found for component in dependency graph x",
	]);
});

test("inputEnvName matches the actions/core lookup contract", () => {
	assert.equal(inputEnvName("fail-on-empty"), "INPUT_FAIL-ON-EMPTY");
	assert.equal(inputEnvName("correlator"), "INPUT_CORRELATOR");
	assert.equal(inputEnvName("snapshot-sha"), "INPUT_SNAPSHOT-SHA");
});

test("buildChildEnv overlays inputs without mutating the base", () => {
	const base = { PATH: "/bin", EXISTING: "1" };
	const env = buildChildEnv(base, { correlator: "nuget", "fail-on-empty": "true" });
	assert.equal(env.INPUT_CORRELATOR, "nuget");
	assert.equal(env["INPUT_FAIL-ON-EMPTY"], "true");
	assert.equal(env.EXISTING, "1");
	assert.deepEqual(base, { PATH: "/bin", EXISTING: "1" });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
	extractJacksonExclusions,
	globMatches,
	isCorruptJsonPath,
	parsesAsJson,
	validateCorruptFixtureSync,
} from "./codacy-fixture-sync.mjs";

const INVALID_JSON = "{{{ deliberately corrupt";
const VALID_JSON = '{"valid":true}';

function validate(yaml, files, contents = {}) {
	return validateCorruptFixtureSync({
		yaml,
		files,
		readFile: (file) => contents[file] ?? null,
		fileExists: (file) => Object.hasOwn(contents, file),
	});
}

function configWithEngine(engine, fixture) {
	return [
		"engines:",
		"  metric:",
		"    enabled: false",
		`  ${engine}:`,
		"    exclude_paths:",
		`      - "${fixture}"`,
		"",
	].join("\n");
}

describe("codacy-fixture-sync yaml extraction", () => {
	it("extracts jacksonlinter and legacy jackson block-list entries", () => {
		const yaml = [
			"engines:",
			"  jacksonlinter:",
			"    exclude_paths:",
			'      - "one.corrupt.json"',
			"  jackson:",
			"    exclude_paths:",
			'      - "two.corrupt.json"',
		].join("\n");
		assert.deepEqual(extractJacksonExclusions(yaml), {
			jacksonlinter: ["one.corrupt.json"],
			jackson: ["two.corrupt.json"],
		});
	});

	it("extracts inline entries and ignores comments", () => {
		const yaml = 'engines:\n  jacksonlinter:\n    exclude_paths: ["one.corrupt.json", \'two.corrupt.json\']\n';
		assert.deepEqual(extractJacksonExclusions(yaml).jacksonlinter, [
			"one.corrupt.json",
			"two.corrupt.json",
		]);
	});

	it("extracts quoted block entries with inline comments", () => {
		const yaml = [
			"engines:",
			"  jacksonlinter:",
			"    exclude_paths:",
			'      - "one.corrupt.json" # deliberate parser fixture',
			"      - 'two.corrupt.json' # deliberate parser fixture",
		].join("\n");
		assert.deepEqual(extractJacksonExclusions(yaml).jacksonlinter, [
			"one.corrupt.json",
			"two.corrupt.json",
		]);
	});

	it("parses same-indentation and deeper block sequences identically", () => {
		const deeper = [
			"engines:",
			"  jacksonlinter:",
			"    exclude_paths:",
			'      - "one.corrupt.json"',
			'      - "two.corrupt.json"',
		].join("\n");
		const sameIndentation = [
			"engines:",
			"  jacksonlinter:",
			"    exclude_paths:",
			'    - "one.corrupt.json"',
			'    - "two.corrupt.json"',
		].join("\n");
		assert.deepEqual(extractJacksonExclusions(sameIndentation), extractJacksonExclusions(deeper));
	});

	it("parses quoted engine keys and multiline flow sequences", () => {
		const yaml = [
			"engines:",
			'  "jacksonlinter":',
			"    exclude_paths: [",
			'      "one.corrupt.json",',
			"      'two.corrupt.json',",
			"    ]",
		].join("\n");
		assert.deepEqual(extractJacksonExclusions(yaml).jacksonlinter, [
			"one.corrupt.json",
			"two.corrupt.json",
		]);
	});

	it("fails loudly for malformed YAML", () => {
		assert.throws(() => extractJacksonExclusions("engines: [\n"), /not valid YAML/);
	});

	it("fails loudly for structurally invalid exclusion lists", () => {
		assert.throws(
			() => extractJacksonExclusions("engines:\n  jacksonlinter:\n    exclude_paths: scalar\n"),
			/exclude_paths must be a YAML sequence/,
		);
		assert.throws(
			() => extractJacksonExclusions("engines:\n  jacksonlinter:\n    exclude_paths:\n      - 1\n"),
			/entries must be strings/,
		);
	});
});

describe("codacy-fixture-sync glob and fixture recognition", () => {
	it("matches exact paths, recursive globs and single-component wildcards", () => {
		assert.equal(globMatches("app/x.corrupt.json", "app/x.corrupt.json"), true);
		assert.equal(globMatches("**/*.corrupt.json", "app/deep/x.corrupt.json"), true);
		assert.equal(globMatches("app/*.corrupt.json", "app/deep/x.corrupt.json"), false);
		assert.equal(globMatches("app/x?.corrupt.json", "app/x1.corrupt.json"), true);
	});

	it("recognizes only the deliberate corrupt-json naming convention", () => {
		assert.equal(isCorruptJsonPath("app/x.corrupt.json"), true);
		assert.equal(isCorruptJsonPath("app/x.invalid.json"), false);
		assert.equal(isCorruptJsonPath("app/x.corrupt.json5"), false);
		assert.equal(parsesAsJson(VALID_JSON), true);
		assert.equal(parsesAsJson(INVALID_JSON), false);
	});
});

describe("codacy-fixture-sync validation", () => {
	const fixture = "app-android/app/src/test/resources/migration/bookmarked-perek-names.corrupt.json";

	it("passes an invalid fixture covered by jacksonlinter", () => {
		assert.deepEqual(
			validate(configWithEngine("jacksonlinter", fixture), [fixture], { [fixture]: INVALID_JSON }),
			[],
		);
	});

	it("passes coverage through a recursive corrupt-fixture glob", () => {
		assert.deepEqual(
			validate(configWithEngine("jacksonlinter", "**/*.corrupt.json"), [fixture], {
				[fixture]: INVALID_JSON,
			}),
			[],
		);
	});

	it("fails an invalid fixture with no correct engine coverage", () => {
		const findings = validate("engines: {}\n", [fixture], { [fixture]: INVALID_JSON });
		assert.equal(findings.length, 1);
		assert.match(findings[0], /engines\.jacksonlinter\.exclude_paths/);
	});

	it("explains that the legacy jackson key is silently ignored", () => {
		const findings = validate(configWithEngine("jackson", fixture), [fixture], {
			[fixture]: INVALID_JSON,
		});
		assert.equal(findings.length, 1);
		assert.match(findings[0], /silently ignored/);
	});

	it("fails a valid JSON file using the corrupt-fixture name", () => {
		const findings = validate(configWithEngine("jacksonlinter", fixture), [fixture], {
			[fixture]: VALID_JSON,
		});
		assert.equal(findings.length, 2);
		assert.match(findings[0], /JSON\.parse accepts/);
		assert.match(findings[1], /valid JSON/);
	});

	it("fails stale exact exclusions and exclusions hiding valid JSON", () => {
		assert.match(
			validate(configWithEngine("jacksonlinter", fixture), [], {})[0],
			/stale jacksonlinter exclusion/,
		);
		assert.match(
			validate(configWithEngine("jacksonlinter", fixture), [], { [fixture]: VALID_JSON })[0],
			/hides a file that is valid JSON/,
		);
	});
});

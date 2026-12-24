#!/usr/bin/env node
/**
 * Keeps deliberately corrupt JSON fixtures synchronized with Codacy's
 * Jackson Linter exclusion contract.
 *
 * Exact parity evidence: #4288's corrupt migration fixture produced
 * `jackson_parse-error` until `.codacy.yml` excluded that one fixture under
 * `engines.jacksonlinter.exclude_paths`. The engine key is `jacksonlinter`;
 * `jackson` is silently ignored by Codacy. This hook therefore verifies both
 * directions: every tracked `*.corrupt.json` is invalid JSON and covered by
 * the correct engine key, and every exact corrupt-fixture exclusion still
 * points at an existing invalid fixture.
 * Evidence: https://github.com/bible-on-site/bible-on-site/pull/4288#issuecomment-8003015553
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

// pre-commit's node hook environments expose additional_dependencies through
// NODE_PATH. Node ESM imports intentionally ignore NODE_PATH, while
// createRequire keeps the pinned isolated dependency resolvable there.
const { parse: parseYaml } = createRequire(import.meta.url)("yaml");

const CODACY_CONFIG = ".codacy.yml";
const CORRUPT_JSON_RE = /(?:^|\/)[^/]*\.corrupt\.json$/;

function isYamlMapping(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalMapping(value, path) {
	if (value === null || value === undefined) return {};
	if (!isYamlMapping(value)) throw new Error(`${path} must be a YAML mapping`);
	return value;
}

function readExclusions(engineConfig, path) {
	const excludePaths = engineConfig.exclude_paths;
	if (excludePaths === null || excludePaths === undefined) return [];
	if (!Array.isArray(excludePaths)) throw new Error(`${path}.exclude_paths must be a YAML sequence`);
	if (excludePaths.some((entry) => typeof entry !== "string")) {
		throw new Error(`${path}.exclude_paths entries must be strings`);
	}
	return excludePaths;
}

/** Extract exact/legacy Jackson engine exclude lists from .codacy.yml. */
export function extractJacksonExclusions(yaml) {
	let document;
	try {
		document = parseYaml(yaml);
	} catch (error) {
		const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
		throw new Error(`${CODACY_CONFIG} is not valid YAML: ${message}`, { cause: error });
	}
	if (document === null || document === undefined) return { jacksonlinter: [], jackson: [] };
	if (!isYamlMapping(document)) throw new Error(`${CODACY_CONFIG} must contain a YAML mapping`);
	const engines = readOptionalMapping(document.engines, "engines");
	return {
		jacksonlinter: readExclusions(
			readOptionalMapping(engines.jacksonlinter, "engines.jacksonlinter"),
			"engines.jacksonlinter",
		),
		jackson: readExclusions(
			readOptionalMapping(engines.jackson, "engines.jackson"),
			"engines.jackson",
		),
	};
}

function globSegmentMatches(pattern, text) {
	let patternIndex = 0;
	let textIndex = 0;
	let starIndex = -1;
	let starTextIndex = 0;
	while (textIndex < text.length) {
		if (
			patternIndex < pattern.length &&
			(pattern[patternIndex] === "?" || pattern[patternIndex] === text[textIndex])
		) {
			patternIndex++;
			textIndex++;
		} else if (pattern[patternIndex] === "*") {
			starIndex = patternIndex++;
			starTextIndex = textIndex;
		} else if (starIndex !== -1) {
			patternIndex = starIndex + 1;
			textIndex = ++starTextIndex;
		} else {
			return false;
		}
	}
	while (pattern[patternIndex] === "*") patternIndex++;
	return patternIndex === pattern.length;
}

/** Minimal Codacy-style glob matcher supporting `**`, `*` and `?`. */
export function globMatches(pattern, path) {
	const source = pattern.replace(/\\/g, "/").replace(/^\.\//, "").split("/");
	const target = path.replace(/\\/g, "/").replace(/^\.\//, "").split("/");
	const memo = new Map();
	const matchAt = (patternIndex, pathIndex) => {
		const key = `${patternIndex}:${pathIndex}`;
		if (memo.has(key)) return memo.get(key);
		let result = false;
		if (patternIndex === source.length) {
			result = pathIndex === target.length;
		} else if (source[patternIndex] === "**") {
			result =
				matchAt(patternIndex + 1, pathIndex) ||
				(pathIndex < target.length && matchAt(patternIndex, pathIndex + 1));
		} else if (pathIndex < target.length) {
			result =
				globSegmentMatches(source[patternIndex], target[pathIndex]) &&
				matchAt(patternIndex + 1, pathIndex + 1);
		}
		memo.set(key, result);
		return result;
	};
	return matchAt(0, 0);
}

export function isCorruptJsonPath(file) {
	return CORRUPT_JSON_RE.test(file.replace(/\\/g, "/"));
}

export function parsesAsJson(text) {
	try {
		JSON.parse(text.replace(/^\uFEFF/, ""));
		return true;
	} catch {
		return false;
	}
}

/** Validate the two-way fixture/exclusion contract with injectable reads. */
export function validateCorruptFixtureSync({
	yaml,
	files,
	readFile = (file) => {
		try {
			return readFileSync(file, "utf8");
		} catch {
			return null;
		}
	},
	fileExists = (file) => existsSync(file),
}) {
	const findings = [];
	const corruptFiles = [...new Set(files.filter(isCorruptJsonPath))].sort();
	const exclusions = extractJacksonExclusions(yaml);

	for (const file of corruptFiles) {
		const text = readFile(file);
		if (typeof text === "string" && parsesAsJson(text)) {
			findings.push(`${file}: filename marks this as corrupt JSON, but JSON.parse accepts it`);
		}
		if (!exclusions.jacksonlinter.some((pattern) => globMatches(pattern, file))) {
			const legacyOnly = exclusions.jackson.some((pattern) => globMatches(pattern, file));
			findings.push(
				`${file}: deliberately corrupt JSON needs an engines.jacksonlinter.exclude_paths entry` +
					(legacyOnly ? " (the existing `jackson` key is silently ignored by Codacy)" : ""),
			);
		}
	}

	for (const pattern of exclusions.jacksonlinter) {
		if (!isCorruptJsonPath(pattern) || /[*?]/.test(pattern)) continue;
		if (!fileExists(pattern)) {
			findings.push(`${CODACY_CONFIG}: stale jacksonlinter exclusion ${pattern}; fixture is missing`);
			continue;
		}
		const text = readFile(pattern);
		if (typeof text === "string" && parsesAsJson(text)) {
			findings.push(
				`${CODACY_CONFIG}: jacksonlinter exclusion ${pattern} hides a file that is valid JSON`,
			);
		}
	}
	return findings;
}

/** Tracked corrupt-JSON fixtures, including files staged for addition. */
export function collectCorruptJsonFiles() {
	const result = spawnSync("git", ["ls-files", "-z", "--", "*.corrupt.json"], {
		encoding: "utf8",
	});
	if (result.status !== 0) return [];
	return result.stdout.split("\0").filter(Boolean).filter(isCorruptJsonPath).sort();
}

function main() {
	let yaml = "";
	try {
		yaml = readFileSync(CODACY_CONFIG, "utf8");
	} catch {
		// A missing Codacy config means no engine coverage exists; validation below
		// still enforces that any corrupt fixture is reported.
	}
	let findings;
	try {
		findings = validateCorruptFixtureSync({
			yaml,
			files: collectCorruptJsonFiles(),
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(`codacy-fixture-sync: ${message}`);
		process.exit(1);
	}
	if (findings.length > 0) {
		for (const finding of findings) console.error(`codacy-fixture-sync: ${finding}`);
		process.exit(1);
	}
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) main();

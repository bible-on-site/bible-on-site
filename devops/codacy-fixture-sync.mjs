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
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const CODACY_CONFIG = ".codacy.yml";
const CORRUPT_JSON_RE = /(?:^|\/)[^/]*\.corrupt\.json$/;

function indentOf(line) {
	return line.match(/^ */)?.[0].length ?? 0;
}

function parseYamlScalar(text) {
	const trimmed = text.trim();
	const doubleQuoted = trimmed.match(/^"((?:\\.|[^"\\])*)"/);
	if (doubleQuoted) {
		try {
			return JSON.parse(`"${doubleQuoted[1]}"`);
		} catch {
			return doubleQuoted[1];
		}
	}
	const singleQuoted = trimmed.match(/^'((?:''|[^'])*)'/);
	if (singleQuoted) return singleQuoted[1].replace(/''/g, "'");
	return trimmed.replace(/\s+#.*$/, "").trim();
}

function parseInlineList(text) {
	const start = text.indexOf("[");
	const end = text.lastIndexOf("]");
	if (start === -1 || end <= start) return [];
	return text
		.slice(start + 1, end)
		.split(",")
		.map((part) => parseYamlScalar(part))
		.filter(Boolean);
}

/** Extract exact/legacy Jackson engine exclude lists from .codacy.yml. */
export function extractJacksonExclusions(yaml) {
	const result = { jacksonlinter: [], jackson: [] };
	let engine = null;
	let collecting = false;

	for (const rawLine of yaml.split(/\r?\n/)) {
		if (!rawLine.trim() || rawLine.trimStart().startsWith("#")) continue;
		const indent = indentOf(rawLine);
		const text = rawLine.trim();

		if (indent === 2) {
			collecting = false;
			const match = text.match(/^([A-Za-z0-9_-]+)\s*:/);
			engine = match?.[1] ?? null;
			continue;
		}
		if (engine !== "jacksonlinter" && engine !== "jackson") continue;

		if (indent === 4) {
			collecting = false;
			const match = text.match(/^exclude_paths\s*:\s*(.*)$/);
			if (match) {
				const rest = match[1].trim();
				if (rest.startsWith("[")) result[engine].push(...parseInlineList(rest));
				else collecting = true;
			}
			continue;
		}

		if (collecting && indent >= 6 && text.startsWith("-")) {
			const value = parseYamlScalar(text.slice(1));
			if (value) result[engine].push(value);
		}
	}
	return result;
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
	const findings = validateCorruptFixtureSync({
		yaml,
		files: collectCorruptJsonFiles(),
	});
	if (findings.length > 0) {
		for (const finding of findings) console.error(`codacy-fixture-sync: ${finding}`);
		process.exit(1);
	}
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) main();

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";

import {
	DETEKT_JAR_NAME,
	DETEKT_JAR_SHA256,
	codacyDetektJarCachePath,
	detektArgs,
	mergeAwareDetektInputs,
	selectDetektInputs,
	sha256File,
} from "./precommit-detekt.mjs";

describe("precommit-detekt input selection", () => {
	it("uses existing staged Kotlin files and drops missing or non-Kotlin paths", () => {
		assert.deepEqual(
			selectDetektInputs(
				[
					"app-android/app/build.gradle.kts",
					"app-android/app/build.gradle.kts",
					"app-android/app/Missing.kt",
					"devops/codacy-gate.mjs",
				],
				undefined,
				(file) => file === "app-android/app/build.gradle.kts",
			),
			["app-android/app/build.gradle.kts"],
		);
	});

	it("scans the tracked tree when the parity contract or wrapper changes", () => {
		const all = ["app-android/app/build.gradle.kts"];
		for (const trigger of ["devops/codacy-detekt.yml", "devops/precommit-detekt.mjs"]) {
			assert.deepEqual(selectDetektInputs([trigger], () => all), all);
		}
	});
});

describe("precommit-detekt merge-aware narrowing", () => {
	const inputs = ["app-android/app/src/Foo.kt", "app-android/app/src/Incoming.kt"];

	function runner(mergeHeadStatus, diffStdout) {
		return (command, args) => {
			assert.equal(command, "git");
			if (args[0] === "rev-parse") {
				return { status: mergeHeadStatus, stdout: mergeHeadStatus === 0 ? "abc123\n" : "" };
			}
			return { status: 0, stdout: diffStdout };
		};
	}

	it("passes inputs through outside a merge", () => {
		assert.deepEqual(mergeAwareDetektInputs(inputs, runner(1, "")), inputs);
	});

	it("drops merge-incoming files unchanged from MERGE_HEAD", () => {
		const merged = mergeAwareDetektInputs(inputs, runner(0, "app-android/app/src/Foo.kt\0"));
		assert.deepEqual(merged, ["app-android/app/src/Foo.kt"]);
	});

	it("passes inputs through when the merge diff fails", () => {
		const failing = (command, args) =>
			args[0] === "rev-parse"
				? { status: 0, stdout: "abc123\n" }
				: { status: 1, stdout: "" };
		assert.deepEqual(mergeAwareDetektInputs(inputs, failing), inputs);
	});
});

describe("precommit-detekt command contract", () => {
	it("uses the targeted config, comma-separated inputs and parallel CLI mode", () => {
		const args = detektArgs(
			"/cache/detekt.jar",
			["app-android/app/build.gradle.kts", "app-android/app/src/Foo.kt"],
			"/repo",
		);
		assert.deepEqual(args, [
			"-jar",
			"/cache/detekt.jar",
			"--config",
			resolve("/repo", "devops/codacy-detekt.yml"),
			"--input",
			"app-android/app/build.gradle.kts,app-android/app/src/Foo.kt",
			"--parallel",
		]);
	});

	it("pins the Codacy-enabled zero-tolerance rules with test excludes emptied", () => {
		const config = readFileSync(new URL("./codacy-detekt.yml", import.meta.url), "utf8").replace(
			/\r\n/g,
			"\n",
		);
		for (const rule of [
			"TooManyFunctions",
			"LongParameterList",
			"StringLiteralDuplication",
			"UndocumentedPublicClass",
			"UndocumentedPublicFunction",
		]) {
			assert.equal(
				config.includes(`${rule}:\n    active: true\n    excludes: []`),
				true,
				`${rule} must be active with test excludes emptied`,
			);
		}
	});
});

describe("precommit-detekt jar cache", () => {
	it("uses LOCALAPPDATA on Windows", () => {
		assert.equal(
			codacyDetektJarCachePath({ LOCALAPPDATA: "C:/cache" }, "win32", "C:/home"),
			join("C:/cache", "bible-on-site", "tools", DETEKT_JAR_NAME),
		);
	});

	it("uses XDG_CACHE_HOME or the home cache on POSIX", () => {
		assert.equal(
			codacyDetektJarCachePath({ XDG_CACHE_HOME: "/xdg" }, "linux", "/home/dev"),
			join("/xdg", "bible-on-site", "tools", DETEKT_JAR_NAME),
		);
		assert.equal(
			codacyDetektJarCachePath({}, "darwin", "/home/dev"),
			join("/home/dev", ".cache", "bible-on-site", "tools", DETEKT_JAR_NAME),
		);
	});

	it("hashes downloaded bytes for installer verification", async () => {
		const dir = mkdtempSync(join(tmpdir(), "detekt-hash-"));
		try {
			const file = join(dir, "data.bin");
			writeFileSync(file, "abc");
			assert.equal(
				await sha256File(file),
				"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
			);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("pins the registry-documented release digest", () => {
		assert.match(DETEKT_JAR_SHA256, /^[0-9a-f]{64}$/);
	});
});

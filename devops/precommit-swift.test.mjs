import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";

import {
	SWIFTLINT_PIN,
	findWindowsSwiftInstall,
	hasSourcekitRuntimeFailure,
	isPinnedSwiftlintVersion,
	selectSwiftInputs,
	swiftLintArgs,
} from "./precommit-swift.mjs";

describe("precommit-swift input selection", () => {
	it("uses existing staged Swift files and drops missing or excluded paths", () => {
		assert.deepEqual(
			selectSwiftInputs(
				[
					"app-ios/TanahDaily929/ContentView.swift",
					"app-ios/TanahDaily929/ContentView.swift",
					"app-ios/TanahDaily929/Missing.swift",
					"app-ios/build/Generated.swift",
					"web/bible-on-site/src/file.ts",
				],
				undefined,
				(file) => file === "app-ios/TanahDaily929/ContentView.swift",
			),
			["app-ios/TanahDaily929/ContentView.swift"],
		);
	});

	it("scans the tracked tree when a lint contract or wrapper changes", () => {
		const all = ["app-ios/TanahDaily929/ContentView.swift"];
		for (const trigger of [
			".swiftlint.yml",
			"app-ios/.swift-format",
			"devops/precommit-swift.mjs",
		]) {
			assert.deepEqual(selectSwiftInputs([trigger], () => all), all);
		}
	});
});

describe("precommit-swift command contracts", () => {
	it("preserves the swift-format strict CI flags and repo configuration", () => {
		const args = swiftLintArgs("--format", ["app-ios/TanahDaily929/ContentView.swift"], "/repo");
		assert.deepEqual(args.slice(0, 5), [
			"lint",
			"--strict",
			"--recursive",
			"--parallel",
			"--configuration",
		]);
		assert.equal(args[5], resolve("/repo", "app-ios/.swift-format"));
		assert.equal(args[6], "app-ios/TanahDaily929/ContentView.swift");
	});

	it("preserves the strict no-cache SwiftLint flags and root configuration", () => {
		const args = swiftLintArgs("--swiftlint", ["app-ios/TanahDaily929/ContentView.swift"], "/repo");
		assert.deepEqual(args.slice(0, 4), ["lint", "--strict", "--no-cache", "--config"]);
		assert.equal(args[4], resolve("/repo", ".swiftlint.yml"));
		assert.equal(args[5], "app-ios/TanahDaily929/ContentView.swift");
	});
});

describe("findWindowsSwiftInstall", () => {
	it("selects the numerically newest complete toolchain/runtime pair", () => {
		const root = mkdtempSync(join(tmpdir(), "swift-install-"));
		try {
			const swiftRoot = join(root, "Programs", "Swift");
			for (const [toolchain, runtime] of [
				["6.10.0+Asserts", "6.10.0"],
				["6.9.0+Asserts", "6.9.0"],
			]) {
				const toolchainBin = join(swiftRoot, "Toolchains", toolchain, "usr", "bin");
				mkdirSync(toolchainBin, { recursive: true });
				writeFileSync(join(toolchainBin, "swift-format.exe"), "");
				mkdirSync(join(swiftRoot, "Runtimes", runtime, "usr", "bin"), { recursive: true });
			}

			const install = findWindowsSwiftInstall({ LOCALAPPDATA: root, PATH: "original" });
			assert.equal(
				install?.swiftFormat,
				join(
					swiftRoot,
					"Toolchains",
					"6.10.0+Asserts",
					"usr",
					"bin",
					"swift-format.exe",
				),
			);
			assert.match(install?.env.PATH ?? "", /original$/);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("precommit-swift tool compatibility probes", () => {
	it("accepts only the pinned SwiftLint version", () => {
		assert.equal(SWIFTLINT_PIN, "0.65.1");
		assert.equal(isPinnedSwiftlintVersion("0.65.1\n"), true);
		assert.equal(isPinnedSwiftlintVersion("0.65.0"), false);
		assert.equal(isPinnedSwiftlintVersion("0.66.0"), false);
	});

	it("recognizes the Windows sourcekit runtime failure signature", () => {
		assert.equal(
			hasSourcekitRuntimeFailure(
				"SourceKittenFramework/library_wrapper.swift:63: Fatal error: Loading sourcekitdInProc.dll failed",
			),
			true,
		);
		assert.equal(hasSourcekitRuntimeFailure("ordinary lint violation"), false);
	});
});

#!/usr/bin/env node
/**
 * Keeps html-flip-book-react pinned to the published npm version in commits
 * while letting developers use their local checkout during development.
 *
 *  - `pre`:  if the dependency resolves to the local file: build, switch it to
 *    the npm version, stage package.json + bun.lock, and leave a
 *    marker file.
 *  - `post`: if the marker exists, restore the local dependency.
 *
 * Invoked by the flip-book-npm-dep and flip-book-local-restore hooks.
 *
 * usage: node devops/flip-book-dep.mjs <pre|post>
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { toggleFlipBookDependency } from "../web/bible-on-site/scripts/toggle-flip-book-dep.mjs";
import { resolveBunCommand } from "./windows-bun.mjs";

export function runFlipBookHook(
	stage,
	websiteDir = resolve("web/bible-on-site"),
	run = execFileSync,
) {
	const markerFile = resolve(websiteDir, ".flip-book-was-local");
	const options = { cwd: websiteDir, stdio: "inherit" };

	if (stage === "post") {
		if (!existsSync(markerFile)) return;
		// Old hooks wrote an empty marker. Only those need sibling discovery.
		const reference = readFileSync(markerFile, "utf8");
		if (reference && !reference.startsWith("file:"))
			throw new Error("Invalid local flip-book restoration marker");
		toggleFlipBookDependency("local", {
			projectRoot: websiteDir,
			fileReference: reference || undefined,
		});
		run(resolveBunCommand(), ["install"], options);
		rmSync(markerFile);
		return;
	}

	// A failed commit can retry the guard with the npm pin already in place.
	// Retain the original file: path until the post-commit install succeeds.
	const manifest = JSON.parse(
		readFileSync(resolve(websiteDir, "package.json"), "utf8"),
	);
	const current = manifest.dependencies?.["html-flip-book-react"];
	if (!current?.startsWith("file:")) return;
	writeFileSync(markerFile, current);
	run(resolveBunCommand(), ["run", "flip-book:npm"], options);
	run("git", ["add", "package.json", "bun.lock"], options);
}

if (
	process.argv[1] &&
	resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	runFlipBookHook(process.argv[2]);
}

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
import {
	NPM_VERSION,
	restorationMarker,
	toggleFlipBookDependency,
} from "../web/bible-on-site/scripts/toggle-flip-book-dep.mjs";
import { resolveBunCommand } from "./windows-bun.mjs";

export function runFlipBookHook(
	stage,
	websiteDir = resolve("web/bible-on-site"),
	run = execFileSync,
	install,
) {
	const markerFile = restorationMarker(websiteDir);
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
			forCommit: true,
		});
		run(resolveBunCommand(), ["install"], options);
		rmSync(markerFile);
		return;
	}

	// Installation or staging may have failed after the manifest was pinned.
	// Retry both steps, keeping the original reference until post succeeds.
	const manifest = JSON.parse(
		readFileSync(resolve(websiteDir, "package.json"), "utf8"),
	);
	const current = manifest.dependencies?.["html-flip-book-react"];
	if (current?.startsWith("file:")) writeFileSync(markerFile, current);
	else if (current !== NPM_VERSION || !existsSync(markerFile)) return;
	toggleFlipBookDependency("npm", {
		projectRoot: websiteDir,
		run: install,
		forCommit: true,
	});
	run("git", ["add", "package.json", "bun.lock"], options);
}

if (
	process.argv[1] &&
	resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	runFlipBookHook(process.argv[2]);
}

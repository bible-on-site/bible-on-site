import { createHash } from "node:crypto";
import { globSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ghApi } from "./gh-api.mjs";
import { releasePayload } from "./release-provenance.mjs";

export { releasePayload } from "./release-provenance.mjs";

/** The tag endpoint only returns published releases; authenticated lists include drafts. */
export function findRelease(repository, tag, api = ghApi) {
	if (
		!/^[\w.-]+\/[\w.-]+$/.test(repository ?? "") ||
		repository.split("/").some((part) => part === "." || part === "..") ||
		!/^[\w.-]+$/.test(tag ?? "")
	)
		throw new Error("Release lookup requires a repository and tag");
	for (let page = 1; ; page++) {
		const releases = api(
			`repos/${repository}/releases?per_page=100&page=${page}`,
		);
		if (!Array.isArray(releases)) throw new Error("Invalid release listing");
		const release = releases.find((item) => item.tag_name === tag);
		if (release) return release;
		if (releases.length < 100) return null;
	}
}

function sha256(bytes) {
	return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

/**
 * Expand the artifact globs into the release's flat asset namespace.
 * Platform legs stage byte-identical shared payloads (the perushim .sqlite
 * pair) so a platform-only release stays self-sufficient; when several legs
 * ship the same bytes under one asset name they collapse into the first
 * path's single canonical asset — the app downloads every payload through one
 * flat releases/download/<tag>/<name> URL regardless of platform. Same-named
 * files carrying different bytes can never share one asset URL, so the
 * release fails before anything is created rather than publishing one
 * platform's payload under the shared name.
 */
export function collectReleaseFiles(artifacts, cwd = process.cwd()) {
	const collected = new Map();
	for (const artifact of artifacts.filter((item) => item.name && item.glob)) {
		const folder = path.resolve(cwd, artifact.path);
		// globSync emits platform separators; the upload list stays forward-
		// slashed on every runner (a backslash can never be a Windows filename
		// character, so this only ever rewrites separators).
		const files = globSync(artifact.glob, { cwd: folder })
			.filter((file) => statSync(path.join(folder, file)).isFile())
			.map((file) => (path.sep === "\\" ? file.replace(/\\/g, "/") : file));
		if (!files.length) throw new Error(`No release files for ${artifact.name}`);
		for (const file of files) {
			const name = path.basename(file);
			const absolute = path.join(folder, file);
			const size = statSync(absolute).size;
			const previous = collected.get(name);
			if (!previous) {
				// Artifact paths are configured with forward slashes; keep the
				// emitted file list platform-independent for the release action.
				collected.set(name, { path: `${artifact.path}/${file}`, absolute, size });
				continue;
			}
			// Only colliding basenames pay for hashing; singletons never need it
			// here, and the upload input carries no digests.
			if (
				previous.size !== size ||
				sha256(readFileSync(previous.absolute)) !== sha256(readFileSync(absolute))
			)
				throw new Error(
					`Release asset name collision: ${name} — ${previous.path} and ${artifact.path}/${file} carry different bytes`,
				);
			// Identical bytes collapse into the first path's canonical asset.
		}
	}
	if (!collected.size) throw new Error("A release requires at least one asset");
	return collected;
}

/** Do not expose a draft or dispatch CD until every expected asset is uploaded. */
export function verifyReleaseAssets(release, artifacts, cwd = process.cwd()) {
	const expected = collectReleaseFiles(artifacts, cwd);
	for (const [name, entry] of expected) {
		const asset = release.assets.find((item) => item.name === name);
		const digest = sha256(readFileSync(entry.absolute));
		if (
			asset?.state !== "uploaded" ||
			asset.size !== entry.size ||
			(asset.digest && asset.digest !== digest)
		) {
			throw new Error(`Incomplete or mismatched release asset: ${name}`);
		}
	}
}

if (
	process.argv[1] &&
	path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	if (process.argv.includes("--lookup")) {
		console.log(
			JSON.stringify(
				findRelease(
					process.env.GITHUB_REPOSITORY,
					process.argv[process.argv.indexOf("--lookup") + 1],
				),
			),
		);
	} else if (process.argv.includes("--verify")) {
		const release = JSON.parse(readFileSync("release.json", "utf8"));
		verifyReleaseAssets(release, JSON.parse(process.env.RELEASE_ARTIFACTS));
	} else if (process.argv.includes("--files")) {
		// The release action uploads one asset per line; expanding here rather
		// than handing it raw globs is what collapses byte-identical shared
		// payloads before its same-name collision check rejects them.
		const files = collectReleaseFiles(JSON.parse(process.env.RELEASE_ARTIFACTS));
		console.log([...files.values()].map((entry) => entry.path).join("\n"));
	} else {
		const release = JSON.parse(readFileSync("release.json", "utf8"));
		const payload = releasePayload(release);
		if (payload) console.log(JSON.stringify(payload));
	}
}

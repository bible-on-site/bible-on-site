import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
	collectReleaseFiles,
	findRelease,
	releasePayload,
	verifyReleaseAssets,
} from "./release-assets.mjs";

const payload = {
	ref: "a".repeat(40),
	module_name: "app",
	module_version: "5.0.120",
	ci_run_id: "10",
	ios_artifact_name: "app-ios-v5.0.120",
};
const release = {
	tag_name: "app-v5.0.120",
	body: `Release notes\n<!-- release-delivery:${JSON.stringify(payload)} -->`,
};

test("draft lookup uses the authenticated listing rather than the published-only tag endpoint", () => {
	const draft = { id: 7, tag_name: "app-v5.0.120", draft: true };
	assert.equal(
		findRelease("test/repo", draft.tag_name, (endpoint) => {
			assert.equal(endpoint, "repos/test/repo/releases?per_page=100&page=1");
			return [{ id: 6, tag_name: "website-v1.0.0", draft: false }, draft];
		}),
		draft,
	);
});

test("lookup paginates to older drafts and published releases", () => {
	const published = { id: 7, tag_name: "app-v5.0.120", draft: false };
	const calls = [];
	assert.equal(
		findRelease("test/repo", published.tag_name, (endpoint) => {
			calls.push(endpoint);
			return calls.length === 1
				? Array.from({ length: 100 }, (_, i) => ({ tag_name: `other-${i}` }))
				: [published];
		}),
		published,
	);
	assert.deepEqual(calls, [
		"repos/test/repo/releases?per_page=100&page=1",
		"repos/test/repo/releases?per_page=100&page=2",
	]);
});

test("a genuinely absent release is distinct from authorization and response failures", () => {
	assert.equal(
		findRelease("test/repo", "app-v5.0.120", () => []),
		null,
	);
	assert.throws(
		() =>
			findRelease("test/repo", "app-v5.0.120", () => {
				throw new Error("HTTP 403");
			}),
		/HTTP 403/,
	);
	assert.throws(
		() => findRelease("test/repo", "app-v5.0.120", () => ({})),
		/Invalid release listing/,
	);
	assert.throws(
		() => findRelease("../repo", "app-v5.0.120", () => []),
		/requires/,
	);
	assert.throws(() => findRelease("test/repo", "../tag", () => []), /requires/);
});

test("reruns recover the original immutable source, CI run and artifact names", () => {
	assert.deepEqual(releasePayload(release), payload);
	assert.equal(releasePayload({ body: "Legacy notes" }), undefined);
});
test("invalid recovery metadata fails visibly", () => {
	assert.throws(
		() => releasePayload({ ...release, tag_name: "app-v5.0.121" }),
		/does not match/,
	);
	assert.throws(
		() =>
			releasePayload({
				...release,
				body: "<!-- release-delivery:{broken} -->",
			}),
		SyntaxError,
	);
});

function fixture(t) {
	const root = mkdtempSync(join(tmpdir(), "release-assets-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	mkdirSync(join(root, "ipa"));
	writeFileSync(join(root, "ipa/app.ipa"), "signed original binary");
	const artifacts = [{ name: "app-ios-v5.0.120", path: "ipa", glob: "*.ipa" }];
	const asset = {
		name: "app.ipa",
		state: "uploaded",
		size: 22,
		digest: `sha256:${createHash("sha256").update("signed original binary").digest("hex")}`,
	};
	return { root, artifacts, asset };
}
test("complete uploads can be published", (t) => {
	const { root, artifacts, asset } = fixture(t);
	verifyReleaseAssets({ assets: [asset] }, artifacts, root);
});
test("interrupted, truncated and changed uploads cannot be published", (t) => {
	const { root, artifacts, asset } = fixture(t);
	for (const assets of [
		[],
		[{ ...asset, state: "new" }],
		[{ ...asset, size: 3 }],
		[{ ...asset, digest: "sha256:wrong" }],
	]) {
		assert.throws(
			() => verifyReleaseAssets({ assets }, artifacts, root),
			/Incomplete or mismatched/,
		);
	}
});
test("identical payloads shared across platforms require one verified release asset", (t) => {
	const { root, artifacts, asset } = fixture(t);
	mkdirSync(join(root, "windows"));
	writeFileSync(join(root, "windows/app.ipa"), "signed original binary");
	const shared = [...artifacts, { ...artifacts[0], path: "windows" }];
	verifyReleaseAssets({ assets: [asset] }, shared, root);
	assert.throws(
		() =>
			verifyReleaseAssets(
				{ assets: [{ ...asset, digest: "wrong" }] },
				shared,
				root,
			),
		/Incomplete or mismatched/,
	);
	writeFileSync(join(root, "windows/app.ipa"), "changed original bytes");
	assert.throws(
		() => verifyReleaseAssets({ assets: [asset] }, shared, root),
		/Release asset name collision/,
	);
	writeFileSync(join(root, "windows/app.ipa"), "different length");
	assert.throws(
		() => verifyReleaseAssets({ assets: [asset] }, shared, root),
		/Release asset name collision/,
	);
});

test("missing files and empty artifact lists fail before publication", (t) => {
	const { root, artifacts, asset } = fixture(t);
	assert.throws(
		() =>
			verifyReleaseAssets(
				{ assets: [asset] },
				[{ ...artifacts[0], glob: "*.aab" }],
				root,
			),
		/No release files/,
	);
	assert.throws(
		() => verifyReleaseAssets({ assets: [] }, [], root),
		/at least one asset/,
	);
});

/**
 * The master run 50565122662 failure shape: both platform payload directories
 * stage the perushim .sqlite pair, and the release asset namespace is flat.
 */
function platformPayloadFixture(t, { divergent = false } = {}) {
	const root = mkdtempSync(join(tmpdir(), "release-files-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const notes = "shared perushim notes generation";
	const index = "shared prebuilt search index generation";
	for (const platform of ["windows", "ios"]) {
		mkdirSync(join(root, platform, "payloads"), { recursive: true });
		writeFileSync(
			join(root, platform, "payloads/sefaria-dump-5784-sivan-4.perushim_notes.sqlite"),
			notes,
		);
		writeFileSync(
			join(root, platform, "payloads/sefaria-dump-5784-sivan-4.hebrew_search.sqlite"),
			platform === "ios" && divergent ? `${index} — another generation` : index,
		);
	}
	writeFileSync(join(root, "windows/payloads/recitation_1.zip"), "windows audio pack");
	writeFileSync(join(root, "ios/payloads/recitation-1.zip"), "ios audio pack");
	const artifacts = [
		{ name: "app-windows-v1.0.0", path: "windows", glob: "payloads/*" },
		{ name: "app-ios-v1.0.0", path: "ios", glob: "payloads/*" },
	];
	return { root, artifacts };
}

test("byte-identical cross-platform payloads collapse into one canonical asset path", (t) => {
	const { root, artifacts } = platformPayloadFixture(t);
	const files = collectReleaseFiles(artifacts, root);
	assert.deepEqual(
		[...files.keys()].sort(),
		[
			"recitation-1.zip",
			"recitation_1.zip",
			"sefaria-dump-5784-sivan-4.hebrew_search.sqlite",
			"sefaria-dump-5784-sivan-4.perushim_notes.sqlite",
		],
	);
	// Both platform payloads keep their canonical flat names; the shared pair
	// uploads once, from the first artifact that staged it.
	assert.equal(
		files.get("sefaria-dump-5784-sivan-4.hebrew_search.sqlite").path,
		"windows/payloads/sefaria-dump-5784-sivan-4.hebrew_search.sqlite",
	);
	assert.equal(
		files.get("recitation-1.zip").path,
		"ios/payloads/recitation-1.zip",
	);
	assert.equal(
		files.get("recitation_1.zip").path,
		"windows/payloads/recitation_1.zip",
	);
	assert.equal(files.size, 4);
});

test("same-named files carrying different bytes fail before any release exists", (t) => {
	const { root, artifacts } = platformPayloadFixture(t, { divergent: true });
	assert.throws(
		() => collectReleaseFiles(artifacts, root),
		(error) => {
			assert.match(error.message, /Release asset name collision/);
			assert.match(error.message, /hebrew_search\.sqlite/);
			// Both candidate paths are named so the platform legs can be compared.
			assert.match(error.message, /windows\/payloads/);
			assert.match(error.message, /ios\/payloads/);
			return true;
		},
	);
});

test("skipped and glob-missing artifact entries never reach the file list", (t) => {
	const { root, artifacts } = platformPayloadFixture(t);
	const files = collectReleaseFiles(
		[
			{ name: "", path: "windows", glob: "payloads/*" },
			{ name: null, path: "windows", glob: "payloads/*" },
			...artifacts,
		],
		root,
	);
	assert.equal(files.size, 4);
	assert.throws(
		() => collectReleaseFiles([{ ...artifacts[0], glob: "*.msix" }], root),
		/No release files for app-windows-v1\.0\.0/,
	);
	assert.throws(() => collectReleaseFiles([], root), /at least one asset/);
});

function filesCli(root, artifacts) {
	return spawnSync(
		process.execPath,
		[fileURLToPath(new URL("./release-assets.mjs", import.meta.url)), "--files"],
		{
			cwd: root,
			encoding: "utf8",
			env: { ...process.env, RELEASE_ARTIFACTS: JSON.stringify(artifacts) },
		},
	);
}

test("--files prints one upload line per collapsed canonical asset", (t) => {
	const { root, artifacts } = platformPayloadFixture(t);
	const result = filesCli(root, artifacts);
	assert.equal(result.status, 0, result.stderr);
	const lines = result.stdout.trim().split("\n");
	assert.equal(lines.length, 4);
	assert.equal(new Set(lines).size, lines.length);
	assert.equal(
		lines.filter((line) => line.endsWith("hebrew_search.sqlite")).length,
		1,
	);
	assert.ok(
		lines.includes("windows/payloads/sefaria-dump-5784-sivan-4.hebrew_search.sqlite"),
	);
	assert.ok(
		lines.includes("windows/payloads/sefaria-dump-5784-sivan-4.perushim_notes.sqlite"),
	);
	assert.ok(lines.includes("windows/payloads/recitation_1.zip"));
	assert.ok(lines.includes("ios/payloads/recitation-1.zip"));
});

test("--files rejects divergent same-named payloads instead of picking one", (t) => {
	const { root, artifacts } = platformPayloadFixture(t, { divergent: true });
	const result = filesCli(root, artifacts);
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /Release asset name collision/);
});

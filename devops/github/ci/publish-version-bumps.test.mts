import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	executeVersionBumps,
	publishVersionBumps,
} from "./bump-module-versions.ts";

function fixture(t: { after: (fn: () => void) => void }) {
	const root = mkdtempSync(join(tmpdir(), "version-publish-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const remote = join(root, "remote.git");
	const a = join(root, "a");
	const b = join(root, "b");
	const git = (cwd: string, ...args: string[]) =>
		execFileSync("git", args, {
			cwd,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
		}).trim();
	git(root, "init", "--bare", "-b", "master", remote);
	git(root, "init", "-b", "master", a);
	const configure = (cwd: string) => {
		git(cwd, "config", "user.name", "Test");
		git(cwd, "config", "user.email", "test@example.invalid");
		git(cwd, "config", "core.autocrlf", "false");
	};
	configure(a);
	const setVersion = (cwd: string, version: string) => {
		mkdirSync(join(cwd, "web/bible-on-site"), { recursive: true });
		writeFileSync(
			join(cwd, "web/bible-on-site/package.json"),
			JSON.stringify({ name: "website", version }),
		);
		writeFileSync(
			join(cwd, "web/bible-on-site/bun.lock"),
			'{\n  "lockfileVersion": 3,\n  "configVersion": 1,\n  "workspaces": {}\n}\n',
		);
	};
	setVersion(a, "1.0.0");
	git(a, "add", ".");
	git(a, "commit", "-m", "source");
	git(a, "remote", "add", "origin", remote);
	git(a, "tag", "website-v1.0.0");
	git(a, "push", "--tags", "origin", "master");
	git(root, "-c", "core.autocrlf=false", "clone", remote, b);
	configure(b);
	return { a, b, remote, git, setVersion };
}

const released = {
	release_website: { result: "success", outputs: { released: "true" } },
};
const retry = {
	release_website: { result: "success", outputs: { needs_bump: "true" } },
};

test("a competing release bump is recomputed and not overwritten", (t) => {
	const { a, b, git, setVersion } = fixture(t);
	let attempts = 0;
	publishVersionBumps(released, "released", a, undefined, () => {
		attempts++;
		setVersion(b, "1.0.2");
		writeFileSync(join(b, "content.txt"), "new merged content");
		git(b, "add", ".");
		git(b, "commit", "-m", "competing merge and newer version");
		git(b, "push", "origin", "master");
	});
	assert.equal(attempts, 1);
	assert.equal(
		JSON.parse(readFileSync(join(a, "web/bible-on-site/package.json"), "utf8"))
			.version,
		"1.0.2",
	);
	assert.equal(
		readFileSync(join(a, "content.txt"), "utf8"),
		"new merged content",
	);
	assert.equal(git(a, "status", "--porcelain"), "");
});

test("a refreshed plan follows master movement before publication starts", (t) => {
	const { a, b, git } = fixture(t);
	git(b, "fetch", "origin");
	git(b, "reset", "--hard", "origin/master");
	writeFileSync(join(b, "web/bible-on-site/release-input.tsx"), "change");
	git(b, "add", ".");
	git(b, "commit", "-m", "website release input");
	git(b, "push", "origin", "master");
	const advancedSha = git(b, "rev-parse", "HEAD");
	const seenHeads: string[] = [];
	publishVersionBumps(
		released,
		"all",
		a,
		undefined,
		undefined,
		(headSha) => {
			seenHeads.push(headSha);
			return retry;
		},
	);
	assert.deepEqual(seenHeads, [advancedSha]);
	assert.equal(
		readFileSync(join(a, "web/bible-on-site/release-input.tsx"), "utf8"),
		"change",
	);
	assert.doesNotMatch(git(a, "log", "-1", "--format=%s"), /skip ci/);
});

test("a refreshed plan is reclassified against each master head", (t) => {
	const { a, b, git } = fixture(t);
	let advancedSha = "";
	const seenHeads: string[] = [];
	publishVersionBumps(
		released,
		"all",
		a,
		undefined,
		(attempt) => {
			if (attempt !== 1) return;
			git(b, "fetch", "origin");
			git(b, "reset", "--hard", "origin/master");
			writeFileSync(join(b, "web/bible-on-site/release-input.tsx"), "change");
			git(b, "add", ".");
			git(b, "commit", "-m", "website release input");
			git(b, "push", "origin", "master");
			advancedSha = git(b, "rev-parse", "HEAD");
		},
		(headSha) => {
			seenHeads.push(headSha);
			return headSha === advancedSha ? retry : released;
		},
	);
	assert.equal(seenHeads.length, 2);
	assert.notEqual(seenHeads[0], seenHeads[1]);
	assert.equal(seenHeads[1], advancedSha);
	assert.equal(
		JSON.parse(readFileSync(join(a, "web/bible-on-site/package.json"), "utf8"))
			.version,
		"1.0.1",
	);
	assert.equal(
		readFileSync(join(a, "web/bible-on-site/release-input.tsx"), "utf8"),
		"change",
	);
	assert.doesNotMatch(git(a, "log", "-1", "--format=%s"), /skip ci/);
});

test("a retry refreshes master and tags after a rejected push", (t) => {
	const { a, b, git, setVersion } = fixture(t);
	writeFileSync(join(a, "feature.txt"), "unreleased feature");
	git(a, "add", ".");
	git(a, "commit", "-m", "new feature");
	git(a, "push", "origin", "master");
	const source = git(a, "rev-parse", "HEAD");
	publishVersionBumps(retry, "retry", a, source, (attempt) => {
		if (attempt !== 1) return;
		git(b, "fetch", "origin");
		git(b, "reset", "--hard", "origin/master");
		setVersion(b, "1.0.2");
		git(b, "commit", "-am", "new reserved version");
		// The new tag belongs to the original code, so it does not cover source.
		git(b, "tag", "website-v1.0.2", "HEAD~2");
		git(b, "push", "--tags", "origin", "master");
	});
	assert.equal(
		JSON.parse(readFileSync(join(a, "web/bible-on-site/package.json"), "utf8"))
			.version,
		"1.0.3",
	);
	assert.doesNotMatch(git(a, "log", "-1", "--format=%s"), /skip ci/);
	assert.equal(
		git(a, "rev-parse", "HEAD"),
		git(b, "ls-remote", "origin", "refs/heads/master").split(/\s/)[0],
	);
});

test("a late retry does not bump code already covered by a release", (t) => {
	const { a, git } = fixture(t);
	const source = git(a, "rev-parse", "HEAD");
	publishVersionBumps(retry, "retry", a, source);
	assert.equal(git(a, "rev-parse", "HEAD"), source);
});

test("a late retry fetches its absent source after master history replacement", (t) => {
	const { a, b, git } = fixture(t);
	writeFileSync(join(a, "feature.txt"), "unreleased feature");
	git(a, "add", ".");
	git(a, "commit", "-m", "old source no longer named by a ref");
	const source = git(a, "rev-parse", "HEAD");
	git(a, "push", "origin", "master");
	git(a, "checkout", "--orphan", "canonical");
	git(a, "add", ".");
	git(a, "commit", "-m", "canonical history with equivalent content");
	const canonical = git(a, "rev-parse", "HEAD");
	git(a, "push", "--force", "origin", "HEAD:master");
	assert.throws(() => git(b, "cat-file", "-e", `${source}^{commit}`));
	publishVersionBumps(retry, "all", b, source);
	assert.equal(git(b, "rev-parse", "HEAD~1"), canonical);
	assert.equal(git(b, "rev-parse", `${source}^{commit}`), source);
	assert.equal(
		readFileSync(join(b, "feature.txt"), "utf8"),
		"unreleased feature",
	);
	assert.match(
		git(b, "log", "-1", "--format=%s"),
		/to release \(website to 1.0.1\)/,
	);
	assert.equal(git(b, "status", "--porcelain"), "");
	// The old source stays a comparison object, never the published parent.
	assert.throws(() => git(b, "merge-base", "--is-ancestor", source, "HEAD"));
	assert.equal(
		git(b, "ls-remote", "origin", "refs/heads/master").split(/\s/)[0],
		git(b, "rev-parse", "HEAD"),
	);
});

test("an unavailable retry source fails before any version or remote change", (t) => {
	const { a, git } = fixture(t);
	const before = git(a, "rev-parse", "HEAD");
	assert.throws(() => publishVersionBumps(retry, "all", a, "f".repeat(40)));
	assert.equal(git(a, "status", "--porcelain"), "");
	assert.equal(git(a, "rev-parse", "HEAD"), before);
	assert.equal(
		git(a, "ls-remote", "origin", "refs/heads/master").split(/\s/)[0],
		before,
	);
	assert.throws(
		() => publishVersionBumps(retry, "all", a, "--all"),
		/immutable commit SHA/,
	);
});

test("normal release bumps are idempotent and skip CI", (t) => {
	const { a, git } = fixture(t);
	publishVersionBumps(released, "released", a);
	const head = git(a, "rev-parse", "HEAD");
	assert.match(git(a, "log", "-1", "--format=%s"), /\[skip ci\]/);
	publishVersionBumps(released, "released", a);
	assert.equal(git(a, "rev-parse", "HEAD"), head);
});

test("publishing refuses unrelated working tree edits", (t) => {
	const { a } = fixture(t);
	writeFileSync(join(a, "user.txt"), "user edits");
	assert.throws(
		() => publishVersionBumps(released, "released", a),
		/clean checkout/,
	);
	assert.equal(readFileSync(join(a, "user.txt"), "utf8"), "user edits");
});

test("three overlapping collision requests coalesce into one retry CI commit", (t) => {
	const { a, git } = fixture(t);
	writeFileSync(join(a, "feature.txt"), "merged code");
	git(a, "add", ".");
	git(a, "commit", "-m", "feature");
	git(a, "push", "origin", "master");
	const source = git(a, "rev-parse", "HEAD");
	publishVersionBumps(retry, "all", a, source);
	const scheduled = git(a, "rev-parse", "HEAD");
	for (let request = 0; request < 3; request++)
		publishVersionBumps(retry, "all", a, source);
	assert.equal(git(a, "rev-parse", "HEAD"), scheduled);
	assert.doesNotMatch(git(a, "log", "-1", "--format=%s"), /skip ci/);
});

test("one publication combines normal releases and collision retries", (t) => {
	const { a, git } = fixture(t);
	mkdirSync(join(a, "web/admin"), { recursive: true });
	const version = "1.0.0";
	writeFileSync(
		join(a, "web/admin/package.json"),
		JSON.stringify({ name: "admin", version }),
	);
	writeFileSync(
		join(a, "web/admin/bun.lock"),
		'{\n  "lockfileVersion": 3,\n  "configVersion": 1,\n  "workspaces": {}\n}\n',
	);
	git(a, "add", ".");
	git(a, "commit", "-m", "admin feature");
	git(a, "tag", "admin-v1.0.0", "HEAD~1");
	git(a, "push", "--tags", "origin", "master");
	const source = git(a, "rev-parse", "HEAD");
	publishVersionBumps(
		{
			...released,
			release_admin: { result: "success", outputs: { needs_bump: "true" } },
		},
		"all",
		a,
		source,
	);
	assert.equal(git(a, "rev-parse", "HEAD~1"), source);
	assert.equal(
		JSON.parse(readFileSync(join(a, "web/admin/package.json"), "utf8")).version,
		"1.0.1",
	);
	assert.equal(
		JSON.parse(readFileSync(join(a, "web/bible-on-site/package.json"), "utf8"))
			.version,
		"1.0.1",
	);
	assert.doesNotMatch(git(a, "log", "-1", "--format=%s"), /skip ci/);
});

test("combined publication still skips CI for normal releases", (t) => {
	const { a, git } = fixture(t);
	publishVersionBumps(released, "all", a);
	assert.match(git(a, "log", "-1", "--format=%s"), /skip ci/);
});

test("a policy rejection does not pretend that master advanced or retry a forbidden push", (t) => {
	const { a, remote, git } = fixture(t);
	const original = git(a, "rev-parse", "HEAD");
	const hook = join(remote, "hooks/pre-receive");
	writeFileSync(hook, "#!/bin/sh\necho 'test policy rejection' >&2\nexit 1\n");
	chmodSync(hook, 0o755);
	let attempts = 0;
	assert.throws(
		() =>
			publishVersionBumps(released, "all", a, undefined, () => {
				attempts++;
			}),
		/Version push failed.*test policy rejection/s,
	);
	assert.equal(attempts, 1);
	assert.equal(
		git(a, "ls-remote", "origin", "refs/heads/master").split(/\s/)[0],
		original,
	);
});

test("an older master bump workflow uses one safe publication and skips its obsolete push steps", (t) => {
	const { a, git } = fixture(t);
	mkdirSync(join(a, "web/admin"), { recursive: true });
	const version = "1.0.0";
	writeFileSync(
		join(a, "web/admin/package.json"),
		JSON.stringify({ name: "admin", version }),
	);
	writeFileSync(
		join(a, "web/admin/bun.lock"),
		'{\n  "lockfileVersion": 3,\n  "configVersion": 1,\n  "workspaces": {}\n}\n',
	);
	git(a, "add", ".");
	git(a, "commit", "-m", "feature after website release");
	git(a, "tag", "admin-v1.0.0");
	git(a, "push", "--tags", "origin", "master");
	const environment = {
		GITHUB_ACTIONS: "true",
		GITHUB_EVENT_NAME: "push",
		GITHUB_REF: "refs/heads/master",
		GITHUB_JOB: "bump_versions",
		GITHUB_SHA: git(a, "rev-parse", "HEAD"),
	};
	const needs = {
		release_website: { result: "success", outputs: { needs_bump: "true" } },
		release_admin: { result: "success", outputs: { released: "true" } },
	};
	assert.equal(
		executeVersionBumps(needs, "released", false, a, environment),
		undefined,
	);
	const published = git(a, "rev-parse", "HEAD");
	assert.match(git(a, "log", "-1", "--format=%s"), /website to 1.0.1/);
	assert.match(git(a, "log", "-1", "--format=%s"), /admin to 1.0.1/);
	assert.doesNotMatch(git(a, "log", "-1", "--format=%s"), /skip ci/);
	assert.equal(
		executeVersionBumps(needs, "retry", false, a, environment),
		undefined,
	);
	assert.equal(git(a, "rev-parse", "HEAD"), published);
	assert.equal(git(a, "status", "--porcelain"), "");
});

test("implicit publication is restricted to the existing master push bump job", (t) => {
	for (const extra of [
		{ GITHUB_ACTIONS: "false" },
		{ GITHUB_EVENT_NAME: "workflow_dispatch" },
		{ GITHUB_REF: "refs/pull/1/merge" },
		{ GITHUB_JOB: "cross_module_ci" },
	]) {
		const { a, git } = fixture(t);
		const original = git(a, "rev-parse", "HEAD");
		const summary = executeVersionBumps(released, "released", false, a, {
			GITHUB_ACTIONS: "true",
			GITHUB_EVENT_NAME: "push",
			GITHUB_REF: "refs/heads/master",
			GITHUB_JOB: "bump_versions",
			...extra,
		});
		assert.equal(summary, "website to 1.0.1");
		assert.equal(git(a, "rev-parse", "HEAD"), original);
		assert.equal(
			git(a, "ls-remote", "origin", "refs/heads/master").split(/\s/)[0],
			original,
		);
	}
	assert.throws(
		() =>
			executeVersionBumps(released, "all", true, undefined, {
				GITHUB_ACTIONS: "false",
			}),
		/disposable/,
	);
});

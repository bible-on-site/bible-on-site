import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, test } from "node:test";
import { parse } from "yaml";
import {
	createReleaseLookup,
	filesChangedSince,
	gitTagExists,
	reconcileVersionBumps,
	reconciliationNeeds,
	tagContainsCommit,
} from "./reconcile-version-bumps.mts";

const sourceSha = "a".repeat(40);

function fixture(t: { after: (fn: () => void) => void }) {
	const root = mkdtempSync(join(tmpdir(), "version-reconcile-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	for (const modulePath of ["web/bible-on-site", "web/admin"]) {
		mkdirSync(join(root, modulePath), { recursive: true });
		writeFileSync(
			join(root, modulePath, "package.json"),
			JSON.stringify({ version: "1.0.0" }),
		);
	}
	for (const modulePath of ["web/api", "web/bulletin"]) {
		mkdirSync(join(root, modulePath), { recursive: true });
		writeFileSync(
			join(root, modulePath, "Cargo.toml"),
			'[package]\nname = "module"\nversion = "1.0.0"\n',
		);
	}
	mkdirSync(join(root, "app/BibleOnSite"), { recursive: true });
	writeFileSync(
		join(root, "app/BibleOnSite/BibleOnSite.csproj"),
		"<Project><PropertyGroup><ApplicationDisplayVersion>1.0.0</ApplicationDisplayVersion></PropertyGroup></Project>",
	);
	return root;
}

function publishedWebsite(tag: string) {
	return tag === "website-v1.0.0" ? { draft: false } : null;
}

describe("reconciliationNeeds", () => {
	const present = { tagExists: (tag: string) => tag === "website-v1.0.0" };

	it("classifies a covered published current-version release as bookkeeping", (t) => {
		const needs = reconciliationNeeds(
			fixture(t),
			sourceSha,
			publishedWebsite,
			{ ...present, containsCommit: () => true },
		);
		assert.deepEqual(needs, {
			release_website: {
				result: "success",
				outputs: { released: "true" },
			},
		});
	});

	it("classifies unchanged content after a published release as bookkeeping", (t) => {
		const needs = reconciliationNeeds(
			fixture(t),
			sourceSha,
			publishedWebsite,
			{
				...present,
				containsCommit: () => false,
				changedFilesSince: () => ["docs/guide.md"],
			},
		);
		assert.deepEqual(needs, {
			release_website: {
				result: "success",
				outputs: { released: "true" },
			},
		});
	});

	it("classifies release-input changes after a published release as a collision retry", (t) => {
		const needs = reconciliationNeeds(
			fixture(t),
			sourceSha,
			publishedWebsite,
			{
				...present,
				containsCommit: () => false,
				changedFilesSince: () => ["web/bible-on-site/src/page.tsx"],
			},
		);
		assert.deepEqual(needs, {
			release_website: {
				result: "success",
				outputs: { needs_bump: "true" },
			},
		});
	});

	it("reconstructs a retry from a bare collision tag", (t) => {
		const needs = reconciliationNeeds(fixture(t), sourceSha, () => null, {
			...present,
			containsCommit: () => false,
			changedFilesSince: () => ["web/bible-on-site/src/page.tsx"],
		});
		assert.deepEqual(needs, {
			release_website: {
				result: "success",
				outputs: { needs_bump: "true" },
			},
		});
	});

	it("reconstructs a retry from a draft collision tag", (t) => {
		const needs = reconciliationNeeds(
			fixture(t),
			sourceSha,
			() => ({ draft: true }),
			{
				...present,
				containsCommit: () => false,
				changedFilesSince: () => ["web/bible-on-site/src/page.tsx"],
			},
		);
		assert.deepEqual(needs, {
			release_website: {
				result: "success",
				outputs: { needs_bump: "true" },
			},
		});
	});

	it("leaves an unchanged unpublished tag for its release retry", (t) => {
		assert.deepEqual(
			reconciliationNeeds(fixture(t), sourceSha, () => null, {
				...present,
				containsCommit: () => false,
				changedFilesSince: () => ["docs/guide.md"],
			}),
			{},
		);
	});

	it("leaves a same-commit unpublished tag for its release retry", (t) => {
		assert.deepEqual(
			reconciliationNeeds(fixture(t), sourceSha, () => null, {
				...present,
				containsCommit: () => true,
			}),
			{},
		);
	});

	it("ignores versions with no tag", (t) => {
		assert.deepEqual(
			reconciliationNeeds(fixture(t), sourceSha, publishedWebsite, {
				tagExists: () => false,
			}),
			{},
		);
	});

	it("rejects a mutable or malformed source reference", (t) => {
		assert.throws(
			() => reconciliationNeeds(fixture(t), "master", () => null),
			/immutable source SHA/,
		);
	});
});

describe("reconcileVersionBumps", () => {
	const environment = {
		GITHUB_REPOSITORY: "bible-on-site/bible-on-site",
		GITHUB_SHA: sourceSha,
	} as NodeJS.ProcessEnv;

	it("publishes reconstructed needs through the idle-queue publisher", async (t) => {
		const calls: unknown[][] = [];
		const comparedShas: string[] = [];
		let fetches = 0;
		const count = await reconcileVersionBumps(
			{ ...environment, GITHUB_SHA: "c".repeat(40) },
			{
				fetchTags: () => {
					fetches++;
				},
				headSha: () => sourceSha,
				releaseForTag: publishedWebsite,
				containsCommit: () => false,
				tagExists: (tag: string) => tag === "website-v1.0.0",
				changedFilesSince: (_tag, sha) => {
					comparedShas.push(sha);
					return ["web/bible-on-site/src/page.tsx"];
				},
				execute: async (...args) => {
					calls.push(args);
				},
			},
			fixture(t),
		);
		assert.equal(count, 1);
		assert.equal(fetches, 1);
		assert.equal(calls.length, 1);
		assert.deepEqual(comparedShas, [sourceSha]);
		assert.deepEqual(calls[0]?.[0], {
			release_website: {
				result: "success",
				outputs: { needs_bump: "true" },
			},
		});
		assert.equal(calls[0]?.[1], "all");
		assert.equal(calls[0]?.[2], true);
		assert.equal(
			(calls[0]?.[3] as NodeJS.ProcessEnv).GITHUB_SHA,
			sourceSha,
			"the publisher receives the checked-out master SHA, not the stale schedule event SHA",
		);
	});

	it("does not publish when no current-version release is pending", async (t) => {
		let executions = 0;
		const count = await reconcileVersionBumps(
			environment,
			{
				fetchTags: () => {},
				headSha: () => sourceSha,
				releaseForTag: () => null,
				tagExists: () => false,
				execute: async () => {
					executions++;
				},
			},
			fixture(t),
		);
		assert.equal(count, 0);
		assert.equal(executions, 0);
	});

	it("rejects a mutable checkout head before release lookup", async (t) => {
		let lookups = 0;
		await assert.rejects(
			reconcileVersionBumps(
				environment,
				{
					fetchTags: () => {},
					headSha: () => "master",
					releaseForTag: () => {
						lookups++;
						return null;
					},
				},
				fixture(t),
			),
			/immutable source SHA/,
		);
		assert.equal(lookups, 0);
	});
});

describe("createReleaseLookup", () => {
	it("reads every exact release tag in one GraphQL request", (t) => {
		const calls: string[][] = [];
		const lookup = createReleaseLookup("o/r", fixture(t), (args) => {
			calls.push(args);
			return JSON.stringify({
				data: {
					repository: {
						website: { isDraft: false },
						admin: null,
						api: { isDraft: true },
						bulletin: null,
						app: null,
					},
				},
			});
		});
		assert.equal(calls.length, 1);
		assert.deepEqual(calls[0]?.slice(0, 3), ["api", "graphql", "-f"]);
		assert.ok(calls[0]?.includes("websiteTag=website-v1.0.0"));
		assert.equal(lookup("website-v1.0.0")?.draft, false);
		assert.equal(lookup("api-v1.0.0")?.draft, true);
		assert.equal(lookup("admin-v1.0.0"), null);
	});

	it("fails closed when GitHub omits repository data", (t) => {
		assert.throws(
			() =>
				createReleaseLookup("o/r", fixture(t), () =>
					JSON.stringify({ data: { repository: null } }),
				),
			/no repository data/,
		);
	});
});

test("tagContainsCommit treats the tag commit and its ancestors as covered", (t) => {
	const root = mkdtempSync(join(tmpdir(), "version-tag-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const git = (...args: string[]) =>
		execFileSync("git", args, { cwd: root, encoding: "utf8" });
	git("init", "-b", "master");
	git("config", "user.name", "Test");
	git("config", "user.email", "test@example.invalid");
	writeFileSync(join(root, "file.txt"), "one");
	git("add", ".");
	git("commit", "-m", "one");
	const released = git("rev-parse", "HEAD").trim();
	git("tag", "-a", "website-v1.0.0", "-m", "release");
	writeFileSync(join(root, "file.txt"), "two");
	git("commit", "-am", "two");
	assert.equal(tagContainsCommit("website-v1.0.0", released, root), true);
	assert.equal(
		tagContainsCommit("website-v1.0.0", git("rev-parse", "HEAD").trim(), root),
		false,
	);
});

test("filesChangedSince keeps literal Unicode paths and rename deletions visible", (t) => {
	const root = mkdtempSync(join(tmpdir(), "version-diff-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const git = (...args: string[]) =>
		execFileSync("git", args, { cwd: root, encoding: "utf8" });
	git("init", "-b", "master");
	git("config", "user.name", "Test");
	git("config", "user.email", "test@example.invalid");
	mkdirSync(join(root, "web/bible-on-site/src"), { recursive: true });
	writeFileSync(join(root, "web/bible-on-site/src/old.tsx"), "old");
	git("add", ".");
	git("commit", "-m", "base");
	git("tag", "website-v1.0.0");
	mkdirSync(join(root, "app-android/src"), { recursive: true });
	git("mv", "web/bible-on-site/src/old.tsx", "app-android/src/old.tsx");
	writeFileSync(join(root, "web/bible-on-site/src/אב.tsx"), "new");
	git("add", ".");
	git("commit", "-m", "head");

	assert.equal(gitTagExists("website-v1.0.0", root), true);
	assert.equal(gitTagExists("website-v0.9.0", root), false);
	const files = filesChangedSince(
		"website-v1.0.0",
		git("rev-parse", "HEAD").trim(),
		root,
	);
	assert.ok(files.includes("web/bible-on-site/src/old.tsx"));
	assert.ok(files.includes("web/bible-on-site/src/אב.tsx"));
});

test("the reconciliation workflow classifies the checked-out master revision", () => {
	const workflow = parse(
		readFileSync(
			new URL(
				"../../../.github/workflows/version-bump-reconciliation.yml",
				import.meta.url,
			),
			"utf8",
		),
	);
	const steps = workflow.jobs.reconcile.steps;
	const sourceIndex = steps.findIndex((step) => step.id === "source");
	const publishIndex = steps.findIndex(
		(step) => step.name === "Publish missing version bumps",
	);

	assert.ok(sourceIndex > 0);
	assert.ok(publishIndex > sourceIndex);
	assert.match(steps[sourceIndex].run, /git rev-parse HEAD/);
	assert.equal(
		steps[publishIndex].env.GITHUB_SHA,
		"${{ steps.source.outputs.sha }}",
	);
});

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	REPO_ROOT,
	RENOVATE_CONFIG_PATHS,
	validateRenovateConfig,
} from "./renovate-config.mjs";

test("the repository Renovate configuration passes the structural validation", () => {
	assert.deepEqual(validateRenovateConfig(REPO_ROOT), []);
});

test("Maven Central mirrors stay out of the Gradle Plugin Portal redirect path", () => {
	const config = JSON.parse(readFileSync(join(REPO_ROOT, "renovate.json"), "utf8"));
	const mavenRules = config.packageRules.filter(
		(candidate) =>
			candidate.matchDatasources?.includes("maven") && candidate.registryUrls,
	);
	const generalIndex = mavenRules.findIndex(
		(candidate) => !candidate.matchPackageNames,
	);
	const pluginIndex = mavenRules.findIndex((candidate) =>
		candidate.matchPackageNames?.includes("/\\.gradle\\.plugin$/"),
	);

	assert.notEqual(generalIndex, -1, "renovate.json must mirror ordinary Maven lookups");
	assert.notEqual(pluginIndex, -1, "renovate.json must scope the portal to plugin markers");
	assert.ok(
		pluginIndex > generalIndex,
		"the narrower plugin-marker rule must override the general Maven rule",
	);
	assert.deepEqual(mavenRules[generalIndex].registryUrls, [
		"https://dl.google.com/dl/android/maven2/",
		"https://maven-central.storage-download.googleapis.com/maven2/",
	]);
	assert.equal(
		mavenRules[generalIndex].registryUrls.some((url) => {
			const { hostname } = new URL(url);
			return (
				hostname === "plugins.gradle.org" ||
				hostname === "repo.maven.apache.org" ||
				hostname === "repo1.maven.org"
			);
		}),
		false,
		"ordinary Maven lookups must not reach the portal or Central directly",
	);
	assert.deepEqual(mavenRules[pluginIndex].registryUrls, [
		"https://dl.google.com/dl/android/maven2/",
		"https://maven-central.storage-download.googleapis.com/maven2/",
		"https://plugins.gradle.org/m2/",
	]);
});

test("Firebase transport-support floors hold only major updates", () => {
	const config = JSON.parse(readFileSync(join(REPO_ROOT, "renovate.json"), "utf8"));
	const rule = config.packageRules.find(
		(candidate) =>
			candidate.matchManagers?.includes("gradle") &&
			candidate.matchUpdateTypes?.includes("major") &&
			candidate.matchPackageNames?.includes("com.google.protobuf:protobuf-javalite"),
	);

	assert.ok(rule, "renovate.json must hold protobuf/okio major updates");
	assert.deepEqual(rule.matchManagers, ["gradle"]);
	assert.deepEqual(rule.matchUpdateTypes, ["major"]);
	assert.deepEqual(rule.matchPackageNames, [
		"com.google.protobuf:protobuf-javalite",
		"com.squareup.okio:okio",
	]);
	assert.equal(rule.enabled, false);
	assert.match(rule.description, /continuity/);
	assert.match(rule.description, /guava/i);
	assert.equal(
		rule.matchPackageNames.includes("com.google.guava:guava"),
		false,
		"guava is also a build-tool security floor and stays outside the continuity major hold",
	);
});

test("Docker Hub digest updates keep the scoped upstream stability-check workaround", () => {
	const config = JSON.parse(readFileSync(join(REPO_ROOT, "renovate.json"), "utf8"));
	const rule = config.packageRules.find(
		(candidate) =>
			candidate.matchDatasources?.includes("docker") &&
			candidate.matchUpdateTypes?.includes("digest"),
	);

	assert.ok(rule, "renovate.json must keep the missing-timestamp workaround");
	assert.deepEqual(rule.matchDatasources, ["docker"]);
	assert.deepEqual(rule.matchUpdateTypes, ["digest", "pinDigest"]);
	assert.deepEqual(rule.matchDepNames, [
		"alpine",
		"mongo",
		"mysql",
		"node",
		"oven/bun",
		"rust",
		"swift",
	]);
	assert.equal(rule.minimumReleaseAgeBehaviour, "timestamp-optional");
	assert.equal(
		rule.matchDepNames.some((depName) => depName === "ghcr.io/rustfs/rustfs"),
		false,
		"the GHCR RustFS dependency does not expose lookup release timestamps and must stay outside the workaround",
	);
	assert.match(rule.description, /renovatebot\/renovate\/issues\/45236/);
	assert.equal(
		config.packageRules.some(
			(candidate) =>
				candidate.matchUpdateTypes?.includes("lockFileMaintenance") &&
				candidate.minimumReleaseAgeBehaviour === "timestamp-optional",
		),
		false,
		"lockFileMaintenance has no lookup timestamp and must not bypass release aging",
	);
});

test("Gradle updates stay isolated for mandatory lockfile regeneration", () => {
	const config = JSON.parse(readFileSync(join(REPO_ROOT, "renovate.json"), "utf8"));
	const ruleIndex = config.packageRules.findIndex(
		(candidate) =>
			candidate.matchManagers?.includes("gradle") &&
			candidate.groupSlug === "gradle-minor-patch",
	);

	assert.notEqual(ruleIndex, -1, "renovate.json must isolate Gradle updates");
	const rule = config.packageRules[ruleIndex];
	assert.deepEqual(rule.matchManagers, ["gradle"]);
	assert.deepEqual(rule.matchUpdateTypes, ["minor", "patch"]);
	assert.equal(rule.automerge, false);
	assert.match(rule.description, /allowedUnsafeExecutions/);
	assert.match(rule.description, /--write-locks/);

	const broadIndex = config.packageRules.findIndex(
		(candidate) => candidate.groupSlug === "all-minor-patch",
	);
	assert.ok(
		ruleIndex > broadIndex,
		"the Gradle rule must override the cross-ecosystem non-major auto-merge group",
	);
});

test("GitHub digest datasources keep their own timestamped stability-check workaround", () => {
	const config = JSON.parse(readFileSync(join(REPO_ROOT, "renovate.json"), "utf8"));
	const rule = config.packageRules.find(
		(candidate) =>
			candidate.matchDatasources?.includes("github-tags") &&
			candidate.matchUpdateTypes?.includes("digest"),
	);

	assert.ok(rule, "renovate.json must cover timestamped GitHub digest updates");
	assert.deepEqual(rule.matchDatasources, [
		"github-digest",
		"github-release-attachments",
		"github-tags",
	]);
	assert.deepEqual(rule.matchUpdateTypes, ["digest", "pinDigest"]);
	assert.equal(rule.minimumReleaseAgeBehaviour, "timestamp-optional");
	assert.match(rule.description, /renovatebot\/renovate\/issues\/45236/);

	const workaroundRules = config.packageRules.filter(
		(candidate) =>
			candidate.matchUpdateTypes?.includes("digest") &&
			candidate.minimumReleaseAgeBehaviour === "timestamp-optional",
	);
	assert.equal(
		workaroundRules.length,
		2,
		"digest timestamp exceptions must stay limited to the reviewed Docker Hub and GitHub scopes",
	);
});

test("the pinned SwiftLint archive keeps version and asset digest updates together", () => {
	const config = JSON.parse(readFileSync(join(REPO_ROOT, "renovate.json"), "utf8"));
	const manager = config.customManagers.find(
		(candidate) => candidate.depNameTemplate === "realm/SwiftLint",
	);

	assert.ok(manager, "renovate.json must track the pinned SwiftLint archive");
	assert.equal(manager.datasourceTemplate, "github-release-attachments");
	assert.equal(manager.versioningTemplate, "semver");
	assert.deepEqual(manager.managerFilePatterns, [
		"/^\\.github\\/workflows\\/ci\\.yml$/",
	]);
	assert.equal(manager.matchStrings.length, 1);

	const workflow = readFileSync(join(REPO_ROOT, ".github/workflows/ci.yml"), "utf8");
	// The config-supplied pattern is the behavior under test.
	const configuredPattern = Reflect.construct(RegExp, [manager.matchStrings[0], "g"]);
	const matches = Array.from(workflow.matchAll(configuredPattern));
	assert.equal(matches.length, 1, "the workflow must contain exactly one pinned archive");
	assert.match(matches[0].groups.currentValue, /^[0-9]+\.[0-9]+\.[0-9]+$/);
	assert.match(matches[0].groups.currentDigest, /^[a-f0-9]{64}$/);

	const rule = config.packageRules.find(
		(candidate) =>
			candidate.matchDatasources?.includes("github-release-attachments") &&
			candidate.matchDepNames?.includes("realm/SwiftLint"),
	);
	assert.ok(rule, "SwiftLint must stay outside grouped dependency auto-merge");
	assert.equal(rule.groupName, "SwiftLint");
	assert.equal(rule.automerge, false);
});

test("the CLI entrypoint validates the repo regardless of cwd", () => {
	const cwd = mkdtempSync(join(tmpdir(), "renovate-config-"));
	try {
		const output = execFileSync(
			process.execPath,
			[fileURLToPath(new URL("./renovate-config.mjs", import.meta.url))],
			{ cwd, encoding: "utf8" },
		);
		assert.match(output, /passes the structural validation/);
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
});

function fixture(config) {
	const root = mkdtempSync(join(tmpdir(), "renovate-config-"));
	writeFileSync(
		join(root, "renovate.json"),
		typeof config === "string" ? config : JSON.stringify(config),
	);
	return root;
}

function findingsOf(config) {
	const root = fixture(config);
	try {
		return validateRenovateConfig(root);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

test("missing and unparsable configs fail closed", () => {
	const empty = mkdtempSync(join(tmpdir(), "renovate-config-"));
	try {
		assert.match(validateRenovateConfig(empty)[0], /missing/);
	} finally {
		rmSync(empty, { recursive: true, force: true });
	}
	assert.match(findingsOf("{ not json")[0], /not valid JSON/);
	assert.match(findingsOf("[1]")[0], /must be a JSON object/);
});

test("alternate config locations are validated by file name", () => {
	for (const name of RENOVATE_CONFIG_PATHS.filter((n) => n !== "renovate.json")) {
		const root = mkdtempSync(join(tmpdir(), "renovate-config-"));
		try {
			mkdirSync(dirname(join(root, name)), { recursive: true });
			writeFileSync(
				join(root, name),
				JSON.stringify({ packageRules: [{ matchPackageNames: ["/(broken/"] }] }),
			);
			const findings = validateRenovateConfig(root);
			assert.ok(findings[0].startsWith(`${name}.`), `${name}: ${findings[0]}`);
			assert.match(findings[0], /does not compile/);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	}
});

test("a broken match-field regex is reported", () => {
	const findings = findingsOf({
		packageRules: [{ matchPackageNames: ["/(broken/"] }],
	});
	assert.equal(findings.length, 1);
	assert.match(findings[0], /does not compile/);
});

test("glob and literal match entries are not treated as regex", () => {
	assert.deepEqual(
		findingsOf({
			packageRules: [
				{ matchPackageNames: ["*", "@aws-sdk/*", "cargo-make"] },
				{ allowedVersions: "<26" },
			],
		}),
		[],
	);
});

test("regex custom managers must compile and capture currentValue", () => {
	assert.match(
		findingsOf({
			customManagers: [
				{
					customType: "regex",
					managerFilePatterns: ["/^x$/"],
					matchStrings: ["dep@(?<version>[0-9]+)"],
				},
			],
		})[0],
		/currentValue/,
	);
	assert.match(
		findingsOf({
			customManagers: [
				{
					customType: "regex",
					managerFilePatterns: ["/^x$/"],
					matchStrings: ["dep@([0-9]+"],
				},
			],
		})[0],
		/does not compile/,
	);
});

test("regex custom managers must declare nonempty managerFilePatterns", () => {
	const manager = (extra) => ({
		customManagers: [
			{
				customType: "regex",
				matchStrings: ["dep@(?<currentValue>[0-9]+)"],
				...extra,
			},
		],
	});
	for (const extra of [
		{},
		{ managerFilePatterns: [] },
		{ managerFilePatterns: "x" },
		{ managerFilePatterns: ["glob/*"] },
	]) {
		assert.match(
			findingsOf(manager(extra))[0],
			/managerFilePatterns/,
			JSON.stringify(extra),
		);
	}
});

test("container fields keep their expected shapes", () => {
	for (const [config, expected] of [
		[{ extends: "config:recommended" }, /extends must be a list/],
		[{ packageRules: { automerge: true } }, /packageRules must be a list/],
		[{ packageRules: [42] }, /must be an object/],
		[{ customManagers: [{ customType: "npm" }] }, /customType must be "regex"/],
		[{ vulnerabilityAlerts: true }, /vulnerabilityAlerts must be an object/],
	]) {
		assert.match(findingsOf(config)[0], expected, JSON.stringify(config));
	}
});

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
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	buildModel,
	loadSpecs,
	lockFor,
	main,
	parseSpec,
	renderHtml,
} from "./build.mjs";
import { migrationDriftError } from "./check-pr-drift.mjs";

const spec = parseSpec(
	[
		"# Demo <spec>",
		"- AC-9: outside the section",
		"## Acceptance criteria",
		"",
		"- AC-1: first <b>",
		"  continued",
		"",
		"  orphan line",
		"- AC-2: second",
		"- AC-3: third\r",
		"- AC-4: fourth",
		"## Gaps",
		"- AC-8: not a criterion",
	].join("\n"),
	"demo.md",
);
const meta = { commit: "0123456789abcdef", updated: "2026-01-02T03:04:05Z" };
const PR = "https://github.com/o/r/pull/7";

function data(overrides = {}) {
	return { exclusions: [], progress: [], gates: [], ...overrides };
}

test("parses only the acceptance criteria section and joins continuations", () => {
	assert.equal(spec.title, "Demo <spec>");
	assert.deepEqual(
		spec.criteria.map(({ id, text }) => [id, text]),
		[
			["AC-1", "first <b> continued"],
			["AC-2", "second"],
			["AC-3", "third"],
			["AC-4", "fourth"],
		],
	);
	assert.equal(parseSpec("no heading", "bare.md").title, "bare");
});

test("rejects malformed and duplicate criteria", () => {
	const section = (body) =>
		parseSpec(`## Acceptance criteria\n${body}`, "x.md");
	assert.throws(() => section("- AC-one: a"), /malformed/);
	assert.throws(() => section("- AC-1 a"), /malformed/);
	assert.throws(() => section("- note: a"), /malformed/);
	assert.throws(() => section("- AC-1: a\n- AC-1: b"), /duplicate AC-1/);
});

test("counts only evidenced verified criteria of the applicable ones", () => {
	const model = buildModel(
		[spec],
		data({
			exclusions: [
				{ platforms: ["ios"], criteria: ["demo#AC-4"], reason: "no <ios>" },
			],
			progress: [
				{
					platforms: ["android", "ios"],
					status: "verified",
					evidence: [PR],
					criteria: ["demo#AC-1"],
				},
				{
					platforms: ["android"],
					status: "verified",
					criteria: ["demo#AC-2"],
				},
				{
					platforms: ["android"],
					status: "in-progress",
					blocker: "waiting",
					note: "partial",
					evidence: [
						"https://github.com/o/r/issues/8",
						"https://github.com/o/r/actions/runs/9",
						"https://example.com/log",
					],
					criteria: ["demo#AC-3"],
				},
			],
		}),
		lockFor([spec]),
	);
	assert.deepEqual(model.totals.android, {
		applicable: 4,
		excluded: 0,
		verified: 1,
		implemented: 1,
		"in-progress": 1,
		unassessed: 1,
		missingEvidence: 1,
		needsReview: 0,
	});
	assert.equal(model.totals.ios.applicable, 3);
	assert.equal(model.totals.ios.excluded, 1);
	assert.equal(model.totals.ios.verified, 1);

	const html = renderHtml(model, meta);
	for (const expected of [
		"<strong>1/4</strong>",
		"<strong>1/3</strong>",
		"33%",
		"missing evidence",
		"Blocker: waiting",
		"partial",
		"no &lt;ios&gt;",
		"first &lt;b&gt; continued",
		"PR #7",
		"issue #8",
		"run 9",
		">evidence</a>",
		"0123456789abcdef/docs/app/spec/demo.md",
		"2026-01-02T03:04:05Z",
		"/issues/4171",
	]) {
		assert.ok(html.includes(expected), expected);
	}
	assert.ok(!html.includes("<b> continued"));
	assert.ok(!html.includes("Removed since"));
});

test("flags new, changed and removed criteria and stops counting stale claims", () => {
	const lock = lockFor([spec]);
	lock["demo#AC-1"] = "stale";
	delete lock["demo#AC-2"];
	lock["demo#AC-7"] = "gone";
	const model = buildModel(
		[spec],
		data({
			progress: [
				{
					platforms: ["android"],
					status: "verified",
					evidence: [PR],
					criteria: ["demo#AC-1"],
				},
				{
					platforms: ["android"],
					status: "implemented",
					criteria: ["demo#AC-7"],
				},
			],
			exclusions: [
				{ platforms: ["ios"], criteria: ["demo#AC-7"], reason: "gone" },
			],
		}),
		lock,
	);
	assert.equal(model.totals.android.applicable, 4);
	assert.equal(model.totals.ios.excluded, 0);
	assert.deepEqual(model.changes, { new: 1, changed: 1 });
	assert.deepEqual(model.removed, ["demo#AC-7"]);
	assert.equal(model.totals.android.verified, 0);
	assert.equal(model.totals.android.needsReview, 1);
	const html = renderHtml(model, meta);
	assert.ok(html.includes("needs re-verification"));
	assert.ok(html.includes("2 new/changed"));
	assert.ok(html.includes("Removed since last review: demo#AC-7"));
});

test("shows n/a when nothing is applicable", () => {
	const empty = parseSpec("# Empty", "empty.md");
	const model = buildModel([empty], data(), {});
	assert.ok(renderHtml(model, meta).includes("n/a"));
});

test("keeps release gates out of feature coverage", () => {
	const model = buildModel(
		[spec],
		data({
			gates: [
				{
					title: "Cutover",
					android: { status: "verified", evidence: [PR] },
				},
			],
		}),
		lockFor([spec]),
	);
	assert.equal(model.totals.android.verified, 0);
	assert.equal(model.gates[0].platforms.android.status, "verified");
	assert.equal(model.gates[0].platforms.ios.status, "unassessed");

	const unproven = buildModel(
		[spec],
		data({ gates: [{ title: "Cutover", android: { status: "verified" } }] }),
		lockFor([spec]),
	);
	const html = renderHtml(unproven, meta);
	assert.ok(html.includes("missing evidence"));
	assert.ok(!html.includes(">verified</span>"));
});

test("rejects invalid progress data", () => {
	const entry = {
		platforms: ["android"],
		status: "verified",
		criteria: ["demo#AC-1"],
	};
	const build = (overrides) => () =>
		buildModel([spec], data(overrides), lockFor([spec]));
	const progress = (change) => build({ progress: [{ ...entry, ...change }] });
	assert.throws(progress({ status: "done" }), /unknown status/);
	assert.throws(progress({ platforms: ["web"] }), /unknown platform/);
	assert.throws(progress({ criteria: ["demo#AC-99"] }), /unknown criterion/);
	assert.throws(progress({ evidence: ["javascript:alert(1)"] }), /https/);
	assert.throws(build({ progress: [entry, entry] }), /listed twice/);
	assert.throws(
		build({ gates: [{ title: "g", ios: { status: "nope" } }] }),
		/unknown status/,
	);
});

test("builds and accepts from a repository checkout", (t) => {
	const root = mkdtempSync(join(tmpdir(), "dashboard-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const specDir = join(root, "docs/app/spec");
	const dataDir = join(root, "docs/app/migration");
	mkdirSync(specDir, { recursive: true });
	mkdirSync(dataDir, { recursive: true });
	writeFileSync(join(specDir, "README.md"), "# Index");
	writeFileSync(
		join(specDir, "new-spec.md"),
		"# Fresh\n## Acceptance criteria\n- AC-1: a\n",
	);
	writeFileSync(join(dataDir, "progress.json"), JSON.stringify(data()));
	const git = (...args) =>
		execFileSync("git", ["-C", root, ...args], { stdio: "ignore" });
	git("init");
	git(
		"-c",
		"user.name=t",
		"-c",
		"user.email=t@example.com",
		"-c",
		"commit.gpgsign=false",
		"commit",
		"--allow-empty",
		"-m",
		"seed",
	);

	const lockPath = main(["--accept"], root);
	assert.deepEqual(Object.keys(JSON.parse(readFileSync(lockPath, "utf8"))), [
		"new-spec#AC-1",
	]);
	assert.ok(readFileSync(main([], root), "utf8").includes("Fresh"));
	const out = main(["--out", join(root, "site")], root);
	assert.equal(out, join(root, "site", "index.html"));
});

test("requires migration accounting for each native app directory", () => {
	for (const dir of ["app", "app-android", "app-ios"]) {
		const error = migrationDriftError([`${dir}/src/Reader`]);
		assert.match(error, /update docs\/app\/migration\/progress\.json/);
		assert.match(error, /Migration-Dashboard: no-impact — <reason>/);
	}
});

test("accepts native changes with a migration tracker update", () => {
	assert.equal(
		migrationDriftError([
			"app-android/app/src/Reader.kt",
			"docs/app/migration/progress.json",
		]),
		undefined,
	);
});

test("accepts native changes with a no-impact justification", () => {
	for (const marker of [
		"Migration-Dashboard: no-impact — Refactors test helpers only.",
		"Migration-Dashboard: no-impact (Refactors test helpers only.)",
	]) {
		assert.equal(
			migrationDriftError(
				["app-ios/Tests/Reader.swift"],
				`Summary\r\n${marker}\r\n`,
			),
			undefined,
		);
	}
});

test("rejects no-impact markers without a reason", () => {
	for (const marker of [
		"Migration-Dashboard: no-impact",
		"Migration-Dashboard: no-impact —   ",
		"Migration-Dashboard: no-impact ( )",
	]) {
		assert.match(
			migrationDriftError(["app/BibleOnSite/Reader.cs"], marker),
			/non-empty explanation/,
		);
	}
});

test("accepts unrelated or empty diffs without migration accounting", () => {
	assert.equal(
		migrationDriftError(["web/app/Reader.ts", "app-ios-notes.md"]),
		undefined,
	);
	assert.equal(migrationDriftError([]), undefined);
});

test("repository data is valid and every spec has criteria", () => {
	const root = fileURLToPath(new URL("../../", import.meta.url));
	const specs = loadSpecs(root);
	assert.ok(specs.every(({ criteria }) => criteria.length > 0));
	const read = (name) =>
		JSON.parse(readFileSync(join(root, "docs/app/migration", name), "utf8"));
	const model = buildModel(
		specs,
		read("progress.json"),
		read("criteria.lock.json"),
	);
	assert.equal(model.specs.length, specs.length);
});

import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { discoverShardInputs, mergeExecTrees, mergeRunnerArtifacts, validateRunnerEvidence } from "./merge-runner-shards.mjs";

const sha = "a".repeat(40);
const timing = { status: "completed", exitCode: 0, elapsedMs: 400000, deadlineMs: 900000 };
const evidence = (test, platform = "ios") => ({ test, platform, outcome: "passed" });
const part = (...ids) => ({ timing, evidence: ids.map((id) => evidence(id)) });
const plan = (...groups) => ({
  kind: "ios-shard-plan", schemaVersion: 1, suite: "app-mobile-e2e", platform: "ios",
  mode: "shadow", testedSha: sha, fingerprint: "fp",
  runSet: groups.flat().sort(),
  shards: groups.map((tests, index) => ({ shard: index + 1, tests, estimatedMs: 1000 })),
});
const caseManifest = (shard, tests, shards, platform = "ios") => ({
  schemaVersion: 1, suite: "app-mobile-e2e", platform, selectAll: false, testedSha: sha,
  shard, shards, selected: tests.map((id) => ({ id, reasons: [] })),
});
// The extractor emits this row for a case the shard's manifest skipped —
// TRX/JUnit still enumerate it as NotExecuted, so every shard's tree lists
// the whole suite: its own cases measured, the rest as these placeholders.
const ghost = (id) => ({
  id, cases: [], attribution: "unmeasured", measured: false,
  outcome: "notexecuted", sessions: [], nodes: [], files: [],
  visits: { sequence: 0, branch: 0, methodEntries: 0 },
});
// Ran but left no dump — unmeasured yet still claims execution.
const ranNoDump = (id) => ({
  id, cases: [], attribution: "unmeasured", measured: false,
  outcome: "passed", sessions: ["s-1"], nodes: [], files: [],
  visits: { sequence: 0, branch: 0, methodEntries: 0 },
});
function tree(id, hash, placeholders = [], platform = "ios") {
  return {
    kind: "exec-coverage-tree", schemaVersion: 1, suite: "app-mobile-e2e", platform,
    snapshotSha: sha, configuration: "Debug", collector: "altcover", collectorVersion: "9",
    envFingerprint: hash, collectedAtUtc: "2026-10-14T00:00:00Z", complete: false,
    modules: [{ name: "BibleOnSite", hash }], nodes: { "file:app/BibleOnSite/X.cs": { kind: "file", decl: "app/BibleOnSite/X.cs" } },
    tests: Object.fromEntries([
      [id, { id, attribution: "per-test", measured: true, outcome: "passed", files: ["app/BibleOnSite/X.cs"] }],
      ...placeholders.map((ghostId) => [ghostId, ghost(ghostId)]),
    ]),
    shared: { reasons: [hash], nodes: [], files: ["app/BibleOnSite/Startup.cs"] }, unmatchedEvidence: [],
    diagnostics: { attribution: "per-test", dumpsTotal: 1, dumpsApplied: 1, unknownPointIds: 0, errorDumps: [], incompatibleDumps: [], missingDumps: [] },
  };
}

test("requires a disjoint successful union of every planned scenario", () => {
  assert.deepEqual([...validateRunnerEvidence([part("a", "b"), part("c")], ["a", "b", "c"], "ios")], ["a", "b", "c"]);
  assert.throws(() => validateRunnerEvidence([part("a"), part("b")], ["a", "b", "c"], "ios"), /missing=c/);
  assert.throws(() => validateRunnerEvidence([part("a"), part("a")], ["a"], "ios"), /overlap/);
  assert.throws(() => validateRunnerEvidence([part("a"), part("b")], ["a"], "ios"), /extra=b/);
  assert.throws(() => validateRunnerEvidence([], ["a"], "ios"), /No ios runners/);
});

test("a timed-out runner or failed scenario cannot publish a complete union", () => {
  assert.throws(() => validateRunnerEvidence([{ ...part("a"), timing: { status: "timed-out", exitCode: 124 } }, part("b")], ["a", "b"], "ios"), /did not finish/);
  assert.throws(() => validateRunnerEvidence([{ timing, evidence: [{ ...evidence("a"), outcome: "failed" }] }, part("b")], ["a", "b"], "ios"), /missing=a/);
});

test("requires one passed result per recovered case on a single shard", () => {
  const passed = evidence("a", "android");
  const failed = { ...passed, outcome: "failed" };
  const recovered = { timing, evidence: [failed, passed] };
  const verify = (...parts) => validateRunnerEvidence(parts, ["a"], "android");
  assert.deepEqual([...verify(recovered)], ["a"]);
  assert.throws(() => verify({ timing, evidence: [failed] }), /missing=a/);
  assert.throws(() => verify({ timing, evidence: [failed, passed, passed] }), /overlap/);
  assert.throws(() => verify({ timing, evidence: [failed] }, { timing, evidence: [passed] }), /overlap/);
});

test("a single-shard plan reads the artifact download-artifact extracted into the inputs root", () => {
  const root = mkdtempSync(join(tmpdir(), "shard-inputs-"));
  try {
    assert.throws(() => discoverShardInputs(root, plan(["a"])), /Missing artifacts for ios shard 1/);
    writeFileSync(join(root, "case-manifest.json"), "{}");
    assert.deepEqual(discoverShardInputs(root, plan(["a"])), [root]);
    assert.throws(() => discoverShardInputs(root, plan(["a"], ["b"])), /Missing artifacts for ios shard 1/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("locates shard artifact directories by the shard number in their name", () => {
  const root = mkdtempSync(join(tmpdir(), "shard-inputs-"));
  try {
    for (const name of ["app-mobile-e2e-shard.7.ios-shard2", "app-mobile-e2e-shard.7.ios-shard1", "unrelated"]) {
      mkdirSync(join(root, name), { recursive: true });
    }
    const inputs = discoverShardInputs(root, plan(["a"], ["b", "c"]));
    assert.deepEqual(inputs.map((input) => input.split(/[\\/]/).pop()),
      ["app-mobile-e2e-shard.7.ios-shard1", "app-mobile-e2e-shard.7.ios-shard2"]);
    assert.throws(() => discoverShardInputs(root, plan(["a"], ["b"], ["c"])), /Missing artifacts for ios shard 3/);
    mkdirSync(join(root, "app-mobile-e2e-shard.8.ios-shard1"), { recursive: true });
    assert.throws(() => discoverShardInputs(root, plan(["a"], ["b", "c"])), /Duplicate artifact/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("retains independent build hashes, startup coverage and every test attribution", () => {
  const merged = mergeExecTrees([tree("a", "hash-one"), tree("b", "hash-two"), tree("c", "hash-three")], sha, true, "ios");
  assert.deepEqual(Object.keys(merged.tests), ["a", "b", "c"]);
  assert.equal(merged.modules.length, 3);
  assert.deepEqual(merged.shared.reasons, ["hash-one", "hash-three", "hash-two"].sort());
  assert.equal(merged.diagnostics.dumpsApplied, 3);
  assert.equal(merged.complete, true);
});

test("refuses execution evidence from another commit or an overlapping test", () => {
  assert.throws(() => mergeExecTrees([tree("a", "h1"), { ...tree("b", "h2"), snapshotSha: "b".repeat(40) }], sha, true, "ios"), /snapshot SHA/);
  assert.throws(() => mergeExecTrees([tree("a", "h1"), tree("a", "h2")], sha, true, "ios"), /overlap/);
});

// #2263 in-process manifest skips: each shard's report enumerates the whole
// suite, so the extractor writes unmeasured placeholders for the cases other
// shards own. Those ghosts must not collide with the shard that ran them.
test("never-executed placeholders never collide with the executing shard's entry", () => {
  const merged = mergeExecTrees(
    [tree("a", "h1", ["b", "c"]), tree("b", "h2", ["a", "c"])], sha, true, "ios");
  assert.equal(merged.tests.a.measured, true);
  assert.equal(merged.tests.b.measured, true);
  // A case no shard executed survives as one unmeasured entry.
  assert.equal(merged.tests.c.attribution, "unmeasured");
  assert.equal(merged.tests.c.measured, false);
  // Order is irrelevant: the measured entry wins the ghost either way.
  const reversed = mergeExecTrees(
    [tree("b", "h2", ["a"]), tree("a", "h1", ["b"])], sha, true, "ios");
  assert.equal(reversed.tests.a.attribution, "per-test");
  assert.equal(reversed.tests.b.attribution, "per-test");
});

test("a case that ran without a dump in one shard still claims it", () => {
  // Shard 1 executed "b" but its dump pull failed silently; shard 2 skipped
  // it. The executed entry wins the ghost and the union still lists it
  // missing — but the ghost rows other shards carried do not.
  const first = tree("a", "h1", ["c"]);
  first.tests.b = ranNoDump("b");
  first.diagnostics.missingDumps = ["b", "c"];
  const second = tree("d", "h2", ["a", "b", "c"]);
  second.diagnostics.missingDumps = ["a", "b", "c"];
  const merged = mergeExecTrees([first, second], sha, true, "ios");
  assert.equal(merged.tests.b.outcome, "passed");
  assert.deepEqual(merged.diagnostics.missingDumps, ["b"]);
});

// JUnit case ids are `classname.name` — the same xUnit FQN form the planner
// and the evidence records use.
function writeShardInput(input, shard, shards, ids, junitTimes, platform = "ios") {
  mkdirSync(join(input, "coverage-evidence"), { recursive: true });
  mkdirSync(join(input, "app-coverage"), { recursive: true });
  mkdirSync(join(input, "coverage-app"), { recursive: true });
  mkdirSync(join(input, "results"), { recursive: true });
  writeFileSync(join(input, "pilot-timing.json"), JSON.stringify(timing));
  writeFileSync(join(input, "case-manifest.json"), JSON.stringify(caseManifest(shard, ids, shards, platform)));
  for (const id of ids) {
    writeFileSync(join(input, "coverage-evidence", `${id}.json`), JSON.stringify(evidence(id, platform)));
  }
  if (junitTimes) {
    writeFileSync(join(input, "results", "mobile-e2e.xml"),
      `<testsuite>${Object.entries(junitTimes).map(([name, seconds]) =>
        `<testcase classname="Suite.Pilot" name="${name}" time="${seconds}"/>`).join("")}</testsuite>`);
  }
  writeFileSync(join(input, "app-coverage", "_startup-passed.json"), JSON.stringify({ source: shard }));
  writeFileSync(join(input, "exec-coverage-tree.json"), JSON.stringify(tree(ids[0], `hash-${shard}`, [], platform)));
  writeFileSync(join(input, "coverage-app", "lcov.info"), `SF:/runner/app/BibleOnSite/X.cs\nDA:1,${shard === 1 ? 1 : 0}\nDA:2,${shard === 2 ? 1 : 0}\nend_of_record\n`);
}

test("merges LCOV, timings and evidence across every planned shard", () => {
  const root = mkdtempSync(join(tmpdir(), "runner-shards-"));
  try {
    const inputs = [join(root, "shard1"), join(root, "shard2")];
    writeShardInput(inputs[0], 1, 2, ["Suite.Pilot.a"], { a: 30 });
    writeShardInput(inputs[1], 2, 2, ["Suite.Pilot.b"], { b: 50 });
    const shardPlan = plan(["Suite.Pilot.a"], ["Suite.Pilot.b"]);
    const { complete, overheadMs } = mergeRunnerArtifacts(inputs, root, sha, shardPlan,
      ["Suite.Pilot.a", "Suite.Pilot.b"]);
    assert.equal(complete, true);
    // 400s pilot − 30s of cases vs 400s − 50s → mean of 370s and 350s.
    assert.equal(overheadMs, 360_000);
    const lcov = readFileSync(join(root, "coverage-app", "lcov.info"), "utf8");
    assert.equal(lcov.match(/SF:/g).length, 1);
    assert.match(lcov, /DA:1,1/);
    assert.match(lcov, /DA:2,1/);
    assert.equal(JSON.parse(readFileSync(join(root, "app-coverage", "shard2-_startup-passed.json"), "utf8")).source, 2);
    assert.deepEqual(JSON.parse(readFileSync(join(root, "case-timings.json"), "utf8")),
      { "Suite.Pilot.a": 30_000, "Suite.Pilot.b": 50_000 });
    const union = JSON.parse(readFileSync(join(root, "runner-union.json"), "utf8"));
    assert.equal(union.planFingerprint, "fp");
    assert.deepEqual(union.shards.map((shard) => [shard.shard, shard.observedMs]), [[1, 30_000], [2, 50_000]]);
    // A plan covering only part of the suite reports complete=false.
    const partial = mergeRunnerArtifacts(inputs, root, sha, { ...shardPlan, mode: "enforce" },
      ["Suite.Pilot.a", "Suite.Pilot.b", "Suite.Pilot.c"]);
    assert.equal(partial.complete, false);
    assert.equal(JSON.parse(readFileSync(join(root, "runner-union.json"), "utf8")).complete, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("merges both Android artifacts and retains the original reports with union metadata", () => {
  const root = mkdtempSync(join(tmpdir(), "runner-shards-"));
  try {
    const inputs = ["android-shard1", "android-shard2"].map((name) =>
      join(root, `app-mobile-e2e-shard.7.${name}`));
    const ids = ["Suite.Pilot.a", "Suite.Pilot.b"];
    const androidPlan = { ...plan([ids[0]], [ids[1]]), kind: "android-shard-plan", platform: "android" };
    writeShardInput(inputs[0], 1, 2, [ids[0]], { a: 31 }, "android");
    writeShardInput(inputs[1], 2, 2, [ids[1]], { b: 45 }, "android");
    writeFileSync(join(inputs[1], "results", "mobile-e2e.trx"), "<TestRun />");
    mkdirSync(join(root, "app-mobile-e2e-shard.7.ios-shard1"));
    assert.deepEqual(discoverShardInputs(root, androidPlan), inputs);

    const output = join(root, "combined");
    assert.deepEqual(mergeRunnerArtifacts(inputs, output, sha, androidPlan, ids),
      { complete: true, overheadMs: 362_000 });
    const union = JSON.parse(readFileSync(join(output, "runner-union.json"), "utf8"));
    assert.equal(union.platform, "android");
    assert.deepEqual(union.tests, ids);
    const exec = JSON.parse(readFileSync(join(output, "exec-coverage-tree.json"), "utf8"));
    assert.equal(exec.platform, "android");
    assert.equal(exec.complete, true);
    assert.equal(exec.modules.length, 2);
    assert.equal(readFileSync(join(output, "results", "shard2", "mobile-e2e.trx"), "utf8"), "<TestRun />");
    assert.match(readFileSync(join(output, "results", "shard1", "mobile-e2e.xml"), "utf8"), /time="31"/);
    assert.throws(() => mergeRunnerArtifacts(inputs, output, sha, androidPlan, [...ids, "Suite.Pilot.c"]),
      /shadow android shard plan does not cover/);

    const record = join(inputs[1], "coverage-evidence", `${ids[1]}.json`);
    writeFileSync(record, JSON.stringify(evidence(ids[1])));
    assert.throws(() => mergeRunnerArtifacts(inputs, output, sha, androidPlan, ids), /Unsuccessful android evidence/);
    writeFileSync(record, JSON.stringify(evidence(ids[0], "android")));
    assert.throws(() => mergeRunnerArtifacts(inputs, output, sha, androidPlan, ids), /outside its assignment/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("publishes the verified final pass even when executable coverage came from a failed attempt", () => {
  const root = mkdtempSync(join(tmpdir(), "runner-shards-recovered-"));
  try {
    const input = join(root, "shard1");
    const output = join(root, "combined");
    const id = "Suite.Pilot.recovered";
    const androidPlan = { ...plan([id]), kind: "android-shard-plan", platform: "android" };
    writeShardInput(input, 1, 1, [id], { recovered: 55 }, "android");
    const failedFile = join(input, "coverage-evidence", `${id}-failed.json`);
    writeFileSync(failedFile, JSON.stringify({ ...evidence(id, "android"), outcome: "failed" }));
    const staleTree = tree(id, "first-attempt", [], "android");
    staleTree.tests[id].outcome = "failed";
    writeFileSync(join(input, "exec-coverage-tree.json"), JSON.stringify(staleTree));

    const { complete } = mergeRunnerArtifacts([input], output, sha, androidPlan, [id]);
    assert.equal(complete, true);
    assert.equal(JSON.parse(readFileSync(failedFile, "utf8")).outcome, "failed");
    assert.throws(() => readFileSync(join(output, "coverage-evidence", `${id}-failed.json`)), { code: "ENOENT" });
    assert.equal(JSON.parse(readFileSync(join(output, "coverage-evidence", `${id}.json`), "utf8")).outcome, "passed");
    const exec = JSON.parse(readFileSync(join(output, "exec-coverage-tree.json"), "utf8"));
    assert.equal(exec.tests[id].outcome, "passed");
    assert.deepEqual(exec.tests[id].files, staleTree.tests[id].files);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("merges three planned shards and tolerates a missing JUnit report", () => {
  const root = mkdtempSync(join(tmpdir(), "runner-shards-"));
  try {
    const inputs = [join(root, "shard1"), join(root, "shard2"), join(root, "shard3")];
    writeShardInput(inputs[0], 1, 3, ["Suite.Pilot.a"], { a: 30 });
    writeShardInput(inputs[1], 2, 3, ["Suite.Pilot.b"], { b: 50 });
    // No JUnit report on the third shard: durations fall back to evidence
    // spans — here none are timestamped, so the case is simply unmeasured.
    writeShardInput(inputs[2], 3, 3, ["Suite.Pilot.c"], null);
    const { complete, overheadMs } = mergeRunnerArtifacts(inputs, root, sha,
      plan(["Suite.Pilot.a"], ["Suite.Pilot.b"], ["Suite.Pilot.c"]),
      ["Suite.Pilot.a", "Suite.Pilot.b", "Suite.Pilot.c"]);
    assert.equal(complete, true);
    assert.equal(overheadMs, 360_000);
    const timings = JSON.parse(readFileSync(join(root, "case-timings.json"), "utf8"));
    assert.deepEqual(timings, { "Suite.Pilot.a": 30_000, "Suite.Pilot.b": 50_000 });
    const union = JSON.parse(readFileSync(join(root, "runner-union.json"), "utf8"));
    assert.equal(union.shards[2].observedMs, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("fails the merge when a shard ran a different manifest than planned", () => {
  const root = mkdtempSync(join(tmpdir(), "runner-shards-"));
  try {
    const inputs = [join(root, "shard1"), join(root, "shard2")];
    writeShardInput(inputs[0], 1, 2, ["Suite.Pilot.a"], { a: 30 });
    writeShardInput(inputs[1], 2, 2, ["Suite.Pilot.b"], { b: 50 });
    // A stale manifest — shard 2 claims it was assigned "z", not "b".
    writeFileSync(join(inputs[1], "case-manifest.json"), JSON.stringify(caseManifest(2, ["Suite.Pilot.z"], 2)));
    assert.throws(
      () => mergeRunnerArtifacts(inputs, root, sha,
        plan(["Suite.Pilot.a"], ["Suite.Pilot.b"]), ["Suite.Pilot.a", "Suite.Pilot.b"]),
      /did not run its assigned manifest/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

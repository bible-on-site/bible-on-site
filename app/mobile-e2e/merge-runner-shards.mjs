import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mergeShardEvidence, mergeShardAppCoverage } from "./shards.mjs";
import { shardMatrix } from "./appium-matrix.mjs";
import { loadEvidence } from "../../devops/github/ci/e2e-impact/collect-appium.ts";
import { loadRules } from "../../devops/github/ci/e2e-impact/model.ts";
import { applicableTests } from "../../devops/github/ci/e2e-impact/select.ts";
import { discoverSuiteTests } from "../../devops/github/ci/e2e-impact/xunit-discovery.ts";
import { junitDurations, evidenceDurations } from "../../devops/github/ci/e2e-impact/timings.ts";
import { canonicalize, sha256, validateExecTree } from "../../devops/e2e-coverage-trees/model.ts";
import { mergeLcovTexts } from "../../devops/merge-lcov.mts";

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const union = (...arrays) => [...new Set(arrays.flat())].sort();

// Locates one downloaded artifact directory per planned shard, keyed by the
// shard number in its name (app-mobile-e2e-shard.<run>.<platform>-shard<N>).
// download-artifact extracts a pattern matching exactly one artifact straight
// into its path, so a single-shard plan may find its files in inputsDir itself.
export function discoverShardInputs(inputsDir, plan) {
  if (plan.shards.length === 1 && readdirSync(inputsDir).includes("case-manifest.json")) return [inputsDir];
  const byShard = new Map();
  for (const name of readdirSync(inputsDir)) {
    const match = /(android|ios)-shard(\d+)$/.exec(name);
    if (match?.[1] !== plan.platform) continue;
    const index = Number(match[2]);
    if (byShard.has(index)) throw new Error(`Duplicate artifact for ${plan.platform} shard ${index}.`);
    byShard.set(index, join(inputsDir, name));
  }
  const inputs = plan.shards.map((shard) => {
    const dir = byShard.get(shard.shard);
    if (dir === undefined) throw new Error(`Missing artifacts for ${plan.platform} shard ${shard.shard}.`);
    return dir;
  });
  if (byShard.size !== inputs.length) throw new Error(`Unexpected ${plan.platform} shard artifact.`);
  return inputs;
}

// An `unmeasured` entry whose outcome is skipped/NotExecuted records a case
// the shard's manifest never let run — it claims no execution and may appear
// in every shard's tree. Any other entry (per-test/shared/error evidence, or
// an executed-but-unmeasured case) claims the shard ran it and must stay
// unique across the union.
const claimsExecution = (test) =>
  test.attribution !== "unmeasured" ||
  (test.outcome !== "skipped" && test.outcome !== "notexecuted");

// Independent runners may produce distinct instrumented module hashes.
// Execution evidence joins by source declaration; retain every module/hash
// and each shard's diagnostics instead of attaching dumps to another build.
export function mergeExecTrees(trees, snapshotSha, complete, platform) {
  if (trees.length === 0) throw new Error(`No ${platform} runner trees to merge.`);
  const result = structuredClone(trees[0]);
  result.nodes = {};
  result.tests = {};
  for (const tree of trees) {
    const error = validateExecTree(tree, { suite: "app-mobile-e2e", platform });
    if (error || tree.snapshotSha !== snapshotSha) {
      throw new Error(`Incompatible ${platform} execution tree: ${error ?? "snapshot SHA"}`);
    }
    for (const [id, node] of Object.entries(tree.nodes)) {
      const prior = result.nodes[id];
      if (prior && (prior.kind !== node.kind || prior.decl !== node.decl)) {
        throw new Error(`Conflicting source declaration: ${id}`);
      }
      result.nodes[id] = prior ? {
        ...prior,
        files: union(prior.files ?? [], node.files ?? []),
        parents: union(prior.parents ?? [], node.parents ?? []),
        ...(prior.span && node.span ? {
          span: [Math.min(prior.span[0], node.span[0]), Math.max(prior.span[1], node.span[1])],
        } : {}),
      } : node;
    }
    for (const [id, test] of Object.entries(tree.tests)) {
      const prior = result.tests[id];
      if (prior === undefined) {
        result.tests[id] = test;
        continue;
      }
      // A never-executed placeholder (the in-process manifest skips
      // unassigned cases, so TRX/JUnit still report them) claims no evidence
      // and cannot collide; the entry from the shard that ran the test wins.
      // Two claiming entries still mean a real overlap.
      if (!claimsExecution(test)) continue;
      if (claimsExecution(prior)) throw new Error(`Execution coverage overlap: ${id}`);
      result.tests[id] = test;
    }
  }
  result.complete = complete;
  result.collectedAtUtc = new Date().toISOString();
  result.modules = [...new Map(trees.flatMap((tree) => tree.modules)
    .map((module) => [canonicalize(module), module])).values()];
  result.envFingerprint = sha256(trees.map((tree) => tree.envFingerprint).sort());
  result.shared = {
    reasons: union(...trees.map((tree) => tree.shared.reasons)),
    nodes: union(...trees.map((tree) => tree.shared.nodes)),
    files: union(...trees.map((tree) => tree.shared.files)),
  };
  result.unmatchedEvidence = union(...trees.map((tree) => tree.unmatchedEvidence));
  result.diagnostics = {
    attribution: trees.every((tree) => tree.diagnostics.attribution === "per-test") ? "per-test" : "mixed",
    dumpsTotal: trees.reduce((sum, tree) => sum + tree.diagnostics.dumpsTotal, 0),
    dumpsApplied: trees.reduce((sum, tree) => sum + tree.diagnostics.dumpsApplied, 0),
    unknownPointIds: trees.reduce((sum, tree) => sum + tree.diagnostics.unknownPointIds, 0),
    errorDumps: union(...trees.map((tree) => tree.diagnostics.errorDumps)),
    incompatibleDumps: union(...trees.map((tree) => tree.diagnostics.incompatibleDumps)),
    // Only a case that ran somewhere without leaving a dump counts as
    // missing in the union — a measured entry produced one, and a case every
    // shard skipped is unmeasured rather than missing.
    missingDumps: union(...trees.map((tree) => tree.diagnostics.missingDumps))
      .filter((id) => {
        const entry = result.tests[id];
        return entry !== undefined && entry.attribution === "unmeasured" && claimsExecution(entry);
      }),
  };
  return result;
}

// A clean pilot must leave exactly one passed record per assigned case.
// Device-session recovery can also leave a failed record on the same shard.
export function validateRunnerEvidence(parts, expectedIds, platform) {
  if (parts.length === 0) throw new Error(`No ${platform} runners to verify.`);
  const seen = new Set();
  const origins = new Map();
  for (const [index, part] of parts.entries()) {
    if (part.timing.status !== "completed" || part.timing.exitCode !== 0) {
      throw new Error(`A ${platform} runner did not finish its supervised pilot.`);
    }
    for (const record of part.evidence) {
      if (record.platform !== platform || (record.outcome !== "passed" && record.outcome !== "failed")) {
        throw new Error(`Unsuccessful ${platform} evidence: ${record.test}`);
      }
      const origin = origins.get(record.test);
      if (origin !== undefined && origin !== index) throw new Error(`Scenario overlap: ${record.test}`);
      origins.set(record.test, index);
      if (record.outcome === "failed") continue;
      if (seen.has(record.test)) throw new Error(`Scenario overlap: ${record.test}`);
      seen.add(record.test);
    }
  }
  const expected = new Set(expectedIds);
  const missing = [...expected].filter((id) => !seen.has(id));
  const extra = [...origins.keys()].filter((id) => !expected.has(id));
  if (missing.length || extra.length) {
    throw new Error(`${platform} runner union mismatch: missing=${missing.join(",")} extra=${extra.join(",")}`);
  }
  return seen;
}

// Per-case observed durations for one shard: the JUnit report's `time`
// (fixture init included — the cost a shard actually paid), or evidence
// spans when the run produced no report.
function shardDurations(input, evidence) {
  return junitDurations(join(input, "results", "mobile-e2e.xml")) ?? evidenceDurations(evidence);
}

export function mergeRunnerArtifacts(inputs, output, snapshotSha, plan, fullSuiteIds) {
  const { platform } = plan;
  shardMatrix(plan);
  if (plan.suite !== "app-mobile-e2e" || plan.testedSha !== snapshotSha
    || inputs.length !== plan.shards.length) {
    throw new Error(`The ${platform} shard plan does not match this suite, commit or set of runners.`);
  }
  const fullSuite = new Set(fullSuiteIds);
  if (!plan.runSet.every((id) => fullSuite.has(id))) {
    throw new Error(`The ${platform} shard plan includes cases outside the discovered suite.`);
  }
  const complete = plan.runSet.length === fullSuite.size;
  if (!complete && plan.mode === "shadow") {
    throw new Error(`The shadow ${platform} shard plan does not cover the discovered suite.`);
  }
  const parts = inputs.map((input) => ({
    timing: readJson(join(input, "pilot-timing.json")),
    evidence: loadEvidence(join(input, "coverage-evidence")),
  }));
  // The executed manifest in each shard's artifacts must be the assignment
  // the planner made — a rebuilt or stale manifest could otherwise smuggle
  // an extra or missing case past the union check below.
  inputs.forEach((input, index) => {
    const assignment = plan.shards[index];
    const executed = readJson(join(input, "case-manifest.json"));
    const executedIds = (executed.selected ?? []).map((entry) => entry.id).sort();
    if (executed.suite !== plan.suite || executed.platform !== platform
      || executed.testedSha !== snapshotSha || executed.selectAll !== false
      || executed.shard !== assignment.shard || executed.shards !== plan.shards.length
      || canonicalize(executedIds) !== canonicalize(assignment.tests)) {
      throw new Error(`${platform} shard ${assignment.shard} did not run its assigned manifest.`);
    }
    const assigned = new Set(assignment.tests);
    if (parts[index].evidence.some((record) => !assigned.has(record.test))) {
      throw new Error(`${platform} shard ${assignment.shard} produced evidence outside its assignment.`);
    }
  });
  const seen = validateRunnerEvidence(parts, plan.runSet, platform);

  // Timing evidence (#2263): merged per-case durations for the collector's
  // history update, and the mean of per-shard non-case pilot overhead —
  // elapsed minus measured case time — reported as `overhead-ms`.
  const caseTimings = {};
  const overheads = [];
  const shardReports = plan.shards.map((assignment, index) => {
    const durations = shardDurations(inputs[index], parts[index].evidence);
    let observedMs = 0;
    let measuredCases = 0;
    for (const id of assignment.tests) {
      const ms = durations.get(id);
      if (!Number.isFinite(ms) || ms <= 0) continue;
      caseTimings[id] = ms;
      observedMs += ms;
      measuredCases++;
    }
    // A shard with no measured durations cannot split pilot time between
    // cases and overhead — skipping it keeps its elapsed from being charged
    // wholly to setup.
    if (measuredCases > 0) {
      const overhead = parts[index].timing.elapsedMs - observedMs;
      if (overhead > 0) overheads.push(overhead);
    }
    return {
      shard: assignment.shard,
      tests: [...assignment.tests].sort(),
      estimatedMs: assignment.estimatedMs,
      observedMs: Math.round(observedMs),
      elapsedMs: parts[index].timing.elapsedMs,
    };
  });
  const overheadMs = overheads.length === 0 ? null
    : Math.round(overheads.reduce((a, b) => a + b, 0) / overheads.length);

  const tree = mergeExecTrees(inputs.map((input) => readJson(join(input, "exec-coverage-tree.json"))), snapshotSha, complete, platform);
  // A recovered case's failed attempt may be its only usable native dump.
  // Keep those hits and diagnostics, with the final outcome proven above.
  for (const part of parts) {
    for (const record of part.evidence) {
      const test = tree.tests[record.test];
      if (record.outcome === "failed" && test?.outcome === "failed") test.outcome = "passed";
    }
  }
  mkdirSync(join(output, "coverage-app"), { recursive: true });
  // The original runner artifacts retain all attempts. Only final passes
  // feed the aggregate selector evidence and shadow verification.
  mergeShardEvidence(inputs, join(output, "coverage-evidence"),
    (source) => source.endsWith(".json") && readJson(source).outcome === "passed");
  mergeShardAppCoverage(inputs, join(output, "app-coverage"));
  writeFileSync(join(output, "case-timings.json"), JSON.stringify(caseTimings, null, 2));
  writeFileSync(join(output, "exec-coverage-tree.json"), JSON.stringify(tree, null, 2));
  const lcov = mergeLcovTexts(inputs.map((input) => readFileSync(join(input, "coverage-app", "lcov.info"), "utf8")), undefined, ["app/BibleOnSite/"]);
  if (!lcov.includes("SF:")) throw new Error(`Combined ${platform} LCOV has no source records.`);
  writeFileSync(join(output, "coverage-app", "lcov.info"), lcov);
  // Each raw TRX/JUnit includes skips for other shards. Keep those reports
  // intact; the validated union records the complete set of executed cases.
  for (const [index, input] of inputs.entries()) {
    const reports = join(input, "results");
    if (existsSync(reports)) {
      cpSync(reports, join(output, "results", `shard${plan.shards[index].shard}`), { recursive: true });
    }
  }
  writeFileSync(join(output, "runner-union.json"), JSON.stringify({
    platform, snapshotSha, complete, planFingerprint: plan.fingerprint,
    tests: [...seen].sort(), shards: shardReports,
    timings: parts.map((part) => part.timing),
  }, null, 2));
  return { complete, overheadMs };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [outputArg, snapshotSha, ...rest] = process.argv.slice(2);
  const flags = new Map();
  for (let i = 0; i < rest.length; i++) {
    if (!rest[i].startsWith("--")) throw new Error(`Unexpected argument: ${rest[i]}`);
    flags.set(rest[i].slice(2), rest[++i]);
  }
  const inputsDir = flags.get("inputs");
  const planPath = flags.get("plan");
  if (!outputArg || !snapshotSha || !inputsDir || !planPath) {
    throw new Error("Usage: merge-runner-shards.mjs <output> <sha> --inputs <dir> --plan <mobile-shard-plan.json>");
  }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const rules = loadRules(join(root, "app/mobile-e2e/e2e-impact.json"));
  const output = resolve(outputArg);
  const plan = readJson(planPath);
  if (!Object.hasOwn(rules.platforms, plan.platform) || plan.testedSha !== snapshotSha) {
    throw new Error("The shard plan does not match a mobile platform at this commit.");
  }
  const discovered = discoverSuiteTests(root, rules.tests.root, rules.tests.glob, rules.tests.category);
  const full = applicableTests(discovered, plan.platform).map((test) => test.id);
  const inputs = discoverShardInputs(resolve(inputsDir), plan);
  const { complete, overheadMs } = mergeRunnerArtifacts(inputs, output, snapshotSha, plan, full);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `complete=${complete}\n`);
    if (overheadMs !== null) appendFileSync(process.env.GITHUB_OUTPUT, `overhead-ms=${overheadMs}\n`);
  }
  console.log(`Merged ${inputs.length} ${plan.platform} runners: ${plan.runSet.length} planned scenarios; full suite=${complete}.`);
}

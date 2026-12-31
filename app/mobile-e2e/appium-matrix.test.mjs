import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerMatrix, shardMatrix } from "./appium-matrix.mjs";

const plan = (...groups) => ({
  kind: "ios-shard-plan", schemaVersion: 1, suite: "app-mobile-e2e", platform: "ios",
  mode: "shadow", testedSha: "a".repeat(40), fingerprint: "fp",
  runSet: groups.flat().sort(),
  shards: groups.map((tests, index) => ({ shard: index + 1, tests, estimatedMs: 60_000 })),
});

const manifest = (planValue, shard) => ({
  schemaVersion: planValue.schemaVersion,
  suite: planValue.suite,
  platform: planValue.platform,
  mode: "subset",
  selectAll: false,
  testedSha: planValue.testedSha,
  shard: shard.shard,
  shards: planValue.shards.length,
  estimatedMs: shard.estimatedMs,
  selected: shard.tests.map((id) => ({ id, reasons: [`shard:${shard.shard}`] })),
});

function shardDir(t) {
  const directory = mkdtempSync(join(tmpdir(), "appium-matrix-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function writeShardManifests(planValue, directory, mutate = (value) => value) {
  for (const shard of planValue.shards) {
    writeFileSync(
      join(directory, `shard-${shard.shard}.json`),
      JSON.stringify(mutate(manifest(planValue, shard), shard)),
    );
  }
}

test("emits one shard value per planned iOS leg", () => {
  assert.deepEqual(shardMatrix(plan(["a", "b"], ["c"], ["d"])), { shard: ["1", "2", "3"] });
  assert.deepEqual(shardMatrix(plan(["a", "b"])), { shard: ["1"] });
});

test("a legitimately empty selection yields an empty matrix", (t) => {
  assert.deepEqual(shardMatrix(plan()), { shard: [] });
  assert.deepEqual(runnerMatrix(plan(), shardDir(t)), { include: [] });
});

test("runner matrix embeds each exact shard manifest", (t) => {
  const directory = shardDir(t);
  const planValue = plan(["b", "a"], ["c"]);
  writeShardManifests(planValue, directory);
  const matrix = runnerMatrix(planValue, directory);
  assert.deepEqual(matrix.include.map((entry) => entry.shard), ["1", "2"]);
  const decoded = matrix.include.map((entry) =>
    JSON.parse(Buffer.from(entry.manifest, "base64").toString("utf8")));
  assert.deepEqual(decoded, planValue.shards.map((shard) => manifest(planValue, shard)));
  const rawShard = readFileSync(join(directory, "shard-1.json"), "utf8");
  assert.equal(matrix.include[0].manifest, Buffer.from(rawShard).toString("base64"));
});

test("runner matrix rejects an assignment that does not match its plan", (t) => {
  const directory = shardDir(t);
  const planValue = plan(["a"]);
  for (const mutate of [
    (value) => ({ ...value, testedSha: "b".repeat(40) }),
    (value) => ({ ...value, selectAll: true }),
  ]) {
    writeShardManifests(planValue, directory, mutate);
    assert.throws(() => runnerMatrix(planValue, directory), /does not match the shard plan/);
  }
});

test("CLI emits only the matrix control plane for runner legs", (t) => {
  const directory = shardDir(t);
  const planValue = plan(["a"], ["b"]);
  const shards = join(directory, "shards");
  const outputPath = join(directory, "github-output");
  const planPath = join(directory, "ios-shard-plan.json");
  const rawPlan = `${JSON.stringify(planValue, null, 2)}\n`;
  mkdirSync(shards);
  writeShardManifests(planValue, shards);
  writeFileSync(planPath, rawPlan);
  execFileSync(process.execPath, [
    fileURLToPath(new URL("./appium-matrix.mjs", import.meta.url)),
    planPath,
    shards,
  ], { env: { ...process.env, GITHUB_OUTPUT: outputPath }, stdio: "pipe" });
  const lines = readFileSync(outputPath, "utf8").trim().split("\n");
  const outputs = Object.fromEntries(lines.map((line) => [
    line.slice(0, line.indexOf("=")),
    line.slice(line.indexOf("=") + 1),
  ]));
  assert.equal(outputs["ios-shards"], "2");
  assert.equal(outputs["shard-plan"], undefined);
  assert.equal(outputs["selection-manifest"], undefined);
  assert.equal(outputs["selection-verify-manifest"], undefined);
  const matrix = JSON.parse(outputs.matrix);
  assert.deepEqual(matrix.include.map((entry) => entry.shard), ["1", "2"]);
  for (const entry of matrix.include) {
    const decoded = JSON.parse(Buffer.from(entry.manifest, "base64").toString("utf8"));
    assert.equal(decoded.shard, Number(entry.shard));
  }
});

test("the orchestrator keeps full-size plan evidence in artifacts, not job outputs", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/app-mobile-e2e.yml", import.meta.url), "utf8");
  assert(!workflow.includes("SHARD_PLAN:"));
  assert(!workflow.includes("SELECTION_MANIFEST:"));
  assert(!workflow.includes("outputs.shard-plan"));
  assert(!workflow.includes("outputs.selection-manifest"));
  for (const platform of ["android", "ios"]) {
    const artifact = 'name: app-mobile-e2e-plan.${{ github.run_id }}.' + platform;
    const download = workflow.indexOf(`name: Download ${platform === "ios" ? "iOS" : "Android"} shard plan`);
    const merge = workflow.indexOf("name: Verify full disjoint suite and merge native coverage", download);
    assert(download !== -1, `${platform} plan artifact download`);
    assert(merge > download, `${platform} merge consumes the downloaded plan`);
    const downloadBlock = workflow.slice(download, merge);
    assert(downloadBlock.includes("uses: actions/download-artifact@v8"), `${platform} uses artifact transfer`);
    assert(downloadBlock.includes(artifact), `${platform} plan artifact name`);
  }
});

test("a one-shard iOS plan builds inside its only leg", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/app-mobile-e2e.yml", import.meta.url), "utf8");
  const build = workflow.slice(workflow.indexOf("\n  build_ios:"), workflow.indexOf("\n  plan_ios:"));
  const legs = workflow.slice(workflow.indexOf("\n  ios:"), workflow.indexOf("\n  merge_ios:"));
  assert(build.includes("needs: plan_ios"));
	assert(build.includes("needs.plan_ios.outputs.ios-shards != '0'"));
  assert(build.includes("needs.plan_ios.outputs.ios-shards != '1'"));
  assert(legs.includes("needs.build_ios.result == (needs.plan_ios.outputs.ios-shards == '1' && 'skipped' || 'success')"));
  assert(legs.includes("mode: ${{ needs.plan_ios.outputs.ios-shards == '1' && 'build-and-run' || 'prebuilt-run' }}"));
  assert(legs.includes("perushim_notes_sqlite_artifact: ${{ inputs.perushim_notes_sqlite_artifact }}"));
});

test("the iOS simulator boots only after a local app build", () => {
  const runner = readFileSync(new URL("../../.github/workflows/app-mobile-e2e-runner.yml", import.meta.url), "utf8");
  const build = runner.indexOf("name: Build complete simulator app");
  const boot = runner.indexOf("name: Start iPhone simulator boot");
  const download = runner.indexOf("name: Download shared iOS build");
  assert(build !== -1 && build < boot && boot < download);
});

test("the iOS planner receives explicit post-ungate fleet acquisition cost inputs", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/app-mobile-e2e.yml", import.meta.url), "utf8");
  const androidPlan = workflow.indexOf("name: Plan runtime-balanced Android shards");
  const iosPlan = workflow.indexOf("name: Plan runtime-balanced iOS shards");
  const iosMatrix = workflow.indexOf("name: Emit iOS matrix", iosPlan);
  assert(androidPlan !== -1 && iosPlan !== -1 && iosMatrix !== -1);
  const iosBlock = workflow.slice(iosPlan, iosMatrix);
  for (const input of [
    "--fleet-width 3",
    "--setup-minutes 9",
    "--acquisition-minutes 8",
    "--acquisition-failure-rate 0.1",
    "--acquisition-failure-minutes 15",
    "--runtime-inflation 1.2",
  ]) {
    assert(iosBlock.includes(input), `missing ${input}`);
  }
  const androidBlock = workflow.slice(androidPlan, iosPlan);
  assert(!androidBlock.includes("--fleet-width"), "Android keeps legacy uncosted planning");
});

test("emits a matrix for Android and rejects an inconsistent platform", () => {
  const android = { ...plan(["a"], ["b"]), kind: "android-shard-plan", platform: "android" };
  assert.deepEqual(shardMatrix(android), { shard: ["1", "2"] });
  assert.throws(() => shardMatrix({ ...android, kind: "ios-shard-plan" }), /schema-1/);
  assert.throws(() => shardMatrix({ ...android, runSet: ["a", "c"] }), /partition/);
});

test("rejects malformed or overlapping plans instead of emitting a bad matrix", () => {
  assert.throws(() => shardMatrix({ kind: "other" }), /ios-shard-plan/);
  assert.throws(() => shardMatrix(plan(["a"], [])), /Malformed shard/);
  assert.throws(() => shardMatrix(plan(["a"], ["a"])), /more than one shard/);
  const nonContiguous = plan(["a"], ["b"]);
  nonContiguous.shards[1].shard = 5;
  assert.throws(() => shardMatrix(nonContiguous), /Malformed shard/);
});

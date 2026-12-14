#!/usr/bin/env node
/**
 * Emits the job matrix from the resolved mobile shard plan (#2263): one
 * runner leg per planned shard. A plan with zero shards yields an
 * empty list — a legitimate empty selection expands to no legs and starts no
 * simulator. The matrix and shard count go to $GITHUB_OUTPUT; a markdown
 * table goes to the step summary.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const hosts = {
  android: { label: "Android", runner: "ubuntu-latest" },
  ios: { label: "iOS", runner: "xcode-27" },
};

export function shardMatrix(plan) {
  if (!Object.hasOwn(hosts, plan?.platform) || plan.kind !== `${plan.platform}-shard-plan`
    || plan.schemaVersion !== 1 || !Array.isArray(plan.shards) || !Array.isArray(plan.runSet)) {
    throw new Error("Expected a schema-1 android-shard-plan or ios-shard-plan.");
  }
  const seen = new Set();
  const shards = plan.shards.map((shard, index) => {
    if (!Number.isInteger(shard.shard) || shard.shard !== index + 1
      || !Array.isArray(shard.tests) || shard.tests.length === 0) {
      throw new Error(`Malformed shard entry at index ${index}.`);
    }
    for (const id of shard.tests) {
      if (seen.has(id)) throw new Error(`Case ${id} is assigned to more than one shard.`);
      seen.add(id);
    }
    return String(shard.shard);
  });
  if (seen.size !== plan.runSet.length || new Set(plan.runSet).size !== seen.size
    || !plan.runSet.every((id) => seen.has(id))) {
    throw new Error("The shards do not partition the planned run set.");
  }
  return { shard: shards };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const planPath = process.argv[2];
  if (!planPath) throw new Error("Usage: appium-matrix.mjs <mobile-shard-plan.json>");
  const plan = JSON.parse(readFileSync(planPath, "utf8"));
  const matrix = shardMatrix(plan);
  const { label, runner } = hosts[plan.platform];
  const output = process.env.GITHUB_OUTPUT;
  if (output) {
    appendFileSync(output, `matrix=${JSON.stringify(matrix)}\n`);
    appendFileSync(output, `${plan.platform}-shards=${plan.shards.length}\n`);
  }
  console.log(`${label} matrix: ${plan.shards.length} shard leg(s).`);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) {
    appendFileSync(summary, [
      `### ${label} shard matrix`,
      "",
      "| leg | runner | cases | estimated |",
      "| --- | --- | --- | --- |",
      ...plan.shards.map((shard) =>
        `| ${plan.platform}-shard${shard.shard} | ${runner} | ${shard.tests.length} | ${(shard.estimatedMs / 60000).toFixed(1)}min |`),
    ].join("\n") + "\n");
  }
}

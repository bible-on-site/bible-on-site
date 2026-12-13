#!/usr/bin/env node
/**
 * Emits the job matrix from the resolved mobile shard plan (#2263): one
 * runner leg per planned shard. A plan with zero shards yields an
 * empty list — a legitimate empty selection expands to no legs and starts no
 * simulator. Matrix entries carry their encoded assignment, while the plan
 * and selection manifest go to merge-job outputs; a markdown table goes to
 * the step summary.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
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

function encodedFile(path) {
  return readFileSync(path).toString("base64");
}

function shardManifest(plan, shard, shardDir) {
  const path = join(shardDir, `shard-${shard.shard}.json`);
  const raw = readFileSync(path);
  const encoded = raw.toString("base64");
  const manifest = JSON.parse(raw.toString("utf8"));
  const selected = Array.isArray(manifest.selected)
    ? manifest.selected.map((entry) => entry?.id).sort()
    : [];
  const expected = [...shard.tests].sort();
  const consistent = manifest.schemaVersion === plan.schemaVersion
    && manifest.suite === plan.suite
    && manifest.platform === plan.platform
    && manifest.mode === "subset"
    && manifest.selectAll === false
    && manifest.testedSha === plan.testedSha
    && manifest.shard === shard.shard
    && manifest.shards === plan.shards.length
    && manifest.estimatedMs === shard.estimatedMs
    && selected.length === expected.length
    && selected.every((id, index) => id === expected[index]);
  if (!consistent) throw new Error(`Shard manifest ${path} does not match the shard plan.`);
  return encoded;
}

/**
 * Matrix entries carry their tiny assignment with them. Runner jobs then never
 * depend on an artifact transfer that can take minutes for control-plane
 * metadata.
 */
export function runnerMatrix(plan, shardDir) {
  shardMatrix(plan);
  return {
    include: plan.shards.map((shard) => ({
      shard: String(shard.shard),
      manifest: shardManifest(plan, shard, shardDir),
    })),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [planPath, shardDir, selectionPath] = process.argv.slice(2);
  if (!planPath || !shardDir || !selectionPath) {
    throw new Error(
      "Usage: appium-matrix.mjs <mobile-shard-plan.json> <shard-dir> <selection-manifest.json>",
    );
  }
  const plan = JSON.parse(readFileSync(planPath, "utf8"));
  const matrix = runnerMatrix(plan, shardDir);
  JSON.parse(readFileSync(selectionPath, "utf8"));
  const { label, runner } = hosts[plan.platform];
  const output = process.env.GITHUB_OUTPUT;
  if (output) {
    appendFileSync(output, `matrix=${JSON.stringify(matrix)}\n`);
    appendFileSync(output, `${plan.platform}-shards=${plan.shards.length}\n`);
    appendFileSync(output, `shard-plan=${encodedFile(planPath)}\n`);
    appendFileSync(output, `selection-manifest=${encodedFile(selectionPath)}\n`);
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

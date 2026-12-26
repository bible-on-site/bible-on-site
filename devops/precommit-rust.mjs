#!/usr/bin/env node
/**
 * Pre-commit Rust checks: runs each touched Rust module's cargo-make lint
 * tasks. Buckets staged changes by module like precommit-biome.mjs does for
 * Biome — one hook covers all Rust modules.
 * `--tests` switches to unit-test mode: `cargo make test-unit` on the
 * workspace modules whose hook tests stay plain/unit-only (#1229). data's
 * workspace tests include database/integration setup, so it stays lint-only
 * in this hook either way.
 */
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { getStagedChanges, runIn } from "./precommit-changes.mjs";

/** Module dir → cargo-make tasks, in order. */
const MODULES = {
	"web/api": [["cargo", "make", "lint"]],
	"web/bulletin": [
		["cargo", "make", "lint"],
		["cargo", "make", "fmt-check"],
	],
	"web/qa-service": [
		["cargo", "make", "lint"],
		["cargo", "make", "fmt-check"],
	],
	data: [
		["cargo", "make", "lint"],
		["cargo", "make", "fmt-check"],
	],
	// Outside every Cargo workspace so the API and data workspaces can share it.
	// Run the crate's own locked toolchain commands rather than a consumer's
	// cargo-make wrapper.
	"web/shared/reading-metrics-rs": [
		[
			"cargo",
			"clippy",
			"--locked",
			"--all-targets",
			"--all-features",
			"--",
			"-D",
			"warnings",
		],
		["cargo", "fmt", "--", "--check"],
	],
};

/** --tests mode: module dir → unit-test tasks (plain `cargo test`, no DB). */
const TEST_MODULES = {
	"web/api": [["cargo", "make", "test-unit"]],
	"web/bulletin": [["cargo", "make", "test-unit"]],
	"web/qa-service": [["cargo", "make", "test-unit"]],
	"web/shared/reading-metrics-rs": [["cargo", "test", "--locked"]],
};

const runTests = process.argv.includes("--tests");
const modules = runTests ? TEST_MODULES : MODULES;

// cargo resolves to a real .exe on every platform — no shell needed.
const hasCargoMake =
	spawnSync("cargo", ["make", "--version"], { stdio: "ignore" }).status === 0;
if (!hasCargoMake)
	console.info(
		"cargo-make is not installed; cargo-make module checks will be skipped.",
	);

const targetDirCache = new Map();

/**
 * Resolves the target directory Cargo actually uses. Developers may set a
 * shared CARGO_TARGET_DIR, so looking only for `<module>/target` would make
 * these hooks invisible on an otherwise fully warmed machine.
 */
function cargoTargetDir(dir) {
	if (targetDirCache.has(dir)) return targetDirCache.get(dir);
	let targetDir = join(dir, "target");
	const metadata = spawnSync(
		"cargo",
		["metadata", "--no-deps", "--format-version", "1"],
		{ cwd: dir, encoding: "utf8" },
	);
	if (metadata.status === 0) {
		const parsedTargetDir = JSON.parse(metadata.stdout).target_directory;
		if (typeof parsedTargetDir === "string" && parsedTargetDir !== "") {
			targetDir = parsedTargetDir;
		}
	}
	targetDirCache.set(dir, targetDir);
	return targetDir;
}

const stagedFiles = getStagedChanges();

let failed = false;
for (const [dir, tasks] of Object.entries(modules)) {
	if (!stagedFiles.some((file) => file.startsWith(`${dir}/`))) continue;
	const needsCargoMake = tasks.some(
		(task) => task[0] === "cargo" && task[1] === "make",
	);
	if (!hasCargoMake && needsCargoMake) {
		console.info(`Skipping ${dir} — cargo-make not installed.`);
		continue;
	}
	// Without a prior build, the tasks would need to fetch crates — not
	// possible in sandboxed runs (pre-commit.ci) and slow on fresh clones.
	if (!existsSync(cargoTargetDir(dir))) {
		console.info(`Skipping ${dir} — crate dependencies not built yet.`);
		continue;
	}
	for (const task of tasks) {
		console.info(`Detected changes in ${dir} — running: ${task.join(" ")}`);
		if (runIn(dir, task) !== 0) failed = true;
	}
}

process.exit(failed ? 1 : 0);

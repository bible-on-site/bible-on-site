/**
 * Staged-file set for module hooks.
 *
 * During a branch sync, changes are computed relative to the incoming target
 * (MERGE_HEAD) so incoming — already published — changes don't trigger module
 * checks; see test_precommit_merge.py.
 */
import { spawn, spawnSync } from "node:child_process";

/** @returns {string[]} staged, non-deleted paths with forward slashes */
export function getStagedChanges() {
	const mergeHead = spawnSync(
		"git",
		["rev-parse", "--verify", "--quiet", "MERGE_HEAD"],
		{ encoding: "utf8" },
	);
	const comparisonRef =
		mergeHead.status === 0 ? mergeHead.stdout.trim() : "HEAD";

	// -z keeps non-ASCII and whitespace-bearing paths literal instead of
	// Git's quoted display form. Include renames so moving a file into a
	// module cannot bypass that module's hooks.
	const diff = spawnSync(
		"git",
		[
			"diff",
			"--cached",
			"--name-only",
			"-z",
			"--diff-filter=ACMR",
			comparisonRef,
		],
		{ encoding: "utf8" },
	);
	if (diff.status !== 0) {
		process.stderr.write(diff.stderr ?? "");
		process.exit(diff.status ?? 1);
	}
	return (diff.stdout ?? "").split("\0").filter(Boolean);
}

/** Run argv command inside dir, inheriting stdio. @returns {number} exit code */
export function runIn(dir, argv) {
	return (
		// Hook commands use native executables (bun, cargo, dotnet and node).
		// Keep paths and arguments literal on every platform.
		spawnSync(argv[0], argv.slice(1), {
			cwd: dir,
			stdio: "inherit",
		}).status ?? 1
	);
}

/**
 * Run argv inside dir like runIn, but keep a copy of stdout+stderr while still
 * streaming it live — callers inspect the output after exit.
 * @returns {Promise<{status: number, output: string}>}
 */
export function runInCapturing(dir, argv) {
	return new Promise((resolvePromise) => {
		const child = spawn(argv[0], argv.slice(1), {
			cwd: dir,
			stdio: ["inherit", "pipe", "pipe"],
		});
		let output = "";
		child.stdout?.on("data", (chunk) => {
			output += chunk;
			process.stdout.write(chunk);
		});
		child.stderr?.on("data", (chunk) => {
			output += chunk;
			process.stderr.write(chunk);
		});
		child.on("error", () => resolvePromise({ status: 1, output }));
		child.on("close", (status) =>
			resolvePromise({ status: status ?? 1, output }),
		);
	});
}

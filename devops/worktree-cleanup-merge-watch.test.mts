import assert from "node:assert";
import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	canonicalizeWatchArgs,
	computeFireDecision,
	createChainTempDir,
	migratePreviousState,
} from "./worktree-cleanup-merge-watch.mts";

describe("computeFireDecision", () => {
	it("never fires on the install run — no prior state", () => {
		assert.equal(computeFireDecision(null, { "/repo": "abc" }), false);
	});
	it("fires when any watched tip moved", () => {
		const prev = { "/a": "111", "/b": "222" };
		assert.equal(computeFireDecision(prev, { "/a": "111", "/b": "333" }), true);
	});
	it("stays idle while every tip is steady", () => {
		const prev = { "/a": "111", "/b": "222" };
		assert.equal(
			computeFireDecision(prev, { "/a": "111", "/b": "222" }),
			false,
		);
	});
	it("fires when a newly watched repo appears — its first movement is real state", () => {
		assert.equal(
			computeFireDecision({ "/a": "111" }, { "/a": "111", "/b": "222" }),
			true,
		);
	});
	it("ignores repos that dropped out of the watch set", () => {
		// A repo removed from configuration must not fire: its absence in
		// current state is not a merge. Movement detection only reads current.
		assert.equal(
			computeFireDecision({ "/a": "111", "/b": "222" }, { "/a": "111" }),
			false,
		);
	});
});

describe("watcher path handling", () => {
	it("canonicalizes repo, log and state paths in the launch directory", () => {
		const cwd = resolve(join(tmpdir(), "watcher-launch"));
		assert.deepEqual(
			canonicalizeWatchArgs(
				{
					repos: ["."],
					keeps: ["keep"],
					log: "cleanup.log",
					state: "state.json",
					passthrough: ["--no-heavy"],
				},
				cwd,
			),
			{
				repos: [cwd],
				keeps: ["keep"],
				log: join(cwd, "cleanup.log"),
				state: join(cwd, "state.json"),
				passthrough: ["--no-heavy"],
			},
		);
	});

	it("migrates relative state keys instead of treating the upgrade as movement", () => {
		const cwd = resolve(join(tmpdir(), "watcher-launch"));
		const repo = resolve(cwd, "repo");
		assert.deepEqual(
			migratePreviousState({ repo: "111", foreign: "222" }, [repo], cwd),
			{ [repo]: "111", foreign: "222" },
		);
	});

	it("allocates unique random chain directories", () => {
		const first = createChainTempDir();
		const second = createChainTempDir();
		try {
			assert.notEqual(first, second);
			assert.equal(basename(first).startsWith("worktree-cleanup-chain-"), true);
			assert.equal(
				basename(second).startsWith("worktree-cleanup-chain-"),
				true,
			);
		} finally {
			rmSync(first, { recursive: true, force: true });
			rmSync(second, { recursive: true, force: true });
		}
	});

	it(
		"resolves a symlinked Unix temp root before allocating the chain directory",
		{ skip: process.platform === "win32" },
		() => {
			const fixture = mkdtempSync(join(tmpdir(), "wt-tmp-link-"));
			const physical = join(fixture, "physical");
			const link = join(fixture, "scratch");
			const priorTmpdir = process.env.TMPDIR;
			try {
				mkdirSync(physical);
				symlinkSync(physical, link, "dir");
				process.env.TMPDIR = link;
				const dir = createChainTempDir();
				try {
					assert.equal(dir.startsWith(`${realpathSync(physical)}${sep}`), true);
				} finally {
					rmSync(dir, { recursive: true, force: true });
				}
			} finally {
				if (priorTmpdir === undefined) delete process.env.TMPDIR;
				else process.env.TMPDIR = priorTmpdir;
				rmSync(fixture, { recursive: true, force: true });
			}
		},
	);
});

describe("merge-fired chain", () => {
	it("uses canonical child paths and the immutable fetched master revision", () => {
		const tmp = mkdtempSync(join(tmpdir(), "wt-watch-chain-"));
		try {
			const origin = join(tmp, "origin.git");
			const work = join(tmp, "work");
			const cleanupRecord = join(tmp, "cleanup-invocation.json");
			const dedupeRecord = join(tmp, "dedupe-invocation.json");
			const cleanupScript = `import { execFileSync } from "node:child_process";\nimport { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(cleanupRecord)}, JSON.stringify({ argv: process.argv }));\nexecFileSync("git", ["-C", ${JSON.stringify(work)}, "fetch", "origin", "side", "--quiet"], { stdio: "ignore" });\n`;
			const dedupeScript = `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(dedupeRecord)}, JSON.stringify({ argv: process.argv, marker: "master-v2" }));\n`;
			const git = (args: string[]) =>
				execFileSync("git", ["-C", work, ...args], {
					encoding: "utf8",
					stdio: ["ignore", "pipe", "pipe"],
				});
			const commitAll = (message: string) => {
				git(["add", "devops"]);
				git([
					"-c",
					"user.email=t@t",
					"-c",
					"user.name=t",
					"commit",
					"-qm",
					message,
				]);
				return git(["rev-parse", "HEAD"]).trim();
			};

			execFileSync("git", ["init", "--bare", origin], { stdio: "ignore" });
			execFileSync("git", ["init", work], { stdio: "ignore" });
			git(["remote", "add", "origin", origin]);
			git(["checkout", "-qb", "master"]);
			mkdirSync(join(work, "devops"), { recursive: true });
			writeFileSync(join(work, "devops", "worktree-cleanup.mts"), "// v1\n");
			const firstHead = commitAll("cleanup v1");
			git(["push", "-q", "origin", "master"]);
			git(["push", "-q", "origin", "master:refs/heads/side"]);
			writeFileSync(
				join(work, "devops", "worktree-cleanup.mts"),
				cleanupScript,
			);
			writeFileSync(join(work, "devops", "worktree-dedupe.mts"), dedupeScript);
			commitAll("chain v2");
			git(["push", "-q", "origin", "master"]);

			// Pre-canonicalization state used the operator's relative spelling. The
			// chain must migrate that key, detect only the real master movement, and
			// then pass absolute paths to the child running from neutral ground.
			writeFileSync(
				join(work, "state.json"),
				JSON.stringify({ ".": firstHead }),
			);
			const watcher = fileURLToPath(
				new URL("./worktree-cleanup-merge-watch.mts", import.meta.url),
			);
			execFileSync(
				process.execPath,
				[watcher, "--repo", ".", "--log", "watch.log", "--state", "state.json"],
				{ cwd: work, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
			);

			assert.equal(existsSync(cleanupRecord), true, "cleanup did not run");
			assert.equal(
				existsSync(dedupeRecord),
				true,
				"dedupe extraction followed the rewritten FETCH_HEAD instead of master",
			);
			const invocation = JSON.parse(readFileSync(cleanupRecord, "utf8")) as {
				argv: string[];
			};
			const scriptArg = invocation.argv[1];
			assert.equal(
				basename(dirname(scriptArg)).startsWith("worktree-cleanup-chain-"),
				true,
			);
			const repoIndex = invocation.argv.indexOf("--repo");
			assert.equal(invocation.argv[repoIndex + 1], resolve(work));
			const logIndex = invocation.argv.indexOf("--log");
			assert.equal(invocation.argv[logIndex + 1], resolve(work, "watch.log"));
		} finally {
			rmSync(tmp, { recursive: true, force: true });
		}
	});
});

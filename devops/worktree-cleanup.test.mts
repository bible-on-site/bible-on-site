import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	copyFileSync,
	existsSync,
	readFileSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	renameSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import {
	acquireScanMutex,
	classify,
	deepestMtime,
	dirContentMtime,
	isBenignDirty,
	isCheckoutRemnant,
	isIgnoredDir,
	isRegenerableIgnored,
	headContainedInPr,
	headInMergedScanRefs,
	heavyDirs,
	isRemoteDone,
	nonRecoverableSurvivors,
	ownGitlinkRemnant,
	parseDays,
	parseHistoryRaw,
	parseWorktrees,
	processRepo,
	repositoryDefaultRef,
	splitStatus,
	sweepableContainer,
	trackedFiles,
	withRetry,
} from "./worktree-cleanup.mts";

const PORCELAIN = `worktree C:/repo/main
HEAD aaa111
branch refs/heads/master

worktree C:/repo/wt/feature
HEAD bbb222
branch refs/heads/feat/x

worktree C:/repo/wt/det
HEAD ccc333
detached

worktree C:/repo/wt/locked-wt
HEAD ddd444
branch refs/heads/feat/locked
locked

`;

describe("parseWorktrees", () => {
	it("parses path, branch and detached entries", () => {
		const wts = parseWorktrees(PORCELAIN);
		assert.equal(wts.length, 4);
		assert.equal(wts[0].path, "C:/repo/main");
		assert.equal(wts[0].branch, "master");
		assert.equal(wts[1].branch, "feat/x");
		assert.equal(wts[2].branch, null);
		assert.equal(wts[2].head, "ccc333");
		assert.equal(wts[2].locked, false);
		assert.equal(wts[3].locked, true);
		assert.equal(wts[3].branch, "feat/locked");
	});
});

const benignRe = /^ M app[/\\]\.nuke[/\\]build\.schema\.json$/;
const base = {
	isMain: false,
	isProtected: false,
	openPr: false,
	remoteDone: true,
	mergedIntoDefault: false,
	idleBeyondThreshold: false,
	statusLines: [] as string[],
	benignDirtyRe: benignRe,
};
const wt = (branch: string | null, locked = false) => ({
	path: "/x",
	branch,
	head: "h",
	locked,
});

describe("classify", () => {
	it("keeps main and protected worktrees", () => {
		assert.equal(
			classify({ ...base, wt: wt("master"), isMain: true }),
			"protected",
		);
		assert.equal(
			classify({ ...base, wt: wt("b"), isProtected: true }),
			"protected",
		);
	});
	it("treats locked worktrees as protected", () => {
		assert.equal(classify({ ...base, wt: wt("gone", true) }), "protected");
	});
	it("keeps branches with open PRs", () => {
		assert.equal(
			classify({ ...base, wt: wt("feat/x"), openPr: true }),
			"open-pr",
		);
	});
	it("removes clean worktrees whose remote work is done", () => {
		assert.equal(classify({ ...base, wt: wt("gone") }), "remove");
	});
	it("ignores default containment for named branches but removes past idle threshold", () => {
		assert.equal(
			classify({
				...base,
				wt: wt("b"),
				remoteDone: false,
				mergedIntoDefault: true,
			}),
			"stale-fresh",
		);
		assert.equal(
			classify({
				...base,
				wt: wt("b"),
				remoteDone: false,
				idleBeyondThreshold: true,
			}),
			"remove",
		);
	});
	it("keeps fresh clean worktrees on live un-PR'd branches", () => {
		assert.equal(
			classify({ ...base, wt: wt("new-work"), remoteDone: false }),
			"stale-fresh",
		);
	});
	it("never reaps a zero-commit branch checkout only because HEAD is contained in default", () => {
		const root = mkdtempSync(join(tmpdir(), "wt-zero-commit-"));
		try {
			const repo = join(root, "repo");
			const fresh = join(root, "fresh-validation");
			mkdirSync(repo, { recursive: true });
			execFileSync("git", ["-C", repo, "init", "-q"]);
			writeFileSync(join(repo, "tracked"), "base");
			execFileSync("git", ["-C", repo, "add", "tracked"]);
			execFileSync("git", [
				"-C", repo, "-c", "user.email=t@t", "-c", "user.name=t",
				"commit", "-qm", "base",
			]);
			const defaultHead = execFileSync(
				"git",
				["-C", repo, "rev-parse", "HEAD"],
				{ encoding: "utf8" },
			).trim();
			execFileSync("git", [
				"-C", repo, "update-ref", "refs/remotes/origin/master", defaultHead,
			]);
			execFileSync("git", [
				"-C", repo, "worktree", "add", "-q", "-b",
				"validate/zero-commit", fresh, "origin/master",
			]);
			const branchHead = execFileSync(
				"git",
				["-C", fresh, "rev-parse", "HEAD"],
				{ encoding: "utf8" },
			).trim();
			const status = execFileSync(
				"git",
				["-C", fresh, "status", "--porcelain"],
				{ encoding: "utf8" },
			);
			const ahead = execFileSync(
				"git",
				["-C", fresh, "rev-list", "--count", `${defaultHead}..HEAD`],
				{ encoding: "utf8" },
			).trim();
			// The destructive precondition really does hold for this fresh
			// checkout: containment is vacuously true with zero unique commits.
			execFileSync("git", [
				"-C", fresh, "merge-base", "--is-ancestor", "HEAD", defaultHead,
			]);
			assert.equal(status, "");
			assert.equal(ahead, "0");
			assert.equal(
				classify({
					...base,
					wt: {
						path: fresh,
						branch: "validate/zero-commit",
						head: branchHead,
						locked: false,
					},
					remoteDone: false,
					mergedIntoDefault: true,
				}),
				"stale-fresh",
			);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("removes benign-dirty worktrees", () => {
		assert.equal(
			classify({
				...base,
				wt: wt("gone"),
				statusLines: [" D docs/a.md", " M app/.nuke/build.schema.json"],
			}),
			"remove",
		);
	});
	it("keeps real-dirty worktrees", () => {
		assert.equal(
			classify({ ...base, wt: wt("b"), statusLines: [" M src/x.ts"] }),
			"real-dirty",
		);
	});
	it("keeps detached worktrees that are not reachable from default", () => {
		assert.equal(classify({ ...base, wt: wt(null) }), "detached-unmerged");
	});
	it("removes merged detached worktrees", () => {
		assert.equal(
			classify({ ...base, wt: wt(null), mergedIntoDefault: true }),
			"remove",
		);
	});
});

describe("isRemoteDone", () => {
	it("requires positive evidence, not just an absent remote branch", () => {
		// Regression: a validation branch created locally with vestigial
		// upstream config (branch.X.remote=origin) but never pushed and no PR
		// must NOT read as remote-done — that signal condemned an actively
		// used worktree whose commits were minutes old.
		const remote = new Set<string>();
		assert.equal(isRemoteDone("validate/x", remote, false), false);
	});
	it("is done when the head is contained in a closed PR", () => {
		assert.equal(isRemoteDone("feat/x", new Set(), true), true);
	});
	it("self-invalidates when work continues past the closed head", () => {
		// Continued local work is absent from every past PR head, so the
		// containment probe reports false and the worktree reads as active.
		assert.equal(isRemoteDone("feat/x", new Set(), false), false);
	});
	it("never reports done while the branch exists on the remote", () => {
		const remote = new Set(["feat/x"]);
		assert.equal(isRemoteDone("feat/x", remote, true), false);
	});
	it("never applies to detached worktrees", () => {
		assert.equal(isRemoteDone(null, new Set(), true), false);
	});
});

describe("headContainedInPr", () => {
	function gitFixture() {
		const root = mkdtempSync(join(tmpdir(), "wt-prhead-"));
		execFileSync("git", ["init", "--quiet", root]);
		const commit = (file: string, content: string, message: string) => {
			writeFileSync(join(root, file), content);
			execFileSync("git", ["-C", root, "add", file]);
			execFileSync("git", [
				"-C", root, "-c", "user.email=t@t", "-c", "user.name=t",
				"commit", "-qm", message,
			]);
			return execFileSync("git", ["-C", root, "rev-parse", "HEAD"], {
				encoding: "utf8",
			}).trim();
		};
		return { root, commit };
	}
	it("contains an exact head and — critically — a head the PR moved past", () => {
		const { root, commit } = gitFixture();
		try {
			const base = commit("a.txt", "one", "c1");
			// The PR head advanced beyond the local checkout: review fixes
			// pushed from elsewhere before the merge. Exact matching keeps
			// such fully-merged worktrees alive for weeks — containment must not.
			const prHead = commit("b.txt", "two", "c2 review fix");
			const pr = { oid: prHead, number: 1 };
			const fetched = new Set<number>();
			assert.equal(headContainedInPr(root, prHead, pr, fetched), true);
			assert.equal(headContainedInPr(root, base, pr, fetched), true);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("never contains work the PR has not seen", () => {
		const { root, commit } = gitFixture();
		try {
			const prHead = commit("a.txt", "one", "c1");
			const localAhead = commit("c.txt", "three", "c3 unpushed local work");
			const pr = { oid: prHead, number: 1 };
			assert.equal(headContainedInPr(root, localAhead, pr, new Set()), false);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("never contains a diverged head (rebased-away commits)", () => {
		const { root, commit } = gitFixture();
		try {
			const prHead = commit("a.txt", "one", "c1");
			// Rewrite: same tree shape, different lineage — the abandoned
			// pre-rebase commit is not part of the merged PR.
			execFileSync("git", ["-C", root, "checkout", "-q", "--orphan", "other"]);
			execFileSync("git", ["-C", root, "rm", "-q", "-rf", "."]);
			const diverged = commit("a.txt", "rewritten", "c1 rewritten");
			const pr = { oid: prHead, number: 1 };
			assert.equal(headContainedInPr(root, diverged, pr, new Set()), false);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("fails closed when the PR object is missing and unfetchable", () => {
		const { root } = gitFixture();
		try {
			// No origin remote in this fixture: the lazy pull-ref fetch can
			// only fail, and an unverifiable object must read as not contained.
			const missing = "0".repeat(40);
			const pr = { oid: missing, number: 999999 };
			assert.equal(
				headContainedInPr(root, missing, pr, new Set()),
				false,
			);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("nonRecoverableSurvivors walk budget", () => {
	it("never spends the budget inside wholly disposable output subtrees", () => {
		const root = mkdtempSync(join(tmpdir(), "wt-husk-"));
		try {
			// A partial husk: node_modules remnant with enough entries to blow
			// the walk budget if descended, beside clean tracked content.
			const nm = join(root, "web/x/node_modules/deep/pkg");
			mkdirSync(nm, { recursive: true });
			for (let i = 0; i < 40; i++)
				writeFileSync(join(nm, "f" + i + ".js"), "x");
			writeFileSync(join(root, "tracked.txt"), "content");
			const tracked = new Map([["tracked.txt", "deadbeef"]]);
			// tiny budget: any descent into node_modules exhausts it and
			// would return null (fail-closed) instead of verifying.
			const survivors = nonRecoverableSurvivors(root, tracked, 10);
			assert.deepEqual(survivors, []);
			// a hand-created source file outside output subtrees still blocks
			writeFileSync(join(root, "notes.md"), "hand");
			const offenders = nonRecoverableSurvivors(root, tracked, 10);
			assert.ok(offenders?.includes("notes.md"));
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("headInMergedScanRefs", () => {
	function refsFixture() {
		const root = mkdtempSync(join(tmpdir(), "wt-scanrefs-"));
		execFileSync("git", ["init", "--quiet", root]);
		const commit = (file: string, content: string, message: string) => {
			writeFileSync(join(root, file), content);
			execFileSync("git", ["-C", root, "add", file]);
			execFileSync("git", [
				"-C", root, "-c", "user.email=t@t", "-c", "user.name=t",
				"commit", "-qm", message,
			]);
			return execFileSync("git", ["-C", root, "rev-parse", "HEAD"], {
				encoding: "utf8",
			}).trim();
		};
		return { root, commit };
	}
	it("contains heads of merged content that traveled under another branch", () => {
		const { root, commit } = refsFixture();
		try {
			// The repair/vehicle branch tip: merged under a different branch
			// name, so the merged-PR ref chain descends from it.
			const repairTip = commit("a.txt", "repair work", "repair commit");
			const mergedPrTip = commit("b.txt", "review fix", "pushed to pr branch");
			execFileSync("git", [
				"-C", root, "update-ref", "refs/remotes/pr-scan/4091", mergedPrTip,
			]);
			assert.equal(headInMergedScanRefs(root, repairTip), true);
			assert.equal(headInMergedScanRefs(root, mergedPrTip), true);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("never contains unmerged work and is empty with no scan refs", () => {
		const { root, commit } = refsFixture();
		try {
			const head = commit("a.txt", "content", "c1");
			assert.equal(headInMergedScanRefs(root, head), false);
			execFileSync("git", [
				"-C", root, "update-ref", "refs/remotes/pr-scan/1", head,
			]);
			// New local work on top breaks containment — self-invalidating.
			const ahead = commit("c.txt", "new work", "c2 unpushed");
			assert.equal(headInMergedScanRefs(root, ahead), false);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("isBenignDirty", () => {
	it("accepts only deletions and generated churn", () => {
		assert.ok(isBenignDirty([" D a.md", " D b.md"], benignRe));
		assert.ok(isBenignDirty([" M app/.nuke/build.schema.json"], benignRe));
		assert.ok(!isBenignDirty(["?? new-file"], benignRe));
		assert.ok(!isBenignDirty([" M src/x.ts"], benignRe));
		assert.ok(!isBenignDirty([], benignRe));
	});
});

describe("deepestMtime", () => {
	it("sees nested edits, skips regenerable dirs, and fails safe on budget", () => {
		const root = mkdtempSync(join(tmpdir(), "wt-mtime-"));
		try {
			const old = new Date("2020-01-01");
			const fresh = new Date("2025-06-01");
			const newest = new Date("2026-01-01");
			mkdirSync(join(root, "src", "deep"), { recursive: true });
			mkdirSync(join(root, ".venv", "lib"), { recursive: true });
			writeFileSync(join(root, "src", "deep", "edit.ts"), "x");
			writeFileSync(join(root, ".venv", "lib", "new.py"), "x");
			writeFileSync(join(root, "top.ts"), "x");
			// Age every directory so only file mtimes carry the signal —
			// otherwise fresh dir timestamps mask a broken deep walk.
			for (const d of [
				"src",
				join("src", "deep"),
				".venv",
				join(".venv", "lib"),
			])
				utimesSync(join(root, d), old, old);
			utimesSync(join(root, "top.ts"), old, old);
			utimesSync(join(root, "src", "deep", "edit.ts"), fresh, fresh);
			// The .venv file is the newest of all — if the walk descended
			// into it, the result would be `newest`, not `fresh`.
			utimesSync(join(root, ".venv", "lib", "new.py"), newest, newest);

			const m = deepestMtime(root);
			assert.ok(
				Math.abs(m - fresh.getTime()) < 10_000 && m < newest.getTime(),
				`expected ~${fresh.toISOString()}, got ${new Date(m).toISOString()}`,
			);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("returns ~now on budget exhaustion — unknown is not idle", () => {
		const root = mkdtempSync(join(tmpdir(), "wt-mtime-"));
		try {
			for (let i = 0; i < 5; i++) writeFileSync(join(root, `f${i}.ts`), "x");
			const before = Date.now();
			assert.ok(deepestMtime(root, 2) >= before);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("skips only configured Android and iOS producer build output", () => {
		const root = mkdtempSync(join(tmpdir(), "wt-mtime-"));
		try {
			const old = new Date("2020-01-01");
			const fresh = new Date("2025-06-01");
			const newest = new Date("2026-01-01");
			const gradleFile = join(
				"app-android",
				"app",
				"build",
				"intermediates",
				"out.bin",
			);
			const extensionFile = join(
				"app",
				"extensions",
				"AssetPackDownloader",
				"build",
				"Build",
				"Products",
				"out.bin",
			);
			const websiteFile = join(
				"web",
				"bible-on-site",
				"build",
				"visual-baseline.png",
			);
			mkdirSync(join(root, "src"), { recursive: true });
			for (const file of [gradleFile, extensionFile, websiteFile])
				mkdirSync(join(root, ...file.split(/[\\/]/).slice(0, -1)), {
					recursive: true,
				});
			writeFileSync(join(root, "src", "index.ts"), "x");
			writeFileSync(join(root, gradleFile), "x");
			writeFileSync(join(root, extensionFile), "x");
			writeFileSync(join(root, websiteFile), "x");
			for (const d of [
				"src",
				"app-android",
				join("app-android", "app"),
				join("app-android", "app", "build"),
				join("app-android", "app", "build", "intermediates"),
				"app",
				"web",
				join("web", "bible-on-site"),
				join("web", "bible-on-site", "build"),
			])
				utimesSync(join(root, d), old, old);
			utimesSync(join(root, "src", "index.ts"), old, old);
			utimesSync(join(root, gradleFile), newest, newest);
			utimesSync(join(root, extensionFile), newest, newest);
			utimesSync(join(root, websiteFile), fresh, fresh);

			const m = deepestMtime(root);
			assert.ok(
				Math.abs(m - fresh.getTime()) < 10_000 && m < newest.getTime(),
				`expected website build content at ~${fresh.toISOString()}, got ${new Date(m).toISOString()}`,
			);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("heavyDirs", () => {
	it("discovers build output only at configured producer project paths", () => {
		const root = mkdtempSync(join(tmpdir(), "wt-heavy-"));
		try {
			for (const dir of [
				["app-android", "build"],
				["app-android", "app", "build"],
				["app-android", "buildSrc", "build"],
				["app", "extensions", "AssetPackDownloader", "build"],
				["app-android", "unconfigured", "build"],
				["web", "bible-on-site", "build"],
			])
				mkdirSync(join(root, ...dir), { recursive: true });
			assert.deepEqual(
				[...heavyDirs(root, 3)].sort(),
				[
					join(root, "app-android", "app", "build"),
					join(root, "app-android", "build"),
					join(root, "app-android", "buildSrc", "build"),
					join(root, "app", "extensions", "AssetPackDownloader", "build"),
				].sort(),
			);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("dirContentMtime", () => {
	it("sees nested writes as fresh and idle content as old", () => {
		const root = mkdtempSync(join(tmpdir(), "wt-artifact-"));
		try {
			mkdirSync(join(root, "bin", "Debug", "net11.0"), { recursive: true });
			writeFileSync(join(root, "bin", "Debug", "net11.0", "app.dll"), "x");
			const cutoff = Date.now() - 3 * 86400_000;
			// Just-written content is fresh relative to the cutoff.
			assert.ok(dirContentMtime(root, cutoff) >= cutoff);
			// Age everything past the cutoff and the tree reads as idle.
			const old = new Date(Date.now() - 5 * 86400_000);
			utimesSync(join(root, "bin", "Debug", "net11.0", "app.dll"), old, old);
			for (const d of [
				"bin",
				join("bin", "Debug"),
				join("bin", "Debug", "net11.0"),
			])
				utimesSync(join(root, d), old, old);
			assert.ok(dirContentMtime(root, cutoff) < cutoff);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("returns ~now on budget exhaustion — unknown is not idle", () => {
		const root = mkdtempSync(join(tmpdir(), "wt-artifact-"));
		try {
			// Content older than the cutoff, so the freshness early-exit cannot
			// fire and the scan must exhaust its entry budget instead.
			const old = new Date(Date.now() - 5 * 86400_000);
			for (let i = 0; i < 5; i++) {
				writeFileSync(join(root, `f${i}`), "x");
				utimesSync(join(root, `f${i}`), old, old);
			}
			const before = Date.now();
			assert.ok(dirContentMtime(root, before - 1, 2) >= before);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("does not exhaust its budget on deep package contents", () => {
		const root = mkdtempSync(join(tmpdir(), "wt-artifact-"));
		try {
			// A node_modules shape: packages at depth 1-2, each holding many
			// files at depth 3+ that the scan must not enumerate.
			for (let p = 0; p < 8; p++) {
				const pkg = join(root, "node_modules", "pkg" + p, "src", "deep");
				mkdirSync(pkg, { recursive: true });
				for (let i = 0; i < 40; i++)
					writeFileSync(join(pkg, "f" + i + ".js"), "x");
			}
			const old = new Date(Date.now() - 5 * 86400_000);
			// Age every dir the scan can reach at maxDepth 1 — node_modules
			// itself and the package dirs directly inside it. The deep files
			// stay fresh: if the scan enumerated them it would read fresh
			// (or exhaust its budget and fail fresh), failing the assertion.
			utimesSync(join(root, "node_modules"), old, old);
			for (let p = 0; p < 8; p++)
				utimesSync(join(root, "node_modules", "pkg" + p), old, old);
			const cutoff = Date.now() - 3 * 86400_000;
			// Deep files are fresh (just written) but unscanned: with the scan
			// limited to shallow mtimes the result reflects the shallow dirs.
			// What matters is that the scan completes instead of failing
			// fresh on budget — 320 deep files must not count.
			const m = dirContentMtime(root, cutoff, 100, 1);
			assert.ok(m < cutoff, "deep contents must not exhaust the budget");
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("nonRecoverableSurvivors", () => {
	it("accepts regenerable and tracked survivors, flags untracked local files", () => {
		const root = mkdtempSync(join(tmpdir(), "wt-survivors-"));
		try {
			mkdirSync(join(root, "src"), { recursive: true });
			mkdirSync(join(root, "bin"), { recursive: true });
			writeFileSync(join(root, "src", "tracked.ts"), "x");
			writeFileSync(join(root, "bin", "app.dll"), "x");
			const tracked = new Map([["src/tracked.ts", "sha"]]);
			assert.deepEqual(nonRecoverableSurvivors(root, tracked), []);
			writeFileSync(join(root, ".env"), "secret");
			assert.deepEqual(nonRecoverableSurvivors(root, tracked), [".env"]);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("skips the .git linkage remnant and fails closed on budget", () => {
		const root = mkdtempSync(join(tmpdir(), "wt-survivors-"));
		try {
			writeFileSync(join(root, ".git"), "gitdir: /x");
			assert.deepEqual(nonRecoverableSurvivors(root, new Map()), []);
			for (let i = 0; i < 4; i++)
				writeFileSync(join(root, "u" + i + ".md"), "x");
			assert.equal(nonRecoverableSurvivors(root, new Map(), 2), null);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("parseDays", () => {
	it("accepts valid non-negative numbers", () => {
		assert.equal(parseDays("0", "--idle-days"), 0);
		assert.equal(parseDays("14", "--idle-days"), 14);
		assert.equal(parseDays("2.5", "--idle-days"), 2.5);
	});
	it("rejects NaN, non-numeric and negative values", () => {
		for (const bad of ["14d", "", "abc", "NaN", "-1"])
			assert.throws(() => parseDays(bad, "--idle-days"), /expects a number/);
	});
});

describe("sweepableContainer", () => {
	it("rejects containers that are worktrees themselves", () => {
		assert.equal(sweepableContainer("/repo", new Set(["/repo"]), true), false);
	});
	it("accepts buckets holding 2+ worktrees or named like one", () => {
		const reg = new Set(["/w/a", "/w/b"]);
		assert.equal(sweepableContainer("/w", reg, false), true);
		assert.equal(
			sweepableContainer("/x/bos-wt", new Set(["/x/bos-wt/a"]), false),
			true,
		);
		assert.equal(
			sweepableContainer("/tmp", new Set(["/tmp/one-wt"]), false),
			false,
		);
	});
});

describe("splitStatus", () => {
	it("separates changes from ignored entries", () => {
		const { changes, ignored } = splitStatus(
			" M src/x.ts\n D docs/a.md\n?? new\n!! node_modules/\n!! .env\n",
		);
		assert.deepEqual(changes, [" M src/x.ts", " D docs/a.md", "?? new"]);
		assert.deepEqual(ignored, ["node_modules/", ".env"]);
	});
});

describe("isRegenerableIgnored", () => {
	it("accepts build output, caches and generated files", () => {
		for (const p of [
			"node_modules/",
			"app/node_modules/",
			"website/.next/",
			"api/target/",
			"devops/.venv/",
			"a/b/__pycache__/",
			"tsconfig.tsbuildinfo",
			"debug.log",
			"web/bible-on-site/.swc/",
			"web/bible-on-site/.playwright-report/",
			"web/bible-on-site/monocart-report/",
			"web/admin/.output/",
			"app/.artifacts/",
			"app/.nuke/temp/",
			"app/BibleOnSite/Platforms/Windows/ExtensionPacks/",
			"web/bible-on-site/public/generated/",
			"app/BibleOnSite/Platforms/Android/DerivedData/",
			"web/admin/client-catalog.generated.json",
			"web/bible-on-site/next-env.d.ts",
			"web/bible-on-site/src/data/db/sefaria-dump-1.tanah_view.json.br",
			"app/BibleOnSite/Platforms/Android/AssetPacks/x/y.perushim_notes.sqlite",
			// generate-warm-derived.mts output at its exact output path
			"web/bible-on-site/src/data/db/warm-derived.generated.json.br",
			"web/bible-on-site/src/data/db/warm-derived.generated.json",
			// extract-tanach-text.mjs output at its exact output path
			"web/bulletin/data/tanach-text.json",
			// cargo-test-generated pdfs at their exact output paths
			"web/bulletin/tests/fixtures/bereshit-aleph.pdf",
			"web/bulletin/tests/fixtures/bamidbar-aleph-gimel.pdf",
			// prepare_recitation_assets.py outputs at exact paths
			"app/BibleOnSite/Platforms/Android/AssetPacks/recitation_16/recitation_16.zip",
			"app/BibleOnSite/Platforms/iOS/AssetPacks/recitation-16/Manifest.json",
			// the csproj packaging gate itself requires generating this
			"app/BibleOnSite/Resources/Raw/recitation-catalog.json",
		])
			assert.ok(isRegenerableIgnored(p), p);
	});
	it("keeps hand-created near-misses blocking", () => {
		for (const p of [
			// a renamed or hand-edited derivative is not generator output
			"web/bible-on-site/src/data/db/warm-derived.generated.json.txt",
			// fixture dirs elsewhere are usually committed content, and the
			// unscoped pattern must never reach them
			"web/admin/tests/fixtures/",
			// asset packs that are not numbered recitation output
			"app/BibleOnSite/Platforms/Android/AssetPacks/perushim_notes/",
			// the catalog basename anywhere but its producer path
			"web/admin/recitation-catalog.json",
			// a zip inside a pack dir that the producer did not write
			"app/BibleOnSite/Platforms/Android/AssetPacks/recitation_16/backup.zip",
			// warm-derived compressed form outside the db dir
			"web/admin/warm-derived.generated.json.br",
			// collapsed generated dirs cannot verify without a root
			"web/bulletin/tests/fixtures/",
			"web/bulletin/data/",
			"app/BibleOnSite/Platforms/Android/AssetPacks/recitation_16/",
			// hand-created build-time config override — unverifiable
			// without a root, so the bare form stays blocking
			"app/BibleOnSite/Resources/Raw/api-config.txt",
		])
			assert.ok(!isRegenerableIgnored(p), p);
	});
	it("verifies collapsed generated directories by exact producer output", () => {
		const root = mkdtempSync(join(tmpdir(), "wt-prod-"));
		const fixtures = "web/bulletin/tests/fixtures";
		try {
			mkdirSync(join(root, fixtures), { recursive: true });
			writeFileSync(join(root, fixtures, "bereshit-aleph.pdf"), "%PDF-gen");
			writeFileSync(join(root, fixtures, "bamidbar-aleph-gimel.pdf"), "%PDF-gen");
			// pure generated content verifies
			assert.equal(isRegenerableIgnored(fixtures + "/", root), true);
			// Regression (Devin Review): a saved visual baseline beside the
			// generated pdfs is ignored by git too — the collapsed directory
			// must fail closed rather than condemn it.
			writeFileSync(join(root, fixtures, "visual-baseline.pdf"), "%PDF-hand");
			assert.equal(isRegenerableIgnored(fixtures + "/", root), false);
			rmSync(join(root, fixtures, "visual-baseline.pdf"));
			// a subdirectory inside fails closed the same way
			mkdirSync(join(root, fixtures, "archive"));
			assert.equal(isRegenerableIgnored(fixtures + "/", root), false);
			rmSync(join(root, fixtures, "archive"), { recursive: true });
			// the recitation pack zip must carry its own directory name
			const pack = "app/BibleOnSite/Platforms/Android/AssetPacks/recitation_16";
			mkdirSync(join(root, pack), { recursive: true });
			writeFileSync(join(root, pack, "recitation_16.zip"), "zip");
			assert.equal(isRegenerableIgnored(pack + "/", root), true);
			writeFileSync(join(root, pack, "extra.bin"), "hand");
			assert.equal(isRegenerableIgnored(pack + "/", root), false);
			rmSync(join(root, pack, "extra.bin"));
			// Finder metadata beside producer output never blocks, but an
			// unrelated file still fails the directory closed.
			writeFileSync(join(root, pack, ".DS_Store"), "finder");
			assert.equal(isRegenerableIgnored(pack + "/", root), true);
			writeFileSync(join(root, pack, "notes.txt"), "hand");
			assert.equal(isRegenerableIgnored(pack + "/", root), false);
			// api-config override: regenerable only when it exactly matches
			// a value the repo build targets themselves write
			const cfgDir = join(root, "app/BibleOnSite/Resources/Raw");
			mkdirSync(cfgDir, { recursive: true });
			const cfg = "app/BibleOnSite/Resources/Raw/api-config.txt";
			writeFileSync(join(cfgDir, "api-config.txt"), "https://api.xn--febl3a.com");
			assert.equal(isRegenerableIgnored(cfg, root), true);
			writeFileSync(join(cfgDir, "api-config.txt"), "");
			assert.equal(isRegenerableIgnored(cfg, root), true);
			writeFileSync(join(cfgDir, "api-config.txt"), "http://127.0.0.1:1");
			assert.equal(isRegenerableIgnored(cfg, root), true);
			writeFileSync(join(cfgDir, "api-config.txt"), "https://api.xn--febl3a.com\n");
			assert.equal(isRegenerableIgnored(cfg, root), true);
			// token in the query, unknown host, embedded CR notes — all blocking
			writeFileSync(join(cfgDir, "api-config.txt"), "https://preview.example.com/graphql?token=x");
			assert.equal(isRegenerableIgnored(cfg, root), false);
			writeFileSync(join(cfgDir, "api-config.txt"), "https://api.example.com");
			assert.equal(isRegenerableIgnored(cfg, root), false);
			writeFileSync(join(cfgDir, "api-config.txt"), "https://api.xn--febl3a.com\rnotes");
			assert.equal(isRegenerableIgnored(cfg, root), false);
			writeFileSync(join(cfgDir, "api-config.txt"), "https://api.xn--febl3a.com\nextra");
			assert.equal(isRegenerableIgnored(cfg, root), false);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("proves arbitrarily named venvs only when every file is producer-owned", () => {
		const root = mkdtempSync(join(tmpdir(), "wt-venv-"));
		const recordHash = (content: string) => {
			const bytes = Buffer.from(content);
			const digest = createHash("sha256")
				.update(bytes)
				.digest("base64url")
				.replace(/=+$/, "");
			return `sha256=${digest},${bytes.length}`;
		};
		const writeProducedVenv = (venv: string, ignoreContent = "*") => {
			const packageFile = "print('demo')\n";
			const metadata = "Metadata-Version: 2.1\nName: demo\n";
			const tool = "entrypoint";
			const record = [
				`demo/__init__.py,${recordHash(packageFile)}`,
				`demo-1.0.dist-info/METADATA,${recordHash(metadata)}`,
				`../../Scripts/demo-tool.exe,${recordHash(tool)}`,
				"demo-1.0.dist-info/RECORD,,",
				"",
			].join("\n");
			for (const dir of [
				"Scripts",
				"Lib/site-packages/demo/__pycache__",
				"Lib/site-packages/demo-1.0.dist-info",
			])
				mkdirSync(join(root, venv, ...dir.split("/")), { recursive: true });
			writeFileSync(join(root, venv, "pyvenv.cfg"), "home = python");
			writeFileSync(join(root, venv, ".gitignore"), ignoreContent);
			writeFileSync(
				join(root, venv, "CACHEDIR.TAG"),
				"Signature: 8a477f597d28d172789f06886806bc55",
			);
			writeFileSync(join(root, venv, ".lock"), "");
			for (const script of [
				"activate",
				"activate.bat",
				"activate.ps1",
				"activate_this.py",
				"deactivate.bat",
				"pip.exe",
				"python.exe",
				"pythonw.exe",
			])
				writeFileSync(join(root, venv, "Scripts", script), "generated");
			writeFileSync(join(root, venv, "Scripts", "demo-tool.exe"), tool);
			writeFileSync(
				join(root, venv, "Lib", "site-packages", "_virtualenv.py"),
				"virtualenv support",
			);
			writeFileSync(
				join(root, venv, "Lib", "site-packages", "_virtualenv.pth"),
				"virtualenv path",
			);
			writeFileSync(
				join(root, venv, "Lib", "site-packages", "demo", "__init__.py"),
				packageFile,
			);
			writeFileSync(
				join(
					root,
					venv,
					"Lib",
					"site-packages",
					"demo",
					"__pycache__",
					"__init__.cpython-314.pyc",
				),
				"bytecode",
			);
			writeFileSync(
				join(
					root,
					venv,
					"Lib",
					"site-packages",
					"demo-1.0.dist-info",
					"METADATA",
				),
				metadata,
			);
			writeFileSync(
				join(
					root,
					venv,
					"Lib",
					"site-packages",
					"demo-1.0.dist-info",
					"RECORD",
				),
				record,
			);
		};
		try {
			// A venv named nothing like `.venv` proves regenerable from its
			// constructor baseline plus hash-verified RECORD payloads — both as
			// the collapsed directory and for individual entries inside it.
			const venv = "devops/.mysql-test-venv";
			writeProducedVenv(venv);
			assert.equal(isRegenerableIgnored(`${venv}/`, root), true);
			assert.equal(
				isRegenerableIgnored(`${venv}/Scripts/demo-tool.exe`, root),
				true,
			);
			assert.equal(
				isRegenerableIgnored(
					`${venv}/Lib/site-packages/demo/__init__.py`,
					root,
				),
				true,
			);

			// CPython writes a documented two-line ignore file, with LF or CRLF
			// depending on the platform. Both exact producer forms validate;
			// one local edit keeps the environment blocking.
			const cpythonIgnore =
				"# Created by venv; see https://docs.python.org/3/library/venv.html\n*\n";
			for (const [name, content] of [
				["cpython-lf", cpythonIgnore],
				["cpython-crlf", cpythonIgnore.replace(/\n/g, "\r\n")],
			] as const) {
				const cpython = `devops/.mysql-test-venv-${name}`;
				writeProducedVenv(cpython, content);
				assert.equal(isRegenerableIgnored(`${cpython}/`, root), true);
			}
			const editedIgnore = "devops/.mysql-test-venv-ignore-edit";
			writeProducedVenv(editedIgnore, cpythonIgnore);
			writeFileSync(
				join(root, editedIgnore, ".gitignore"),
				`${cpythonIgnore}local-rule\n`,
			);
			assert.equal(isRegenerableIgnored(`${editedIgnore}/`, root), false);

			// The marker alone is never authorization: local files inside the
			// same environment keep every path blocking. A conventional .venv
			// name cannot bypass that proof either. Distinct roots are needed
			// because validation is memoized within this one-shot scan.
			const conventional = "devops/.venv";
			writeProducedVenv(conventional);
			writeFileSync(join(root, conventional, ".env"), "DB_PASSWORD=local");
			assert.equal(isRegenerableIgnored(`${conventional}/`, root), false);

			const withEnv = "devops/.mysql-test-venv-env";
			writeProducedVenv(withEnv);
			writeFileSync(join(root, withEnv, ".env"), "DB_PASSWORD=local");
			assert.equal(isRegenerableIgnored(`${withEnv}/`, root), false);
			assert.equal(
				isRegenerableIgnored(`${withEnv}/Scripts/demo-tool.exe`, root),
				false,
			);

			const edited = "devops/.mysql-test-venv-edit";
			writeProducedVenv(edited);
			writeFileSync(
				join(root, edited, "Lib", "site-packages", "demo", "__init__.py"),
				"local edit\n",
			);
			assert.equal(isRegenerableIgnored(`${edited}/`, root), false);

			const extra = "devops/.mysql-test-venv-extra";
			writeProducedVenv(extra);
			writeFileSync(join(root, extra, "Scripts", "notes.txt"), "local notes");
			assert.equal(isRegenerableIgnored(`${extra}/`, root), false);

			// Without the marker the same shape keeps blocking — a hand-made
			// directory that merely looks like a venv name is not proof.
			const fake = "devops/.mysql-test-venv-copy";
			mkdirSync(join(root, fake, "Scripts"), { recursive: true });
			writeFileSync(join(root, fake, "Scripts", "pip.exe"), "bin");
			assert.equal(isRegenerableIgnored(`${fake}/`, root), false);
			assert.equal(
				isRegenerableIgnored(`${fake}/Scripts/pip.exe`, root),
				false,
			);

			// Build output is scoped to the Android and iOS project paths that
			// produce it. The website also ignores a bare build/ directory, but
			// that ignore rule does not make local files there producer output.
			assert.ok(isRegenerableIgnored("app-android/app/build/"));
			assert.ok(
				isRegenerableIgnored("app-android/app/build/outputs/apk/app.apk"),
			);
			assert.ok(isRegenerableIgnored("app-android/build/"));
			assert.ok(isRegenerableIgnored("app-android/build/intermediates/x"));
			// buildSrc is a Gradle build of its own whose output carries the
			// project's convention plugins — same producer ownership as the
			// app module's build directory.
			assert.ok(isRegenerableIgnored("app-android/buildSrc/build/"));
			assert.ok(
				isRegenerableIgnored("app-android/buildSrc/build/libs/x.jar"),
			);
			assert.ok(
				isRegenerableIgnored("app/extensions/AssetPackDownloader/build/"),
			);
			assert.ok(
				isRegenerableIgnored(
					"app/extensions/AssetPackDownloader/build/Build/Products/Release-iphoneos/AssetPackDownloader.appex",
				),
			);
			assert.equal(
				isRegenerableIgnored("app-android/unconfigured/build/"),
				false,
			);
			assert.equal(isRegenerableIgnored("web/bible-on-site/build/"), false);
			assert.equal(
				isRegenerableIgnored("web/bible-on-site/build/visual-baseline.png"),
				false,
			);

			// Rootless callers get no venv proof — the marker is content
			// evidence and needs the checkout root.
			assert.equal(isRegenerableIgnored(`${venv}/`), false);
			assert.equal(isRegenerableIgnored(`${venv}/`, root), true);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("checks collapsed ignored brand directories and individual debris against the staging manifest", () => {
		const root = mkdtempSync(join(tmpdir(), "wt-brand-"));
		const logos = "web/bible-on-site/public/images/logos";
		const header = `${logos}/header-logo.svg`;
		const source = "web/shared/branding/logos/header-logo.svg";
		try {
			execFileSync("git", ["init", "--quiet", root]);
			writeFileSync(join(root, ".gitignore"), `${logos}/\n`);
			mkdirSync(join(root, logos), { recursive: true });
			mkdirSync(join(root, "web/shared/branding/logos"), { recursive: true });
			writeFileSync(join(root, source), "older checkout logo");
			copyFileSync(join(root, source), join(root, header));
			// Canonical evidence is the committed tree: an uncommitted branding
			// source proves nothing, so the copy is not yet verifiable.
			assert.equal(isRegenerableIgnored(header, root), false);
			execFileSync("git", ["-C", root, "add", ".gitignore", source]);
			execFileSync("git", [
				"-C", root, "-c", "user.email=t@t", "-c", "user.name=t",
				"commit", "-qm", "branding",
			]);
			assert.equal(isRegenerableIgnored(`${logos}/`, root), true);
			assert.equal(isRegenerableIgnored(header, root), true);
			// Regression: an ignored file inside branding must not verify its
			// own bytes — the index is built from the committed tree only.
			const envInBranding = "web/shared/branding/.env";
			writeFileSync(join(root, envInBranding), "SECRET=1");
			assert.equal(isRegenerableIgnored(envInBranding, root), false);
			rmSync(join(root, envInBranding));
			// Content addressing is name-agnostic: a byte-exact copy of
			// committed branding content verifies under any name.
			const copyUnderBranding = "web/shared/branding/scratch-copy";
			copyFileSync(join(root, source), join(root, copyUnderBranding));
			assert.equal(isRegenerableIgnored(copyUnderBranding, root), true);
			rmSync(join(root, copyUnderBranding));
			const sibling = "web/bible-on-site/public/images/tracked.svg";
			writeFileSync(join(root, sibling), "tracked");
			execFileSync("git", ["-C", root, "add", ".gitignore", sibling, source]);
			const tracked = new Map([
				[".gitignore", "tracked"],
				[sibling, "tracked"],
				[source, "tracked"],
			]);
			assert.deepEqual(nonRecoverableSurvivors(root, tracked), []);
			for (const name of ["brand-preview.svg", "custom.log"]) {
				const preview = `${logos}/${name}`;
				writeFileSync(join(root, preview), "local");
				assert.equal(isRegenerableIgnored(`${logos}/`, root), false);
				const { ignored } = splitStatus(
					execFileSync(
						"git",
						["-C", root, "status", "--porcelain", "--ignored"],
						{ encoding: "utf8" },
					),
				);
				assert.deepEqual(ignored, [`${logos}/`]);
				assert.equal(
					ignored.every((path) => isRegenerableIgnored(path, root)),
					false,
				);
				assert.equal(isRegenerableIgnored(preview, root), false);
				assert.deepEqual(nonRecoverableSurvivors(root, tracked), [preview]);
				rmSync(join(root, preview));
			}
			writeFileSync(join(root, header), "local edit");
			assert.equal(isRegenerableIgnored(header, root), false);
			assert.equal(isRegenerableIgnored(logos, root), false);
			assert.deepEqual(nonRecoverableSurvivors(root, tracked), [header]);
			assert.equal(
				isRegenerableIgnored("web/bible-on-site/public/fonts/", root),
				false,
			);
			assert.equal(isRegenerableIgnored(logos), false);
			copyFileSync(join(root, source), join(root, header));
			rmSync(join(root, source));
			// Deleting the working-tree source changes nothing: the bytes are
			// in the recorded commit, so the copy is still verifiably
			// recoverable — the index is the commit tree, not the checkout.
			assert.equal(isRegenerableIgnored(header, root), true);
			assert.equal(isRegenerableIgnored(logos, root), true);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("rejects secrets, dumps and user files", () => {
		for (const p of [
			".env",
			"website/.env.local",
			"data/mysql/dump.sql",
			"notes.md",
			".idea/",
			"evidence/issue-1096/shot.png",
			"app/.nuke/parameters.json",
			"web/admin/scripts/link-eval-report.json",
		])
			assert.ok(!isRegenerableIgnored(p), p);
	});
});

describe("extraction-shape self-containment", () => {
	// The scheduled task copies this single file to %TEMP% and runs it there
	// (git show FETCH_HEAD:… > %TEMP%worktree-cleanup.mts). Any relative
	// module import resolves against %TEMP% and crashes the entire run
	// before any work — observed in production as ERR_MODULE_NOT_FOUND for
	// the staged-brand-assets manifest.
	it("has no repo-relative module imports", () => {
		const src = readFileSync(new URL("./worktree-cleanup.mts", import.meta.url), "utf8");
		const relative =
			src.match(/^import\s[^;]*?from\s+["']\.[^"']*["']/gm) ?? [];
		assert.deepEqual(relative, []);
	});
	it("loads when copied outside the repository", () => {
		const tmp = mkdtempSync(join(tmpdir(), "wt-extract-"));
		try {
			const copy = join(tmp, "worktree-cleanup.mts");
			copyFileSync(new URL("./worktree-cleanup.mts", import.meta.url), copy);
			// Importing the copy must not throw: the module-level main guard
			// keeps the scan from executing, but module resolution fully runs.
			const out = execFileSync(
				process.execPath,
				[
					"--input-type=module",
					"-e",
					`await import("${pathToFileURL(copy).href}")`,
				],
				{ encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
			);
			assert.equal(out, "");
		} finally {
			rmSync(tmp, { recursive: true, force: true });
		}
	});
});

describe("isCheckoutRemnant", () => {
	it("recovers surviving staged assets only with the exact committed source bytes", () => {
		const repo = mkdtempSync(join(tmpdir(), "wt-asset-repo-"));
		const root = mkdtempSync(join(tmpdir(), "wt-asset-remnant-"));
		const source = "web/shared/branding/derived/apple-touch-icon.png";
		const icon = "web/bible-on-site/public/apple-touch-icon.png";
		const git = (args: string[]) => execFileSync("git", ["-C", repo, ...args]);
		try {
			git(["init", "-q"]);
			mkdirSync(join(repo, "web/shared/branding/derived"), { recursive: true });
			writeFileSync(join(repo, source), Buffer.from([0, 42, 255]));
			writeFileSync(join(repo, "tracked"), "tracked");
			git(["add", "."]);
			git([
				"-c",
				"user.email=t@t",
				"-c",
				"user.name=t",
				"commit",
				"-qm",
				"icon",
			]);
			const tracked = trackedFiles(repo, "HEAD");
			assert.ok(tracked);
			mkdirSync(join(root, "web/bible-on-site/public"), { recursive: true });
			copyFileSync(join(repo, source), join(root, icon));
			assert.deepEqual(nonRecoverableSurvivors(root, null), [icon]);
			assert.deepEqual(nonRecoverableSurvivors(root, tracked), []);
			// Verified recoverable output alone is already lossless residue —
			// positive tracked-file evidence is not required.
			assert.equal(isCheckoutRemnant(repo, root, tracked), true);
			copyFileSync(join(repo, "tracked"), join(root, "tracked"));
			assert.equal(isCheckoutRemnant(repo, root, tracked), true);
			writeFileSync(join(root, icon), Buffer.from([0, 43, 255]));
			assert.deepEqual(nonRecoverableSurvivors(root, tracked), [icon]);
			assert.equal(isCheckoutRemnant(repo, root, tracked), false);
		} finally {
			rmSync(repo, { recursive: true, force: true });
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("requires every tracked-name file to hash-match and zero foreign files", () => {
		const repo = mkdtempSync(join(tmpdir(), "wt-repo-"));
		const root = mkdtempSync(join(tmpdir(), "wt-debris-"));
		const git = (args: string[]) =>
			execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
		try {
			git(["init", "-q"]);
			mkdirSync(join(repo, "data"), { recursive: true });
			writeFileSync(join(repo, "data", "a.sql"), "tracked-content");
			writeFileSync(join(repo, ".gitignore"), "*.log\n");
			git(["add", "."]);
			git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "x"]);
			const tracked = trackedFiles(repo, "HEAD");
			assert.ok(tracked !== null && tracked.size === 2);

			// A remnant holding identical tracked files is debris.
			mkdirSync(join(root, "data"), { recursive: true });
			writeFileSync(join(root, "data", "a.sql"), "tracked-content");
			writeFileSync(join(root, ".gitignore"), "*.log\n");
			assert.equal(isCheckoutRemnant(repo, root, tracked), true);

			// A local preview must also survive a sweep after Git has
			// removed the worktree registration.
			const logos = join(root, "web/bible-on-site/public/images/logos");
			mkdirSync(logos, { recursive: true });
			const preview = join(logos, "preview.svg");
			writeFileSync(preview, "local preview");
			assert.equal(isCheckoutRemnant(repo, root, tracked), false);
			rmSync(preview);
			assert.equal(isCheckoutRemnant(repo, root, tracked), true);

			// One verified file + one locally edited tracked file is not
			// debris — the edit would be lost.
			writeFileSync(join(root, ".gitignore"), "local-edit\n");
			assert.equal(isCheckoutRemnant(repo, root, tracked), false);
			writeFileSync(join(root, ".gitignore"), "*.log\n");

			// Verified content plus an unrelated file is not debris — the
			// unexplained file would be lost.
			mkdirSync(join(root, "notes"), { recursive: true });
			writeFileSync(join(root, "notes", "mine.md"), "x");
			assert.equal(isCheckoutRemnant(repo, root, tracked), false);
			rmSync(join(root, "notes"), { recursive: true });

			// A .git anywhere inside means foreign repo / live worktree.
			mkdirSync(join(root, "sub", ".git"), { recursive: true });
			assert.equal(isCheckoutRemnant(repo, root, tracked), false);
		} finally {
			rmSync(repo, { recursive: true, force: true });
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("audits output-named subtrees instead of skipping them wholesale", () => {
		const repo = mkdtempSync(join(tmpdir(), "wt-budget-repo-"));
		const root = mkdtempSync(join(tmpdir(), "wt-budget-debris-"));
		const git = (args: string[]) =>
			execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
		try {
			git(["init", "-q"]);
			writeFileSync(join(repo, "tracked"), "tracked-content");
			git(["add", "."]);
			git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "x"]);
			const tracked = trackedFiles(repo, "HEAD");
			assert.ok(tracked);
			writeFileSync(join(root, "tracked"), "tracked-content");
			// Output-named subtrees are audited, not skipped wholesale: with a
			// too-small budget the proof fails closed, while a sufficient budget
			// can still establish the proven remnant without hashing every
			// regenerable dependency file.
			const nm = join(root, "web/bible-on-site/node_modules/junk-pkg");
			mkdirSync(nm, { recursive: true });
			for (let i = 0; i < 200; i++)
				writeFileSync(join(nm, `f${i}.js`), "module.exports = {};\n");
			assert.equal(isCheckoutRemnant(repo, root, tracked, 50), false);
			assert.equal(isCheckoutRemnant(repo, root, tracked, 500), true);
			// The same mass outside any disposable output dir is walked, and
			// an unexplained file inside it still blocks the sweep.
			renameSync(join(root, "web/bible-on-site/node_modules"), join(root, "not-output"));
			assert.equal(isCheckoutRemnant(repo, root, tracked, 50), false);
		} finally {
			rmSync(repo, { recursive: true, force: true });
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("treats our own dangling root gitlink as evidence, foreign markers as blockers", () => {
		const repo = mkdtempSync(join(tmpdir(), "wt-link-repo-"));
		const root = mkdtempSync(join(tmpdir(), "wt-link-remnant-"));
		const git = (args: string[]) =>
			execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
		try {
			git(["init", "-q"]);
			writeFileSync(join(repo, "tracked"), "tracked-content");
			git(["add", "."]);
			git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "x"]);
			const tracked = trackedFiles(repo, "HEAD");
			assert.ok(tracked);
			writeFileSync(join(root, "tracked"), "tracked-content");

			// A gitlink file pointing inside our own worktree admin dir does
			// not block — it is proof the debris was one of our worktrees.
			const adminTarget = join(repo, ".git", "worktrees", "some-husk");
			writeFileSync(join(root, ".git"), `gitdir: ${adminTarget}\n`);
			assert.equal(ownGitlinkRemnant(repo, root), true);
			assert.equal(isCheckoutRemnant(repo, root, tracked), true);

			// A gitlink pointing anywhere else is a foreign worktree.
			writeFileSync(join(root, ".git"), "gitdir: /somewhere/else/.git\n");
			assert.equal(ownGitlinkRemnant(repo, root), false);
			assert.equal(isCheckoutRemnant(repo, root, tracked), false);

			// A .git directory is a foreign repo regardless of anything.
			rmSync(join(root, ".git"));
			mkdirSync(join(root, ".git"));
			assert.equal(ownGitlinkRemnant(repo, root), false);
			assert.equal(isCheckoutRemnant(repo, root, tracked), false);
		} finally {
			rmSync(repo, { recursive: true, force: true });
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("verifies tracked source below output-named directories instead of skipping it", () => {
		const repo = mkdtempSync(join(tmpdir(), "wt-coverage-repo-"));
		const root = mkdtempSync(join(tmpdir(), "wt-coverage-remnant-"));
		const dockerfile = "devops/coverage/lcov-docker/Dockerfile";
		const git = (args: string[]) =>
			execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
		try {
			git(["init", "-q"]);
			mkdirSync(join(repo, "devops/coverage/lcov-docker"), { recursive: true });
			writeFileSync(join(repo, dockerfile), "FROM coverage-tooling\n");
			git(["add", "."]);
			git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "x"]);
			const tracked = trackedFiles(repo, "HEAD");
			assert.ok(tracked);

			mkdirSync(join(root, "devops/coverage/lcov-docker"), { recursive: true });
			// `coverage` is an output-like directory name, but this subtree is
			// tracked tooling source. An edit there must never disappear into
			// the output-directory shortcut.
			writeFileSync(join(root, dockerfile), "FROM edited-local-copy\n");
			assert.equal(isCheckoutRemnant(repo, root, tracked), false);

			// The same shortcut must not hide a nested repository from the
			// foreign-marker guard, even when the tracked source is pristine.
			writeFileSync(join(root, dockerfile), "FROM coverage-tooling\n");
			mkdirSync(join(root, "devops/coverage/lcov-docker/nested/.git"), {
				recursive: true,
			});
			assert.equal(isCheckoutRemnant(repo, root, tracked), false);
		} finally {
			rmSync(repo, { recursive: true, force: true });
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("does not treat an unrelated folder of saved logs as a checkout remnant", () => {
		const repo = mkdtempSync(join(tmpdir(), "wt-logs-repo-"));
		const root = mkdtempSync(join(tmpdir(), "wt-logs-remnant-"));
		const git = (args: string[]) =>
			execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
		try {
			git(["init", "-q"]);
			writeFileSync(join(repo, "tracked"), "tracked-content");
			git(["add", "."]);
			git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "x"]);
			const tracked = trackedFiles(repo, "HEAD");
			assert.ok(tracked);

			// A loose `.log` suffix is not evidence that the directory was a
			// checkout: saved diagnostics are operator data, not residue.
			writeFileSync(join(root, "failed-build.log"), "one-off failure");
			assert.equal(isCheckoutRemnant(repo, root, tracked), false);

			// Verified tracked content is independent remnant provenance; in
			// that context a disposable build log does not block the sweep.
			writeFileSync(join(root, "tracked"), "tracked-content");
			assert.equal(isCheckoutRemnant(repo, root, tracked), true);
		} finally {
			rmSync(repo, { recursive: true, force: true });
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("does not treat a moved locked worktree's live admin link as a remnant", () => {
		const base = mkdtempSync(join(tmpdir(), "wt-moved-lock-"));
		const repo = join(base, "repo");
		const bucket = join(base, "bos-wt");
		const original = join(bucket, "original");
		const renamed = join(bucket, "renamed");
		const git = (args: string[]) =>
			execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
		try {
			mkdirSync(repo, { recursive: true });
			git(["init", "-q"]);
			writeFileSync(join(repo, "tracked"), "tracked-content");
			git(["add", "."]);
			git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "x"]);
			mkdirSync(bucket, { recursive: true });
			git(["worktree", "add", "-q", "-b", "feat/locked", original]);
			git(["worktree", "lock", original]);
			renameSync(original, renamed);

			assert.equal(ownGitlinkRemnant(repo, renamed), false);
		} finally {
			rmSync(base, { recursive: true, force: true });
		}
	});
	it("keeps moved worktrees whose admin entries existed before pruning", () => {
		const base = mkdtempSync(join(tmpdir(), "wt-moved-sweep-"));
		const repo = join(base, "repo");
		const bucket = join(base, "bos-wt");
		const lockedOriginal = join(bucket, "locked-original");
		const lockedRenamed = join(bucket, "locked-renamed");
		const unlockedOriginal = join(bucket, "unlocked-original");
		const unlockedRenamed = join(bucket, "unlocked-renamed");
		const git = (args: string[]) =>
			execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
		try {
			mkdirSync(repo, { recursive: true });
			git(["init", "-q"]);
			writeFileSync(join(repo, "tracked"), "tracked-content");
			git(["add", "."]);
			git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "x"]);
			// The debris proof reads the default branch through origin/master in
			// this fixture; no network remote is needed.
			git(["update-ref", "refs/remotes/origin/master", "HEAD"]);
			mkdirSync(bucket, { recursive: true });
			git(["worktree", "add", "-q", "-b", "feat/locked", lockedOriginal]);
			git(["worktree", "lock", lockedOriginal]);
			git(["worktree", "add", "-q", "-b", "feat/unlocked", unlockedOriginal]);
			renameSync(lockedOriginal, lockedRenamed);
			renameSync(unlockedOriginal, unlockedRenamed);

			const report = processRepo(
				repo,
				{
					repos: [],
					yes: true,
					debrisDays: 0,
					idleDays: 14,
					heavyIdleDays: 3,
					heavy: false,
					keepNames: new Set<string>(),
				},
				() => {},
			);

			// Pruning really did drop the unlocked stale admin entry in the same
			// run, while Git preserved the locked one. The pre-prune snapshot is
			// therefore the only thing protecting the unlocked moved checkout.
			assert.equal(
				existsSync(join(repo, ".git", "worktrees", "unlocked-original")),
				false,
			);
			assert.equal(
				existsSync(join(repo, ".git", "worktrees", "locked-original")),
				true,
			);
			assert.equal(existsSync(lockedRenamed), true);
			assert.equal(existsSync(unlockedRenamed), true);
			assert.deepEqual(report.debris, []);
		} finally {
			rmSync(base, { recursive: true, force: true });
		}
	});
	it("keeps unmerged detached worktrees when no default branch exists", () => {
		const base = mkdtempSync(join(tmpdir(), "wt-detached-sweep-"));
		const bare = join(base, "origin.git");
		const repo = join(base, "repo");
		const bucket = join(base, "bos-wt");
		const detached = join(bucket, "detached-wt");
		const git = (args: string[]) =>
			execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
		try {
			execFileSync("git", ["init", "-q", "--bare", bare]);
			mkdirSync(repo, { recursive: true });
			git(["init", "-q"]);
			writeFileSync(join(repo, "tracked"), "tracked-content");
			git(["add", "."]);
			git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "x"]);
			// A clone of just a feature branch: no master anywhere, no
			// origin/HEAD — the default branch is genuinely unknown, while
			// fetch against the local bare origin still succeeds.
			git(["branch", "-m", "feat/only"]);
			git(["remote", "add", "origin", bare]);
			git(["push", "-q", "-u", "origin", "feat/only"]);
			assert.equal(repositoryDefaultRef(repo), null);

			mkdirSync(bucket, { recursive: true });
			git(["worktree", "add", "-q", "--detach", detached]);
			writeFileSync(join(detached, "unpushed"), "local-only work");
			execFileSync("git", ["-C", detached, "add", "unpushed"]);
			execFileSync("git", [
				"-C", detached, "-c", "user.email=t@t", "-c", "user.name=t",
				"commit", "-qm", "unmerged detached work",
			]);

			const report = processRepo(
				repo,
				{
					repos: [],
					yes: true,
					debrisDays: 0,
					idleDays: 14,
					heavyIdleDays: 3,
					heavy: false,
					keepNames: new Set<string>(),
				},
				() => {},
			);

			// `HEAD` must never substitute for the missing default branch:
			// resolved inside the candidate it is always its own ancestor,
			// which would read unmerged detached work as merged.
			assert.equal(existsSync(detached), true);
			assert.ok(
				report.kept.some(
					([p, d]) => p === resolve(detached) && d === "detached-unmerged",
				),
			);
		} finally {
			rmSync(base, { recursive: true, force: true });
		}
	});
	it("proves output-only residue with no tracked-file candidates at all", () => {
		const repo = mkdtempSync(join(tmpdir(), "wt-res-repo-"));
		const root = mkdtempSync(join(tmpdir(), "wt-res-remnant-"));
		const git = (args: string[]) =>
			execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
		try {
			git(["init", "-q"]);
			writeFileSync(join(repo, "tracked"), "tracked-content");
			git(["add", "."]);
			git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "x"]);
			const tracked = trackedFiles(repo, "HEAD");
			assert.ok(tracked);

			// A node_modules-only directory is just an output-shaped folder
			// until independent provenance establishes that it was a checkout.
			const nm = join(root, "web/bible-on-site/node_modules/pkg");
			mkdirSync(nm, { recursive: true });
			writeFileSync(join(nm, "index.js"), "module.exports = 1;\n");
			assert.equal(isCheckoutRemnant(repo, root, tracked), false);
			const adminTarget = join(repo, ".git", "worktrees", "some-husk");
			writeFileSync(join(root, ".git"), `gitdir: ${adminTarget}\n`);
			assert.equal(isCheckoutRemnant(repo, root, tracked), true);
		} finally {
			rmSync(repo, { recursive: true, force: true });
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("recovers files deleted in master since the checkout and older versions", () => {
		const repo = mkdtempSync(join(tmpdir(), "wt-hist-repo-"));
		const root = mkdtempSync(join(tmpdir(), "wt-hist-remnant-"));
		const git = (args: string[]) =>
			execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
		const commit = (msg: string) =>
			git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", msg]);
		try {
			git(["init", "-q"]);
			writeFileSync(join(repo, "since-deleted"), "old-feature-bytes");
			writeFileSync(join(repo, "still-tracked"), "version-one");
			git(["add", "."]);
			commit("v1");
			// Master moves on: the file is deleted, the other rewritten.
			rmSync(join(repo, "since-deleted"));
			writeFileSync(join(repo, "still-tracked"), "version-two");
			git(["add", "."]);
			commit("v2");
			// The proof resolves the default branch through the remote refs
			// regardless of the init default-branch name — to a fixed commit
			// id, never a per-worktree symbolic name.
			git(["update-ref", "refs/remotes/origin/master", "HEAD"]);
			assert.equal(
				repositoryDefaultRef(repo),
				git(["rev-parse", "HEAD"]).trim(),
			);
			const tracked = trackedFiles(repo, "HEAD");
			assert.ok(tracked);
			assert.ok(!tracked.has("since-deleted"));

			// The husk holds the pre-refactor checkout: a file master no
			// longer tracks and an old version of a file it still does.
			writeFileSync(join(root, "since-deleted"), "old-feature-bytes");
			writeFileSync(join(root, "still-tracked"), "version-one");
			assert.equal(isCheckoutRemnant(repo, root, tracked), true);

			// Bytes never committed anywhere still block.
			writeFileSync(join(root, "since-deleted"), "never-committed-edit");
			assert.equal(isCheckoutRemnant(repo, root, tracked), false);
		} finally {
			rmSync(repo, { recursive: true, force: true });
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("proves signed-commit files despite operator log.showSignature config", () => {
		// Regression (Devin Review): with log.showSignature=true, Git writes
		// gpg verification diagnostics into the output ahead of a signed
		// commit's first raw entry — the record no longer starts with the
		// entry header, so the entry never indexes and remnant proof for
		// its files is lost. The scan passes --no-show-signature, keeping
		// the output independent of that preference. The signed commit is
		// hand-crafted through plumbing: a gpgsig header needs no real key
		// for Git to attempt verification and emit the diagnostics.
		const repo = mkdtempSync(join(tmpdir(), "wt-sign-repo-"));
		const root = mkdtempSync(join(tmpdir(), "wt-sign-remnant-"));
		const git = (args: string[], input?: string) =>
			execFileSync(
				"git",
				["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...args],
				{
					encoding: "utf8",
					...(input === undefined ? {} : { input }),
				},
			);
		try {
			git(["init", "-q"]);
			writeFileSync(join(repo, "tracked"), "tracked-content");
			git(["add", "."]);
			git(["commit", "-qm", "base"]);
			const base = git(["rev-parse", "HEAD"]).trim();
			const trackedBlob = git(["rev-parse", "HEAD:tracked"]).trim();
			// A signed commit adding `signed-only.txt` — the file's only
			// appearance in history. Built as a raw object so no key is needed.
			const signedBlob = git(["hash-object", "-w", "--stdin"], "signed-bytes").trim();
			const signedTree = git(
				["mktree", "-z"],
				`100644 blob ${signedBlob}\tsigned-only.txt\0` +
					`100644 blob ${trackedBlob}\ttracked\0`,
			).trim();
			const commitObject =
				`tree ${signedTree}\n` +
				`parent ${base}\n` +
				`author t <t@t> 1700000000 +0000\n` +
				`committer t <t@t> 1700000000 +0000\n` +
				`gpgsig -----BEGIN PGP SIGNATURE-----\n` +
				` \n` +
				` fakeSignaturePayload\n` +
				` -----END PGP SIGNATURE-----\n` +
				`\n` +
				`signed commit\n`;
			const signed = git(
				["hash-object", "-w", "-t", "commit", "--stdin"],
				commitObject,
			).trim();
			// The branch tip removes the file again, so its bytes exist only
			// in the signed commit's history entry — exactly the proof the
			// signature diagnostics would drop.
			const finalTree = git(
				["mktree", "-z"],
				`100644 blob ${trackedBlob}\ttracked\0`,
			).trim();
			const tip = git([
				"commit-tree",
				finalTree,
				"-p",
				signed,
				"-m",
				"remove",
			]).trim();
			git(["update-ref", "refs/heads/master", tip]);
			git(["update-ref", "refs/remotes/origin/master", tip]);
			// The operator preference that contaminated the scan output.
			git(["config", "log.showSignature", "true"]);

			const tracked = trackedFiles(repo, "HEAD");
			assert.ok(tracked);
			assert.ok(!tracked.has("signed-only.txt"));

			writeFileSync(join(root, "signed-only.txt"), "signed-bytes");
			assert.equal(isCheckoutRemnant(repo, root, tracked), true);

			// Bytes never committed anywhere still block.
			writeFileSync(join(root, "signed-only.txt"), "never-committed-edit");
			assert.equal(isCheckoutRemnant(repo, root, tracked), false);
		} finally {
			rmSync(repo, { recursive: true, force: true });
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("parseHistoryRaw", () => {
	const sha1 = "1".repeat(40);
	const sha2 = "2".repeat(40);
	it("indexes introduced bytes at their verbatim paths", () => {
		// Real shape: NUL-terminated records alternate the entry header
		// with the entry path. Modification and addition entries index the
		// new-side blob; deletions carry the null id and index nothing.
		const zero = "0".repeat(40);
		const out =
			`:100644 100644 ${sha1} ${sha2} M\0dir/a file.txt\0` +
			`:000000 100644 ${zero} ${sha1} A\0added.txt\0` +
			`:100644 000000 ${sha2} ${zero} D\0deleted.txt\0`;
		const blobs = parseHistoryRaw(out);
		assert.deepEqual([...(blobs.get("dir/a file.txt") ?? [])], [sha2]);
		assert.deepEqual([...(blobs.get("added.txt") ?? [])], [sha1]);
		assert.equal(blobs.has("deleted.txt"), false);
		assert.equal(blobs.size, 2);
	});
	it("pairs paths positionally — a path starting with a colon stays exact", () => {
		const out = `:000000 100644 ${"0".repeat(40)} ${sha1} A\0:colon-name\0`;
		const blobs = parseHistoryRaw(out);
		assert.deepEqual([...(blobs.get(":colon-name") ?? [])], [sha1]);
	});
	it("never invents proof from malformed records", () => {
		assert.equal(parseHistoryRaw(`garbage\0path=x\0`).size, 0);
		assert.equal(parseHistoryRaw(`:100644 ${sha1}\0x\0`).size, 0);
		// A header as the final record has no path to pair with.
		assert.equal(parseHistoryRaw(`${sha1}\0:000000 100644 ${"0".repeat(40)} ${sha1} A\0`).size, 0);
	});
	it("scans real history, including versions of rewritten and deleted files", () => {
		const repo = mkdtempSync(join(tmpdir(), "wt-histfmt-"));
		const git = (args: string[]) =>
			execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
		try {
			git(["init", "-q"]);
			mkdirSync(join(repo, "dir"), { recursive: true });
			writeFileSync(join(repo, "old-name.sql"), "version-one");
			writeFileSync(join(repo, "dir", "spaced name.txt"), "spaced-v1");
			git(["add", "."]);
			git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "v1"]);
			const oldBlob = git(["rev-parse", "HEAD:old-name.sql"]).trim();
			const spacedBlob = git(["rev-parse", "HEAD:dir/spaced name.txt"]).trim();
			rmSync(join(repo, "old-name.sql"));
			writeFileSync(join(repo, "dir", "spaced name.txt"), "spaced-v2");
			git(["add", "."]);
			git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "v2"]);

			const out = git([
				"-c", "diff.renames=off", "log", "--root", "--format=",
				"--no-abbrev", "--diff-merges=off", "--raw", "-z", "HEAD",
			]);
			const blobs = parseHistoryRaw(out);
			// The proof-relevant entries: a deleted file's old bytes and both
			// versions of a surviving file, each at its exact repo path.
			assert.ok(blobs.get("old-name.sql")?.has(oldBlob));
			assert.ok(blobs.get("dir/spaced name.txt")?.has(spacedBlob));
			assert.equal(blobs.get("dir/spaced name.txt")?.size, 2);
		} finally {
			rmSync(repo, { recursive: true, force: true });
		}
	});
	it("does not launder newline-carrying names into their truncated prefix", () => {
		// Regression (Devin Review): newline-delimited object listings cut a
		// historical `notes.txt\ndraft` down to `notes.txt` with no marker —
		// a same-content file at the shorter path then passed remnant proof
		// despite never existing there in history. The raw `-z` scan carries
		// the name verbatim, so the bytes index only at their true path.
		// Windows cannot create newline filenames on disk, so the commit is
		// built through plumbing: the tree object never touches a worktree.
		const repo = mkdtempSync(join(tmpdir(), "wt-histnl-"));
		const root = mkdtempSync(join(tmpdir(), "wt-histnl-remnant-"));
		const git = (args: string[], input?: string) =>
			execFileSync("git", ["-C", repo, ...args], {
				encoding: "utf8",
				...(input === undefined ? {} : { input }),
			});
		try {
			git(["init", "-q"]);
			writeFileSync(join(repo, "tracked"), "tracked-content");
			git(["add", "."]);
			git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base"]);
			const base = git(["rev-parse", "HEAD"]).trim();
			// A commit whose tree adds `notes.txt\ndraft` — a newline inside
			// the filename — beside the tracked file.
			const newlineBlob = git(["hash-object", "-w", "--stdin"], "shared-bytes").trim();
			const treeEntries =
				`100644 blob ${newlineBlob}\tnotes.txt\ndraft\0` +
				`100644 blob ${git(["rev-parse", "HEAD:tracked"]).trim()}\ttracked\0`;
			const tree = git(["mktree", "-z"], treeEntries).trim();
			const evil = git([
				"-c", "user.email=t@t", "-c", "user.name=t",
				"commit-tree", tree, "-p", base, "-m", "newline name",
			]).trim();
			git(["update-ref", "refs/heads/master", evil]);
			git(["update-ref", "refs/remotes/origin/master", evil]);

			const out = git([
				"-c", "diff.renames=off", "log", "--root", "--format=",
				"--no-abbrev", "--diff-merges=off", "--raw", "-z", "HEAD",
			]);
			const blobs = parseHistoryRaw(out);
			// The bytes index at the true newline-carrying path only — never
			// at the truncated prefix a line-oriented format would invent.
			assert.ok(blobs.get("notes.txt\ndraft")?.has(newlineBlob));
			assert.equal(blobs.has("notes.txt"), false);

			// End to end: a remnant holding those exact bytes at the truncated
			// path is not a proven checkout remnant, even beside proven
			// tracked content — while the tracked file alone still proves.
			const tracked = trackedFiles(repo, "HEAD");
			assert.ok(tracked);
			writeFileSync(join(root, "tracked"), "tracked-content");
			assert.equal(isCheckoutRemnant(repo, root, tracked), true);
			writeFileSync(join(root, "notes.txt"), "shared-bytes");
			assert.equal(isCheckoutRemnant(repo, root, tracked), false);
		} finally {
			rmSync(repo, { recursive: true, force: true });
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("isIgnoredDir", () => {
	it("distinguishes git-ignored output dirs from plain source dirs", () => {
		const repo = mkdtempSync(join(tmpdir(), "wt-ignore-"));
		const git = (args: string[]) =>
			execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
		try {
			git(["init", "-q"]);
			writeFileSync(join(repo, ".gitignore"), "dist/\n.next/\n");
			mkdirSync(join(repo, "dist"), { recursive: true });
			mkdirSync(join(repo, "src"), { recursive: true });
			assert.equal(isIgnoredDir(repo, join(repo, "dist"), repo), true);
			assert.equal(isIgnoredDir(repo, join(repo, "src"), repo), false);
		} finally {
			rmSync(repo, { recursive: true, force: true });
		}
	});
});

describe("withRetry", () => {
	it("returns the first non-null result without retrying", () => {
		let calls = 0;
		const out = withRetry(() => {
			calls += 1;
			return "ok";
		}, 3, 0);
		assert.equal(out, "ok");
		assert.equal(calls, 1);
	});

	it("retries past transient nulls up to the attempt budget", () => {
		let calls = 0;
		const out = withRetry(() => {
			calls += 1;
			return calls < 3 ? null : "recovered";
		}, 3, 0);
		assert.equal(out, "recovered");
		assert.equal(calls, 3);
	});

	it("returns null when every attempt fails", () => {
		let calls = 0;
		const out = withRetry(() => {
			calls += 1;
			return null;
		}, 3, 0);
		assert.equal(out, null);
		assert.equal(calls, 3);
	});
});

describe("acquireScanMutex", () => {
	it("excludes a second acquisition while held and releases cleanly", () => {
		const dir = join(mkdtempSync(join(tmpdir(), "wt-mutex-")), "lock");
		const release = acquireScanMutex(dir, 60000, () => true);
		assert.ok(release !== null);
		// A live holder within the age bound turns contenders away.
		assert.equal(acquireScanMutex(dir, 60000, () => true), null);
		release();
		const reacquired = acquireScanMutex(dir, 60000, () => true);
		assert.ok(reacquired !== null);
		reacquired();
		rmSync(dir, { recursive: true, force: true });
	});

	it("steals the lock once the holder process is gone", () => {
		const dir = join(mkdtempSync(join(tmpdir(), "wt-mutex-steal-")), "lock");
		const release = acquireScanMutex(dir, 60000, () => true);
		assert.ok(release !== null);
		// Same lock dir, but now the recorded pid reads as dead — the lock is
		// crash residue, not ownership.
		const stolen = acquireScanMutex(dir, 60000, () => false);
		assert.ok(stolen !== null);
		stolen();
		rmSync(dir, { recursive: true, force: true });
	});

	it("steals an ancient lock even while its holder is alive", () => {
		const dir = join(mkdtempSync(join(tmpdir(), "wt-mutex-age-")), "lock");
		mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, "pid"), `${process.pid} ${Date.now() - 4 * 3600_000}`);
		// A scan can never legitimately outlive the bound — the live pid is
		// either reuse or a genuinely stuck scan, and either way the
		// automation must not deadlock.
		const acquired = acquireScanMutex(dir, 60000, () => true);
		assert.ok(acquired !== null);
		acquired?.();
		rmSync(dir, { recursive: true, force: true });
	});
});

describe("locked worktree scan skip", () => {
	it("classifies locked worktrees protected even when the remote is unreachable", () => {
		const base = mkdtempSync(join(tmpdir(), "wt-locked-skip-"));
		const repo = join(base, "repo");
		const bucket = join(base, "bos-wt");
		const locked = join(bucket, "locked-wt");
		const git = (args: string[]) =>
			execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
		try {
			mkdirSync(repo, { recursive: true });
			git(["init", "-q"]);
			writeFileSync(join(repo, "tracked"), "tracked-content");
			git(["add", "."]);
			git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "x"]);
			mkdirSync(bucket, { recursive: true });
			git(["worktree", "add", "-q", "-b", "feat/locked", locked]);
			git(["worktree", "lock", locked]);

			// No remote at all: the fetch fails, so every unlocked worktree
			// degrades to remote-unknown — a heavy-prunable disposition. The
			// locked one must stay protected regardless, and the skip means it
			// never pays the status walk to find out.
			const report = processRepo(
				repo,
				{
					repos: [],
					yes: true,
					debrisDays: 0,
					idleDays: 14,
					heavyIdleDays: 3,
					heavy: false,
					keepNames: new Set<string>(),
				},
				() => {},
			);

			const entry = report.kept.find(([p]) => resolve(p) === resolve(locked));
			assert.ok(entry, "locked worktree must appear in the keep report");
			assert.equal(entry[1], "protected");
		} finally {
			rmSync(base, { recursive: true, force: true });
		}
	});
});

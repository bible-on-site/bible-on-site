/**
 * Daily git-worktree hygiene for this machine's multi-worktree workflow.
 *
 * Removes stale worktrees (branch deleted on remote / no open PR / clean or
 * only benign dirt), sweeps unregistered debris directories left behind by
 * partial removals, and prunes heavy build dirs (node_modules, .next, target,
 * bin/obj, .venv …) inside kept worktrees that have been idle for a while —
 * those are regenerable and are what actually duplicate gigabytes across
 * worktrees. Heavy pruning uses its own shorter threshold (--heavy-idle-days,
 * default 3) because artifacts regrow within hours while the removal
 * threshold (--idle-days, default 14) is meant for branch lifetimes, and it
 * re-checks each artifact directory's own content freshness so a build or
 * restore writing right now is never pruned mid-run.
 *
 * Safety:
 * - Never touches the main checkout, the worktree the script runs from, or any
 *   ancestor worktree of it.
 * - Worktrees whose branch has an open PR (gh) are always kept.
 * - If `gh`, `git fetch`, or the remote-ref listing fails, no worktree is
 *   removed at all — deletion requires positive evidence a worktree is done.
 * - A dirty worktree is removed only when every status line is recoverable
 *   (uncommitted deletions of tracked files, or generated churn).
 * - Ignored files are invisible to a plain `git status`: a removal candidate
 *   is kept when it contains any ignored path that is not recognizably
 *   regenerable (e.g. .env files or local dumps Git cannot restore).
 * - Heavy pruning only ever deletes directories that git itself ignores and
 *   that hold no tracked files, and skips worktrees whose ignored files are
 *   not all recognizably regenerable.
 * - Debris dirs are only deleted when empty or when every file inside is
 *   provably recoverable from the default branch's history or regenerable
 *   with independent checkout provenance — a random sibling folder is never
 *   touched.
 * - Branch refs are never deleted — removing a worktree loses no commits.
 *
 * Dry-run by default; pass --yes to apply.
 *
 * Usage:
 *   node <repo>/devops/worktree-cleanup.mts [--repo <path>]... [--yes]
 *     [--debris-days N=2] [--idle-days N=14] [--heavy-idle-days N=3]
 *     [--no-heavy] [--keep <name>]... [--log <file>]
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import type { Dirent } from "node:fs";
import {
	appendFileSync,
	closeSync,
	existsSync,
	lstatSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	readSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

export interface WorktreeInfo {
	path: string;
	branch: string | null; // null = detached HEAD
	head: string;
	/** `git worktree lock` is an explicit do-not-remove signal — honored even
	 *  when the checkout is clean and the branch fully merged. */
	locked: boolean;
}

export type Disposition =
	| "protected"
	| "open-pr"
	| "real-dirty"
	| "ignored-local"
	| "remote-unknown"
	| "detached-unmerged"
	| "stale-fresh"
	| "remove";

interface ClassifyInput {
	wt: WorktreeInfo;
	isMain: boolean;
	isProtected: boolean;
	openPr: boolean;
	/** The remote branch is gone AND (a closed/merged PR's head commit equals
	 *  the current tip, or the branch had a configured upstream). Never-pushed
	 *  local branches and re-pushed branch names are NOT remote-done. */
	remoteDone: boolean;
	/** HEAD is reachable from the default branch. This is decisive only for
	 *  detached checkouts: a named branch at the default tip is trivially
	 *  contained even when it is a fresh zero-commit validation checkout, while
	 *  this repository's squash-merged branch commits never become default-branch
	 *  ancestors after landing. */
	mergedIntoDefault: boolean;
	idleBeyondThreshold: boolean;
	statusLines: string[];
	benignDirtyRe: RegExp;
}

export function parseWorktrees(porcelain: string): WorktreeInfo[] {
	const out: WorktreeInfo[] = [];
	let cur: Partial<WorktreeInfo> | null = null;
	for (const line of porcelain.split("\n")) {
		if (line.startsWith("worktree ")) {
			if (cur?.path) out.push(cur as WorktreeInfo);
			cur = {
				path: line.slice(9).trim(),
				branch: null,
				head: "",
				locked: false,
			};
		} else if (cur && line.startsWith("HEAD ")) {
			cur.head = line.slice(5).trim();
		} else if (cur && line.startsWith("branch refs/heads/")) {
			cur.branch = line.slice(18).trim();
		} else if (cur && line === "detached") {
			cur.branch = null;
		} else if (cur && line.startsWith("locked")) {
			cur.locked = true;
		}
	}
	if (cur?.path) out.push(cur as WorktreeInfo);
	return out;
}

/**
 * A dirty worktree is still removable when every uncommitted change is a
 * deletion of a tracked file (recoverable from HEAD) or matches a known
 * generated file (e.g. ` M app/.nuke/build.schema.json`).
 */
export function isBenignDirty(
	statusLines: string[],
	benignRe: RegExp,
): boolean {
	if (statusLines.length === 0) return false;
	return statusLines.every((l) => l.startsWith(" D ") || benignRe.test(l));
}

/**
 * "Remote says the work is done" requires positive evidence: the worktree
 * head is contained in a closed/merged PR for this branch — either exactly
 * at the PR head or behind it, since review pushes made elsewhere advance
 * the PR past what the local checkout ever saw. The evidence is
 * self-invalidating — any new local commit is absent from every past PR
 * head, so the signal disappears — and even an aggressive removal can never
 * outrun continued work. The branch being absent from the remote is
 * necessary but NOT sufficient: local-only branches (validation work,
 * stacked checkouts) are absent by construction. Upstream config
 * (branch.X.remote) is deliberately not consulted — it is vestigial, never
 * changes as work continues, and was observed condemning an actively-used
 * validation worktree whose commits were minutes old.
 */
export function isRemoteDone(
	branch: string | null,
	remoteBranches: ReadonlySet<string>,
	headInClosedPr: boolean,
): boolean {
	if (branch === null || remoteBranches.has(branch)) return false;
	return headInClosedPr;
}

/**
 * True when head equals or is an ancestor of a closed PR's head. Equality
 * alone is too strict in practice: review fixes pushed from outside the
 * worktree (web UI, other sessions) advance the PR past the local checkout,
 * and exact matching then keeps fully-merged worktrees alive until the idle
 * threshold. The PR head object is lazy-fetched from the pull ref when
 * missing locally — branch deletion eventually garbage-collects it. Fails
 * closed: an unverifiable object means not contained. `fetched` caches pull
 * refs already fetched this scan so repeated worktrees cost no network.
 */
export function headContainedInPr(
	repo: string,
	head: string,
	pr: { oid: string; number: number },
	fetched: Set<number>,
): boolean {
	if (tryGit(repo, ["cat-file", "-e", pr.oid]) === null) {
		if (!fetched.has(pr.number)) {
			fetched.add(pr.number);
			tryGit(repo, [
				"fetch",
				"--quiet",
				"origin",
				`refs/pull/${pr.number}/head`,
			]);
		}
		if (tryGit(repo, ["cat-file", "-e", pr.oid]) === null) return false;
	}
	return tryGit(repo, ["merge-base", "--is-ancestor", head, pr.oid]) !== null;
}

/**
 * True when head is contained in any batch-fetched merged-PR ref — the
 * cross-branch net for content that traveled to merge under a different
 * branch name. Empty output means no ref contains it. Fails closed.
 */
export function headInMergedScanRefs(repo: string, head: string): boolean {
	const out = tryGit(repo, [
		"for-each-ref",
		"--contains",
		head,
		"refs/remotes/pr-scan/",
	]);
	return out !== null && out.trim() !== "";
}

/** Drop every ref in the ephemeral scan namespace. */
function deleteScanRefs(repo: string): void {
	const existing = (
		tryGit(repo, [
			"for-each-ref",
			"--format=%(refname)",
			"refs/remotes/pr-scan/",
		]) ?? ""
	)
		.split("\n")
		.map((r) => r.trim())
		.filter(Boolean);
	for (const ref of existing) tryGit(repo, ["update-ref", "-d", ref]);
}

export function classify(input: ClassifyInput): Disposition {
	const { wt } = input;
	if (input.isMain || input.isProtected || wt.locked) return "protected";
	if (input.openPr) return "open-pr";
	const clean = input.statusLines.length === 0;
	const benign =
		!clean && isBenignDirty(input.statusLines, input.benignDirtyRe);
	if (wt.branch === null) {
		// Detached HEAD: removing orphans the commit — only safe when it is
		// already reachable from the default branch.
		if (input.mergedIntoDefault && (clean || benign)) return "remove";
		return "detached-unmerged";
	}
	if (!clean && !benign) return "real-dirty";
	// Stale = remote says the work is done (closed PR / deleted upstream), or
	// the checkout simply sat idle past the threshold. Default-branch containment
	// is deliberately not evidence for a named branch: it cannot distinguish a
	// finished branch from a zero-commit validation checkout, and squash merging
	// means genuinely finished branch commits never become ancestors anyway.
	if (input.remoteDone || input.idleBeyondThreshold) return "remove";
	return "stale-fresh";
}

// ---------- git helpers ----------

function git(repo: string, args: string[]): string {
	return execFileSync("git", ["-C", repo, ...args], {
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
	});
}

function tryGit(repo: string, args: string[], input?: string): string | null {
	try {
		return execFileSync("git", ["-C", repo, ...args], {
			encoding: "utf8",
			maxBuffer: 64 * 1024 * 1024,
			stdio: ["pipe", "pipe", "ignore"],
			input,
		});
	} catch {
		return null;
	}
}

function sleepMs(ms: number): void {
	if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Retry a fail-fast operation a few times. Scoped to fetch: its characteristic
 * failure on this machine is the concurrent-writer race over ref locks
 * ("cannot lock ref 'refs/remotes/origin/master': is at X but expected Y"),
 * where dozens of parallel sessions fetch the same repos — and the competing
 * fetch already wrote the correct refs, so a near-immediate retry trivially
 * succeeds. Everything else keeps fail-fast semantics: a retry that masks a
 * deterministic failure would only multiply its cost.
 */
export function withRetry<T>(
	fn: () => T | null,
	attempts = 3,
	delayMs = 750,
): T | null {
	for (let i = 0; i < attempts; i++) {
		const out = fn();
		if (out !== null) return out;
		if (i + 1 < attempts) sleepMs(delayMs);
	}
	return null;
}

interface BranchPr {
	open: boolean;
	/** Head oid + number of each closed/merged PR for this exact branch
	 * name. The number enables lazy pull-ref fetches when the head object
	 * was garbage-collected locally after branch deletion. */
	closedPrs: { oid: string; number: number }[];
}

/**
 * PR state for one branch, queried by name so unrelated PR history can never
 * crowd it out. null when gh is unavailable.
 */
function branchPr(repo: string, branch: string): BranchPr | null {
	try {
		const out = execFileSync(
			"gh",
			[
				"pr",
				"list",
				"--repo",
				repoSlug(repo),
				"--state",
				"all",
				"--head",
				branch,
				"--limit",
				"20",
				"--json",
				"headRefOid,state,number",
			],
			{ encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
		);
		const prs = JSON.parse(out) as {
		headRefOid: string;
		state: string;
		number: number;
		}[];
		return {
		open: prs.some((p) => p.state === "OPEN"),
		closedPrs: prs
		.filter((p) => p.state !== "OPEN")
		.map((p) => ({ oid: p.headRefOid, number: p.number })),
		};
	} catch {
		return null;
	}
}

function repoSlug(repo: string): string {
	const url = (tryGit(repo, ["remote", "get-url", "origin"]) ?? "").trim();
	const m = url.match(/[:/]([^/:]+\/[^/:]+)$/);
	return m ? m[1].replace(/\.git$/, "") : ".";
}

// ---------- fs helpers ----------

const HEAVY_DIRS = new Set([
	"node_modules",
	".venv",
	"venv",
	".next",
	"dev-dist",
	"dist",
	"target",
	"bin",
	"obj",
	".coverage",
	"coverage",
	"TestResults",
	"test-results",
	"playwright-report",
	"android-build",
	".vs",
]);

/** Build output is producer-owned only at configured project output roots:
 *  the Android Gradle project's root, app-module and buildSrc outputs, and
 *  the iOS downloader extension's explicit xcodebuild derived-data path.
 *  The bare name `build` is not evidence anywhere else — the website has
 *  its own ignored /build directory that can hold local files. */
const PRODUCER_BUILD_PATH_RE =
	/^(?:app-android\/(?:build|app\/build|buildSrc\/build)|app\/extensions\/AssetPackDownloader\/build)(?:\/|$)/;

function isRegenerableDirAtPath(name: string, path: string): boolean {
	return REGENERABLE_NAMES.has(name) || PRODUCER_BUILD_PATH_RE.test(path);
}

function newestTopLevelMtime(dir: string): number {
	let newest = 0;
	for (const e of readdirSync(dir, { withFileTypes: true })) {
		try {
			const m = statSync(join(dir, e.name)).mtimeMs;
			if (m > newest) newest = m;
		} catch {
			/* entry vanished */
		}
	}
	return newest;
}

/**
 * Newest mtime across the source tree — nested edits count too, so a
 * worktree someone is actively editing is never considered idle.
 * Regenerable output dirs (.venv, node_modules, build output) and .git are
 * skipped: their churn is the pruning target, not activity, and a huge one
 * must not consume the scan budget before real source is seen. The
 * top-level pass always completes first, so the basic signal survives any
 * budget cap. Budget exhaustion or an unreadable subtree returns "now" —
 * unknown activity must look recent, never old.
 */
export function deepestMtime(root: string, maxEntries = 20000): number {
	let newest = 0;
	try {
		for (const e of readdirSync(root, { withFileTypes: true })) {
			if (e.name === ".git") continue;
			try {
				const m = statSync(join(root, e.name)).mtimeMs;
				if (m > newest) newest = m;
			} catch {
				/* entry vanished */
			}
		}
	} catch {
		return Date.now(); // root unreadable — unknown, not idle
	}
	let seen = 0;
	const stack = [""];
	while (stack.length) {
		const rel = stack.pop() as string;
		let entries: Dirent[];
		try {
			entries = readdirSync(join(root, rel), { withFileTypes: true });
		} catch {
			return Date.now(); // unreadable subtree — unknown, not idle
		}
		for (const e of entries) {
			if (++seen > maxEntries) return Date.now(); // budget — unknown, not idle
			if (e.name === ".git") continue;
			if (e.isDirectory()) {
				const rp = rel ? `${rel}/${e.name}` : e.name;
				if (!isRegenerableDirAtPath(e.name, rp)) stack.push(rp);
				continue;
			}
			try {
				const m = statSync(join(root, rel, e.name)).mtimeMs;
				if (m > newest) newest = m;
			} catch {
				/* entry vanished */
			}
		}
	}
	return newest;
}

/**
 * Last-activity timestamp for a worktree: newest source-file mtime plus the
 * gitdir's HEAD and reflog (updated by checkouts/commits). The index is
 * deliberately excluded — `git status` refreshes it, so our own scan would
 * mark every worktree as active.
 */
function lastActivityMs(wtPath: string): number {
	let newest = deepestMtime(wtPath);
	const gitDir = tryGit(wtPath, ["rev-parse", "--git-dir"])?.trim();
	if (gitDir) {
		const gd = resolve(wtPath, gitDir);
		for (const f of ["HEAD", join("logs", "HEAD")]) {
			try {
				const m = statSync(join(gd, f)).mtimeMs;
				if (m > newest) newest = m;
			} catch {
				/* file missing */
			}
		}
	}
	return newest;
}

/**
 * Newest mtime inside a heavy artifact directory, scanned shallowly: entries
 * are stat'ed down to `maxDepth` levels but deeper directories are not
 * enumerated. The depth limit is what makes the scan complete at all — a
 * real node_modules holds hundreds of thousands of entries (next alone is
 * 9k+), so an unbounded walk can never finish inside a sane budget and the
 * directory would read as permanently fresh. Shallow mtimes still carry the
 * signal: installs and builds always write at these levels (package dirs and
 * .cache in node_modules, bin/<cfg>/<rid>/ outputs, .next build manifests,
 * .venv site-packages entries). Early-exits as soon as anything newer than
 * `freshCutoffMs` is seen. Budget exhaustion or an unreadable subtree
 * returns "now": unknown content must look fresh, never prunable.
 */
export function dirContentMtime(
	root: string,
	freshCutoffMs: number,
	maxEntries = 10000,
	maxDepth = 2,
): number {
	let newest = 0;
	let seen = 0;
	const stack: [string, number][] = [["", 0]];
	while (stack.length) {
		const [rel, depth] = stack.pop() as [string, number];
		let entries: Dirent[];
		try {
			entries = readdirSync(join(root, rel), { withFileTypes: true });
		} catch {
			return Date.now(); // unreadable — unknown, not idle
		}
		for (const e of entries) {
			if (++seen > maxEntries) return Date.now(); // budget — unknown, not idle
			const rp = rel ? `${rel}/${e.name}` : e.name;
			try {
				const m = statSync(join(root, rp)).mtimeMs;
				if (m > newest) newest = m;
				if (newest >= freshCutoffMs) return newest;
			} catch {
				/* entry vanished */
			}
			if (e.isDirectory() && depth < maxDepth) stack.push([rp, depth + 1]);
		}
	}
	return newest;
}

/** Directories with heavy names inside `root`, searched to `depth` levels.
 *  `rel` is the caller-owned recursion state: the repo-relative prefix of
 *  `root`, so path-scoped producer output (Gradle `build`) is recognized only
 *  at the project paths that own it. */
export function* heavyDirs(
	root: string,
	depth: number,
	rel = "",
): Generator<string> {
	if (depth < 0) return;
	let entries: Dirent[];
	try {
		entries = readdirSync(root, { withFileTypes: true });
	} catch {
		return;
	}
	for (const e of entries) {
		if (!e.isDirectory()) continue;
		const childRel = rel ? `${rel}/${e.name}` : e.name;
		const p = join(root, e.name);
		if (HEAVY_DIRS.has(e.name) || PRODUCER_BUILD_PATH_RE.test(childRel))
			yield p;
		else yield* heavyDirs(p, depth - 1, childRel);
	}
}

function rmrf(p: string): boolean {
	try {
		rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 500 });
		return !existsSync(p);
	} catch {
		return false;
	}
}

/**
 * Survivor verification for a partially deleted worktree, done at filesystem
 * level because a husk whose .git linkage git already ate can no longer be
 * inspected through git (commands resolve against whatever repository
 * contains the bucket dir instead). Returns the offending paths: files that
 * direct deletion would destroy without recovery — anything neither
 * recognizably regenerable nor a tracked path in the default branch. A
 * tracked survivor is recoverable because the pre-removal scan certified
 * the checkout clean seconds before deletion started. null when the walk
 * itself cannot answer (unreadable or over budget) — fails closed.
 */
export function nonRecoverableSurvivors(
	root: string,
	trackedPaths: ReadonlyMap<string, string> | null,
	maxEntries = 15000,
): string[] | null {
	const offenders: string[] = [];
	let seen = 0;
	const stack = [""];
	while (stack.length) {
		const rel = stack.pop() as string;
		let entries: Dirent[];
		try {
			entries = readdirSync(join(root, rel), { withFileTypes: true });
		} catch {
			return null;
		}
		for (const e of entries) {
			if (++seen > maxEntries) return null;
			if (e.name === ".git") continue; // linkage remnant, not content
			const rp = rel ? `${rel}/${e.name}` : e.name;
			if (e.isDirectory()) {
				// Wholly disposable output subtrees (node_modules, bin, obj)
				// are never descended: the prune pass already deletes them
				// wholesale without inspection, so enumerating one here only
				// burns the walk budget — a partial husk's node_modules
				// remnant alone exceeds it and fails the verification closed.
				if (!isRegenerableIgnored(`${rp}/`, root)) stack.push(rp);
				continue;
			}
			if (isRecoverableOutput(root, rp, trackedPaths)) continue;
			if (trackedPaths?.has(rp)) continue;
			offenders.push(rp);
			if (offenders.length >= 5) return offenders;
		}
	}
	return offenders;
}

/** True if `rel` (or anything under it) is tracked in the worktree — those
 *  dirs (e.g. devops/coverage) are content, not regenerable build output.
 *  Fails closed: an unreadable index counts as tracked. */
function isTracked(wtPath: string, absDir: string, relTo: string): boolean {
	const rel = absDir
		.slice(relTo.length + 1)
		.split(sep)
		.join("/");
	const out = tryGit(wtPath, ["ls-files", "--", rel]);
	return out === null || out.trim().length > 0;
}

/** True only when git itself ignores the directory — positive evidence it
 *  is regenerable output, not an untracked source dir that happens to be
 *  named `bin`/`dist`. Fails closed: an error counts as not ignored. */
export function isIgnoredDir(
	wtPath: string,
	absDir: string,
	relTo: string,
): boolean {
	const rel = absDir
		.slice(relTo.length + 1)
		.split(sep)
		.join("/");
	return tryGit(wtPath, ["check-ignore", "-q", "--", rel]) !== null;
}

/** Ignored names that are reproducible build/tool output, so deleting the
 *  worktree that contains them loses nothing. Anything else ignored
 *  (.env, dumps, notes) makes the worktree non-removable. */
const REGENERABLE_NAMES = new Set([
	...HEAVY_DIRS,
	".venv",
	"venv",
	"__pycache__",
	".pytest_cache",
	".mypy_cache",
	".ruff_cache",
	".turbo",
	".cache",
	".parcel-cache",
	".gradle",
	"htmlcov",
	".nyc_output",
	".hypothesis",
	".dart_tool",
	".swc",
	".playwright-report",
	"monocart-report",
	".output",
	".artifacts",
	"ExtensionPacks",
	"generated",
	"DerivedData",
	"xcuserdata",
]);
// Finder/Explorer metadata is disposable wherever it lands — including
// inside collapsed generated directories, where it never blocks the
// producer-output verification. The set and the trailing alternation in
// REGENERABLE_FILE_RE carry the same three names (codacy-gate requires a
// literal pattern, so they cannot share one source) — keep them in sync.
const OS_METADATA_SET = new Set(["thumbs.db", ".ds_store", "desktop.ini"]);
const REGENERABLE_FILE_RE =
	/\.(tsbuildinfo|py[co]|log|tmp|swp|swo|generated\.[^.]+)$|\.tanah_view\.(json|sqlite)(\.br|\.gz)?$|\.perushim_notes\.sqlite(\.gz)?$|(?:^|\/)(?:Thumbs\.db|\.DS_Store|desktop\.ini|next-env\.d\.ts)$/i;
const REGENERABLE_PATH_RE = /(?:^|\/)\.nuke\/temp(?:\/|$)/;

// Producer-owned generated outputs, verified by exact output path — never
// by shape or directory. A gitignore rule collapsing a directory says only
// that its entries match the ignore pattern, not who wrote them: a saved
// visual baseline next to generated fixture pdfs is ignored too, and a
// directory-level pattern would condemned it (Devin Review). Each rule
// scopes exactly what the producer writes:
//  - extract-tanach-text.mjs → web/bulletin/data/tanach-text.json only
//  - pdf_integration.rs cargo tests → the two fixture names, nothing else
//  - prepare_recitation_assets.py → pack zip named after its directory,
//    Manifest.json on iOS, and the catalog at its one packaging-gated path
//  - generate-warm-derived.mts → the compressed warm output in the db dir
const BULLETIN_FIXTURE_NAMES = new Set([
	"bereshit-aleph.pdf",
	"bamidbar-aleph-gimel.pdf",
]);

/** Exact child names a recognized generated directory may hold, or null
 *  when the directory is not producer-owned. */
function producerOutputNames(dir: string): Set<string> | null {
	if (dir === "web/bulletin/tests/fixtures") return BULLETIN_FIXTURE_NAMES;
	if (dir === "web/bulletin/data") return new Set(["tanach-text.json"]);
	const pack = dir.match(
		/^app\/BibleOnSite\/Platforms\/(?:Android|iOS)\/AssetPacks\/(recitation[-_]\d+)$/,
	);
	if (pack) return new Set([`${pack[1]}.zip`, "Manifest.json"]);
	return null;
}

/** Exact producer output file paths — the uncollapsed forms. */
const PRODUCER_FILE_RE =
	/^web\/bulletin\/data\/tanach-text\.json$|^web\/bulletin\/tests\/fixtures\/(?:bereshit-aleph|bamidbar-aleph-gimel)\.pdf$|^app\/BibleOnSite\/Platforms\/(?:Android|iOS)\/AssetPacks\/(recitation[-_]\d+)\/(?:\1\.zip|Manifest\.json)$|^app\/BibleOnSite\/Resources\/Raw\/recitation-catalog\.json$|^web\/bible-on-site\/src\/data\/db\/warm-derived\.generated\.json(?:\.br)?$/;
const website = "web/bible-on-site";
const BRANDING_DIR = "web/shared/branding";
const stagedDirs = new Set([
	`${website}/public/images/logos`,
	`${website}/public/fonts`,
	`${website}/src/lib/download/fonts`,
	// The admin panel stages the same canonical fonts — verified
	// byte-identical against web/shared/branding/fonts.
	"web/admin/public/fonts",
]);

// Staged brand assets are verified content-addressed, never by filename:
// a file is a proven staged copy when its bytes match any canonical source
// under web/shared/branding in the same tree. This keeps the script fully
// self-contained — the scheduled task runs a copy extracted to %TEMP%, so
// importing the staging manifest module would crash module resolution
// (observed in production: ERR_MODULE_NOT_FOUND killed the daily run).
// Content addressing is also strictly more correct than a destination
// manifest: branch drift, renames and older revisions all verify as long
// as the bytes exist in the tree, while anything hand-created never does.

/** git blob id (sha1 of "blob <len>\0" + content) for raw file bytes. */
function blobId(buf: Buffer): string {
	return createHash("sha1")
		.update(`blob ${buf.length}\0`)
		.update(buf)
		.digest("hex");
}

// size → blob ids of every file under the tree's branding dir. Deliberately
// uncached: the scan must never verify bytes against a tree state that has
// since changed, and the walk is a few small files — correctness first.
function brandingIndex(root: string): Map<number, Set<string>> {
	const idx = new Map<number, Set<string>>();
	// Only committed content is evidence: building the index from the
	// working tree would let an ignored file inside branding (a local .env,
	// a scratch note) verify its own bytes as canonical. ls-tree reads the
	// worktree's recorded commit, so anything untracked is invisible here.
	// Failure yields an empty index — nothing verifies, fail-closed.
	const out = tryGit(root, [
		"ls-tree",
		"-r",
		"-l",
		"-z",
		"HEAD",
		"--",
		BRANDING_DIR,
	]);
	if (!out) return idx;
	// -z records: "<mode> blob <sha> <size>	<path>" — size is space-padded,
	// so parse with whitespace splitting rather than a fixed-width regex.
	for (const rec of out.split("\u0000")) {
		const tab = rec.indexOf("	");
		const meta = rec.slice(0, tab).trim().split(/\s+/);
		if (meta[1] !== "blob" || meta.length < 4) continue;
		const size = Number(meta[3]);
		if (!meta[2] || Number.isNaN(size)) continue;
		const set = idx.get(size) ?? new Set<string>();
		set.add(meta[2]);
		idx.set(size, set);
	}
	return idx;
}

const brandingBlobSetCache = new WeakMap<
	ReadonlyMap<string, string>,
	Set<string>
>();
function trackedBrandingBlobs(
	tracked: ReadonlyMap<string, string>,
): Set<string> {
	let set = brandingBlobSetCache.get(tracked);
	if (!set) {
		set = new Set();
		for (const [p, sha] of tracked)
			if (p.startsWith(`${BRANDING_DIR}/`)) set.add(sha);
		brandingBlobSetCache.set(tracked, set);
	}
	return set;
}

// Git collapses ignored brand directories into a single !! entry. Verify
// the actual bytes, so edits and hand-created files always block deletion.
function matchesStagedAsset(root: string, path: string): boolean {
	try {
		const target = join(root, path);
		const st = lstatSync(target);
		if (!st.isFile()) return false;
		const ids = brandingIndex(root).get(st.size);
		if (!ids) return false;
		return ids.has(blobId(readFileSync(target)));
	} catch {
		return false;
	}
}

// Git may already have unlinked the source of a staged file. A partial
// checkout can still prove that its exact bytes are in the recorded tree.
// A staged copy alone never counts as the required tracked remnant.
function isRecoverableOutput(
	root: string,
	path: string,
	tracked: ReadonlyMap<string, string> | null,
): boolean {
	if (isRegenerableIgnored(path, root)) return true;
	if (!tracked) return false;
	// A staged copy whose exact bytes are any branding blob in the tracked
	// tree is recoverable even when git already unlinked the working-tree
	// sources — the tree outlives the checkout.
	try {
		const target = join(root, path);
		if (!lstatSync(target).isFile()) return false;
		return trackedBrandingBlobs(tracked).has(blobId(readFileSync(target)));
	} catch {
		return false;
	}
}

/**
 * The app's api-config override is written by the repo's own build targets
 * (app/devops/Build.Run.cs WriteApiConfigFile, the smoke/e2e stubs in
 * Build.Compile.cs) with exactly these values — so a file carrying one of
 * them is literally generator output the build recreates on demand:
 *   ""                              — non-prod default
 *   "https://api.xn--febl3a.com"    — ProdApiUrl
 *   "http://127.0.0.1:1"            — offline-startup stub
 * Anything else is a hand-written override: shape-validation cannot prove
 * it free of credentials (tokens hide in paths and query strings, not just
 * userinfo) or notes, so it keeps blocking. The file must be a regular
 * file too — a symlink's target may match while the link itself is the
 * unrecoverable information.
 */
function isTrivialApiConfig(root: string, path: string): boolean {
	if (path !== "app/BibleOnSite/Resources/Raw/api-config.txt") return false;
	try {
		const target = join(root, path);
		if (!lstatSync(target).isFile()) return false;
		// Trimming permits one ordinary trailing line ending; an embedded
		// CR or LF can never exact-match, so multiline content stays blocking.
		const content = readFileSync(target, "utf8").trim();
		return (
			content === "" ||
			content === "https://api.xn--febl3a.com" ||
			content === "http://127.0.0.1:1"
		);
	} catch {
		return false;
	}
}

/** Porcelain `--ignored` path → true when it is provably regenerable. */
export function isRegenerableIgnored(
	ignoredPath: string,
	root?: string,
): boolean {
	const p = ignoredPath.replace(/^"|"$/g, "").replace(/\/+$/, "");
	// A real venv marker at a conventional .venv/venv path outranks the cheap
	// name rule: once the directory is positively a Python environment, its
	// contents must prove producer ownership rather than rely on the name.
	// The probe is restricted to those names here so node_modules-scale scans
	// still avoid the filesystem entirely; custom-named environments reach the
	// same proof below precisely because no cheap name rule matches them.
	if (root && p.split("/").some((s) => s === ".venv" || s === "venv")) {
		const venvRel = findVenvRoot(root, p);
		if (venvRel !== null) return validateVenvCached(root, venvRel);
	}
	// Pure string work first: the name/shape rules need no filesystem at all,
	// and inside a proven checkout they are authoritative — node_modules-scale
	// scans must never pay a per-file lstat. The staged-dir guard inside the
	// name check keeps brand content on the verification path, and no
	// producer output path sits under a regenerable name by design.
	if (isRegenerableByNameOrPath(p)) return true;
	// Custom-named venv proof next: the marker check is memoized, and a venv
	// never overlaps the staged/producer paths below.
	if (root && isInsideVenv(root, p)) return true;
	if (root) {
		try {
			// Content-addressed positive: any file whose bytes are canonical
			// branding content is a proven staged copy wherever it sits —
			// favicon.ico, the touch icon and the manifest destinations alike.
			if (matchesStagedAsset(root, p)) return true;
			if (isTrivialApiConfig(root, p)) return true;
			// Git collapses fully ignored directories into one entry; every
			// direct child must verify as staged content. Nested subdirs are
			// not files, fail the check and keep the worktree — fail-closed.
			if (stagedDirs.has(p)) {
				const dir = join(root, p);
				return (
					lstatSync(dir).isDirectory() &&
					readdirSync(dir).every((name) =>
						matchesStagedAsset(root, `${p}/${name}`),
					)
				);
			}
			// Producer-owned generated directories: the ignore collapse says
			// nothing about who wrote the entries, so every direct child must
			// be a file the producer itself owns — a saved baseline or any
			// other hand-placed file fails the whole directory closed.
			const outputs = producerOutputNames(p);
			if (outputs) {
				const dir = join(root, p);
				return (
					lstatSync(dir).isDirectory() &&
					readdirSync(dir).every(
						(name) =>
							(outputs.has(name) ||
								OS_METADATA_SET.has(name.toLowerCase())) &&
							lstatSync(join(dir, name)).isFile(),
					)
				);
			}
		} catch {
			// unreadable — fall through to the negative guard, fail-closed
		}
	}
	return false;
}

/** Content-proof venv recognition. `pyvenv.cfg` only locates a candidate
 *  root; it does not prove who wrote the root's contents. A valid candidate
 *  is bounded-scanned once, package ownership is read from dist-info RECORD
 *  metadata, RECORD-listed payloads must still hash-match, and only the
 *  virtualenv constructor's narrow baseline plus generated bytecode caches
 *  are accepted without a RECORD entry. Unknown files — including a local
 *  `.env` saved inside the environment — keep the whole checkout blocking. */
interface VenvScanEntry {
	rel: string;
	abs: string;
	file: boolean;
	symlink: boolean;
}

interface VenvRecordEntry {
	sha256: string | null;
	size: number | null;
	record: boolean;
}

const VENV_SCAN_ENTRY_LIMIT = 100_000;
const VENV_LAUNCHER_RE =
	/^(?:activate(?:\.(?:bat|csh|fish|nu|ps1))?|activate_this\.py|deactivate\.bat|pydoc\.bat|python(?:\d+(?:\.\d+)?)?(?:w)?(?:\.exe)?|python\d+(?:\.\d+)?\.dll|pip(?:\d+(?:\.\d+)?)?(?:\.exe)?|easy_install(?:-\d+(?:\.\d+)?)?(?:\.exe)?)$/;

function scanVenvEntries(
	root: string,
	venvRel: string,
): VenvScanEntry[] | null {
	const base = join(root, ...venvRel.split("/"));
	const out: VenvScanEntry[] = [];
	const stack = [""];
	let seen = 0;
	while (stack.length) {
		const rel = stack.pop() as string;
		let entries: Dirent[];
		try {
			entries = readdirSync(join(base, rel), { withFileTypes: true });
		} catch {
			return null;
		}
		for (const e of entries) {
			if (++seen > VENV_SCAN_ENTRY_LIMIT) return null;
			const rp = rel ? `${rel}/${e.name}` : e.name;
			if (e.isDirectory()) {
				stack.push(rp);
				continue;
			}
			out.push({
				rel: rp,
				abs: join(base, rp),
				file: e.isFile(),
				symlink: e.isSymbolicLink(),
			});
		}
	}
	return out;
}

function isDistInfoRecordPath(rel: string): boolean {
	const parts = rel.toLowerCase().split("/");
	return (
		parts.at(-1) === "record" && parts.at(-2)?.endsWith(".dist-info") === true
	);
}

/** `Lib/site-packages/pkg.dist-info/RECORD` → `Lib/site-packages`; null when
 *  the file is not the direct RECORD of a top-level dist-info directory. */
function venvRecordSitePath(rel: string): string | null {
	if (!isDistInfoRecordPath(rel)) return null;
	const parts = rel.split("/");
	const site = parts.findIndex((p) => p.toLowerCase() === "site-packages");
	if (site < 0 || parts.length !== site + 3) return null;
	return parts.slice(0, site + 1).join("/");
}

function parseRecordCsvLine(line: string): string[] | null {
	const fields: string[] = [];
	let field = "";
	let inQuotes = false;
	for (let i = 0; i < line.length; i++) {
		const ch = line[i];
		if (inQuotes) {
			if (ch !== '"') {
				field += ch;
				continue;
			}
			if (line[i + 1] === '"') {
				field += '"';
				i++;
			} else {
				inQuotes = false;
			}
			continue;
		}
		if (ch === ",") {
			fields.push(field);
			field = "";
			continue;
		}
		if (ch === '"') {
			if (field !== "") return null;
			inQuotes = true;
			continue;
		}
		field += ch;
	}
	if (inQuotes) return null;
	fields.push(field);
	return fields;
}

/** Normalize a RECORD payload path against the site-packages directory that
 *  declared it. Entries may deliberately cross into Scripts/bin through
 *  `..`, but absolute paths, backslashes and escapes above the venv root are
 *  never producer-owned evidence. */
function normalizeVenvRecordPath(sitePath: string, raw: string): string | null {
	if (
		raw === "" ||
		raw.includes("\\") ||
		raw.startsWith("/") ||
		/^[a-z]:[\\/]/i.test(raw)
	)
		return null;
	const parts = sitePath.split("/");
	for (const segment of raw.split("/")) {
		if (segment === "" || segment === ".") continue;
		if (segment === "..") {
			if (parts.length === 0) return null;
			parts.pop();
		} else {
			parts.push(segment);
		}
	}
	return parts.length === 0 ? null : parts.join("/");
}

function parseVenvRecord(
	abs: string,
	sitePath: string,
): Map<string, VenvRecordEntry> | null {
	let text: string;
	try {
		text = readFileSync(abs, "utf8");
	} catch {
		return null;
	}
	const entries = new Map<string, VenvRecordEntry>();
	for (const line of text.split(/\r?\n/)) {
		if (line === "") continue;
		const fields = parseRecordCsvLine(line);
		if (fields === null || fields.length === 0) return null;
		const rel = normalizeVenvRecordPath(sitePath, fields[0]);
		if (rel === null) return null;
		const hash = /^sha256=([A-Za-z0-9_-]+)=*$/.exec(fields[1] ?? "");
		const sizeText = fields[2] ?? "";
		const size = sizeText === "" ? null : Number(sizeText);
		if (size !== null && (!Number.isInteger(size) || size < 0)) return null;
		entries.set(rel, {
			sha256: hash?.[1] ?? null,
			size,
			record: isDistInfoRecordPath(rel),
		});
	}
	return entries;
}

function fileSha256Base64Url(path: string): string {
	const fd = openSync(path, "r");
	try {
		const hash = createHash("sha256");
		const buffer = Buffer.allocUnsafe(1024 * 1024);
		let bytes = 0;
		while ((bytes = readSync(fd, buffer, 0, buffer.length, null)) > 0)
			hash.update(buffer.subarray(0, bytes));
		return hash.digest("base64url").replace(/=+$/, "");
	} finally {
		closeSync(fd);
	}
}

function smallFileContentEquals(path: string, expected: string): boolean {
	try {
		return (
			lstatSync(path).size === Buffer.byteLength(expected) &&
			readFileSync(path, "utf8") === expected
		);
	} catch {
		return false;
	}
}

function isVenvBaseOutput(entry: VenvScanEntry): boolean {
	const rel = entry.rel.toLowerCase();
	if (rel === "pyvenv.cfg") return entry.file;
	// uv and CPython root metadata have fixed producer content; exact
	// verification keeps a hand-edited lookalike from riding the baseline.
	if (rel === ".gitignore") {
		const cpythonIgnore =
			"# Created by venv; see https://docs.python.org/3/library/venv.html\n*\n";
		return (
			entry.file &&
			(smallFileContentEquals(entry.abs, "*") ||
				smallFileContentEquals(entry.abs, cpythonIgnore) ||
				smallFileContentEquals(
					entry.abs,
					cpythonIgnore.replace(/\n/g, "\r\n"),
				))
		);
	}
	if (rel === "cachedir.tag")
		return (
			entry.file &&
			smallFileContentEquals(
				entry.abs,
				"Signature: 8a477f597d28d172789f06886806bc55",
			)
		);
	// uv uses an empty root lock file while mutating the environment.
	if (rel === ".lock") {
		try {
			return entry.file && lstatSync(entry.abs).size === 0;
		} catch {
			return false;
		}
	}
	// CPython on POSIX links lib64 to lib. A regular file of that name is not
	// constructor output and stays blocking.
	if (rel === "lib64") return entry.symlink;
	const parts = rel.split("/");
	if (
		parts.length === 2 &&
		(parts[0] === "scripts" || parts[0] === "bin") &&
		VENV_LAUNCHER_RE.test(parts[1])
	)
		return true;
	const file = parts.at(-1);
	return (
		parts.at(-2) === "site-packages" &&
		(file === "_virtualenv.pth" || file === "_virtualenv.py") &&
		entry.file
	);
}

function isVenvBytecodeCache(rel: string): boolean {
	const parts = rel.toLowerCase().split("/");
	const cache = parts.findIndex((p) => p === "__pycache__");
	return (
		parts.includes("site-packages") &&
		cache === parts.length - 2 &&
		/\.py[co]$/.test(parts.at(-1) ?? "")
	);
}

function isProducedVenvEntry(
	entry: VenvScanEntry,
	owned: ReadonlyMap<string, VenvRecordEntry>,
): boolean {
	if (!entry.file && !entry.symlink) return false;
	if (isVenvBaseOutput(entry)) return true;
	// Bytecode caches are written after installation and therefore absent
	// from RECORD; outside site-packages they are not venv producer output.
	if (entry.file && isVenvBytecodeCache(entry.rel)) return true;
	const meta = owned.get(entry.rel);
	if (!meta || !entry.file) return false;
	// RECORD is self-describing metadata and intentionally carries no hash of
	// itself. Every other payload must remain byte-identical to the install.
	if (meta.record) return true;
	if (meta.sha256 === null) return false;
	try {
		const st = lstatSync(entry.abs);
		if (!st.isFile()) return false;
		if (meta.size !== null && st.size !== meta.size) return false;
		return fileSha256Base64Url(entry.abs) === meta.sha256;
	} catch {
		return false;
	}
}

function validateVenvRootUncached(root: string, venvRel: string): boolean {
	const entries = scanVenvEntries(root, venvRel);
	if (entries === null) return false;
	const owned = new Map<string, VenvRecordEntry>();
	for (const entry of entries) {
		const sitePath = venvRecordSitePath(entry.rel);
		if (sitePath === null) continue;
		if (!entry.file) return false;
		const parsed = parseVenvRecord(entry.abs, sitePath);
		if (parsed === null) return false;
		for (const [path, meta] of parsed) owned.set(path, meta);
	}
	return entries.every((entry) => isProducedVenvEntry(entry, owned));
}

// venv proofs memoized per process: a scan classifies tens of thousands of
// entries under the same few roots, and revalidating every ancestor prefix
// per file is what made real venvs cost minutes. Negative results cache too.
// Scan processes are one-shot, so mid-scan mutation is not a correctness
// scenario; the content validation itself remains fail-closed.
const venvRootProofs = new Set<string>();
const venvRootNegative = new Set<string>();
const venvRootValidation = new Map<string, boolean>();

function findVenvRoot(root: string, p: string): string | null {
	const segments = p.split("/");
	for (let i = 1; i <= segments.length; i++) {
		const rel = segments.slice(0, i).join("/");
		const key = `${root}\0${rel}`;
		if (venvRootProofs.has(key)) return rel;
		if (venvRootNegative.has(key)) continue;
		let isVenv = false;
		try {
			isVenv = lstatSync(
				join(root, ...segments.slice(0, i), "pyvenv.cfg"),
			).isFile();
		} catch {
			// missing or unreadable — keep walking up
		}
		(isVenv ? venvRootProofs : venvRootNegative).add(key);
		if (isVenv) return rel;
	}
	return null;
}

function validateVenvCached(root: string, venvRel: string): boolean {
	const key = `${root}\0${venvRel}`;
	let valid = venvRootValidation.get(key);
	if (valid === undefined) {
		valid = validateVenvRootUncached(root, venvRel);
		venvRootValidation.set(key, valid);
	}
	return valid;
}

function isInsideVenv(root: string, p: string): boolean {
	const venvRel = findVenvRoot(root, p);
	return venvRel !== null && validateVenvCached(root, venvRel);
}

/** Name/shape-only regenerable check. This is heuristic evidence: useful
 *  inside an already-proven checkout, never proof that an unregistered
 *  directory was one. */
function isRegenerableByNameOrPath(ignoredPath: string): boolean {
	const p = ignoredPath.replace(/^"|"$/g, "").replace(/\/+$/, "");
	if (PRODUCER_FILE_RE.test(p)) return true;
	// Other cleanup rules (e.g. *.log) must never authorize extra brand files.
	for (const dir of stagedDirs)
		if (p === dir || p.startsWith(`${dir}/`)) return false;
	return (
		p.split("/").some((s) => REGENERABLE_NAMES.has(s)) ||
		PRODUCER_BUILD_PATH_RE.test(p) ||
		REGENERABLE_FILE_RE.test(p) ||
		REGENERABLE_PATH_RE.test(p)
	);
}

/** Split `git status --porcelain --ignored` output into tracked changes and
 *  ignored paths (`!!` entries, prefix stripped). */
export function splitStatus(porcelain: string): {
	changes: string[];
	ignored: string[];
} {
	const changes: string[] = [];
	const ignored: string[] = [];
	for (const l of porcelain.split("\n").filter(Boolean)) {
		if (l.startsWith("!!")) ignored.push(l.slice(3));
		else changes.push(l);
	}
	return { changes, ignored };
}

/** repo-relative path → blob sha for every file in `ref`'s tree; null on
 *  failure (shallow or missing ref). */
export function trackedFiles(
	repo: string,
	ref: string,
): Map<string, string> | null {
	const out = tryGit(repo, ["ls-tree", "-r", "-z", ref]);
	if (out === null) return null;
	const m = new Map<string, string>();
	for (const rec of out.split("\0")) {
		const t = rec.indexOf("\t");
		if (t < 0) continue;
		m.set(rec.slice(t + 1), rec.slice(rec.lastIndexOf(" ", t) + 1, t));
	}
	return m;
}

/** Hash files in argument batches. `--stdin-paths` is not safe here: its
 *  line-oriented encoding cannot represent every valid filename, and an
 *  unreadable middle entry can desynchronize the output. Arguments preserve
 *  filenames exactly, while the batching keeps the command-line below the
 *  Windows process limit. Any failure returns null (fail closed). */
function hashFiles(repo: string, paths: string[]): string[] | null {
	const hashes: string[] = [];
	let batch: string[] = [];
	let batchChars = 0;
	const flush = (): boolean => {
		if (batch.length === 0) return true;
		const out = tryGit(repo, ["hash-object", "--", ...batch]);
		if (out === null) return false;
		const lines = out
			.split("\n")
			.map((s) => s.trim())
			.filter(Boolean);
		if (lines.length !== batch.length) return false;
		hashes.push(...lines);
		batch = [];
		batchChars = 0;
		return true;
	};
	for (const path of paths) {
		const cost = path.length + 3; // quoting/separators
		if (
			batch.length > 0 &&
			(batch.length >= 200 || batchChars + cost > 24000) &&
			!flush()
		)
			return null;
		batch.push(path);
		batchChars += cost;
	}
	return flush() ? hashes : null;
}

/** The default branch resolved once, in the repository's own context, to a
 *  commit id — or null when no verified default-branch ref exists. A bare
 *  ref name would resolve per-worktree downstream, and `HEAD` there means
 *  the candidate's own tip: `merge-base --is-ancestor HEAD HEAD` is always
 *  true, so a substituted HEAD would authorize deleting unmerged detached
 *  worktrees. Unknown means unknown: every destructive decision that needs
 *  the default branch fails closed instead. */
export function repositoryDefaultRef(repo: string): string | null {
	const symbolic = tryGit(repo, [
		"symbolic-ref",
		"-q",
		"--short",
		"refs/remotes/origin/HEAD",
	])?.trim();
	for (const ref of [
		...(symbolic ? [symbolic] : []),
		"origin/master",
		"master",
	]) {
		const sha = tryGit(repo, [
			"rev-parse",
			"--verify",
			`${ref}^{commit}`,
		])?.trim();
		if (sha) return sha;
	}
	return null;
}

// Scanning history is the expensive part of remnant proof, so cache the
// path/blob index per repository/ref for all sibling debris dirs in one
// scan. `log --raw -z` is exact on every Git version: NUL-terminated
// records pair each entry header with its verbatim path, so even a name
// carrying a newline indexes at its true path — newline-delimited object
// listings truncate those names, and a truncated name is not proof the
// bytes ever lived at the shorter one (Devin Review). Rename detection
// stays off, so a rename reports as delete+add and the blob indexes at
// its new path, and every introduction is listed per path — identical
// blobs at several paths all index, no object-name deduplication gap.
// Merges are not diffed: bytes appearing only inside a merge resolution
// itself stay unprovable, failing closed. Signature display is forced
// off: with log.showSignature=true the operator's config would write
// gpg verification text ahead of a signed commit's first entry, and
// that entry would never index (Devin Review).
const recoverableHistoryCache = new Map<
	string,
	Map<string, Set<string>> | null
>();

function addHistoryEntry(
	blobs: Map<string, Set<string>>,
	sha: string,
	path: string,
): void {
	if (!/^[0-9a-f]{40,64}$/.test(sha) || path === "") return;
	const atPath = blobs.get(path) ?? new Set<string>();
	atPath.add(sha);
	blobs.set(path, atPath);
}

/** Parse `git log --raw -z` output: records alternate an entry header
 *  `:<oldmode> <newmode> <oldsha> <newsha> <status>` with the entry's
 *  verbatim path. Any entry whose new side is a real object id introduced
 *  those bytes at that path — additions, modifications and type changes
 *  alike — while deletions carry the null id and introduce nothing. The
 *  pairing is positional: a path may itself start with `:` or contain
 *  spaces, so the record following a header is always its path. */
export function parseHistoryRaw(out: string): Map<string, Set<string>> {
	const blobs = new Map<string, Set<string>>();
	const records = out.split("\0");
	for (let i = 0; i + 1 < records.length; i++) {
		const header = records[i];
		if (!header.startsWith(":")) continue;
		const fields = header.split(" ");
		if (fields.length !== 5) continue;
		if (!/^0+$/.test(fields[3])) addHistoryEntry(blobs, fields[3], records[i + 1]);
		i++; // the next record is this entry's path, whatever it contains
	}
	return blobs;
}

function recoverableHistoryBlobs(
	repo: string,
	ref: string,
): Map<string, Set<string>> | null {
	const key = `${resolve(repo)}\0${ref}`;
	if (recoverableHistoryCache.has(key))
		return recoverableHistoryCache.get(key) ?? null;
	const out = tryGit(repo, [
		"-c",
		"diff.renames=off",
		"log",
		"--root",
		"--format=",
		"--no-show-signature",
		"--no-abbrev",
		"--diff-merges=off",
		"--raw",
		"-z",
		ref,
	]);
	const blobs = out === null ? null : parseHistoryRaw(out);
	recoverableHistoryCache.set(key, blobs);
	return blobs;
}

function hasTrackedDescendant(
	tracked: ReadonlyMap<string, string>,
	dir: string,
): boolean {
	if (tracked.has(dir)) return true;
	const prefix = `${dir}/`;
	for (const path of tracked.keys()) if (path.startsWith(prefix)) return true;
	return false;
}

/** Exact producer/staging directories whose direct contents have already
 *  been verified file by file. Only those may be skipped: generic names such
 *  as `coverage` or `node_modules` can contain tracked source or nested
 *  repositories, so the remnant walk must descend into them. */
function verifiedOutputDirEvidence(
	root: string,
	path: string,
	tracked: ReadonlyMap<string, string>,
): "evidence" | "empty" | null {
	if (!stagedDirs.has(path) && producerOutputNames(path) === null) return null;
	if (hasTrackedDescendant(tracked, path)) return null;
	if (!isRegenerableIgnored(`${path}/`, root)) return null;
	try {
		return readdirSync(join(root, path)).length > 0 ? "evidence" : "empty";
	} catch {
		return null;
	}
}

/** Output evidence for the debris proof. `verified` means the exact path or
 *  bytes establish regenerability without relying on a loose suffix/name;
 *  `heuristic` means the repository treats it as disposable inside a proven
 *  checkout but it cannot establish checkout provenance by itself. The byte
 *  comparison runs only for files no name rule already classifies: a
 *  heuristic match needs no upgrade (provenance comes from tracked files or
 *  the gitlink, never from output), and reading every node_modules remnant
 *  file whole is what made real husks cost minutes. Files inside staging
 *  dirs are deliberately not name-classified, so they still reach the byte
 *  check that proves them. */
function debrisOutputEvidence(
	root: string,
	path: string,
	tracked: ReadonlyMap<string, string>,
): "verified" | "heuristic" | null {
	if (isTrivialApiConfig(root, path) || PRODUCER_FILE_RE.test(path))
		return "verified";
	if (isRegenerableByNameOrPath(path)) return "heuristic";
	if (isInsideVenv(root, path)) return "heuristic";
	try {
		const target = join(root, path);
		if (
			lstatSync(target).isFile() &&
			trackedBrandingBlobs(tracked).has(blobId(readFileSync(target)))
		)
			return "verified";
	} catch {
		// Unreadable files fall through to the conservative negative result.
	}
	return null;
}

const pathKey = (path: string) =>
	resolve(path).replace(/\\/g, "/").toLowerCase();

function worktreeAdminDir(repo: string): string | null {
	const common = tryGit(repo, ["rev-parse", "--git-common-dir"]);
	if (common === null) return null;
	return join(resolve(repo, common.trim()), "worktrees");
}

/** Admin entry keys present before a prune. The sweep must compare against
 *  this snapshot, not post-prune state: pruning an unlocked moved worktree in
 *  the same run must not convert its still-valid checkout into debris. null
 *  means the admin area could not be enumerated, which fails closed. */
function worktreeAdminEntries(repo: string): Set<string> | null {
	const admin = worktreeAdminDir(repo);
	if (admin === null) return null;
	if (!existsSync(admin)) return new Set();
	try {
		return new Set(
			readdirSync(admin, { withFileTypes: true }).map((e) =>
				pathKey(join(admin, e.name)),
			),
		);
	} catch {
		return null;
	}
}

interface GitlinkAdminTarget {
	path: string;
	key: string;
}

function gitlinkAdminTarget(
	repo: string,
	child: string,
): GitlinkAdminTarget | null {
	const marker = join(child, ".git");
	try {
		if (!lstatSync(marker).isFile()) return null;
		const m = /^gitdir:\s*(.+)\s*$/m.exec(readFileSync(marker, "utf8"));
		if (!m) return null;
		const admin = worktreeAdminDir(repo);
		if (admin === null) return null;
		const path = resolve(child, m[1].trim());
		const key = pathKey(path);
		const adminKey = pathKey(admin);
		if (key === adminKey || !key.startsWith(`${adminKey}/`)) return null;
		return { path, key };
	} catch {
		return null;
	}
}

function adminTargetLive(
	target: GitlinkAdminTarget,
	protectedAdminEntries?: ReadonlySet<string>,
): boolean {
	return (
		protectedAdminEntries?.has(target.key) === true || existsSync(target.path)
	);
}

/**
 * A `.git` *file* at a debris dir's root is remnant evidence only when its
 * gitdir target points inside our own worktree admin area AND that admin
 * entry is gone (or was not live when the pre-prune snapshot was taken). A
 * target that still resolves to an admin entry is a moved or registered
 * worktree — especially a locked one — and must be preserved for repair.
 * Anything else (a `.git` directory, a file pointing elsewhere, an
 * unreadable marker) is foreign and must keep blocking.
 */
export function ownGitlinkRemnant(
	repo: string,
	child: string,
	protectedAdminEntries?: ReadonlySet<string>,
): boolean {
	const target = gitlinkAdminTarget(repo, child);
	return (
		target !== null && !adminTargetLive(target, protectedAdminEntries)
	);
}

interface CheckoutRemnantOptions {
	/** Default-branch ref whose current tree `tracked` came from; history of
	 *  this ref is the recoverability boundary. */
	ref?: string;
	/** Admin entries that existed before worktree pruning. */
	protectedAdminEntries?: ReadonlySet<string>;
}

/**
 * True when `root` is provably a checkout remnant. Every non-output file
 * must carry bytes the default branch's history recorded at that exact
 * repo-relative path; files renamed or deleted in master since the
 * checkout, and older versions of still-tracked files, are permanently
 * recoverable, while anything never committed keeps the directory. A blob
 * matching only at some other path is not proof — copying bytes is a user
 * action, not checkout residue. Heuristic output names (.log, node_modules
 * content, caches) require independent provenance — a verified tracked file
 * or our own dangling gitlink — because a loose suffix alone cannot turn an
 * unrelated diagnostics folder into checkout debris. Verified producer
 * output and byte-verified staged assets are lossless even without that
 * provenance. Foreign or live `.git` markers and verification failures all
 * fail closed.
 */
export function isCheckoutRemnant(
	repo: string,
	root: string,
	tracked: ReadonlyMap<string, string>,
	maxEntries = 12000,
	options: CheckoutRemnantOptions = {},
): boolean {
	const candidates: {
		rel: string;
		abs: string;
		expected?: string;
	}[] = [];
	const stack = [""];
	let seen = 0;
	let rootGitlink = false;
	let verifiedOutput = false;
	let heuristicOutput = false;
	while (stack.length) {
		const rel = stack.pop() as string;
		let entries: Dirent[];
		try {
			entries = readdirSync(join(root, rel), { withFileTypes: true });
		} catch {
			return false;
		}
		for (const e of entries) {
			if (++seen > maxEntries) return false;
			if (e.name === ".git") {
				if (rel === "") {
					const target = gitlinkAdminTarget(repo, root);
					if (target && !adminTargetLive(target, options.protectedAdminEntries)) {
						rootGitlink = true;
						continue;
					}
				}
				// Anything nested or foreign means live worktree / foreign repo.
				return false;
			}
			const rp = rel ? `${rel}/${e.name}` : e.name;
			if (e.isDirectory()) {
				const outputDir = verifiedOutputDirEvidence(root, rp, tracked);
				if (outputDir !== null) {
					if (outputDir === "evidence") verifiedOutput = true;
					continue;
				}
				// Generic output names are never a skip shortcut here. A
				// `coverage` directory can be tracked tooling source, and any
				// skipped subtree could hide a nested repository.
				stack.push(rp);
				continue;
			}
			if (!e.isFile()) return false; // links/sockets are not hashable content
			const expected = tracked.get(rp);
			if (expected !== undefined) {
				candidates.push({ rel: rp, abs: join(root, rp), expected });
				continue;
			}
			const output = debrisOutputEvidence(root, rp, tracked);
			if (output === "verified") verifiedOutput = true;
			else if (output === "heuristic") heuristicOutput = true;
			else candidates.push({ rel: rp, abs: join(root, rp) });
		}
	}

	let trackedProvenance = false;
	let recoverableFiles = 0;
	if (candidates.length > 0) {
		const hashes = hashFiles(
			repo,
			candidates.map((c) => c.abs),
		);
		if (hashes === null || hashes.length !== candidates.length) return false;
		const unresolved: number[] = [];
		for (let i = 0; i < candidates.length; i++) {
			if (candidates[i].expected === hashes[i]) {
				trackedProvenance = true;
				recoverableFiles++;
			} else {
				unresolved.push(i);
			}
		}
		if (unresolved.length > 0) {
			const ref = options.ref ?? repositoryDefaultRef(repo);
			// Without a verified default branch there is no recoverability
			// boundary at all — unresolved bytes stay unproven.
			const history =
				ref === null ? null : recoverableHistoryBlobs(repo, ref);
			if (history === null) return false;
			for (const i of unresolved) {
				// The exact repo-relative path must have carried these bytes in
				// default-branch history. Matching some unrelated blob is not
				// enough: a copied or coincidentally identical user file is not
				// checkout evidence, and conservative failure is correct when
				// Git's object-name deduplication cannot prove the path.
				if (!history.get(candidates[i].rel)?.has(hashes[i])) return false;
				recoverableFiles++;
				trackedProvenance = true;
			}
		}
	}

	// Loose name/suffix matches are disposable only after independent
	// checkout provenance. Verified producer/staged output does not need it,
	// but it also cannot launder unrelated saved logs into the sweep.
	if (heuristicOutput && !rootGitlink && !trackedProvenance) return false;
	return (
		rootGitlink || trackedProvenance || verifiedOutput || recoverableFiles > 0
	);
}

// ---------- CLI ----------

export interface Cli {
	repos: string[];
	yes: boolean;
	debrisDays: number;
	idleDays: number;
	heavyIdleDays: number;
	heavy: boolean;
	keepNames: Set<string>;
	log?: string;
}

/** Days argument must be a finite non-negative number — NaN would silently
 *  turn every age check into "threshold passed". */
export function parseDays(raw: string, flag: string): number {
	const n = Number(raw);
	if (raw.trim() === "" || !Number.isFinite(n) || n < 0)
		throw new Error(`${flag} expects a number, got "${raw}"`);
	return n;
}

function parseCli(args: string[]): Cli {
	const cli: Cli = {
		repos: [],
		yes: false,
		debrisDays: 2,
		idleDays: 14,
		heavyIdleDays: 3,
		heavy: true,
		keepNames: new Set(),
	};
	for (let i = 0; i < args.length; i++) {
		const a = args[i];
		if (a === "--yes") cli.yes = true;
		else if (a === "--no-heavy") cli.heavy = false;
		else if (a === "--repo") cli.repos.push(resolve(args[++i]));
		else if (a === "--keep") cli.keepNames.add(args[++i]);
		else if (a === "--debris-days") cli.debrisDays = parseDays(args[++i], a);
		else if (a === "--idle-days") cli.idleDays = parseDays(args[++i], a);
		else if (a === "--heavy-idle-days")
			cli.heavyIdleDays = parseDays(args[++i], a);
		else if (a === "--log") cli.log = args[++i];
		else {
			throw new Error(`unexpected argument "${a}"`);
		}
	}
	if (cli.repos.length === 0) {
		// Default: the checkout this script lives in (devops/.. == repo root).
		cli.repos.push(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
	}
	return cli;
}

function makeLogger(log?: string) {
	return (line: string) => {
		console.log(line);
		if (log) {
			mkdirSync(dirname(log), { recursive: true });
			appendFileSync(log, `${new Date().toISOString()} ${line}\n`);
		}
	};
}

export function sweepableContainer(
	containerDir: string,
	registeredPaths: Set<string>,
	isWorktree: boolean,
): boolean {
	// Never sweep inside a registered worktree (e.g. the main checkout's root),
	// and only sweep bucket dirs: ones that hold several worktrees, or are
	// named like one (bos-wt, hfb-wt, worktrees). This avoids touching dirs
	// like a Temp folder that happened to host a single worktree.
	if (isWorktree) return false;
	let count = 0;
	for (const p of registeredPaths) if (dirname(p) === containerDir) count++;
	return count >= 2 || /-wt$|^worktrees?$/i.test(basename(containerDir));
}

export interface RepoReport {
	repo: string;
	removed: string[];
	kept: [string, Disposition][];
	debris: string[];
	pruned: string[];
	errors: string[];
}

export function processRepo(
	repo: string,
	cli: Cli,
	log: (s: string) => void,
): RepoReport {
	const report: RepoReport = {
		repo,
		removed: [],
		kept: [],
		debris: [],
		pruned: [],
		errors: [],
	};
	const fetched =
		withRetry(() => tryGit(repo, ["fetch", "--prune"])) !== null;
	if (!fetched) log(`[${repo}] fetch failed — keeping all worktrees`);

	const porcelain = git(repo, ["worktree", "list", "--porcelain"]);
	const worktrees = parseWorktrees(porcelain);
	const registered = new Set(worktrees.map((w) => resolve(w.path)));
	const mainPath = registered.size ? worktrees[0].path : repo;

	const remoteOut = tryGit(repo, [
		"branch",
		"-r",
		"--format=%(refname:strip=3)",
	]);
	if (remoteOut === null)
		log(`[${repo}] remote ref listing failed — keeping all worktrees`);
	const remoteBranches = new Set<string>(
		(remoteOut ?? "")
			.split("\n")
			.map((s) => s.trim())
			.filter((b) => b && b !== "HEAD"),
	);

	// Worktree removal requires successful fetch and remote-ref state; the PR
	// check is per-branch below (a failed gh call keeps that worktree too).
	const remoteOk = fetched && remoteOut !== null;

	// Recently-merged PR heads, batch-fetched into refs/remotes/pr-scan/ so
	// cross-branch containment costs one local git call per worktree. Repair
	// and validation branches travel to merge under a different branch name
	// (renovate repair flows, manual upload vehicles), which the same-branch
	// query can never vindicate — but containment in ANY merged PR is
	// positive proof the content landed. The namespace is ephemeral scan
	// state: leftovers are cleared before the refresh, the refresh must
	// succeed end-to-end for containment to count at all, and the refs are
	// deleted again when the scan completes — preview mode must not mutate
	// which commits the repository retains, and evidence from a stale or
	// partial refresh must never authorize a removal.
	deleteScanRefs(repo);
	let scanRefsReady = false;
	if (remoteOk) {
		try {
			const out = execFileSync(
				"gh",
				[
					"pr",
					"list",
					"--repo",
					repoSlug(repo),
					"--state",
					"merged",
					"--limit",
					"150",
					"--json",
					"number",
				],
				{ encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
			);
			const nums = (JSON.parse(out) as { number: number }[]).map(
				(p) => p.number,
			);
			// An empty successful listing is an empty evidence set, not a
			// failure — containment simply finds nothing.
			scanRefsReady =
				nums.length === 0 ||
				tryGit(repo, [
					"fetch",
					"--quiet",
					"origin",
					...nums.map(
						(n) => `refs/pull/${n}/head:refs/remotes/pr-scan/${n}`,
					),
				]) !== null;
		} catch {
			// gh unavailable or query failed — scanRefsReady stays false and
			// every worktree falls back to the same-branch and idle signals.
		}
	}

	const defaultRef = repositoryDefaultRef(repo);
	const now = Date.now();
	const cwd = resolve(process.cwd());
	const benignRe = /^ M app[/\\]\.nuke[/\\]build\.schema\.json$/;

	// Tracked paths in the default branch — used both to verify partially
	// deleted husks before direct removal and for the debris sweep below.
	// Without a verified default branch there is no recoverability evidence:
	// every proof downstream fails closed.
	const trackedSet =
		defaultRef === null ? null : trackedFiles(repo, defaultRef);

	// A worktree that contains the current cwd (or is the cwd) must survive —
	// deleting it would pull the floor out from under this process. Worktrees
	// under .windsurf/ are session-managed by the IDE — never touch them.
	const isProtectedPath = (p: string) => {
		const rp = resolve(p);
		return (
			cwd === rp ||
			cwd.startsWith(rp + sep) ||
			rp.startsWith(cwd + sep) ||
			/[\\/]\.windsurf[\\/]/.test(rp)
		);
	};

	const containers = new Set<string>();
	for (const wt of worktrees) containers.add(dirname(resolve(wt.path)));

	// Worktrees holding unverifiable ignored files (.env, local dumps) are
	// never heavy-pruned — name-matched dirs there can hold hand-staged
	// content. Uncommitted source alone does not block pruning: the prune
	// gates only ever match git-ignored, untracked build output.
	const unprunable = new Set<string>();
	// Pull refs already fetched this scan — headContainedInPr consults this
	// before touching the network again.
	const fetchedPrRefs = new Set<number>();

	for (const wt of worktrees.slice(1)) {
		const wpath = resolve(wt.path);
		if (!existsSync(wpath)) continue; // pruned below
		// A locked checkout can never leave the protected disposition — git
		// itself refuses its removal — and the heavy-prune pass only scans
		// dispositions protected never carries, so every piece of scan work
		// here (the ignored-file enumeration most of all) is pure cost.
		// Parallel sessions lock the biggest worktrees on the machine, which
		// made their status walks dominate every scan. This also closes a
		// hole where a fetch outage classified a locked worktree
		// remote-unknown — a heavy-prunable disposition.
		if (wt.locked) {
			report.kept.push([wpath, "protected"]);
			continue;
		}
		const { changes, ignored } = splitStatus(
			tryGit(wpath, [
				"status",
				"--porcelain",
				"--ignored",
				"--untracked-files=normal",
			]) ?? "ERROR",
		);
		const localIgnored = ignored.some((p) => !isRegenerableIgnored(p, wpath));
		if (localIgnored) unprunable.add(wpath);
		let disp: Disposition;
		const bp =
			remoteOk && wt.branch !== null ? branchPr(repo, wt.branch) : null;
		if (!remoteOk || (wt.branch !== null && bp === null)) {
			if (wt.branch !== null && remoteOk && bp === null)
				log(`[${repo}] gh lookup failed for ${wt.branch} — keeping`);
			disp =
				wpath === resolve(mainPath) || isProtectedPath(wpath)
					? "protected"
					: "remote-unknown";
		} else {
			// defaultRef is a commit id resolved once in the repository, so
			// this check means the same thing in every worktree it runs in.
			// Without one, merged is unknown — and unknown is not merged. The
			// result is decisive only for detached HEADs: a named branch sitting
			// at the default tip is trivially contained even when it is a fresh
			// zero-commit validation checkout, while squash-merged branch work
			// lands as new default-branch commits rather than as its original
			// ancestors.
			const merged =
				wt.branch === null &&
				defaultRef !== null &&
				tryGit(wpath, ["merge-base", "--is-ancestor", "HEAD", defaultRef]) !==
					null;
			const idleMs = now - lastActivityMs(wpath);
			const sameBranchDone = (bp?.closedPrs ?? []).some((pr) =>
				headContainedInPr(repo, wt.head, pr, fetchedPrRefs),
			);
			// Cross-branch containment cannot distinguish a finished repair
			// branch from a fresh validation checkout sitting at the merged
			// head — both are contained by construction. Validation is active
			// work though: builds and runs touch files daily, so requiring
			// the heavy-idle horizon separates the two while still reclaiming
			// abandoned repair branches weeks before the full idle policy.
			const crossBranchDone =
				scanRefsReady &&
				idleMs >= cli.heavyIdleDays * 86400_000 &&
				headInMergedScanRefs(repo, wt.head);
			disp = classify({
				wt,
				isMain: wpath === resolve(mainPath),
				isProtected: isProtectedPath(wpath),
				openPr: bp?.open ?? false,
				remoteDone: isRemoteDone(
					wt.branch,
					remoteBranches,
					wt.branch !== null &&
						!remoteBranches.has(wt.branch) &&
						(sameBranchDone || crossBranchDone),
				),
				mergedIntoDefault: merged,
				idleBeyondThreshold: idleMs >= cli.idleDays * 86400_000,
				statusLines: changes,
				benignDirtyRe: benignRe,
			});
			if (disp === "remove" && localIgnored) disp = "ignored-local";
		}
		if (disp === "remove") {
			if (cli.yes) {
				let gone = tryGit(repo, ["worktree", "remove", wpath]) !== null;
				if (!gone) {
					// Clean remove refused. Two failure shapes need different
					// verification: when the .git linkage survives, deletion
					// never started — re-verify through git itself while the
					// checkout is still intact. When the linkage is gone,
					// git's own deletion had already started (Windows long
					// paths) and git even drops the registration — a status
					// would resolve against whatever repository contains the
					// bucket dir, so the surviving files themselves are the
					// only trustworthy evidence: anything neither regenerable
					// nor tracked-and-therefore-recoverable blocks deletion.
					// Survivors verify against the worktree's own commit, not
					// the default branch — files the feature branch added are
					// just as recoverable.
					const survivorsOf = () =>
						nonRecoverableSurvivors(
							wpath,
							trackedFiles(repo, wt.head) ?? trackedSet,
						);
					const linkageGone = !existsSync(join(wpath, ".git"));
					let safeToForce: boolean;
					if (linkageGone) {
						const survivors = survivorsOf();
						safeToForce = survivors !== null && survivors.length === 0;
						if (!safeToForce && survivors?.length)
							log(
								`[${repo}] ${wpath} kept — non-recoverable survivors: ${survivors.join(", ")}`,
							);
					} else {
						const recheck = splitStatus(
							tryGit(wpath, [
								"status",
								"--porcelain",
								"--ignored",
								"--untracked-files=normal",
							]) ?? "ERROR",
						);
						safeToForce =
							(recheck.changes.length === 0 ||
								isBenignDirty(recheck.changes, benignRe)) &&
							recheck.ignored.every((p) => isRegenerableIgnored(p, wpath));
					}
					if (safeToForce) {
						if (!linkageGone)
							gone =
								tryGit(repo, ["worktree", "remove", "--force", wpath]) !== null;
						if (!gone) {
							// On Windows, git's own unlink fails with "Filename too
							// long" on deep build output even for a fully clean
							// checkout — the worktree would be stuck forever.
							// Verify the surviving files one last time before direct
							// deletion: anything neither regenerable nor tracked
							// (and therefore recoverable — deletion only ever
							// starts after a clean preflight) keeps the tree.
							// `worktree prune` below drops the registration if git
							// kept it.
							const survivors = linkageGone
								? [] // already verified above
								: survivorsOf();
							if (survivors !== null && survivors.length === 0)
								gone = rmrf(wpath);
							else if (survivors?.length)
								log(
									`[${repo}] ${wpath} kept — non-recoverable survivors: ${survivors.join(", ")}`,
								);
						}
					}
				}
				// rmrf only handles husks git left behind — never run it when
				// the git-level removal itself failed without re-verification
				// (locked or changed worktree): the checkout is not ours to
				// delete then.
				if (gone && existsSync(wpath) && !rmrf(wpath))
					report.errors.push(`leftover files remain in ${wpath}`);
				if (gone) report.removed.push(`${wpath} [${wt.branch ?? "detached"}]`);
				else report.errors.push(`could not remove ${wpath} — kept`);
			} else {
				report.removed.push(`${wpath} [${wt.branch ?? "detached"}]`);
			}
		} else {
			report.kept.push([wpath, disp]);
		}
	}
	// Snapshot live worktree admin entries before pruning. Pruning an
	// unlocked moved checkout must not turn its still-valid gitlink into
	// debris evidence during this same run; locked entries never prune, but
	// the snapshot protects both forms uniformly.
	const prePruneAdminEntries = worktreeAdminEntries(repo);
	if (prePruneAdminEntries === null)
		log(`[${repo}] worktree admin listing failed — skipping debris sweep`);
	// prune -n in dry-run: dropping stale registrations is a mutation too.
	tryGit(repo, ["worktree", "prune", "-v", ...(cli.yes ? [] : ["-n"])]);

	// Sweep unregistered debris dirs inside worktree bucket dirs — but only
	// empty dirs or dirs provably holding files tracked in the default branch
	// (checkout remnants). Anything else could be an unrelated user folder.
	for (const dir of containers) {
		if (prePruneAdminEntries === null) break;
		if (!existsSync(dir)) continue;
		const isWt = [...registered].some((p) => resolve(p) === dir);
		if (!sweepableContainer(dir, registered, isWt)) continue;
		for (const e of readdirSync(dir, { withFileTypes: true })) {
			if (!e.isDirectory()) continue;
			const child = join(dir, e.name);
			if (cli.keepNames.has(e.name)) continue;
			const rchild = resolve(child);
			if (registered.has(rchild)) continue;
			// A dir that is an ancestor of a registered worktree (nested
			// containers like hfb-wt/hfb-wt) is not debris.
			if ([...registered].some((p) => p.startsWith(rchild + sep))) continue;
			// Foreign repos are not debris — but our own dangling gitlink is
			// positive evidence of a partially deleted worktree of this repo.
			if (
				existsSync(join(child, ".git")) &&
				!ownGitlinkRemnant(repo, child, prePruneAdminEntries)
			)
				continue;
			const empty = readdirSync(child).length === 0;
			if (!empty) {
				// The idle check is free while the remnant proof can cost a
				// history scan — never pay the proof for a fresh directory.
				if (now - newestTopLevelMtime(child) < cli.debrisDays * 86400_000)
					continue;
				const proven =
					trackedSet !== null &&
					isCheckoutRemnant(repo, child, trackedSet, 12000, {
						ref: defaultRef ?? undefined,
						protectedAdminEntries: prePruneAdminEntries,
					});
				if (!proven) continue;
			}
			if (cli.yes) {
				if (rmrf(child)) report.debris.push(child);
				else report.errors.push(`debris ${child}`);
			} else {
				report.debris.push(child);
			}
		}
	}

	// Prune regenerable heavy dirs inside kept, idle worktrees. Real-dirty
	// worktrees are eligible: the per-dir gates below only ever match
	// git-ignored, untracked build output, never the dirty source itself —
	// the worst case is a rebuild, while dirty worktrees are exactly where
	// the largest artifacts accumulate. Worktrees holding unverifiable
	// ignored files (.env, local dumps) stay untouched: name-matched dirs
	// there can hold hand-staged content.
	const prunable = new Set<Disposition>([
		"open-pr",
		"stale-fresh",
		"detached-unmerged",
		"remote-unknown",
		"real-dirty",
	]);
	if (cli.heavy) {
		const heavyIdleMs = cli.heavyIdleDays * 86400_000;
		for (const [wpath, disp] of report.kept) {
			if (!prunable.has(disp) || unprunable.has(wpath)) continue;
			if (now - lastActivityMs(wpath) < heavyIdleMs) continue;
			const freshCutoff = now - heavyIdleMs;
			for (const d of heavyDirs(wpath, 3)) {
				if (isTracked(wpath, d, wpath)) continue;
				if (!isIgnoredDir(wpath, d, wpath)) continue;
				// The whole-worktree idle signal cannot see builds (they only
				// write inside regenerable dirs), so a worktree can look idle
				// while a restore or build is actively writing right now. The
				// artifact's own content must be idle too. Dependency trees
				// (node_modules, venvs) are too large to scan past depth 2 —
				// their meaningful writes (install, cache) are shallow anyway;
				// build output trees are small, so they can afford depth 3 to
				// also catch intermediates written only into ref/.fingerprint.
				const scanDepth = /^(?:node_modules|\.venv|venv)$/.test(basename(d))
					? 2
					: 3;
				if (dirContentMtime(d, freshCutoff, 10000, scanDepth) >= freshCutoff)
					continue;
				if (cli.yes) {
					if (rmrf(d)) report.pruned.push(d);
					else report.errors.push(`pruned ${d}`);
				} else {
					report.pruned.push(d);
				}
			}
		}
	}
	// The scan-ref namespace is ephemeral evidence — leaving it behind would
	// let a stale or partial future refresh authorize removals, and a
	// preview run must not mutate which commits the repository retains.
	deleteScanRefs(repo);
	return report;
}

/**
 * Cross-process scan mutex. The fixed-schedule task and the merge watcher
 * are independent Task Scheduler entries, so their scans overlap whenever
 * one outlives the next trigger — two concurrent scans multiply the
 * already-heavy status enumeration against the same disk. Locking is a
 * directory create (atomic on Windows and POSIX) holding the owner pid and
 * start time; a contender skips quietly because the next fire is minutes
 * away. A lock is stolen only when the owner process is gone or the lock
 * outlived the worst-case scan duration, so a crash never deadlocks the
 * automation. Returns the release callback, or null when another live
 * scan holds the mutex.
 */
export function acquireScanMutex(
	dir: string,
	maxAgeMs = 3 * 3600_000,
	alive: (pid: number) => boolean = isProcessAlive,
): (() => void) | null {
	const pidFile = join(dir, "pid");
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			mkdirSync(dir);
			writeFileSync(pidFile, `${process.pid} ${Date.now()}`);
			return () => {
				try {
					rmSync(dir, { recursive: true, force: true });
				} catch {
					// release failure leaves a lock the age gate eventually reclaims
				}
			};
		} catch {
			try {
				const [pid, at] = readFileSync(pidFile, "utf8")
					.trim()
					.split(/\s+/)
					.map(Number);
				if (pid > 0 && alive(pid) && Date.now() - at < maxAgeMs) return null;
			} catch {
				// unreadable owner data — fall through and try to steal
			}
			try {
				rmSync(dir, { recursive: true, force: true });
			} catch {
				return null; // a live owner still writing — contend no further
			}
		}
	}
	return null;
}

function isProcessAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		return (e as NodeJS.ErrnoException).code === "EPERM";
	}
}

const isMain =
	process.argv[1] &&
	fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
	let cli: Cli;
	try {
		cli = parseCli(process.argv.slice(2));
	} catch (e) {
		console.error(`worktree-cleanup: ${(e as Error).message}`);
		process.exit(1);
	}
	const log = makeLogger(cli.log);
	log(
		`worktree-cleanup ${cli.yes ? "APPLY" : "DRY-RUN"} — ${new Date().toISOString()}`,
	);
	const releaseMutex = acquireScanMutex(join(tmpdir(), "worktree-cleanup-scan.lock"));
	if (releaseMutex === null) {
		log("another scan is in progress — skipping this fire");
		process.exit(0);
	}
	process.on("exit", releaseMutex);
	for (const repo of cli.repos) {
		try {
			const r = processRepo(repo, cli, log);
			log(
				`[${r.repo}] remove=${r.removed.length} keep=${r.kept.length} debris=${r.debris.length} pruned=${r.pruned.length} errors=${r.errors.length}`,
			);
			for (const s of r.removed) log(`  - worktree ${s}`);
			for (const s of r.debris) log(`  - debris ${s}`);
			for (const s of r.pruned) log(`  - pruned ${s}`);
			for (const s of r.errors) log(`  ! ${s}`);
			for (const [p, d] of r.kept) log(`  = keep(${d}) ${p}`);
		} catch (e) {
			log(`[${repo}] ERROR: ${(e as Error).message}`);
		}
	}
	if (!cli.yes) log("dry-run — re-run with --yes to apply");
}

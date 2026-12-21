/**
 * Merge-triggered companion to worktree-cleanup.mts. The full scan is heavy
 * (fetch + a git-status walk per worktree) so it cannot run every few
 * minutes — but everything it reclaims after a merge is decided by state
 * the scan already knows how to prove. This watcher is the cheap front
 * door: it fetches each repository's default branch, compares the tip with
 * the last-seen state, and only when a tip moved runs the real cleanup
 * chain. A squash/merge landing on master is what retires worktrees, so a
 * moved tip is exactly the signal — scans fire within minutes of each merge
 * instead of at the next fixed schedule, and cost nothing when nothing
 * merged.
 *
 * Self-contained like the cleanup script itself: the scheduled wrapper
 * extracts both straight off the fetched default-branch tip, so the chain
 * never depends on any checkout's local state.
 *
 * First run records state without firing — a scan is never wrong, but the
 * watcher's value is firing on change, not on installation. Fetch failure
 * skips that repo quietly; the cleanup itself fails closed on its own
 * fetch problems, so a fire decided by the other repo is still safe.
 *
 * Usage:
 *   node worktree-cleanup-merge-watch.mts --repo <path>... [--keep <name>]...
 *     [--log <file>] [--state <file>] [--idle-days N] [--heavy-idle-days N]
 *     [--debris-days N] [--no-heavy]
 */
import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

function tryGit(repo: string, args: string[]): string | null {
	try {
		return execFileSync("git", ["-C", repo, ...args], {
			encoding: "utf8",
			stdio: ["pipe", "pipe", "ignore"],
		});
	} catch {
		return null;
	}
}

/** Whether to fire the cleanup: only when state existed before (not the
 *  install run) and at least one watched tip moved. */
export function computeFireDecision(
	previous: Readonly<Record<string, string>> | null,
	current: Readonly<Record<string, string>>,
): boolean {
	if (previous === null) return false;
	return Object.entries(current).some(
		([repo, head]) => previous[repo] !== head,
	);
}

export interface WatchArgs {
	repos: string[];
	keeps: string[];
	log: string | null;
	state: string | null;
	passthrough: string[];
}

function parseArgs(argv: string[]): WatchArgs {
	const out: WatchArgs = {
		repos: [],
		keeps: [],
		log: null,
		state: null,
		passthrough: [],
	};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--repo") out.repos.push(argv[++i]);
		else if (a === "--keep") out.keeps.push(argv[++i]);
		else if (a === "--log") out.log = argv[++i];
		else if (a === "--state") out.state = argv[++i];
		// Cleanup tuning flags are forwarded verbatim so the deployment
		// wrapper can tune the chain in one place.
		else if (
			a === "--idle-days" ||
			a === "--heavy-idle-days" ||
			a === "--debris-days"
		)
			out.passthrough.push(a, argv[++i]);
		else if (a === "--no-heavy") out.passthrough.push(a);
	}
	return out;
}

/** Resolve operator-supplied paths in the watcher's launch directory before
 *  any child is spawned from neutral ground. The cleanup child resolves its
 *  own arguments relative to its cwd, so forwarding a relative `--repo` or
 *  `--log` would scan/write the wrong directory. */
export function canonicalizeWatchArgs(
	args: WatchArgs,
	cwd = process.cwd(),
): WatchArgs {
	const pathOrNull = (path: string | null) =>
		path === null ? null : resolve(cwd, path);
	return {
		repos: args.repos.map((repo) => resolve(cwd, repo)),
		keeps: args.keeps,
		log: pathOrNull(args.log),
		state: pathOrNull(args.state),
		passthrough: args.passthrough,
	};
}

/** Upgrade pre-canonicalization state keys in place. Relative keys were
 *  interpreted in the watcher's launch directory, so the same resolution is
 *  the only faithful migration; unknown keys are preserved rather than
 *  inventing movement for repos no longer watched. */
export function migratePreviousState(
	previous: Readonly<Record<string, string>>,
	repos: readonly string[],
	cwd = process.cwd(),
): Record<string, string> {
	const wanted = new Set(repos);
	const migrated: Record<string, string> = {};
	for (const [repo, head] of Object.entries(previous)) {
		const canonical = resolve(cwd, repo);
		migrated[!wanted.has(repo) && wanted.has(canonical) ? canonical : repo] =
			head;
	}
	return migrated;
}

/** Random single-use chain directory. Predictable script names directly in
 *  a shared temp root can be pre-created or replaced by another local user;
 *  mkdtemp allocates an unguessable private directory instead. */
export function createChainTempDir(): string {
	// Node resolves the extracted module URL to its physical path while the
	// scripts compare it with argv[1]. A symlinked TMPDIR would otherwise make
	// both children exit without running their entry-point guard.
	const tempRoot = realpathSync(tmpdir());
	const dir = mkdtempSync(join(tempRoot, "worktree-cleanup-chain-"));
	// mkdtemp starts from 0700 but still applies the process umask; a
	// restrictive umask can otherwise strip the owner execute bit or leave
	// group access different from the private directory contract.
	chmodSync(dir, 0o700);
	return dir;
}

function logLine(log: string | null, line: string): void {
	const stamped = `${new Date().toISOString().slice(0, 19)}Z ${line}`;
	if (log) {
		try {
			appendFileSync(log, `${stamped}\n`);
			return;
		} catch {
			// fall through to stdout
		}
	}
	console.log(stamped);
}

function main(): void {
	const args = canonicalizeWatchArgs(parseArgs(process.argv.slice(2)));
	if (args.repos.length === 0) {
		console.error("at least one --repo is required");
		process.exit(2);
	}
	const statePath =
		args.state ?? (args.log ? `${args.log}.watch-state.json` : null);
	if (statePath === null) {
		console.error("--state or --log is required to remember watch state");
		process.exit(2);
	}

	const current: Record<string, string> = {};
	for (const repo of args.repos) {
		if (tryGit(repo, ["fetch", "origin", "master", "--quiet"]) === null) {
			logLine(args.log, `[watch] fetch failed for ${repo} — skipping`);
			continue;
		}
		const head = tryGit(repo, ["rev-parse", "FETCH_HEAD"])?.trim();
		if (head && /^[0-9a-f]{40}$/.test(head)) current[repo] = head;
	}

	let previous: Record<string, string> | null = null;
	try {
		previous = JSON.parse(readFileSync(statePath, "utf8"));
	} catch {
		// absent or corrupt — treat as the install run
	}
	if (previous !== null) previous = migratePreviousState(previous, args.repos);

	const fire = computeFireDecision(previous, current);
	try {
		mkdirSync(dirname(statePath), { recursive: true });
		writeFileSync(statePath, JSON.stringify(current));
	} catch {
		// state loss only costs one deferred fire — never fatal
	}

	if (!fire) {
		logLine(
			args.log,
			`[watch] idle — ${Object.keys(current).length} repos steady`,
		);
		return;
	}

	// Extraction mirrors the deployment wrapper: the chain runs straight off
	// the immutable master commit this fetch observed. FETCH_HEAD is only a
	// fetch journal cursor: the cleanup child itself fetches merged pull refs,
	// so rereading FETCH_HEAD after it runs can extract scripts from the wrong
	// revision or none at all.
	const source = args.repos[0];
	const sourceHead = current[source];
	const cleanupSource = sourceHead
		? tryGit(source, ["show", `${sourceHead}:devops/worktree-cleanup.mts`])
		: null;
	if (cleanupSource === null) {
		logLine(args.log, "[watch] cleanup extraction failed — skipping fire");
		return;
	}
	const chainTemp = createChainTempDir();
	try {
		const cleanupScript = join(chainTemp, "worktree-cleanup.mts");
		writeFileSync(cleanupScript, cleanupSource);
		const node = process.execPath;
		const cleanupArgv = [
			cleanupScript,
			"--yes",
			...args.repos.flatMap((r) => ["--repo", r]),
			...args.keeps.flatMap((k) => ["--keep", k]),
			...(args.log ? ["--log", args.log] : []),
			...args.passthrough,
		];
		logLine(args.log, "[watch] master moved — firing cleanup");
		try {
			// cwd must be neutral ground: the cleanup protects any worktree that
			// contains the process working directory, so spawning from inside the
			// workspace bucket would silently protect everything it scans.
			execFileSync(node, cleanupArgv, { stdio: "inherit", cwd: chainTemp });
		} catch (e) {
			logLine(
				args.log,
				`[watch] cleanup run failed — ${String(e).slice(0, 120)}`,
			);
		}
		// Dedupe trails the cleanup exactly like the fixed-schedule wrapper; it is
		// absent on older tips, and extraction failure simply skips it.
		const dedupe = tryGit(source, [
			"show",
			`${sourceHead}:devops/worktree-dedupe.mts`,
		]);
		if (dedupe !== null) {
			const dedupeScript = join(chainTemp, "worktree-dedupe.mts");
			writeFileSync(dedupeScript, dedupe);
			try {
				execFileSync(
					node,
					[
						dedupeScript,
						"--yes",
						"--repo",
						source,
						...(args.log ? ["--log", args.log] : []),
					],
					{ stdio: "inherit", cwd: chainTemp },
				);
			} catch {
				// dedupe failure never blocks the chain
			}
		}
		logLine(args.log, "[watch] chain finished");
	} finally {
		rmSync(chainTemp, { recursive: true, force: true });
	}
}

const isMain = process.argv[1]?.endsWith("worktree-cleanup-merge-watch.mts");
if (isMain) main();

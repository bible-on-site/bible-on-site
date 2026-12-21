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
	existsSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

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
	return Object.entries(current).some(([repo, head]) => previous[repo] !== head);
}

interface WatchArgs {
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
	const args = parseArgs(process.argv.slice(2));
	if (args.repos.length === 0) {
		console.error("at least one --repo is required");
		process.exit(2);
	}
	const statePath =
		args.state ??
		(args.log ? `${args.log}.watch-state.json` : null);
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
		if (head) current[repo] = head;
	}

	let previous: Record<string, string> | null = null;
	try {
		previous = JSON.parse(readFileSync(statePath, "utf8"));
	} catch {
		// absent or corrupt — treat as the install run
	}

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
	// the just-fetched tip of the first repo, never off local checkout state.
	const source = args.repos[0];
	const temp = process.env.TEMP ?? "/tmp";
	const cleanupScript = join(temp, "worktree-cleanup.mts");
	const cleanupSource = tryGit(source, [
		"show",
		"FETCH_HEAD:devops/worktree-cleanup.mts",
	]);
	if (cleanupSource === null) {
		logLine(args.log, "[watch] cleanup extraction failed — skipping fire");
		return;
	}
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
		execFileSync(node, cleanupArgv, { stdio: "inherit", cwd: temp });
	} catch (e) {
		logLine(args.log, `[watch] cleanup run failed — ${String(e).slice(0, 120)}`);
	}
	// Dedupe trails the cleanup exactly like the fixed-schedule wrapper; it is
	// absent on older tips, and extraction failure simply skips it.
	const dedupe = tryGit(source, ["show", "FETCH_HEAD:devops/worktree-dedupe.mts"]);
	if (dedupe !== null) {
		const dedupeScript = join(temp, "worktree-dedupe.mts");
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
				{ stdio: "inherit" },
			);
		} catch {
			// dedupe failure never blocks the chain
		}
	}
	logLine(args.log, "[watch] chain finished");
}

const isMain = process.argv[1]?.endsWith("worktree-cleanup-merge-watch.mts");
if (isMain) main();

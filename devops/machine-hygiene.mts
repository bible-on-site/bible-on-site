/**
 * Machine-level disk hygiene for this machine's parallel-agent workflow.
 *
 * Complements worktree-cleanup.mts (which is repo-scoped): sweeps the
 * regenerable mass that accumulates outside any checkout —
 *
 *   1. %TEMP% scratch — agent sessions leave validation/review debris behind
 *      (observed ~18 GB/week); entries older than --temp-days are removed.
 *   2. Cargo incremental compilation state — .cargo/target/<profile>/
 *      incremental subdirs older than --cargo-days; deps and final artifacts
 *      stay warm, only recompile-cache is dropped.
 *   3. Stale Android emulators — .android/avd/<name>.avd idle longer than
 *      --avd-days are removed with their .ini; sessions create AVDs freely
 *      and nothing else ever deletes them.
 *
 * Safety:
 * - Everything here is age-gated: anything touched within the window is
 *   never touched.
 * - Locked files (running emulator disks, in-use temp) fail deletion and are
 *   skipped — liveness protection is inherent, not assumed.
 * - AVD idleness is measured from the newest mtime among the .avd dir and
 *   its top-level files — a running or recently used emulator constantly
 *   rewrites its qcow2 disks, so fresh mtimes mean hands off.
 * - Dry-run by default; pass --yes to apply.
 *
 * Usage:
 *   node <repo>/devops/machine-hygiene.mts [--yes] [--temp-days N=1]
 *     [--cargo-days N=3] [--avd-days N=7] [--log <file>]
 */
import {
	appendFileSync,
	existsSync,
	readdirSync,
	rmSync,
	statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface SweepResult {
	scanned: number;
	removed: number;
	skippedLocked: number;
	reclaimedBytes: number;
}

export interface AvdScanEntry {
	name: string;
	path: string;
	idleMs: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function parseDays(
	value: string | undefined,
	fallback: number,
): number {
	if (value === undefined) return fallback;
	const n = Number(value);
	if (!Number.isFinite(n) || n < 0) return fallback;
	return n;
}

/** Newest mtime among the directory itself and its top-level entries. */
export function freshestMtimeMs(dirPath: string): number {
	let newest = statSync(dirPath).mtimeMs;
	for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
		try {
			const mtime = statSync(join(dirPath, entry.name)).mtimeMs;
			if (mtime > newest) newest = mtime;
		} catch {
			// entry vanished mid-scan — treat as absent
		}
	}
	return newest;
}

function sizeOf(path: string): number {
	try {
		const st = statSync(path);
		if (!st.isDirectory()) return st.size;
		let total = 0;
		for (const entry of readdirSync(path, { withFileTypes: true })) {
			total += sizeOf(join(path, entry.name));
		}
		return total;
	} catch {
		return 0;
	}
}

function sweepEntries(
	paths: { path: string; name: string }[],
	apply: boolean,
): SweepResult {
	const result: SweepResult = {
		scanned: paths.length,
		removed: 0,
		skippedLocked: 0,
		reclaimedBytes: 0,
	};
	for (const { path } of paths) {
		const size = sizeOf(path);
		if (!apply) {
			result.removed += 1;
			result.reclaimedBytes += size;
			continue;
		}
		try {
			rmSync(path, { recursive: true, force: true });
			result.removed += 1;
			result.reclaimedBytes += size;
		} catch {
			result.skippedLocked += 1;
		}
	}
	return result;
}

/** TEMP entries older than the gate, counting a removal failure as locked. */
export function sweepTemp(
	tempDir: string,
	maxAgeMs: number,
	nowMs: number,
	apply: boolean,
): SweepResult {
	if (!existsSync(tempDir)) {
		return { scanned: 0, removed: 0, skippedLocked: 0, reclaimedBytes: 0 };
	}
	const stale: { path: string; name: string }[] = [];
	for (const entry of readdirSync(tempDir, { withFileTypes: true })) {
		try {
			const mtime = statSync(join(tempDir, entry.name)).mtimeMs;
			if (nowMs - mtime > maxAgeMs) {
				stale.push({ path: join(tempDir, entry.name), name: entry.name });
			}
		} catch {
			// vanished mid-scan
		}
	}
	return sweepEntries(stale, apply);
}

/** Cargo incremental subdirs older than the gate, across every target profile. */
export function sweepCargoIncremental(
	cargoTargetDir: string,
	maxAgeMs: number,
	nowMs: number,
	apply: boolean,
): SweepResult {
	if (!existsSync(cargoTargetDir)) {
		return { scanned: 0, removed: 0, skippedLocked: 0, reclaimedBytes: 0 };
	}
	const stale: { path: string; name: string }[] = [];
	for (const profile of readdirSync(cargoTargetDir, { withFileTypes: true })) {
		if (!profile.isDirectory()) continue;
		const incrementalDir = join(cargoTargetDir, profile.name, "incremental");
		if (!existsSync(incrementalDir)) continue;
		for (const entry of readdirSync(incrementalDir, { withFileTypes: true })) {
			try {
				const mtime = statSync(join(incrementalDir, entry.name)).mtimeMs;
				if (nowMs - mtime > maxAgeMs) {
					stale.push({
						path: join(incrementalDir, entry.name),
						name: `${profile.name}/${entry.name}`,
					});
				}
			} catch {
				// vanished mid-scan
			}
		}
	}
	return sweepEntries(stale, apply);
}

/** AVDs whose newest top-level mtime is older than the gate. */
export function scanStaleAvds(
	avdDir: string,
	maxIdleMs: number,
	nowMs: number,
): AvdScanEntry[] {
	if (!existsSync(avdDir)) return [];
	const stale: AvdScanEntry[] = [];
	for (const entry of readdirSync(avdDir, { withFileTypes: true })) {
		if (!entry.isDirectory() || !entry.name.endsWith(".avd")) continue;
		const path = join(avdDir, entry.name);
		try {
			const idleMs = nowMs - freshestMtimeMs(path);
			if (idleMs > maxIdleMs) {
				stale.push({ name: entry.name, path, idleMs });
			}
		} catch {
			// vanished mid-scan
		}
	}
	return stale;
}

export function sweepAvds(
	avdDir: string,
	maxIdleMs: number,
	nowMs: number,
	apply: boolean,
): SweepResult {
	const stale = scanStaleAvds(avdDir, maxIdleMs, nowMs);
	const result = sweepEntries(
		stale.map((entry) => ({ path: entry.path, name: entry.name })),
		apply,
	);
	if (apply) {
		for (const entry of stale) {
			const ini = join(avdDir, entry.name.replace(/\.avd$/, ".ini"));
			try {
				rmSync(ini, { force: true });
			} catch {
				// missing ini is fine — some .avd dirs are already orphaned
			}
		}
	}
	return result;
}

function formatGiB(bytes: number): string {
	return `${(bytes / 1024 ** 3).toFixed(1)}GiB`;
}

export function run(argv: string[]): string {
	const args = [...argv];
	const apply = args.includes("--yes");
	const flag = (name: string): string | undefined => {
		const idx = args.indexOf(name);
		return idx >= 0 ? args[idx + 1] : undefined;
	};
	const tempDays = parseDays(flag("--temp-days"), 1);
	const cargoDays = parseDays(flag("--cargo-days"), 3);
	const avdDays = parseDays(flag("--avd-days"), 7);
	const logPath = flag("--log");
	const home = process.env.USERPROFILE ?? process.env.HOME ?? "";
	const now = Date.now();

	const temp = sweepTemp(tmpdir(), tempDays * DAY_MS, now, apply);
	const cargo = sweepCargoIncremental(
		join(home, ".cargo", "target"),
		cargoDays * DAY_MS,
		now,
		apply,
	);
	const avds = sweepAvds(
		join(home, ".android", "avd"),
		avdDays * DAY_MS,
		now,
		apply,
	);

	const lines = [
		`machine-hygiene ${apply ? "APPLY" : "DRY-RUN"} — ${new Date().toISOString()}`,
		`  temp: removed ${temp.removed}/${temp.scanned} stale entries, reclaimed ~${formatGiB(temp.reclaimedBytes)}${temp.skippedLocked ? `, ${temp.skippedLocked} locked` : ""}`,
		`  cargo-incremental: removed ${cargo.removed}/${cargo.scanned} stale dirs, reclaimed ~${formatGiB(cargo.reclaimedBytes)}${cargo.skippedLocked ? `, ${cargo.skippedLocked} locked` : ""}`,
		`  avd: removed ${avds.removed}/${avds.scanned} stale emulators, reclaimed ~${formatGiB(avds.reclaimedBytes)}${avds.skippedLocked ? `, ${avds.skippedLocked} locked` : ""}`,
	];
	const report = lines.join("\n");
	if (logPath) {
		try {
			appendFileSync(logPath, `${report}\n`);
		} catch {
			// logging never blocks the sweep
		}
	}
	return report;
}

const isMain = process.argv[1]?.endsWith("machine-hygiene.mts");
if (isMain) {
	console.log(run(process.argv.slice(2)));
}

/**
 * Machine-level disk hygiene for this machine's parallel-agent workflow.
 *
 * Complements worktree-cleanup.mts (which is repo-scoped) without ever
 * treating the machine's shared caches as anonymous debris:
 *
 *   1. %TEMP% test scratch — only high-entropy names positively traced to the
 *      repository's own Node, .NET and Kotlin/Java scratch-directory idioms in
 *      canonical git sources. Arbitrary %TEMP% entries, including shared
 *      .NET/tool caches, are never candidates.
 *   2. cargo incremental cache — only <target>/<profile>/incremental entries,
 *      which rustc can regenerate. Dependencies and final artifacts stay warm.
 *   3. bos_* Android emulators — only the disposable AVD naming prefix used by
 *      agent lanes. A live emulator lock protects a running device, and the
 *      matching .ini is removed only after the .avd tree was removed.
 *   4. AVD quickboot snapshots — pure boot cache the emulator rewrites on
 *      every close, swept far more aggressively than the AVDs themselves
 *      because they measure roughly half the fleet's emulator footprint.
 *
 * Every candidate tree is recursively inspected before deletion. A tree with a
 * symlink/junction, an unreadable entry, or a scan-budget overrun is treated as
 * unknown and skipped. Idleness uses the newest nested mtime rather than the
 * top-level directory stamp. Dry-run by default; pass --yes to apply.
 *
 * Usage:
 *   node <repo>/devops/machine-hygiene.mts [--yes] [--repo <path>]
 *     [--temp-days N=1] [--cargo-days N=3] [--avd-days N=7]
 *     [--snapshot-days N=1] [--log <file>]
 */
import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_SCAN_ENTRIES = 50_000;
const MAX_SOURCE_BYTES = 1024 * 1024;
const SOURCE_ROOTS = ["devops", "app", "app-android", "web"];
const SOURCE_EXTENSIONS = new Set([".js", ".mjs", ".mts", ".ts", ".cs", ".kt", ".java"]);
const SCAN_SKIPPED_DIRS = new Set([
	".git",
	".next",
	".vs",
	"android-build",
	"bin",
	"build",
	"coverage",
	"dist",
	"node_modules",
	"obj",
	"target",
]);
const MKDTEMP_PREFIX =
	/mkdtemp(?:Sync)?\s*\(\s*(?:[A-Za-z_$][\w$]*\.)?join\s*\(\s*(?:[A-Za-z_$][\w$]*\.)?tmpdir\s*\(\s*\)\s*,\s*["'`]([^"'`]+)["'`]/g;
const DOTNET_CONCAT_GUID =
	/Path\.(?:Join|Combine)\s*\(\s*Path\.GetTempPath\s*\(\s*\)\s*,\s*"([^"\r\n]+)"\s*\+\s*Guid\.NewGuid/g;
const DOTNET_INTERPOLATED_GUID =
	/Path\.(?:Join|Combine)\s*\(\s*Path\.GetTempPath\s*\(\s*\)\s*,\s*\$"([^"\r\n{]+)\{\s*Guid\.NewGuid/g;
const DOTNET_CONCAT_RANDOM =
	/Path\.(?:Join|Combine)\s*\(\s*Path\.GetTempPath\s*\(\s*\)\s*,\s*"([^"\r\n]+)"\s*\+\s*Path\.GetRandomFileName/g;
const DOTNET_CREATE_TEMP_SUBDIRECTORY =
	/Directory\.CreateTempSubdirectory\s*\(\s*"([^"\r\n]+)"\s*\)/g;
const DOTNET_TEMP_CONTAINER =
	/Path\.(?:Join|Combine)\s*\(\s*Path\.GetTempPath\s*\(\s*\)\s*,\s*"([^"\r\n]+)"\s*,\s*(?:Guid\.NewGuid|"[^"\r\n]+")/g;
const JAVA_CREATE_TEMP_DIRECTORY =
	/Files\.createTempDirectory\s*\(\s*"([^"\r\n]+)"\s*[,)]/g;

function charsMatch(value: string, predicate: (char: string) => boolean): boolean {
	for (const char of value) {
		if (!predicate(char)) return false;
	}
	return true;
}

function isAsciiLetter(char: string): boolean {
	return (char >= "A" && char <= "Z") || (char >= "a" && char <= "z");
}

function isAsciiAlphanumeric(char: string): boolean {
	return (char >= "0" && char <= "9") || isAsciiLetter(char);
}

function isLowerAsciiAlphanumeric(char: string): boolean {
	return (char >= "0" && char <= "9") || (char >= "a" && char <= "z");
}

function isHexDigit(char: string): boolean {
	return (char >= "0" && char <= "9") || (char >= "a" && char <= "f") || (char >= "A" && char <= "F");
}

function isDotnetGuid(value: string): boolean {
	const compact = value.length === 32 && charsMatch(value, isHexDigit);
	const hyphenated = value.length === 36 &&
		[8, 13, 18, 23].every((index) => value[index] === "-") &&
		charsMatch(value.split("-").join(""), isHexDigit);
	return compact || hyphenated;
}

function isDotnetRandomName(value: string): boolean {
	return value.length === 12 && value[8] === "." &&
		charsMatch(value.slice(0, 8), isLowerAsciiAlphanumeric) &&
		charsMatch(value.slice(9), isLowerAsciiAlphanumeric);
}

function isNodeRandomSuffix(value: string): boolean {
	return value.length === 6 && charsMatch(value, isAsciiAlphanumeric);
}

function isJavaNumericSuffix(value: string): boolean {
	return value.length >= 18 && value.length <= 20 &&
		charsMatch(value, (char) => char >= "0" && char <= "9");
}

export type TempSuffixKind = "nodeRandom" | "dotnetGuid" | "dotnetRandom" | "javaNumeric";

function matchesTempSuffix(suffix: TempSuffixKind, value: string): boolean {
	switch (suffix) {
		case "nodeRandom":
			return isNodeRandomSuffix(value);
		case "dotnetGuid":
			return isDotnetGuid(value);
		case "dotnetRandom":
			return isDotnetRandomName(value);
		case "javaNumeric":
			return isJavaNumericSuffix(value);
	}
}

export interface TempPrefixRule {
	prefix: string;
	suffix: TempSuffixKind;
}

export interface TempOwnership {
	prefixRules: TempPrefixRule[];
	guidContainers: string[];
}

export interface CliOptions {
	yes: boolean;
	tempDays: number;
	cargoDays: number;
	avdDays: number;
	snapshotDays: number;
	repoRoot: string;
	log?: string;
}

export interface TreeInspection {
	sizeBytes: number;
	newestMs: number;
	entries: number;
	unsafeReason?: string;
}

export type SweepDisposition =
	| "active"
	| "candidate"
	| "removed"
	| "deletion-failed"
	| "unsafe";

export interface SweepOutcome {
	path: string;
	disposition: SweepDisposition;
	sizeBytes: number;
	newestMs: number;
	reason?: string;
}

export interface SweepResult {
	scanned: number;
	candidates: number;
	removed: number;
	deletionFailures: number;
	skippedUnsafe: number;
	candidateBytes: number;
	removedPaths: string[];
	outcomes: SweepOutcome[];
}

export interface SweepOptions {
	now?: number;
	apply?: boolean;
	maxScanEntries?: number;
	removeEntry?: (path: string) => void;
	isLivePid?: (pid: number) => boolean;
}

export interface MachineHygieneOptions extends SweepOptions {
	repoRoot: string;
	tempDir: string;
	cargoTargetDir: string;
	avdHome: string;
	tempMaxAgeMs: number;
	cargoMaxAgeMs: number;
	avdMaxAgeMs: number;
	snapshotMaxAgeMs: number;
}

function positiveDays(value: string | undefined, flag: string): number {
	const days = Number(value);
	if (!Number.isInteger(days) || days < 1) {
		throw new Error(`${flag} requires a positive integer day count`);
	}
	return days;
}

function optionValue(argv: string[], index: number, inline: string | undefined, flag: string) {
	if (inline !== undefined) return { value: inline, next: index };
	const value = argv[index + 1];
	if (value === undefined || value.startsWith("--")) {
		throw new Error(`${flag} requires a value`);
	}
	return { value, next: index + 1 };
}

export function parseArgs(argv: string[]): CliOptions {
	const cli: CliOptions = {
		yes: false,
		tempDays: 1,
		cargoDays: 3,
		avdDays: 7,
		snapshotDays: 1,
		repoRoot: resolve(dirname(fileURLToPath(import.meta.url)), ".."),
	};
	for (let i = 0; i < argv.length; i++) {
		const equals = argv[i].indexOf("=");
		const flag = equals === -1 ? argv[i] : argv[i].slice(0, equals);
		const inline = equals === -1 ? undefined : argv[i].slice(equals + 1);
		if (flag === "--yes") {
			if (inline !== undefined) throw new Error("--yes does not take a value");
			cli.yes = true;
		}
		else if (flag === "--temp-days") {
			const parsed = optionValue(argv, i, inline, flag);
			cli.tempDays = positiveDays(parsed.value, flag);
			i = parsed.next;
		} else if (flag === "--cargo-days") {
			const parsed = optionValue(argv, i, inline, flag);
			cli.cargoDays = positiveDays(parsed.value, flag);
			i = parsed.next;
		} else if (flag === "--avd-days") {
			const parsed = optionValue(argv, i, inline, flag);
			cli.avdDays = positiveDays(parsed.value, flag);
			i = parsed.next;
		} else if (flag === "--snapshot-days") {
			const parsed = optionValue(argv, i, inline, flag);
			cli.snapshotDays = positiveDays(parsed.value, flag);
			i = parsed.next;
		} else if (flag === "--repo") {
			const parsed = optionValue(argv, i, inline, flag);
			cli.repoRoot = resolve(parsed.value);
			i = parsed.next;
		} else if (flag === "--log") {
			const parsed = optionValue(argv, i, inline, flag);
			cli.log = parsed.value;
			i = parsed.next;
		} else {
			throw new Error(`unknown argument: ${argv[i]}`);
		}
	}
	return cli;
}

export function isSafeTempPrefix(prefix: string): boolean {
	return (
		prefix.length >= 3 &&
		prefix.length <= 64 &&
		/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(prefix) &&
		!prefix.includes("..")
	);
}

function sourceFiles(root: string, maxFiles: number): string[] {
	const files: string[] = [];
	if (!existsSync(root)) return files;
	const stack = [root];
	while (stack.length && files.length < maxFiles) {
		const dir = stack.pop() as string;
		let entries;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			continue;
		}
		for (const entry of entries) {
			const path = join(dir, entry.name);
			if (entry.isDirectory()) {
				if (!SCAN_SKIPPED_DIRS.has(entry.name)) stack.push(path);
			} else if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(entry.name))) {
				files.push(path);
				if (files.length >= maxFiles) break;
			}
		}
	}
	return files;
}

interface GitSourceBlob {
	oid: string;
	path: string;
	size: number;
}

function runGit(repoRoot: string, args: string[], input?: string): Buffer {
	return execFileSync("git", ["-C", repoRoot, ...args], {
		encoding: "buffer",
		input: input === undefined ? undefined : Buffer.from(input, "utf8"),
		maxBuffer: 512 * 1024 * 1024,
	}) as Buffer;
}

function gitSourceRefs(repoRoot: string): string[] {
	const refs = new Set<string>();
	for (const candidate of ["refs/remotes/origin/master", "HEAD"]) {
		try {
			const oid = runGit(repoRoot, ["rev-parse", "--verify", candidate])
				.toString("utf8")
				.trim();
			if (/^[0-9a-f]{40,64}$/i.test(oid)) refs.add(oid);
		} catch {
			continue;
		}
	}
	return [...refs];
}

function sourceTreePath(path: string): boolean {
	return (
		SOURCE_EXTENSIONS.has(extname(path)) &&
		!path.split("/").some((segment) => SCAN_SKIPPED_DIRS.has(segment))
	);
}

function gitTreeBlobs(repoRoot: string, ref: string): GitSourceBlob[] {
	const output = runGit(repoRoot, [
		"ls-tree",
		"-r",
		"-l",
		"-z",
		ref,
		"--",
		...SOURCE_ROOTS,
	]);
	const blobs: GitSourceBlob[] = [];
	for (const record of output.toString("utf8").split("\0")) {
		if (!record) continue;
		const tab = record.indexOf("\t");
		if (tab === -1) continue;
		const [mode, type, oid, sizeText] = record.slice(0, tab).split(/\s+/);
		const path = record.slice(tab + 1);
		const size = Number(sizeText);
		if (
			mode &&
			type === "blob" &&
			/^[0-9a-f]{40,64}$/i.test(oid) &&
			Number.isInteger(size) &&
			size <= MAX_SOURCE_BYTES &&
			sourceTreePath(path)
		) {
			blobs.push({ oid, path, size });
		}
	}
	return blobs;
}

function gitBlobTexts(repoRoot: string, blobs: GitSourceBlob[]): string[] {
	const texts: string[] = [];
	for (let start = 0; start < blobs.length; start += 250) {
		const chunk = blobs.slice(start, start + 250);
		const output = runGit(
			repoRoot,
			["cat-file", "--batch"],
			`${chunk.map((blob) => blob.oid).join("\n")}\n`,
		);
		let offset = 0;
		for (let index = 0; index < chunk.length; index++) {
			const headerEnd = output.indexOf(10, offset);
			if (headerEnd === -1) throw new Error("truncated git cat-file header");
			const header = output.subarray(offset, headerEnd).toString("utf8");
			const [, type, sizeText] = header.split(/\s+/);
			offset = headerEnd + 1;
			if (type !== "blob") continue;
			const size = Number(sizeText);
			if (!Number.isInteger(size) || offset + size > output.length) {
				throw new Error("truncated git cat-file payload");
			}
			texts.push(output.subarray(offset, offset + size).toString("utf8"));
			offset += size;
			if (output[offset] === 10) offset += 1;
		}
	}
	return texts;
}

/** Read canonical source blobs so a stale or dirty checkout cannot widen/narrow ownership. */
function gitSourceTexts(repoRoot: string, maxFiles: number): string[] | null {
	if (!existsSync(join(repoRoot, ".git"))) return null;
	try {
		const refs = gitSourceRefs(repoRoot);
		if (!refs.length) return [];
		const blobs = new Map<string, GitSourceBlob>();
		for (const ref of refs) {
			for (const blob of gitTreeBlobs(repoRoot, ref)) {
				if (!blobs.has(blob.oid)) blobs.set(blob.oid, blob);
				if (blobs.size >= maxFiles) break;
			}
			if (blobs.size >= maxFiles) break;
		}
		return gitBlobTexts(repoRoot, [...blobs.values()]);
	} catch {
		return [];
	}
}

/**
 * Positive ownership evidence for temporary scratch: literal prefixes used by
 * the repository's own Node, .NET and Kotlin/Java test-scratch calls. Unsafe or
 * non-literal-looking prefixes are ignored; missing evidence only means less
 * cleanup, never broader cleanup.
 */
export function collectTempOwnership(repoRoot: string, maxFiles = 5000): TempOwnership {
	const rules = new Map<string, TempPrefixRule>();
	const guidContainers = new Set<string>();
	const addRules = (text: string, expression: RegExp, suffix: TempSuffixKind) => {
		for (const match of text.matchAll(expression)) {
			const prefix = match[1];
			if (isSafeTempPrefix(prefix)) rules.set(`${suffix}:${prefix}`, { prefix, suffix });
		}
	};
	const consumeText = (text: string) => {
		addRules(text, MKDTEMP_PREFIX, "nodeRandom");
		addRules(text, DOTNET_CONCAT_GUID, "dotnetGuid");
		addRules(text, DOTNET_INTERPOLATED_GUID, "dotnetGuid");
		addRules(text, DOTNET_CONCAT_RANDOM, "dotnetRandom");
		addRules(text, DOTNET_CREATE_TEMP_SUBDIRECTORY, "dotnetRandom");
		addRules(text, JAVA_CREATE_TEMP_DIRECTORY, "javaNumeric");
		for (const match of text.matchAll(DOTNET_TEMP_CONTAINER)) {
			if (isSafeTempPrefix(match[1])) guidContainers.add(match[1]);
		}
	};
	const canonicalTexts = gitSourceTexts(repoRoot, maxFiles);
	if (canonicalTexts !== null) {
		for (const text of canonicalTexts) consumeText(text);
	} else {
		let remaining = maxFiles;
		for (const sourceRoot of SOURCE_ROOTS) {
			const files = sourceFiles(join(repoRoot, sourceRoot), remaining);
			remaining -= files.length;
			for (const file of files) {
				let text: string;
				try {
					if (lstatSync(file).size > MAX_SOURCE_BYTES) continue;
					text = readFileSync(file, "utf8");
				} catch {
					continue;
				}
				consumeText(text);
			}
			if (remaining <= 0) break;
		}
	}
	return {
		prefixRules: [...rules.values()].sort(
			(left, right) =>
				left.prefix.localeCompare(right.prefix) || left.suffix.localeCompare(right.suffix),
		),
		guidContainers: [...guidContainers].sort(),
	};
}

function emptyResult(): SweepResult {
	return {
		scanned: 0,
		candidates: 0,
		removed: 0,
		deletionFailures: 0,
		skippedUnsafe: 0,
		candidateBytes: 0,
		removedPaths: [],
		outcomes: [],
	};
}

export function inspectTree(root: string, maxEntries = DEFAULT_SCAN_ENTRIES): TreeInspection {
	const result: TreeInspection = { sizeBytes: 0, newestMs: 0, entries: 0 };
	const stack = [root];
	while (stack.length) {
		const path = stack.pop() as string;
		let stat;
		try {
			stat = lstatSync(path);
		} catch {
			return { ...result, unsafeReason: "entry vanished or is unreadable" };
		}
		result.entries += 1;
		if (result.entries > maxEntries) {
			return { ...result, unsafeReason: "scan budget exhausted" };
		}
		if (stat.isSymbolicLink()) {
			return { ...result, unsafeReason: "contains a symbolic link or junction" };
		}
		if (stat.mtimeMs > result.newestMs) result.newestMs = stat.mtimeMs;
		if (!stat.isDirectory()) {
			result.sizeBytes += stat.size;
			continue;
		}
		let entries;
		try {
			entries = readdirSync(path, { withFileTypes: true });
		} catch {
			return { ...result, unsafeReason: "directory is unreadable" };
		}
		for (const entry of entries) stack.push(join(path, entry.name));
	}
	return result;
}

function defaultRemoveEntry(path: string): void {
	if (lstatSync(path).isSymbolicLink()) {
		throw new Error("refusing to remove a symbolic link or junction");
	}
	rmSync(path, { recursive: true, force: false });
}

/** Sweep only paths whose ownership was established by the caller. */
export function sweepOwnedPaths(
	paths: string[],
	maxAgeMs: number,
	options: SweepOptions = {},
): SweepResult {
	const now = options.now ?? Date.now();
	const removeEntry = options.removeEntry ?? defaultRemoveEntry;
	const result = emptyResult();
	for (const path of paths) {
		result.scanned += 1;
		const inspection = inspectTree(path, options.maxScanEntries ?? DEFAULT_SCAN_ENTRIES);
		const base = {
			path,
			sizeBytes: inspection.sizeBytes,
			newestMs: inspection.newestMs,
		};
		if (inspection.unsafeReason) {
			result.skippedUnsafe += 1;
			result.outcomes.push({
				...base,
				disposition: "unsafe",
				reason: inspection.unsafeReason,
			});
			continue;
		}
		if (now - inspection.newestMs <= maxAgeMs) {
			result.outcomes.push({ ...base, disposition: "active" });
			continue;
		}
		result.candidates += 1;
		result.candidateBytes += inspection.sizeBytes;
		if (!options.apply) {
			result.outcomes.push({ ...base, disposition: "candidate" });
			continue;
		}
		try {
			removeEntry(path);
			result.removed += 1;
			result.removedPaths.push(path);
			result.outcomes.push({ ...base, disposition: "removed" });
		} catch (error) {
			result.deletionFailures += 1;
			result.outcomes.push({
				...base,
				disposition: "deletion-failed",
				reason: (error as Error).message,
			});
		}
	}
	return result;
}

function candidateChildren(root: string, include: (name: string) => boolean): string[] {
	if (!existsSync(root)) return [];
	try {
		if (lstatSync(root).isSymbolicLink()) return [];
	} catch {
		return [];
	}
	let entries;
	try {
		entries = readdirSync(root, { withFileTypes: true });
	} catch {
		return [];
	}
	return entries
		.filter(
			(entry) =>
				include(entry.name) && (entry.isDirectory() || entry.isSymbolicLink()),
		)
		.map((entry) => join(root, entry.name));
}

export function isOwnedTempName(name: string, rules: TempPrefixRule[]): boolean {
	return rules.some(
		(rule) =>
			name.startsWith(rule.prefix) &&
			matchesTempSuffix(rule.suffix, name.slice(rule.prefix.length)),
	);
}

/** GUID-only children of repository-owned fixed containers such as %TEMP%/BibleOnSite. */
export function guidContainerCandidatePaths(tempDir: string, containers: string[]): string[] {
	const paths: string[] = [];
	for (const container of containers) {
		if (!isSafeTempPrefix(container)) continue;
		const root = join(tempDir, container);
		if (!existsSync(root)) continue;
		try {
			if (lstatSync(root).isSymbolicLink()) continue;
		} catch {
			continue;
		}
		let firstLevel;
		try {
			firstLevel = readdirSync(root, { withFileTypes: true });
		} catch {
			continue;
		}
		for (const entry of firstLevel) {
			if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
			const entryPath = join(root, entry.name);
			if (isDotnetGuid(entry.name)) {
				paths.push(entryPath);
				continue;
			}
			if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
			let secondLevel;
			try {
				secondLevel = readdirSync(entryPath, { withFileTypes: true });
			} catch {
				continue;
			}
			for (const child of secondLevel) {
				if (
					isDotnetGuid(child.name) &&
					(child.isDirectory() || child.isSymbolicLink())
				) {
					paths.push(join(entryPath, child.name));
				}
			}
		}
	}
	return paths;
}

export function tempCandidatePaths(tempDir: string, repoRoot: string): string[] {
	const ownership = collectTempOwnership(repoRoot);
	return [
		...new Set([
			...candidateChildren(tempDir, (name) =>
				isOwnedTempName(name, ownership.prefixRules),
			),
			...guidContainerCandidatePaths(tempDir, ownership.guidContainers),
		]),
	];
}

function isNativeAbsolute(path: string, platform: NodeJS.Platform): boolean {
	if (platform !== "win32") return path.startsWith("/");
	const driveAbsolute = path.length >= 3 &&
		isAsciiLetter(path[0]) && path[1] === ":" &&
		(path[2] === "\\" || path[2] === "/");
	return driveAbsolute || path.startsWith("\\\\");
}

/** CARGO_TARGET_DIR can leak through Git Bash as /c/... on Windows. */
export function normalizeCargoTargetDir(
	home: string,
	configured = process.env.CARGO_TARGET_DIR,
	platform: NodeJS.Platform = process.platform,
): string {
	if (configured) {
		let normalized = configured;
		const msys = normalized.match(/^\/([A-Za-z])\/(.*)$/);
		if (platform === "win32" && msys) {
			normalized = `${msys[1].toUpperCase()}:\\${msys[2].replace(/\//g, "\\")}`;
		}
		if (isNativeAbsolute(normalized, platform)) return normalized;
	}
	return join(home, ".cargo", "target");
}

export function cargoCandidatePaths(targetDir: string): string[] {
	const paths: string[] = [];
	if (!existsSync(targetDir)) return paths;
	let profiles;
	try {
		profiles = readdirSync(targetDir, { withFileTypes: true });
	} catch {
		return paths;
	}
	for (const profile of profiles) {
		if (!profile.isDirectory()) continue;
		const incremental = join(targetDir, profile.name, "incremental");
		paths.push(...candidateChildren(incremental, () => true));
	}
	return paths;
}

export function isOwnedAvdName(name: string): boolean {
	return /^bos_[A-Za-z0-9_-]+\.avd$/.test(name);
}

export function avdCandidatePaths(avdHome: string): string[] {
	return candidateChildren(avdHome, isOwnedAvdName);
}

export function pidIsLive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** The emulator lock is evidence only when its recorded PID is still alive. */
export function avdIsActive(
	avdDir: string,
	isLive: (pid: number) => boolean = pidIsLive,
): boolean {
	const lockDir = join(avdDir, "hardware-qemu.ini.lock");
	if (!existsSync(lockDir)) return false;
	let raw: string;
	try {
		raw = readFileSync(join(lockDir, "pid"), "utf8");
	} catch {
		return true; // incomplete lock state is unknown, never stale
	}
	const pid = Number(raw.trim());
	if (!Number.isInteger(pid) || pid <= 0) return true;
	return isLive(pid);
}

export function sweepAvds(
	avdHome: string,
	maxAgeMs: number,
	options: SweepOptions = {},
): SweepResult {
	const all = avdCandidatePaths(avdHome);
	const inactive: string[] = [];
	const preexisting: SweepOutcome[] = [];
	for (const path of all) {
		let linked: boolean;
		try {
			linked = lstatSync(path).isSymbolicLink();
		} catch {
			preexisting.push({
				path,
				disposition: "unsafe",
				sizeBytes: 0,
				newestMs: 0,
				reason: "entry vanished or is unreadable",
			});
			continue;
		}
		if (linked || !avdIsActive(path, options.isLivePid)) {
			inactive.push(path);
		} else {
			preexisting.push({
				path,
				disposition: "active",
				sizeBytes: 0,
				newestMs: 0,
				reason: "live emulator lock",
			});
		}
	}
	const result = sweepOwnedPaths(inactive, maxAgeMs, options);
	const preexistingUnsafe = preexisting.filter(
		(outcome) => outcome.disposition === "unsafe",
	).length;
	result.scanned += preexisting.length;
	result.skippedUnsafe += preexistingUnsafe;
	result.outcomes.push(...preexisting);
	if (!options.apply) return result;

	const removeEntry = options.removeEntry ?? defaultRemoveEntry;
	for (const avdPath of result.removedPaths) {
		const ini = join(avdHome, `${basename(avdPath, ".avd")}.ini`);
		try {
			lstatSync(ini);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
			result.deletionFailures += 1;
			result.outcomes.push({
				path: ini,
				disposition: "deletion-failed",
				sizeBytes: 0,
				newestMs: 0,
				reason: (error as Error).message,
			});
			continue;
		}
		try {
			removeEntry(ini);
		} catch (error) {
			result.deletionFailures += 1;
			result.outcomes.push({
				path: ini,
				disposition: "deletion-failed",
				sizeBytes: 0,
				newestMs: 0,
				reason: (error as Error).message,
			});
		}
	}
	return result;
}

export interface MachineHygieneResults {
	temp: SweepResult;
	cargo: SweepResult;
	avd: SweepResult;
	snapshots: SweepResult;
}

/**
 * Quickboot snapshot entries inside every inactive owned AVD. Snapshots
 * are pure boot cache — the emulator rewrites them on every close — so
 * they are swept far more aggressively than the AVDs themselves: a day
 * idle means the fast boot they buy is no longer paying for their mass
 * (snapshots measure 2.5–6 GiB per emulator, roughly half the fleet's
 * AVD footprint). An emulator with a live qemu lock is left alone: its
 * snapshot may be mid-write and its session is clearly still using it.
 */
export function avdSnapshotCandidatePaths(
	avdHome: string,
	isLive: (pid: number) => boolean = pidIsLive,
): string[] {
	const paths: string[] = [];
	for (const avd of avdCandidatePaths(avdHome)) {
		try {
			if (lstatSync(avd).isSymbolicLink()) continue;
		} catch {
			continue;
		}
		if (avdIsActive(avd, isLive)) continue;
		paths.push(...candidateChildren(join(avd, "snapshots"), () => true));
	}
	return paths;
}

export function performSweeps(options: MachineHygieneOptions): MachineHygieneResults {
	// A copy extracted outside the repository cannot infer ownership from its
	// install location; without a real checkout, the temp sweep must do nothing.
	const tempCandidates = existsSync(join(options.repoRoot, ".git"))
		? tempCandidatePaths(options.tempDir, options.repoRoot)
		: [];
	return {
		temp: sweepOwnedPaths(tempCandidates, options.tempMaxAgeMs, options),
		cargo: sweepOwnedPaths(
			cargoCandidatePaths(options.cargoTargetDir),
			options.cargoMaxAgeMs,
			options,
		),
		avd: sweepAvds(options.avdHome, options.avdMaxAgeMs, options),
		snapshots: sweepOwnedPaths(
			avdSnapshotCandidatePaths(options.avdHome, options.isLivePid),
			options.snapshotMaxAgeMs,
			options,
		),
	};
}

function formatBytes(bytes: number): string {
	if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
	if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
	return `${Math.ceil(bytes / 1024)} KiB`;
}

function reportSweep(
	label: string,
	result: SweepResult,
	log: (line: string) => void,
	now: number,
): void {
	log(
		`${label}: ownership-matched=${result.scanned} candidates=${result.candidates} ` +
			`removed=${result.removed} failed=${result.deletionFailures} ` +
			`unsafe=${result.skippedUnsafe} candidate-bytes=${formatBytes(result.candidateBytes)}`,
	);
	for (const outcome of result.outcomes
		.filter((item) => item.disposition !== "active")
		.slice(0, 100)) {
		const ageDays = outcome.newestMs
			? ` age=${((now - outcome.newestMs) / DAY_MS).toFixed(1)}d`
			: "";
		const reason = outcome.reason ? ` (${outcome.reason})` : "";
		log(
			`  ${outcome.disposition}: ${outcome.path}${ageDays} ` +
				`${formatBytes(outcome.sizeBytes)}${reason}`,
		);
	}
}

function runCli(): void {
	const cli = parseArgs(process.argv.slice(2));
	const lines: string[] = [];
	const log = (line: string) => {
		lines.push(line);
		console.log(line);
	};
	log(`machine-hygiene ${cli.yes ? "APPLY" : "DRY-RUN"} — ${new Date().toISOString()}`);
	const home = homedir();
	const now = Date.now();
	const results = performSweeps({
		repoRoot: cli.repoRoot,
		tempDir: tmpdir(),
		cargoTargetDir: normalizeCargoTargetDir(home),
		avdHome: join(home, ".android", "avd"),
		tempMaxAgeMs: cli.tempDays * DAY_MS,
		cargoMaxAgeMs: cli.cargoDays * DAY_MS,
		avdMaxAgeMs: cli.avdDays * DAY_MS,
		snapshotMaxAgeMs: cli.snapshotDays * DAY_MS,
		now,
		apply: cli.yes,
	});
	if (!existsSync(join(cli.repoRoot, ".git"))) {
		log(`temp test scratch: no repository checkout at ${cli.repoRoot}; ownership sweep skipped`);
	}
	reportSweep("temp test scratch", results.temp, log, now);
	reportSweep("cargo incremental", results.cargo, log, now);
	reportSweep("bos_* AVDs", results.avd, log, now);
	reportSweep("AVD snapshots", results.snapshots, log, now);
	if (!cli.yes) log("dry-run only; pass --yes to apply");
	if (cli.log) {
		mkdirSync(dirname(cli.log), { recursive: true });
		appendFileSync(cli.log, `${lines.join("\n")}\n`);
	}
}

if (process.argv[1]?.endsWith("machine-hygiene.mts")) {
	try {
		runCli();
	} catch (error) {
		console.error(`machine-hygiene: ${(error as Error).message}`);
		process.exit(1);
	}
}

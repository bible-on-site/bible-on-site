#!/usr/bin/env node

import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import semver from "semver";
import yargs from "yargs";
import { hideBin } from "yargs/helpers";
import {
	type ModuleConfig,
	type ModuleName,
	resolveModule,
} from "../../get-module-version.ts";
import { getReleasedVersion } from "../release/get-version.ts";

export type ReleaseNeeds = Record<
	string,
	{ result?: string; outputs?: Record<string, string> }
>;

export const moduleNames: ModuleName[] = [
	"website",
	"api",
	"app",
	"admin",
	"bulletin",
];

const repoRoot = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"../../..",
);

export function modulesToBump(
	needs: ReleaseNeeds,
	mode: "released" | "retry" | "all",
): ModuleName[] {
	const outputName = mode === "released" ? "released" : "needs_bump";
	return moduleNames.filter(
		(name) =>
			needs[`release_${name}`]?.result === "success" &&
			(needs[`release_${name}`]?.outputs?.[outputName] === "true" ||
				(mode === "all" &&
					needs[`release_${name}`]?.outputs?.released === "true")),
	);
}

export function nextReleaseVersion(
	current: string,
	released: string | null,
	force: boolean,
): string | null {
	if (!semver.valid(current)) throw new Error(`Invalid version: ${current}`);
	if (released !== null && !semver.valid(released)) {
		throw new Error(`Invalid released version: ${released}`);
	}
	if (!force && (released === null || semver.gt(current, released))) {
		return null;
	}
	const baseline =
		released !== null && semver.gt(released, current) ? released : current;
	const nextVersion = semver.inc(baseline, "patch");
	if (!nextVersion) throw new Error(`Could not bump version: ${baseline}`);
	return nextVersion;
}

export function rewritePackageVersions(
	packageText: string,
	lockText: string,
	nextVersion: string,
): { packageText: string; lockText: string } {
	const packageData = JSON.parse(packageText) as { version?: string };
	if (!packageData.version) {
		throw new Error("Missing package version field");
	}
	// bun.lock does not record the importer's own version, so there is
	// nothing to keep in sync — but requiring the bun lockfile format stops a
	// stale package-lock.json from silently passing the version bump.
	if (!/"lockfileVersion":\s*\d/.test(lockText.slice(0, 200))) {
		throw new Error("Expected bun.lock content");
	}

	const versionField = /("version"\s*:\s*")([^"]+)(")/g;
	let packageCount = 0;
	const updatedPackage = packageText.replace(
		versionField,
		(match, before, value, after) => {
			if (packageCount++ > 0) return match;
			if (value !== packageData.version)
				throw new Error("Unexpected package version field");
			return `${before}${nextVersion}${after}`;
		},
	);
	if (packageCount < 1) {
		throw new Error("Missing package version field");
	}
	return { packageText: updatedPackage, lockText };
}

/** `search` must be a global regex literal. */
function replaceOnce(
	text: string,
	search: RegExp,
	replacement: string,
): string {
	if (text.match(search)?.length !== 1) {
		throw new Error(`Expected exactly one match for ${search}`);
	}
	return text.replace(search, replacement);
}

export function rewriteCargoVersions(
	tomlText: string,
	lockText: string,
	currentVersion: string,
	nextVersion: string,
): { tomlText: string; lockText: string } {
	const name = tomlText.match(/^name\s*=\s*"([^"]+)"/m)?.[1];
	if (!name) throw new Error("Missing Cargo package name");
	const toml = tomlText.replace(
		/^version\s*=\s*"[^"]+"/m,
		`version = "${nextVersion}"`,
	);
	const lockEntry = `name = "${name}"\nversion = "${currentVersion}"`;
	if (lockText.split(lockEntry).length !== 2) {
		throw new Error(
			`Expected exactly one ${name} ${currentVersion} lock entry`,
		);
	}
	const lock = lockText.replace(
		lockEntry,
		`name = "${name}"\nversion = "${nextVersion}"`,
	);
	return { tomlText: toml, lockText: lock };
}

/** Same numbering devops/check-app-version.py enforces. */
export function rewriteAppVersions(
	csprojText: string,
	nextVersion: string,
): string {
	const [major, minor, patch] = nextVersion.split(".").map(Number);
	let text = replaceOnce(
		csprojText,
		/(<ApplicationDisplayVersion>)[^<]+(<\/ApplicationDisplayVersion>)/g,
		`$1${nextVersion}$2`,
	);
	// The Microsoft Store reserves the MSIX revision component; it stays 0 while
	// the leading display version keeps package versions strictly increasing.
	text = replaceOnce(
		text,
		/(<ApplicationVersion Condition="[^"]*== 'windows'">)\d+(<\/ApplicationVersion>)/g,
		`$1${0}$2`,
	);
	// Android versionCode and Apple CFBundleVersion share one build number that
	// also advances when a minor/major bump resets the semantic patch to zero.
	return replaceOnce(
		text,
		/(<ApplicationVersion Condition="[^"]*!= 'windows'">)\d+(<\/ApplicationVersion>)/g,
		`$1${major * 10_000_000 + minor * 100_000 + patch}$2`,
	);
}

function read(relativePath: string, cwd: string): string {
	return readFileSync(path.join(cwd, relativePath), "utf8");
}

function write(relativePath: string, text: string, cwd: string): void {
	writeFileSync(path.join(cwd, relativePath), text);
}

function writeVersion(
	module: ModuleConfig,
	currentVersion: string,
	nextVersion: string,
	cwd: string,
): void {
	function writePackage(): void {
		const lockFile = `${module.path}/bun.lock`;
		const updated = rewritePackageVersions(
			read(module.versionFile, cwd),
			read(lockFile, cwd),
			nextVersion,
		);
		write(module.versionFile, updated.packageText, cwd);
		write(lockFile, updated.lockText, cwd);
	}
	function writeCargo(): void {
		const lockFile = `${module.path}/Cargo.lock`;
		const updated = rewriteCargoVersions(
			read(module.versionFile, cwd),
			read(lockFile, cwd),
			currentVersion,
			nextVersion,
		);
		write(module.versionFile, updated.tomlText, cwd);
		write(lockFile, updated.lockText, cwd);
	}
	switch (module.name) {
		case "website":
		case "admin":
			writePackage();
			break;
		case "api":
		case "bulletin":
			writeCargo();
			break;
		case "app":
			write(
				module.versionFile,
				rewriteAppVersions(read(module.versionFile, cwd), nextVersion),
				cwd,
			);
			break;
	}
}

export function bumpModuleVersions(
	needs: ReleaseNeeds,
	mode: "released" | "retry" | "all",
	cwd = repoRoot,
	sourceSha?: string,
): string {
	const summary: string[] = [];
	for (const name of modulesToBump(needs, mode)) {
		const module = resolveModule(name);
		const currentVersion = module.extractFromFile?.(
			read(module.versionFile, cwd),
		);
		if (!currentVersion) throw new Error(`Missing ${name} version`);
		const releasedVersion = getReleasedVersion(name, cwd);
		const retry =
			mode === "retry" ||
			(mode === "all" &&
				needs[`release_${name}`]?.outputs?.needs_bump === "true");
		if (retry && sourceSha && releasedVersion) {
			const result = spawnSync(
				"git",
				[
					"merge-base",
					"--is-ancestor",
					sourceSha,
					`${module.tagPrefix}${releasedVersion}`,
				],
				{ cwd },
			);
			if (result.status === 0) {
				console.log(`${name}: latest release already contains ${sourceSha}`);
				continue;
			}
			if (result.status !== 1)
				throw new Error(
					`Cannot compare ${name} release ancestry: ${result.stderr}`,
				);
		}
		// A prior queued collision already scheduled CI for this source and version.
		// Keep the failed run visible for recovery instead of creating duplicate builds.
		if (
			retry &&
			sourceSha &&
			releasedVersion &&
			semver.gt(currentVersion, releasedVersion)
		) {
			const [commit, subject] = execFileSync(
				"git",
				["log", "-1", "--format=%H%n%s", "--", module.versionFile],
				{ cwd, encoding: "utf8" },
			)
				.trim()
				.split("\n");
			if (
				subject?.startsWith("chore(release): Bump versions to release (") &&
				subject.includes(`${name} to ${currentVersion}`)
			) {
				const covered = spawnSync(
					"git",
					["merge-base", "--is-ancestor", sourceSha, commit],
					{ cwd },
				);
				if (covered.status === 0) {
					console.log(`${name}: retry CI already scheduled by ${commit}`);
					continue;
				}
				if (covered.status !== 1)
					throw new Error(
						`Cannot compare pending retry ancestry: ${covered.stderr}`,
					);
			}
		}
		const nextVersion = nextReleaseVersion(
			currentVersion,
			releasedVersion,
			retry,
		);
		if (!nextVersion) continue;
		writeVersion(module, currentVersion, nextVersion, cwd);
		summary.push(`${name} to ${nextVersion}`);
		console.log(`Bumped ${name} ${currentVersion} -> ${nextVersion}`);
	}
	return summary.join(", ");
}

/** Reclassify release state against the exact master head being published. */
export type VersionBumpPlanRefresh = (headSha: string) => ReleaseNeeds;

/** Recompute after a competing master push; never rebase stale version edits. */
export function publishVersionBumps(
	needs: ReleaseNeeds,
	mode: "released" | "retry" | "all",
	cwd = repoRoot,
	sourceSha?: string,
	beforePush?: (attempt: number) => void,
	refreshPlan?: VersionBumpPlanRefresh,
): void {
	const git = (...args: string[]) =>
		execFileSync("git", args, { cwd, encoding: "utf8" });
	if (git("status", "--porcelain").trim())
		throw new Error("Version publisher requires a clean checkout");
	if (
		sourceSha &&
		mode !== "released" &&
		modulesToBump(needs, "retry").length
	) {
		if (!/^[a-f0-9]{40}$/.test(sourceSha))
			throw new Error("Retry source must be an immutable commit SHA");
		// An older workflow can finish after master history was replaced. A full
		// checkout of current refs then lacks its source object. Fetch that exact
		// object without restoring old refs; keep the ancestry checks below.
		const source = spawnSync(
			"git",
			["rev-parse", "--verify", "--quiet", `${sourceSha}^{commit}`],
			{ cwd, encoding: "utf8" },
		);
		if (
			source.status === 1 &&
			!source.signal &&
			!source.stdout.trim() &&
			!source.stderr.trim()
		) {
			git("fetch", "--no-tags", "origin", sourceSha);
		} else if (source.status !== 0) {
			throw new Error(`Cannot inspect retry source: ${source.stderr}`);
		}
		if (
			git("rev-parse", "--verify", `${sourceSha}^{commit}`).trim() !== sourceSha
		)
			throw new Error("Retry source resolved to another commit");
	}
	for (let attempt = 1; attempt <= 5; attempt++) {
		git(
			"fetch",
			"--tags",
			"origin",
			"+refs/heads/master:refs/remotes/origin/master",
		);
		git("reset", "--hard", "origin/master");
		const base = git("rev-parse", "HEAD").trim();
		const attemptNeeds = refreshPlan?.(base) ?? needs;
		const attemptSourceSha = refreshPlan ? base : sourceSha;
		const summary = bumpModuleVersions(
			attemptNeeds,
			mode,
			cwd,
			attemptSourceSha,
		);
		if (!summary) return;
		const message =
			mode === "released" ||
			(mode === "all" &&
				!modulesToBump(attemptNeeds, "retry").some((name) =>
					summary.includes(`${name} to `),
				))
				? `chore(release): Bump versions (${summary}) [skip ci]`
				: `chore(release): Bump versions to release (${summary})`;
		git("commit", "-n", "-am", message);
		beforePush?.(attempt);
		const pushed = spawnSync("git", ["push", "origin", "HEAD:master"], {
			cwd,
			encoding: "utf8",
		});
		if (pushed.status === 0) return;
		const remote = git("ls-remote", "origin", "refs/heads/master").split(
			/\s/,
		)[0];
		if (remote === base)
			throw new Error(`Version push failed: ${pushed.stderr}`);
		console.log(
			"Master advanced during the bump; recalculating from its new head",
		);
	}
	throw new Error("Master advanced during all five version bump attempts");
}

/**
 * A direct master push invalidates every in-flight merge-group validation
 * (issue #3973): the queue rebuilds on the new base and full CI restarts.
 * The bump publisher therefore waits until the merge queue is empty before
 * pushing. A version bump is never urgent on the scale of a validation cycle
 * (bookkeeping bumps only prepare a future release, and collision recovery
 * reschedules anything missed), while each collision costs a full matrix.
 */
export interface MergeQueueIdleIO {
	fetchEntryCount: () => Promise<number>;
	delay: (ms: number) => Promise<void>;
	now: () => number;
	log?: (message: string) => void;
}

export interface MergeQueueIdleResult {
	waitedMs: number;
	/** True when the queue stayed busy past the whole budget. */
	exhausted: boolean;
}

export interface MergeQueueIdleLimits {
	timeoutMs: number;
	busyPollMs: number;
	emptyConfirmations: number;
	confirmPollMs: number;
}

export const MERGE_QUEUE_IDLE_LIMITS: MergeQueueIdleLimits = {
	/** Bounded so the 60-minute bump job still finishes within its timeout. */
	timeoutMs: 45 * 60_000,
	busyPollMs: 60_000,
	/** Two consecutive empty reads guard a stale eventually-consistent read. */
	emptyConfirmations: 2,
	confirmPollMs: 10_000,
};

export async function awaitMergeQueueIdle(
	io: MergeQueueIdleIO,
	limits = MERGE_QUEUE_IDLE_LIMITS,
): Promise<MergeQueueIdleResult> {
	const start = io.now();
	let emptyReads = 0;
	for (;;) {
		const count = await io.fetchEntryCount();
		emptyReads = count === 0 ? emptyReads + 1 : 0;
		if (emptyReads >= limits.emptyConfirmations) {
			return { waitedMs: io.now() - start, exhausted: false };
		}
		if (count === 0) {
			io.log?.("Merge queue empty on first read; confirming once more");
		} else {
			io.log?.(
				`Merge queue holds ${count} entr${count === 1 ? "y" : "ies"}; ` +
					"delaying the version bump push so its validation is not invalidated",
			);
		}
		const waitedMs = io.now() - start;
		if (waitedMs >= limits.timeoutMs) {
			return { waitedMs, exhausted: true };
		}
		await io.delay(count === 0 ? limits.confirmPollMs : limits.busyPollMs);
	}
}

/** Validates one GraphQL mergeQueue response and returns its entry count. */
export function mergeQueueEntryCount(
	data: unknown,
	nameWithOwner: string,
): number {
	const repo = (data as { repository?: unknown })?.repository as
		| {
				nameWithOwner?: unknown;
				mergeQueue?: { entries?: { totalCount?: unknown } | null } | null;
		  }
		| undefined;
	if (!repo || repo.nameWithOwner !== nameWithOwner) {
		throw new Error("Merge queue read returned an unexpected repository");
	}
	if (repo.mergeQueue === null) {
		throw new Error("Merge queue read found no queue for the base branch");
	}
	const totalCount = repo.mergeQueue?.entries?.totalCount;
	if (typeof totalCount !== "number" || !Number.isSafeInteger(totalCount)) {
		throw new Error("Merge queue read did not include a total entry count");
	}
	return totalCount;
}

const mergeQueueQuery = (owner: string, name: string) =>
	`query { repository(owner:"${owner}",name:"${name}") { nameWithOwner ` +
	"mergeQueue(branch:\"master\") { entries(first:100) { totalCount } } } }";

/**
 * Production IO backed by the GitHub GraphQL API. Transient read failures get
 * a bounded retry; a persistent failure throws so the job goes red instead of
 * pushing blind.
 */
export function createMergeQueueIO(
	environment: {
		GITHUB_REPOSITORY?: string;
		GITHUB_TOKEN?: string;
	},
	retryDelayMs = 2_000,
): MergeQueueIdleIO {
	const repository = environment.GITHUB_REPOSITORY;
	const token = environment.GITHUB_TOKEN;
	if (!repository || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
		throw new Error("Merge queue idle check requires GITHUB_REPOSITORY");
	}
	if (!token) {
		throw new Error(
			"Merge queue idle check requires GITHUB_TOKEN; refusing to push blind",
		);
	}
	const [owner, name] = repository.split("/") as [string, string];
	const query = mergeQueueQuery(owner, name);
	async function readOnce(): Promise<number> {
		const response = await fetch("https://api.github.com/graphql", {
			method: "POST",
			headers: {
				authorization: `Bearer ${token}`,
				"content-type": "application/json",
			},
			body: JSON.stringify({ query }),
		});
		if (!response.ok) {
			throw new Error(`Merge queue read failed: HTTP ${response.status}`);
		}
		const body = (await response.json()) as {
			data?: unknown;
			errors?: unknown;
		};
		if (body.errors || !body.data) {
			throw new Error("Merge queue read returned GraphQL errors");
		}
		return mergeQueueEntryCount(body.data, repository as string);
	}
	return {
		fetchEntryCount: async () => {
			let lastError: unknown;
			for (let attempt = 1; attempt <= 3; attempt++) {
				try {
					return await readOnce();
				} catch (error) {
					lastError = error;
					await pause(retryDelayMs);
				}
			}
			throw lastError;
		},
		delay: pause,
		now: () => Date.now(),
		log: (message) => console.log(message),
	};
}

/** Thrown when the queue refilled between the idle wait and the push. */
export class MergeQueueBusyError extends Error {
	constructor(count: number) {
		super(`Merge queue refilled with ${count} entries before the push`);
		this.name = "MergeQueueBusyError";
	}
}

export type SyncExec = (
	command: string,
	args: string[],
	options: { encoding: "utf8"; env: NodeJS.ProcessEnv },
) => string;

/**
 * Final synchronous queue re-check immediately before each push attempt: the
 * async idle wait ends seconds-to-minutes before git preparation finishes, and
 * without this re-check a PR entering the queue in that window has its
 * validation invalidated by the bump push.
 */
export function assertMergeQueueEmpty(
	environment: {
		GITHUB_REPOSITORY?: string;
		GITHUB_TOKEN?: string;
	},
	exec: SyncExec = (command, args, options) =>
		execFileSync(command, args, options),
): void {
	const repository = environment.GITHUB_REPOSITORY;
	if (!repository || !environment.GITHUB_TOKEN) {
		throw new Error("Pre-push queue check requires repository and token");
	}
	const [owner, name] = repository.split("/") as [string, string];
	const output = exec("gh", ["api", "graphql", "-f", `query=${mergeQueueQuery(owner, name)}`], {
		encoding: "utf8",
		env: { ...process.env, GH_TOKEN: environment.GITHUB_TOKEN },
	});
	const body = JSON.parse(output) as { data?: unknown; errors?: unknown };
	if (body.errors || !body.data) {
		throw new Error("Pre-push queue read returned GraphQL errors");
	}
	const count = mergeQueueEntryCount(body.data, repository);
	if (count > 0) throw new MergeQueueBusyError(count);
}

/** Whether this invocation ends up pushing version bumps to master. */
export function publishesToMaster(
	publish: boolean,
	environment: {
		GITHUB_ACTIONS?: string;
		GITHUB_EVENT_NAME?: string;
		GITHUB_REF?: string;
		GITHUB_JOB?: string;
	},
): boolean {
	return (
		publish ||
		(environment.GITHUB_ACTIONS === "true" &&
			environment.GITHUB_EVENT_NAME === "push" &&
			environment.GITHUB_REF === "refs/heads/master" &&
			environment.GITHUB_JOB === "bump_versions")
	);
}

/** Older in-flight bump jobs check out master but still use two CLI steps. */
export function executeVersionBumps(
	needs: ReleaseNeeds,
	mode: "released" | "retry" | "all",
	publish: boolean,
	cwd = repoRoot,
	environment = process.env,
	refreshPlan?: VersionBumpPlanRefresh,
): string | undefined {
	const legacyPublisher =
		!publish &&
		environment.GITHUB_ACTIONS === "true" &&
		environment.GITHUB_EVENT_NAME === "push" &&
		environment.GITHUB_REF === "refs/heads/master" &&
		environment.GITHUB_JOB === "bump_versions";
	if (publish || legacyPublisher) {
		if (environment.GITHUB_ACTIONS !== "true")
			throw new Error(
				"Publishing requires a disposable GitHub Actions checkout",
			);
		publishVersionBumps(
			needs,
			legacyPublisher ? "all" : mode,
			cwd,
			environment.GITHUB_SHA,
			environment.GITHUB_TOKEN
				? () => assertMergeQueueEmpty(environment)
				: undefined,
			refreshPlan,
		);
		// No summary: the older workflow must skip its unsafe commit/rebase/push steps.
		return undefined;
	}
	return bumpModuleVersions(needs, mode, cwd);
}

export interface QueueIdlePublishDeps {
	awaitIdle: () => Promise<MergeQueueIdleResult>;
	execute: () => string | undefined;
	log: (message: string) => void;
	maxRounds: number;
}

/**
 * Executes version bumps behind the merge-queue idle gate. A queue that
 * refills during git preparation re-triggers the wait rather than pushing
 * into an active validation. A queue that never empties skips the publication;
 * the scheduled reconciliation workflow reconstructs and retries it later.
 */
export async function executeVersionBumpsWithIdleQueue(
	needs: ReleaseNeeds,
	mode: "released" | "retry" | "all",
	publish: boolean,
	environment = process.env,
	deps?: QueueIdlePublishDeps,
	refreshPlan?: VersionBumpPlanRefresh,
): Promise<string | undefined> {
	const publishing = publishesToMaster(publish, environment);
	const log = deps?.log ?? ((message: string) => console.log(message));
	const maxRounds = deps?.maxRounds ?? 3;
	const token = publishing ? environment.GITHUB_TOKEN : undefined;
	if (publishing && !token) {
		log(
			"::warning::GITHUB_TOKEN unavailable; skipping the version-bump publication because merge-queue state cannot be verified",
		);
		return undefined;
	}
	const awaitIdle =
		deps?.awaitIdle ??
		(() => awaitMergeQueueIdle(createMergeQueueIO(environment)));
	const execute =
		deps?.execute ??
		(() =>
			executeVersionBumps(
				needs,
				mode,
				publish,
				undefined,
				environment,
				refreshPlan,
			));
	for (let round = 1; ; round++) {
		if (token) {
			const idle = await awaitIdle();
			if (idle.exhausted) {
				log(
					"::warning::Merge queue stayed busy for the whole idle budget; " +
						"skipping the version-bump publication rather than invalidating its validation",
				);
				return undefined;
			}
			if (idle.waitedMs > 0) {
				log(
					`Merge queue emptied after ${Math.round(idle.waitedMs / 1000)}s; publishing`,
				);
			}
		}
		try {
			return execute();
		} catch (error) {
			if (!(error instanceof MergeQueueBusyError) || round >= maxRounds)
				throw error;
			log(
				"Merge queue refilled during publication; waiting for it to empty again",
			);
		}
	}
}

async function main(): Promise<void> {
	const { mode, publish } = await yargs(hideBin(process.argv))
		.option("mode", {
			type: "string",
			choices: ["released", "retry", "all"] as const,
			demandOption: true,
		})
		.option("publish", { type: "boolean", default: false })
		.strict()
		.parse();
	const needsJson = process.env.NEEDS_JSON;
	if (!needsJson) throw new Error("NEEDS_JSON is required");
	const needs = JSON.parse(needsJson) as ReleaseNeeds;
	const summary = await executeVersionBumpsWithIdleQueue(needs, mode, publish);
	if (summary !== undefined && process.env.GITHUB_OUTPUT)
		appendFileSync(process.env.GITHUB_OUTPUT, `summary=${summary}\n`);
}

if (
	process.argv[1] &&
	path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	main();
}

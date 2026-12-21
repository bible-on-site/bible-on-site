#!/usr/bin/env node

import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveModule, type ModuleName } from "../../get-module-version.ts";
import { withApiRetries } from "../release/gh-api.mjs";
import { detectChanges } from "./determine-changes.ts";
import {
	executeVersionBumpsWithIdleQueue,
	moduleNames,
	type ReleaseNeeds,
} from "./bump-module-versions.ts";

const repoRoot = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"../../..",
);

type ReleaseLookup = (tag: string) => { draft?: unknown } | null;
type ContainsCommit = (tag: string, sourceSha: string) => boolean;
type TagExists = (tag: string) => boolean;
type ChangedFilesSince = (tag: string, sourceSha: string) => string[];
type ReconcileExecutor = (
	needs: ReleaseNeeds,
	mode: "all",
	publish: true,
	environment: NodeJS.ProcessEnv,
) => Promise<unknown>;

export interface ReconcileVersionBumpDeps {
	fetchTags?: () => void;
	headSha?: () => string;
	releaseForTag?: ReleaseLookup;
	containsCommit?: ContainsCommit;
	tagExists?: TagExists;
	changedFilesSince?: ChangedFilesSince;
	execute?: ReconcileExecutor;
	log?: (message: string) => void;
}

/** Annotated tags peel to their commit for merge-base ancestry checks. */
export function tagContainsCommit(
	tag: string,
	sourceSha: string,
	cwd = repoRoot,
): boolean {
	const result = spawnSync(
		"git",
		["merge-base", "--is-ancestor", sourceSha, tag],
		{ cwd, encoding: "utf8" },
	);
	if (result.status === 0) return true;
	if (result.status === 1) return false;
	throw new Error(`Cannot compare ${tag} ancestry: ${result.stderr}`);
}

export function gitTagExists(tag: string, cwd = repoRoot): boolean {
	const result = spawnSync(
		"git",
		["show-ref", "--verify", "--quiet", `refs/tags/${tag}`],
		{ cwd, encoding: "utf8" },
	);
	if (result.status === 0) return true;
	if (result.status === 1) return false;
	throw new Error(`Cannot inspect ${tag}: ${result.stderr}`);
}

/** The immutable master commit represented by the current trusted checkout. */
export function gitHeadSha(cwd = repoRoot): string {
	return execFileSync("git", ["rev-parse", "HEAD"], {
		cwd,
		encoding: "utf8",
	}).trim();
}

/** Net file changes since a tag, with literal non-ASCII paths. */
export function filesChangedSince(
	tag: string,
	sourceSha: string,
	cwd = repoRoot,
): string[] {
	// --no-renames keeps a path that leaves the module visible as a deletion;
	// -z keeps non-ASCII paths literal instead of Git's C-quoted form.
	const diff = execFileSync(
		"git",
		["diff", "--name-only", "-z", "--no-renames", tag, sourceSha],
		{ cwd, encoding: "utf8" },
	);
	return diff.split("\0").filter((file) => file.length > 0);
}

function currentVersion(name: ModuleName, cwd: string): string {
	const module = resolveModule(name);
	const content = readFileSync(path.join(cwd, module.versionFile), "utf8");
	const version = module.extractFromFile?.(content);
	if (!version) throw new Error(`Missing ${name} version`);
	return version;
}

export interface ReconciliationStateDeps {
	containsCommit?: ContainsCommit;
	tagExists?: TagExists;
	changedFilesSince?: ChangedFilesSince;
}

/**
 * Reconstruct release outcomes from durable version/tag state. Release-input
 * changes after any current-version tag make the missing bump a collision
 * retry, including when a bare or draft tag hides that collision. Without
 * those changes a published tag needs only bookkeeping, while an unpublished
 * tag can still resume the release of the same module content.
 */
export function reconciliationNeeds(
	cwd: string,
	sourceSha: string,
	releaseForTag: ReleaseLookup,
	deps: ReconciliationStateDeps = {},
): ReleaseNeeds {
	if (!/^[a-f0-9]{40}$/.test(sourceSha)) {
		throw new Error("Version reconciliation requires an immutable source SHA");
	}
	const containsCommit =
		deps.containsCommit ?? ((tag, sha) => tagContainsCommit(tag, sha, cwd));
	const tagExists = deps.tagExists ?? ((tag) => gitTagExists(tag, cwd));
	const changedFilesSince =
		deps.changedFilesSince ?? ((tag, sha) => filesChangedSince(tag, sha, cwd));
	const needs: ReleaseNeeds = {};
	for (const name of moduleNames) {
		const module = resolveModule(name);
		const tag = `${module.tagPrefix}${currentVersion(name, cwd)}`;
		const release = releaseForTag(tag);
		const published = release?.draft === false;
		if (!tagExists(tag)) continue;
		const covered = containsCommit(tag, sourceSha);
		const retry =
			!covered &&
			detectChanges(changedFilesSince(tag, sourceSha))[name].module_changed;
		if (!retry && !published) continue;
		needs[`release_${name}`] = {
			result: "success",
			outputs: retry ? { needs_bump: "true" } : { released: "true" },
		};
	}
	return needs;
}

type GraphqlRun = (args: string[]) => string;

const defaultGraphqlRun: GraphqlRun = (args) =>
	execFileSync("gh", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });

/** Read all five exact release tags in one GraphQL request. */
export function createReleaseLookup(
	repository: string,
	cwd = repoRoot,
	run: GraphqlRun = defaultGraphqlRun,
): ReleaseLookup {
	const [owner, name] = repository.split("/");
	if (!owner || !name) throw new Error(`Invalid repository: ${repository}`);
	const tags = Object.fromEntries(
		moduleNames.map((moduleName) => [
			moduleName,
			`${resolveModule(moduleName).tagPrefix}${currentVersion(moduleName, cwd)}`,
		]),
	) as Record<ModuleName, string>;
	const variables = moduleNames
		.map((moduleName) => `$${moduleName}Tag: String!`)
		.join(", ");
	const fields = moduleNames
		.map(
			(moduleName) =>
				`${moduleName}: release(tagName: $${moduleName}Tag) { isDraft }`,
		)
		.join("\n");
	const query = `query($owner: String!, $name: String!, ${variables}) {
repository(owner: $owner, name: $name) {
${fields}
}
}`;
	const args = [
		"api",
		"graphql",
		"-f",
		`query=${query}`,
		"-F",
		`owner=${owner}`,
		"-F",
		`name=${name}`,
		...moduleNames.flatMap((moduleName) => [
			"-F",
			`${moduleName}Tag=${tags[moduleName]}`,
		]),
	];
	const response = JSON.parse(withApiRetries(() => run(args)));
	const repositoryData = response?.data?.repository;
	if (!repositoryData || typeof repositoryData !== "object") {
		throw new Error("GitHub release lookup returned no repository data");
	}
	const byTag = new Map<string, { draft: boolean } | null>();
	for (const moduleName of moduleNames) {
		const release = repositoryData[moduleName];
		if (release === null) {
			byTag.set(tags[moduleName], null);
			continue;
		}
		if (!release || typeof release.isDraft !== "boolean") {
			throw new Error(`Malformed GitHub release lookup for ${moduleName}`);
		}
		byTag.set(tags[moduleName], { draft: release.isDraft });
	}
	return (tag) => byTag.get(tag) ?? null;
}

/**
 * Hourly safety net for publications skipped while the merge queue stayed busy.
 * The normal master bump remains the primary path; this reconciliation only
 * derives the same durable released/collision state after that path finishes.
 */
export async function reconcileVersionBumps(
	environment = process.env,
	deps: ReconcileVersionBumpDeps = {},
	cwd = repoRoot,
): Promise<number> {
	const repository = environment.GITHUB_REPOSITORY;
	if (
		!repository ||
		!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)
	) {
		throw new Error("Version reconciliation requires GITHUB_REPOSITORY");
	}
	// A scheduled run can start long after GitHub chose its event SHA. The
	// trusted checkout is the payload that will be published, so classification
	// starts at that immutable master head rather than the stale event SHA.
	const sourceSha = (deps.headSha ?? (() => gitHeadSha(cwd)))();
	if (!/^[a-f0-9]{40}$/.test(sourceSha)) {
		throw new Error("Version reconciliation requires an immutable source SHA");
	}
	const log = deps.log ?? ((message: string) => console.log(message));
	const fetchTags =
		deps.fetchTags ??
		(() => {
			execFileSync("git", ["fetch", "--tags", "origin"], {
				cwd,
				encoding: "utf8",
			});
		});
	fetchTags();
	const stateDeps = {
		containsCommit: deps.containsCommit,
		tagExists: deps.tagExists,
		changedFilesSince: deps.changedFilesSince,
	};
	const classifyAt = (sha: string): ReleaseNeeds =>
		reconciliationNeeds(
			cwd,
			sha,
			deps.releaseForTag ?? createReleaseLookup(repository, cwd),
			stateDeps,
		);
	const needs = classifyAt(sourceSha);
	const count = Object.keys(needs).length;
	if (count === 0) {
		log("No current-version release state needs a version bump");
		return 0;
	}
	// The idle-queue wait and every rejected push can move master again. The
	// publisher invokes this after resetting to each exact candidate head, so a
	// collision retry is never classified from a different commit than it ships.
	const refreshPlan = (headSha: string) => classifyAt(headSha);
	const execute =
		deps.execute ??
		((reconciledNeeds, mode, publish, env) =>
			executeVersionBumpsWithIdleQueue(
				reconciledNeeds,
				mode,
				publish,
				env,
				undefined,
				refreshPlan,
			));
	await execute(needs, "all", true, {
		...environment,
		GITHUB_SHA: sourceSha,
	});
	return count;
}

if (
	process.argv[1] &&
	path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	reconcileVersionBumps();
}

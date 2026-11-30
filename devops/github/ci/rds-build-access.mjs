import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REGION = "il-central-1";
const SOURCE = "github-actions-build";
const SHARED_LEASE_SCHEME = "v2";
const RELEASED_HOLDER = "released";
const LOCK_BRANCH = "ci-rds-build-access-lock";
const LOCK_REF = `heads/${LOCK_BRANCH}`;
const LOCK_FULL_REF = `refs/${LOCK_REF}`;
const LOCK_MESSAGE_PREFIX = "rds-build-access-lock ";
const LOCK_TTL_MS = 5 * 60 * 1000;
const LOCK_WAIT_MS = 10 * 60 * 1000;
const LOCK_POLL_MS = 1000;
const RULE_WAIT_MS = 15 * 60 * 1000;
const RULE_POLL_MS = 15 * 1000;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function awsCli(args) {
	const output = execFileSync(
		"aws",
		[...args, "--region", REGION, "--output", "json", "--no-cli-pager"],
		{ encoding: "utf8", timeout: 20_000 },
	);
	return output.trim() ? JSON.parse(output) : {};
}

function githubCli(endpoint, { method = "GET", body } = {}) {
	const args = ["api", endpoint];
	if (method !== "GET") args.push("--method", method);
	const input = body === undefined ? undefined : JSON.stringify(body);
	if (input !== undefined) args.push("--input", "-");
	const output = execFileSync("gh", args, {
		encoding: "utf8",
		input,
		timeout: 20_000,
		maxBuffer: 4 * 1024 * 1024,
	});
	return output.trim() ? JSON.parse(output) : {};
}

export function runnerIpv4(value) {
	const ip = value.trim();
	if (isIP(ip) !== 4)
		throw new Error("Runner public IP must be one IPv4 address");
	return ip;
}

async function lookupIp() {
	const response = await fetch("https://checkip.amazonaws.com", {
		signal: AbortSignal.timeout(2000),
	});
	if (!response.ok)
		throw new Error(`Public IP lookup failed (${response.status})`);
	return response.text();
}

function context(env) {
	if (env.AWS_REGION !== REGION) throw new Error("Unexpected AWS region");
	if (!env.RDS_BUILD_ACCESS_LEASE)
		throw new Error("Missing build access lease path");
	if (!/^sg-(?:[a-f0-9]{8}|[a-f0-9]{17})$/.test(env.RDS_SECURITY_GROUP ?? ""))
		throw new Error("Invalid RDS security group");
	if (
		!/^\d+$/.test(env.GITHUB_RUN_ID ?? "") ||
		!/^\d+$/.test(env.GITHUB_RUN_ATTEMPT ?? "") ||
		!/^[\w-]+$/.test(env.GITHUB_JOB ?? "")
	)
		throw new Error("Invalid build identity");
	return {
		account: deploymentAccount(env.RDS_BUILD_ACCESS_ROLE),
		region: REGION,
		group: env.RDS_SECURITY_GROUP,
		run: env.GITHUB_RUN_ID,
		attempt: env.GITHUB_RUN_ATTEMPT,
		job: env.GITHUB_JOB,
	};
}

export function deploymentAccount(role) {
	const parts = (role ?? "").split(":");
	if (
		parts.length !== 6 ||
		parts[0] !== "arn" ||
		parts[1] !== "aws" ||
		parts[2] !== "iam" ||
		parts[3] !== "" ||
		!/^[0-9]{12}$/.test(parts[4]) ||
		!parts[5].startsWith("role/") ||
		parts[5].length <= 5
	)
		throw new Error("Invalid configured AWS deployment role");
	return parts[4];
}

async function checkAccount(aws, expected) {
	const identity = await aws(["sts", "get-caller-identity"]);
	if (identity.Account !== expected) throw new Error("Unexpected AWS account");
}

function tagsFor(lease) {
	return {
		Source: SOURCE,
		RunId: lease.run,
		RunAttempt: lease.attempt,
		Job: lease.job,
		BuildLease: lease.nonce,
	};
}

function validateLease(lease, expected) {
	const fields = new Map(Object.entries(lease));
	for (const [key, value] of Object.entries(expected)) {
		if (fields.get(key) !== value)
			throw new Error(`Build access lease ${key} mismatch`);
	}
	if (!validNonce(lease.nonce) || lease.cidr !== `${runnerIpv4(lease.ip)}/32`)
		throw new Error("Invalid build access lease");
	if (lease.ruleId && !validRuleId(lease.ruleId))
		throw new Error("Invalid security group rule ID");
}

function hex(value) {
	return [...value].every((char) => "0123456789abcdef".includes(char));
}

function validNonce(value) {
	if (typeof value !== "string" || value.length !== 36) return false;
	const parts = value.split("-");
	return (
		parts.length === 5 &&
		parts.every(
			(part, index) => part.length === [8, 4, 4, 4, 12].at(index) && hex(part),
		)
	);
}

function validRuleId(value) {
	return (
		typeof value === "string" &&
		value.length === 21 &&
		value.startsWith("sgr-") &&
		hex(value.slice(4))
	);
}

function validateSecurityGroupRuleShape(rule, lease) {
	if (
		rule.GroupOwnerId !== lease.account ||
		rule.GroupId !== lease.group ||
		rule.IsEgress !== false ||
		rule.IpProtocol !== "tcp" ||
		rule.FromPort !== 3306 ||
		rule.ToPort !== 3306 ||
		rule.CidrIpv4 !== lease.cidr ||
		!validRuleId(rule.SecurityGroupRuleId) ||
		(lease.ruleId && rule.SecurityGroupRuleId !== lease.ruleId)
	) {
		throw new Error(
			"Refusing to revoke a rule that does not match this build's lease",
		);
	}
}

function validateRuleShape(rule, lease) {
	if (ruleTags(rule).get("Source") !== SOURCE)
		throw new Error(
			"Refusing to revoke a rule that does not match this build's lease",
		);
	validateSecurityGroupRuleShape(rule, lease);
}

function validateRule(rule, lease) {
	const tags = new Map((rule.Tags ?? []).map(({ Key, Value }) => [Key, Value]));
	if (
		Object.entries(tagsFor(lease)).some(
			([key, value]) => tags.get(key) !== value,
		)
	) {
		throw new Error(
			"Refusing to revoke a rule that does not match this build's lease",
		);
	}
	validateRuleShape(rule, lease);
}

function holderKey(nonce) {
	return `BuildLease-${nonce}`;
}

function ruleTags(rule) {
	return new Map((rule.Tags ?? []).map(({ Key, Value }) => [Key, Value]));
}

function positiveId(value) {
	return (
		typeof value === "string" &&
		value.length > 0 &&
		!value.startsWith("0") &&
		[...value].every((char) => char >= "0" && char <= "9")
	);
}

function recordValue(record, key) {
	for (const [candidate, value] of Object.entries(record ?? {}))
		if (candidate === key) return value;
	return undefined;
}

function recordSet(record, key, value) {
	return Object.fromEntries([
		...Object.entries(record).filter(([candidate]) => candidate !== key),
		[key, value],
	]);
}

function recordDelete(record, key) {
	return Object.fromEntries(
		Object.entries(record).filter(([candidate]) => candidate !== key),
	);
}

function sharedLease(lease) {
	// Only website packaging may share leases. The backup role is deliberately
	// kept on the exclusive protocol because its IAM policy does not permit
	// tagging an already-existing security-group rule.
	return lease.job === "package";
}

function isSharedRule(rule) {
	return ruleTags(rule).get("LeaseScheme") === SHARED_LEASE_SCHEME;
}

function holderValue(lease) {
	return `${lease.run}/${lease.attempt}/${lease.job}`;
}

function activeHolder(value) {
	const [run, attempt, job] = (value ?? "").split("/");
	return positiveId(run) && positiveId(attempt) && /^[\w-]+$/.test(job ?? "")
		? { run, attempt, job }
		: null;
}

function holderIdentities(rule) {
	const tags = ruleTags(rule);
	const identities = [];
	for (const [key, value] of tags) {
		if (!key.startsWith("BuildLease-")) continue;
		const active = activeHolder(value);
		if (active)
			identities.push({
				nonce: key.slice("BuildLease-".length),
				...active,
			});
	}
	if (
		!isSharedRule(rule) &&
		validNonce(tags.get("BuildLease")) &&
		positiveId(tags.get("RunId")) &&
		positiveId(tags.get("RunAttempt")) &&
		tags.get("Job") &&
		!identities.some((holder) => holder.nonce === tags.get("BuildLease"))
	)
		identities.push({
			nonce: tags.get("BuildLease"),
			run: tags.get("RunId"),
			attempt: tags.get("RunAttempt"),
			job: tags.get("Job"),
		});
	return identities;
}

// AWS allows only one rule for a CIDR. Every v2 job that shares it carries an
// active holder tag; releasing overwrites that tag rather than requiring a
// DeleteTags permission neither build role currently needs.
function ruleHolders(rule) {
	return [...new Set(holderIdentities(rule).map((holder) => holder.nonce))];
}

function holderTags(lease, holders = []) {
	const tags = new Map();
	for (const holder of holders)
		tags.set(
			holderKey(holder.nonce),
			`${holder.run}/${holder.attempt}/${holder.job}`,
		);
	tags.set(holderKey(lease.nonce), holderValue(lease));
	return [...tags].map(([Key, Value]) => ({ Key, Value }));
}

function registryHolders(entry) {
	return Object.entries(entry?.holders ?? {}).map(([nonce, holder]) => ({
		nonce,
		...holder,
	}));
}

function tagCliArguments(tags) {
	return tags.map(({ Key, Value }) => `Key=${Key},Value=${Value}`);
}

function tagSpecification(lease, backupHolders = []) {
	const tags = sharedLease(lease)
		? [
				{ Key: "Source", Value: SOURCE },
				{ Key: "LeaseScheme", Value: SHARED_LEASE_SCHEME },
				...holderTags(lease, backupHolders),
			]
		: Object.entries(tagsFor(lease)).map(([Key, Value]) => ({ Key, Value }));
	return [{ ResourceType: "security-group-rule", Tags: tags }];
}

function validCommitSha(value) {
	return typeof value === "string" && /^[0-9a-f]{40}$/.test(value);
}

function lockOwner(env, nonce) {
	const owner = {
		nonce,
		run: env.GITHUB_RUN_ID,
		attempt: env.GITHUB_RUN_ATTEMPT,
		job: env.GITHUB_JOB,
	};
	if (
		!validNonce(owner.nonce) ||
		!positiveId(owner.run) ||
		!positiveId(owner.attempt) ||
		!/^[\w-]+$/.test(owner.job ?? "")
	)
		throw new Error("Invalid build access lock owner");
	return owner;
}

function validGroupId(value) {
	return (
		typeof value === "string" &&
		/^sg-(?:[a-f0-9]{8}|[a-f0-9]{17})$/.test(value)
	);
}

function validAccountId(value) {
	return typeof value === "string" && /^[0-9]{12}$/.test(value);
}

function validIpv4Cidr32(value) {
	const [ip, bits, extra] = (value ?? "").split("/");
	return bits === "32" && extra === undefined && isIP(ip) === 4;
}

function normalizedLockOwner(owner) {
	if (owner === null) return null;
	if (
		!validNonce(owner?.nonce) ||
		!positiveId(owner?.run) ||
		!positiveId(owner?.attempt) ||
		!/^[\w-]+$/.test(owner?.job ?? "")
	)
		throw new Error("Invalid build access lock owner");
	return {
		run: owner.run,
		attempt: owner.attempt,
		job: owner.job,
		nonce: owner.nonce,
	};
}

function exactFields(value, fields, message) {
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new Error(message);
	const actual = Object.keys(value);
	if (
		actual.length !== fields.length ||
		!fields.every((field) => actual.includes(field))
	)
		throw new Error(message);
}

function ruleKey(group, cidr) {
	return `${group}|${cidr}`;
}

function validateLockState(state) {
	exactFields(
		state,
		["version", "owner", "expiresAt", "rules"].slice(
			0,
			state?.version === 1 ? 3 : 4,
		),
		"Invalid build access lock state",
	);
	if (
		(state?.version !== 1 && state?.version !== 2) ||
		!Number.isSafeInteger(state.expiresAt) ||
		state.expiresAt < 0
	)
		throw new Error("Invalid build access lock state");
	const owner = normalizedLockOwner(state.owner);
	if (owner === null) {
		if (state.expiresAt !== 0) throw new Error("Invalid build access lock state");
	} else if (state.expiresAt === 0) {
		throw new Error("Invalid build access lock state");
	}
	const normalized = {
		version: 2,
		owner,
		expiresAt: state.expiresAt,
		rules: {},
	};
	if (state.version === 1) return normalized;
	if (
		!state.rules ||
		typeof state.rules !== "object" ||
		Array.isArray(state.rules) ||
		Object.keys(state.rules).length > 128
	)
		throw new Error("Invalid build access holder registry");
	const holderNonces = new Set();
	for (const key of Object.keys(state.rules).sort()) {
		const rule = recordValue(state.rules, key);
		exactFields(
			rule,
			["account", "group", "cidr", "ruleId", "holders"],
			"Invalid build access rule registry entry",
		);
		if (
			key !== ruleKey(rule.group, rule.cidr) ||
			!validAccountId(rule.account) ||
			!validGroupId(rule.group) ||
			!validIpv4Cidr32(rule.cidr) ||
			!validRuleId(rule.ruleId) ||
			!rule.holders ||
			typeof rule.holders !== "object" ||
			Array.isArray(rule.holders) ||
			Object.keys(rule.holders).length > 128
		)
			throw new Error("Invalid build access rule registry entry");
		let holders = {};
		for (const nonce of Object.keys(rule.holders).sort()) {
			if (!validNonce(nonce) || holderNonces.has(nonce))
				throw new Error("Invalid build access holder registry");
			const holder = recordValue(rule.holders, nonce);
			exactFields(
				holder,
				["run", "attempt", "job"],
				"Invalid build access holder registry entry",
			);
			if (
				!positiveId(holder.run) ||
				!positiveId(holder.attempt) ||
				!/^[\w-]+$/.test(holder.job)
			)
				throw new Error("Invalid build access holder registry entry");
			holderNonces.add(nonce);
			holders = recordSet(holders, nonce, {
				run: holder.run,
				attempt: holder.attempt,
				job: holder.job,
			});
		}
		normalized.rules = recordSet(normalized.rules, key, {
			account: rule.account,
			group: rule.group,
			cidr: rule.cidr,
			ruleId: rule.ruleId,
			holders,
		});
	}
	return normalized;
}

function stableJson(value) {
	if (value === null || typeof value !== "object") return JSON.stringify(value);
	if (Array.isArray(value))
		return `[${value.map((item) => stableJson(item)).join(",")}]`;
	return `{${Object.entries(value)
		.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
		.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
		.join(",")}}`;
}

function encodeLockState(state) {
	return LOCK_MESSAGE_PREFIX + stableJson(validateLockState(state));
}

function decodeLockState(message) {
	if (
		typeof message !== "string" ||
		!message.startsWith(LOCK_MESSAGE_PREFIX)
	)
		throw new Error("Invalid build access lock state");
	const encoded = message.slice(LOCK_MESSAGE_PREFIX.length);
	if (!encoded || encoded !== encoded.trim() || encoded.includes("\n"))
		throw new Error("Invalid build access lock state");
	let state;
	try {
		state = JSON.parse(encoded);
	} catch {
		throw new Error("Invalid build access lock state");
	}
	return validateLockState(state);
}

function freeLockState() {
	return { version: 2, owner: null, expiresAt: 0, rules: {} };
}

function registryHolder(lease) {
	return { run: lease.run, attempt: lease.attempt, job: lease.job };
}

function sameRegistryHolder(holder, lease) {
	return (
		holder?.run === lease.run &&
		holder?.attempt === lease.attempt &&
		holder?.job === lease.job
	);
}

function validateRegistryRuleUse(rule, lease) {
	if (
		rule.account !== lease.account ||
		rule.group !== lease.group ||
		rule.cidr !== lease.cidr
	)
		throw new Error("Build access holder registry does not match this lease");
}

function adoptBackupRule(state, rule, account) {
	const key = ruleKey(rule.GroupId, rule.CidrIpv4);
	if (recordValue(state.rules, key)) return validateLockState(state);
	const next = structuredClone(state);
	let holders = {};
	for (const holder of holderIdentities(rule))
		holders = recordSet(holders, holder.nonce, {
			run: holder.run,
			attempt: holder.attempt,
			job: holder.job,
		});
	next.rules = recordSet(next.rules, key, {
		account,
		group: rule.GroupId,
		cidr: rule.CidrIpv4,
		ruleId: rule.SecurityGroupRuleId,
		holders,
	});
	return validateLockState(next);
}

function upsertRegistryHolder(
	state,
	lease,
	rule,
	backupHolders = [],
	{ replaceRuleId = false } = {},
) {
	const next = structuredClone(state);
	const key = ruleKey(lease.group, lease.cidr);
	let entry = recordValue(next.rules, key);
	if (entry) {
		validateRegistryRuleUse(entry, lease);
		if (entry.ruleId !== rule.SecurityGroupRuleId) {
			if (!replaceRuleId)
				throw new Error("Build access holder registry rule ID mismatch");
			entry.ruleId = rule.SecurityGroupRuleId;
		}
	} else {
		entry = {
			account: lease.account,
			group: lease.group,
			cidr: lease.cidr,
			ruleId: rule.SecurityGroupRuleId,
			holders: {},
		};
		for (const holder of backupHolders) {
			if (holder.nonce !== lease.nonce)
				entry.holders = recordSet(entry.holders, holder.nonce, {
					run: holder.run,
					attempt: holder.attempt,
					job: holder.job,
				});
		}
		next.rules = recordSet(next.rules, key, entry);
	}
	const existing = recordValue(entry.holders, lease.nonce);
	if (existing && !sameRegistryHolder(existing, lease))
		throw new Error("Build access holder registry identity mismatch");
	entry.holders = recordSet(entry.holders, lease.nonce, registryHolder(lease));
	return validateLockState(next);
}

function findRegistryHolder(state, nonce) {
	const matches = [];
	for (const [key, rule] of Object.entries(state.rules)) {
		const holder = recordValue(rule.holders, nonce);
		if (holder) matches.push({ key, rule, holder });
	}
	if (matches.length > 1)
		throw new Error("Ambiguous build access holder registry");
	return matches[0];
}

function removeRegistryHolder(state, nonce, { pruneEmpty = false } = {}) {
	const next = structuredClone(state);
	const found = findRegistryHolder(next, nonce);
	if (!found) return { state: validateLockState(next), found: null };
	found.rule.holders = recordDelete(found.rule.holders, nonce);
	if (pruneEmpty && Object.keys(found.rule.holders).length === 0)
		next.rules = recordDelete(next.rules, found.key);
	return { state: validateLockState(next), found };
}

function removeRegistryRule(state, key) {
	const next = structuredClone(state);
	next.rules = recordDelete(next.rules, key);
	return validateLockState(next);
}

function gitEndpoint(repository, suffix) {
	return `repos/${repository}/git/${suffix}`;
}

async function initializeBuildLock(github, repository) {
	const tree = await github(gitEndpoint(repository, "trees"), {
		method: "POST",
		body: {
			tree: [
				{
					path: "README.md",
					mode: "100644",
					type: "blob",
					content:
						"RDS build access lock state is encoded in commit messages.\n",
				},
			],
		},
	});
	if (!validCommitSha(tree?.sha)) throw new Error("Invalid lock tree receipt");
	const commit = await github(gitEndpoint(repository, "commits"), {
		method: "POST",
		body: {
			message: encodeLockState(freeLockState()),
			tree: tree.sha,
			parents: [],
		},
	});
	if (!validCommitSha(commit?.sha))
		throw new Error("Invalid lock commit receipt");
	try {
		const reference = await github(gitEndpoint(repository, "refs"), {
			method: "POST",
			body: { ref: LOCK_FULL_REF, sha: commit.sha },
		});
		if (reference?.object?.sha !== commit.sha)
			throw new Error("Invalid lock reference receipt");
	} catch (error) {
		// Exactly one concurrent initializer wins the reference creation race.
		if (!/already exists/i.test(error.message)) throw error;
	}
}

async function readExistingBuildLock(github, repository) {
	let reference;
	try {
		reference = await github(gitEndpoint(repository, `ref/${LOCK_REF}`));
	} catch (error) {
		if (/Not Found|HTTP 404/i.test(error.message)) return null;
		throw error;
	}
	const sha = reference?.object?.sha;
	if (reference?.object?.type !== "commit" || !validCommitSha(sha))
		throw new Error("Invalid build access lock reference");
	const commit = await github(gitEndpoint(repository, `commits/${sha}`));
	if (!validCommitSha(commit?.tree?.sha))
		throw new Error("Invalid build access lock commit");
	return {
		sha,
		tree: commit.tree.sha,
		state: decodeLockState(commit.message),
	};
}

async function readBuildLock(github, repository) {
	for (;;) {
		const head = await readExistingBuildLock(github, repository);
		if (head) return head;
		await initializeBuildLock(github, repository);
	}
}


async function appendBuildLockState(github, repository, head, state) {
	const commit = await github(gitEndpoint(repository, "commits"), {
		method: "POST",
		body: {
			message: encodeLockState(state),
			tree: head.tree,
			parents: [head.sha],
		},
	});
	if (!validCommitSha(commit?.sha))
		throw new Error("Invalid lock transition receipt");
	try {
		const updated = await github(gitEndpoint(repository, `refs/${LOCK_REF}`), {
			method: "PATCH",
			body: { sha: commit.sha, force: false },
		});
		if (updated?.object?.sha !== commit.sha)
			throw new Error("Invalid lock update receipt");
		return true;
	} catch (error) {
		// A non-fast-forward update is the compare-and-swap loss that serializes
		// competing holders. Any other failure is a real repository/API failure.
		if (/fast.?forward/i.test(error.message)) return false;
		throw error;
	}
}

async function acquireBuildAccessLock(
	env,
	nonce,
	{ github, now, sleep },
) {
	const repository = buildRepository(env);
	const owner = lockOwner(env, nonce);
	const deadline = now() + LOCK_WAIT_MS;
	for (;;) {
		const head = await readBuildLock(github, repository);
		const current = now();
		if (!head.state.owner || head.state.expiresAt <= current) {
			const state = validateLockState({
				...structuredClone(head.state),
				owner,
				expiresAt: current + LOCK_TTL_MS,
			});
			const acquired = await appendBuildLockState(
				github,
				repository,
				head,
				state,
			);
			if (acquired) return { repository, owner, state };
		}
		if (current >= deadline)
			throw new Error("Timed out waiting for the RDS build access lock");
		await sleep(LOCK_POLL_MS);
	}
}

function sameLockOwner(left, right) {
	return (
		left?.nonce === right?.nonce &&
		left?.run === right?.run &&
		left?.attempt === right?.attempt &&
		left?.job === right?.job
	);
}

async function writeLockedBuildAccessState(
	env,
	lock,
	state,
	{ github, now, sleep },
) {
	const deadline = now() + LOCK_WAIT_MS;
	for (;;) {
		const head = await readBuildLock(github, lock.repository);
		if (!sameLockOwner(head.state.owner, lock.owner))
			throw new Error("RDS build access lock ownership changed before registry write");
		const current = now();
		const next = validateLockState({
			...structuredClone(state),
			owner: lock.owner,
			expiresAt: current + LOCK_TTL_MS,
		});
		if (await appendBuildLockState(github, lock.repository, head, next))
			return next;
		if (current >= deadline)
			throw new Error("Timed out writing the RDS build access registry");
		await sleep(LOCK_POLL_MS);
	}
}

async function releaseBuildAccessLock(
	env,
	lock,
	state,
	{ github, now, sleep },
) {
	const deadline = now() + LOCK_WAIT_MS;
	for (;;) {
		const head = await readBuildLock(github, lock.repository);
		if (!sameLockOwner(head.state.owner, lock.owner))
			throw new Error("RDS build access lock ownership changed before release");
		const released = validateLockState({
			...structuredClone(state),
			owner: null,
			expiresAt: 0,
		});
		if (await appendBuildLockState(github, lock.repository, head, released))
			return;
		if (now() >= deadline)
			throw new Error("Timed out releasing the RDS build access lock");
		await sleep(LOCK_POLL_MS);
	}
}

/**
 * Serialize registry reads and writes with Git's atomic fast-forward ref update.
 * The callback receives a transaction whose writes remain owned by this holder;
 * the final registry state is released in one compare-and-swap transition.
 */
async function withBuildAccessLock(env, nonce, operation, dependencies) {
	const lock = await acquireBuildAccessLock(env, nonce, dependencies);
	const current = { state: lock.state };
	const transaction = {
		read: () => structuredClone(current.state),
		write: async (state) => {
			current.state = await writeLockedBuildAccessState(
				env,
				lock,
				state,
				dependencies,
			);
		},
	};
	let result;
	let failure;
	try {
		result = await operation(transaction);
	} catch (error) {
		failure = error;
	}
	let releaseFailure;
	try {
		await releaseBuildAccessLock(env, lock, current.state, dependencies);
	} catch (error) {
		releaseFailure = error;
	}
	if (failure && releaseFailure)
		throw new AggregateError(
			[failure, releaseFailure],
			"RDS access operation and lock release failed",
		);
	if (failure) throw failure;
	if (releaseFailure) throw releaseFailure;
	return result;
}

async function describeRuleById(aws, group, ruleId) {
	const rules = recoveryRules(
		await aws([
			"ec2",
			"describe-security-group-rules",
			"--filters",
			`Name=group-id,Values=${group}`,
			`Name=security-group-rule-id,Values=${ruleId}`,
		]),
	);
	if (rules.length > 1) throw new Error("Ambiguous build access rule");
	return rules[0];
}

async function revokeRule(aws, lease, rule) {
	const revoked = await aws([
		"ec2",
		"revoke-security-group-ingress",
		"--group-id",
		lease.group,
		"--security-group-rule-ids",
		rule.SecurityGroupRuleId,
	]);
	if (revoked.Return !== true)
		throw new Error("AWS did not confirm build access removal");
	if (await describeRuleById(aws, lease.group, rule.SecurityGroupRuleId))
		throw new Error("Build access rule still present after removal");
}

/**
 * Release a holder using the lock-branch registry as the only membership test.
 * EC2 holder tags are copied into a missing registry entry as backup recovery
 * data, but once the entry exists their freshness never decides revocation.
 */
async function releaseSharedHolder(aws, lease, rule, transaction) {
	let state = transaction.read();
	const registered = rule
		? recordValue(state.rules, ruleKey(lease.group, lease.cidr))
		: findRegistryHolder(state, lease.nonce)?.rule;
	if (registered) validateRegistryRuleUse(registered, lease);
	let replacement = false;
	if (rule) {
		const shapeLease = {
			...lease,
			ruleId: rule.SecurityGroupRuleId,
		};
		validateSecurityGroupRuleShape(rule, shapeLease);
		if (!registered) {
			// An unregistered rule is adopted only from a complete backup receipt.
			// A registry-backed rule needs no fresh scheme/tag read: rule shape is
			// immutable after creation, and membership comes from the lock state.
			validateRuleShape(rule, shapeLease);
			if (!isSharedRule(rule))
				throw new Error("Exclusive build access must not use shared release");
		} else if (registered.ruleId !== rule.SecurityGroupRuleId) {
			// A replacement grant can be interrupted after AWS creates the rule but
			// before the registry write. Adopt the live replacement only when the
			// registered rule is independently absent and every registered holder
			// has an exact backup receipt on the replacement.
			validateRuleShape(rule, shapeLease);
			if (!isSharedRule(rule))
				throw new Error("Exclusive build access must not replace a shared lease");
			if (await describeRuleById(aws, registered.group, registered.ruleId))
				throw new Error("Build access holder registry rule still present");
			const receipts = new Map(
				holderIdentities(rule).map((holder) => [holder.nonce, holder]),
			);
			for (const [nonce, holder] of Object.entries(registered.holders)) {
				const receipt = receipts.get(nonce);
				if (!receipt || !sameRegistryHolder(receipt, holder))
					throw new Error("Missing build access replacement holder receipt");
			}
			const leaseReceipt = receipts.get(lease.nonce);
			if (!leaseReceipt || !sameRegistryHolder(leaseReceipt, lease))
				throw new Error("Missing build access replacement holder receipt");
			replacement = true;
		}
	}
	if (rule) {
		state = upsertRegistryHolder(
			state,
			lease,
			rule,
			holderIdentities(rule),
			{ replaceRuleId: replacement },
		);
		if (!registered || replacement) {
			// Backup adoption and replacement reconciliation are committed before
			// any membership decision, so the revoke path below always reads a
			// lock-state holder set for the live rule.
			await transaction.write(state);
		}
	} else if (!findRegistryHolder(state, lease.nonce)) {
		return "missing";
	}
	const removed = removeRegistryHolder(state, lease.nonce, { pruneEmpty: true });
	if (!removed.found) throw new Error("Missing build access registry lease");
	const remaining = Object.keys(removed.found.rule.holders).length;
	if (remaining) {
		if (rule)
			await aws([
				"ec2",
				"create-tags",
				"--resources",
				rule.SecurityGroupRuleId,
				"--tags",
				`Key=${holderKey(lease.nonce)},Value=${RELEASED_HOLDER}`,
			]);
		await transaction.write(removed.state);
		return rule ? "released" : "missing";
	}
	if (rule) await revokeRule(aws, lease, rule);
	await transaction.write(removed.state);
	return rule ? "revoked" : "missing";
}

// Journal the random ownership tag before requesting access. Cleanup can recover
// a successful grant even if the CLI response or the subsequent receipt write fails.
export async function grantAccess(
	env,
	{
		aws = awsCli,
		publicIp = lookupIp,
		nonce = randomUUID,
		github = githubCli,
		now = () => Date.now(),
		sleep = pause,
	} = {},
) {
	const expected = context(env);
	const ip = runnerIpv4(await publicIp());
	const lease = { ...expected, ip, cidr: `${ip}/32`, nonce: nonce() };
	validateLease(lease, expected);
	await checkAccount(aws, expected.account);
	writeFileSync(env.RDS_BUILD_ACCESS_LEASE, `${JSON.stringify(lease)}\n`, {
		flag: "wx",
		mode: 0o600,
	});
	const writeReceipt = () => {
		// Keep the write-ahead journal intact if writing the full receipt fails.
		const receiptPath = `${env.RDS_BUILD_ACCESS_LEASE}.receipt`;
		writeFileSync(receiptPath, `${JSON.stringify(lease)}\n`, {
			flag: "wx",
			mode: 0o600,
		});
		renameSync(receiptPath, env.RDS_BUILD_ACCESS_LEASE);
	};
	const findCidrRule = async () => {
		const matches = (await taggedBuildRules(aws, [lease.group])).filter(
			(rule) => rule.CidrIpv4 === lease.cidr,
		);
		if (matches.length > 1) throw new Error("Ambiguous build access rule");
		return matches[0];
	};
	const joinTags = (holders = []) =>
		tagCliArguments([
			{ Key: "Source", Value: SOURCE },
			{ Key: "LeaseScheme", Value: SHARED_LEASE_SCHEME },
			...holderTags(lease, holders),
		]);
	const joinSharedRule = async (
		rule,
		transaction,
		{ replaceRuleId = false, preservedHolders = [] } = {},
	) => {
		lease.ruleId = rule.SecurityGroupRuleId;
		validateRuleShape(rule, lease);
		await aws([
			"ec2",
			"create-tags",
			"--resources",
			lease.ruleId,
			"--tags",
			...joinTags(preservedHolders),
		]);
		await transaction.write(
			upsertRegistryHolder(
				transaction.read(),
				lease,
				rule,
				holderIdentities(rule),
				{ replaceRuleId },
			),
		);
	};
	const joinRegisteredRule = async (entry, rule, transaction) => {
		validateRegistryRuleUse(entry, lease);
		lease.ruleId = entry.ruleId;
		validateSecurityGroupRuleShape(rule, lease);
		await aws([
			"ec2",
			"create-tags",
			"--resources",
			entry.ruleId,
			"--tags",
			...joinTags(registryHolders(entry)),
		]);
		await transaction.write(
			upsertRegistryHolder(transaction.read(), lease, rule),
		);
	};
	const usableExistingRule = (rule) => {
		if (!rule) return false;
		validateRuleShape(rule, { ...lease, ruleId: rule.SecurityGroupRuleId });
		return sharedLease(lease) && isSharedRule(rule);
	};
	const attemptAccess = async (transaction) => {
		let missingRegistered = null;
		if (sharedLease(lease)) {
			const registered = recordValue(
				transaction.read().rules,
				ruleKey(lease.group, lease.cidr),
			);
			if (registered) {
				validateRegistryRuleUse(registered, lease);
				const registeredRule = await describeRuleById(
					aws,
					lease.group,
					registered.ruleId,
				);
				if (registeredRule) {
					await joinRegisteredRule(registered, registeredRule, transaction);
					return true;
				}
				const existing = recordValue(registered.holders, lease.nonce);
				if (existing && !sameRegistryHolder(existing, lease))
					throw new Error("Build access holder registry identity mismatch");
				missingRegistered = registered;
			}
		}
		const preservedHolders = missingRegistered
			? registryHolders(missingRegistered)
			: [];
		const replacement = {
			replaceRuleId: Boolean(missingRegistered),
			preservedHolders,
		};
		let rule = await findCidrRule();
		if (rule) {
			if (!usableExistingRule(rule)) return false;
			await joinSharedRule(rule, transaction, replacement);
			return true;
		}
		let response;
		try {
			response = await aws([
				"ec2",
				"authorize-security-group-ingress",
				"--group-id",
				lease.group,
				"--protocol",
				"tcp",
				"--port",
				"3306",
				"--cidr",
				lease.cidr,
				"--tag-specifications",
				JSON.stringify(tagSpecification(lease, preservedHolders)),
			]);
		} catch (error) {
			if (!/InvalidPermission\.Duplicate/.test(error.message)) throw error;
			rule = await findCidrRule();
			if (!rule) throw error;
			if (!usableExistingRule(rule)) return false;
			await joinSharedRule(rule, transaction, replacement);
			return true;
		}
		if (response.Return !== true || response.SecurityGroupRules?.length !== 1)
			throw new Error("Missing successful security group rule receipt");
		[rule] = response.SecurityGroupRules;
		lease.ruleId = rule.SecurityGroupRuleId;
		if (sharedLease(lease)) {
			validateRuleShape(rule, lease);
			if (!isSharedRule(rule))
				throw new Error("Missing shared build access rule receipt");
			await transaction.write(
				upsertRegistryHolder(transaction.read(), lease, rule, [], {
					replaceRuleId: replacement.replaceRuleId,
				}),
			);
		} else {
			validateRule(rule, lease);
		}
		return true;
	};
	const deadline = now() + RULE_WAIT_MS;
	for (;;) {
		const existing = await findCidrRule();
		if (existing && !usableExistingRule(existing)) {
			if (now() >= deadline)
				throw new Error("Timed out waiting for an exclusive RDS access rule");
			await sleep(RULE_POLL_MS);
			continue;
		}
		const dependencies = { github, now, sleep };
		const acquired = sharedLease(lease)
			? await withBuildAccessLock(
					env,
					lease.nonce,
					attemptAccess,
					dependencies,
				)
			: await attemptAccess();
		if (acquired) break;
		if (now() >= deadline)
			throw new Error("Timed out waiting for an exclusive RDS access rule");
		await sleep(RULE_POLL_MS);
	}
	writeReceipt();
	console.log(
		`Granted build access with ${sharedLease(lease) ? "leased" : "owned"} rule ${lease.ruleId}`,
	);
	return lease;
}

export async function cleanupAccess(
	env,
	{
		aws = awsCli,
		github = githubCli,
		now = () => Date.now(),
		sleep = pause,
	} = {},
) {
	let lease;
	try {
		lease = JSON.parse(readFileSync(env.RDS_BUILD_ACCESS_LEASE, "utf8"));
	} catch (error) {
		if (error.code === "ENOENT") return;
		throw error;
	}
	validateLease(lease, context(env));
	await checkAccount(aws, lease.account);
	const findLeaseRules = async () =>
		(await taggedBuildRules(aws, [lease.group])).filter(
			(rule) =>
				ruleHolders(rule).includes(lease.nonce) ||
				(lease.ruleId && rule.SecurityGroupRuleId === lease.ruleId),
		);
	const release = async (transaction) => {
		const registered = transaction
			? findRegistryHolder(transaction.read(), lease.nonce)
			: null;
		let rule;
		if (registered) {
			rule = await describeRuleById(
				aws,
				registered.rule.group,
				registered.rule.ruleId,
			);
		} else {
			const rules = await findLeaseRules();
			if (rules.length > 1) throw new Error("Ambiguous build access ownership");
			rule = rules[0];
		}
		if (!rule && !registered) return;
		if (rule && !isSharedRule(rule) && !registered) {
			validateRule(rule, lease);
			await revokeRule(aws, lease, rule);
			console.log(`Removed owned build access rule ${rule.SecurityGroupRuleId}`);
			return;
		}
		const result = await releaseSharedHolder(aws, lease, rule, transaction);
		if (result === "revoked")
			console.log(`Removed owned build access rule ${rule.SecurityGroupRuleId}`);
		else if (result === "released")
			console.log(
				`Released build access lease on shared rule ${rule.SecurityGroupRuleId}`,
			);
	};
	if (!sharedLease(lease)) {
		await release();
		return;
	}
	await withBuildAccessLock(env, lease.nonce, release, { github, now, sleep });
}

function buildRepository(env) {
	const repository = env.GITHUB_REPOSITORY;
	if (
		!/^[\w.-]+\/[\w.-]+$/.test(repository ?? "") ||
		repository.split("/").some((part) => part === "." || part === "..")
	)
		throw new Error("Invalid completed build identity");
	return repository;
}

function buildAttempt(run, attempt) {
	if (!positiveId(run) || !positiveId(attempt))
		throw new Error("Invalid completed build identity");
	return { run, attempt };
}

function buildIdentity(env) {
	return {
		repository: buildRepository(env),
		...buildAttempt(
			env.RDS_BUILD_TARGET_RUN_ID,
			env.RDS_BUILD_TARGET_RUN_ATTEMPT,
		),
	};
}

/** Read the exact completed attempt, including every job before allowing cleanup. */
export async function completedBuildRun(env, { github = githubCli } = {}) {
	const { repository, run, attempt } = buildIdentity(env);
	return completedBuild(repository, run, attempt, { github });
}

async function completedBuild(
	repository,
	run,
	attempt,
	{ github = githubCli } = {},
) {
	const prefix = `repos/${repository}/actions/runs/${run}/attempts/${attempt}`;
	let metadata;
	try {
		metadata = await github(prefix);
	} catch (error) {
		// A deleted CI run cannot be verified and no longer needs access; the
		// sweep keeps its leases reported rather than aborting other builds.
		// Any other GitHub failure still fails the run like cleanup-run.
		if (!/Not Found|HTTP 404/i.test(error.message)) throw error;
		throw new Error(
			`Completed CI attempt ${run}/${attempt} is no longer recorded`,
		);
	}
	if (
		String(metadata.id) !== run ||
		String(metadata.run_attempt) !== attempt ||
		metadata.name !== "Continuous Integration" ||
		metadata.path?.split("@")[0] !== ".github/workflows/ci.yml" ||
		metadata.repository?.full_name !== repository ||
		metadata.head_repository?.full_name !== repository ||
		metadata.status !== "completed" ||
		!metadata.conclusion ||
		!/^[a-f0-9]{40}$/.test(metadata.head_sha ?? "")
	)
		throw new Error("Cleanup requires the repository's completed CI attempt");
	const jobs = [];
	const ids = new Set();
	let total;
	for (let page = 1; page <= 10; page++) {
		const result = await github(`${prefix}/jobs?per_page=100&page=${page}`);
		total ??= result.total_count;
		if (
			!Number.isSafeInteger(total) ||
			total < 0 ||
			total > 1_000 ||
			result.total_count !== total ||
			!Array.isArray(result.jobs) ||
			result.jobs.length > 100
		)
			throw new Error("Invalid CI job inventory");
		for (const job of result.jobs) {
			if (
				!Number.isSafeInteger(job.id) ||
				ids.has(job.id) ||
				String(job.run_id) !== run ||
				String(job.run_attempt) !== attempt ||
				job.head_sha !== metadata.head_sha ||
				job.status !== "completed" ||
				!job.conclusion
			)
				throw new Error(
					"CI jobs are active, incomplete or belong to another attempt",
				);
			ids.add(job.id);
			jobs.push(job);
		}
		if (jobs.length === total)
			return { repository, run, attempt, source: metadata.head_sha, jobs };
		if (jobs.length > total || result.jobs.length === 0)
			throw new Error("Incomplete CI job inventory");
	}
	throw new Error("CI job inventory exceeds the cleanup bound");
}

function recoveryRules(response) {
	if (!Array.isArray(response?.SecurityGroupRules) || response.NextToken)
		throw new Error("Missing or incomplete build access rule inventory");
	return response.SecurityGroupRules;
}

async function databaseGroups(aws, account) {
	const database = await aws([
		"rds",
		"describe-db-instances",
		"--db-instance-identifier",
		"tanah-mysql",
	]);
	const instance = database.DBInstances?.[0];
	if (
		database.Marker ||
		database.DBInstances?.length !== 1 ||
		instance.DBInstanceIdentifier !== "tanah-mysql" ||
		instance.DBInstanceArn !==
			`arn:aws:rds:${REGION}:${account}:db:tanah-mysql` ||
		!Array.isArray(instance.VpcSecurityGroups) ||
		!instance.VpcSecurityGroups.length
	)
		throw new Error("Unexpected database security group inventory");
	const groups = instance.VpcSecurityGroups.map((group) => {
		if (
			group.Status !== "active" ||
			!/^sg-(?:[a-f0-9]{8}|[a-f0-9]{17})$/.test(group.VpcSecurityGroupId)
		)
			throw new Error("Unexpected database security group");
		return group.VpcSecurityGroupId;
	});
	if (new Set(groups).size !== groups.length)
		throw new Error("Duplicate database security group");
	return groups;
}

function recoveryLease(rule, group, account, build, identity) {
	identity ??= holderIdentities(rule).find(
		(holder) => holder.run === build.run && holder.attempt === build.attempt,
	);
	if (!identity) throw new Error("Rule does not belong to this build");
	const expected = {
		account,
		region: REGION,
		group,
		run: build.run,
		attempt: build.attempt,
	};
	const lease = {
		...expected,
		job: identity.job,
		nonce: identity.nonce,
		ip: rule.CidrIpv4?.split("/")[0],
		cidr: rule.CidrIpv4,
		ruleId: rule.SecurityGroupRuleId,
	};
	if (isSharedRule(rule)) validateRuleShape(rule, lease);
	else validateRule(rule, lease);
	validateWebsitePackageLease(lease, expected, build);
	return lease;
}

function validateWebsitePackageLease(lease, expected, build) {
	if (
		lease.job !== "package" ||
		!build.jobs.some((job) =>
			/^Package Website(?: ARM64)? \/ Package$/.test(job.name),
		)
	)
		throw new Error("Rule does not belong to a completed website build");
	validateLease(lease, expected);
}

function registryLease(entry, nonce, holder, build) {
	const expected = {
		account: entry.account,
		region: REGION,
		group: entry.group,
		run: build.run,
		attempt: build.attempt,
	};
	const lease = {
		...expected,
		job: holder.job,
		nonce,
		ip: entry.cidr.split("/")[0],
		cidr: entry.cidr,
		ruleId: entry.ruleId,
		registry: true,
	};
	validateWebsitePackageLease(lease, expected, build);
	return lease;
}

function registryLeasesForBuild(state, groups, build) {
	const allowed = new Set(groups);
	const leases = [];
	for (const rule of Object.values(state.rules)) {
		if (!allowed.has(rule.group)) continue;
		for (const [nonce, holder] of Object.entries(rule.holders)) {
			if (holder.run !== build.run || holder.attempt !== build.attempt) continue;
			leases.push(registryLease(rule, nonce, holder, build));
		}
	}
	return leases;
}

function mergeRecoveryLeases(...leaseLists) {
	const byNonce = new Map();
	for (const lease of leaseLists.flat()) {
		const existing = byNonce.get(lease.nonce);
		if (!existing) {
			byNonce.set(lease.nonce, lease);
			continue;
		}
		for (const field of [
			"account",
			"group",
			"run",
			"attempt",
			"job",
			"cidr",
		])
			if (recordValue(existing, field) !== recordValue(lease, field))
				throw new Error("Ambiguous website build access ownership");
		if (recordValue(existing, "ruleId") !== recordValue(lease, "ruleId")) {
			// AWS permits only one live rule for the CIDR. Keep the authoritative
			// registry ID primary and the EC2 observation as a replacement
			// candidate; their relative freshness is resolved under the lock.
			if (Boolean(existing.registry) === Boolean(lease.registry))
				throw new Error("Ambiguous website build access ownership");
			const backupLease = existing.registry ? lease : existing;
			const registryLease = existing.registry ? existing : lease;
			byNonce.set(lease.nonce, {
				...registryLease,
				backupRuleId: backupLease.ruleId,
				registry: true,
			});
			continue;
		}
		existing.registry ||= lease.registry;
	}
	return uniqueLeases([...byNonce.values()]);
}

async function readBuildAccessRegistry(env, github) {
	return (
		(await readExistingBuildLock(github, buildRepository(env)))?.state ??
		freeLockState()
	);
}

function recoveryLeasesForBuild(rules, account, build) {
	const leases = [];
	const seen = new Set();
	for (const rule of rules) {
		for (const identity of holderIdentities(rule).filter(
			(holder) => holder.run === build.run && holder.attempt === build.attempt,
		)) {
			if (seen.has(identity.nonce)) continue;
			seen.add(identity.nonce);
			leases.push(
				recoveryLease(rule, rule.GroupId, account, build, identity),
			);
		}
	}
	return uniqueLeases(leases);
}

async function completedBuildLeases(aws, groups, account, build) {
	const matches = [];
	for (const group of groups) {
		const rules = recoveryRules(
			await aws([
				"ec2",
				"describe-security-group-rules",
				"--filters",
				`Name=group-id,Values=${group}`,
				`Name=tag:Source,Values=${SOURCE}`,
			]),
		);
		for (const rule of rules)
			if (rule.GroupId !== group)
				throw new Error("Unexpected build access rule inventory");
		matches.push(
			...rules.filter((rule) =>
				holderIdentities(rule).some(
					(holder) =>
						holder.run === build.run && holder.attempt === build.attempt,
				),
			),
		);
	}
	return recoveryLeasesForBuild(matches, account, build);
}

async function revokeOwnedLeases(
	env,
	aws,
	leases,
	{ github, now, sleep },
) {
	const removed = [];
	for (const lease of leases) {
		const probe = await describeRuleById(aws, lease.group, lease.ruleId);
		let revoked = false;
		if (probe && !lease.registry && !isSharedRule(probe)) {
			// Exclusive rules are never adopted by the shared protocol, so their
			// direct revocation cannot cut off a holder that joined them.
			validateRule(probe, lease);
			await revokeRule(aws, lease, probe);
			revoked = true;
		} else {
			let releaseRuleId = lease.ruleId;
			const release = async (transaction) => {
				// The merged lease can be minutes old. Probe the holder rule that is
				// current in this locked registry first, then fall back to the EC2
				// backup candidate only when that authoritative ID is absent.
				const registered = findRegistryHolder(
					transaction.read(),
					lease.nonce,
				)?.rule;
				const currentRuleId = registered?.ruleId ?? lease.ruleId;
				let rule = currentRuleId
					? await describeRuleById(aws, lease.group, currentRuleId)
					: undefined;
				if (!rule && lease.backupRuleId && lease.backupRuleId !== currentRuleId)
					rule = await describeRuleById(
						aws,
						lease.group,
						lease.backupRuleId,
					);
				releaseRuleId = rule?.SecurityGroupRuleId ?? currentRuleId;
				return (
					(await releaseSharedHolder(aws, lease, rule, transaction)) ===
					"revoked"
				);
			};
			revoked = await withBuildAccessLock(env, lease.nonce, release, {
				github,
				now,
				sleep,
			});
			if (revoked) removed.push(releaseRuleId);
			continue;
		}
		if (revoked) removed.push(lease.ruleId);
	}
	return removed;
}

/** Recover access even when a lost runner could not execute its post steps. */
export async function cleanupCompletedBuild(
	env,
	{
		aws = awsCli,
		github = githubCli,
		now = () => Date.now(),
		sleep = pause,
	} = {},
) {
	const build = await completedBuildRun(env, { github });
	if (env.AWS_REGION !== REGION) throw new Error("Unexpected AWS region");
	const account = deploymentAccount(env.RDS_BUILD_ACCESS_ROLE);
	await checkAccount(aws, account);
	const groups = await databaseGroups(aws, account);
	// Validate the entire backup and authoritative inventory before revoking any rule.
	const registry = await readBuildAccessRegistry(env, github);
	const leases = mergeRecoveryLeases(
		registryLeasesForBuild(registry, groups, build),
		await completedBuildLeases(aws, groups, account, build),
	);
	const removed = await revokeOwnedLeases(env, aws, leases, {
		github,
		now,
		sleep,
	});
	return { run: build.run, attempt: build.attempt, removed };
}

/** Every build-owned rule on the database groups, across all pages. */
async function taggedBuildRules(aws, groups) {
	const rules = [];
	for (const group of groups) {
		let token;
		do {
			const args = [
				"ec2",
				"describe-security-group-rules",
				"--filters",
				`Name=group-id,Values=${group}`,
				`Name=tag:Source,Values=${SOURCE}`,
			];
			if (token) args.push("--next-token", token);
			const response = await aws(args);
			if (!Array.isArray(response?.SecurityGroupRules))
				throw new Error("Missing build access rule inventory");
			for (const rule of response.SecurityGroupRules)
				if (rule.GroupId !== group)
					throw new Error("Unexpected build access rule inventory");
			rules.push(...response.SecurityGroupRules);
			token = response.NextToken;
		} while (token);
	}
	return rules;
}

function uniqueLeases(leases) {
	if (
		leases.length > 2 ||
		new Set(leases.map((lease) => lease.nonce)).size !== leases.length
	)
		throw new Error("Ambiguous website build access ownership");
	return leases;
}

function validateEmptySharedRule(rule, account) {
	const [ip, bits] = (rule.CidrIpv4 ?? "").split("/");
	if (bits !== "32" || isIP(ip) !== 4)
		throw new Error("Invalid shared build access CIDR");
	validateRuleShape(rule, {
		account,
		group: rule.GroupId,
		cidr: rule.CidrIpv4,
		ruleId: rule.SecurityGroupRuleId,
	});
	if (!isSharedRule(rule))
		throw new Error("Unattributed rule is not a shared build lease");
}

async function revokeEmptySharedRules(
	env,
	aws,
	candidates,
	account,
	{ github, now, sleep },
) {
	const removed = [];
	for (const candidate of candidates) {
		const revoked = await withBuildAccessLock(
			env,
			randomUUID(),
			async (transaction) => {
				const key = ruleKey(candidate.GroupId, candidate.CidrIpv4);
				const state = transaction.read();
				const registered = recordValue(state.rules, key);
				if (registered) {
					if (
						registered.account !== account ||
						registered.ruleId !== candidate.SecurityGroupRuleId
					)
						throw new Error("Build access holder registry rule mismatch");
					if (Object.keys(registered.holders).length) return false;
				}
				const rule = await describeRuleById(
					aws,
					candidate.GroupId,
					candidate.SecurityGroupRuleId,
				);
				if (!rule) {
					if (registered) await transaction.write(removeRegistryRule(state, key));
					return false;
				}
				if (registered) {
					validateSecurityGroupRuleShape(rule, {
						account,
						group: rule.GroupId,
						cidr: rule.CidrIpv4,
						ruleId: rule.SecurityGroupRuleId,
					});
				} else {
					// Positive backup tags can only add holders during recovery of an
					// untracked rule. Their absence is never the membership test:
					// an unregistered successful holder cannot exist in the v2 protocol.
					validateEmptySharedRule(rule, account);
					if (holderIdentities(rule).length) {
						await transaction.write(adoptBackupRule(state, rule, account));
						return false;
					}
				}
				await revokeRule(aws, { group: rule.GroupId }, rule);
				if (registered) await transaction.write(removeRegistryRule(state, key));
				return true;
			},
			{ github, now, sleep },
		);
		if (revoked) removed.push(candidate.SecurityGroupRuleId);
	}
	return removed;
}

/**
 * Recover access left by every completed CI attempt at once, so one sweep run
 * covers completions whose own cleanup run was superseded or lost.
 */
export async function cleanupCompletedBuilds(
	env,
	{
		aws = awsCli,
		github = githubCli,
		now = () => Date.now(),
		sleep = pause,
	} = {},
) {
	if (env.AWS_REGION !== REGION) throw new Error("Unexpected AWS region");
	const repository = buildRepository(env);
	const account = deploymentAccount(env.RDS_BUILD_ACCESS_ROLE);
	await checkAccount(aws, account);
	const groups = await databaseGroups(aws, account);
	const byBuild = new Map();
	const orphaned = [];
	const emptyShared = [];
	for (const rule of await taggedBuildRules(aws, groups)) {
		const identities = holderIdentities(rule);
		if (!identities.length) {
			if (isSharedRule(rule)) emptyShared.push(rule);
			// Legacy untagged rules cannot be attributed to a build; never guess at them.
			else orphaned.push(rule.SecurityGroupRuleId);
			continue;
		}
		for (const identity of identities) {
			const key = `${identity.run}/${identity.attempt}`;
			if (!byBuild.has(key)) byBuild.set(key, []);
			const rules = byBuild.get(key);
			if (
				!rules.some(
					(candidate) =>
						candidate.SecurityGroupRuleId === rule.SecurityGroupRuleId,
				)
			)
				rules.push(rule);
		}
	}
	const registry = await readBuildAccessRegistry(env, github);
	const registryByBuild = new Map();
	const databaseGroupSet = new Set(groups);
	for (const rule of Object.values(registry.rules)) {
		if (!databaseGroupSet.has(rule.group)) continue;
		for (const [nonce, holder] of Object.entries(rule.holders)) {
			const key = `${holder.run}/${holder.attempt}`;
			if (!registryByBuild.has(key)) registryByBuild.set(key, []);
			registryByBuild.get(key).push({ rule, nonce, holder });
		}
	}
	const removed = [];
	const skipped = [];
	const buildKeys = new Set([...byBuild.keys(), ...registryByBuild.keys()]);
	for (const key of buildKeys) {
		const rules = byBuild.get(key) ?? [];
		const registryHolders = registryByBuild.get(key) ?? [];
		const [run, attempt] = key.split("/");
		try {
			const build = await completedBuild(repository, run, attempt, {
				github,
			});
			const leases = mergeRecoveryLeases(
				registryHolders.map(({ rule, nonce, holder }) =>
					registryLease(rule, nonce, holder, build),
				),
				recoveryLeasesForBuild(rules, account, build),
			);
			removed.push(
				...(await revokeOwnedLeases(env, aws, leases, { github, now, sleep })),
			);
		} catch (error) {
			// A still-active or incomplete attempt keeps its access; its own
			// completion event sweeps it later. Any other failure (AWS, rule
			// ownership, revoke confirmation) fails the run like cleanup-run.
			if (
				/completed CI attempt|active, incomplete|no longer recorded/.test(
					error.message,
				)
			)
				skipped.push(`${run}/${attempt}: ${error.message}`);
			else throw error;
		}
	}
	removed.push(
		...(await revokeEmptySharedRules(env, aws, emptyShared, account, {
			github,
			now,
			sleep,
		})),
	);
	return { removed, skipped, orphaned };
}

export function databaseHost(value) {
	let url;
	try {
		url = new URL(value);
	} catch {
		throw new Error("Invalid database URL");
	}
	if (
		url.protocol !== "mysql:" ||
		(url.port && url.port !== "3306") ||
		!/^[a-z\d](?:[a-z\d.-]*[a-z\d])?$/i.test(url.hostname)
	)
		throw new Error("Invalid database host or port");
	return url.hostname;
}

if (
	process.argv[1] &&
	resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	try {
		switch (process.argv[2]) {
			case "grant":
				await grantAccess(process.env);
				break;
			case "cleanup":
				await cleanupAccess(process.env);
				break;
			case "host":
				console.log(databaseHost(process.env.PROD_DB_URL));
				break;
			case "check-run": {
				const build = await completedBuildRun(process.env);
				console.log(
					`CI run ${build.run}, attempt ${build.attempt}: ${build.jobs.length} completed jobs`,
				);
				break;
			}
			case "cleanup-run": {
				const result = await cleanupCompletedBuild(process.env);
				console.log(
					`CI run ${result.run}, attempt ${result.attempt}: removed ${result.removed.length} owned rules${result.removed.length ? ` (${result.removed.join(", ")})` : ""}`,
				);
				break;
			}
			case "cleanup-all": {
				const result = await cleanupCompletedBuilds(process.env);
				const parts = [
					`removed ${result.removed.length} owned rules${result.removed.length ? ` (${result.removed.join(", ")})` : ""}`,
				];
				if (result.skipped.length)
					parts.push(
						`skipped ${result.skipped.length} builds (${result.skipped.join("; ")})`,
					);
				if (result.orphaned.length)
					parts.push(
						`left ${result.orphaned.length} unattributed rules (${result.orphaned.join(", ")})`,
					);
				console.log(`Cleanup sweep: ${parts.join("; ")}`);
				break;
			}
			default:
				throw new Error(
					"Usage: rds-build-access.mjs grant|cleanup|host|check-run|cleanup-run|cleanup-all",
				);
		}
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
}

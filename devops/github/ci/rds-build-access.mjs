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
			(part, index) => part.length === [8, 4, 4, 4, 12][index] && hex(part),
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

function validateRuleShape(rule, lease) {
	if (
		ruleTags(rule).get("Source") !== SOURCE ||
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
		value[0] !== "0" &&
		[...value].every((char) => char >= "0" && char <= "9")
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

function holderStatus(rule, nonce) {
	const tags = ruleTags(rule);
	if (ruleHolders(rule).includes(nonce)) return "active";
	if (tags.has(holderKey(nonce))) return "released";
	if (!isSharedRule(rule) && tags.get("BuildLease") === nonce) return "legacy";
	return "absent";
}

function validateHolder(rule, lease) {
	validateRuleShape(rule, lease);
	if (!ruleHolders(rule).includes(lease.nonce))
		throw new Error(
			"Refusing to release a rule that does not match this build's lease",
		);
}

function tagSpecification(lease) {
	const tags = sharedLease(lease)
		? [
				{ Key: "Source", Value: SOURCE },
				{ Key: "LeaseScheme", Value: SHARED_LEASE_SCHEME },
				{ Key: holderKey(lease.nonce), Value: holderValue(lease) },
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

function encodeLockState(state) {
	// Serialize the fixed shape explicitly rather than relying on object-key
	// enumeration order for a deterministic lock history.
	// Owner fields are already restricted to digits, UUIDs, letters, underscores
	// and hyphens, so none requires JSON string escaping.
	const owner = state.owner
		? `{"run":"${state.owner.run}","attempt":"${state.owner.attempt}","job":"${state.owner.job}","nonce":"${state.owner.nonce}"}`
		: "null";
	return `${LOCK_MESSAGE_PREFIX}{"version":${state.version},"owner":${owner},"expiresAt":${state.expiresAt}}`;
}

function decodeLockState(message) {
	if (
		typeof message !== "string" ||
		!message.startsWith(LOCK_MESSAGE_PREFIX)
	)
		throw new Error("Invalid build access lock state");
	let state;
	try {
		state = JSON.parse(
			message.slice(LOCK_MESSAGE_PREFIX.length).split("\n")[0],
		);
	} catch {
		throw new Error("Invalid build access lock state");
	}
	if (
		state?.version !== 1 ||
		!Number.isSafeInteger(state.expiresAt) ||
		state.expiresAt < 0
	)
		throw new Error("Invalid build access lock state");
	if (state.owner === null) {
		if (state.expiresAt !== 0) throw new Error("Invalid build access lock state");
		return state;
	}
	if (
		!validNonce(state.owner?.nonce) ||
		!positiveId(state.owner?.run) ||
		!positiveId(state.owner?.attempt) ||
		!/^[\w-]+$/.test(state.owner?.job ?? "")
	)
		throw new Error("Invalid build access lock owner");
	return state;
}

function freeLockState() {
	return { version: 1, owner: null, expiresAt: 0 };
}

function gitEndpoint(repository, suffix) {
	return `repos/${repository}/git/${suffix}`;
}

async function initializeBuildLock(github, repository) {
	const tree = await github(gitEndpoint(repository, "trees"), {
		method: "POST",
		body: { tree: [] },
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

async function readBuildLock(github, repository) {
	for (;;) {
		let reference;
		try {
			reference = await github(gitEndpoint(repository, `ref/${LOCK_REF}`));
		} catch (error) {
			if (!/Not Found|HTTP 404/i.test(error.message)) throw error;
			await initializeBuildLock(github, repository);
			continue;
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
			const acquired = await appendBuildLockState(github, repository, head, {
				version: 1,
				owner,
				expiresAt: current + LOCK_TTL_MS,
			});
			if (acquired) return { repository, owner };
		}
		if (current >= deadline)
			throw new Error("Timed out waiting for the RDS build access lock");
		await sleep(LOCK_POLL_MS);
	}
}

async function releaseBuildAccessLock(
	env,
	lock,
	{ github, now, sleep },
) {
	const deadline = now() + LOCK_WAIT_MS;
	for (;;) {
		const head = await readBuildLock(github, lock.repository);
		if (head.state.owner?.nonce !== lock.owner.nonce)
			throw new Error("RDS build access lock ownership changed before release");
		if (await appendBuildLockState(github, lock.repository, head, freeLockState()))
			return;
		if (now() >= deadline)
			throw new Error("Timed out releasing the RDS build access lock");
		await sleep(LOCK_POLL_MS);
	}
}

/** Serialize join/final-release decisions with Git's atomic fast-forward ref update. */
async function withBuildAccessLock(env, nonce, operation, dependencies) {
	const lock = await acquireBuildAccessLock(env, nonce, dependencies);
	let result;
	let failure;
	try {
		result = await operation();
	} catch (error) {
		failure = error;
	}
	let releaseFailure;
	try {
		await releaseBuildAccessLock(env, lock, dependencies);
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

async function releaseSharedHolder(aws, lease, rule) {
	const shapeLease = { ...lease, ruleId: lease.ruleId ?? rule.SecurityGroupRuleId };
	validateRuleShape(rule, shapeLease);
	const status = holderStatus(rule, lease.nonce);
	if (status === "absent") throw new Error("Missing build access lease tag");
	if (status === "legacy")
		throw new Error("Exclusive build access must not use shared release");
	if (status === "active" && ruleHolders(rule).length === 1) {
		// The serialized protocol makes this final holder's revoke atomic with
		// respect to new joins, so no intermediate zero-holder state is needed.
		await revokeRule(aws, lease, rule);
		return "revoked";
	}
	let fresh = rule;
	if (status === "active") {
		await aws([
			"ec2",
			"create-tags",
			"--resources",
			rule.SecurityGroupRuleId,
			"--tags",
			`Key=${holderKey(lease.nonce)},Value=${RELEASED_HOLDER}`,
		]);
		fresh = await describeRuleById(
			aws,
			lease.group,
			rule.SecurityGroupRuleId,
		);
		if (!fresh) return "missing";
		validateRuleShape(fresh, shapeLease);
	}
	if (ruleHolders(fresh).length) return "released";
	await revokeRule(aws, lease, fresh);
	return "revoked";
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
	const joinSharedRule = async (rule) => {
		lease.ruleId = rule.SecurityGroupRuleId;
		validateRuleShape(rule, lease);
		if (!ruleHolders(rule).includes(lease.nonce)) {
			await aws([
				"ec2",
				"create-tags",
				"--resources",
				lease.ruleId,
				"--tags",
				`Key=${holderKey(lease.nonce)},Value=${holderValue(lease)}`,
				`Key=LeaseScheme,Value=${SHARED_LEASE_SCHEME}`,
			]);
			const joined = await findCidrRule();
			if (!joined) throw new Error("Shared build access rule disappeared");
			validateHolder(joined, lease);
		} else {
			validateHolder(rule, lease);
		}
	};
	const usableExistingRule = (rule) => {
		if (!rule) return false;
		validateRuleShape(rule, { ...lease, ruleId: rule.SecurityGroupRuleId });
		return sharedLease(lease) && isSharedRule(rule);
	};
	const attemptAccess = async () => {
		let rule = await findCidrRule();
		if (rule) {
			if (!usableExistingRule(rule)) return false;
			await joinSharedRule(rule);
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
				JSON.stringify(tagSpecification(lease)),
			]);
		} catch (error) {
			if (!/InvalidPermission\.Duplicate/.test(error.message)) throw error;
			rule = await findCidrRule();
			if (!rule) throw error;
			if (!usableExistingRule(rule)) return false;
			await joinSharedRule(rule);
			return true;
		}
		if (response.Return !== true || response.SecurityGroupRules?.length !== 1)
			throw new Error("Missing successful security group rule receipt");
		[rule] = response.SecurityGroupRules;
		lease.ruleId = rule.SecurityGroupRuleId;
		if (sharedLease(lease)) validateHolder(rule, lease);
		else validateRule(rule, lease);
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
	const release = async () => {
		const rules = await findLeaseRules();
		if (rules.length === 0) return;
		if (rules.length !== 1) throw new Error("Ambiguous build access ownership");
		const rule = rules[0];
		if (!isSharedRule(rule)) {
			validateRule(rule, lease);
			await revokeRule(aws, lease, rule);
			console.log(`Removed owned build access rule ${rule.SecurityGroupRuleId}`);
			return;
		}
		const result = await releaseSharedHolder(aws, lease, rule);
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
	if (!(await findLeaseRules()).length) return;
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
	if (
		lease.job !== "package" ||
		!build.jobs.some((job) =>
			/^Package Website(?: ARM64)? \/ Package$/.test(job.name),
		)
	)
		throw new Error("Rule does not belong to a completed website build");
	validateLease(lease, expected);
	validateHolder(rule, lease);
	return lease;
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
		if (!probe) continue;
		let revoked;
		if (!isSharedRule(probe)) {
			// Exclusive rules are never adopted by the shared protocol, so their
			// direct revocation cannot cut off a holder that joined them.
			validateRule(probe, lease);
			await revokeRule(aws, lease, probe);
			revoked = true;
		} else {
			const release = async () => {
				const rule = await describeRuleById(aws, lease.group, lease.ruleId);
				if (!rule || !ruleHolders(rule).includes(lease.nonce)) return false;
				return (await releaseSharedHolder(aws, lease, rule)) === "revoked";
			};
			revoked = await withBuildAccessLock(env, lease.nonce, release, {
				github,
				now,
				sleep,
			});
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
	// Validate the entire inventory before revoking any rule.
	const leases = await completedBuildLeases(aws, groups, account, build);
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
			async () => {
				const rule = await describeRuleById(
					aws,
					candidate.GroupId,
					candidate.SecurityGroupRuleId,
				);
				if (!rule || !isSharedRule(rule) || ruleHolders(rule).length)
					return false;
				validateEmptySharedRule(rule, account);
				await revokeRule(aws, { group: rule.GroupId }, rule);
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
	const removed = [];
	const skipped = [];
	for (const [key, rules] of byBuild) {
		const [run, attempt] = key.split("/");
		try {
			const build = await completedBuild(repository, run, attempt, {
				github,
			});
			const leases = recoveryLeasesForBuild(rules, account, build);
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

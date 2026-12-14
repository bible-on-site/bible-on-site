import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import {
	cleanupAccess,
	cleanupCompletedBuild,
	cleanupCompletedBuilds,
	completedBuildRun,
	databaseHost,
	grantAccess,
	runnerIpv4,
} from "./rds-build-access.mjs";

const nonce = "5c2c5bcd-0247-45de-a281-1296f2111fa1";
const ruleId = "sgr-0123456789abcdef0";
const lockBranch = "heads/ci-rds-build-access-lock";

function githubLockFixture() {
	let nextObject = 0;
	let reference;
	const commits = new Map();
	const calls = [];
	const sha = () => (++nextObject).toString(16).padStart(40, "0");
	const github = async (endpoint, { method = "GET", body } = {}) => {
		calls.push({ endpoint, method, body });
		if (endpoint.endsWith("/git/trees") && method === "POST") {
			if (!Array.isArray(body.tree) || body.tree.length === 0)
				throw new Error("Invalid tree info (HTTP 422)");
			return { sha: sha() };
		}
		if (endpoint.endsWith("/git/commits") && method === "POST") {
			for (const parent of body.parents ?? []) assert.ok(commits.has(parent));
			const commit = {
				sha: sha(),
				tree: { sha: body.tree },
				parents: body.parents ?? [],
				message: body.message,
			};
			commits.set(commit.sha, commit);
			return { sha: commit.sha };
		}
		if (endpoint.endsWith(`/git/ref/${lockBranch}`) && method === "GET") {
			if (!reference) throw new Error("Not Found (HTTP 404)");
			return { object: { type: "commit", sha: reference } };
		}
		const commitRead = endpoint.match(/\/git\/commits\/([0-9a-f]{40})$/);
		if (commitRead && method === "GET") {
			const commit = commits.get(commitRead[1]);
			if (!commit) throw new Error("Not Found (HTTP 404)");
			return structuredClone(commit);
		}
		if (endpoint.endsWith("/git/refs") && method === "POST") {
			if (reference) throw new Error("Validation Failed: Reference already exists");
			assert.equal(body.ref, `refs/${lockBranch}`);
			assert.ok(commits.has(body.sha));
			reference = body.sha;
			return { object: { type: "commit", sha: body.sha } };
		}
		if (endpoint.endsWith(`/git/refs/${lockBranch}`) && method === "PATCH") {
			const commit = commits.get(body.sha);
			assert.ok(commit);
			assert.equal(body.force, false);
			if (reference !== commit.parents[0])
				throw new Error("Update is not a fast forward");
			reference = body.sha;
			return { object: { type: "commit", sha: body.sha } };
		}
		throw new Error(`Unexpected GitHub lock endpoint ${method} ${endpoint}`);
	};
	return {
		github,
		calls,
		publish(message) {
			const commit = {
				sha: sha(),
				tree: { sha: "0".repeat(40) },
				parents: [],
				message,
			};
			commits.set(commit.sha, commit);
			reference = commit.sha;
			return commit.sha;
		},
		state() {
			const message = commits.get(reference)?.message;
			return message ? JSON.parse(message.split(" ", 2)[1]) : undefined;
		},
	};
}

async function fixture(t) {
	const dir = mkdtempSync(join(tmpdir(), "rds-build-access-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const env = {
		AWS_REGION: "il-central-1",
		RDS_BUILD_ACCESS_ROLE: "arn:aws:iam::123456789012:role/ci",
		RDS_SECURITY_GROUP: "sg-0123456789abcdef0",
		GITHUB_REPOSITORY: "example/project",
		GITHUB_RUN_ID: "1234",
		GITHUB_RUN_ATTEMPT: "2",
		GITHUB_JOB: "package",
		RDS_BUILD_ACCESS_LEASE: join(dir, "lease.json"),
	};
	const calls = [];
	let rules = [];
	let createdRules = 0;
	const sharedTags = (holder = nonce, run = "1234", attempt = "2") => [
		{ Key: "Source", Value: "github-actions-build" },
		{ Key: "LeaseScheme", Value: "v2" },
		{ Key: `BuildLease-${holder}`, Value: `${run}/${attempt}/package` },
	];
	const legacyTags = (
		holder = nonce,
		run = "1234",
		attempt = "2",
		job = "package",
	) =>
		Object.entries({
			Source: "github-actions-build",
			RunId: run,
			RunAttempt: attempt,
			Job: job,
			BuildLease: holder,
		}).map(([Key, Value]) => ({ Key, Value }));
	const rule = (Tags = sharedTags()) => ({
		GroupOwnerId: "123456789012",
		GroupId: env.RDS_SECURITY_GROUP,
		SecurityGroupRuleId: ruleId,
		IsEgress: false,
		IpProtocol: "tcp",
		FromPort: 3306,
		ToPort: 3306,
		CidrIpv4: "198.51.100.7/32",
		Tags: structuredClone(Tags),
	});
	const aws = async (args) => {
		calls.push(args);
		switch (args[1]) {
			case "get-caller-identity":
				return { Account: "123456789012" };
			case "authorize-security-group-ingress": {
				// The ownership journal must exist before the first AWS mutation.
				assert.equal(
					JSON.parse(readFileSync(env.RDS_BUILD_ACCESS_LEASE, "utf8")).nonce,
					nonce,
				);
				if (rules.some((candidate) => candidate.CidrIpv4 === "198.51.100.7/32"))
					throw new Error("InvalidPermission.Duplicate");
				const specification = JSON.parse(
					args[args.indexOf("--tag-specifications") + 1],
				);
				const created = rule(specification[0].Tags);
				if (createdRules)
					created.SecurityGroupRuleId = `sgr-${String(createdRules).padStart(
						17,
						"0",
					)}`;
				createdRules += 1;
				rules.push(created);
				return { Return: true, SecurityGroupRules: structuredClone([created]) };
			}
			case "describe-security-group-rules": {
				const idFilter = args.find((arg) =>
					arg.startsWith("Name=security-group-rule-id,Values="),
				);
				return {
					SecurityGroupRules: structuredClone(
						idFilter
							? rules.filter(
									(candidate) =>
										candidate.SecurityGroupRuleId ===
										idFilter.split("Values=")[1],
								)
							: rules,
					),
				};
			}
			case "create-tags": {
				const resource = args[args.indexOf("--resources") + 1];
				const additions = args
					.slice(args.indexOf("--tags") + 1)
					.map((tag) => {
						const [Key, Value] = tag.slice(4).split(",Value=");
						return { Key, Value };
					});
				for (const rule of rules)
					if (rule.SecurityGroupRuleId === resource) {
						const keys = new Set(additions.map(({ Key }) => Key));
						rule.Tags = [
							...rule.Tags.filter(({ Key }) => !keys.has(Key)),
							...additions,
						];
					}
				return {};
			}
			case "revoke-security-group-ingress": {
				const resource = args.at(-1);
				const before = rules.length;
				rules = rules.filter(
					(candidate) => candidate.SecurityGroupRuleId !== resource,
				);
				assert.equal(rules.length, before - 1);
				return { Return: true };
			}
			default:
				throw new Error(`Unexpected AWS command ${args[1]}`);
		}
	};
	const lock = githubLockFixture();
	let current = 1_000_000;
	return {
		env,
		calls,
		aws,
		rule,
		sharedTags,
		legacyTags,
		lock,
		deps: {
			aws,
			publicIp: async () => "198.51.100.7\n",
			nonce: () => nonce,
			github: lock.github,
			now: () => current,
			sleep: async (ms) => {
				current += ms;
			},
		},
		rules: () => rules,
		setRules(value) {
			rules = value;
		},
	};
}

test("creates one /32 TCP3306 rule and revokes only its captured ID after fresh ownership verification", async (t) => {
	const f = await fixture(t);
	const lease = await grantAccess(f.env, f.deps);
	assert.equal(lease.ruleId, ruleId);
	assert.equal(
		JSON.parse(readFileSync(f.env.RDS_BUILD_ACCESS_LEASE, "utf8")).ruleId,
		ruleId,
	);
	const grant = f.calls.find(
		(args) => args[1] === "authorize-security-group-ingress",
	);
	assert.equal(grant[grant.indexOf("--cidr") + 1], "198.51.100.7/32");
	assert.equal(grant[grant.indexOf("--port") + 1], "3306");
	assert.equal(grant[grant.indexOf("--protocol") + 1], "tcp");
	const specification = JSON.parse(
		grant[grant.indexOf("--tag-specifications") + 1],
	);
	assert.deepEqual(
		specification[0].Tags.map(({ Key }) => Key).sort(),
		["BuildLease-" + nonce, "LeaseScheme", "Source"].sort(),
	);
	assert.ok(f.lock.calls.some(({ method }) => method === "PATCH"));
	await cleanupAccess(f.env, f.deps);
	assert.deepEqual(
		f.calls.filter((args) => args[1] === "revoke-security-group-ingress"),
		[
			[
				"ec2",
				"revoke-security-group-ingress",
				"--group-id",
				f.env.RDS_SECURITY_GROUP,
				"--security-group-rule-ids",
				ruleId,
			],
		],
	);
	assert.equal(
		f.calls.filter((args) => args[1] === "describe-security-group-rules")
			.length,
		4,
	);
});

test("bootstraps the lock branch with an empty authoritative holder registry", async (t) => {
	const f = await fixture(t);
	await grantAccess(f.env, f.deps);
	const [missingRef, emptyTree, rootCommit, createRef] = f.lock.calls;
	assert.equal(missingRef.method, "GET");
	assert.ok(missingRef.endpoint.endsWith(`/git/ref/${lockBranch}`));
	assert.deepEqual(emptyTree, {
		endpoint: "repos/example/project/git/trees",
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
	assert.equal(rootCommit.method, "POST");
	assert.deepEqual(rootCommit.body.parents, []);
	assert.deepEqual(
		JSON.parse(rootCommit.body.message.split(" ", 2)[1]),
		{ version: 2, owner: null, expiresAt: 0, rules: {} },
	);
	assert.equal(createRef.method, "POST");
	assert.equal(createRef.body.ref, `refs/${lockBranch}`);
	assert.match(createRef.body.sha, /^[0-9a-f]{40}$/);
});

test("migrates an empty v1 lock branch into the v2 holder registry", async (t) => {
	const f = await fixture(t);
	f.lock.publish(
		'rds-build-access-lock {"version":1,"owner":null,"expiresAt":0}',
	);
	await grantAccess(f.env, f.deps);
	const state = f.lock.state();
	assert.equal(state.version, 2);
	assert.equal(Object.keys(state.rules).length, 1);
});

test("a lock branch creation race rereads the winning bootstrap", async (t) => {
	const f = await fixture(t);
	let raced = false;
	const github = async (endpoint, options) => {
		if (!raced && endpoint.endsWith("/git/refs") && options?.method === "POST") {
			raced = true;
			f.lock.publish(
				'rds-build-access-lock {"version":2,"owner":null,"expiresAt":0,"rules":{}}',
			);
			throw new Error("Validation Failed: Reference already exists");
		}
		return f.lock.github(endpoint, options);
	};
	await grantAccess(f.env, { ...f.deps, github });
	assert.equal(raced, true);
	assert.equal(Object.keys(f.lock.state().rules).length, 1);
});

test("a corrupted holder registry fails before any AWS grant mutation", async (t) => {
	const f = await fixture(t);
	f.lock.publish(
		'rds-build-access-lock {"version":2,"owner":null,"expiresAt":0,"rules":{"bad":{"account":"123456789012","group":"sg-0123456789abcdef0","cidr":"198.51.100.7/32","ruleId":"sgr-0123456789abcdef0","holders":{}}}}',
	);
	await assert.rejects(grantAccess(f.env, f.deps), /lock state|registry/);
	assert.ok(
		!f.calls.some((args) => args[1] === "authorize-security-group-ingress"),
	);
});

test("a deleted registered rule is replaced without discarding live holders", async (t) => {
	const f = await fixture(t);
	const secondNonce = "aaaaaaaa-0247-45de-a281-1296f2111fa1";
	const thirdNonce = "bbbbbbbb-0247-45de-a281-1296f2111fa1";
	const secondEnv = {
		...f.env,
		GITHUB_RUN_ID: "5678",
		GITHUB_RUN_ATTEMPT: "1",
		RDS_BUILD_ACCESS_LEASE: f.env.RDS_BUILD_ACCESS_LEASE.replace(
			"lease.json",
			"lease-second.json",
		),
	};
	const thirdEnv = {
		...f.env,
		GITHUB_RUN_ID: "9012",
		GITHUB_RUN_ATTEMPT: "1",
		RDS_BUILD_ACCESS_LEASE: f.env.RDS_BUILD_ACCESS_LEASE.replace(
			"lease.json",
			"lease-third.json",
		),
	};
	await grantAccess(f.env, f.deps);
	await grantAccess(secondEnv, { ...f.deps, nonce: () => secondNonce });
	const originalEntry = Object.values(f.lock.state().rules)[0];
	assert.equal(originalEntry.ruleId, ruleId);
	assert.deepEqual(Object.keys(originalEntry.holders).sort(), [
		nonce,
		secondNonce,
	].sort());

	f.setRules([]);
	const replacementLease = await grantAccess(thirdEnv, {
		...f.deps,
		nonce: () => thirdNonce,
	});
	assert.notEqual(replacementLease.ruleId, ruleId);
	assert.equal(f.rules().length, 1);
	const [replacementRule] = f.rules();
	assert.equal(replacementRule.SecurityGroupRuleId, replacementLease.ruleId);
	const entry = Object.values(f.lock.state().rules)[0];
	assert.equal(entry.ruleId, replacementLease.ruleId);
	assert.deepEqual(Object.keys(entry.holders).sort(), [
		nonce,
		secondNonce,
		thirdNonce,
	].sort());
	for (const [holderNonce, run, attempt] of [
		[nonce, "1234", "2"],
		[secondNonce, "5678", "1"],
		[thirdNonce, "9012", "1"],
	])
		assert.deepEqual(
			replacementRule.Tags.find(
				({ Key }) => Key === `BuildLease-${holderNonce}`,
			),
			{ Key: `BuildLease-${holderNonce}`, Value: `${run}/${attempt}/package` },
		);

	await cleanupAccess(f.env, f.deps);
	assert.equal(f.rules().length, 1);
	await cleanupAccess(secondEnv, f.deps);
	assert.equal(f.rules().length, 1);
	await cleanupAccess(thirdEnv, f.deps);
	assert.equal(f.rules().length, 0);
	assert.deepEqual(f.lock.state().rules, {});
});

test("an inconclusive registered-rule read preserves live holder registry state", async (t) => {
	const f = await fixture(t);
	await grantAccess(f.env, f.deps);
	const before = structuredClone(f.lock.state());
	const authorizations = f.calls.filter(
		(args) => args[1] === "authorize-security-group-ingress",
	).length;
	const aws = async (args) => {
		if (args.includes(`Name=security-group-rule-id,Values=${ruleId}`))
			throw new Error("inconclusive EC2 read");
		return f.aws(args);
	};
	const secondEnv = {
		...f.env,
		GITHUB_RUN_ID: "5678",
		GITHUB_RUN_ATTEMPT: "1",
		RDS_BUILD_ACCESS_LEASE: f.env.RDS_BUILD_ACCESS_LEASE.replace(
			"lease.json",
			"lease-second.json",
		),
	};
	await assert.rejects(
		grantAccess(secondEnv, {
			...f.deps,
			aws,
			nonce: () => "aaaaaaaa-0247-45de-a281-1296f2111fa1",
		}),
		/inconclusive EC2 read/,
	);
	assert.deepEqual(f.lock.state(), before);
	assert.equal(
		f.calls.filter((args) => args[1] === "authorize-security-group-ingress")
			.length,
		authorizations,
	);
	assert.equal(
		f.calls.filter((args) => args[1] === "create-tags").length,
		0,
	);
});

test("stale EC2 holder tags cannot revoke a registry-joined shared rule", async (t) => {
	const f = await fixture(t);
	const otherNonce = "aaaaaaaa-0247-45de-a281-1296f2111fa1";
	const otherEnv = {
		...f.env,
		GITHUB_RUN_ID: "5678",
		GITHUB_RUN_ATTEMPT: "1",
		RDS_BUILD_ACCESS_LEASE: f.env.RDS_BUILD_ACCESS_LEASE.replace(
			"lease.json",
			"lease-other.json",
		),
	};
	await grantAccess(f.env, f.deps);
	await grantAccess(otherEnv, {
		...f.deps,
		nonce: () => otherNonce,
	});
	const entry = Object.values(f.lock.state().rules)[0];
	assert.deepEqual(Object.keys(entry.holders).sort(), [nonce, otherNonce].sort());
	const staleAws = async (args) => {
		const response = await f.aws(args);
		if (args[1] !== "describe-security-group-rules") return response;
		for (const rule of response.SecurityGroupRules)
			rule.Tags = rule.Tags.filter(({ Key }) => Key !== `BuildLease-${otherNonce}`);
		return response;
	};
	await cleanupAccess(f.env, { ...f.deps, aws: staleAws });
	assert.ok(
		!f.calls.some((args) => args[1] === "revoke-security-group-ingress"),
		"a stale pre-join tag snapshot must not revoke the joined holder's rule",
	);
	assert.deepEqual(Object.keys(Object.values(f.lock.state().rules)[0].holders), [
		otherNonce,
	]);
	await cleanupAccess(otherEnv, f.deps);
	assert.equal(
		f.calls.filter((args) => args[1] === "revoke-security-group-ingress").length,
		1,
	);
	assert.deepEqual(f.lock.state().rules, {});
});

test("a duplicate CIDR becomes a shared lease and cleanup never revokes another holder's rule", async (t) => {
	const f = await fixture(t);
	const foreignNonce = "aaaaaaaa-0247-45de-a281-1296f2111fa1";
	const foreign = f.rule();
	foreign.Tags = f.sharedTags(foreignNonce, "5678", "1");
	f.setRules([foreign]);
	const lease = await grantAccess(f.env, f.deps);
	assert.equal(lease.ruleId, ruleId);
	assert.ok(
		!f.calls.some((args) => args[1] === "authorize-security-group-ingress"),
	);
	assert.ok(f.calls.some((args) => args[1] === "create-tags"));
	await cleanupAccess(f.env, f.deps);
	assert.ok(
		!f.calls.some((args) => args[1] === "revoke-security-group-ingress"),
	);
});


test("a legacy exclusive rule is never adopted during rollout", async (t) => {
	const f = await fixture(t);
	const foreign = f.rule(
		f.legacyTags("aaaaaaaa-0247-45de-a281-1296f2111fa1", "5678", "1"),
	);
	f.setRules([foreign]);
	let waits = 0;
	const sleep = async (ms) => {
		if (++waits === 1) f.setRules([]);
		await f.deps.sleep(ms);
	};
	await grantAccess(f.env, { ...f.deps, sleep });
	assert.equal(waits, 1);
	assert.ok(
		f.calls.some((args) => args[1] === "authorize-security-group-ingress"),
	);
	assert.ok(!f.calls.some((args) => args[1] === "create-tags"));
});

test("the backup job stays exclusive rather than joining a shared lease", async (t) => {
	const f = await fixture(t);
	f.env.GITHUB_JOB = "backup";
	const foreign = f.rule(
		f.sharedTags("aaaaaaaa-0247-45de-a281-1296f2111fa1", "5678", "1"),
	);
	f.setRules([foreign]);
	let waits = 0;
	const sleep = async (ms) => {
		if (++waits === 1) f.setRules([]);
		await f.deps.sleep(ms);
	};
	await grantAccess(f.env, { ...f.deps, sleep });
	const grant = f.calls.find(
		(args) => args[1] === "authorize-security-group-ingress",
	);
	const specification = JSON.parse(
		grant[grant.indexOf("--tag-specifications") + 1],
	);
	assert.deepEqual(
		specification[0].Tags.map(({ Key }) => Key).sort(),
		["BuildLease", "Job", "RunAttempt", "RunId", "Source"].sort(),
	);
	assert.ok(!f.lock.calls.some(({ method }) => method === "PATCH"));
});

test("recovers an owned rule when the grant response is lost, retaining the original failure", async (t) => {
	const f = await fixture(t);
	const aws = async (args) => {
		const result = await f.aws(args);
		if (args[1] === "authorize-security-group-ingress")
			throw new Error("response lost");
		return result;
	};
	await assert.rejects(grantAccess(f.env, { ...f.deps, aws }), /response lost/);
	assert.equal(
		JSON.parse(readFileSync(f.env.RDS_BUILD_ACCESS_LEASE, "utf8")).ruleId,
		undefined,
	);
	await cleanupAccess(f.env, { ...f.deps, aws });
	assert.equal(
		f.calls.filter((args) => args[1] === "revoke-security-group-ingress")
			.length,
		1,
	);
});

test("a failed receipt write preserves the ownership journal for cleanup", async (t) => {
	const f = await fixture(t);
	writeFileSync(`${f.env.RDS_BUILD_ACCESS_LEASE}.receipt`, "occupied");
	await assert.rejects(grantAccess(f.env, f.deps), { code: "EEXIST" });
	assert.equal(
		JSON.parse(readFileSync(f.env.RDS_BUILD_ACCESS_LEASE, "utf8")).nonce,
		nonce,
	);
	await cleanupAccess(f.env, f.deps);
	assert.equal(
		f.calls.filter((args) => args[1] === "revoke-security-group-ingress")
			.length,
		1,
	);
});

test("cleanup without a grant journal makes no AWS call", async (t) => {
	const f = await fixture(t);
	await cleanupAccess(f.env, f.deps);
	assert.equal(f.calls.length, 0);
});

for (const [field, value] of Object.entries({
	GroupOwnerId: "111111111111",
	GroupId: "sg-11111111111111111",
	IsEgress: true,
	IpProtocol: "-1",
	FromPort: 0,
	ToPort: 65535,
	CidrIpv4: "0.0.0.0/0",
})) {
	test(`cleanup refuses a changed or unowned ${field}`, async (t) => {
		const f = await fixture(t);
		await grantAccess(f.env, f.deps);
		f.setRules([{ ...f.rule(), [field]: value }]);
		await assert.rejects(cleanupAccess(f.env, f.deps), /does not match/);
		assert.ok(
			!f.calls.some((args) => args[1] === "revoke-security-group-ingress"),
		);
	});
}

test("backup tag drift does not block a registry-backed release", async (t) => {
	const f = await fixture(t);
	await grantAccess(f.env, f.deps);
	f.setRules([{ ...f.rule(), Tags: [] }]);
	await cleanupAccess(f.env, f.deps);
	assert.equal(
		f.calls.filter((args) => args[1] === "revoke-security-group-ingress").length,
		1,
	);
});

test("an absent authoritative rule ID needs no further mutation", async (t) => {
	const f = await fixture(t);
	await grantAccess(f.env, f.deps);
	f.setRules([{ ...f.rule(), SecurityGroupRuleId: "sgr-11111111111111111" }]);
	await cleanupAccess(f.env, f.deps);
	assert.ok(
		!f.calls.some((args) => args[1] === "revoke-security-group-ingress"),
	);
	assert.deepEqual(f.lock.state().rules, {});
});

test("ambiguous ownership fails without deleting either rule", async (t) => {
	const f = await fixture(t);
	await grantAccess(f.env, f.deps);
	f.setRules([f.rule(), f.rule()]);
	await assert.rejects(cleanupAccess(f.env, f.deps), /Ambiguous/);
	assert.ok(
		!f.calls.some((args) => args[1] === "revoke-security-group-ingress"),
	);
});

test("a previously removed rule needs no further mutation", async (t) => {
	const f = await fixture(t);
	await grantAccess(f.env, f.deps);
	f.setRules([]);
	await cleanupAccess(f.env, f.deps);
	assert.ok(
		!f.calls.some((args) => args[1] === "revoke-security-group-ingress"),
	);
});

for (const ip of [
	"",
	"198.51.100.7/24",
	"198.51.100.7\n0.0.0.0",
	"$(touch /tmp/unsafe)",
	"::1",
	"256.1.1.1",
]) {
	test(`invalid IP ${JSON.stringify(ip)} cannot reach AWS`, async (t) => {
		const f = await fixture(t);
		await assert.rejects(
			grantAccess(f.env, { ...f.deps, publicIp: async () => ip }),
			/IPv4/,
		);
		assert.equal(f.calls.length, 0);
	});
}

test("wrong account or region cannot grant or revoke access", async (t) => {
	const f = await fixture(t);
	await assert.rejects(
		grantAccess({ ...f.env, AWS_REGION: "us-east-1" }, f.deps),
		/region/,
	);
	assert.equal(f.calls.length, 0);
	await assert.rejects(
		grantAccess(f.env, {
			...f.deps,
			aws: async () => ({ Account: "111111111111" }),
		}),
		/account/,
	);
	await grantAccess(f.env, f.deps);
	await assert.rejects(
		cleanupAccess(f.env, { ...f.deps, aws: async () => ({ Account: "111111111111" }) }),
		/account/,
	);
	assert.ok(
		!f.calls.some((args) => args[1] === "revoke-security-group-ingress"),
	);
});

test("a stale journal from another run or attempt cannot revoke access", async (t) => {
	const f = await fixture(t);
	await grantAccess(f.env, f.deps);
	await assert.rejects(
		cleanupAccess({ ...f.env, GITHUB_RUN_ATTEMPT: "3" }, f.deps),
		/attempt mismatch/,
	);
	await assert.rejects(
		cleanupAccess({ ...f.env, GITHUB_RUN_ID: "5678" }, f.deps),
		/run mismatch/,
	);
	assert.ok(
		!f.calls.some((args) => args[1] === "revoke-security-group-ingress"),
	);
});

test("invalid configured deployment roles fail before IP lookup or AWS calls", async (t) => {
	const f = await fixture(t);
	for (const role of [
		undefined,
		"arn:aws:iam::111:role/ci",
		"arn:aws:sts::123456789012:role/ci",
		"arn:aws:iam::123456789012:user/ci",
		"arn:aws:iam::123456789012:role/",
	]) {
		await assert.rejects(
			grantAccess(
				{ ...f.env, RDS_BUILD_ACCESS_ROLE: role },
				{
					...f.deps,
					publicIp: async () => {
						throw new Error("IP lookup must not run");
					},
				},
			),
			/deployment role/,
		);
	}
	assert.equal(f.calls.length, 0);
});

test("malformed persisted ownership tokens and rule IDs cannot reach AWS", async (t) => {
	const f = await fixture(t);
	const lease = await grantAccess(f.env, f.deps);
	f.calls.length = 0;
	for (const changed of [
		{ nonce: "-".repeat(36) },
		{ nonce: "f".repeat(100000) },
		{ ruleId: "sgr-0123456789abcdefg" },
	]) {
		writeFileSync(
			f.env.RDS_BUILD_ACCESS_LEASE,
			JSON.stringify({ ...lease, ...changed }),
		);
		await assert.rejects(cleanupAccess(f.env, f.deps), /Invalid/);
	}
	assert.equal(f.calls.length, 0);
});

test("refuses to report cleanup success without AWS acknowledgement and empty readback", async (t) => {
	const f = await fixture(t);
	await grantAccess(f.env, f.deps);
	await assert.rejects(
		cleanupAccess(f.env, {
			...f.deps,
			aws: async (args) =>
				args[1] === "revoke-security-group-ingress"
					? { Return: false }
					: f.aws(args),
		}),
		/did not confirm/,
	);
	const f2 = await fixture(t);
	await grantAccess(f2.env, f2.deps);
	await assert.rejects(
		cleanupAccess(f2.env, {
			...f2.deps,
			aws: async (args) =>
				args[1] === "revoke-security-group-ingress"
					? { Return: true }
					: f2.aws(args),
		}),
		/still present/,
	);
});

test("database credentials stay data and never become host shell code", () => {
	assert.equal(runnerIpv4("198.51.100.7\n"), "198.51.100.7");
	assert.equal(
		databaseHost("mysql://user:p%40%24%28bad%29@db.example.com:3306/tanah"),
		"db.example.com",
	);
	for (const value of [
		"not a URL",
		"https://db.example.com",
		"mysql://user:pass@-bad/tanah",
		"mysql://user:pass@db.example.com:1234/tanah",
		"mysql://user:pass@$(bad)/tanah",
	])
		assert.throws(() => databaseHost(value), /Invalid database/);
});

test("manifest replay passes the derived database URL as literal data", () => {
	const workflow = readFileSync(
		new URL("../../../.github/workflows/shared-dockerize.yml", import.meta.url),
		"utf8",
	).replace(/\r\n/g, "\n");
	const step = workflow
		.split("      - name: Replay the deploy manifest on the local dump\n")[1]
		?.split("      # --- End Local SSG database ---")[0];
	assert.ok(step, "The real manifest replay step must exist");
	assert.match(
		step,
		/LOCAL_DB_URL: \$\{\{ steps\.dump_prod\.outputs\.local_db_url \}\}/,
	);
	const marker = "        run: |\n";
	const start = step.indexOf(marker);
	assert.notEqual(start, -1, "Manifest replay must have a shell command");
	const script = step
		.slice(start + marker.length)
		.split("\n")
		.map((line) => line.replace(/^ {10}/, ""))
		.join("\n");
	const url = "mysql://root:test_123@127.0.0.1:3306/db$(unsafe)";
	const shell =
		process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash";
	const result = spawnSync(
		shell,
		[
			"--noprofile",
			"--norc",
			"-e",
			"-c",
			[
				String.raw`python3() { printf '%s\0' "$@"; }; unsafe() { printf INJECTION_EXECUTED; };`,
				script,
			].join("\n"),
		],
		{
			encoding: "utf8",
			timeout: 5000,
			env: { ...process.env, LOCAL_DB_URL: url },
		},
	);
	assert.ifError(result.error);
	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(result.stdout.split("\0").filter(Boolean), [
		"-m",
		"pip",
		"install",
		"--quiet",
		"PyMySQL[rsa]==1.2.4",
		"devops/deploy/data-deploy/validate_lambda_parser.py",
		"--db",
		url,
	]);
});

test("the SSG restore server and tools follow the live RDS MySQL family", (t) => {
	const workflow = readFileSync(
		new URL("../../../.github/workflows/shared-dockerize.yml", import.meta.url),
		"utf8",
	).replace(/\r\n/g, "\n");
	const credentialScript = workflow
		.split("      - name: Fetch RDS credentials from AWS\n")[1]
		?.split("      - name: Grant owned runner access to RDS\n")[0]
		?.split("        run: |\n")[1];
	assert.ok(credentialScript, "The live-engine discovery step must exist");
	assert.match(
		workflow,
		/mysql-version: \$\{\{ steps\.rds_creds\.outputs\.mysql_version \}\}/,
	);
	const dir = mkdtempSync(join(tmpdir(), "rds-engine-fixture "));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const shell =
		process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash";
	const aws = String.raw`
aws() {
  case "$1" in
    ssm) printf 'mysql://user:fixture-only@db.example.test/tanah\n' ;;
    rds) printf 'sg-0123456789abcdef0	%s\n' "$ENGINE_VERSION" ;;
    *) return 2 ;;
  esac
}
`;
	for (const [engine, expected] of [
		["8.4.9", "8.4.13"],
		["9.7.4.R2.20261118", "9.7.4"],
		["8.0.46", null],
	]) {
		const output = join(dir, engine).replace(/\\/g, "/");
		const result = spawnSync(
			shell,
			["--noprofile", "--norc", "-e", "-c", aws + credentialScript],
			{
				encoding: "utf8",
				timeout: 5000,
				env: { ...process.env, ENGINE_VERSION: engine, GITHUB_OUTPUT: output },
			},
		);
		assert.ifError(result.error);
		assert.equal(result.status, expected ? 0 : 1, result.stderr);
		const outputs = readFileSync(output, "utf8").split("\n");
		assert.ok(outputs.includes("rds_sg=sg-0123456789abcdef0"));
		if (expected) assert.ok(outputs.includes(`mysql_version=${expected}`));
		else assert.ok(!outputs.some((line) => line.startsWith("mysql_version=")));
	}
});

function productionDumpScript() {
	const workflow = readFileSync(
		new URL("../../../.github/workflows/shared-dockerize.yml", import.meta.url),
		"utf8",
	).replace(/\r\n/g, "\n");
	const step = workflow
		.split("      - name: Dump production data into local MySQL\n")[1]
		?.split("      - name: Replay the deploy manifest on the local dump\n")[0];
	assert.ok(step, "The real production dump step must exist");
	const marker = "        run: |\n";
	assert.ok(step.includes(marker));
	return step
		.slice(step.indexOf(marker) + marker.length)
		.split("\n")
		.map((line) => line.replace(/^ {10}/, ""))
		.join("\n");
}

function dumpFixture(t, failures = {}) {
	const dir = mkdtempSync(join(tmpdir(), "rds-tls-fixture "));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const env = {
		...process.env,
		CURL_EXIT: "0",
		MASK_CHECK_EXIT: "0",
		MASKED_COLUMNS: "0",
		COMPRESSION_ALGORITHM: "zstd",
		DUMP_EXIT: "0",
		IMPORT_EXIT: "0",
		RUNNER_TEMP: dir.replace(/\\/g, "/"),
		GITHUB_OUTPUT: join(dir, "output").replace(/\\/g, "/"),
		CURL_ARGS: join(dir, "curl.args").replace(/\\/g, "/"),
		MASK_CHECK_ARGS: join(dir, "mask-check.args").replace(/\\/g, "/"),
		DUMP_ARGS: join(dir, "dump.args").replace(/\\/g, "/"),
		SCHEMA_DUMP_ARGS: join(dir, "schema-dump.args").replace(/\\/g, "/"),
		IMPORT_ARGS: join(dir, "import.args").replace(/\\/g, "/"),
		SCHEMA_IMPORT_ARGS: join(dir, "schema-import.args").replace(/\\/g, "/"),
		IMPORTED_SQL: join(dir, "import.sql").replace(/\\/g, "/"),
		...failures,
	};
	const shell =
		process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash";
	const stub = String.raw`
python3() { case "$*" in *u.hostname*) printf 'db.fixture.example 3306 ci fixture\n';; *) printf 'fixture-password';; esac; }
curl() { printf '%s\0' "$@" > "$CURL_ARGS"; return "$CURL_EXIT"; }
mysqldump() {
  case "$*" in
    *--no-data*)
      printf '%s\0' "$@" > "$SCHEMA_DUMP_ARGS"
      printf 'CREATE TABLE tanahpedia_entry_revision (id CHAR(36));\n'
      ;;
    *)
      printf '%s\0' "$@" > "$DUMP_ARGS"
      printf 'CREATE DATABASE fixture;\n'
      ;;
  esac
  return "$DUMP_EXIT"
}
mysql() {
  case "$*" in
    *information_schema.COLUMNS*)
      printf '%s\0' "$@" > "$MASK_CHECK_ARGS"
      printf '%s\nCompression_algorithm\t%s\n' "$MASKED_COLUMNS" "$COMPRESSION_ALGORITHM"
      return "$MASK_CHECK_EXIT"
      ;;
  esac
  case "$*" in
    *fixture) printf '%s\0' "$@" > "$SCHEMA_IMPORT_ARGS" ;;
    *) printf '%s\0' "$@" > "$IMPORT_ARGS" ;;
  esac
  cat >> "$IMPORTED_SQL"
  return "$IMPORT_EXIT"
}
`;
	const result = spawnSync(
		shell,
		["--noprofile", "--norc", "-e", "-c", stub + productionDumpScript()],
		{ env, encoding: "utf8", timeout: 5000 },
	);
	assert.ifError(result.error);
	return {
		result,
		env,
		args: (file) => readFileSync(file, "utf8").split("\0").filter(Boolean),
	};
}

test("production export overrides setup-mysql's local CA and verifies the RDS hostname", (t) => {
	const f = dumpFixture(t);
	assert.equal(f.result.status, 0, f.result.stderr);
	const bundle = `${f.env.RUNNER_TEMP}/rds-ca-bundle.pem`;
	assert.deepEqual(f.args(f.env.CURL_ARGS), [
		"--fail",
		"--silent",
		"--show-error",
		"--proto",
		"=https",
		"--tlsv1.2",
		"https://truststore.pki.rds.amazonaws.com/il-central-1/il-central-1-bundle.pem",
		"--output",
		bundle,
	]);
	const dump = f.args(f.env.DUMP_ARGS);
	assert.ok(dump.includes(`--ssl-ca=${bundle}`));
	assert.ok(dump.includes("--ssl-mode=VERIFY_IDENTITY"));
	assert.ok(dump.includes("--compression-algorithms=zstd,uncompressed"));
	assert.ok(dump.includes("--zstd-compression-level=1"));
	assert.ok(dump.includes("--single-transaction"));
	assert.ok(dump.includes("--loose-skip-masking-policies"));
	const maskCheck = f.args(f.env.MASK_CHECK_ARGS);
	assert.ok(maskCheck.includes("--ssl-mode=VERIFY_IDENTITY"));
	assert.ok(maskCheck.includes("--compression-algorithms=zstd,uncompressed"));
	assert.ok(maskCheck.includes("--zstd-compression-level=1"));
	assert.ok(maskCheck.includes("--database=fixture"));
	assert.ok(maskCheck.at(-1).includes("SHOW SESSION STATUS LIKE 'Compression_algorithm'"));
	assert.match(f.result.stdout, /RDS dump preflight compression is zstd/);
	// SSG needs the catalogs and existing note chapters together to preserve
	// production commentary IDs and chapters absent from the incoming pack.
	// Operational/admin tables are the reviewed exclusions, never content tables.
	assert.ok(dump.includes("--databases"));
	assert.equal(dump[dump.indexOf("--databases") + 1], "fixture");
	const excludedTables = dump
		.filter((option) => option.startsWith("--ignore-table=fixture."))
		.map((option) => option.slice("--ignore-table=fixture.".length))
		.sort();
	assert.deepEqual(excludedTables, [
		"tanah_article_link_checkpoint",
		"tanah_article_link_proposal",
		"tanah_daily_bulletin",
		"tanah_daily_bulletin_delivery",
		"tanah_daily_bulletin_email_admission",
		"tanah_daily_bulletin_email_cohort",
		"tanah_daily_bulletin_email_job",
		"tanah_daily_bulletin_email_notification",
		"tanah_daily_bulletin_email_recipient",
		"tanah_daily_bulletin_email_rollout",
		"tanah_daily_bulletin_email_settings",
		"tanah_daily_bulletin_join_link_audit",
		"tanah_daily_bulletin_signup_intent",
		"tanah_daily_bulletin_subscriber",
		"tanah_daily_bulletin_telegram_job",
		"tanah_daily_bulletin_telegram_settings",
		"tanah_daily_bulletin_whatsapp_job",
		"tanah_daily_bulletin_whatsapp_settings",
		"tanah_daily_bulletin_whatsapp_verification",
		"tanah_push_device",
		"tanah_web_push_subscription",
		"tanahpedia_article_link_import",
		"tanahpedia_article_link_import_lock",
		"tanahpedia_contribution",
		"tanahpedia_contribution_agent",
		"tanahpedia_contribution_agent_bundle",
		"tanahpedia_entry_revision",
		"website_dedication_expiry_receipt",
		"website_dedication_expiry_snapshot",
		"website_revalidation_publication",
		"website_revalidation_queue",
		"website_revalidation_warmup",
	]);
	assert.ok(
		!excludedTables.some((table) => ["parshan", "perush", "note"].includes(table)),
	);
	assert.ok(!dump.includes("--no-data"));
	assert.deepEqual(f.args(f.env.SCHEMA_DUMP_ARGS), [
		"-h",
		"db.fixture.example",
		"-P",
		"3306",
		"-u",
		"ci",
		`--ssl-ca=${bundle}`,
		"--ssl-mode=VERIFY_IDENTITY",
		"--single-transaction",
		"--no-data",
		"--skip-add-drop-table",
		"--no-tablespaces",
		"--loose-skip-masking-policies",
		"--column-statistics=0",
		"--set-gtid-purged=OFF",
		"--default-character-set=utf8mb4",
		"fixture",
		"tanahpedia_entry_revision",
	]);
	assert.deepEqual(f.args(f.env.IMPORT_ARGS), [
		"-h",
		"127.0.0.1",
		"-u",
		"root",
		"-ptest_123",
	]);
	assert.deepEqual(f.args(f.env.SCHEMA_IMPORT_ARGS), [
		"-h",
		"127.0.0.1",
		"-u",
		"root",
		"-ptest_123",
		"fixture",
	]);
	const importedSql = readFileSync(f.env.IMPORTED_SQL, "utf8");
	assert.match(importedSql, /CREATE DATABASE fixture;/);
	assert.match(importedSql, /CREATE TABLE tanahpedia_entry_revision/);
	assert.equal(
		readFileSync(f.env.GITHUB_OUTPUT, "utf8"),
		"local_db_url=mysql://root:test_123@127.0.0.1:3306/fixture\n",
	);
});

test("logs the uncompressed fallback and completes both snapshot imports", (t) => {
	const f = dumpFixture(t, { COMPRESSION_ALGORITHM: "" });
	assert.equal(f.result.status, 0, f.result.stderr);
	assert.match(f.result.stdout, /RDS dump preflight compression is uncompressed/);
	assert.equal(
		readFileSync(f.env.GITHUB_OUTPUT, "utf8"),
		"local_db_url=mysql://root:test_123@127.0.0.1:3306/fixture\n",
	);
});

for (const [stage, failure] of [
	["CA download", { CURL_EXIT: "22" }],
	["masking policy check", { MASK_CHECK_EXIT: "1" }],
	["unsupported masking policy", { MASKED_COLUMNS: "1" }],
	["production dump", { DUMP_EXIT: "2" }],
	["local import", { IMPORT_EXIT: "1" }],
]) {
	test(`failed ${stage} prevents manifest replay handoff`, (t) => {
		const f = dumpFixture(t, failure);
		assert.notEqual(f.result.status, 0);
		assert.throws(() => readFileSync(f.env.GITHUB_OUTPUT), { code: "ENOENT" });
		if (failure.CURL_EXIT || failure.MASK_CHECK_EXIT || failure.MASKED_COLUMNS)
			assert.throws(() => readFileSync(f.env.DUMP_ARGS), { code: "ENOENT" });
	});
}

async function recoveryFixture(t) {
	const f = await fixture(t);
	Object.assign(f.env, {
		GITHUB_REPOSITORY: "example/project",
		RDS_BUILD_TARGET_RUN_ID: "1234",
		RDS_BUILD_TARGET_RUN_ATTEMPT: "2",
	});
	const source = "a".repeat(40);
	const metadata = {
		id: 1234,
		run_attempt: 2,
		head_sha: source,
		name: "Continuous Integration",
		path: ".github/workflows/ci.yml",
		repository: { full_name: f.env.GITHUB_REPOSITORY },
		head_repository: { full_name: f.env.GITHUB_REPOSITORY },
		status: "completed",
		conclusion: "failure",
	};
	const job = {
		id: 7,
		run_id: 1234,
		run_attempt: 2,
		head_sha: source,
		name: "Package Website ARM64 / Package",
		status: "completed",
		conclusion: "failure",
		// GitHub can finish the lost-runner job while its last step stays active.
		steps: [{ name: "Export Docker Image", status: "in_progress" }],
	};
	const inventory = { total_count: 1, jobs: [job] };
	const database = {
		DBInstances: [
			{
				DBInstanceIdentifier: "tanah-mysql",
				DBInstanceArn: "arn:aws:rds:il-central-1:123456789012:db:tanah-mysql",
				VpcSecurityGroups: [
					{ VpcSecurityGroupId: f.env.RDS_SECURITY_GROUP, Status: "active" },
				],
			},
		],
	};
	const githubCalls = [];
	const github = async (endpoint, options) => {
		if (endpoint.includes("/git/")) return f.deps.github(endpoint, options);
		githubCalls.push(endpoint);
		assert.ok(
			endpoint.startsWith(
				`repos/example/project/actions/runs/${f.env.RDS_BUILD_TARGET_RUN_ID}/attempts/${f.env.RDS_BUILD_TARGET_RUN_ATTEMPT}`,
			),
		);
		return structuredClone(endpoint.includes("/jobs?") ? inventory : metadata);
	};
	f.setRules([f.rule(f.legacyTags())]);
	const aws = async (args) => {
		if (args[0] === "rds") {
			f.calls.push(args);
			return structuredClone(database);
		}
		return f.aws(args);
	};
	return {
		...f,
		metadata,
		job,
		inventory,
		database,
		githubCalls,
		deps: { aws, github },
		grantDeps: { ...f.deps, aws, github },
	};
}

const revokes = (f) =>
	f.calls.filter((args) => args[1] === "revoke-security-group-ingress");

test("both native build leases are cleaned while a newer attempt stays untouched", async (t) => {
	const f = await recoveryFixture(t);
	const second = f.rule(f.legacyTags());
	second.SecurityGroupRuleId = "sgr-11111111111111111";
	second.CidrIpv4 = "198.51.100.8/32";
	second.Tags.find((tag) => tag.Key === "BuildLease").Value =
		"11111111-1111-4111-a111-111111111111";
	const newer = structuredClone(second);
	newer.SecurityGroupRuleId = "sgr-22222222222222222";
	newer.Tags.find((tag) => tag.Key === "RunAttempt").Value = "3";
	let rules = [f.rule(f.legacyTags()), second, newer];
	const aws = async (args) => {
		if (args[1] === "describe-security-group-rules") {
			const idFilter = args.find((arg) =>
				arg.startsWith("Name=security-group-rule-id,Values="),
			);
			return {
				SecurityGroupRules: structuredClone(
					rules.filter((rule) =>
						idFilter
							? rule.SecurityGroupRuleId === idFilter.split("Values=")[1]
							: rule.Tags.some(
									(tag) => tag.Key === "RunAttempt" && tag.Value === "2",
								),
					),
				),
			};
		}
		if (args[1] === "revoke-security-group-ingress") {
			f.calls.push(args);
			rules = rules.filter((rule) => rule.SecurityGroupRuleId !== args.at(-1));
			return { Return: true };
		}
		return f.deps.aws(args);
	};
	assert.deepEqual(
		(await cleanupCompletedBuild(f.env, { ...f.deps, aws })).removed,
		[ruleId, second.SecurityGroupRuleId],
	);
	assert.deepEqual(rules, [newer]);
	assert.equal(revokes(f).length, 2);
});

test("recovery rejects excessive rules and incomplete bounded job pages", async (t) => {
	const f = await recoveryFixture(t);
	f.setRules(
		[0, 1, 2].map((index) => {
			const rule = f.rule(f.legacyTags());
			rule.Tags.find((tag) => tag.Key === "BuildLease").Value =
				`${index}1111111-1111-4111-a111-111111111111`;
			return rule;
		}),
	);
	await assert.rejects(cleanupCompletedBuild(f.env, f.deps), /Ambiguous/);
	assert.equal(revokes(f).length, 0);
	const github = async (endpoint) => {
		if (!endpoint.includes("/jobs?")) return f.metadata;
		return {
			total_count: 1000,
			jobs: [{ ...f.job, id: Number(endpoint.split("page=").at(-1)) }],
		};
	};
	await assert.rejects(
		completedBuildRun(f.env, { github }),
		/exceeds the cleanup bound/,
	);
});

test("a completed lost-runner attempt is recovered without its local journal and repeated cleanup is harmless", async (t) => {
	const f = await recoveryFixture(t);
	const result = await cleanupCompletedBuild(f.env, f.deps);
	assert.deepEqual(result, { run: "1234", attempt: "2", removed: [ruleId] });
	assert.deepEqual(revokes(f), [
		[
			"ec2",
			"revoke-security-group-ingress",
			"--group-id",
			f.env.RDS_SECURITY_GROUP,
			"--security-group-rule-ids",
			ruleId,
		],
	]);
	const reads = f.calls.filter(
		(args) => args[1] === "describe-security-group-rules",
	);
	assert.ok(reads[0].includes("Name=tag:Source,Values=github-actions-build"));
	assert.ok(reads[1].includes(`Name=security-group-rule-id,Values=${ruleId}`));
	assert.equal(reads.length, 3);
	assert.deepEqual(await cleanupCompletedBuild(f.env, f.deps), {
		run: "1234",
		attempt: "2",
		removed: [],
	});
	assert.equal(revokes(f).length, 1);
});

for (const change of [
	{ id: 5678 },
	{ run_attempt: 3 },
	{ name: "Other workflow" },
	{ path: ".github/workflows/untrusted.yml" },
	{ repository: { full_name: "foreign/project" } },
	{ head_repository: { full_name: "fork/project" } },
	{ status: "in_progress" },
	{ conclusion: null },
	{ head_sha: "not-a-commit" },
]) {
	test(`recovery refuses untrusted or active CI metadata ${JSON.stringify(change)}`, async (t) => {
		const f = await recoveryFixture(t);
		Object.assign(f.metadata, change);
		await assert.rejects(
			cleanupCompletedBuild(f.env, f.deps),
			/completed CI attempt/,
		);
		assert.equal(f.calls.length, 0);
	});
}

for (const change of [
	{ GITHUB_REPOSITORY: "../project" },
	{ GITHUB_REPOSITORY: "example/../project" },
	{ RDS_BUILD_TARGET_RUN_ID: "0" },
	{ RDS_BUILD_TARGET_RUN_ATTEMPT: "-1" },
]) {
	test(`invalid recovery input never reaches GitHub ${JSON.stringify(change)}`, async (t) => {
		const f = await recoveryFixture(t);
		await assert.rejects(
			completedBuildRun({ ...f.env, ...change }, f.deps),
			/Invalid completed/,
		);
		assert.equal(f.githubCalls.length, 0);
	});
}

test("all pages of the exact attempt are checked before AWS, including an active last-page job", async (t) => {
	const f = await recoveryFixture(t);
	const jobs = Array.from({ length: 101 }, (_, index) => ({
		...f.job,
		id: index + 1,
	}));
	const github = async (endpoint) => {
		if (!endpoint.includes("/jobs?")) return f.metadata;
		const page = Number(
			new URL(endpoint, "https://api.github.com/").searchParams.get("page"),
		);
		return {
			total_count: jobs.length,
			jobs: jobs.slice((page - 1) * 100, page * 100),
		};
	};
	assert.equal((await completedBuildRun(f.env, { github })).jobs.length, 101);
	jobs[100].status = "in_progress";
	await assert.rejects(
		cleanupCompletedBuild(f.env, { ...f.deps, github }),
		/active, incomplete/,
	);
	assert.equal(f.calls.length, 0);
});

for (const change of [
	{ id: "7" },
	{ run_id: 1235 },
	{ run_attempt: 3 },
	{ head_sha: "b".repeat(40) },
	{ status: "queued" },
	{ conclusion: null },
]) {
	test(`recovery refuses incomplete or mismatched job ${JSON.stringify(change)}`, async (t) => {
		const f = await recoveryFixture(t);
		Object.assign(f.job, change);
		await assert.rejects(
			cleanupCompletedBuild(f.env, f.deps),
			/active, incomplete/,
		);
		assert.equal(f.calls.length, 0);
	});
}

for (const change of [
	{ total_count: -1 },
	{ total_count: 1001 },
	{ total_count: "1" },
	{ total_count: 0 },
	{ total_count: 2, jobs: [] },
	{ jobs: null },
]) {
	test(`incomplete job inventories fail closed ${JSON.stringify(change)}`, async (t) => {
		const f = await recoveryFixture(t);
		Object.assign(f.inventory, change);
		await assert.rejects(cleanupCompletedBuild(f.env, f.deps), /job inventory/);
		assert.equal(f.calls.length, 0);
	});
}

test("duplicate and changing paginated inventories cannot reach AWS", async (t) => {
	const f = await recoveryFixture(t);
	f.inventory.jobs.push(f.job);
	f.inventory.total_count = 2;
	await assert.rejects(
		cleanupCompletedBuild(f.env, f.deps),
		/active, incomplete/,
	);
	const github = async (endpoint) => {
		if (!endpoint.includes("/jobs?")) return f.metadata;
		return { total_count: endpoint.endsWith("page=1") ? 2 : 3, jobs: [f.job] };
	};
	await assert.rejects(
		cleanupCompletedBuild(f.env, { ...f.deps, github }),
		/Invalid CI job inventory/,
	);
	assert.equal(f.calls.length, 0);
});

test("a previous completed attempt is read by its immutable attempt endpoint", async (t) => {
	const f = await recoveryFixture(t);
	await completedBuildRun(f.env, f.deps);
	assert.deepEqual(f.githubCalls, [
		"repos/example/project/actions/runs/1234/attempts/2",
		"repos/example/project/actions/runs/1234/attempts/2/jobs?per_page=100&page=1",
	]);
});

test("wrong AWS account or region cannot inspect or revoke database access", async (t) => {
	const f = await recoveryFixture(t);
	await assert.rejects(
		cleanupCompletedBuild({ ...f.env, AWS_REGION: "us-east-1" }, f.deps),
		/region/,
	);
	assert.equal(f.calls.length, 0);
	await assert.rejects(
		cleanupCompletedBuild(f.env, {
			...f.deps,
			aws: async () => ({ Account: "111111111111" }),
		}),
		/account/,
	);
	assert.equal(revokes(f).length, 0);
});

for (const change of [
	{ DBInstanceIdentifier: "foreign-db" },
	{ DBInstanceArn: "arn:aws:rds:us-east-1:111111111111:db:tanah-mysql" },
	{ VpcSecurityGroups: [] },
	{ VpcSecurityGroups: [{ VpcSecurityGroupId: "invalid", Status: "active" }] },
	{
		VpcSecurityGroups: [
			{ VpcSecurityGroupId: "sg-0123456789abcdef0", Status: "applying" },
		],
	},
]) {
	test(`recovery requires actual active database groups ${JSON.stringify(change)}`, async (t) => {
		const f = await recoveryFixture(t);
		Object.assign(f.database.DBInstances[0], change);
		await assert.rejects(
			cleanupCompletedBuild(f.env, f.deps),
			/database security group/,
		);
		assert.equal(revokes(f).length, 0);
	});
}

test("ambiguous database identities and duplicate groups are rejected", async (t) => {
	const f = await recoveryFixture(t);
	f.database.DBInstances.push(f.database.DBInstances[0]);
	await assert.rejects(cleanupCompletedBuild(f.env, f.deps), /inventory/);
	f.database.DBInstances.pop();
	f.database.DBInstances[0].VpcSecurityGroups.push(
		f.database.DBInstances[0].VpcSecurityGroups[0],
	);
	await assert.rejects(cleanupCompletedBuild(f.env, f.deps), /Duplicate/);
	assert.equal(revokes(f).length, 0);
});

for (const change of [
	{ GroupOwnerId: "111111111111" },
	{ GroupId: "sg-11111111111111111" },
	{ IsEgress: true },
	{ IpProtocol: "-1" },
	{ FromPort: 0 },
	{ ToPort: 65535 },
	{ CidrIpv4: "198.51.100.7/24" },
	{ CidrIpv4: "::1/32" },
	{ SecurityGroupRuleId: "invalid" },
	{ Tags: [] },
]) {
	test(`recovery refuses unsafe rule fields ${JSON.stringify(change)}`, async (t) => {
		const f = await recoveryFixture(t);
		f.setRules([{ ...f.rule(), ...change }]);
		if ("Tags" in change) {
			await cleanupCompletedBuild(f.env, f.deps);
		} else {
			await assert.rejects(cleanupCompletedBuild(f.env, f.deps));
		}
		assert.equal(revokes(f).length, 0);
	});
}

for (const [key, value] of Object.entries({
	Source: "foreign",
	RunId: "5678",
	RunAttempt: "3",
	Job: "foreign",
	BuildLease: "invalid",
})) {
	test(`recovery never revokes a foreign ${key} tag`, async (t) => {
		const f = await recoveryFixture(t);
		const rule = f.rule(f.legacyTags());
		rule.Tags.find((tag) => tag.Key === key).Value = value;
		f.setRules([rule]);
		if (key === "Job" || key === "Source") await assert.rejects(cleanupCompletedBuild(f.env, f.deps));
		else await cleanupCompletedBuild(f.env, f.deps);
		assert.equal(revokes(f).length, 0);
	});
}

test("the entire rule set is validated before deleting even one valid lease", async (t) => {
	const f = await recoveryFixture(t);
	const invalid = {
			...f.rule(
				f.legacyTags("11111111-1111-4111-a111-111111111111"),
			),
			SecurityGroupRuleId: "sgr-11111111111111111",
			IpProtocol: "-1",
		};
		f.setRules([f.rule(f.legacyTags()), invalid]);
	await assert.rejects(cleanupCompletedBuild(f.env, f.deps), /does not match/);
	assert.equal(revokes(f).length, 0);
	f.setRules([f.rule(f.legacyTags()), f.rule(f.legacyTags())]);
	await assert.rejects(cleanupCompletedBuild(f.env, f.deps), /Ambiguous/);
	assert.equal(revokes(f).length, 0);
});

test("rules require a real completed website package job", async (t) => {
	const f = await recoveryFixture(t);
	f.job.name = "Package API / Package";
	await assert.rejects(
		cleanupCompletedBuild(f.env, f.deps),
		/completed website build/,
	);
	assert.equal(revokes(f).length, 0);
});

test("truncated rule inventory, fresh ownership changes, and ambiguous ID reads fail closed", async (t) => {
	const f = await recoveryFixture(t);
	for (const response of [
		{ NextToken: "more", SecurityGroupRules: [f.rule()] },
		{},
	]) {
		const aws = async (args) =>
			args[1] === "describe-security-group-rules" ? response : f.deps.aws(args);
		await assert.rejects(
			cleanupCompletedBuild(f.env, { ...f.deps, aws }),
			/incomplete/,
		);
	}
	for (const rules of [
		[{ ...f.rule(), CidrIpv4: "198.51.100.8/32" }],
		[f.rule(), f.rule()],
	]) {
		const aws = async (args) =>
			args.includes(`Name=security-group-rule-id,Values=${ruleId}`)
				? { SecurityGroupRules: rules }
				: f.deps.aws(args);
		await assert.rejects(cleanupCompletedBuild(f.env, { ...f.deps, aws }));
	}
	assert.equal(revokes(f).length, 0);
});

test("concurrent ordinary cleanup can remove a rule before the final read", async (t) => {
	const f = await recoveryFixture(t);
	const aws = async (args) =>
		args.includes(`Name=security-group-rule-id,Values=${ruleId}`)
			? { SecurityGroupRules: [] }
			: f.deps.aws(args);
	assert.deepEqual(
		(await cleanupCompletedBuild(f.env, { ...f.deps, aws })).removed,
		[],
	);
	assert.equal(revokes(f).length, 0);
});

test("recovery requires a revoke acknowledgment and independent absence proof", async (t) => {
	const f = await recoveryFixture(t);
	for (const Return of [false, true]) {
		const aws = async (args) =>
			args[1] === "revoke-security-group-ingress"
				? { Return }
				: f.deps.aws(args);
		await assert.rejects(
			cleanupCompletedBuild(f.env, { ...f.deps, aws }),
			Return ? /still present/ : /did not confirm/,
		);
	}
});

test("production website packaging and cleanup can write the lock registry branch", () => {
	const { jobs } = parse(
		readFileSync(
			new URL("../../../.github/workflows/ci.yml", import.meta.url),
			"utf8",
		),
	);
	const shared = readFileSync(
		new URL("../../../.github/workflows/shared-dockerize.yml", import.meta.url),
		"utf8",
	).replace(/\r\n/g, "\n");
	const cleanup = readFileSync(
		new URL(
			"../../../.github/workflows/rds-build-access-cleanup.yml",
			import.meta.url,
		),
		"utf8",
	).replace(/\r\n/g, "\n");
	assert.equal(parse(shared).permissions, undefined);
	assert.deepEqual(jobs.package_website.permissions, {
		contents: "write",
		actions: "read",
		"id-token": "write",
	});
	assert.deepEqual(jobs.package_website_preview.permissions, {
		contents: "read",
		actions: "read",
	});
	assert.deepEqual(jobs.package_website_preview.secrets, {
		MAPBOX_PUBLIC_TOKEN: "${{ secrets.MAPBOX_PUBLIC_TOKEN }}",
	});
	assert.match(
		cleanup,
		/permissions:\n      actions: read\n      contents: write\n      id-token: write/,
	);
	const grantStep = shared
		.split("      - name: Grant owned runner access to RDS\n")[1]
		?.split("\n      - name:")[0];
	const cleanupStep = shared
		.split("      - name: Remove only this build's RDS access rule\n")[1]
		?.split("\n      - name:")[0];
	assert.match(grantStep, /GH_TOKEN: \$\{\{ github\.token \}\}/);
	assert.match(cleanupStep, /GH_TOKEN: \$\{\{ github\.token \}\}/);
	assert.match(cleanup, /GH_TOKEN: \$\{\{ github\.token \}\}/);
});

test("privileged completion cleanup checks trusted default-branch code before AWS authentication", () => {
	const workflow = readFileSync(
		new URL(
			"../../../.github/workflows/rds-build-access-cleanup.yml",
			import.meta.url,
		),
		"utf8",
	);
	const configuration = parse(workflow);
	assert.equal(configuration.concurrency, undefined);
	assert.deepEqual(configuration.jobs.cleanup.concurrency, {
		group: "${{ github.repository }}-rds-cleanup",
		"cancel-in-progress": false,
	});
	assert.deepEqual(configuration.on.workflow_run, {
		workflows: ["Continuous Integration"],
		types: ["completed"],
		branches: ["master"],
	});
	assert.equal(
		configuration.jobs.cleanup.if,
		[
			"github.ref == 'refs/heads/master' &&",
			"(github.event_name == 'workflow_dispatch' ||",
			"(github.event_name == 'workflow_run' &&",
			"github.event.workflow_run.head_repository.full_name == github.repository &&",
			"(github.event.workflow_run.event == 'push' || github.event.workflow_run.event == 'workflow_dispatch')))",
		].join(" "),
	);
	assert.match(
		workflow,
		/ref: \$\{\{ github\.event\.repository\.default_branch \}\}/,
	);
	assert.ok(
		workflow.indexOf("rds-build-access.mjs check-run") <
			workflow.indexOf("aws-actions/configure-aws-credentials"),
	);
	assert.doesNotMatch(workflow, /download-artifact|workflow_run\.head_sha/);
	assert.match(workflow, /actions: read/);
	assert.match(workflow, /cancel-in-progress: false/);
	// Every completion shares one serialized sweep, never a per-run backlog.
	assert.match(
		workflow,
		/group: \$\{\{ github\.repository \}\}-rds-cleanup\b/,
	);
	assert.doesNotMatch(workflow, /queue: max/);
	assert.match(workflow, /rds-build-access\.mjs cleanup-all/);
	// A lone run_id or run_attempt is rejected instead of guessed at.
	assert.match(
		workflow,
		/\(inputs\.run_id == ''\) != \(inputs\.run_attempt == ''\)/,
	);
});

async function sweepFixture(t, builds = {}) {
	const f = await fixture(t);
	f.env.GITHUB_REPOSITORY = "example/project";
	const source = "a".repeat(40);
	const database = {
		DBInstances: [
			{
				DBInstanceIdentifier: "tanah-mysql",
				DBInstanceArn:
					"arn:aws:rds:il-central-1:123456789012:db:tanah-mysql",
				VpcSecurityGroups: [
					{ Status: "active", VpcSecurityGroupId: "sg-12345678" },
				],
			},
		],
	};
	const rules = [];
	const githubCalls = [];
	for (const [key, build] of Object.entries(builds)) {
		const [run, attempt] = key.split("/");
		for (let i = 0; i < (build.ruleCount ?? 1); i++) {
			const rule = f.rule(f.legacyTags());
			rule.GroupId = "sg-12345678";
			rule.SecurityGroupRuleId = `sgr-${String(rules.length).padStart(17, "0")}`;
			rule.Tags = [
				...rule.Tags.filter(
					({ Key }) =>
						!["RunId", "RunAttempt", "BuildLease"].includes(Key),
				),
				{ Key: "RunId", Value: run },
				{ Key: "RunAttempt", Value: attempt },
				{ Key: "BuildLease", Value: `${nonce.slice(0, -1)}${i}` },
			];
			rules.push(rule);
		}
		build.metadata ??= {
			id: Number(run),
			run_attempt: Number(attempt),
			head_sha: source,
			name: "Continuous Integration",
			path: ".github/workflows/ci.yml",
			repository: { full_name: "example/project" },
			head_repository: { full_name: "example/project" },
			status: "completed",
			conclusion: "failure",
		};
		build.jobs ??= [
			{
				id: 11,
				run_id: Number(run),
				run_attempt: Number(attempt),
				head_sha: source,
				name: "Package Website / Package",
				status: "completed",
				conclusion: "success",
			},
		];
	}
	const awsCalls = [];
	const aws = async (args) => {
		awsCalls.push(args.join(" "));
		switch (args[1]) {
			case "get-caller-identity":
				return { Account: "123456789012" };
			case "describe-db-instances":
				return database;
			case "revoke-security-group-ingress": {
				const index = rules.findIndex(
					(rule) => rule.SecurityGroupRuleId === args.at(-1),
				);
				assert.notStrictEqual(index, -1);
				rules.splice(index, 1);
				return { Return: true };
			}
			case "describe-security-group-rules": {
				const joined = args.join(" ");
				if (joined.includes("security-group-rule-id"))
					return {
						SecurityGroupRules: rules.filter(
							(rule) =>
								rule.SecurityGroupRuleId ===
								args.at(-1).split("Values=")[1],
						),
					};
				const token = args.indexOf("--next-token");
				const page = token === -1 ? 0 : Number(args[token + 1]);
				return {
					SecurityGroupRules: rules.slice(page, page + 1),
					NextToken: page + 1 < rules.length ? String(page + 1) : undefined,
				};
			}
			default:
				throw new Error(`Unexpected AWS command ${args[1]}`);
		}
	};
	const github = async (path, options) => {
		if (path.includes("/git/")) return f.deps.github(path, options);
		githubCalls.push(path);
		const match = path.match(/actions\/runs\/(\d+)\/attempts\/(\d+)/);
		assert.ok(match);
		const build = builds[`${match[1]}/${match[2]}`];
		assert.ok(build);
		if (path.endsWith("/jobs?per_page=100&page=1"))
			return { total_count: build.jobs.length, jobs: build.jobs };
		return build.metadata;
	};
	return { env: f.env, rules, githubCalls, awsCalls, deps: { aws, github } };
}

test("sweep revokes every completed build's leases and skips an active attempt", async (t) => {
	const { env, rules, githubCalls, deps } = await sweepFixture(t, {
		"1234/2": {},
		"5678/1": {
			metadata: {
				id: 5678,
				run_attempt: 1,
				head_sha: "a".repeat(40),
				name: "Continuous Integration",
				path: ".github/workflows/ci.yml",
				repository: { full_name: "example/project" },
				head_repository: { full_name: "example/project" },
				status: "in_progress",
				conclusion: null,
			},
		},
	});
	const result = await cleanupCompletedBuilds(env, deps);
	assert.deepStrictEqual(result.removed, ["sgr-00000000000000000"]);
	assert.strictEqual(result.skipped.length, 1);
	assert.match(result.skipped[0], /^5678\/1:/);
	assert.deepStrictEqual(result.orphaned, []);
	assert.strictEqual(rules.length, 1);
	assert.strictEqual(rules[0].SecurityGroupRuleId, "sgr-00000000000000001");
	// Both builds were inspected; only the completed one's lease was revoked.
	assert.deepStrictEqual(githubCalls.sort(), [
		"repos/example/project/actions/runs/1234/attempts/2",
		"repos/example/project/actions/runs/1234/attempts/2/jobs?per_page=100&page=1",
		"repos/example/project/actions/runs/5678/attempts/1",
	]);
});

test("sweep removes nothing and calls no APIs when no leases exist", async (t) => {
	const { env, githubCalls, deps } = await sweepFixture(t);
	assert.deepStrictEqual(await cleanupCompletedBuilds(env, deps), {
		removed: [],
		skipped: [],
		orphaned: [],
	});
	assert.deepStrictEqual(githubCalls, []);
});

test("sweep reports rules it cannot attribute to a build", async (t) => {
	const foreign = {
		SecurityGroupRuleId: "sgr-foreign",
		GroupId: "sg-12345678",
		CidrIpv4: "9.9.9.9/32",
		Tags: [
			{ Key: "Source", Value: "github-actions-build" },
			{ Key: "RunId", Value: "not-a-number" },
			{ Key: "RunAttempt", Value: "1" },
		],
		IsEgress: false,
		IpProtocol: "tcp",
		FromPort: 3306,
		ToPort: 3306,
	};
	const { env, rules, deps } = await sweepFixture(t, { "1234/2": {} });
	rules.push(foreign);
	const result = await cleanupCompletedBuilds(env, deps);
	assert.deepStrictEqual(result.removed, ["sgr-00000000000000000"]);
	assert.deepStrictEqual(result.orphaned, ["sgr-foreign"]);
	assert.ok(rules.includes(foreign));
});

test("sweep fails closed on an ambiguous build's ownership", async (t) => {
	const { env, rules, deps } = await sweepFixture(t, {
		"1234/2": { ruleCount: 3 },
		"9999/1": {},
	});
	// Three leases for one attempt exceed the website build bound; unlike a
	// still-active attempt this is a verification failure, so the run fails
	// instead of silently retrying forever.
	await assert.rejects(
		cleanupCompletedBuilds(env, deps),
		/Ambiguous website build access ownership/,
	);
	assert.strictEqual(rules.length, 4);
});

test("sweep fails the run on a revoke error, like cleanup-run", async (t) => {
	const { env, rules, deps } = await sweepFixture(t, { "1234/2": {} });
	const aws = async (args) => {
		if (args[1] === "revoke-security-group-ingress")
			return { Return: false };
		return deps.aws(args);
	};
	await assert.rejects(
		cleanupCompletedBuilds(env, { ...deps, aws }),
		/AWS did not confirm build access removal/,
	);
	assert.strictEqual(rules.length, 1);
});

test("sweep keeps a deleted run's access reported without aborting others", async (t) => {
	const { env, rules, deps } = await sweepFixture(t, {
		"1234/2": {},
		"9999/1": {},
	});
	const github = async (path, options) => {
		if (path.includes("/9999/")) throw new Error("gh: Not Found (HTTP 404)");
		return deps.github(path, options);
	};
	const result = await cleanupCompletedBuilds(env, { ...deps, github });
	assert.deepStrictEqual(result.removed, ["sgr-00000000000000000"]);
	assert.strictEqual(result.skipped.length, 1);
	assert.match(result.skipped[0], /9999\/1: .*no longer recorded/);
	assert.strictEqual(rules.length, 1);
	assert.strictEqual(rules[0].SecurityGroupRuleId, "sgr-00000000000000001");
});

test("sweep keeps cleaning other builds when a lease's run was deleted", async (t) => {
	const { env, rules, deps } = await sweepFixture(t, {
		// Deleted attempt first, so the test proves builds listed after it
		// are still revoked.
		"9999/1": {},
		"1234/2": {},
	});
	const github = async (path, options) => {
		if (path.includes("/9999/")) throw new Error("gh: Not Found (HTTP 404)");
		return deps.github(path, options);
	};
	const result = await cleanupCompletedBuilds(env, { ...deps, github });
	assert.deepStrictEqual(result.removed, ["sgr-00000000000000001"]);
	assert.deepStrictEqual(result.skipped.length, 1);
	assert.match(result.skipped[0], /^9999\/1:/);
	assert.strictEqual(rules.length, 1);
	assert.strictEqual(rules[0].SecurityGroupRuleId, "sgr-00000000000000000");
});


test("stale EC2 inventory cannot strand the registry's current replacement", async (t) => {
	const f = await recoveryFixture(t);
	const replacementId = "sgr-11111111111111111";
	const stale = f.rule(f.sharedTags());
	const replacement = f.rule(f.sharedTags());
	replacement.SecurityGroupRuleId = replacementId;
	f.setRules([replacement]);
	const key = `${f.env.RDS_SECURITY_GROUP}|198.51.100.7/32`;
	const publishRegistry = (currentRuleId) =>
		f.lock.publish(
			`rds-build-access-lock ${JSON.stringify({
				version: 2,
				owner: null,
				expiresAt: 0,
				rules: {
					[key]: {
						account: "123456789012",
						group: f.env.RDS_SECURITY_GROUP,
						cidr: "198.51.100.7/32",
						ruleId: currentRuleId,
						holders: {
							[nonce]: { run: "1234", attempt: "2", job: "package" },
						},
					},
				},
			})}`,
		);
	publishRegistry(ruleId);
	let lockReads = 0;
	const github = async (endpoint, options) => {
		if (
			endpoint.endsWith(`/git/ref/${lockBranch}`) &&
			(!options || !options.method || options.method === "GET")
		) {
			lockReads += 1;
			// The first read builds the initial lease inventory. Move the registry
			// to the replacement immediately before cleanup acquires the lock.
			if (lockReads === 2) publishRegistry(replacementId);
		}
		return f.deps.github(endpoint, options);
	};
	let listed = false;
	const aws = async (args) => {
		if (
			args[1] === "describe-security-group-rules" &&
			!listed &&
			!args.some((arg) => arg.startsWith("Name=security-group-rule-id,"))
		) {
			listed = true;
			return { SecurityGroupRules: structuredClone([stale]) };
		}
		return f.deps.aws(args);
	};

	const result = await cleanupCompletedBuild(f.env, { ...f.deps, aws, github });
	assert.equal(listed, true);
	assert.ok(lockReads >= 2);
	assert.deepEqual(result.removed, [replacementId]);
	assert.equal(f.rules().length, 0);
	assert.deepEqual(f.lock.state().rules, {});
});

test("recovery adopts the interrupted grant job whose receipt is EC2-only", async (t) => {
	const f = await recoveryFixture(t);
	const replacementNonce = "aaaaaaaa-0247-45de-a281-1296f2111fa1";
	const replacementId = "sgr-11111111111111111";
	const replacement = f.rule([
		{ Key: "Source", Value: "github-actions-build" },
		{ Key: "LeaseScheme", Value: "v2" },
		{ Key: `BuildLease-${nonce}`, Value: "1234/2/package" },
		{ Key: `BuildLease-${replacementNonce}`, Value: "5678/1/package" },
	]);
	replacement.SecurityGroupRuleId = replacementId;
	f.setRules([replacement]);
	const key = `${f.env.RDS_SECURITY_GROUP}|198.51.100.7/32`;
	f.lock.publish(
		`rds-build-access-lock ${JSON.stringify({
			version: 2,
			owner: null,
			expiresAt: 0,
			rules: {
				[key]: {
					account: "123456789012",
					group: f.env.RDS_SECURITY_GROUP,
					cidr: "198.51.100.7/32",
					ruleId,
					holders: {
						[nonce]: { run: "1234", attempt: "2", job: "package" },
					},
				},
			},
		})}`,
	);
	f.env.RDS_BUILD_TARGET_RUN_ID = "5678";
	f.env.RDS_BUILD_TARGET_RUN_ATTEMPT = "1";
	Object.assign(f.metadata, {
		id: 5678,
		run_attempt: 1,
		status: "completed",
		conclusion: "failure",
	});
	Object.assign(f.job, {
		run_id: 5678,
		run_attempt: 1,
		status: "completed",
		conclusion: "failure",
	});

	assert.deepEqual((await cleanupCompletedBuild(f.env, f.deps)).removed, []);
	const entry = Object.values(f.lock.state().rules)[0];
	assert.equal(entry.ruleId, replacementId);
	assert.deepEqual(Object.keys(entry.holders), [nonce]);
	assert.deepEqual(
		replacement.Tags.find(({ Key }) => Key === `BuildLease-${replacementNonce}`),
		{ Key: `BuildLease-${replacementNonce}`, Value: "released" },
	);
	assert.deepEqual(
		replacement.Tags.find(({ Key }) => Key === `BuildLease-${nonce}`),
		{ Key: `BuildLease-${nonce}`, Value: "1234/2/package" },
	);
});

test("targeted recovery reconciles an interrupted replacement without dropping live holders", async (t) => {
	const f = await recoveryFixture(t);
	f.setRules([]);
	const secondNonce = "aaaaaaaa-0247-45de-a281-1296f2111fa1";
	const secondEnv = {
		...f.env,
		GITHUB_RUN_ID: "5678",
		GITHUB_RUN_ATTEMPT: "1",
		RDS_BUILD_ACCESS_LEASE: f.env.RDS_BUILD_ACCESS_LEASE.replace(
			"lease.json",
			"lease-second.json",
		),
	};
	await grantAccess(f.env, f.grantDeps);
	await grantAccess(secondEnv, { ...f.grantDeps, nonce: () => secondNonce });
	const replacementId = "sgr-11111111111111111";
	const replacement = f.rule([
		{ Key: "Source", Value: "github-actions-build" },
		{ Key: "LeaseScheme", Value: "v2" },
		{ Key: `BuildLease-${nonce}`, Value: "1234/2/package" },
		{ Key: `BuildLease-${secondNonce}`, Value: "5678/1/package" },
	]);
	replacement.SecurityGroupRuleId = replacementId;
	f.setRules([replacement]);

	assert.deepEqual((await cleanupCompletedBuild(f.env, f.deps)).removed, []);
	assert.equal(f.rules().length, 1);
	const entry = Object.values(f.lock.state().rules)[0];
	assert.equal(entry.ruleId, replacementId);
	assert.deepEqual(Object.keys(entry.holders), [secondNonce]);
	assert.deepEqual(
		replacement.Tags.find(({ Key }) => Key === `BuildLease-${nonce}`),
		{ Key: `BuildLease-${nonce}`, Value: "released" },
	);
	assert.deepEqual(
		replacement.Tags.find(({ Key }) => Key === `BuildLease-${secondNonce}`),
		{ Key: `BuildLease-${secondNonce}`, Value: "5678/1/package" },
	);
});

test("replacement reconciliation rejects a missing live-holder receipt", async (t) => {
	const f = await recoveryFixture(t);
	f.setRules([]);
	const secondNonce = "aaaaaaaa-0247-45de-a281-1296f2111fa1";
	const secondEnv = {
		...f.env,
		GITHUB_RUN_ID: "5678",
		GITHUB_RUN_ATTEMPT: "1",
		RDS_BUILD_ACCESS_LEASE: f.env.RDS_BUILD_ACCESS_LEASE.replace(
			"lease.json",
			"lease-second.json",
		),
	};
	await grantAccess(f.env, f.grantDeps);
	await grantAccess(secondEnv, { ...f.grantDeps, nonce: () => secondNonce });
	const replacement = f.rule([
		{ Key: "Source", Value: "github-actions-build" },
		{ Key: "LeaseScheme", Value: "v2" },
		{ Key: `BuildLease-${nonce}`, Value: "1234/2/package" },
	]);
	replacement.SecurityGroupRuleId = "sgr-11111111111111111";
	f.setRules([replacement]);
	const before = structuredClone(f.lock.state());

	await assert.rejects(
		cleanupCompletedBuild(f.env, f.deps),
		/replacement holder receipt/,
	);
	assert.deepEqual(f.lock.state(), before);
	assert.equal(f.rules().length, 1);
	assert.equal(revokes(f).length, 0);
});

test("targeted and sweep recovery use the authoritative registry without backup holder tags", async (t) => {
	const targeted = await recoveryFixture(t);
	targeted.setRules([]);
	await grantAccess(targeted.env, targeted.grantDeps);
	targeted.rules()[0].Tags = targeted
		.rules()[0]
		.Tags.filter(({ Key }) => !Key.startsWith("BuildLease-"));
	assert.deepEqual(
		(await cleanupCompletedBuild(targeted.env, targeted.deps)).removed,
		[ruleId],
	);

	const swept = await recoveryFixture(t);
	swept.setRules([]);
	await grantAccess(swept.env, swept.grantDeps);
	swept.rules()[0].Tags = swept
		.rules()[0]
		.Tags.filter(({ Key }) => !Key.startsWith("BuildLease-"));
	assert.deepEqual(await cleanupCompletedBuilds(swept.env, swept.deps), {
		removed: [ruleId],
		skipped: [],
		orphaned: [],
	});
});

test("sweep preserves a registry-only holder while its build is still active", async (t) => {
	const f = await recoveryFixture(t);
	f.setRules([]);
	await grantAccess(f.env, f.grantDeps);
	f.rules()[0].Tags = f
		.rules()[0]
		.Tags.filter(({ Key }) => !Key.startsWith("BuildLease-"));
	f.metadata.status = "in_progress";
	f.metadata.conclusion = null;
	const result = await cleanupCompletedBuilds(f.env, f.deps);
	assert.deepEqual(result.removed, []);
	assert.equal(result.skipped.length, 1);
	assert.equal(revokes(f).length, 0);
	assert.equal(f.rules().length, 1);
});

test("sweep revokes a shared rule whose final holder release was interrupted", async (t) => {
	const { env, rules, deps } = await sweepFixture(t);
	const interrupted = {
		SecurityGroupRuleId: "sgr-11111111111111111",
		GroupOwnerId: "123456789012",
		GroupId: "sg-12345678",
		IsEgress: false,
		IpProtocol: "tcp",
		FromPort: 3306,
		ToPort: 3306,
		CidrIpv4: "198.51.100.7/32",
		Tags: [
			{ Key: "Source", Value: "github-actions-build" },
			{ Key: "LeaseScheme", Value: "v2" },
			{ Key: `BuildLease-${nonce}`, Value: "released" },
		],
	};
	rules.push(interrupted);
	const result = await cleanupCompletedBuilds(env, deps);
	assert.deepStrictEqual(result.removed, [interrupted.SecurityGroupRuleId]);
	assert.deepStrictEqual(result.orphaned, []);
	assert.ok(!rules.includes(interrupted));
});

test("sweep paginates the tagged rule inventory", async (t) => {
	const { env, awsCalls, deps } = await sweepFixture(t, {
		"1234/2": {},
		"9999/1": {},
	});
	const result = await cleanupCompletedBuilds(env, deps);
	assert.strictEqual(result.removed.length, 2);
	assert.ok(awsCalls.some((args) => args.includes("--next-token")));
});

import assert from "node:assert/strict";
import {
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseDocument } from "yaml";
import {
	ARTIFACT_NAME,
	CLAIM_ARTIFACT_NAME,
	CLAIM_FILE_NAME,
	CLAIM_KIND,
	MAX_BODY_BYTES,
	MAX_CLAIM_BYTES,
	buildRunUrl,
	collectPullContext,
	createGitHubRequest,
	createPrContextClaim,
	formatUtc,
	parseCliOptions,
	parsePrContextClaim,
	publishPrContext,
	readPrContextClaimFile,
	renderContext,
	runClaimCollectionFromEnvironment,
	runFromEnvironment,
	validateCommitOid,
	validateHeadBranch,
	validatePrContextClaim,
	validatePullMatchesProvenance,
	validatePullNumber,
	validateRepository,
} from "./pr-artifact.mjs";

const headSha = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const otherHeadSha = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const baseSha = "cccccccccccccccccccccccccccccccccccccccc";
const newerBaseSha = "dddddddddddddddddddddddddddddddddddddddd";
const repository = "octo-org/octo-repo";
const headRepository = repository;
const headBranch = "feature";
const pullNumber = 123;
const publisherRunId = "42";
const sourceRunId = "4242";
const pullEndpoint = `repos/${repository}/pulls/${pullNumber}`;
const artifactEndpoint = `repos/${repository}/pulls/${pullNumber}/artifacts/PR%20context`;
const generatedAt = new Date("2026-12-20T01:02:03Z");

function pull(overrides = {}) {
	const base = {
		ref: "master",
		sha: baseSha,
		repo: { full_name: repository },
		...(overrides.base ?? {}),
	};
	const head = {
		ref: headBranch,
		sha: headSha,
		label: "octo-org:feature",
		repo: { full_name: headRepository },
		...(overrides.head ?? {}),
	};
	const user = { login: "octocat", ...(overrides.user ?? {}) };
	return {
		number: pullNumber,
		title: "Improve review evidence",
		draft: false,
		mergeable: true,
		mergeable_state: "clean",
		changed_files: 1,
		additions: 4,
		deletions: 2,
		html_url: `https://github.com/${repository}/pull/${pullNumber}`,
		...overrides,
		base,
		head,
		user,
	};
}

function changedFile(overrides = {}) {
	return {
		status: "modified",
		filename: "docs/example.md",
		additions: 3,
		deletions: 1,
		...overrides,
	};
}

function artifactResponse(number, overrides = {}) {
	return {
		number,
		name: ARTIFACT_NAME,
		type: "generic",
		commit_oid: headSha,
		...overrides,
	};
}

function claimPayload(overrides = {}) {
	return {
		schema_version: 1,
		kind: CLAIM_KIND,
		repository,
		pull_number: pullNumber,
		head_sha: headSha,
		run_id: Number(sourceRunId),
		event_action: "synchronize",
		actor: "event-actor",
		...overrides,
	};
}

function normalizedClaim() {
	return {
		schemaVersion: 1,
		kind: CLAIM_KIND,
		repository,
		pullNumber,
		headSha,
		runId: sourceRunId,
		eventAction: "synchronize",
		actor: "event-actor",
	};
}

function writeClaimFile(t, payload = claimPayload()) {
	const directory = mkdtempSync(join(tmpdir(), "pr-artifact-claim-"));
	t.after(() => rmSync(directory, { recursive: true, force: true }));
	const file = join(directory, CLAIM_FILE_NAME);
	writeFileSync(
		file,
		typeof payload === "string"
			? payload
			: `${JSON.stringify(payload, null, 2)}\n`,
		"utf8",
	);
	return { directory, file };
}

function publicationInput(overrides = {}) {
	return {
		repository,
		pullNumber,
		headSha,
		headRepository,
		headBranch,
		serverUrl: "https://github.com",
		runId: publisherRunId,
		sourceRunId,
		eventAction: "pull_request",
		actor: "octocat",
		generatedAt,
		...overrides,
	};
}

function requestRouter(routes) {
	const calls = [];
	const queues = new Map(
		Object.entries(routes).map(([endpoint, responses]) => [
			endpoint,
			[...responses],
		]),
	);
	const request = async (endpoint, options = {}) => {
		calls.push({ endpoint, options });
		const queue = queues.get(endpoint);
		if (!queue?.length)
			throw new Error(`Unexpected request: ${options.method ?? "GET"} ${endpoint}`);
		const response = queue.shift();
		return structuredClone(
			typeof response === "function" ? response({ endpoint, options }) : response,
		);
	};
	return { request, calls };
}

function loadWorkflow(name) {
	const source = readFileSync(
		new URL(`../../../.github/workflows/${name}`, import.meta.url),
		"utf8",
	);
	const document = parseDocument(source);
	assert.deepEqual(document.errors, []);
	return { source, workflow: document.toJS() };
}

const collector = loadWorkflow("pr-artifacts.yml");
const publisher = loadWorkflow("pr-artifacts-publish.yml");

function pinnedUses(steps) {
	return steps.filter((step) => step.uses).map((step) => step.uses);
}

test("collector uses the unprivileged pull_request trigger without audit suppression", () => {
	assert.deepEqual(collector.workflow.on.pull_request.types, [
		"opened",
		"synchronize",
		"reopened",
		"ready_for_review",
		"converted_to_draft",
		"edited",
	]);
	assert.equal(collector.workflow.on.pull_request_target, undefined);
	assert.equal(collector.workflow.on.workflow_run, undefined);
	assert.doesNotMatch(collector.source, /zizmor:\s*ignore/);
	assert.doesNotMatch(publisher.source, /zizmor:\s*ignore/);
});

test("collector has no write token and uploads only an ordinary Actions artifact claim", () => {
	assert.deepEqual(collector.workflow.permissions, {});
	const job = collector.workflow.jobs.collect;
	assert.ok(job, "collector job is missing");
	assert.equal(job.if, undefined);
	assert.deepEqual(job.permissions, { contents: "read" });
	assert.equal(job["timeout-minutes"], 5);
	assert.doesNotMatch(collector.source, /pull-requests:\s*write/);
	assert.doesNotMatch(collector.source, /contents:\s*write|actions:\s*write|checks:\s*write/);

	const steps = job.steps;
	for (const uses of pinnedUses(steps))
		assert.match(uses, /^actions\/[a-z-]+@[a-f0-9]{40}$/);
	const checkout = steps.find((step) => step.uses?.startsWith("actions/checkout@"));
	assert.equal(checkout.with["persist-credentials"], false);
	const write = steps.find((step) => step.name === "Write context claim");
	assert.equal(
		write.run,
		"node devops/github/ci/pr-artifact.mjs --collect-claim",
	);
	assert.equal(write.env.CLAIM_OUTPUT, CLAIM_FILE_NAME);
	const upload = steps.find((step) => step.name === "Upload context claim");
	assert.match(upload.uses, /^actions\/upload-artifact@[a-f0-9]{40}$/);
	assert.equal(upload.with.name, CLAIM_ARTIFACT_NAME);
	assert.equal(upload.with.path, CLAIM_FILE_NAME);
	assert.equal(upload.with["if-no-files-found"], "error");
});

test("publisher uses workflow_run, checks out only trusted default-branch code, and binds the exact claim", () => {
	assert.deepEqual(publisher.workflow.on.workflow_run, {
		workflows: ["PR artifacts"],
		types: ["completed"],
	});
	assert.equal(publisher.workflow.on.pull_request, undefined);
	assert.equal(publisher.workflow.on.pull_request_target, undefined);
	assert.deepEqual(publisher.workflow.permissions, {});
	const job = publisher.workflow.jobs.publish;
	assert.ok(job, "publisher job is missing");
	assert.equal(
		job.if,
		"github.event.workflow_run.event == 'pull_request' && github.event.workflow_run.conclusion == 'success'",
	);
	assert.deepEqual(job.permissions, {
		actions: "read",
		contents: "read",
		"pull-requests": "write",
	});
	assert.equal(job["timeout-minutes"], 5);
	for (const uses of pinnedUses(job.steps))
		assert.match(uses, /^actions\/[a-z-]+@[a-f0-9]{40}$/);

	const checkout = job.steps.find((step) => step.name === "Checkout trusted publisher");
	assert.equal(checkout.with.ref, "${{ github.sha }}");
	assert.equal(checkout.with["persist-credentials"], false);
	assert.equal(checkout.with["allow-unsafe-pr-checkout"], undefined);
	assert.doesNotMatch(publisher.source, /refs\/pull|allow-unsafe-pr-checkout/);

	const download = job.steps.find((step) => step.name === "Download context claim");
	assert.match(download.uses, /^actions\/download-artifact@[a-f0-9]{40}$/);
	assert.equal(download.with.name, CLAIM_ARTIFACT_NAME);
	assert.equal(download.with.path, "${{ runner.temp }}/pr-context-claim");
	assert.equal(
		download.with["run-id"],
		"${{ github.event.workflow_run.id }}",
	);
	assert.equal(download.with["github-token"], "${{ github.token }}");

	const publish = job.steps.find((step) => step.name === "Publish context artifact");
	assert.equal(publish.run, "node devops/github/ci/pr-artifact.mjs");
	assert.equal(
		publish.env.CLAIM_FILE,
		"${{ runner.temp }}/pr-context-claim/pr-context-claim.json",
	);
	assert.equal(
		publish.env.SOURCE_RUN_ID,
		"${{ github.event.workflow_run.id }}",
	);
	assert.equal(
		publish.env.SOURCE_HEAD_SHA,
		"${{ github.event.workflow_run.head_sha }}",
	);
	assert.equal(
		publish.env.SOURCE_HEAD_REPOSITORY,
		"${{ github.event.workflow_run.head_repository.full_name }}",
	);
	assert.equal(
		publish.env.SOURCE_HEAD_BRANCH,
		"${{ github.event.workflow_run.head_branch }}",
	);
	assert.equal(
		publish.env.SOURCE_PULL_REQUESTS,
		"${{ toJSON(github.event.workflow_run.pull_requests) }}",
	);
	assert.equal(
		publish.env.SOURCE_ACTOR,
		"${{ github.event.workflow_run.actor.login }}",
	);
	assert.equal(publish.env.EVENT_ACTION, undefined);
	assert.equal(publish.env.ACTOR, undefined);
});

test("is wired into workflow-contract and release regression coverage", () => {
	const scripts = JSON.parse(
		readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
	).scripts;
	assert.ok(
		scripts["test:workflow-timeouts"].includes(
			"github/ci/pr-artifact.test.mjs",
		),
	);
	const coverage = readFileSync(
		new URL("./release-coverage.mjs", import.meta.url),
		"utf8",
	);
	assert.ok(
		coverage.includes(
			'"--test-coverage-include=devops/github/ci/pr-artifact.mjs"',
		),
	);
	assert.ok(coverage.includes('"devops/github/ci/pr-artifact.test.mjs"'));
	assert.ok(coverage.includes('"devops/github/ci/pr-artifact.mjs"'));
});

test("creates the minimal collector claim from pull request event data", () => {
	const event = {
		action: "synchronize",
		repository: { full_name: repository },
		pull_request: { number: pullNumber, head: { sha: headSha } },
	};
	assert.deepEqual(
		createPrContextClaim({
			event,
			repository,
			runId: sourceRunId,
			actor: "event-actor",
		}),
		claimPayload(),
	);
	assert.throws(
		() =>
			createPrContextClaim({
				event: {
					action: "synchronize",
					repository: { full_name: "other-org/other-repo" },
					pull_request: { number: pullNumber, head: { sha: headSha } },
				},
				repository,
				runId: sourceRunId,
				actor: "event-actor",
			}),
		/not for this repository/,
	);
	assert.throws(
		() =>
			createPrContextClaim({
				event: {
					action: "synchronize",
					repository: { full_name: repository },
					pull_request: null,
				},
				repository,
				runId: sourceRunId,
				actor: "event-actor",
			}),
		/positive integer/,
	);
	assert.throws(
		() =>
			createPrContextClaim({
				event: {
					repository: { full_name: repository },
					pull_request: { number: pullNumber, head: { sha: headSha } },
				},
				repository,
				runId: sourceRunId,
				actor: "event-actor",
			}),
		/event_action must be bounded text/,
	);
});

test("strictly validates the exact claim schema and trusted run binding", () => {
	assert.deepEqual(
		validatePrContextClaim(claimPayload(), {
			repository,
			runId: sourceRunId,
			headSha,
		}),
		normalizedClaim(),
	);
	const missingKey = claimPayload();
	delete missingKey.run_id;
	for (const invalid of [
		null,
		[],
		"claim",
		{ ...claimPayload(), extra: true },
		missingKey,
		claimPayload({ schema_version: 2 }),
		claimPayload({ kind: "other" }),
		claimPayload({ repository: "bad" }),
		claimPayload({ pull_number: String(pullNumber) }),
		claimPayload({ pull_number: 0 }),
		claimPayload({ head_sha: headSha.toUpperCase() }),
		claimPayload({ run_id: sourceRunId }),
		claimPayload({ run_id: 0 }),
		claimPayload({ event_action: null }),
		claimPayload({ event_action: "x".repeat(300) }),
		claimPayload({ actor: 42 }),
		claimPayload({ actor: "" }),
	])
		assert.throws(() => validatePrContextClaim(invalid));
	for (const [expected, message] of [
		[{ repository: "other-org/other-repo" }, /not bound to this repository/],
		[{ runId: "4243" }, /not bound to the collector run/],
		[{ headSha: otherHeadSha }, /not bound to the trusted head commit/],
	])
		assert.throws(() => validatePrContextClaim(claimPayload(), expected), message);
});

test("binds the claim pull number to the trusted collector pull requests", () => {
	assert.deepEqual(
		validatePrContextClaim(claimPayload(), { pullNumbers: [pullNumber, 456] }),
		normalizedClaim(),
	);
	assert.throws(
		() => validatePrContextClaim(claimPayload(), { pullNumbers: [456] }),
		/not bound to a pull request of the collector run/,
	);
	assert.deepEqual(
		validatePrContextClaim(claimPayload(), { pullNumbers: [] }),
		normalizedClaim(),
		"an empty trusted list is the fork case and skips enforcement",
	);
});

test("parses only bounded valid claim JSON", () => {
	assert.deepEqual(
		parsePrContextClaim(JSON.stringify(claimPayload()), {
			repository,
			runId: sourceRunId,
			headSha,
		}),
		normalizedClaim(),
	);
	assert.throws(() => parsePrContextClaim(null), /UTF-8 JSON text/);
	assert.throws(() => parsePrContextClaim("{"), /valid JSON/);
	assert.throws(
		() => parsePrContextClaim(" ".repeat(MAX_CLAIM_BYTES + 1)),
		/size limit/,
	);
});

test("reads a single regular bounded claim file from the download directory", (t) => {
	const { file } = writeClaimFile(t);
	assert.deepEqual(
		readPrContextClaimFile(file, {
			expected: { repository, runId: sourceRunId, headSha },
		}),
		normalizedClaim(),
	);
});

test("rejects extra artifact files, non-json content, and oversized claims", (t) => {
	const extra = writeClaimFile(t);
	writeFileSync(join(extra.directory, "extra.txt"), "unexpected", "utf8");
	assert.throws(
		() => readPrContextClaimFile(extra.file),
		/exactly one JSON file/,
	);

	const invalid = writeClaimFile(t, "not json");
	assert.throws(() => readPrContextClaimFile(invalid.file), /valid JSON/);

	const oversized = writeClaimFile(t, ` ${"x".repeat(MAX_CLAIM_BYTES)}`);
	assert.throws(() => readPrContextClaimFile(oversized.file), /size limit/);
});

test("collector command writes the exact claim JSON without requiring a token", async () => {
	const event = {
		action: "synchronize",
		repository: { full_name: repository },
		pull_request: { number: pullNumber, head: { sha: headSha } },
	};
	const writes = [];
	const logs = [];
	const result = await runFromEnvironment({
		environment: {
			GITHUB_EVENT_PATH: "event.json",
			GITHUB_REPOSITORY: repository,
			GITHUB_RUN_ID: sourceRunId,
			GITHUB_TRIGGERING_ACTOR: "event-actor",
		},
		argv: ["--collect-claim", "--output", "claim.json"],
		readFile: (file, encoding) => {
			assert.equal(file, "event.json");
			assert.equal(encoding, "utf8");
			return JSON.stringify(event);
		},
		writeFile: (file, body, encoding) =>
			writes.push({ file, body, encoding }),
		log: (line) => logs.push(line),
	});
	assert.deepEqual(result, claimPayload());
	assert.equal(writes.length, 1);
	assert.deepEqual(writes[0], {
		file: "claim.json",
		body: `${JSON.stringify(claimPayload(), null, 2)}\n`,
		encoding: "utf8",
	});
	assert.deepEqual(logs, ["Wrote the PR context claim to claim.json."]);
});

test("claim collection falls back to the event sender and then the workflow actor", async () => {
	const event = {
		action: "opened",
		repository: { full_name: repository },
		pull_request: { number: pullNumber, head: { sha: headSha } },
		sender: { login: "sender-login" },
	};
	const baseEnvironment = {
		GITHUB_EVENT_PATH: "event.json",
		GITHUB_REPOSITORY: repository,
		GITHUB_RUN_ID: sourceRunId,
	};
	const senderClaim = await runFromEnvironment({
		environment: baseEnvironment,
		argv: ["--collect-claim"],
		readFile: () => JSON.stringify(event),
		writeFile: () => {},
		log: () => {},
	});
	assert.equal(senderClaim.actor, "sender-login");
	const workflowActorClaim = await runFromEnvironment({
		environment: { ...baseEnvironment, GITHUB_ACTOR: "workflow-actor" },
		argv: ["--collect-claim"],
		readFile: () =>
			JSON.stringify({
				...event,
				sender: undefined,
			}),
		writeFile: () => {},
		log: () => {},
	});
	assert.equal(workflowActorClaim.actor, "workflow-actor");
});

test("claim collection validates event JSON and output selection", () => {
	assert.throws(
		() =>
			runClaimCollectionFromEnvironment({
				environment: {},
			}),
		/GITHUB_EVENT_PATH is required/,
	);
	assert.throws(
		() =>
			runClaimCollectionFromEnvironment({
				environment: {
					GITHUB_EVENT_PATH: "event.json",
					GITHUB_REPOSITORY: repository,
					GITHUB_RUN_ID: sourceRunId,
				},
				readFile: () => "not json",
			}),
		/valid JSON/,
	);
});

test("neutralizes markup, markdown control characters, and line breaks", () => {
	const hostile =
		'<IMG SRC=x onerror="1"><SCRIPT>alert(1)</SCRIPT> `*_|\\:\n[x](y)\u202e';
	const body = renderContext({
		pull: pull({ title: hostile }),
		files: [],
		headSha,
		runUrl: `https://github.com/${repository}/actions/runs/${publisherRunId}`,
		eventAction: "pull_request",
		actor: "octocat",
		generatedAt,
	});
	const titleLine = body
		.split("\n")
		.find((line) => line.startsWith("- Title:"));
	assert.match(titleLine, /^- Title: `` <IMG SRC=x/);
	assert.equal(titleLine.includes("\r"), false);
	assert.equal(titleLine.includes("\n"), false);
	assert.equal(titleLine.includes("\u202e"), false);
	assert.match(titleLine, /\[x\]\(y\) {2}``$/);
});

test("renders deterministic code-span-protected pull request context", () => {
	const body = renderContext({
		pull: pull({
			title: '<img src=x> `*_|\\:',
			mergeable: false,
			mergeable_state: "dirty",
		}),
		files: [
			changedFile({
				status: "renamed",
				filename: "new|<SCRIPT>`.md",
				previous_filename: "old\\name.md",
				additions: 8,
				deletions: 6,
			}),
		],
		headSha,
		runUrl: `https://github.com/${repository}/actions/runs/${publisherRunId}`,
		sourceRunUrl: `https://github.com/${repository}/actions/runs/${sourceRunId}`,
		eventAction: "pull_request",
		actor: "octocat",
		generatedAt,
	});
	assert.match(body, /^# PR context\n/);
	assert.match(body, /Generated `2026-12-20 01:02:03 UTC`/);
	assert.match(
		body,
		/by \[this publisher run\]\(https:\/\/github\.com\/octo-org\/octo-repo\/actions\/runs\/42\) from \[collector run\]\(https:\/\/github\.com\/octo-org\/octo-repo\/actions\/runs\/4242\)/,
	);
	assert.match(body, /- Title: `` <img src=x> `\*_\|\\: ``/);
	assert.ok(
		body.includes(
			"| <code>renamed</code> | <code>old&#92;name&#46;md &#45;&#62; new&#124;&#60;SCRIPT&#62;&#96;&#46;md</code> | +8 / -6 |",
		),
	);
	assert.match(body, /` conflicts reported \(dirty\) `/);
	assert.match(
		body,
		/Trigger: ` pull_request ` \(collector-reported\) by ` @octocat `/,
	);
	assert.match(
		body,
		/generated from GitHub metadata only\. It does not run or replace CI verification\./,
	);
});

test("entity-encodes table cells so pipes and backslashes render exactly without injection", () => {
	const body = renderContext({
		pull: pull(),
		files: [changedFile({ filename: "inject\\|cell.md" })],
		headSha,
		runUrl: `https://github.com/${repository}/actions/runs/${publisherRunId}`,
		eventAction: "synchronize",
		actor: "octocat",
		generatedAt,
	});
	const row = body.split("\n").find((line) => line.includes("cell&#46;md"));
	assert.ok(
		row.includes("<code>inject&#92;&#124;cell&#46;md</code>"),
		`backslash and pipe must be entity-encoded with exact fidelity in: ${row}`,
	);
	assert.ok(
		!row.includes("\\"),
		`encoded rows must not carry raw backslashes that could corrupt display: ${row}`,
	);
});

test("keeps literal entity text in file names undecoded through one rendering pass", () => {
	const body = renderContext({
		pull: pull(),
		files: [changedFile({ filename: "before-&#64-after.md" })],
		headSha,
		runUrl: `https://github.com/${repository}/actions/runs/${publisherRunId}`,
		eventAction: "synchronize",
		actor: "octocat",
		generatedAt,
	});
	const row = body.split("\n").find((line) => line.includes("before"));
	assert.ok(
		row.includes("<code>before&#45;&#38;&#35;64&#45;after&#46;md</code>"),
		`an input ampersand must be encoded first so the entity text survives literally: ${row}`,
	);
});

test("keeps mentions, issue references, and URLs inside inert metadata code spans", () => {
	const body = renderContext({
		pull: pull({
			title: "@victim #123 https://evil.example",
			head: {
				ref: "feature/@victim-#123",
				label: "fork:feature/@victim-#123",
			},
		}),
		files: [changedFile({ filename: "docs/@victim-#123.md" })],
		headSha,
		runUrl: `https://github.com/${repository}/actions/runs/${publisherRunId}`,
		eventAction: "synchronize",
		actor: "octocat",
		generatedAt,
	});
	assert.match(body, /- Title: ` @victim #123 https:\/\/evil\.example `/);
	assert.match(body, /- Author: ` @octocat `/);
	assert.match(body, /- Head: ` fork:feature\/@victim-#123 `/);
	assert.ok(
		body.includes(
			"| <code>modified</code> | <code>docs&#47;&#64;victim&#45;&#35;123&#46;md</code> |",
		),
	);
	assert.match(
		body,
		/- Trigger: ` synchronize ` \(collector-reported\) by ` @octocat `/,
	);
});

test("omits changed-file rows beyond the deterministic table budget", () => {
	const files = Array.from({ length: 201 }, (_, index) =>
		changedFile({ filename: `file-${index}.md` }),
	);
	const context = {
		files,
		headSha,
		runUrl: `https://github.com/${repository}/actions/runs/${publisherRunId}`,
		eventAction: "pull_request",
		actor: "octocat",
		generatedAt,
	};
	const body = renderContext({
		pull: pull({ changed_files: files.length }),
		...context,
	});
	assert.equal((body.match(/\| <code>modified<\/code> \|/g) ?? []).length, 200);
	assert.match(body, /1 additional changed file\(s\) are omitted/);
	const partiallyCollected = renderContext({
		pull: pull({ changed_files: 1001 }),
		...context,
	});
	assert.match(
		partiallyCollected,
		/801 additional changed file\(s\) are omitted/,
	);
});

test("keeps oversized artifacts within the UTF-8 budget without cutting code spans", () => {
	const files = Array.from({ length: 200 }, (_, index) =>
		changedFile({ filename: `${index}-${"😀".repeat(400)}.md` }),
	);
	const body = renderContext({
		pull: pull({ changed_files: files.length }),
		files,
		headSha,
		runUrl: `https://github.com/${repository}/actions/runs/${publisherRunId}`,
		eventAction: "pull_request",
		actor: "octocat",
		generatedAt,
	});
	assert.ok(Buffer.byteLength(body, "utf8") <= MAX_BODY_BYTES);
	assert.equal(body.isWellFormed(), true);
	assert.equal(body.includes("Artifact truncated"), false);
	const rowCount = (body.match(/\| <code>modified<\/code> \|/g) ?? []).length;
	assert.ok(rowCount > 0, "budget fitting should retain useful file rows");
	assert.ok(rowCount < 200, "oversized rows must be omitted rather than cut");
	assert.match(body, /additional changed file\(s\) are omitted/);
});

test("bounds metadata by UTF-8 bytes without splitting Unicode code points", () => {
	const body = renderContext({
		pull: pull({ title: `x${"😀".repeat(400)}` }),
		files: [],
		headSha,
		runUrl: `https://github.com/${repository}/actions/runs/${publisherRunId}`,
		eventAction: "pull_request",
		actor: "octocat",
		generatedAt,
	});
	const titleLine = body
		.split("\n")
		.find((line) => line.startsWith("- Title:"));
	assert.match(titleLine, /… `$/);
	assert.equal(body.isWellFormed(), true);
	assert.ok(Buffer.byteLength(body, "utf8") <= MAX_BODY_BYTES);
});

test("formats UTC generation times and rejects invalid dates", () => {
	assert.equal(formatUtc(generatedAt), "2026-12-20 01:02:03 UTC");
	assert.throws(() => formatUtc(new Date("invalid")), /valid Date/);
});

test("collects a live-base snapshot across changed-file pages", async () => {
	const first = pull({ base: { sha: newerBaseSha } });
	const current = pull({ base: { sha: newerBaseSha } });
	const firstPage = Array.from({ length: 100 }, (_, index) =>
		changedFile({ filename: `file-${index}.md` }),
	);
	const { request, calls } = requestRouter({
		[pullEndpoint]: [first, current],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [firstPage],
		[`${pullEndpoint}/files?per_page=100&page=2`]: [[changedFile()]],
	});
	const snapshot = await collectPullContext({
		repository,
		pullNumber,
		headSha,
		request,
	});
	assert.equal(snapshot.status, "ready");
	assert.equal(snapshot.pull.base.sha, newerBaseSha);
	assert.equal(snapshot.files.length, 101);
	assert.deepEqual(
		calls.map((call) => call.endpoint),
		[
			pullEndpoint,
			`${pullEndpoint}/files?per_page=100&page=1`,
			`${pullEndpoint}/files?per_page=100&page=2`,
			pullEndpoint,
		],
	);
});

test("skips publication when the event head is already superseded", async () => {
	const { request, calls } = requestRouter({
		[pullEndpoint]: [pull({ head: { sha: otherHeadSha } })],
	});
	const snapshot = await collectPullContext({
		repository,
		pullNumber,
		headSha,
		request,
	});
	assert.equal(snapshot.status, "skipped");
	assert.match(snapshot.reason, /no longer the live/);
	assert.equal(calls.length, 1);
});

test("skips publication when head or base identity changes during collection", async () => {
	const { request } = requestRouter({
		[pullEndpoint]: [pull(), pull({ base: { sha: newerBaseSha } })],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
	});
	const snapshot = await collectPullContext({
		repository,
		pullNumber,
		headSha,
		request,
	});
	assert.equal(snapshot.status, "skipped");
	assert.match(snapshot.reason, /changed while metadata/);
});

test("rejects malformed pull request metadata instead of publishing it", async () => {
	const { request } = requestRouter({
		[pullEndpoint]: [{ head: null }],
	});
	await assert.rejects(
		collectPullContext({ repository, pullNumber, headSha, request }),
		/malformed pull request metadata/,
	);
});

test("rejects pull metadata without repository provenance", async () => {
	const incomplete = pull();
	incomplete.head.repo = null;
	const { request } = requestRouter({
		[pullEndpoint]: [incomplete],
	});
	await assert.rejects(
		collectPullContext({ repository, pullNumber, headSha, request }),
		/malformed pull request metadata/,
	);
});

test("rejects metadata for the wrong pull request target", async () => {
	for (const wrong of [
		pull({ number: pullNumber + 1 }),
		pull({ base: { repo: { full_name: "other-org/other-repo" } } }),
	]) {
		const { request } = requestRouter({
			[pullEndpoint]: [wrong],
		});
		await assert.rejects(
			collectPullContext({ repository, pullNumber, headSha, request }),
			/wrong pull request/,
		);
	}
});

test("rejects malformed changed-file metadata instead of publishing it", async () => {
	const { request } = requestRouter({
		[pullEndpoint]: [pull()],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [
			[changedFile({ filename: null })],
		],
	});
	await assert.rejects(
		collectPullContext({ repository, pullNumber, headSha, request }),
		/malformed changed-file metadata/,
	);
});

test("validates pull request provenance against the trusted workflow run head", () => {
	const validPull = pull();
	assert.equal(
		validatePullMatchesProvenance(validPull, { headRepository, headBranch }),
		validPull,
	);
	assert.throws(
		() =>
			validatePullMatchesProvenance(pull(), {
				headRepository: "other-org/other-repo",
				headBranch,
			}),
		/does not match the trusted workflow run head/,
	);
	assert.throws(
		() =>
			validatePullMatchesProvenance(pull(), {
				headRepository,
				headBranch: "other-branch",
			}),
		/does not match the trusted workflow run head/,
	);
});

test("publishes the validated snapshot against its exact event commit", async () => {
	const publishedResponse = artifactResponse(9);
	const { request, calls } = requestRouter({
		[pullEndpoint]: [pull(), pull()],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
		[artifactEndpoint]: [publishedResponse],
	});
	const result = await publishPrContext({
		...publicationInput({ pullNumber: String(pullNumber) }),
		eventAction: "pull_request",
		request,
	});
	assert.equal(result.status, "published");
	assert.equal(result.artifactNumber, 9);
	assert.match(result.body, /from \[collector run\]/);
	const publication = calls.find((call) => call.endpoint === artifactEndpoint);
	assert.equal(publication.options.method, "PUT");
	assert.equal(publication.options.body.type, "generic");
	assert.equal(publication.options.body.commit_oid, headSha);
	assert.match(publication.options.body.body, /# PR context/);
});

test("rejects malformed or misassociated artifact publication responses", async () => {
	for (const response of [
		artifactResponse(9, { commit_oid: otherHeadSha }),
		artifactResponse(9, { type: "embedded_html" }),
		artifactResponse(0),
	]) {
		const { request } = requestRouter({
			[pullEndpoint]: [pull(), pull()],
			[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
			[artifactEndpoint]: [response],
		});
		await assert.rejects(
			publishPrContext({ ...publicationInput(), request }),
			/malformed pull request artifact response/,
		);
	}
});

test("rejects a snapshot whose repository or branch does not match the trusted run", async () => {
	const { request, calls } = requestRouter({
		[pullEndpoint]: [pull(), pull()],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
	});
	await assert.rejects(
		publishPrContext({
			...publicationInput({ headRepository: "other-org/other-repo" }),
			request,
		}),
		/does not match the trusted workflow run head/,
	);
	assert.equal(calls.some((call) => call.endpoint === artifactEndpoint), false);
});

test("dry-run generation performs collection but no artifact write", async () => {
	const { request, calls } = requestRouter({
		[pullEndpoint]: [pull(), pull()],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
	});
	const result = await publishPrContext({
		...publicationInput(),
		request,
		dryRun: true,
	});
	assert.equal(result.status, "dry-run");
	assert.match(result.body, /# PR context/);
	assert.equal(calls.some((call) => call.endpoint === artifactEndpoint), false);
});

test("validates repository, pull number, commit, branch, and run URL inputs", () => {
	assert.equal(validateRepository(repository), repository);
	assert.throws(() => validateRepository("owner/repo/extra"), /owner\/repository/);
	assert.throws(() => validateRepository("owner/"), /owner\/repository/);
	assert.throws(() => validateRepository("../repo"), /owner\/repository/);
	assert.throws(() => validateRepository("owner/.."), /owner\/repository/);
	assert.equal(validatePullNumber("123"), 123);
	assert.throws(() => validatePullNumber("123x"), /positive integer/);
	assert.equal(validateCommitOid(headSha), headSha);
	assert.equal(
		validateCommitOid("0123456789abcdef0123456789abcdef01234567"),
		"0123456789abcdef0123456789abcdef01234567",
	);
	assert.equal(validateCommitOid("a".repeat(64)), "a".repeat(64));
	for (const invalid of [
		"A".repeat(40),
		"a".repeat(39),
		"a".repeat(41),
		`${"a".repeat(39)}g`,
		null,
	])
		assert.throws(() => validateCommitOid(invalid), /lowercase hexadecimal/);
	assert.equal(validateHeadBranch(headBranch), headBranch);
	for (const invalid of ["", null, "bad\nbranch", "x".repeat(256)])
		assert.throws(() => validateHeadBranch(invalid), /branch name/);
	assert.equal(
		buildRunUrl({
			serverUrl: "https://github.com",
			repository,
			runId: publisherRunId,
		}),
		`https://github.com/${repository}/actions/runs/${publisherRunId}`,
	);
	assert.throws(
		() =>
			buildRunUrl({
				serverUrl: "http://github.com",
				repository,
				runId: publisherRunId,
			}),
		/HTTPS origin/,
	);
	assert.throws(
		() =>
			buildRunUrl({
				serverUrl: "https://github.com",
				repository,
				runId: "abc",
			}),
		/decimal run ID/,
	);
	assert.throws(
		() =>
			buildRunUrl({
				serverUrl: "https://github.com",
				repository,
				runId: "0",
			}),
		/decimal run ID/,
	);
});

test("creates authenticated JSON API requests and normalizes failures", async () => {
	const calls = [];
	const fetchImpl = async (url, init) => {
		calls.push({ url, init });
		if (url.endsWith("/failure"))
			return new Response(JSON.stringify({ message: "bad things\nhere" }), {
				status: 403,
			});
		return new Response(JSON.stringify({ ok: true }), { status: 200 });
	};
	const request = createGitHubRequest({
		token: "token-value",
		apiUrl: "https://api.example.test/",
		fetchImpl,
	});
	assert.deepEqual(await request("repos/octo-org/octo-repo", {
		method: "POST",
		body: { value: 1 },
	}), { ok: true });
	const call = calls[0];
	assert.equal(call.url, "https://api.example.test/repos/octo-org/octo-repo");
	assert.equal(call.init.method, "POST");
	assert.equal(call.init.headers.authorization, "Bearer token-value");
	assert.equal(call.init.headers["x-github-api-version"], "2026-03-10");
	assert.equal(call.init.body, JSON.stringify({ value: 1 }));
	await assert.rejects(request("failure"), /HTTP 403: bad things here/);
});

test("rejects invalid JSON success responses", async () => {
	const request = createGitHubRequest({
		token: "token-value",
		fetchImpl: async () => new Response("not json", { status: 200 }),
	});
	await assert.rejects(request("repos/octo-org/octo-repo"), /invalid JSON/);
});

test("parses collector, dry-run, and output CLI options strictly", () => {
	assert.deepEqual(parseCliOptions([]), {
		dryRun: false,
		output: undefined,
		collectClaim: false,
	});
	assert.deepEqual(parseCliOptions(["--dry-run", "--output", "out.md"]), {
		dryRun: true,
		output: "out.md",
		collectClaim: false,
	});
	assert.deepEqual(parseCliOptions(["--collect-claim", "--output=out.json"]), {
		dryRun: false,
		output: "out.json",
		collectClaim: true,
	});
	assert.throws(() => parseCliOptions(["--output"]), /requires a file path/);
	assert.throws(() => parseCliOptions(["--unknown"]), /Unknown argument/);
	assert.throws(
		() => parseCliOptions(["--dry-run", "--collect-claim"]),
		/cannot be combined/,
	);
});

function environment(overrides = {}) {
	return {
		GITHUB_REPOSITORY: repository,
		PR_NUMBER: String(pullNumber),
		HEAD_SHA: headSha,
		GITHUB_SERVER_URL: "https://github.com",
		GITHUB_RUN_ID: publisherRunId,
		SOURCE_RUN_ID: sourceRunId,
		SOURCE_HEAD_SHA: headSha,
		SOURCE_HEAD_REPOSITORY: headRepository,
		SOURCE_HEAD_BRANCH: headBranch,
		EVENT_ACTION: "pull_request",
		ACTOR: "octocat",
		SOURCE_PULL_REQUESTS: JSON.stringify([{ number: pullNumber }]),
		SOURCE_ACTOR: "trusted-actor",
		GITHUB_TOKEN: "token-value",
		GITHUB_API_URL: "https://api.test",
		...overrides,
	};
}

function fetchRouter(routes) {
	const apiBase = "https://api.test/";
	const router = requestRouter(routes);
	const fetchImpl = async (url, init) => {
		const payload = await router.request(url.slice(apiBase.length), {
			method: init.method,
			body: init.body ? JSON.parse(init.body) : undefined,
		});
		return new Response(JSON.stringify(payload), { status: 200 });
	};
	return { fetchImpl, calls: router.calls };
}

test("runs the publication command from a validated workflow-run claim", async (t) => {
	const { file } = writeClaimFile(t);
	const { fetchImpl } = fetchRouter({
		[pullEndpoint]: [pull(), pull()],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
		[artifactEndpoint]: [artifactResponse(11)],
	});
	const logs = [];
	const result = await runFromEnvironment({
		environment: environment({ CLAIM_FILE: file }),
		argv: [],
		fetchImpl,
		log: (line) => logs.push(line),
	});
	assert.equal(result.status, "published");
	assert.equal(result.artifactNumber, 11);
	assert.match(result.body, /from \[collector run\]/);
	assert.match(
		result.body,
		/Trigger: ` synchronize ` \(collector-reported\) by ` @trusted-actor `/,
	);
	assert.equal(result.body.includes("@event-actor"), false);
	assert.ok(
		logs.some((line) =>
			line.includes(
				`Published ${ARTIFACT_NAME} artifact #11 on ${repository}#${pullNumber}.`,
			),
		),
	);
	assert.ok(
		logs.some((line) =>
			line.includes(
				`https://github.com/${repository}/pull/${pullNumber}/artifacts/11`,
			),
		),
	);
});

test("rejects a claim bound to another run before any API or publication call", async (t) => {
	const { file } = writeClaimFile(
		t,
		claimPayload({ run_id: Number(sourceRunId) + 1 }),
	);
	let fetched = false;
	await assert.rejects(
		runFromEnvironment({
			environment: environment({ CLAIM_FILE: file }),
			argv: [],
			fetchImpl: async () => {
				fetched = true;
				throw new Error("unexpected fetch");
			},
			log: () => {},
		}),
		/not bound to the collector run/,
	);
	assert.equal(fetched, false);
});

test("rejects a claim for a pull request outside the trusted list before any API call", async (t) => {
	const { file } = writeClaimFile(t, claimPayload({ pull_number: 456 }));
	let fetched = false;
	await assert.rejects(
		runFromEnvironment({
			environment: environment({ CLAIM_FILE: file }),
			argv: [],
			fetchImpl: async () => {
				fetched = true;
				throw new Error("unexpected fetch");
			},
			log: () => {},
		}),
		/not bound to a pull request of the collector run/,
	);
	assert.equal(fetched, false);
});

test("publishes for fork collector runs whose trusted pull request list is empty", async (t) => {
	const { file } = writeClaimFile(t);
	const { fetchImpl } = fetchRouter({
		[pullEndpoint]: [pull(), pull()],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
		[artifactEndpoint]: [artifactResponse(12)],
	});
	const result = await runFromEnvironment({
		environment: environment({
			CLAIM_FILE: file,
			SOURCE_PULL_REQUESTS: "[]",
		}),
		argv: [],
		fetchImpl,
		log: () => {},
	});
	assert.equal(result.status, "published");
	assert.equal(result.artifactNumber, 12);
});

test("requires trusted workflow-run pull requests and actor for claim publication", async (t) => {
	const { file } = writeClaimFile(t);
	for (const [overrides, message] of [
		[{ SOURCE_PULL_REQUESTS: undefined }, /SOURCE_PULL_REQUESTS is required/],
		[{ SOURCE_ACTOR: undefined }, /SOURCE_ACTOR is required/],
		[{ SOURCE_PULL_REQUESTS: "not json" }, /must be valid JSON/],
		[{ SOURCE_PULL_REQUESTS: "{}" }, /must be a JSON array/],
		[{ SOURCE_PULL_REQUESTS: '[{"number":0}]' }, /positive pull request number/],
		[{ SOURCE_PULL_REQUESTS: "[null]" }, /positive pull request number/],
		[{ SOURCE_ACTOR: "" }, /must be bounded text/],
	])
		await assert.rejects(
			runFromEnvironment({
				environment: environment({ CLAIM_FILE: file, ...overrides }),
				argv: [],
				fetchImpl: async () => {
					throw new Error("unexpected fetch");
				},
				log: () => {},
			}),
			message,
		);
});

test("requires the downloaded claim for trusted non-dry-run publication", async () => {
	await assert.rejects(
		runFromEnvironment({
			environment: environment(),
			argv: [],
			fetchImpl: async () => {
				throw new Error("unexpected fetch");
			},
			log: () => {},
		}),
		/CLAIM_FILE is required/,
	);
});

test("runs dry-run generation and writes the rendered body without publishing", async (t) => {
	const { file } = writeClaimFile(t);
	const { fetchImpl, calls } = fetchRouter({
		[pullEndpoint]: [pull(), pull()],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
	});
	const writes = [];
	const logs = [];
	const result = await runFromEnvironment({
		environment: environment({ CLAIM_FILE: file }),
		argv: ["--dry-run", "--output", "context.md"],
		fetchImpl,
		writeFile: (path, body, encoding) => writes.push({ path, body, encoding }),
		log: (line) => logs.push(line),
	});
	assert.equal(result.status, "dry-run");
	assert.equal(calls.some((call) => call.endpoint === artifactEndpoint), false);
	assert.equal(writes.length, 1);
	assert.equal(writes[0].path, "context.md");
	assert.equal(writes[0].encoding, "utf8");
	assert.match(writes[0].body, /# PR context/);
	assert.deepEqual(logs, ["Wrote the PR context artifact body to context.md."]);
});

test("runs dry-run generation to the log when no output file is requested", async (t) => {
	const { file } = writeClaimFile(t);
	const { fetchImpl } = fetchRouter({
		[pullEndpoint]: [pull(), pull()],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
	});
	const logs = [];
	const result = await runFromEnvironment({
		environment: environment({ CLAIM_FILE: file }),
		argv: ["--dry-run"],
		fetchImpl,
		writeFile: () => {
			throw new Error("unexpected file write");
		},
		log: (line) => logs.push(line),
	});
	assert.equal(result.status, "dry-run");
	assert.deepEqual(logs, [result.body]);
});

test("reports stale-run skips as a notice rather than an artifact write", async (t) => {
	const { file } = writeClaimFile(t);
	const { fetchImpl, calls } = fetchRouter({
		[pullEndpoint]: [pull({ head: { sha: otherHeadSha } })],
	});
	const logs = [];
	const result = await runFromEnvironment({
		environment: environment({ CLAIM_FILE: file }),
		argv: [],
		fetchImpl,
		log: (line) => logs.push(line),
	});
	assert.equal(result.status, "skipped");
	assert.equal(calls.length, 1);
	assert.match(logs[0], /^::notice::Skipping PR context publication/);
});

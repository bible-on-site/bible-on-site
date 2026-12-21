import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseDocument } from "yaml";
import {
	ARTIFACT_NAME,
	MAX_BODY_BYTES,
	buildRunUrl,
	collectPullContext,
	createGitHubRequest,
	formatUtc,
	parseCliOptions,
	parseWorkflowRunPullRequests,
	publishPrContext,
	pullRequestExistedAt,
	renderContext,
	runFromEnvironment,
	selectWorkflowRunPullRequest,
	validateCommitOid,
	validateHeadBranch,
	validatePullMatchesProvenance,
	validatePullNumber,
	validateRepository,
	validateRepositoryId,
	validateRunCreatedAt,
} from "./pr-artifact.mjs";

const headSha = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const otherHeadSha = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const baseSha = "cccccccccccccccccccccccccccccccccccccccc";
const newerBaseSha = "dddddddddddddddddddddddddddddddddddddddd";
const repository = "octo-org/octo-repo";
const headRepository = repository;
const headRepositoryId = 810119373;
const forkRepository = "fork-owner/octo-repo";
const forkRepositoryId = 910119373;
const headBranch = "feature";
const pullNumber = 123;
const publisherRunId = "42";
const sourceRunId = "4242";
const runCreatedAt = "2026-12-20T01:00:00Z";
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
		repo: { id: headRepositoryId, full_name: headRepository },
		...(overrides.head ?? {}),
	};
	const user = { login: "octocat", ...(overrides.user ?? {}) };
	return {
		number: pullNumber,
		title: "Improve review evidence",
		state: "open",
		created_at: "2026-12-19T23:00:00Z",
		closed_at: null,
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

function forkPull(overrides = {}) {
	const headOverrides = overrides.head ?? {};
	return pull({
		...overrides,
		head: {
			label: "fork-owner:feature",
			repo: { id: forkRepositoryId, full_name: forkRepository },
			...headOverrides,
		},
	});
}

function pullCandidatesEndpoint(owner = "fork-owner", page = 1) {
	const query = new URLSearchParams({
		state: "all",
		head: `${owner}:${headBranch}`,
		sort: "created",
		direction: "asc",
		per_page: "100",
		page: String(page),
	});
	return `repos/${repository}/pulls?${query}`;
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

function workflowPullRequest(overrides = {}) {
	return {
		number: pullNumber,
		headSha,
		headBranch,
		headRepositoryId,
		...overrides,
	};
}

function workflowPullRequestPayload(overrides = {}) {
	return {
		url: `https://api.github.com/${repository}/pulls/${pullNumber}`,
		id: 5927387404,
		number: pullNumber,
		head: {
			ref: headBranch,
			sha: headSha,
			repo: {
				id: headRepositoryId,
				name: "octo-repo",
				url: `https://api.github.com/${headRepository}`,
			},
		},
		base: {
			ref: "master",
			sha: baseSha,
			repo: {
				id: headRepositoryId,
				name: "octo-repo",
				url: `https://api.github.com/${repository}`,
			},
		},
		...overrides,
	};
}

function publicationInput(overrides = {}) {
	return {
		repository,
		headSha,
		headRepository,
		headRepositoryId,
		headBranch,
		serverUrl: "https://github.com",
		runId: publisherRunId,
		sourceRunId,
		workflowPullRequests: [workflowPullRequest()],
		runCreatedAt,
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

const triggerWorkflow = loadWorkflow("pr-artifacts.yml");
const publisher = loadWorkflow("pr-artifacts-publish.yml");

function pinnedUses(steps) {
	return steps.filter((step) => step.uses).map((step) => step.uses);
}

test("the trigger workflow uses unprivileged pull_request events without audit suppression", () => {
	assert.deepEqual(triggerWorkflow.workflow.on.pull_request.types, [
		"opened",
		"synchronize",
		"reopened",
		"ready_for_review",
		"converted_to_draft",
		"edited",
	]);
	assert.equal(triggerWorkflow.workflow.on.pull_request_target, undefined);
	assert.equal(triggerWorkflow.workflow.on.workflow_run, undefined);
	assert.doesNotMatch(triggerWorkflow.source, /zizmor:\s*ignore/);
	assert.doesNotMatch(publisher.source, /zizmor:\s*ignore/);
});

test("the trigger workflow stays unprivileged without artifact or head access", () => {
	assert.deepEqual(triggerWorkflow.workflow.permissions, {});
	const job = triggerWorkflow.workflow.jobs.trigger;
	assert.ok(job, "trigger job is missing");
	assert.equal(job.name, "Signal PR context publication");
	assert.equal(job.if, undefined);
	assert.deepEqual(job.permissions, {});
	assert.equal(job["timeout-minutes"], 5);
	assert.doesNotMatch(triggerWorkflow.source, /pull-requests:\s*write/);
	assert.doesNotMatch(triggerWorkflow.source, /contents:\s*write|actions:\s*write|checks:\s*write/);
	assert.doesNotMatch(triggerWorkflow.source, /actions\/(checkout|upload-artifact)|CLAIM_|pr-artifact\.mjs/);
	assert.deepEqual(
		job.steps.map((step) => step.name),
		["Complete publication trigger"],
	);
	assert.equal(job.steps[0].uses, undefined);
	assert.equal(job.steps[0].run, 'echo "pull_request artifact trigger completed"');
});

test("publisher uses workflow_run trusted metadata without a cross-boundary artifact", () => {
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

	assert.equal(
		job.steps.some((step) => step.name === "Download context claim"),
		false,
	);
	assert.doesNotMatch(publisher.source, /download-artifact|CLAIM_FILE/);

	const publish = job.steps.find((step) => step.name === "Publish context artifact");
	assert.equal(publish.run, "node devops/github/ci/pr-artifact.mjs");
	assert.deepEqual(Object.keys(publish.env).sort(), [
		"GITHUB_TOKEN",
		"SOURCE_ACTOR",
		"SOURCE_HEAD_BRANCH",
		"SOURCE_HEAD_REPOSITORY",
		"SOURCE_HEAD_REPOSITORY_ID",
		"SOURCE_HEAD_SHA",
		"SOURCE_PULL_REQUESTS",
		"SOURCE_RUN_CREATED_AT",
		"SOURCE_RUN_ID",
	]);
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
		publish.env.SOURCE_HEAD_REPOSITORY_ID,
		"${{ github.event.workflow_run.head_repository.id }}",
	);
	assert.equal(
		publish.env.SOURCE_HEAD_BRANCH,
		"${{ github.event.workflow_run.head_branch }}",
	);
	assert.equal(
		publish.env.SOURCE_RUN_CREATED_AT,
		"${{ github.event.workflow_run.created_at }}",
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

test("parses trusted workflow_run pull request references strictly", () => {
	assert.deepEqual(
		parseWorkflowRunPullRequests(JSON.stringify([workflowPullRequestPayload()])),
		[workflowPullRequest()],
	);
	assert.deepEqual(parseWorkflowRunPullRequests("[]"), []);
	for (const [source, message] of [
		[undefined, /must be JSON text/],
		["", /must be JSON text/],
		["not json", /must be valid JSON/],
		["{}", /must be a bounded array/],
		["[null]", /must be an object/],
		[JSON.stringify([workflowPullRequestPayload({ number: 0 })]), /positive integer/],
		[
			JSON.stringify([
				workflowPullRequestPayload({
					head: {
						ref: headBranch,
						sha: headSha.toUpperCase(),
						repo: { id: headRepositoryId },
					},
				}),
			]),
			/lowercase hexadecimal/,
		],
		[
			JSON.stringify([
				workflowPullRequestPayload({
					head: {
						ref: headBranch,
						sha: headSha,
						repo: { id: 0 },
					},
				}),
			]),
			/positive integer/,
		],
	])
		assert.throws(() => parseWorkflowRunPullRequests(source), message);
	assert.throws(
		() => parseWorkflowRunPullRequests(" ".repeat(16_385)),
		/valid JSON|size limit/,
	);
});

test("selects exactly one trusted workflow pull request and skips ambiguity", () => {
	const identity = { headSha, headRepositoryId, headBranch };
	assert.deepEqual(selectWorkflowRunPullRequest([workflowPullRequest()], identity), {
		status: "resolved",
		pullNumber,
	});
	assert.deepEqual(
		selectWorkflowRunPullRequest(
			[workflowPullRequest(), workflowPullRequest()],
			identity,
		),
		{ status: "resolved", pullNumber },
		"duplicate references to the same pull request are not ambiguous",
	);
	for (const reference of [
		workflowPullRequest({ headSha: otherHeadSha }),
		workflowPullRequest({ headBranch: "other-branch" }),
		workflowPullRequest({ headRepositoryId: headRepositoryId + 1 }),
	])
		assert.deepEqual(selectWorkflowRunPullRequest([reference], identity), {
			status: "missing",
		});
	const ambiguous = selectWorkflowRunPullRequest(
		[workflowPullRequest(), workflowPullRequest({ number: pullNumber + 1 })],
		identity,
	);
	assert.equal(ambiguous.status, "skipped");
	assert.match(ambiguous.reason, /shared by multiple pull requests/);
	assert.throws(
		() => selectWorkflowRunPullRequest([{ number: pullNumber }], identity),
		/malformed/,
	);
});

test("checks whether a fork fallback candidate existed at the source run start", () => {
	assert.equal(pullRequestExistedAt(pull(), runCreatedAt), true);
	assert.equal(
		pullRequestExistedAt(
			pull({ created_at: "2026-12-20T01:00:01Z" }),
			runCreatedAt,
		),
		false,
	);
	assert.equal(
		pullRequestExistedAt(
			pull({ created_at: "2026-12-20T01:00:00Z" }),
			runCreatedAt,
		),
		true,
		"the inclusive boundary keeps same-second candidates conservative",
	);
	assert.equal(
		pullRequestExistedAt(
			pull({ state: "closed", closed_at: "2026-12-19T23:59:59Z" }),
			runCreatedAt,
		),
		true,
		"current close state never erases a candidate that already existed",
	);
	for (const timing of [{ created_at: "not a date" }, { created_at: 42 }])
		assert.throws(
			() => pullRequestExistedAt(pull(timing), runCreatedAt),
			/timing metadata/,
		);
	assert.throws(() => pullRequestExistedAt(pull(), "not a date"), /valid timestamp/);
});

test("neutralizes markup, markdown control characters, and line breaks", () => {
	const hostile =
		'<IMG SRC=x onerror="1"><SCRIPT>alert(1)</SCRIPT> `*_|\\:\n[x](y)\u202e';
	const body = renderContext({
		pull: pull({ title: hostile }),
		files: [],
		headSha,
		runUrl: `https://github.com/${repository}/actions/runs/${publisherRunId}`,
		eventName: "pull_request",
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
		eventName: "pull_request",
		actor: "octocat",
		generatedAt,
	});
	assert.match(body, /^# PR context\n/);
	assert.match(body, /Generated `2026-12-20 01:02:03 UTC`/);
	assert.match(
		body,
		/by \[this publisher run\]\(https:\/\/github\.com\/octo-org\/octo-repo\/actions\/runs\/42\) from \[source run\]\(https:\/\/github\.com\/octo-org\/octo-repo\/actions\/runs\/4242\)/,
	);
	assert.match(body, /- Title: `` <img src=x> `\*_\|\\: ``/);
	assert.ok(
		body.includes(
			"- ` renamed ` `` old\\name.md -> new|<SCRIPT>`.md `` (+8 / -6)",
		),
	);
	assert.match(body, /` conflicts reported \(dirty\) `/);
	assert.match(
		body,
		/Trigger: ` pull_request ` by ` @octocat `/,
	);
	assert.match(
		body,
		/generated from GitHub metadata only\. It does not run or replace CI verification\./,
	);
});

test("renders pipes and backslashes in file names exactly without escaping", () => {
	const body = renderContext({
		pull: pull(),
		files: [changedFile({ filename: "inject\\|cell.md" })],
		headSha,
		runUrl: `https://github.com/${repository}/actions/runs/${publisherRunId}`,
		eventName: "pull_request",
		actor: "octocat",
		generatedAt,
	});
	const row = body.split("\n").find((line) => line.includes("cell.md"));
	assert.ok(
		row.includes("` inject\\|cell.md `"),
		`file names must render byte-exactly inside plain code spans: ${row}`,
	);
	assert.ok(
		!row.includes("&#"),
		`no escaping or encoding machinery should appear in file rows: ${row}`,
	);
});

test("keeps literal entity text in file names undecoded inside code spans", () => {
	const body = renderContext({
		pull: pull(),
		files: [changedFile({ filename: "before-&#64-after.md" })],
		headSha,
		runUrl: `https://github.com/${repository}/actions/runs/${publisherRunId}`,
		eventName: "pull_request",
		actor: "octocat",
		generatedAt,
	});
	assert.ok(
		body.includes("` before-&#64-after.md `"),
		"entity-shaped input must remain literal source text inside a code span",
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
		eventName: "pull_request",
		actor: "octocat",
		generatedAt,
	});
	assert.match(body, /- Title: ` @victim #123 https:\/\/evil\.example `/);
	assert.match(body, /- Author: ` @octocat `/);
	assert.match(body, /- Head: ` fork:feature\/@victim-#123 `/);
	assert.ok(body.includes("` docs/@victim-#123.md `"));
	assert.match(
		body,
		/- Trigger: ` pull_request ` by ` @octocat `/,
	);
});

test("omits changed-file rows beyond the deterministic list budget", () => {
	const files = Array.from({ length: 201 }, (_, index) =>
		changedFile({ filename: `file-${index}.md` }),
	);
	const context = {
		files,
		headSha,
		runUrl: `https://github.com/${repository}/actions/runs/${publisherRunId}`,
		eventName: "pull_request",
		actor: "octocat",
		generatedAt,
	};
	const body = renderContext({
		pull: pull({ changed_files: files.length }),
		...context,
	});
	assert.equal((body.match(/- ` modified ` `/g) ?? []).length, 200);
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
		eventName: "pull_request",
		actor: "octocat",
		generatedAt,
	});
	assert.ok(Buffer.byteLength(body, "utf8") <= MAX_BODY_BYTES);
	assert.equal(body.isWellFormed(), true);
	assert.equal(body.includes("Artifact truncated"), false);
	const rowCount = (body.match(/- ` modified ` `/g) ?? []).length;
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
		eventName: "pull_request",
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
		validatePullMatchesProvenance(validPull, {
			headRepository,
			headRepositoryId,
			headBranch,
		}),
		validPull,
	);
	for (const provenance of [
		{ headRepository: "other-org/other-repo", headRepositoryId, headBranch },
		{ headRepository, headRepositoryId: headRepositoryId + 1, headBranch },
		{ headRepository, headRepositoryId, headBranch: "other-branch" },
	])
		assert.throws(
			() => validatePullMatchesProvenance(pull(), provenance),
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
		...publicationInput(),
		request,
	});
	assert.equal(result.status, "published");
	assert.equal(result.artifactNumber, 9);
	assert.match(result.body, /from \[source run\]/);
	const publication = calls.find((call) => call.endpoint === artifactEndpoint);
	assert.equal(publication.options.method, "PUT");
	assert.equal(publication.options.body.type, "generic");
	assert.equal(publication.options.body.commit_oid, headSha);
	assert.match(publication.options.body.body, /# PR context/);
});

test("ignores fork candidates created after the source run started", async () => {
	const openSource = forkPull();
	const lateSibling = forkPull({
		number: pullNumber + 1,
		created_at: "2026-12-20T01:00:01Z",
	});
	const { request } = requestRouter({
		[pullCandidatesEndpoint()]: [[openSource, lateSibling]],
		[pullEndpoint]: [openSource, openSource],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
		[artifactEndpoint]: [artifactResponse(8)],
	});
	const result = await publishPrContext({
		...publicationInput({
			headRepository: forkRepository,
			headRepositoryId: forkRepositoryId,
			workflowPullRequests: [],
		}),
		request,
	});
	assert.equal(result.status, "published");
	assert.equal(result.pullNumber, pullNumber);
	assert.equal(result.artifactNumber, 8);
});

test("stops fork fallback pagination at post-run history", async () => {
	const olderHistory = Array.from({ length: 100 }, (_, index) =>
		forkPull({
			number: pullNumber + 100 + index,
			created_at: "2026-12-19T22:00:00Z",
			head: { sha: otherHeadSha },
		}),
	);
	const openSource = forkPull();
	const postRunSibling = forkPull({
		number: pullNumber + 1,
		created_at: "2026-12-20T01:00:01Z",
	});
	const { request, calls } = requestRouter({
		[pullCandidatesEndpoint()]: [olderHistory],
		[pullCandidatesEndpoint("fork-owner", 2)]: [[openSource, postRunSibling]],
		[pullEndpoint]: [openSource, openSource],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
		[artifactEndpoint]: [artifactResponse(9)],
	});
	const result = await publishPrContext({
		...publicationInput({
			headRepository: forkRepository,
			headRepositoryId: forkRepositoryId,
			workflowPullRequests: [],
		}),
		request,
	});
	assert.equal(result.status, "published");
	assert.equal(result.pullNumber, pullNumber);
	assert.deepEqual(
		calls
			.map((call) => call.endpoint)
			.filter((endpoint) => endpoint.startsWith(`repos/${repository}/pulls?`)),
		[pullCandidatesEndpoint(), pullCandidatesEndpoint("fork-owner", 2)],
	);
});

test("rejects malformed fork candidate timing before fallback selection", async () => {
	const malformed = forkPull({
		created_at: "not a date",
		head: { sha: otherHeadSha },
	});
	const { request, calls } = requestRouter({
		[pullCandidatesEndpoint()]: [[malformed]],
	});
	await assert.rejects(
		publishPrContext({
			...publicationInput({
				headRepository: forkRepository,
				headRepositoryId: forkRepositoryId,
				workflowPullRequests: [],
			}),
			request,
		}),
		/timing metadata/,
	);
	assert.equal(calls.some((call) => call.endpoint === artifactEndpoint), false);
});

test("rejects unordered fork candidate history before fallback selection", async () => {
	const newer = forkPull({
		number: pullNumber + 1,
		created_at: "2026-12-19T23:30:00Z",
		head: { sha: otherHeadSha },
	});
	const older = forkPull({
		number: pullNumber + 2,
		created_at: "2026-12-19T22:30:00Z",
		head: { sha: otherHeadSha },
	});
	const { request, calls } = requestRouter({
		[pullCandidatesEndpoint()]: [[newer, older]],
	});
	await assert.rejects(
		publishPrContext({
			...publicationInput({
				headRepository: forkRepository,
				headRepositoryId: forkRepositoryId,
				workflowPullRequests: [],
			}),
			request,
		}),
		/malformed pull request candidate metadata/,
	);
	assert.equal(calls.some((call) => call.endpoint === artifactEndpoint), false);
});

test("skips ambiguous same-head workflow pull requests before any API or artifact write", async () => {
	const { request, calls } = requestRouter({});
	const result = await publishPrContext({
		...publicationInput({
			workflowPullRequests: [
				workflowPullRequest(),
				workflowPullRequest({ number: pullNumber + 1 }),
			],
		}),
		request,
	});
	assert.equal(result.status, "skipped");
	assert.match(result.reason, /shared by multiple pull requests|exactly one matching/);
	assert.deepEqual(calls, []);
});

test("skips a nonempty trusted list with no exact workflow head match", async () => {
	const { request, calls } = requestRouter({});
	const result = await publishPrContext({
		...publicationInput({
			workflowPullRequests: [workflowPullRequest({ headSha: otherHeadSha })],
		}),
		request,
	});
	assert.equal(result.status, "skipped");
	assert.match(result.reason, /exactly one matching pull request/);
	assert.deepEqual(calls, []);
});

test("publishes a fork run only through a unique exact-head trusted API candidate", async () => {
	const forked = forkPull();
	const { request, calls } = requestRouter({
		[pullCandidatesEndpoint()]: [[forked]],
		[pullEndpoint]: [forked, forked],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
		[artifactEndpoint]: [artifactResponse(12)],
	});
	const result = await publishPrContext({
		...publicationInput({
			headRepository: forkRepository,
			headRepositoryId: forkRepositoryId,
			workflowPullRequests: [],
		}),
		request,
	});
	assert.equal(result.status, "published");
	assert.equal(result.pullNumber, pullNumber);
	assert.equal(result.artifactNumber, 12);
	assert.equal(calls[0].endpoint, pullCandidatesEndpoint());
});

test("skips fork fallback when zero or multiple candidates existed at the source start", async () => {
	for (const [candidates, message] of [
		[[], /no pull request that existed when the source run started/],
		[
			[forkPull(), forkPull({ number: pullNumber + 1 })],
			/multiple pull requests that existed when the source run started/,
		],
		[
			[forkPull({ created_at: "2026-12-20T01:00:01Z" })],
			/no pull request that existed when the source run started/,
		],
	]) {
		const { request, calls } = requestRouter({
			[pullCandidatesEndpoint()]: [candidates],
		});
		const result = await publishPrContext({
			...publicationInput({
				headRepository: forkRepository,
				headRepositoryId: forkRepositoryId,
				workflowPullRequests: [],
			}),
			request,
		});
		assert.equal(result.status, "skipped");
		assert.match(result.reason, message);
		assert.equal(calls.some((call) => call.endpoint === artifactEndpoint), false);
		assert.equal(calls.some((call) => call.endpoint === pullEndpoint), false);
	}
});

test("ignores a closed fork pull request whose head commit differs", async () => {
	const openSource = forkPull();
	const closedEarlierPull = forkPull({
		number: pullNumber - 1,
		state: "closed",
		closed_at: "2026-12-19T23:30:00Z",
		head: { sha: otherHeadSha },
	});
	const { request } = requestRouter({
		[pullCandidatesEndpoint()]: [[closedEarlierPull, openSource]],
		[pullEndpoint]: [openSource, openSource],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
		[artifactEndpoint]: [artifactResponse(15)],
	});
	const result = await publishPrContext({
		...publicationInput({
			headRepository: forkRepository,
			headRepositoryId: forkRepositoryId,
			workflowPullRequests: [],
		}),
		request,
	});
	assert.equal(result.status, "published");
	assert.equal(result.pullNumber, pullNumber);
	assert.equal(result.artifactNumber, 15);
});

test("skips fork fallback when the bounded candidate search may be incomplete", async () => {
	const fullPage = Array.from({ length: 100 }, () => forkPull());
	const routes = {};
	for (let page = 1; page <= 10; page += 1)
		routes[pullCandidatesEndpoint("fork-owner", page)] = [fullPage];
	const { request, calls } = requestRouter(routes);
	const result = await publishPrContext({
		...publicationInput({
			headRepository: forkRepository,
			headRepositoryId: forkRepositoryId,
			workflowPullRequests: [],
		}),
		request,
	});
	assert.equal(result.status, "skipped");
	assert.match(result.reason, /bounded pull request search/);
	assert.equal(calls.length, 10);
	assert.equal(calls.some((call) => call.endpoint === pullEndpoint), false);
	assert.equal(calls.some((call) => call.endpoint === artifactEndpoint), false);
});

test("counts a closed source pull request in fork fallback ambiguity", async () => {
	const closedSource = forkPull({
		state: "closed",
		closed_at: "2026-12-20T01:30:00Z",
	});
	const openSibling = forkPull({ number: pullNumber + 1 });
	const { request, calls } = requestRouter({
		[pullCandidatesEndpoint()]: [[closedSource, openSibling]],
	});
	const result = await publishPrContext({
		...publicationInput({
			headRepository: forkRepository,
			headRepositoryId: forkRepositoryId,
			workflowPullRequests: [],
		}),
		request,
	});
	assert.equal(result.status, "skipped");
	assert.match(
		result.reason,
		/multiple pull requests that existed when the source run started/,
	);
	assert.equal(calls.some((call) => call.endpoint === pullEndpoint), false);
	assert.equal(calls.some((call) => call.endpoint === artifactEndpoint), false);
});

test("skips a unique fork fallback target that closed before publication", async () => {
	const closedSource = forkPull({
		state: "closed",
		closed_at: "2026-12-20T01:30:00Z",
	});
	const { request, calls } = requestRouter({
		[pullCandidatesEndpoint()]: [[closedSource]],
	});
	const result = await publishPrContext({
		...publicationInput({
			headRepository: forkRepository,
			headRepositoryId: forkRepositoryId,
			workflowPullRequests: [],
		}),
		request,
	});
	assert.equal(result.status, "skipped");
	assert.match(result.reason, /no longer open/);
	assert.equal(calls.some((call) => call.endpoint === pullEndpoint), false);
	assert.equal(calls.some((call) => call.endpoint === artifactEndpoint), false);
});

test("counts same-head fork siblings whose close and reopen history is unavailable", async () => {
	// The source closed quickly enough that its single closed_at precedes the
	// queued run's creation. The sibling is open now with closed_at null, but
	// GitHub does not say whether it was closed at the source event and later
	// reopened. Treat both pre-existing exact heads as ambiguous rather than
	// redirecting the artifact to the sibling.
	const closedSource = forkPull({
		state: "closed",
		closed_at: "2026-12-19T23:59:30Z",
	});
	const reopenedSibling = forkPull({
		number: pullNumber + 1,
		state: "open",
		closed_at: null,
	});
	const { request, calls } = requestRouter({
		[pullCandidatesEndpoint()]: [[closedSource, reopenedSibling]],
	});
	const result = await publishPrContext({
		...publicationInput({
			headRepository: forkRepository,
			headRepositoryId: forkRepositoryId,
			workflowPullRequests: [],
		}),
		request,
	});
	assert.equal(result.status, "skipped");
	assert.match(
		result.reason,
		/multiple pull requests that existed when the source run started/,
	);
	assert.equal(calls.some((call) => call.endpoint === pullEndpoint), false);
	assert.equal(calls.some((call) => call.endpoint === artifactEndpoint), false);
});

test("skips publication when a resolved pull request closes during collection", async () => {
	const closed = pull({ state: "closed", closed_at: "2026-12-20T01:30:00Z" });
	const { request, calls } = requestRouter({
		[pullEndpoint]: [closed, closed],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
	});
	const result = await publishPrContext({
		...publicationInput(),
		request,
	});
	assert.equal(result.status, "skipped");
	assert.match(result.reason, /no longer open/);
	assert.equal(calls.some((call) => call.endpoint === artifactEndpoint), false);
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
	assert.equal(validateRepositoryId(String(headRepositoryId)), headRepositoryId);
	for (const invalid of ["123x", "0", -1, null])
		assert.throws(() => validateRepositoryId(invalid), /positive integer/);
	assert.equal(validateRunCreatedAt(runCreatedAt), runCreatedAt);
	assert.throws(() => validateRunCreatedAt("not a date"), /valid timestamp/);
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

test("parses dry-run and output CLI options strictly", () => {
	assert.deepEqual(parseCliOptions([]), {
		dryRun: false,
		output: undefined,
	});
	assert.deepEqual(parseCliOptions(["--dry-run", "--output", "out.md"]), {
		dryRun: true,
		output: "out.md",
	});
	assert.deepEqual(parseCliOptions(["--output=out.md"]), {
		dryRun: false,
		output: "out.md",
	});
	assert.throws(() => parseCliOptions(["--output"]), /requires a file path/);
	assert.throws(() => parseCliOptions(["--output="]), /requires a file path/);
	assert.throws(() => parseCliOptions(["--unknown"]), /Unknown argument/);
	assert.throws(() => parseCliOptions(["--collect-claim"]), /Unknown argument/);
});

function environment(overrides = {}) {
	return {
		GITHUB_REPOSITORY: repository,
		GITHUB_SERVER_URL: "https://github.com",
		GITHUB_RUN_ID: publisherRunId,
		SOURCE_RUN_ID: sourceRunId,
		SOURCE_HEAD_SHA: headSha,
		SOURCE_HEAD_REPOSITORY: headRepository,
		SOURCE_HEAD_REPOSITORY_ID: String(headRepositoryId),
		SOURCE_HEAD_BRANCH: headBranch,
		SOURCE_RUN_CREATED_AT: runCreatedAt,
		SOURCE_PULL_REQUESTS: JSON.stringify([workflowPullRequestPayload()]),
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

test("runs the publication command from trusted workflow-run metadata", async () => {
	const { fetchImpl } = fetchRouter({
		[pullEndpoint]: [pull(), pull()],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
		[artifactEndpoint]: [artifactResponse(11)],
	});
	const logs = [];
	const result = await runFromEnvironment({
		environment: environment(),
		argv: [],
		fetchImpl,
		log: (line) => logs.push(line),
	});
	assert.equal(result.status, "published");
	assert.equal(result.artifactNumber, 11);
	assert.match(result.body, /from \[source run\]/);
	assert.match(
		result.body,
		/Trigger: ` pull_request ` by ` @trusted-actor `/,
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

test("ignores legacy cross-boundary artifact, target, and trigger environment inputs", async () => {
	const { fetchImpl } = fetchRouter({
		[pullEndpoint]: [pull(), pull()],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
		[artifactEndpoint]: [artifactResponse(13)],
	});
	const result = await runFromEnvironment({
		environment: environment({
			CLAIM_FILE: "missing-claim.json",
			PR_NUMBER: String(pullNumber + 1),
			HEAD_SHA: otherHeadSha,
			EVENT_ACTION: "opened",
			ACTOR: "impersonated",
			GITHUB_TRIGGERING_ACTOR: "impersonated",
		}),
		argv: [],
		fetchImpl,
		log: () => {},
	});
	assert.equal(result.status, "published");
	assert.equal(result.pullNumber, pullNumber);
	assert.equal(result.artifactNumber, 13);
	assert.equal(result.body.includes("impersonated"), false);
	assert.equal(result.body.includes("opened"), false);
	assert.match(result.body, /Trigger: ` pull_request ` by ` @trusted-actor `/);
});

test("publishes for fork source runs through the unique trusted fallback candidate", async () => {
	const forked = forkPull();
	const { fetchImpl, calls } = fetchRouter({
		[pullCandidatesEndpoint()]: [[forked]],
		[pullEndpoint]: [forked, forked],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
		[artifactEndpoint]: [artifactResponse(12)],
	});
	const result = await runFromEnvironment({
		environment: environment({
			SOURCE_HEAD_REPOSITORY: forkRepository,
			SOURCE_HEAD_REPOSITORY_ID: String(forkRepositoryId),
			SOURCE_PULL_REQUESTS: "[]",
		}),
		argv: [],
		fetchImpl,
		log: () => {},
	});
	assert.equal(result.status, "published");
	assert.equal(result.artifactNumber, 12);
	assert.equal(calls[0].endpoint, pullCandidatesEndpoint());
});

test("requires complete trusted workflow-run provenance for publication", async () => {
	for (const [overrides, message] of [
		[{ SOURCE_PULL_REQUESTS: undefined }, /must be JSON text/],
		[{ SOURCE_ACTOR: undefined }, /SOURCE_ACTOR is required/],
		[{ SOURCE_HEAD_REPOSITORY_ID: undefined }, /positive integer/],
		[{ SOURCE_HEAD_REPOSITORY_ID: "0" }, /positive integer/],
		[{ SOURCE_RUN_CREATED_AT: undefined }, /valid timestamp/],
		[{ SOURCE_RUN_CREATED_AT: "not a date" }, /valid timestamp/],
		[{ SOURCE_PULL_REQUESTS: "not json" }, /must be valid JSON/],
		[{ SOURCE_PULL_REQUESTS: "{}" }, /must be a bounded array/],
		[{ SOURCE_PULL_REQUESTS: '[{"number":0}]' }, /positive integer/],
		[{ SOURCE_PULL_REQUESTS: "[null]" }, /must be an object/],
		[{ SOURCE_PULL_REQUESTS: '[{"number":123}]' }, /lowercase hexadecimal/],
		[{ SOURCE_ACTOR: "" }, /must be bounded text/],
	])
		await assert.rejects(
			runFromEnvironment({
				environment: environment({ ...overrides }),
				argv: [],
				fetchImpl: async () => {
					throw new Error("unexpected fetch");
				},
				log: () => {},
			}),
			message,
		);
});

test("runs dry-run generation and writes the rendered body without publishing", async () => {
	const { fetchImpl, calls } = fetchRouter({
		[pullEndpoint]: [pull(), pull()],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
	});
	const writes = [];
	const logs = [];
	const result = await runFromEnvironment({
		environment: environment(),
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

test("runs dry-run generation to the log when no output file is requested", async () => {
	const { fetchImpl } = fetchRouter({
		[pullEndpoint]: [pull(), pull()],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
	});
	const logs = [];
	const result = await runFromEnvironment({
		environment: environment(),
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

test("reports stale-run skips as a notice rather than an artifact write", async () => {
	const { fetchImpl, calls } = fetchRouter({
		[pullEndpoint]: [pull({ head: { sha: otherHeadSha } })],
	});
	const logs = [];
	const result = await runFromEnvironment({
		environment: environment(),
		argv: [],
		fetchImpl,
		log: (line) => logs.push(line),
	});
	assert.equal(result.status, "skipped");
	assert.equal(calls.length, 1);
	assert.match(logs[0], /^::notice::Skipping PR context publication/);
});

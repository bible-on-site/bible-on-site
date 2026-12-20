import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseDocument } from "yaml";
import {
	ARTIFACT_NAME,
	MAX_BODY_LENGTH,
	buildRunUrl,
	collectPullContext,
	createGitHubRequest,
	formatUtc,
	inert,
	parseCliOptions,
	publishPrContext,
	renderContext,
	truncateArtifactBody,
	validateCommitOid,
	validatePullNumber,
	validateRepository,
	runFromEnvironment,
} from "./pr-artifact.mjs";

const headSha = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const otherHeadSha = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const baseSha = "cccccccccccccccccccccccccccccccccccccccc";
const newerBaseSha = "dddddddddddddddddddddddddddddddddddddddd";
const repository = "octo-org/octo-repo";
const pullNumber = 123;
const pullEndpoint = `repos/${repository}/pulls/${pullNumber}`;
const artifactEndpoint = `repos/${repository}/pulls/${pullNumber}/artifacts/PR%20context`;
const generatedAt = new Date("2026-12-20T01:02:03Z");

function pull(overrides = {}) {
	const base = {
		ref: "master",
		sha: baseSha,
		...(overrides.base ?? {}),
	};
	const head = {
		ref: "feature",
		sha: headSha,
		label: "octo-org:feature",
		...(overrides.head ?? {}),
	};
	const user = { login: "octocat", ...(overrides.user ?? {}) };
	return {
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

const workflowSource = readFileSync(
	new URL("../../../.github/workflows/pr-artifacts.yml", import.meta.url),
	"utf8",
);
const workflowDocument = parseDocument(workflowSource);
assert.deepEqual(workflowDocument.errors, []);
const workflow = workflowDocument.toJS();

test("uses the unprivileged pull_request trigger without audit suppression", () => {
	assert.deepEqual(workflow.on.pull_request.types, [
		"opened",
		"synchronize",
		"reopened",
		"ready_for_review",
		"converted_to_draft",
		"edited",
	]);
	assert.equal(workflow.on.pull_request_target, undefined);
	assert.equal(workflow.on.workflow_run, undefined);
	assert.doesNotMatch(workflowSource, /zizmor:\s*ignore/);
});

test("keeps write permission job-scoped and refuses read-only pull request heads", () => {
	assert.deepEqual(workflow.permissions, {});
	const job = workflow.jobs.context;
	assert.equal(
		job.if,
		"github.event.pull_request.head.repo.full_name == github.repository && github.actor != 'dependabot[bot]'",
	);
	assert.deepEqual(job.permissions, {
		contents: "read",
		"pull-requests": "write",
	});
	assert.equal(job["timeout-minutes"], 5);
});

test("checks out without persisted credentials and uses pinned actions", () => {
	const steps = workflow.jobs.context.steps;
	const checkout = steps.find((step) => step.uses?.startsWith("actions/checkout@"));
	const setup = steps.find((step) => step.uses?.startsWith("actions/setup-node@"));
	assert.match(checkout.uses, /^actions\/checkout@[a-f0-9]{40}$/);
	assert.equal(checkout.with["persist-credentials"], false);
	assert.match(setup.uses, /^actions\/setup-node@[a-f0-9]{40}$/);
	const publish = steps.find((step) => step.name === "Publish context artifact");
	assert.equal(publish.run, "node devops/github/ci/pr-artifact.mjs");
	assert.equal(publish.env.HEAD_SHA, "${{ github.event.pull_request.head.sha }}");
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

test("neutralizes markup, markdown control characters, and line breaks", () => {
	const hostile =
		'<IMG SRC=x onerror="1"><SCRIPT>alert(1)</SCRIPT> `*_|\\:\n[x](y)\u202e';
	const rendered = inert(hostile);
	assert.equal(rendered.includes("<"), false);
	assert.equal(rendered.includes("\r"), false);
	assert.equal(rendered.includes("\n"), false);
	assert.equal(rendered.includes("\u202e"), false);
	assert.match(rendered, /&lt;IMG/);
	assert.match(rendered, /&lt;SCRIPT&gt;/);
	assert.match(rendered, /&#96;&#42;&#95;&#124;&#92;&#58;/);
});

test("renders a deterministic escaped pull request context artifact", () => {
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
		runUrl: `https://github.com/${repository}/actions/runs/42`,
		eventAction: "opened",
		actor: "octocat",
		generatedAt,
	});
	assert.match(body, /^# PR context\n/);
	assert.match(body, /Generated `2026-12-20 01:02:03 UTC`/);
	assert.match(body, /&lt;img src=x&gt;/);
	assert.equal(body.includes("<"), false);
	assert.match(body, /old&#92;name\.md -&gt; new&#124;&lt;SCRIPT&gt;&#96;\.md/);
	assert.ok(
		body.includes(
			"| renamed | old&#92;name.md -&gt; new&#124;&lt;SCRIPT&gt;&#96;.md | +8 / -6 |",
		),
	);
	assert.match(body, /conflicts reported &#40;dirty&#41;/);
	assert.match(body, /Trigger: opened by @octocat/);
	assert.match(
		body,
		/generated from GitHub metadata only\. It does not run or replace CI verification\./,
	);
});

test("omits changed-file rows beyond the deterministic table budget", () => {
	const files = Array.from({ length: 201 }, (_, index) =>
		changedFile({ filename: `file-${index}.md` }),
	);
	const context = {
		files,
		headSha,
		runUrl: `https://github.com/${repository}/actions/runs/42`,
		eventAction: "opened",
		actor: "octocat",
		generatedAt,
	};
	const body = renderContext({
		pull: pull({ changed_files: files.length }),
		...context,
	});
	assert.equal((body.match(/\| modified \|/g) ?? []).length, 200);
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

test("truncates an oversized artifact without exceeding the publish budget", () => {
	const truncated = truncateArtifactBody("x".repeat(MAX_BODY_LENGTH + 50));
	assert.equal(truncated.length, MAX_BODY_LENGTH);
	assert.match(truncated, /Artifact truncated to stay within publish limits\.\n$/);
	assert.throws(() => truncateArtifactBody("x", 99), /length limit/);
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

test("publishes the validated snapshot against its exact event commit", async () => {
	const publishedResponse = { number: 9, name: ARTIFACT_NAME };
	const { request, calls } = requestRouter({
		[pullEndpoint]: [pull(), pull()],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
		[artifactEndpoint]: [publishedResponse],
	});
	const result = await publishPrContext({
		repository,
		pullNumber: String(pullNumber),
		headSha,
		serverUrl: "https://github.com",
		runId: "42",
		eventAction: "synchronize",
		actor: "octocat",
		request,
		generatedAt,
	});
	assert.equal(result.status, "published");
	assert.equal(result.artifactNumber, 9);
	const publication = calls.find((call) => call.endpoint === artifactEndpoint);
	assert.equal(publication.options.method, "PUT");
	assert.equal(publication.options.body.type, "generic");
	assert.equal(publication.options.body.commit_oid, headSha);
	assert.match(publication.options.body.body, /# PR context/);
});

test("dry-run generation performs collection but no artifact write", async () => {
	const { request, calls } = requestRouter({
		[pullEndpoint]: [pull(), pull()],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
	});
	const result = await publishPrContext({
		repository,
		pullNumber,
		headSha,
		serverUrl: "https://github.com",
		runId: "42",
		eventAction: "edited",
		actor: "octocat",
		request,
		generatedAt,
		dryRun: true,
	});
	assert.equal(result.status, "dry-run");
	assert.match(result.body, /# PR context/);
	assert.equal(calls.some((call) => call.endpoint === artifactEndpoint), false);
});

test("validates repository, pull number, commit, and run URL inputs", () => {
	assert.equal(validateRepository(repository), repository);
	assert.throws(() => validateRepository("owner/repo/extra"), /owner\/repository/);
	assert.throws(() => validateRepository("owner/"), /owner\/repository/);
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
	assert.equal(
		buildRunUrl({
			serverUrl: "https://github.com",
			repository,
			runId: "42",
		}),
		`https://github.com/${repository}/actions/runs/42`,
	);
	assert.throws(
		() =>
			buildRunUrl({
				serverUrl: "http://github.com",
				repository,
				runId: "42",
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
	assert.deepEqual(parseCliOptions([]), { dryRun: false, output: undefined });
	assert.deepEqual(parseCliOptions(["--dry-run", "--output", "out.md"]), {
		dryRun: true,
		output: "out.md",
	});
	assert.deepEqual(parseCliOptions(["--output=out.md"]), {
		dryRun: false,
		output: "out.md",
	});
	assert.throws(() => parseCliOptions(["--output"]), /requires a file path/);
	assert.throws(() => parseCliOptions(["--unknown"]), /Unknown argument/);
});

function environment(overrides = {}) {
	return {
		GITHUB_REPOSITORY: repository,
		PR_NUMBER: String(pullNumber),
		HEAD_SHA: headSha,
		GITHUB_SERVER_URL: "https://github.com",
		GITHUB_RUN_ID: "42",
		EVENT_ACTION: "opened",
		ACTOR: "octocat",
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

test("runs the publication command from GitHub Actions environment input", async () => {
	const { fetchImpl } = fetchRouter({
		[pullEndpoint]: [pull(), pull()],
		[`${pullEndpoint}/files?per_page=100&page=1`]: [[changedFile()]],
		[artifactEndpoint]: [{ number: 11, name: ARTIFACT_NAME }],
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

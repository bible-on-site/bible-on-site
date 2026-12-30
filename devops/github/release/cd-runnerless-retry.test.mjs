import assert from "node:assert/strict";
import { test } from "node:test";
import {
	evaluateCdRecoveryJobs,
	retryRunnerlessCdRun,
} from "./cd-runnerless-retry.mjs";

const acquisitionMessage =
	"The job was not acquired by Runner of type hosted even after multiple attempts";
const sha = "a".repeat(40);

function runRow(overrides = {}) {
	return {
		id: 500,
		event: "repository_dispatch",
		head_sha: sha,
		run_attempt: 1,
		status: "completed",
		conclusion: "failure",
		...overrides,
	};
}

function jobRow(overrides = {}) {
	return {
		id: 900,
		name: "Deploy to App Store (TestFlight)",
		run_attempt: 1,
		labels: ["macos-15"],
		steps: [],
		runner_id: 0,
		runner_name: "",
		status: "completed",
		conclusion: "cancelled",
		check_run_url: "https://api.github.com/repos/test/repo/check-runs/900",
		...overrides,
	};
}

function successJob(name, overrides = {}) {
	return jobRow({
		id: 910,
		name,
		conclusion: "success",
		runner_id: 42,
		runner_name: "GitHub Actions 7",
		steps: [{ number: 1, name: "Checkout" }],
		...overrides,
	});
}

/** Builds an injectable api stub from endpoint patterns to canned answers. */
function apiStub(handlers, calls = []) {
	const fn = (url, body) => {
		calls.push([url, body]);
		const ordered = [...handlers].sort((a, b) => b[0].length - a[0].length);
		for (const [pattern, answer] of ordered) {
			if (url.includes(pattern)) {
				if (answer instanceof Error) throw answer;
				return typeof answer === "function" ? answer(url, body) : answer;
			}
		}
		throw new Error(`Unexpected api call: ${url}`);
	};
	return fn;
}

test("an all-success run needs no recovery", async () => {
	const result = await retryRunnerlessCdRun(
		{ repo: "test/repo", runId: 500 },
		apiStub([["actions/runs/500", runRow({ conclusion: "success" })]]),
	);
	assert.equal(result.ignored, "non-recoverable-conclusion");
});

test("a run still in progress is left alone", async () => {
	const result = await retryRunnerlessCdRun(
		{ repo: "test/repo", runId: 500 },
		apiStub([["actions/runs/500", runRow({ status: "in_progress", conclusion: null })]]),
	);
	assert.equal(result.ignored, "run-not-completed");
});

test("the attempt cap stops a persistent outage from looping", async () => {
	const result = await retryRunnerlessCdRun(
		{ repo: "test/repo", runId: 500 },
		apiStub([["actions/runs/500", runRow({ run_attempt: 4 })]]),
	);
	assert.equal(result.ignored, "attempt-cap");
});

test("a proven runnerless leaf posts the failed-job rerun and reconciles", async () => {
	const calls = [];
	const leaf = jobRow();
	const api = apiStub(
		[
			["rerun-failed-jobs", {}],
			["jobs?per_page=100", { total_count: 2, jobs: [leaf, successJob("Deploy to Google Play (Internal Track)")] }],
			["check-runs/900/annotations", [{ annotation_level: "failure", message: acquisitionMessage }]],
			[
				"actions/runs/500",
				(url, body) =>
					body === undefined && calls.filter(([u]) => u.includes("rerun")).length > 0
						? runRow({ status: "in_progress", conclusion: null, run_attempt: 2 })
						: runRow(),
			],
		],
		calls,
	);
	const result = await retryRunnerlessCdRun({ repo: "test/repo", runId: 500 }, api);
	assert.equal(result.outcome, "rerun-posted");
	assert.equal(result.leaves.length, 1);
	assert.equal(result.leaves[0].proof, "annotation");
	const rerun = calls.find(([url]) => url.includes("rerun-failed-jobs"));
	assert.ok(rerun, "rerun-failed-jobs must be posted");
});

test("product evidence in an executed-step failure blocks all recovery", async () => {
	const executedFailure = jobRow({
		id: 920,
		name: "Deploy to Google Play (Internal Track)",
		conclusion: "failure",
		runner_id: 42,
		runner_name: "GitHub Actions 3",
		steps: [{ number: 1, name: "fastlane upload" }],
	});
	const result = await retryRunnerlessCdRun(
		{ repo: "test/repo", runId: 500 },
		apiStub([
			["jobs?per_page=100", { total_count: 2, jobs: [jobRow(), executedFailure] }],
			["actions/runs/500", runRow()],
		]),
	);
	assert.equal(result.ignored, "real-failure-present");
	assert.equal(result.blockers[0].name, "Deploy to Google Play (Internal Track)");
});

test("a runnerless leaf without the exact annotation proof is not retried", async () => {
	const result = await retryRunnerlessCdRun(
		{ repo: "test/repo", runId: 500 },
		apiStub([
			["jobs?per_page=100", { total_count: 1, jobs: [jobRow()] }],
			["check-runs/900/annotations", []],
			["actions/runs/500", runRow()],
		]),
	);
	assert.equal(result.ignored, "leaf-evidence-mismatch");
});

test("a lookalike annotation message is not proof", async () => {
	const result = await retryRunnerlessCdRun(
		{ repo: "test/repo", runId: 500 },
		apiStub([
			["jobs?per_page=100", { total_count: 1, jobs: [jobRow()] }],
			[
				"check-runs/900/annotations",
				[{ annotation_level: "failure", message: `${acquisitionMessage} (transient)` }],
			],
			["actions/runs/500", runRow()],
		]),
	);
	assert.equal(result.ignored, "leaf-evidence-mismatch");
});

test("job rows from earlier attempts are filtered before the decision", async () => {
	const calls = [];
	const staleExecutedFailure = jobRow({
		id: 915,
		run_attempt: 1,
		conclusion: "failure",
		runner_id: 9,
		runner_name: "GitHub Actions 1",
		steps: [{ number: 1, name: "xcodebuild" }],
	});
	const api = apiStub(
		[
			["rerun-failed-jobs", {}],
			[
				"jobs?per_page=100",
				{
					total_count: 2,
					jobs: [staleExecutedFailure, jobRow({ id: 900, run_attempt: 2 })],
				},
			],
			["check-runs/900/annotations", [{ annotation_level: "failure", message: acquisitionMessage }]],
			[
				"actions/runs/500",
				() =>
					calls.some(([u]) => u.includes("rerun"))
						? runRow({ status: "in_progress", conclusion: null, run_attempt: 3 })
						: runRow({ run_attempt: 2 }),
			],
		],
		calls,
	);
	const result = await retryRunnerlessCdRun({ repo: "test/repo", runId: 500 }, api);
	assert.equal(result.outcome, "rerun-posted");
});

test("a rerun rejection with an already-active run reconciles as already-recovering", async () => {
	const calls = [];
	const api = apiStub(
		[
			["rerun-failed-jobs", new Error("HTTP 409: Cannot rerun while running")],
			["jobs?per_page=100", { total_count: 1, jobs: [jobRow()] }],
			["check-runs/900/annotations", [{ annotation_level: "failure", message: acquisitionMessage }]],
			[
				"actions/runs/500",
				() =>
					calls.some(([u]) => u.includes("rerun"))
						? runRow({ status: "in_progress", conclusion: null, run_attempt: 2 })
						: runRow(),
			],
		],
		calls,
	);
	const result = await retryRunnerlessCdRun({ repo: "test/repo", runId: 500 }, api);
	assert.equal(result.outcome, "already-recovering");
});

test("a rerun rejection without an active run surfaces the error", async () => {
	const calls = [];
	const api = apiStub(
		[
			["rerun-failed-jobs", new Error("HTTP 422: cannot be rerun")],
			["jobs?per_page=100", { total_count: 1, jobs: [jobRow()] }],
			["check-runs/900/annotations", [{ annotation_level: "failure", message: acquisitionMessage }]],
			["actions/runs/500", runRow()],
		],
		calls,
	);
	await assert.rejects(retryRunnerlessCdRun({ repo: "test/repo", runId: 500 }, api), /422/);
});

test("malformed run payloads throw instead of guessing", async () => {
	await assert.rejects(
		retryRunnerlessCdRun(
			{ repo: "test/repo", runId: 500 },
			apiStub([["actions/runs/500", { id: 500 }]]),
		),
		/Malformed workflow run/,
	);
});

test("paginated-away jobs throw instead of partial analysis", async () => {
	await assert.rejects(
		retryRunnerlessCdRun(
			{ repo: "test/repo", runId: 500 },
			apiStub([
				["jobs?per_page=100", { total_count: 5, jobs: [jobRow()] }],
				["actions/runs/500", runRow()],
			]),
		),
		/single complete job page/,
	);
});

test("evaluateCdRecoveryJobs excuses success, skipped and neutral leaves", () => {
	const evaluation = evaluateCdRecoveryJobs([
		successJob("Deploy to Google Play (Internal Track)"),
		jobRow({ id: 930, conclusion: "skipped", name: "Distribute to TestFlight" }),
		jobRow(),
	]);
	assert.equal(evaluation.eligible, true);
	assert.equal(evaluation.leaves.length, 1);
});

test("evaluateCdRecoveryJobs rejects a zero-step failure that already had a runner", () => {
	const evaluation = evaluateCdRecoveryJobs([
		jobRow({ runner_id: 55, runner_name: "GitHub Actions 2" }),
	]);
	assert.equal(evaluation.eligible, false);
	assert.equal(evaluation.reason, "real-failure-present");
});

test("evaluateCdRecoveryJobs rejects active jobs instead of racing them", () => {
	const evaluation = evaluateCdRecoveryJobs([
		jobRow({ status: "in_progress", conclusion: null }),
	]);
	assert.equal(evaluation.eligible, false);
	assert.match(evaluation.reason, /job-not-complete/);
});

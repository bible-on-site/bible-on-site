import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { ghApi } from "./gh-api.mjs";

/**
 * Bounded recovery for CD deployment legs that never executed. GitHub-hosted
 * macOS capacity pressure can leave a job runnerless until acquisition gives
 * up — "The job was not acquired by Runner of type hosted even after multiple
 * attempts" — which cancels the job having run zero steps, so no product
 * signal exists. Every deployment leg is idempotent through its success
 * receipt, so re-running the failed jobs of the same run is the correct
 * recovery: delivered stores skip through their receipts and only the missing
 * legs execute.
 *
 * Recovery is never a substitute for product evidence: a job that executed
 * even one step carries real failure information and must not be retried into
 * hiding the cause. Eligibility therefore requires the acquisition failure
 * annotation on every candidate leaf, the hard attempt cap bounds persistent
 * outages, and a reconcile read after the mutation confirms the recovery was
 * accepted before the automation reports success.
 */

// Total attempts of the same CD run that this automation may use, including
// the original attempt. Each acquisition-death cycle costs roughly thirty
// minutes of hosted-runner acquisition budget before GitHub gives up, so four
// attempts span about two hours of continuous capacity starvation.
const maxAttempts = 4;
const acquisitionAnnotation =
	"The job was not acquired by Runner of type hosted even after multiple attempts";
const maxJobCount = 100;

function requireThat(value, message) {
	if (!value) throw new Error(message);
}

function positiveId(value) {
	return (
		/^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value))
	);
}

function repository(repo) {
	requireThat(
		/^[\w.-]+\/[\w.-]+$/.test(repo ?? "") &&
			!repo.split("/").some((part) => part === "." || part === ".."),
		"Runnerless retry requires a repository",
	);
	return `repos/${repo}`;
}

function validRun(run, expectedId) {
	return (
		run !== null &&
		typeof run === "object" &&
		run.id === expectedId &&
		typeof run.event === "string" &&
		typeof run.head_sha === "string" &&
		/^[a-f0-9]{40}$/.test(run.head_sha) &&
		Number.isSafeInteger(run.run_attempt) &&
		run.run_attempt >= 1 &&
		typeof run.status === "string" &&
		(run.status === "completed"
			? typeof run.conclusion === "string"
			: run.conclusion === null)
	);
}

function validJob(job) {
	return (
		job !== null &&
		typeof job === "object" &&
		positiveId(job.id) &&
		typeof job.name === "string" &&
		job.name.length > 0 &&
		Number.isSafeInteger(job.run_attempt) &&
		job.run_attempt >= 1 &&
		Array.isArray(job.labels) &&
		Array.isArray(job.steps) &&
		typeof job.runner_id === "number" &&
		typeof job.runner_name === "string" &&
		(job.status === "completed"
			? typeof job.conclusion === "string"
			: job.conclusion === null)
	);
}

function readJobInventory(page, runId) {
	requireThat(
		page !== null &&
			typeof page === "object" &&
			Number.isSafeInteger(page.total_count) &&
			Array.isArray(page.jobs),
		"Malformed job inventory",
	);
	requireThat(
		page.total_count === page.jobs.length && page.total_count <= maxJobCount,
		`Runnerless retry requires a single complete job page for run ${runId}`,
	);
	for (const job of page.jobs)
		requireThat(validJob(job), "Malformed job entry");
	return page.jobs;
}

/** The zero-execution acquisition death: cancelled before any runner existed. */
function runnerlessCancellation(job) {
	return (
		job.conclusion === "cancelled" &&
		job.runner_id === 0 &&
		job.runner_name === "" &&
		job.steps.length === 0
	);
}

/**
 * Pure decision over the validated latest-attempt job inventory. Every
 * non-success leaf must be a runnerless cancellation; any executed-step
 * failure is product evidence that automation must never hide. Exported for
 * the fixture tests.
 */
export function evaluateCdRecoveryJobs(jobs) {
	if (jobs.length === 0) return { eligible: false, reason: "empty-job-inventory" };
	const leaves = [];
	const blockers = [];
	for (const job of jobs) {
		if (job.status !== "completed")
			return { eligible: false, reason: `job-not-complete: ${job.name}` };
		if (["success", "skipped", "neutral"].includes(job.conclusion)) continue;
		if (runnerlessCancellation(job)) leaves.push(job);
		else
			blockers.push({ jobId: job.id, name: job.name, conclusion: job.conclusion });
	}
	if (blockers.length > 0)
		return { eligible: false, reason: "real-failure-present", blockers };
	if (leaves.length === 0) return { eligible: false, reason: "no-acquisition-leaf" };
	return { eligible: true, leaves };
}

/** Per-leaf annotation proof: exactly one failure annotation with the exact acquisition message. */
function proveAcquisitionLeaf(annotations, job) {
	requireThat(Array.isArray(annotations), "ANNOTATION_INVENTORY");
	if (annotations.length !== 1) return null;
	const [annotation] = annotations;
	if (
		annotation?.annotation_level === "failure" &&
		annotation.message === acquisitionAnnotation
	)
		return { jobId: job.id, name: job.name, proof: "annotation" };
	return null;
}

function checkRunId(job) {
	const url = job?.check_run_url;
	requireThat(
		typeof url === "string" && /\/check-runs\/\d+$/.test(url),
		"CHECK_RUN_URL",
	);
	return url.slice(url.lastIndexOf("/") + 1);
}

/**
 * Inspect the CD run and re-run its failed jobs when every failure is a
 * runnerless acquisition death. `api` is injectable for the fixture tests.
 */
export async function retryRunnerlessCdRun(
	{ repo, runId, attempts = maxAttempts },
	api = ghApi,
) {
	requireThat(positiveId(runId), "Runnerless retry requires a numeric run id");
	const root = repository(repo);
	const numericRunId = Number(runId);
	const report = { runId: numericRunId, complete: false, actions: [] };

	const run = await api(`${root}/actions/runs/${numericRunId}`);
	requireThat(validRun(run, numericRunId), "Malformed workflow run");
	if (run.status !== "completed") {
		console.log(`Run ${numericRunId} is still ${run.status} — no recovery decision`);
		return { ...report, complete: true, ignored: "run-not-completed" };
	}
	if (!["failure", "cancelled"].includes(run.conclusion)) {
		console.log(`Run ${numericRunId} concluded ${run.conclusion} — nothing to recover`);
		return { ...report, complete: true, ignored: "non-recoverable-conclusion" };
	}
	if (run.run_attempt >= attempts) {
		console.log(
			`Run ${numericRunId} attempt ${run.run_attempt}/${attempts} — budget exhausted; the missing deployment legs need a fresh dispatch or manual rerun`,
		);
		return { ...report, complete: true, ignored: "attempt-cap" };
	}

	const inventory = readJobInventory(
		await api(`${root}/actions/runs/${numericRunId}/jobs?per_page=100`),
		numericRunId,
	);
	// Job rows from earlier attempts are historical evidence, not current state.
	const latest = inventory.filter((job) => job.run_attempt === run.run_attempt);
	requireThat(latest.length > 0, "LATEST_JOB_ATTEMPT_MISSING");
	const evaluation = evaluateCdRecoveryJobs(latest);
	if (!evaluation.eligible) {
		console.log(`Run ${numericRunId} not recoverable: ${evaluation.reason}`);
		return {
			...report,
			complete: true,
			ignored: evaluation.reason,
			blockers: evaluation.blockers,
		};
	}

	const proven = [];
	for (const leaf of evaluation.leaves) {
		const annotations = await api(
			`${root}/check-runs/${checkRunId(leaf)}/annotations`,
		);
		const proof = proveAcquisitionLeaf(annotations, leaf);
		if (!proof) {
			console.log(
				`Run ${numericRunId} leaf ${leaf.name} lacks exact acquisition annotation proof — no recovery`,
			);
			return {
				...report,
				complete: true,
				ignored: "leaf-evidence-mismatch",
				jobId: leaf.id,
			};
		}
		proven.push(proof);
	}

	console.log(
		`Run ${numericRunId} attempt ${run.run_attempt}: ${proven.length} runnerless leg(s) proven — re-running failed jobs (${proven
			.map((leaf) => leaf.name)
			.join(", ")})`,
	);
	let requestError;
	try {
		await api(`${root}/actions/runs/${numericRunId}/rerun-failed-jobs`, {});
	} catch (error) {
		requestError = error;
	}

	// Reconcile before reporting: the mutation counts only when the run row
	// itself shows the recovery attempt or a concurrent recovery already owns it.
	const after = await api(`${root}/actions/runs/${numericRunId}`);
	requireThat(validRun(after, numericRunId), "RECONCILE_IDENTITY");
	report.observedStatus = after.status;
	report.observedAttempt = after.run_attempt;
	if (requestError) {
		if (
			/HTTP (403|409|422)/.test(String(requestError?.message ?? requestError)) &&
			after.status !== "completed"
		) {
			console.log(
				`Run ${numericRunId} rerun was rejected but the run is already active — a concurrent recovery owns it`,
			);
			return { ...report, complete: true, outcome: "already-recovering" };
		}
		throw requestError;
	}
	requireThat(
		after.status !== "completed" || after.run_attempt > run.run_attempt,
		"RERUN_OUTCOME_UNCONFIRMED",
	);
	report.complete = true;
	report.outcome = "rerun-posted";
	report.leaves = proven;
	console.log(`Run ${numericRunId} recovery posted; observed status ${after.status}`);
	return report;
}

/** CLI entry: the watcher workflow passes the completed CD run id. */
async function main() {
	const repo = process.env.GITHUB_REPOSITORY;
	const runId = process.env.CD_RUN_ID ?? process.argv[2];
	requireThat(repo, "GITHUB_REPOSITORY is required");
	requireThat(runId, "CD_RUN_ID or a run-id argument is required");
	const report = await retryRunnerlessCdRun({ repo, runId });
	if (process.env.GITHUB_STEP_SUMMARY) {
		const { appendFileSync } = await import("node:fs");
		appendFileSync(
			process.env.GITHUB_STEP_SUMMARY,
			`## Runnerless CD recovery\n\n**Run:** ${runId}\n\n**Outcome:** ${report.outcome ?? report.ignored ?? "none"}\n`,
		);
	}
	if (!report.complete) throw new Error("Recovery decision incomplete");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
	await main();

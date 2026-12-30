import { readFile, stat, writeFile, mkdir, open } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import stableStringify from "../../stable-json.mjs";

export const POLICY = Object.freeze({
  repository: "bible-on-site/bible-on-site",
  repositoryId: 810119373,
  workflowId: 105623149,
  workflowPath: ".github/workflows/ci.yml",
  base: "master",
  maxPage: 100,
  maxCandidates: 100,
  maxRequests: 50,
  maxCancellations: 2,
  // A confirmed scheduler-admission 409 is not a cancellation and does not
  // consume the two-cancellation blast-radius budget. POST volume still stays
  // explicitly bounded so a backlog of non-admitted runs ends each pass.
  maxCancellationPosts: 3,
  maxBodyBytes: 2 * 1024 * 1024,
  requestTimeoutMs: 10_000,
  // Transient 5xx responses get a bounded retry inside the request budget;
  // the cancel POST is never replayed (its reconcile read covers the race).
  maxAttempts: 3,
  retryDelayMs: 1_000,
  // An inconsistent run listing gets a bounded reread window: count/row
  // replicas can stay inconsistent past a single second read during queue
  // re-formation bursts. A persistent inconsistency still fails closed.
  maxRunPageReads: 5,
  pageRereadDelayMs: 3_000,
  // Recovery inspects every job attempt because GitHub materializes carried-forward
  // successes as new rows. The inventory is complete or the pass fails closed.
  maxJobPages: 10,
  maxJobs: 1000,
  maxRecoveryLeaves: 16,
  maxAutomaticRunAttempt: 3,
  maxReenqueuePerPrHead: 1,
  xcodeFleetConcurrencyGroup: "xcode27-fleet",
  maxConcurrencyGroups: 100,
  // queue:max permits 100 pending members in addition to the one lease holder.
  maxConcurrencyGroupMembers: 101,
  maxFleetHolders: 1,
  // Job 161582349212 entered xcode acquisition at 2026-12-28T07:49:38Z and
  // legitimately acquired a runner 4h25m later. Six hours is therefore an
  // incident-detection floor, never a cancellation deadline: a slower valid
  // allocation remains possible and this controller must not destroy it.
  minQueuedAcquisitionEvidenceMs: 6 * 60 * 60 * 1000,
  // GitHub's hosted-runner acquisition abandonment is observed at roughly
  // fifteen minutes. Without its exact annotation, infer it only inside this
  // narrow queueing window; shorter or longer runnerless cancellations remain
  // blockers because they do not carry the same scheduler signature.
  minInferredAcquisitionWaitMs: 15 * 60 * 1000,
  maxInferredAcquisitionWaitMs: 17 * 60 * 1000,
  // Jobs materialized only when the workflow is torn down can complete one
  // second before they are created in the API's second-resolution timestamps.
  maxInstantCascadeSkewMs: 2 * 1000,
});
export const ACQUISITION_ANNOTATION = "The job was not acquired by Runner of type hosted even after multiple attempts";
export const ACTIVE_RUN_STATUSES = Object.freeze(["queued", "in_progress", "requested", "waiting", "pending"]);
const active = new Set(ACTIVE_RUN_STATUSES);
const jobStatuses = new Set([...active, "completed"]);
const completedWithoutCancellation = new Set(["success", "failure", "neutral", "skipped", "timed_out", "action_required", "stale", "startup_failure"]);
const states = new Set(["AWAITING_CHECKS", "LOCKED", "MERGEABLE", "QUEUED", "UNMERGEABLE"]);
function cancellationPriority(run) {
  // Only an executing run is known to have passed scheduler admission. Try it
  // before older requested/waiting/pending entries so non-admitted 409s cannot
  // consume the bounded POST budget ahead of cancellable active work.
  return run.status === "in_progress" ? 0 : 1;
}
// Two full fences read run/ref/master/PR/queue state. Include the POST as
// normal-budget work. The essential reconcile read has its own two-request
// reserve: when these eleven normal requests fit, reconcile fits by request 51.
const cancellationAttemptRequests = 2 * 5 + 1;
class ReaperError extends Error {
  constructor(code) { super(code); this.code = code; }
}
function invariantError(code, detail) {
  const error = new ReaperError(code);
  error.detail = detail;
  return error;
}
function httpError(status) {
  const error = new ReaperError("HTTP_" + status);
  error.httpStatus = status;
  return error;
}
const apiMethods = ["getRepository", "getWorkflow", "listRuns", "getRun",
  "getPullRequest", "getRef", "getQueue", "cancelRun", "listJobs", "getJob",
  "getCheckRunAnnotations", "rerunWorkflow", "listPullRequestsForCommit",
  "getPullRequestTimeline", "listMergeGroupRunsSince", "enqueuePullRequest",
  "listConcurrencyGroups", "getConcurrencyGroup"];
function meteredApi(api) {
  let logicalRequests = 0;
  const metered = {};
  for (const name of apiMethods) {
    metered[name] = async (...args) => {
      logicalRequests++;
      return api[name](...args);
    };
  }
  Object.defineProperty(metered, "requests", { get: () => {
    const transportRequests = Number.isSafeInteger(api.requests) ? api.requests : 0;
    return Math.max(logicalRequests, transportRequests);
  } });
  return metered;
}
function requireValue(value, code) { if (!value) throw new ReaperError(code); }
export function positive(value) { return Number.isSafeInteger(value) && value > 0; }
export function hex(value) {
  if (typeof value !== "string" || value.length !== 40) return false;
  for (const c of value) if (!"0123456789abcdef".includes(c)) return false;
  return true;
}
export function queueRef(value) {
  if (typeof value !== "string" || value.length > 128) return false;
  const parts = value.split("/");
  if (parts.length !== 3 || parts[0] !== "gh-readonly-queue" || parts[1] !== POLICY.base) return false;
  const tail = parts[2].split("-");
  if (tail.length !== 3 || tail[0] !== "pr" || !hex(tail[2])) return false;
  const number = tail[1];
  if (!number || number.length > 16 || number[0] === "0") return false;
  for (const c of number) if (c < "0" || c > "9") return false;
  return positive(Number(number));
}
export function repository(value) {
  return value?.id === POLICY.repositoryId && value?.full_name === POLICY.repository;
}
function immutableRun(run) {
  return positive(run?.id) && run.workflow_id === POLICY.workflowId
    && run.event === "merge_group" && repository(run.repository)
    && repository(run.head_repository) && queueRef(run.head_branch)
    && hex(run.head_sha) && run.head_commit?.id === run.head_sha;
}
function sameRun(a, b) {
  return immutableRun(b) && a.id === b.id && a.head_sha === b.head_sha
    && a.head_branch === b.head_branch;
}
function fullRunPage(page) {
  const runs = page?.workflow_runs, total = page?.total_count;
  if (!(Array.isArray(runs) && page.hasNextPage === false
    && Number.isSafeInteger(total) && total >= 0
    && total <= POLICY.maxPage
    && total === runs.length)) {
    // Report which invariant failed so the next failure is self-diagnosing.
    throw invariantError("INCOMPLETE_RUN_PAGE", { total_count: total,
      rows: Array.isArray(runs) ? runs.length : null,
      hasNextPage: page?.hasNextPage === true });
  }
  return runs;
}
export function fullQueue(response) {
  const repo = response?.repository;
  requireValue(repo?.databaseId === POLICY.repositoryId
    && repo.nameWithOwner === POLICY.repository, "QUEUE_REPOSITORY");
  const entries = repo.mergeQueue?.entries;
  requireValue(entries && Array.isArray(entries.nodes)
    && entries.pageInfo?.hasNextPage === false
    && Number.isSafeInteger(entries.totalCount)
    && entries.totalCount === entries.nodes.length
    && entries.totalCount <= POLICY.maxPage, "INCOMPLETE_QUEUE_PAGE");
  const heads = [], bases = [], pullRequestHeads = new Map(), entriesByPr = new Map();
  for (const [index, node] of entries.nodes.entries()) {
    requireValue(node && states.has(node.state) && node.position === index + 1
      && positive(node.pullRequest?.number) && hex(node.pullRequest.headRefOid)
      && !pullRequestHeads.has(node.pullRequest.number), "QUEUE_TOPOLOGY");
    pullRequestHeads.set(node.pullRequest.number, node.pullRequest.headRefOid);
    const head = node.headCommit?.oid ?? null;
    const base = node.baseCommit?.oid ?? null;
    // An unmergeable entry may retain its place in the chain through its
    // base while GitHub cannot produce a head. That base still protects CI.
    if (head === null) {
      requireValue(node.state === "QUEUED" || node.state === "UNMERGEABLE", "UNKNOWN_QUEUE_HEAD");
      if (base !== null) {
        requireValue(node.state === "UNMERGEABLE", "QUEUE_TOPOLOGY");
        requireValue(hex(base), "UNKNOWN_QUEUE_HEAD");
        bases.push(base);
      }
      continue;
    }
    requireValue(base !== null, "QUEUE_TOPOLOGY");
    requireValue(hex(head) && hex(base), "UNKNOWN_QUEUE_HEAD");
    heads.push(head);
    bases.push(base);
    entriesByPr.set(node.pullRequest.number, { head, base, pullRequestHead: node.pullRequest.headRefOid });
  }
  return { heads, bases, entriesByPr, pullRequestHeads };
}
// A listing can be served inconsistent mid-replication; reread it within a
// bounded window rather than going red on a transient shape. An inconsistency
// that outlives the window still fails closed.
async function fullRunPageRead(api, status, delay, report) {
  for (let read = 1; ; read++) {
    try { return fullRunPage(await api.listRuns(status)); }
    catch (error) {
      if (!(error instanceof ReaperError && error.code === "INCOMPLETE_RUN_PAGE")
        || read >= POLICY.maxRunPageReads) throw error;
      report.runPageRereads++;
      await delay(POLICY.pageRereadDelayMs);
    }
  }
}
async function freshProof(api, listed, merged) {
  const run = await api.getRun(listed.id);
  requireValue(sameRun(listed, run), "RUN_CHANGED");
  if (!active.has(run.status)) return { safe: false, reason: "not-active" };
  const ref = await api.getRef(run.head_branch);
  let refDeleted = false;
  let replacementRefSha = null;
  if (ref.status === 200) {
    requireValue(ref.ref === "refs/heads/" + run.head_branch && hex(ref.sha), "REF_CHANGED");
    // The queue reuses one ref name while its base is unchanged. A moved ref is
    // positive proof of a replacement group, but an exact same-head ref can
    // still be the valid validation that deletion simply has not caught yet.
    // That positive exact match needs no costlier proof; a missing or moved
    // ref is interpreted only after the authenticated master read below.
    if (ref.sha === run.head_sha) return { safe: false, reason: "ref-exists" };
    replacementRefSha = ref.sha;
  } else {
    requireValue(ref.status === 404 && Object.keys(ref).length === 1, "AMBIGUOUS_REF_RESULT");
    refDeleted = true;
  }
  const master = await api.getRef(POLICY.base);
  requireValue(master.status === 200 && master.ref === "refs/heads/master"
    && hex(master.sha), "REF_READ_NOT_PROVEN");
  if (master.sha === run.head_sha) return { safe: false, reason: "current-master-head" };
  const number = Number(run.head_branch.split("/")[2].split("-")[1]);
  const pr = await api.getPullRequest(number);
  requireValue(pr.number === number && ["OPEN", "CLOSED", "MERGED"].includes(pr.state), "PR_IDENTITY");
  if (pr.state === "MERGED" || pr.mergedAt !== null) {
    // Only this irreversible positive result crosses candidates. An open or
    // unmerged state remains mutable and is reread at every proof fence.
    merged.add(number);
    return { safe: false, reason: "merged-production-validation" };
  }
  const snapshot = await api.getQueue();
  const queue = fullQueue(snapshot);
  requireValue(hex(snapshot.repository.defaultBranchRef?.target?.oid), "DEFAULT_HEAD");
  if (snapshot.repository.defaultBranchRef.target.oid === run.head_sha) return { safe: false, reason: "current-master-head" };
  if (queue.heads.includes(run.head_sha) || queue.bases.includes(run.head_sha)) {
    return { safe: false, reason: "current-queue-reference" };
  }
  return { safe: true, runId: run.id, head: run.head_sha, ref: run.head_branch,
    refDeleted, replacementRefSha, queueHeads: queue.heads, queueBases: queue.bases };
}

function queuePrNumber(branch) {
  return Number(branch.split("/")[2].split("-")[1]);
}
function isoTimestamp(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(value)
    && Number.isFinite(Date.parse(value));
}
function immutableRecoveryRun(run) {
  if (!(positive(run?.id) && run.workflow_id === POLICY.workflowId
    && repository(run.repository) && repository(run.head_repository)
    && hex(run.head_sha) && run.head_commit?.id === run.head_sha
    && positive(run.run_attempt) && isoTimestamp(run.created_at))) return false;
  if (run.event === "merge_group") return queueRef(run.head_branch);
  return ["pull_request", "push", "workflow_dispatch"].includes(run.event)
    && typeof run.head_branch === "string"
    && run.head_branch.length > 0 && run.head_branch.length <= 128;
}
function sameRecoveryRun(a, b) {
  return immutableRecoveryRun(b) && a.id === b.id && a.event === b.event
    && a.head_sha === b.head_sha && a.head_branch === b.head_branch && a.created_at === b.created_at;
}
function immutableWatchRun(run) {
  const masterValidation = positive(run?.id) && run.workflow_id === POLICY.workflowId
    && repository(run.repository) && repository(run.head_repository)
    && hex(run.head_sha) && run.head_commit?.id === run.head_sha
    && positive(run.run_attempt) && isoTimestamp(run.created_at)
    && ["push", "workflow_dispatch"].includes(run.event) && run.head_branch === POLICY.base;
  return (immutableRecoveryRun(run) || masterValidation)
    && typeof run.status === "string"
    && (run.conclusion === null || typeof run.conclusion === "string");
}
function validateJob(job) {
  requireValue(positive(job?.id) && positive(job.run_attempt)
    && typeof job.name === "string" && job.name.length > 0
    && jobStatuses.has(job.status)
    && (job.status === "completed"
      ? typeof job.conclusion === "string"
      : job.conclusion === null)
    && Array.isArray(job.labels) && Array.isArray(job.steps)
    && typeof job.check_run_url === "string", "JOB_INVENTORY");
}
function fullJobPage(page, pageNumber) {
  const jobs = page?.jobs, total = page?.total_count;
  const validTotal = Number.isSafeInteger(total) && total >= 0 && total <= POLICY.maxJobs;
  const expected = validTotal ? Math.min(POLICY.maxPage, total - (pageNumber - 1) * POLICY.maxPage) : -1;
  const complete = validTotal && Array.isArray(jobs) && expected >= 0 && jobs.length === expected
    && page.hasNextPage === (pageNumber * POLICY.maxPage < total);
  if (!complete) {
    throw invariantError("INCOMPLETE_JOB_PAGE", { total_count: total,
      rows: Array.isArray(jobs) ? jobs.length : null, page: pageNumber,
      hasNextPage: page?.hasNextPage === true });
  }
  return { jobs, total, complete: pageNumber * POLICY.maxPage >= total };
}
async function fullJobInventory(api, runId) {
  const jobs = [];
  let expectedTotal = null;
  for (let page = 1; page <= POLICY.maxJobPages; page++) {
    const part = fullJobPage(await api.listJobs(runId, page), page);
    if (expectedTotal === null) expectedTotal = part.total;
    requireValue(part.total === expectedTotal, "JOB_INVENTORY_CHANGED");
    jobs.push(...part.jobs);
    if (part.complete) {
      const ids = new Set();
      for (const job of jobs) {
        validateJob(job);
        requireValue(!ids.has(job.id), "DUPLICATE_JOB_CHANGED");
        ids.add(job.id);
      }
      return jobs;
    }
  }
  throw new ReaperError("INCOMPLETE_JOB_PAGE");
}
function checkRunId(job) {
  let url;
  try { url = new URL(job.check_run_url); }
  catch { throw new ReaperError("CHECK_RUN_URL"); }
  const prefix = "/repos/" + POLICY.repository + "/check-runs/";
  requireValue(url.origin === "https://api.github.com" && url.pathname.startsWith(prefix), "CHECK_RUN_URL");
  const idText = url.pathname.slice(prefix.length);
  requireValue(/^[1-9][0-9]{0,18}$/.test(idText), "CHECK_RUN_URL");
  return Number(idText);
}
const reusableXcodeJobNames = new Set([
  "App Mobile E2E / Build shared iOS app / iOS build",
  "Package App / Package iOS (IPA)",
  "Validate iOS Distribution / Package iOS (IPA)",
]);
function reusableXcodeJobName(name) {
  if (reusableXcodeJobNames.has(name)) return true;
  const shard = /^App Mobile E2E \/ Appium iOS shard ([1-9][0-9]{0,2}) \/ iOS (?:prebuilt-run|build-and-run) shard ([1-9][0-9]{0,2})$/.exec(name);
  return shard !== null && shard[1] === shard[2];
}
function runnerlessCancellation(job) {
  return job.conclusion === "cancelled" && job.runner_id === 0 && job.runner_name === "" && job.steps.length === 0;
}
function xcodeWorkloadIdentity(job) {
  if (job.labels.length === 1 && job.labels[0] === "xcode-27") return true;
  // Reusable-workflow jobs can omit their labels and their check annotation
  // when acquisition dies before a runner exists. For those rows the exact
  // caller/callee job name is the only proof that the workload asked for
  // xcode-27, so no other empty-label row can use that structural identity.
  return job.labels.length === 0 && reusableXcodeJobName(job.name);
}
function acquisitionLeafShape(job) {
  return runnerlessCancellation(job) && xcodeWorkloadIdentity(job);
}
function jobWaitMs(job) {
  if (!isoTimestamp(job.created_at) || !isoTimestamp(job.started_at) || !isoTimestamp(job.completed_at)) return null;
  const created = Date.parse(job.created_at), started = Date.parse(job.started_at), completed = Date.parse(job.completed_at);
  if (created > started || started > completed) return null;
  return completed - started;
}
function inferredAcquisitionWaitMs(job) {
  const waitMs = jobWaitMs(job);
  return waitMs !== null && waitMs >= POLICY.minInferredAcquisitionWaitMs
    && waitMs <= POLICY.maxInferredAcquisitionWaitMs ? waitMs : null;
}
function instantCascadeShape(job) {
  if (!(job.conclusion === "cancelled" && job.runner_id === null && job.runner_name === null
    && job.steps.length === 0 && isoTimestamp(job.created_at) && isoTimestamp(job.started_at)
    && isoTimestamp(job.completed_at))) return false;
  const created = Date.parse(job.created_at), started = Date.parse(job.started_at), completed = Date.parse(job.completed_at);
  // A downstream job that never entered runner acquisition materializes and
  // is torn down instantaneously. Longer-lived never-started rows remain
  // blockers: without steps or a runner there is no proof of why they died.
  return started === created && Math.abs(completed - created) <= POLICY.maxInstantCascadeSkewMs;
}
function crossModuleAggregateShape(job) {
  if (!["failure", "cancelled"].includes(job.conclusion)) return false;
  const failedSteps = job.steps.filter(step => !["success", "skipped", "neutral"].includes(step?.conclusion));
  return failedSteps.length === 1 && failedSteps[0].name === "Check Prerequisites";
}
function validateWatchJob(job) {
  requireValue(positive(job?.id) && positive(job.run_id) && positive(job.run_attempt)
    && typeof job.name === "string" && job.name.length > 0
    && typeof job.status === "string"
    && (job.conclusion === null || typeof job.conclusion === "string")
    && Array.isArray(job.labels) && job.labels.every(label => typeof label === "string")
    && Array.isArray(job.steps)
    && typeof job.check_run_url === "string"
    && hex(job.head_sha) && typeof job.head_branch === "string"
    && job.head_branch.length > 0 && job.head_branch.length <= 128
    && isoTimestamp(job.created_at) && isoTimestamp(job.started_at)
    && (job.completed_at === null || isoTimestamp(job.completed_at))
    && (job.runner_id === null || Number.isSafeInteger(job.runner_id))
    && (job.runner_name === null || typeof job.runner_name === "string"), "JOB_INVENTORY");
}
function sameWatchJobIdentity(a, b) {
  validateWatchJob(a); validateWatchJob(b);
  return a.id === b.id && a.run_id === b.run_id && a.run_attempt === b.run_attempt
    && a.name === b.name && a.head_sha === b.head_sha
    && a.head_branch === b.head_branch && a.created_at === b.created_at;
}
function fullConcurrencyGroups(page) {
  const groups = page?.concurrency_groups, total = page?.total_count;
  const complete = Number.isSafeInteger(total) && total >= 0
    && total <= POLICY.maxConcurrencyGroups && Array.isArray(groups)
    && groups.length === total && page.hasNextPage === false;
  if (!complete) {
    throw invariantError("INCOMPLETE_CONCURRENCY_GROUP_PAGE", { total_count: total,
      rows: Array.isArray(groups) ? groups.length : null,
      hasNextPage: page?.hasNextPage === true });
  }
  const names = new Set();
  for (const group of groups) {
    requireValue(typeof group?.group_name === "string" && group.group_name.length > 0
      && group.group_name.length <= 128 && typeof group.group_url === "string"
      && (group.last_acquired_at === null || isoTimestamp(group.last_acquired_at)),
      "CONCURRENCY_GROUP_INVENTORY");
    const key = group.group_name.toLowerCase();
    requireValue(!names.has(key), "CONCURRENCY_GROUP_INVENTORY");
    names.add(key);
  }
  return groups;
}
function fullConcurrencyGroup(response) {
  const members = response?.group_members, total = response?.total_count;
  requireValue(response?.group_name === POLICY.xcodeFleetConcurrencyGroup
    && Number.isSafeInteger(total) && total >= 0 && total <= POLICY.maxConcurrencyGroupMembers
    && Array.isArray(members) && members.length === total, "CONCURRENCY_GROUP_INVENTORY");
  const ids = new Set();
  for (const member of members) {
    requireValue(positive(member?.run_id) && positive(member.job_id)
      && typeof member.run_name === "string" && typeof member.job_name === "string"
      && member.job_name.length > 0 && ["in_progress", "pending"].includes(member.status),
      "CONCURRENCY_GROUP_INVENTORY");
    requireValue(!ids.has(member.job_id), "CONCURRENCY_GROUP_INVENTORY");
    ids.add(member.job_id);
  }
  return members;
}
function runnerlessUnstartedJob(job) {
  return (job.runner_id === 0 || job.runner_id === null)
    && (job.runner_name === "" || job.runner_name === null) && job.steps.length === 0;
}
function evaluateQueuedAcquisition(job, acquisitionStartedAt, nowMs) {
  requireValue(Number.isSafeInteger(nowMs), "WATCH_CLOCK");
  if (job.status !== "queued") return { eligible: false, reason: "job-not-queued" };
  if (!xcodeWorkloadIdentity(job)) return { eligible: false, reason: "not-xcode-workload" };
  if (!runnerlessUnstartedJob(job)) return { eligible: false, reason: "runner-or-steps-present" };
  requireValue(isoTimestamp(acquisitionStartedAt), "CONCURRENCY_ACQUISITION_TIME");
  // Do not use job.started_at here: a job that waited behind xcode27-fleet
  // keeps its original pending-row timestamp when GitHub promotes it to
  // queued. The concurrency group's last_acquired_at is the only observed
  // public timestamp for the start of this holder's runner acquisition.
  const waitMs = nowMs - Date.parse(acquisitionStartedAt);
  if (waitMs < 0) return { eligible: false, reason: "acquisition-clock-skew", waitMs };
  if (waitMs < POLICY.minQueuedAcquisitionEvidenceMs) {
    return { eligible: false, reason: "below-evidence-threshold", waitMs };
  }
  return { eligible: true, waitMs };
}
async function acquisitionEvidence(api, job) {
  const annotations = await api.getCheckRunAnnotations(checkRunId(job));
  requireValue(Array.isArray(annotations), "ANNOTATION_INVENTORY");
  const waitMs = jobWaitMs(job);
  if (annotations.length === 1) {
    const annotation = annotations[0];
    if (annotation?.annotation_level === "failure" && annotation.message === ACQUISITION_ANNOTATION) {
      return { jobId: job.id, name: job.name, proof: "annotation", annotation: annotation.message, waitMs };
    }
    return null;
  }
  if (annotations.length !== 0 || !reusableXcodeJobName(job.name)) return null;
  const inferredWaitMs = inferredAcquisitionWaitMs(job);
  if (inferredWaitMs === null) return null;
  return { jobId: job.id, name: job.name, proof: "structural-reusable-xcode", annotation: null, waitMs: inferredWaitMs };
}
async function evaluateRecoveryJobs(api, jobs, attempt) {
  const latest = [];
  const ids = new Set();
  for (const job of jobs) {
    validateJob(job);
    if (job.run_attempt !== attempt) continue;
    requireValue(!ids.has(job.id), "DUPLICATE_JOB_CHANGED");
    ids.add(job.id);
    latest.push(job);
  }
  if (jobs.length === 0) {
    // A run cancelled before any job row materialized has no acquisition
    // cancellation to recover: the empty inventory is the stable end state,
    // not replication lag, so the pass skips without mutating.
    return { eligible: false, reason: "empty-job-inventory" };
  }
  requireValue(latest.length > 0, "LATEST_JOB_ATTEMPT_MISSING");
  const leafCandidates = [], aggregates = [], cascades = [], blockers = [];
  for (const job of latest) {
    if (job.status !== "completed") return { eligible: false, reason: "job-not-complete" };
    if (["success", "skipped", "neutral"].includes(job.conclusion)) continue;
    if (acquisitionLeafShape(job)) leafCandidates.push(job);
    else if (job.name === "Cross Module CI" && crossModuleAggregateShape(job)) aggregates.push(job.id);
    else if (instantCascadeShape(job)) cascades.push(job.id);
    else blockers.push({ jobId: job.id, name: job.name, conclusion: job.conclusion });
  }
  if (blockers.length > 0) return { eligible: false, reason: "real-failure-present", blockers };
  if (leafCandidates.length === 0) return { eligible: false, reason: "no-acquisition-leaf" };
  if (leafCandidates.length > POLICY.maxRecoveryLeaves) {
    return { eligible: false, reason: "leaf-limit" };
  }
  const leaves = [];
  for (const job of leafCandidates) {
    const evidence = await acquisitionEvidence(api, job);
    if (!evidence) return { eligible: false, reason: "leaf-evidence-mismatch", jobId: job.id };
    leaves.push(evidence);
  }
  return { eligible: true, leaves, aggregates, cascades };
}
function normalizePull(response) {
  const headSha = response?.head?.sha ?? null;
  requireValue(positive(response?.number) && ["open", "closed"].includes(response.state)
    && (response.merged_at === null || typeof response.merged_at === "string")
    && (headSha === null || hex(headSha)), "PR_RESPONSE");
  return { number: response.number, state: response.merged_at ? "MERGED" : response.state.toUpperCase(),
    mergedAt: response.merged_at, headSha };
}
async function proveDequeuedMergeGroup(api, run, pr) {
  const timeline = await api.getPullRequestTimeline(pr.number);
  requireValue(timeline.number === pr.number && typeof timeline.id === "string"
    && timeline.id.length > 0 && typeof timeline.isDraft === "boolean", "PR_TIMELINE_IDENTITY");
  if (timeline.state !== "OPEN") return { safe: false, reason: "pr-not-open" };
  if (timeline.isDraft) return { safe: false, reason: "pr-draft" };
  if (!hex(timeline.headRefOid) || timeline.headRefOid !== pr.headSha) {
    return { safe: false, reason: "pr-head-changed" };
  }
  const { nodes } = timeline.timelineItems;
  const removed = nodes.at(-1), added = nodes.at(-2);
  // A runner-starved merge group is normally ejected as checks_timed_out:
  // its checks never reported inside the queue's response window. failed_checks
  // is the adjacent automatic failure ejection. Both are recoverable only after
  // the job inventory has independently proved the acquisition-only shape.
  const automaticCheckEjection = item => item?.__typename === "RemovedFromMergeQueueEvent"
    && ["failed_checks", "checks_timed_out"].includes(item.reason);
  if (!automaticCheckEjection(removed) || added?.__typename !== "AddedToMergeQueueEvent"
    || !isoTimestamp(removed.createdAt) || !isoTimestamp(added.createdAt)
    || Date.parse(added.createdAt) > Date.parse(run.created_at)
    || Date.parse(removed.createdAt) < Date.parse(run.created_at)) {
    return { safe: false, reason: "not-automatic-check-ejection" };
  }
  let automaticEjectionCount = 0;
  for (let index = nodes.length - 1; index >= 0; index--) {
    const item = nodes[index];
    if (["PullRequestCommit", "HeadRefForcePushedEvent"].includes(item?.__typename)) break;
    requireValue(item?.__typename === "AddedToMergeQueueEvent"
      || (item?.__typename === "RemovedFromMergeQueueEvent" && typeof item.reason === "string"), "PR_TIMELINE_ITEM");
    if (automaticCheckEjection(item) && ++automaticEjectionCount > POLICY.maxReenqueuePerPrHead) {
      return { safe: false, reason: "reenqueue-cap" };
    }
  }
  const runs = await api.listMergeGroupRunsSince(added.createdAt);
  const prefix = "gh-readonly-queue/" + POLICY.base + "/pr-" + pr.number + "-";
  if (runs.some(other => other.head_branch.startsWith(prefix) && other.id > run.id)) {
    return { safe: false, reason: "superseded-by-newer-merge-group-run" };
  }
  requireValue(runs.some(other => sameRecoveryRun(run, other)), "RECOVERY_RUN_NOT_LISTED");
  return { safe: true, kind: "dequeued-merge-group", prNumber: pr.number,
    prNodeId: timeline.id, prHeadSha: timeline.headRefOid };
}
async function proveMergeGroupRecovery(api, run) {
  const number = queuePrNumber(run.head_branch);
  const pr = await api.getPullRequest(number);
  requireValue(pr.number === number && ["OPEN", "CLOSED", "MERGED"].includes(pr.state), "PR_IDENTITY");
  const master = await api.getRef(POLICY.base);
  requireValue(master.status === 200 && master.ref === "refs/heads/master" && hex(master.sha), "REF_READ_NOT_PROVEN");
  if (master.sha === run.head_sha && (pr.state === "MERGED" || pr.mergedAt !== null)) {
    return { safe: true, kind: "merged-production-validation" };
  }
  if (pr.state !== "OPEN" || pr.mergedAt !== null) return { safe: false, reason: "pr-not-open" };
  const ref = await api.getRef(run.head_branch);
  if (ref.status === 200) requireValue(ref.ref === "refs/heads/" + run.head_branch && hex(ref.sha), "REF_CHANGED");
  else requireValue(ref.status === 404 && Object.keys(ref).length === 1, "AMBIGUOUS_REF_RESULT");
  const queue = fullQueue(await api.getQueue());
  const entry = queue.entriesByPr.get(number);
  const current = entry?.head === run.head_sha;
  const refCurrent = ref.status === 200 && ref.sha === run.head_sha;
  if (entry && !current) return { safe: false, reason: "superseded-or-dequeued" };
  if (ref.status === 200 && !refCurrent) return { safe: false, reason: "superseded-or-dequeued" };
  if (!queue.pullRequestHeads.has(number)) {
    return proveDequeuedMergeGroup(api, run, pr);
  }
  if (!(current || refCurrent)) return { safe: false, reason: "superseded-or-dequeued" };
  if (!entry || !hex(pr.headSha) || entry.pullRequestHead !== pr.headSha) {
    return { safe: false, reason: "pr-head-changed" };
  }
  return { safe: true, kind: "current-merge-group" };
}
async function provePullRequestRecovery(api, run) {
  const associated = await api.listPullRequestsForCommit(run.head_sha);
  requireValue(Array.isArray(associated) && associated.length <= POLICY.maxPage, "PR_COMMIT_INVENTORY");
  const matches = [];
  for (const value of associated) {
    requireValue(positive(value?.number) && (value.headSha === null || hex(value.headSha))
      && ["OPEN", "CLOSED", "MERGED"].includes(value.state), "PR_COMMIT_INVENTORY");
    if (value.headSha === run.head_sha) matches.push(value);
  }
  if (matches.length !== 1) return { safe: false, reason: "pr-identity" };
  const pr = await api.getPullRequest(matches[0].number);
  if (!(pr.state === "OPEN" && pr.mergedAt === null && pr.headSha === run.head_sha)) {
    return { safe: false, reason: "pr-head-changed" };
  }
  return { safe: true, kind: "open-pull-request" };
}
async function proveRefHeadRecovery(api, run) {
  const ref = await api.getRef(run.head_branch);
  requireValue(ref && (ref.status === 200 || ref.status === 404), "REF_READ_NOT_PROVEN");
  if (ref.status === 404) return { safe: false, reason: "ref-deleted" };
  requireValue(ref.ref === "refs/heads/" + run.head_branch && hex(ref.sha), "REF_READ_NOT_PROVEN");
  if (ref.sha !== run.head_sha) return { safe: false, reason: "ref-head-changed" };
  return { safe: true, kind: "current-ref-head" };
}
async function proveRecoveryIdentity(api, run) {
  if (run.event === "merge_group") return proveMergeGroupRecovery(api, run);
  if (["push", "workflow_dispatch"].includes(run.event)) return proveRefHeadRecovery(api, run);
  return provePullRequestRecovery(api, run);
}
async function proveMasterWatchIdentity(api, run) {
  const master = await api.getRef(POLICY.base);
  requireValue(master.status === 200 && master.ref === "refs/heads/master" && hex(master.sha),
    "REF_READ_NOT_PROVEN");
  if (master.sha !== run.head_sha) return { safe: false, reason: "master-head-changed" };
  return { safe: true, kind: "current-master-head" };
}
async function proveWatchIdentity(api, run) {
  if (["push", "workflow_dispatch"].includes(run.event)) return proveMasterWatchIdentity(api, run);
  const proof = await proveRecoveryIdentity(api, run);
  // A still-running merge group that has already been ejected is obsolete,
  // not a current head. The recovery-only dequeued proof exists to repair a
  // completed acquisition-only run and must not upgrade this watchdog's
  // current-head evidence.
  if (proof.safe && proof.kind === "dequeued-merge-group") {
    return { safe: false, reason: "superseded-or-dequeued" };
  }
  return proof;
}

/**
 * Bounded detection for the distinct indefinite xcode acquisition state.
 * This watchdog is intentionally detection/journaling only. GitHub's public
 * Actions API has no job-scoped cancellation; the only cancellation mutation
 * targets the whole workflow run. Restoring that run with a full rerun would
 * re-execute successful jobs, while failed/specific-job reruns are already
 * proven malformed for the nested reusable xcode lanes that dominate this
 * incident. No automatic mutation can therefore satisfy the current-head and
 * successful-work preservation contract, so detection never calls cancel or
 * rerun and instead leaves an immutable proof in the durable artifact journal.
 */
export async function watchQueuedXcodeAcquisition({ payload, api, journal, now = () => Date.now() }) {
  const report = { mode: "observe", complete: false, actions: [], detected: 0,
    mutation: "disabled-no-safe-job-scoped-recovery" };
  const client = meteredApi(api);
  try {
    requireValue(repository(payload?.repository)
      && payload.repository.default_branch === POLICY.base, "EVENT_REPOSITORY");
    const repo = await client.getRepository();
    requireValue(repository(repo) && repo.default_branch === POLICY.base, "API_REPOSITORY");
    const workflow = await client.getWorkflow();
    requireValue(workflow.id === POLICY.workflowId && workflow.path === POLICY.workflowPath,
      "WORKFLOW_IDENTITY");
    const detail = await client.getConcurrencyGroup(POLICY.xcodeFleetConcurrencyGroup);
    if (detail === null) {
      report.complete = true; report.ignored = "xcode-fleet-inactive"; return report;
    }
    const summaries = fullConcurrencyGroups(await client.listConcurrencyGroups());
    const summary = summaries.find(group =>
      group.group_name.toLowerCase() === POLICY.xcodeFleetConcurrencyGroup);
    if (!summary) {
      // The detailed/listing views can straddle a lease release. That benign
      // race is not proof of an incident; an actually malformed complete page
      // has already failed closed inside fullConcurrencyGroups.
      report.complete = true; report.ignored = "fleet-state-changed"; return report;
    }
    const members = fullConcurrencyGroup(detail);
    const holders = members.filter(member => member.status === "in_progress");
    requireValue(holders.length <= POLICY.maxFleetHolders, "FLEET_HOLDER_LIMIT");
    if (holders.length === 0) {
      for (const member of members) {
        report.actions.push({ runId: member.run_id, jobId: member.job_id,
          name: member.job_name, outcome: "skipped", reason: "concurrency-pending" });
      }
      report.complete = true; report.ignored = "no-fleet-holder"; return report;
    }
    const nowMs = now();
    for (const member of members) {
      const action = { runId: member.run_id, jobId: member.job_id, name: member.job_name };
      report.actions.push(action);
      if (member.status === "pending") {
        action.outcome = "skipped"; action.reason = "concurrency-pending"; continue;
      }
      const job = await client.getJob(member.job_id);
      validateWatchJob(job);
      requireValue(job.run_id === member.run_id && job.name === member.job_name,
        "CONCURRENCY_JOB_IDENTITY");
      action.head = job.head_sha; action.attempt = job.run_attempt;
      const evaluation = evaluateQueuedAcquisition(job, summary.last_acquired_at, nowMs);
      action.evaluation = evaluation;
      if (!evaluation.eligible) {
        action.outcome = "skipped"; action.reason = evaluation.reason; continue;
      }
      const run = await client.getRun(job.run_id);
      requireValue(immutableWatchRun(run), "RUN_IDENTITY");
      requireValue(run.id === job.run_id && run.run_attempt === job.run_attempt
        && run.head_sha === job.head_sha && run.head_branch === job.head_branch,
        "RUN_JOB_IDENTITY");
      if (!active.has(run.status) || run.conclusion !== null) {
        action.outcome = "skipped"; action.reason = "run-not-active"; continue;
      }
      // The candidate is rare, so only now pay for the complete all-attempt
      // inventory. It independently reproves the holder row inside its run and
      // records the successful/active-work blast radius that currently makes
      // automatic whole-run cancellation unsafe.
      const inventory = await fullJobInventory(client, run.id);
      const inventoryJob = inventory.find(candidate => candidate.id === job.id);
      requireValue(inventoryJob, "WATCH_JOB_MISSING_FROM_INVENTORY");
      requireValue(sameWatchJobIdentity(job, inventoryJob), "WATCH_JOB_INVENTORY_MISMATCH");
      const inventoryEvaluation = evaluateQueuedAcquisition(inventoryJob,
        summary.last_acquired_at, nowMs);
      action.inventoryEvaluation = inventoryEvaluation;
      const latestJobs = inventory.filter(candidate => candidate.run_attempt === run.run_attempt);
      action.jobInventory = { totalCount: inventory.length,
        latestAttemptCount: latestJobs.length,
        activeCount: latestJobs.filter(candidate => active.has(candidate.status)).length,
        successfulCount: latestJobs.filter(candidate => candidate.conclusion === "success").length };
      if (!inventoryEvaluation.eligible) {
        action.outcome = "skipped"; action.reason = inventoryEvaluation.reason; continue;
      }
      const proof = await proveWatchIdentity(client, run);
      action.proof = proof;
      if (!proof.safe) {
        action.outcome = "skipped"; action.reason = proof.reason; continue;
      }
      // A second job read is the final freshness fence before evidence is
      // journaled. If GitHub acquired a runner or advanced steps meanwhile,
      // the row is slow-valid work and must not become an incident record.
      const currentJob = await client.getJob(job.id);
      requireValue(sameWatchJobIdentity(job, currentJob), "JOB_CHANGED");
      const currentEvaluation = evaluateQueuedAcquisition(currentJob,
        summary.last_acquired_at, nowMs);
      action.currentEvaluation = currentEvaluation;
      if (!currentEvaluation.eligible) {
        action.outcome = "skipped"; action.reason = currentEvaluation.reason; continue;
      }
      requireValue(typeof journal === "function", "DURABLE_JOURNAL_REQUIRED");
      await journal({ kind: "queued-acquisition-observed", runId: run.id,
        head: run.head_sha, attempt: run.run_attempt, jobId: job.id, name: job.name,
        waitMs: currentEvaluation.waitMs, acquisitionStartedAt: summary.last_acquired_at,
        jobStartedAt: job.started_at, event: run.event, proof: proof.kind,
        activeJobCount: action.jobInventory.activeCount,
        successfulJobCount: action.jobInventory.successfulCount });
      action.outcome = "detected";
      action.waitMs = currentEvaluation.waitMs;
      report.detected++;
    }
    report.complete = true;
    return report;
  } catch (error) {
    report.error = error instanceof ReaperError ? error.code : "API_READ_FAILED";
    if (error instanceof ReaperError && error.detail !== undefined) report.detail = error.detail;
    const failure = new ReaperError(report.error);
    failure.report = report;
    throw failure;
  }
}

async function reenqueuePullRequest(client, run, proof, evaluation, action, journal) {
  const identity = { runId: run.id, head: run.head_sha, attempt: run.run_attempt,
    prNumber: proof.prNumber, prHeadSha: proof.prHeadSha };
  await journal({ kind: "reenqueue-intent", ...identity,
    jobIds: evaluation.leaves.map(leaf => leaf.jobId),
    evidence: evaluation.leaves, proof: proof.kind });
  let requestError;
  try {
    await client.enqueuePullRequest(proof.prNodeId, proof.prHeadSha);
  } catch (error) {
    requestError = error;
  }
  const queue = fullQueue(await client.getQueue({ essential: true }));
  const observedHead = queue.pullRequestHeads.get(proof.prNumber) ?? null;
  await journal({ kind: "reenqueue-observed", ...identity, observedHead, requestAccepted: !requestError });
  if (observedHead === proof.prHeadSha) {
    action.outcome = "reenqueued";
    return true;
  }
  if (observedHead === null && (requestError?.code === "ENQUEUE_GRAPHQL_ERRORS"
    || [403, 409, 422].includes(requestError?.httpStatus))) {
    action.outcome = "deferred"; action.reason = "github-reenqueue-rejected";
    return false;
  }
  throw new ReaperError("REENQUEUE_OUTCOME_UNCONFIRMED");
}

/**
 * Bounded recovery for the narrow hosted xcode-27 acquisition cancellation.
 * It performs at most one rerun or enqueue POST for a completed CI run.
 * The rerun is deliberately the whole workflow: GitHub's failed-jobs-only
 * rerun materializes a nested reusable-workflow caller twice, one carried
 * row and one runnerless pending placeholder whose downstream jobs never
 * schedule. A full-run rerun starts one coherent attempt instead.
 */
export async function recoverAcquisitionCancellations({ payload, api, dryRun = true, journal }) {
  const report = { mode: dryRun ? "dry-run" : "apply", complete: false,
    actions: [], mutationConfirmed: 0 };
  const client = meteredApi(api);
  try {
    requireValue(repository(payload?.repository)
      && payload.repository.default_branch === POLICY.base, "EVENT_REPOSITORY");
    const trigger = payload.workflow_run;
    requireValue(immutableRecoveryRun(trigger), "TRIGGER_RUN");
    const action = { runId: trigger.id, head: trigger.head_sha, attempt: trigger.run_attempt };
    report.actions.push(action);
    if (trigger.status !== "completed") {
      report.complete = true; report.ignored = "run-not-completed"; return report;
    }
    if (!["failure", "cancelled"].includes(trigger.conclusion)) {
      report.complete = true; report.ignored = "non-recoverable-conclusion"; return report;
    }
    if (trigger.run_attempt >= POLICY.maxAutomaticRunAttempt) {
      action.outcome = "skipped"; action.reason = "attempt-cap";
      report.complete = true; return report;
    }
    const repo = await client.getRepository();
    requireValue(repository(repo) && repo.default_branch === POLICY.base, "API_REPOSITORY");
    const workflow = await client.getWorkflow();
    requireValue(workflow.id === POLICY.workflowId && workflow.path === POLICY.workflowPath,
      "WORKFLOW_IDENTITY");
    const run = await client.getRun(trigger.id);
    requireValue(sameRecoveryRun(trigger, run) && run.status === trigger.status
      && run.conclusion === trigger.conclusion && run.run_attempt === trigger.run_attempt, "RUN_CHANGED");
    const evaluation = await evaluateRecoveryJobs(client, await fullJobInventory(client, run.id), run.run_attempt);
    action.evaluation = evaluation;
    if (!evaluation.eligible) {
      action.outcome = "skipped"; action.reason = evaluation.reason;
      report.complete = true; return report;
    }
    const proof = await proveRecoveryIdentity(client, run);
    action.proof = proof;
    if (!proof.safe) {
      action.outcome = "skipped"; action.reason = proof.reason;
      report.complete = true; return report;
    }
    if (proof.kind === "dequeued-merge-group") {
      if (dryRun) {
        action.outcome = "would-reenqueue-pull-request";
      } else {
        requireValue(typeof journal === "function", "DURABLE_JOURNAL_REQUIRED");
        if (await reenqueuePullRequest(client, run, proof, evaluation, action, journal)) report.mutationConfirmed++;
      }
      report.complete = true; return report;
    }
    if (dryRun) {
      action.outcome = "would-rerun-workflow";
      report.complete = true; return report;
    }
    requireValue(typeof journal === "function", "DURABLE_JOURNAL_REQUIRED");
    await journal({ kind: "recovery-intent", runId: run.id, head: run.head_sha,
      attempt: run.run_attempt, jobIds: evaluation.leaves.map(leaf => leaf.jobId),
      evidence: evaluation.leaves, proof: proof.kind });
    let requestError;
    try {
      const status = await client.rerunWorkflow(run.id);
      requireValue(status === 201, "RERUN_NOT_ACCEPTED");
    } catch (error) {
      requestError = error;
    }
    const after = await client.getRun(run.id, { essential: true });
    requireValue(sameRecoveryRun(run, after), "RECONCILE_IDENTITY");
    action.observedStatus = after.status;
    action.observedConclusion = after.conclusion;
    action.observedAttempt = after.run_attempt;
    await journal({ kind: "recovery-observed", runId: run.id, head: run.head_sha,
      attempt: run.run_attempt, status: after.status, conclusion: after.conclusion,
      observedAttempt: after.run_attempt, requestAccepted: !requestError });
    if (requestError) {
      if ([403, 409, 422].includes(requestError.httpStatus) && after.status === "completed"
        && after.run_attempt === run.run_attempt) {
        action.outcome = "deferred"; action.reason = "github-rerun-rejected";
        report.complete = true; return report;
      }
      throw new ReaperError("RERUN_OUTCOME_UNCONFIRMED");
    }
    report.mutationConfirmed++;
    action.outcome = after.status !== "completed" || after.run_attempt !== run.run_attempt
      ? "rerun-started" : "rerun-requested";
    report.complete = true;
    return report;
  } catch (error) {
    report.error = error instanceof ReaperError ? error.code : "API_READ_FAILED";
    if (error instanceof ReaperError && error.detail !== undefined) report.detail = error.detail;
    const failure = new ReaperError(report.error);
    failure.report = report;
    throw failure;
  }
}

/**
 * Metadata only. The injected API is the only mutation boundary.
 * Complete first pages are required; pagination/unknown topology fail closed.
 * Fresh proof is repeated before each normal cancel, but GitHub has no atomic
 * expected-head lease on cancellation: the final-read/POST race remains.
 */
export async function reap({ eventName, payload, api, dryRun = true, journal, delay = sleep }) {
  const report = { mode: dryRun ? "dry-run" : "apply", complete: false,
    actions: [], cancelRequests: [], mutationConfirmed: 0, runPageRereads: 0 };
  const client = meteredApi(api);
  try {
    requireValue(repository(payload?.repository)
      && payload.repository.default_branch === POLICY.base, "EVENT_REPOSITORY");
    if (eventName === "workflow_run") {
      const trigger = payload.workflow_run;
      if (trigger?.event !== "merge_group") {
        report.complete = true; report.ignored = "unrelated-event"; return report;
      }
      requireValue(immutableRun(trigger), "TRIGGER_RUN");
    } else if (eventName === "delete") {
      if (payload.ref_type !== "branch" || !queueRef(payload.ref)) {
        report.complete = true; report.ignored = "unrelated-ref"; return report;
      }
    } else if (!["schedule", "workflow_dispatch"].includes(eventName)) {
      throw new ReaperError("UNSUPPORTED_EVENT");
    }
    const repo = await client.getRepository();
    requireValue(repository(repo) && repo.default_branch === POLICY.base, "API_REPOSITORY");
    const workflow = await client.getWorkflow();
    requireValue(workflow.id === POLICY.workflowId && workflow.path === POLICY.workflowPath,
      "WORKFLOW_IDENTITY");
    const collected = [];
    // No pagination is silently dropped. Overflow retains manual cleanup.
    for (const status of ACTIVE_RUN_STATUSES) {
      collected.push(...await fullRunPageRead(client, status, delay, report));
    }
    const candidates = new Map();
    for (const run of collected) {
      if (run.event !== "merge_group" || run.workflow_id !== POLICY.workflowId) continue;
      requireValue(immutableRun(run), "CANDIDATE_IDENTITY");
      if (!active.has(run.status)) continue;
      const prior = candidates.get(run.id);
      requireValue(!prior || sameRun(prior, run), "DUPLICATE_RUN_CHANGED");
      candidates.set(run.id, run);
    }
    requireValue(candidates.size <= POLICY.maxCandidates, "CANDIDATE_LIMIT");
    // Validate global queue visibility/completeness before the first mutation.
    fullQueue(await client.getQueue());
    const merged = new Set();
    let plannedCancellations = 0;
    const ordered = [...candidates.values()].sort((a, b) => cancellationPriority(a) - cancellationPriority(b) || a.id - b.id);
    for (const listed of ordered) {
      const action = { runId: listed.id, head: listed.head_sha, proofs: [] };
      report.actions.push(action);
      const number = Number(listed.head_branch.split("/")[2].split("-")[1]);
      if (merged.has(number)) { action.outcome = "skipped"; action.reason = "merged-production-validation"; continue; }
      if (plannedCancellations >= POLICY.maxCancellations) { action.outcome = "skipped"; action.reason = "per-run-cancellation-limit"; continue; }
      if (!dryRun && report.cancelRequests.length >= POLICY.maxCancellationPosts) { action.outcome = "skipped"; action.reason = "cancellation-post-limit"; continue; }
      if (client.requests + cancellationAttemptRequests > POLICY.maxRequests) { action.outcome = "skipped"; action.reason = "request-budget"; continue; }
      for (let fence = 0; fence < 2; fence++) {
        const proof = await freshProof(client, listed, merged);
        action.proofs.push(proof);
        if (!proof.safe) { action.outcome = "skipped"; action.reason = proof.reason; break; }
      }
      if (action.outcome === "skipped") continue;
      // Dry-run must model the same bounded cancellation work as apply.
      // Otherwise a backlog consumes the request budget after enough safe plans.
      if (dryRun) { plannedCancellations++; action.outcome = "would-cancel"; continue; }
      requireValue(typeof journal === "function", "DURABLE_JOURNAL_REQUIRED");
      await journal({ kind: "cancel-intent", runId: listed.id, head: listed.head_sha, ref: listed.head_branch, proofs: action.proofs });
      report.cancelRequests.push({ runId: listed.id, head: listed.head_sha });
      let requestError;
      try {
        const status = await client.cancelRun(listed.id);
        requireValue(status === 202 || status === 204, "CANCEL_NOT_ACCEPTED");
        action.outcome = "cancellation-requested";
      } catch (error) {
        requestError = error;
        action.outcome = "request-outcome-unknown";
      }
      // One reconciliation read, never another POST or a polling loop.
      const after = await client.getRun(listed.id, { essential: true });
      requireValue(sameRun(listed, after), "RECONCILE_IDENTITY");
      action.observedStatus = after.status;
      action.observedConclusion = after.conclusion;
      await journal({ kind: "cancel-observed", runId: listed.id, head: listed.head_sha, status: after.status, conclusion: after.conclusion, requestAccepted: !requestError });
      let confirmedAdmissionRejection = false;
      if (after.status === "completed" && after.conclusion === "cancelled") {
        action.outcome = "cancelled"; report.mutationConfirmed++;
      } else if (after.status === "completed" && completedWithoutCancellation.has(after.conclusion)) {
        // The run can finish between the final proof and the normal cancel POST.
        // Its exact immutable identity is already checked; no cancellation is credited.
        action.outcome = "completed-without-cancellation";
      } else if (requestError?.httpStatus === 409 && after.status !== "completed") {
        // GitHub rejects cancellation while a pending run has not been admitted
        // to its scheduler. That proven non-mutation does not consume a
        // cancellation slot; the separate POST bound still ends the pass.
        action.outcome = "deferred"; action.reason = "github-run-not-cancellable";
        confirmedAdmissionRejection = true;
      } else if (requestError) {
        throw new ReaperError("CANCEL_OUTCOME_UNCONFIRMED");
      }
      // Accepted and uncertain POSTs can mutate and therefore consume the
      // two-cancellation blast-radius budget even when the run finished first.
      if (!confirmedAdmissionRejection) plannedCancellations++;
    }
    report.complete = true;
    return report;
  } catch (error) {
    report.error = error instanceof ReaperError ? error.code : "API_READ_FAILED";
    if (error instanceof ReaperError && error.detail !== undefined) report.detail = error.detail;
    const failure = new ReaperError(report.error);
    failure.report = report;
    throw failure;
  }
}

export class GitHubApi {
  constructor(token, fetcher = fetch, delay = sleep) {
    requireValue(typeof token === "string" && token.length > 0, "TOKEN_MISSING");
    this.token = token; this.fetcher = fetcher; this.delay = delay; this.requests = 0;
  }
  // `essential` reserves the post-mutation reconcile read: retries could
  // otherwise spend the last budget slot before the cancel POST lands.
  // GETs retry a transient 5xx by default; a POST opts in with `idempotent`.
  async request(path, { method = "GET", data, missing = false, idempotent = false, essential = false } = {}) {
    requireValue(path === "/repos/" + POLICY.repository || path.startsWith("/repos/" + POLICY.repository + "/") || path === "/graphql",
      "API_PATH");
    const url = new URL(path, "https://api.github.com");
    requireValue(url.origin === "https://api.github.com", "API_ORIGIN");
    requireValue(!url.hash && (url.pathname === "/repos/" + POLICY.repository || url.pathname.startsWith("/repos/" + POLICY.repository + "/")
      || url.pathname === "/graphql"), "API_PATH");
    const retriable = method === "GET" || idempotent;
    for (let attempt = 1; ; attempt++) {
      this.requests++;
      // An essential read reserves at most maxCancellations extra requests,
      // so retries on it can never grow the total past that bound either.
      requireValue(this.requests <= POLICY.maxRequests
        + (essential ? POLICY.maxCancellations : 0), "REQUEST_BUDGET_EXHAUSTED");
      const response = await this.fetcher(url, {
        method, redirect: "error", signal: AbortSignal.timeout(POLICY.requestTimeoutMs),
        headers: { Authorization: "Bearer " + this.token, Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" },
        body: data === undefined ? undefined : stableStringify(data),
      });
      // A transient 5xx is retried within the same request budget, never
      // suppressed: after the last attempt the HTTP_<status> error stands.
      if (retriable && response.status >= 500 && attempt < POLICY.maxAttempts) {
        await response.body?.cancel();
        await this.delay(POLICY.retryDelayMs);
        continue;
      }
      if (missing && response.status === 404) {
        await response.body?.cancel();
        return { status: 404 };
      }
      if (!(response.status === 200 || (method === "POST"
        && [201, 202, 204].includes(response.status)))) throw httpError(response.status);
      return await this.body(response);
    }
  }
  async body(response) {
    const length = Number(response.headers.get("content-length"));
    requireValue(!Number.isFinite(length) || length <= POLICY.maxBodyBytes, "BODY_LIMIT");
    const reader = response.body?.getReader(), parts = [];
    let size = 0;
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > POLICY.maxBodyBytes) { await reader.cancel(); throw new ReaperError("BODY_LIMIT"); }
        parts.push(value);
      }
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) { bytes.set(part, offset); offset += part.length; }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const link = response.headers.get("link");
    return { status: response.status, data: text ? JSON.parse(text) : null,
      hasNextPage: typeof link === "string" && /rel="next"/.test(link) };
  }
  async cancel(id) {
    return this.request("/repos/" + POLICY.repository + "/actions/runs/" + id + "/cancel",
      { method: "POST" });
  }
  async getRepository() { return (await this.request("/repos/" + POLICY.repository)).data; }
  async getWorkflow() {
    return (await this.request("/repos/" + POLICY.repository + "/actions/workflows/ci.yml")).data;
  }
  async listRuns(status) {
    requireValue(active.has(status), "RUN_STATUS");
    const r = await this.request("/repos/" + POLICY.repository + "/actions/workflows/"
      + POLICY.workflowId + "/runs?event=merge_group&status=" + status + "&per_page=100&page=1");
    return { ...r.data, hasNextPage: r.hasNextPage };
  }
  async listMergeGroupRunsSince(sinceIso) {
    requireValue(isoTimestamp(sinceIso), "RUN_HISTORY_SINCE");
    const r = await this.request("/repos/" + POLICY.repository + "/actions/workflows/" + POLICY.workflowId
      + "/runs?event=merge_group&created=%3E%3D" + encodeURIComponent(sinceIso) + "&per_page=100&page=1");
    const runs = fullRunPage({ ...r.data, hasNextPage: r.hasNextPage });
    requireValue(runs.every(run => positive(run?.id) && run.event === "merge_group"
      && run.workflow_id === POLICY.workflowId && typeof run.head_branch === "string"), "RUN_HISTORY");
    return runs;
  }
  async getRun(id, { essential = false } = {}) {
    requireValue(positive(id), "RUN_ID");
    return (await this.request("/repos/" + POLICY.repository + "/actions/runs/" + id,
      { essential })).data;
  }
  async getRef(branch) {
    // Dispatch and push recovery read the head of ordinary branches. Git
    // branch names cannot contain dot-dot or control characters, and the
    // request layer rejects path traversal independently, so a conservative
    // printable ref pattern is sufficient widening beyond master/queue refs.
    requireValue(branch === POLICY.base || queueRef(branch)
      || (/^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/.test(branch) && !branch.includes("..")),
    "REF_INPUT");
    const r = await this.request("/repos/" + POLICY.repository + "/git/ref/heads/" + branch,
      { missing: true });
    return r.status === 404 ? { status: 404 }
      : { status: r.status, ref: r.data.ref, sha: r.data.object?.sha };
  }
  async getPullRequest(number) {
    requireValue(positive(number), "PR_NUMBER");
    const response = (await this.request("/repos/" + POLICY.repository + "/pulls/" + number)).data;
    const pull = normalizePull(response);
    requireValue(pull.number === number, "PR_RESPONSE");
    return pull;
  }
  async listPullRequestsForCommit(sha) {
    requireValue(hex(sha), "COMMIT_SHA");
    const r = await this.request("/repos/" + POLICY.repository + "/commits/" + sha + "/pulls?per_page=100&page=1");
    requireValue(Array.isArray(r.data) && !r.hasNextPage && r.data.length <= POLICY.maxPage, "PR_COMMIT_INVENTORY");
    return r.data.map(normalizePull);
  }
  async listJobs(runId, page = 1) {
    requireValue(positive(runId) && positive(page) && page <= POLICY.maxJobPages, "JOB_PAGE_INPUT");
    const r = await this.request("/repos/" + POLICY.repository + "/actions/runs/" + runId
      + "/jobs?filter=all&per_page=100&page=" + page);
    return { ...r.data, hasNextPage: r.hasNextPage };
  }
  async getJob(jobId) {
    requireValue(positive(jobId), "JOB_ID");
    return (await this.request("/repos/" + POLICY.repository + "/actions/jobs/" + jobId)).data;
  }
  async listConcurrencyGroups() {
    const r = await this.request("/repos/" + POLICY.repository
      + "/actions/concurrency_groups?per_page=100");
    return { ...r.data, hasNextPage: r.hasNextPage };
  }
  async getConcurrencyGroup(name) {
    requireValue(name === POLICY.xcodeFleetConcurrencyGroup, "CONCURRENCY_GROUP_INPUT");
    const r = await this.request("/repos/" + POLICY.repository + "/actions/concurrency_groups/"
      + encodeURIComponent(name), { missing: true });
    return r.status === 404 ? null : r.data;
  }
  async getCheckRunAnnotations(checkRunIdValue) {
    requireValue(positive(checkRunIdValue), "CHECK_RUN_ID");
    const r = await this.request("/repos/" + POLICY.repository + "/check-runs/" + checkRunIdValue
      + "/annotations?per_page=100&page=1");
    requireValue(Array.isArray(r.data) && !r.hasNextPage, "ANNOTATION_INVENTORY");
    return r.data;
  }
  async rerunWorkflow(runId) {
    requireValue(positive(runId), "RUN_ID");
    return (await this.request("/repos/" + POLICY.repository + "/actions/runs/" + runId
      + "/rerun", { method: "POST" })).status;
  }
  async getPullRequestTimeline(number) {
    requireValue(positive(number), "PR_NUMBER");
    const query = 'query($number: Int!) { repository(owner:"bible-on-site",name:"bible-on-site") { pullRequest(number:$number) { id number state isDraft headRefOid createdAt timelineItems(last:100,itemTypes:[ADDED_TO_MERGE_QUEUE_EVENT,REMOVED_FROM_MERGE_QUEUE_EVENT,HEAD_REF_FORCE_PUSHED_EVENT,PULL_REQUEST_COMMIT]) { pageInfo { hasPreviousPage } nodes { __typename ... on AddedToMergeQueueEvent { createdAt } ... on RemovedFromMergeQueueEvent { createdAt reason } ... on HeadRefForcePushedEvent { createdAt afterCommit { oid } } ... on PullRequestCommit { commit { oid committedDate } } } } } } }';
    const r = await this.request("/graphql", { method: "POST", data: { query, variables: { number } }, idempotent: true });
    const pull = r.data?.data?.repository?.pullRequest;
    requireValue(!r.data?.errors && pull, "PR_TIMELINE");
    const page = pull.timelineItems;
    requireValue(page?.pageInfo?.hasPreviousPage === false && Array.isArray(page.nodes)
      && page.nodes.length <= POLICY.maxPage, "INCOMPLETE_PR_TIMELINE");
    return pull;
  }
  async enqueuePullRequest(pullRequestId, expectedHeadOid) {
    requireValue(typeof pullRequestId === "string" && pullRequestId.length > 0 && hex(expectedHeadOid), "ENQUEUE_INPUT");
    const query = 'mutation($pullRequestId: ID!, $expectedHeadOid: GitObjectID!) { enqueuePullRequest(input: { pullRequestId: $pullRequestId, expectedHeadOid: $expectedHeadOid }) { mergeQueueEntry { id state position } } }';
    const r = await this.request("/graphql", { method: "POST", data: { query, variables: { pullRequestId, expectedHeadOid } } });
    requireValue(!r.data?.errors, "ENQUEUE_GRAPHQL_ERRORS");
    requireValue(typeof r.data?.data?.enqueuePullRequest?.mergeQueueEntry?.id === "string", "ENQUEUE_NOT_ACCEPTED");
  }
  async getQueue({ essential = false } = {}) {
    const query = 'query { repository(owner:"bible-on-site",name:"bible-on-site") { databaseId nameWithOwner defaultBranchRef { target { oid } } mergeQueue(branch:"master") { entries(first:100) { totalCount pageInfo { hasNextPage } nodes { position state headCommit { oid } baseCommit { oid } pullRequest { number headRefOid } } } } } }';
    const r = await this.request("/graphql", { method: "POST", data: { query }, idempotent: true, essential });
    requireValue(!r.data.errors && r.data.data, "GRAPHQL_ERRORS");
    return r.data.data;
  }
  async cancelRun(id) {
    requireValue(positive(id), "RUN_ID");
    return (await this.cancel(id)).status;
  }
}

function journalEvidence(entry, jobId) {
  const annotated = entry?.proof === "annotation" && entry.annotation === ACQUISITION_ANNOTATION
    && (entry.waitMs === null || (Number.isSafeInteger(entry.waitMs) && entry.waitMs >= 0));
  const structural = entry?.proof === "structural-reusable-xcode" && entry.annotation === null
    && reusableXcodeJobName(entry.name)
    && Number.isSafeInteger(entry.waitMs) && entry.waitMs >= POLICY.minInferredAcquisitionWaitMs
    && entry.waitMs <= POLICY.maxInferredAcquisitionWaitMs;
  return entry?.jobId === jobId && typeof entry.name === "string" && entry.name.length > 0
    && (annotated || structural);
}
export function durableJournal(path) {
  return async value => {
    const allowed = new Set(["cancel-intent", "cancel-observed", "recovery-intent", "recovery-observed",
      "reenqueue-intent", "reenqueue-observed", "queued-acquisition-observed"]);
    requireValue(allowed.has(value.kind) && positive(value.runId) && hex(value.head), "JOURNAL_SCHEMA");
    if (value.kind === "queued-acquisition-observed") {
      requireValue(positive(value.attempt) && positive(value.jobId)
        && typeof value.name === "string" && value.name.length > 0
        && Number.isSafeInteger(value.waitMs) && value.waitMs >= POLICY.minQueuedAcquisitionEvidenceMs
        && isoTimestamp(value.acquisitionStartedAt) && isoTimestamp(value.jobStartedAt)
        && Number.isSafeInteger(value.activeJobCount) && value.activeJobCount >= 0
        && Number.isSafeInteger(value.successfulJobCount) && value.successfulJobCount >= 0
        && ["merge_group", "pull_request", "push", "workflow_dispatch"].includes(value.event)
        && ["current-master-head", "current-merge-group", "open-pull-request",
          "merged-production-validation"].includes(value.proof), "JOURNAL_SCHEMA");
    }
    if (value.kind === "recovery-intent" || value.kind === "reenqueue-intent") {
      requireValue(positive(value.attempt) && Array.isArray(value.jobIds) && value.jobIds.length > 0
        && value.jobIds.every(positive) && Array.isArray(value.evidence)
        && value.evidence.length === value.jobIds.length
        && value.evidence.every((entry, index) => journalEvidence(entry, value.jobIds[index]))
        && typeof value.proof === "string", "JOURNAL_SCHEMA");
    }
    if (value.kind === "recovery-observed") {
      requireValue(positive(value.attempt) && positive(value.observedAttempt)
        && typeof value.status === "string" && typeof value.requestAccepted === "boolean", "JOURNAL_SCHEMA");
    }
    if (value.kind === "reenqueue-intent" || value.kind === "reenqueue-observed") {
      requireValue(positive(value.attempt) && positive(value.prNumber) && hex(value.prHeadSha), "JOURNAL_SCHEMA");
    }
    if (value.kind === "reenqueue-observed") {
      requireValue((value.observedHead === null || hex(value.observedHead))
        && typeof value.requestAccepted === "boolean", "JOURNAL_SCHEMA");
    }
    await mkdir(dirname(path), { recursive: true });
    const handle = await open(path, "a", 0o600);
    try { await handle.writeFile(stableStringify(value) + "\n"); await handle.sync(); }
    finally { await handle.close(); }
  };
}

async function main() {
  const args = process.argv.slice(2);
  requireValue(args.length === 1 && ["--dry-run", "--apply"].includes(args[0]), "MODE_REQUIRED");
  requireValue(process.env.GITHUB_REPOSITORY === POLICY.repository
    && process.env.GITHUB_REF === "refs/heads/master" && hex(process.env.GITHUB_SHA),
  "TRUSTED_DEFAULT_CONTEXT");
  const path = process.env.GITHUB_EVENT_PATH;
  requireValue(path && (await stat(path)).size <= POLICY.maxBodyBytes, "EVENT_FILE_LIMIT");
  const payload = JSON.parse(await readFile(path, "utf8"));
  let report, failed = false;
  try {
    const recovery = process.env.GITHUB_EVENT_NAME === "workflow_run"
      && (payload.action === "completed" || payload.workflow_run?.status === "completed")
      && ["merge_group", "pull_request", "push", "workflow_dispatch"].includes(payload.workflow_run?.event);
    const watchdog = ["schedule", "workflow_dispatch"].includes(process.env.GITHUB_EVENT_NAME);
    const client = new GitHubApi(process.env.GITHUB_TOKEN);
    const journal = durableJournal(".artifacts/obsolete-merge-groups/actions.jsonl");
    const forced = process.env.REAPER_OPERATION;
    requireValue(forced === undefined || ["reap", "watch", "recover"].includes(forced),
      "OPERATION_OVERRIDE");
    const sweep = forced === "watch" || (!forced && watchdog);
    const recoverOp = forced === "recover" || (!forced && !watchdog && recovery);
    const operation = sweep ? watchQueuedXcodeAcquisition({ payload, api: client, journal })
      : recoverOp ? recoverAcquisitionCancellations({ payload,
        api: client, dryRun: args[0] === "--dry-run", journal })
      : reap({ eventName: process.env.GITHUB_EVENT_NAME, payload,
        api: client, dryRun: args[0] === "--dry-run", journal });
    report = await operation;
  } catch (error) { report = error.report ?? { complete: false, error: "CONTROL_FAILED" }; failed = true; }
  const evidence = ".artifacts/obsolete-merge-groups/proof.json";
  await mkdir(dirname(evidence), { recursive: true });
  await writeFile(evidence, stableStringify(report) + "\n");
  console.log(stableStringify(report));
  if (failed) process.exitCode = 1;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();

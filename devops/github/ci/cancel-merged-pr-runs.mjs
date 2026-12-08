import { execFile } from "node:child_process";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { POLICY, queueRef, fullQueue, durableJournal } from "./reap-obsolete-merge-groups.mjs";

// Every non-terminal provider state stays in scope: waiting/pending runs can
// belong to non-CI workflows whose later starts do not retrigger this pass.
const statuses = ["queued", "in_progress", "pending", "waiting"];
const events = ["pull_request", "merge_group", "dynamic"];
const requestBatchSize = 4;
const maxPaginationPages = 10;
const sha = value => typeof value === "string" && /^[a-f0-9]{40}$/.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
function requireValue(value, message) { if (!value) throw new Error(message); }
function ownRepository(value) { return value?.id === POLICY.repositoryId && value.full_name === POLICY.repository; }

function identity(run) {
  requireValue(positive(run?.id) && positive(run.workflow_id) && ownRepository(run.repository)
    && positive(run.head_repository?.id) && sha(run.head_sha)
    && typeof run.head_branch === "string", "Invalid run identity");
  return run;
}
function sameRun(left, right) {
  identity(left);
  identity(right);
  return left.id === right.id && left.workflow_id === right.workflow_id && left.event === right.event
    && left.head_sha === right.head_sha && left.head_branch === right.head_branch
    && left.head_repository.id === right.head_repository.id;
}

function associatedNumbers(associations) {
  return [...new Set(associations.filter(pr => positive(pr.number)
    && pr.base?.repo?.id === POLICY.repositoryId).map(pr => pr.number))].sort((a, b) => a - b);
}

function pullNumberReader(api) {
  const commitAssociations = new Map();
  return async run => {
    if (run.event === "merge_group") {
      return queueRef(run.head_branch) ? [Number(run.head_branch.split("/")[2].split("-")[1])] : [];
    }
    if (run.event === "dynamic") {
      const match = /^refs\/pull\/([1-9][0-9]*)\/(head|merge)$/.exec(run.head_branch);
      return match && positive(Number(match[1])) ? [Number(match[1])] : [];
    }
    // collectRuns has already narrowed the inventory to the validation events above.
    const linked = Array.isArray(run.pull_requests) ? run.pull_requests : [];
    if (linked.length) return associatedNumbers(linked);
    // GitHub clears a workflow run's pull_requests array when its PR merges.
    // Its commit-to-PR API retains that association, including older PR heads.
    // The immutable head/branch identity makes the lookup safe to reuse across
    // the pre-cancellation fence and the fresh inventory read for this pass.
    const key = `${run.head_repository.id}:${run.head_sha}:${run.head_branch}`;
    if (!commitAssociations.has(key)) {
      commitAssociations.set(key, (await api.getCommitPullRequests(run.head_sha)).filter(pr =>
        pr.head?.ref === run.head_branch && pr.head.repo?.id === run.head_repository.id));
    }
    return associatedNumbers(commitAssociations.get(key));
  };
}

function protectedHeads(response) {
  const repo = response?.data?.repository;
  requireValue(!response.errors && repo?.databaseId === POLICY.repositoryId
    && sha(repo.defaultBranchRef?.target?.oid), "Incomplete queue visibility");
  const queue = fullQueue(response.data);
  return new Set([repo.defaultBranchRef.target.oid, ...queue.heads, ...queue.bases]);
}

async function collectRuns(api) {
  const runs = new Map();
  const inventories = await Promise.allSettled(statuses.map(status => api.listRuns(status)));
  for (const inventory of inventories) {
    if (inventory.status === "rejected") throw inventory.reason;
    for (const run of inventory.value) {
      if (!events.includes(run.event)) continue;
      const key = identity(run);
      requireValue(!runs.has(run.id) || sameRun(runs.get(run.id), key), "Run changed while listing");
      runs.set(run.id, run);
    }
  }
  return runs;
}

async function rereadCandidates(candidates, api) {
  // A direct reread is cheaper for a small set. Past parity with a fresh
  // status inventory, one bulk inventory replaces an unbounded serial fanout.
  if (candidates.length <= statuses.length) {
    return new Map(await Promise.all(candidates.map(async candidate =>
      [candidate.listed.id, await api.getRun(candidate.listed.id)])));
  }
  return collectRuns(api);
}

async function mapBatched(values, size, callback) {
  const results = new Array(values.length);
  for (let start = 0; start < values.length; start += size) {
    const batch = await Promise.all(values.slice(start, start + size)
      .map((value, offset) => callback(value, start + offset)));
    for (const [offset, result] of batch.entries()) results[start + offset] = result;
  }
  return results;
}

async function cancellationOutcome({ api, current, action }) {
  const outcome = { action };
  try { await api.cancelRun(current.id); }
  catch (error) { outcome.requestError = error; }
  // Reconcile an uncertain POST once. Never retry a cancellation or force it.
  try {
    const after = await api.getRun(current.id);
    requireValue(sameRun(after, current), "Reconciliation identity changed");
    action.status = after.status;
    action.conclusion = after.conclusion;
    const deferred = outcome.requestError?.httpStatus === 409 && after.status !== "completed";
    action.outcome = after.status === "completed" ? "completed"
      : deferred ? "deferred" : outcome.requestError ? "request-failed" : "cancellation-requested";
    if (deferred) action.reason = "github-run-not-cancellable";
    if (outcome.requestError) action.httpStatus = outcome.requestError.httpStatus ?? null;
    outcome.after = after;
  } catch (error) {
    outcome.error = error;
  }
  return outcome;
}

/** Only metadata is inspected. Never execute a PR checkout or its artifacts. */
export async function cancelMergedRuns({ api, journal, dryRun = true }) {
  const report = { dryRun, actions: [] };
  const runs = await collectRuns(api);
  // Confirm visibility before the first mutation, including an empty candidate set.
  protectedHeads(await api.getQueue());
  const merged = new Map();
  async function isMerged(number) {
    if (merged.has(number)) return merged.get(number);
    const pr = await api.getPullRequest(number);
    requireValue(pr.number === number && ownRepository(pr.base?.repo)
      && ["open", "closed"].includes(pr.state), "Invalid PR identity");
    const result = pr.state === "closed" && pr.merged === true && typeof pr.merged_at === "string";
    // A merge cannot be undone; an OPEN result is never cached across runs.
    if (result) merged.set(number, true);
    return result;
  }
  const pullNumbers = pullNumberReader(api);
  const activeRuns = [...runs.values()].filter(run => statuses.includes(run.status));
  // Association and PR-state reads dominate a validation burst. Bound their
  // overlap instead of serializing every independent row behind one slow read.
  const evaluated = await mapBatched(activeRuns, requestBatchSize, async listed => {
    const numbers = await pullNumbers(listed);
    if (!numbers.length) return null;
    for (const number of numbers) if (!(await isMerged(number))) return null;
    return { listed, numbers };
  });
  const candidates = evaluated.filter(Boolean);
  if (!candidates.length) return report;
  candidates.sort((left, right) => left.listed.id - right.listed.id);

  const currentRuns = await rereadCandidates(candidates, api);
  const currentCandidates = [];
  for (const candidate of candidates) {
    const current = currentRuns.get(candidate.listed.id);
    if (!current) continue;
    requireValue(sameRun(current, candidate.listed), "Run identity changed");
    const currentNumbers = await pullNumbers(current);
    requireValue(currentNumbers.length === candidate.numbers.length
      && currentNumbers.every((number, index) => number === candidate.numbers[index]), "Run PR identity changed");
    if (statuses.includes(current.status)) currentCandidates.push({ current, numbers: candidate.numbers });
  }

  for (let start = 0; start < currentCandidates.length; start += requestBatchSize) {
    // One fresh queue fence protects a small batch whose POSTs then overlap.
    // This keeps the proof-to-mutation window short without one queue read
    // and one cancellation pipeline per candidate.
    const protectedNow = protectedHeads(await api.getQueue());
    const batch = [];
    for (const { current, numbers } of currentCandidates.slice(start, start + requestBatchSize)) {
      // A queue commit can still be a base of another live group after its PR merges.
      if (protectedNow.has(current.head_sha)) continue;
      const action = { runId: current.id, head: current.head_sha, event: current.event, pullRequests: numbers };
      report.actions.push(action);
      if (dryRun) { action.outcome = "would-cancel"; continue; }
      batch.push({ current, action });
    }
    if (dryRun || !batch.length) continue;
    requireValue(typeof journal === "function", "Durable journal required");
    for (const { action } of batch) await journal({ kind: "cancel-intent", ...action });
    const outcomes = await Promise.all(batch.map(input => cancellationOutcome({ api, ...input })));
    let failure;
    for (const outcome of outcomes) {
      if (outcome.error) {
        failure ??= outcome.error;
        continue;
      }
      try {
        await journal({ kind: "cancel-observed", ...outcome.action, requestAccepted: !outcome.requestError });
      } catch (error) {
        failure ??= error;
      }
      if (outcome.requestError && outcome.after.status !== "completed" && outcome.action.outcome !== "deferred") {
        failure ??= outcome.requestError;
      }
    }
    if (failure) throw failure;
  }
  return report;
}

function parseResponse(text, includeHeaders) {
  if (!includeHeaders) return { data: text.trim() ? JSON.parse(text) : null };
  const boundary = ["\r\n\r\n", "\r\n\n", "\n\r\n", "\n\n"].map(separator =>
    ({ index: text.indexOf(separator), length: separator.length }))
    .filter(candidate => candidate.index >= 0)
    .sort((left, right) => left.index - right.index)[0];
  requireValue(boundary, "Invalid GitHub CLI response");
  const headers = text.slice(0, boundary.index);
  const body = text.slice(boundary.index + boundary.length).trim();
  const link = headers.split("\n").map(line => line.endsWith("\r") ? line.slice(0, -1) : line)
    .find(line => line.toLowerCase().startsWith("link:"));
  return { data: body ? JSON.parse(body) : null, hasNextPage: link?.includes('rel="next"') === true };
}

function transientCliFailure(error, status) {
  if (status !== null) return status >= 500;
  const detail = [error?.message, typeof error?.stderr === "string" ? error.stderr : ""].join("\n").toLowerCase();
  return error?.code === "ETIMEDOUT" || ["econnreset", "econnrefused", "etimedout", "eai_again",
    "enetunreach", "ehostunreach", "socket hang up", "i/o timeout", "tls handshake timeout", "unexpected eof"]
    .some(token => detail.includes(token));
}

const execFileAsync = promisify(execFile);
async function executeProcess(command, args, options) {
  try {
    return (await execFileAsync(command, args, options)).stdout;
  } catch (error) {
    if (error.code === null && error.signal === "SIGTERM") error.code = "ETIMEDOUT";
    throw error;
  }
}

function delay(ms) {
  return new Promise(resolvePromise => setTimeout(resolvePromise, ms));
}

export class GitHubCliApi {
  constructor(execute = executeProcess, delayMs = delay) { this.execute = execute; this.delay = delayMs; }
  async request(endpoint, { data, method, includeHeaders = false } = {}) {
    const args = ["api", endpoint];
    if (includeHeaders) args.push("--include");
    if (method) args.push("--method", method);
    if (data) {
      requireValue(endpoint === "graphql" && typeof data.query === "string", "Unsupported GitHub CLI input");
      args.push("-f", `query=${data.query}`);
    }
    // GETs are replayable. The queue GraphQL read reaches this path without an
    // explicit method, while the cancellation POST names POST and is never
    // replayed; its reconciliation read covers an uncertain outcome.
    const retriable = !method;
    for (let attempt = 1; ; attempt++) {
      let text;
      try {
        text = await this.execute("gh", args, { encoding: "utf8", timeout: POLICY.requestTimeoutMs,
          maxBuffer: 16 * 1024 * 1024 });
      } catch (error) {
        const failure = new Error("GitHub API request failed", { cause: error });
        failure.httpStatus = httpStatus(error);
        if (retriable && attempt < POLICY.maxAttempts && transientCliFailure(error, failure.httpStatus)) {
          await this.delay(POLICY.retryDelayMs);
          continue;
        }
        throw failure;
      }
      const parsed = parseResponse(text, includeHeaders);
      return includeHeaders ? parsed : parsed.data;
    }
  }
  async runPage(status, event, page) {
    const eventFilter = event ? `&event=${event}` : "";
    const pageResult = await this.request(
      `repos/${POLICY.repository}/actions/runs?status=${status}${eventFilter}&per_page=100&page=${page}`,
      { includeHeaders: true });
    const result = pageResult?.data;
    requireValue(result && Array.isArray(result.workflow_runs) && Number.isSafeInteger(result.total_count)
      && result.total_count >= 0, "Invalid run page");
    // Active status filters are mutable, so total_count is not a snapshot of
    // the rows collected across pages. Keep only the provider cap explicit.
    requireValue(result.total_count <= 1000, "Run inventory exceeds GitHub search limit");
    return { ...result, hasNextPage: pageResult.hasNextPage };
  }
  async readRunPages(status, event, first) {
    const runs = [...first.workflow_runs];
    for (let page = 2, next = first.hasNextPage; next; page++) {
      requireValue(page <= maxPaginationPages, "Run inventory exceeds GitHub search limit");
      const result = await this.runPage(status, event, page);
      runs.push(...result.workflow_runs);
      next = result.hasNextPage;
    }
    return runs;
  }
  async listScopedRuns(status, event) {
    return this.readRunPages(status, event, await this.runPage(status, event, 1));
  }
  async listRuns(status) {
    requireValue(statuses.includes(status), "Invalid run filter");
    const first = await this.runPage(status, null, 1);
    // A complete broad inventory is the cheapest quiet-pass scan. Once it
    // paginates, workflow_run rows from this maintenance workflow can crowd out
    // validation rows. Switch to exact validation-event scopes only when the
    // first page's noise ratio makes their estimated worst-case page count cheaper.
    const irrelevant = first.workflow_runs.filter(run => !events.includes(run.event)).length;
    if (!first.hasNextPage || !irrelevant) return this.readRunPages(status, null, first);
    const relevantRatio = 1 - irrelevant / first.workflow_runs.length;
    const relevantEstimate = Math.ceil(first.total_count * relevantRatio);
    const broadPages = Math.ceil(first.total_count / 100);
    const scopedUpperBound = 1 + events.length + Math.ceil(relevantEstimate / 100);
    if (scopedUpperBound >= broadPages) return this.readRunPages(status, null, first);
    const scoped = await Promise.all(events.map(event => this.listScopedRuns(status, event)));
    return scoped.flat();
  }
  async getRun(id) { return this.request(`repos/${POLICY.repository}/actions/runs/${id}`); }
  async getPullRequest(number) { return this.request(`repos/${POLICY.repository}/pulls/${number}`); }
  async getCommitPullRequests(head) {
    requireValue(sha(head), "Invalid commit identity");
    const pulls = [];
    for (let page = 1; page <= maxPaginationPages; page++) {
      const result = await this.request(`repos/${POLICY.repository}/commits/${head}/pulls?per_page=100&page=${page}`,
        { includeHeaders: true });
      requireValue(result && Array.isArray(result.data), "Invalid commit PR page");
      pulls.push(...result.data);
      if (!result.hasNextPage) return pulls;
    }
    throw new Error("Commit PR inventory exceeds pagination limit");
  }
  async cancelRun(id) { await this.request(`repos/${POLICY.repository}/actions/runs/${id}/cancel`, { method: "POST" }); }
  async getQueue() {
    return this.request("graphql", { data: { query: 'query { repository(owner:"bible-on-site",name:"bible-on-site") { databaseId nameWithOwner defaultBranchRef { target { oid } } mergeQueue(branch:"master") { entries(first:100) { totalCount pageInfo { hasNextPage } nodes { position state headCommit { oid } baseCommit { oid } pullRequest { number headRefOid } } } } } }' } });
  }
}

function httpStatus(error) {
  if (typeof error?.stdout !== "string") return null;
  try {
    const raw = JSON.parse(error.stdout)?.status;
    if (typeof raw !== "number" && typeof raw !== "string") return null;
    const status = Number(raw);
    return Number.isInteger(status) && status >= 400 && status < 600
      && String(status) === String(raw) ? status : null;
  } catch {
    const statusLine = /^HTTP\/\S+\s+(\d{3})\b/m.exec(error.stdout);
    if (!statusLine) return null;
    const status = Number(statusLine[1]);
    return status >= 400 && status < 600 ? status : null;
  }
}

export async function main({ env = process.env, args = process.argv.slice(2), api = new GitHubCliApi(),
  directory = ".artifacts/obsolete-merge-groups" } = {}) {
  requireValue(env.GITHUB_REPOSITORY === POLICY.repository && env.GITHUB_REF === "refs/heads/master"
    && sha(env.GITHUB_SHA), "Trusted default-branch context required");
  const payload = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, "utf8"));
  const event = env.GITHUB_EVENT_NAME;
  requireValue(ownRepository(payload.repository) && ((event === "pull_request_target" && payload.action === "closed")
    || (event === "workflow_run" && events.includes(payload.workflow_run?.event))
    || (event === "delete" && payload.ref_type === "branch" && queueRef(payload.ref))), "Unsupported cleanup event");
  requireValue(args.length === 1 && ["--apply", "--dry-run"].includes(args[0]), "Explicit mode required");
  const report = await cancelMergedRuns({ api, dryRun: args[0] === "--dry-run",
    journal: durableJournal(`${directory}/merged-actions.jsonl`) });
  const path = `${directory}/merged-proof.json`;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report));
  return report;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();

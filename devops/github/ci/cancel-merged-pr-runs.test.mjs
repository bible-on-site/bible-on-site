import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cancelMergedRuns, GitHubCliApi, main } from "./cancel-merged-pr-runs.mjs";
import { POLICY } from "./reap-obsolete-merge-groups.mjs";

const sha = character => character.repeat(40);
const repo = () => ({ id: POLICY.repositoryId, full_name: POLICY.repository });
const association = number => ({ number, base: { repo: repo() } });
const run = (id = 1, event = "merge_group") => ({ id, workflow_id: 100 + id, event,
  repository: repo(), head_repository: repo(), head_sha: sha("a"), status: "queued", conclusion: null,
  head_branch: event === "merge_group" ? `gh-readonly-queue/master/pr-10-${sha("b")}` : "feature",
  pull_requests: [association(10)] });
function fixture(runs = [run()]) {
  const state = { runs: structuredClone(runs), cancels: [], journal: [], open: new Set(), queue: [] };
  const api = {
    async listRuns(status, event) { return structuredClone(state.runs.filter(r => r.status === status && (!event || r.event === event))); },
    async getRun(id) { return structuredClone(state.runs.find(r => r.id === id)); },
    async getPullRequest(number) { return { number, base: { repo: repo() },
      state: state.open.has(number) ? "open" : "closed", merged: !state.open.has(number),
      merged_at: state.open.has(number) ? null : "2026-11-18T09:50:00Z" }; },
    async getCommitPullRequests() { return []; },
    async getQueue() { return { data: { repository: { databaseId: POLICY.repositoryId,
      nameWithOwner: POLICY.repository, defaultBranchRef: { target: { oid: sha("f") } },
      mergeQueue: { entries: { totalCount: state.queue.length, pageInfo: { hasNextPage: false }, nodes: structuredClone(state.queue) } } } } }; },
    async cancelRun(id) { state.cancels.push(id); Object.assign(state.runs.find(r => r.id === id), { status: "completed", conclusion: "cancelled" }); },
  };
  return { state, api, journal: async value => state.journal.push(value) };
}
const execute = (f, options = {}) => cancelMergedRuns({ api: f.api, journal: f.journal, ...options });
const queueNode = (head, base) => ({ position: 1, state: "AWAITING_CHECKS", headCommit: { oid: head },
  baseCommit: { oid: base }, pullRequest: { number: 20, headRefOid: sha("e") } });
const maxPaginationPagesForTest = 10;
const includedResponse = (body, next = false) => `HTTP/2.0 200 OK\n${next
  ? 'Link: <https://api.github.com/next>; rel="next"\n'
  : ""}\n${JSON.stringify(body)}`;

test("cancels all merged queue workflows, PR validation and native PR quality runs", async () => {
  const rows = [run(), run(2), run(3, "pull_request"), { ...run(4, "dynamic"), head_branch: "refs/pull/10/head" }];
  const f = fixture(rows);
  f.api.cancelRun = async id => {
    assert.equal(f.state.journal.at(-1).kind, "cancel-intent");
    f.state.cancels.push(id);
    Object.assign(f.state.runs.find(r => r.id === id), { status: "completed", conclusion: "cancelled" });
  };
  const report = await execute(f, { dryRun: false });
  assert.equal(report.actions.length, 4);
  assert.deepEqual(f.state.cancels, [1, 2, 3, 4]);
  assert.equal(f.state.journal.filter(j => j.kind === "cancel-observed").length, 4);
});

test("dry-run is mutation free and handles a backlog larger than one page", async () => {
  const f = fixture(Array.from({ length: 109 }, (_, i) => run(i + 1)));
  const report = await execute(f);
  assert.equal(report.actions.length, 109);
  assert.ok(report.actions.every(a => a.outcome === "would-cancel"));
  assert.deepEqual(f.state.cancels, []);
  assert.deepEqual(f.state.journal, []);
});

test("a merged-validation burst reuses association and queue work across candidates", async () => {
  const rows = Array.from({ length: 8 }, (_, index) => {
    const id = index + 1;
    return { ...run(id, "pull_request"), head_sha: sha(String(id)), head_branch: `feature-${id}`, pull_requests: [] };
  });
  const f = fixture(rows);
  f.api.getCommitPullRequests = async head => {
    const candidate = rows.find(row => row.head_sha === head);
    return [{ ...association(Number(candidate.head_branch.split("-")[1])),
      head: { ref: candidate.head_branch, repo: repo() } }];
  };
  let activePullReads = 0;
  let maxActivePullReads = 0;
  const readPull = f.api.getPullRequest;
  f.api.getPullRequest = async number => {
    activePullReads++;
    maxActivePullReads = Math.max(maxActivePullReads, activePullReads);
    await new Promise(resolve => setImmediate(resolve));
    try { return await readPull(number); } finally { activePullReads--; }
  };
  const counts = {};
  for (const [name, original] of Object.entries(f.api)) {
    f.api[name] = async (...args) => {
      counts[name] = (counts[name] ?? 0) + 1;
      return original(...args);
    };
  }
  const report = await execute(f, { dryRun: false });
  assert.equal(report.actions.length, 8);
  assert.equal(counts.getCommitPullRequests, 16);
  assert.equal(counts.getPullRequest, 8);
  assert.equal(counts.getRun, 8);
  assert.equal(counts.getQueue, 3);
  assert.equal(counts.cancelRun, 8);
  assert.ok(maxActivePullReads > 1);
});

test("keeps open PRs, merely closed PRs and master/deployment runs", async () => {
  const f = fixture([run(), run(2, "pull_request"), run(3, "push"), run(4, "workflow_dispatch"),
    { ...run(5, "dynamic"), head_branch: "master" }, { ...run(6), head_branch: "unknown-queue" }]);
  f.state.open.add(10);
  assert.deepEqual((await execute(f, { dryRun: false })).actions, []);
  f.state.open.clear();
  const read = f.api.getPullRequest;
  f.api.getPullRequest = async number => ({ ...await read(number), merged: false, merged_at: null });
  assert.deepEqual((await execute(f, { dryRun: false })).actions, []);
  assert.deepEqual(f.state.cancels, []);
});

test("a shared PR run is retained while any associated PR remains open", async () => {
  const f = fixture([{ ...run(1, "pull_request"), pull_requests: [association(10), association(20)] }]);
  f.state.open.add(20);
  assert.deepEqual((await execute(f, { dryRun: false })).actions, []);
});

test("unknown or foreign PR associations never imply a merged PR", async () => {
  for (const values of [undefined, [], [{ number: 0 }], [association(0)], [{ number: 10, base: { repo: { id: 123 } } }]]) {
    const f = fixture([{ ...run(1, "pull_request"), pull_requests: values }]);
    assert.deepEqual((await execute(f, { dryRun: false })).actions, []);
  }
  for (const branch of ["refs/pull/0/head", "refs/pull/9007199254740992/head", "refs/pull/10/other"]) {
    const f = fixture([{ ...run(1, "dynamic"), head_branch: branch }]);
    assert.deepEqual((await execute(f, { dryRun: false })).actions, []);
  }
});

test("recovers merged PR associations cleared from workflow metadata by GitHub", async () => {
  const f = fixture([{ ...run(1, "pull_request"), pull_requests: [] }]);
  f.api.getCommitPullRequests = async head => {
    assert.equal(head, sha("a"));
    return [{ ...association(10), head: { ref: "feature", sha: sha("d"), repo: repo() } }];
  };
  await execute(f, { dryRun: false });
  assert.deepEqual(f.state.cancels, [1]);
  for (const change of [pr => { pr.head.ref = "reused-branch"; }, pr => { pr.head.repo.id++; },
    pr => { pr.head = null; }, pr => { pr.base.repo.id++; }]) {
    const g = fixture([{ ...run(1, "pull_request"), pull_requests: [] }]);
    g.api.getCommitPullRequests = async () => {
      const pr = { ...association(10), head: { ref: "feature", repo: repo() } }; change(pr); return [pr];
    };
    assert.deepEqual((await execute(g, { dryRun: false })).actions, []);
  }
});

test("a newly opened PR on the same commit blocks cancellation at the final fence", async () => {
  const f = fixture([{ ...run(1, "pull_request"), pull_requests: [] }]);
  f.state.open.add(11);
  let lookups = 0;
  f.api.getCommitPullRequests = async () => {
    lookups++;
    const associations = [{ ...association(10), head: { ref: "feature", repo: repo() } }];
    if (lookups > 1) associations.push({ ...association(11), head: { ref: "feature", repo: repo() } });
    return associations;
  };
  await assert.rejects(execute(f, { dryRun: false }), /Run PR identity changed/);
  assert.deepEqual(f.state.cancels, []);
  assert.ok(lookups > 1);
});

test("preserves current master, live queue heads and live queue bases", async () => {
  for (const protectedBy of ["master", "head", "base"]) {
    const f = fixture();
    if (protectedBy === "master") f.state.runs[0].head_sha = sha("f");
    else f.state.queue = [queueNode(protectedBy === "head" ? sha("a") : sha("b"), protectedBy === "base" ? sha("a") : sha("c"))];
    assert.deepEqual((await execute(f, { dryRun: false })).actions, []);
    assert.deepEqual(f.state.cancels, []);
  }
});

test("a newly protected base at the final queue read prevents cancellation", async () => {
  const f = fixture();
  const read = f.api.getQueue;
  let calls = 0;
  f.api.getQueue = async () => { if (++calls === 2) f.state.queue = [queueNode(sha("c"), sha("a"))]; return read(); };
  assert.deepEqual((await execute(f, { dryRun: false })).actions, []);
});

test("incomplete, malformed and unauthorized queue snapshots fail before a mutation", async () => {
  for (const breakQueue of [
    r => { r.errors = [{ message: "denied" }]; },
    r => { r.data.repository.databaseId++; },
    r => { r.data.repository.defaultBranchRef.target.oid = "bad"; },
    r => { r.data.repository.mergeQueue.entries.pageInfo.hasNextPage = true; },
    r => { r.data.repository.mergeQueue.entries.totalCount = 1; },
  ]) {
    const f = fixture(); const read = f.api.getQueue;
    f.api.getQueue = async () => { const result = await read(); breakQueue(result); return result; };
    await assert.rejects(execute(f, { dryRun: false })); assert.deepEqual(f.state.cancels, []);
  }
});

test("run and PR identity changes fail closed", async () => {
  for (const change of [r => { r.repository.id++; }, r => { r.workflow_id = 0; },
    r => { r.head_sha = "bad"; }, r => { r.head_repository.id = 0; }]) {
    const f = fixture(); change(f.state.runs[0]);
    await assert.rejects(execute(f, { dryRun: false }), /identity/); assert.deepEqual(f.state.cancels, []);
  }
  for (const changed of [{ id: 2 }, { workflow_id: 999 }, { event: "push" }, { head_sha: sha("d") },
    { head_branch: "different-branch" }, { head_repository: { id: 999 } }]) {
    const f = fixture(); const read = f.api.getRun;
    f.api.getRun = async id => ({ ...await read(id), ...changed });
    await assert.rejects(execute(f, { dryRun: false }), /identity changed/);
  }
  const g = fixture(); g.api.getPullRequest = async () => ({ number: 11, base: { repo: repo() }, state: "closed" });
  await assert.rejects(execute(g, { dryRun: false }), /PR identity/);
});

test("deduplicates listing races but rejects a changed duplicate", async () => {
  for (const changed of [false, true]) {
    const f = fixture(); const read = f.api.listRuns;
    f.api.listRuns = async status => status === "in_progress"
      ? [{ ...run(), ...(changed ? { head_sha: sha("d") } : {}) }] : read(status);
    if (changed) await assert.rejects(execute(f), /changed while listing/);
    else assert.equal((await execute(f)).actions.length, 1);
  }
});

test("completed runs and runs with changed PR associations are never cancelled", async () => {
  const f = fixture(); const read = f.api.getRun;
  f.api.getRun = async id => ({ ...await read(id), status: "completed" });
  assert.deepEqual((await execute(f, { dryRun: false })).actions, []);
  const missing = fixture();
  missing.api.getRun = async () => undefined;
  assert.deepEqual((await execute(missing, { dryRun: false })).actions, []);
  const g = fixture([run(1, "pull_request")]); const get = g.api.getRun;
  g.api.getRun = async id => ({ ...await get(id), pull_requests: [association(20)] });
  await assert.rejects(execute(g, { dryRun: false }), /PR identity changed/);
  const h = fixture([run(1, "pull_request")]); const getH = h.api.getRun;
  h.api.getRun = async id => ({ ...await getH(id), pull_requests: [association(10), association(20)] });
  await assert.rejects(execute(h, { dryRun: false }), /PR identity changed/);
});

test("missing/failed journal prevents cancellation", async () => {
  for (const journal of [undefined, async () => { throw new Error("disk full"); }]) {
    const f = fixture(); await assert.rejects(execute(f, { dryRun: false, journal }));
    assert.deepEqual(f.state.cancels, []);
  }
  const f = fixture();
  const journal = async entry => {
    f.state.journal.push(entry);
    if (entry.kind === "cancel-observed") throw new Error("observation fsync failed");
  };
  await assert.rejects(execute(f, { dryRun: false, journal }), /observation fsync failed/);
  assert.deepEqual(f.state.cancels, [1]);
});

test("one cancellation attempt is reconciled, including completion and ambiguous failures", async () => {
  for (const completes of [true, false]) {
    const f = fixture();
    f.api.cancelRun = async id => {
      f.state.cancels.push(id);
      if (completes) Object.assign(f.state.runs[0], { status: "completed", conclusion: "success" });
      throw new Error("uncertain cancellation");
    };
    if (completes) assert.equal((await execute(f, { dryRun: false })).actions[0].conclusion, "success");
    else await assert.rejects(execute(f, { dryRun: false }), /uncertain cancellation/);
    assert.deepEqual(f.state.cancels, [1]);
    assert.equal(f.state.journal.at(-1).requestAccepted, false);
  }
  const f = fixture(); f.api.cancelRun = async id => f.state.cancels.push(id);
  assert.equal((await execute(f, { dryRun: false })).actions[0].outcome, "cancellation-requested");
  const g = fixture(); const read = g.api.getRun; let calls = 0;
  g.api.getRun = async id => ({ ...await read(id), ...(++calls === 2 ? { head_sha: sha("d") } : {}) });
  await assert.rejects(execute(g, { dryRun: false }), /Reconciliation identity/);
});

test("a GitHub cancellation conflict defers that run without starving the rest of the sweep", async () => {
  const f = fixture([run(1), run(2)]);
  const cancel = f.api.cancelRun;
  f.api.cancelRun = async id => {
    if (id === 1) {
      f.state.cancels.push(id);
      throw Object.assign(new Error("Not queued yet"), { httpStatus: 409 });
    }
    return cancel(id);
  };
  const report = await execute(f, { dryRun: false });
  assert.deepEqual(f.state.cancels, [1, 2]);
  assert.equal(report.actions[0].outcome, "deferred");
  assert.equal(report.actions[0].reason, "github-run-not-cancellable");
  assert.equal(report.actions[0].httpStatus, 409);
  assert.equal(report.actions[1].conclusion, "cancelled");
  assert.equal(f.state.journal.find(entry => entry.kind === "cancel-observed").requestAccepted, false);
  // A later event gets a new snapshot; there is no retry inside the first pass.
  f.api.cancelRun = cancel;
  const next = await execute(f, { dryRun: false });
  assert.equal(next.actions[0].conclusion, "cancelled");
  assert.deepEqual(f.state.cancels, [1, 2, 1]);
});

test("permission, provider and transport failures reconcile each bounded batch attempt once", async () => {
  for (const code of [403, 500, undefined]) {
    const f = fixture([run(1), run(2)]);
    f.api.cancelRun = async id => {
      f.state.cancels.push(id);
      throw Object.assign(new Error("cancel failed"), { httpStatus: code });
    };
    await assert.rejects(execute(f, { dryRun: false }), /cancel failed/);
    assert.deepEqual(f.state.cancels, [1, 2]);
    const observed = f.state.journal.filter(entry => entry.kind === "cancel-observed");
    assert.equal(observed.length, 2);
    assert.ok(observed.every(entry => entry.outcome === "request-failed" && entry.requestAccepted === false));
  }
});

test("CLI adapter paginates run inventories one bounded request per page", async () => {
  const calls = [];
  const included = (body, next) => `HTTP/2.0 200 OK\n${next ? 'Link: <https://api.github.com/next>; rel="next"\n' : ""}\n${JSON.stringify(body)}`;
  const first = Array.from({ length: 100 }, (_, i) => run(i + 1));
  const api = new GitHubCliApi((command, args, options) => {
    calls.push({ command, args, options });
    const page = Number(new URLSearchParams(args[1].split("?")[1]).get("page"));
    return included(page === 1
      ? { total_count: 101, workflow_runs: first }
      : { total_count: 101, workflow_runs: [run(101)] }, page === 1);
  });
  assert.equal((await api.listRuns("queued")).length, 101);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => !call.args.includes("--paginate") && !call.args.includes("--slurp")));
  assert.ok(calls.every(call => call.options.timeout === POLICY.requestTimeoutMs));
  assert.match(calls[0].args[1], /status=queued/); assert.doesNotMatch(calls[0].args[1], /event=/);
  await assert.rejects(api.listRuns("unknown"), /Invalid run filter/);
  for (const pages of [null, {}, { total_count: -1, workflow_runs: [] },
    { total_count: 1.5, workflow_runs: [] }, { total_count: 1, workflow_runs: null }]) {
    const broken = new GitHubCliApi(() => included(pages, false));
    await assert.rejects(broken.listRuns("queued"), /run page/);
  }
});

test("CLI response parsing accepts CRLF headers and folded line endings", async () => {
  const body = JSON.stringify({ total_count: 1, workflow_runs: [run()] });
  const api = new GitHubCliApi(() => 'HTTP/2.0 200 OK\r\nLink: <https://api.github.com/next>; rel="next"\r\n\r\n' + body);
  const response = await api.request(`repos/${POLICY.repository}/actions/runs?status=queued&per_page=100&page=1`, { includeHeaders: true });
  assert.equal(response.hasNextPage, true);
  assert.equal(response.data.workflow_runs.length, 1);
});

test("paginating inventories switch to validation-event scopes when maintenance noise crowds pages", async () => {
  const calls = [];
  const first = [...Array.from({ length: 5 }, (_, i) => run(i + 1)),
    ...Array.from({ length: 95 }, (_, i) => ({ ...run(i + 6), event: "workflow_run" }))];
  const api = new GitHubCliApi((command, args) => {
    calls.push(args[1]);
    const params = new URLSearchParams(args[1].split("?")[1]);
    const event = params.get("event");
    if (!event) return includedResponse({ total_count: 1000, workflow_runs: first }, true);
    return includedResponse({ total_count: 17,
      workflow_runs: Array.from({ length: 17 }, (_, i) => ({ ...run(i + 101), event })) }, false);
  });
  const rows = await api.listRuns("queued");
  assert.equal(rows.length, 51);
  assert.equal(calls.length, 4);
  assert.deepEqual(new Set(calls.slice(1).map(endpoint => new URLSearchParams(endpoint.split("?")[1]).get("event"))),
    new Set(["pull_request", "merge_group", "dynamic"]));
  assert.ok(calls.slice(1).every(endpoint => endpoint.includes("page=1")));

  const lowNoiseFirst = [...Array.from({ length: 99 }, (_, i) => run(i + 1)), { ...run(100), event: "workflow_run" }];
  const broadCalls = [];
  const broad = new GitHubCliApi((command, args) => {
    broadCalls.push(args[1]);
    const page = Number(new URLSearchParams(args[1].split("?")[1]).get("page"));
    return includedResponse(page === 1
      ? { total_count: 500, workflow_runs: lowNoiseFirst }
      : { total_count: 500, workflow_runs: [run(101)] }, page === 1);
  });
  assert.equal((await broad.listRuns("queued")).length, 101);
  assert.equal(broadCalls.length, 2);
  assert.ok(broadCalls.every(endpoint => !endpoint.includes("event=")));
});

test("active runs can leave an inventory while bounded pagination completes", async () => {
  const first = Array.from({ length: 100 }, (_, i) => run(i + 1));
  const remaining = [run(104), run(105), run(106)];
  const api = new GitHubCliApi((command, args) => {
    const page = Number(new URLSearchParams(args[1].split("?")[1]).get("page"));
    return includedResponse(page === 1
      ? { total_count: 109, workflow_runs: first }
      : { total_count: 106, workflow_runs: remaining }, page === 1);
  });
  assert.deepEqual(await api.listRuns("queued"), [...first, ...remaining]);
  // Even one response's count and rows need not describe an atomic snapshot.
  const single = new GitHubCliApi(() => includedResponse({ total_count: 2, workflow_runs: [run()] }));
  assert.deepEqual(await single.listRuns("in_progress"), [run()]);
});

test("bounded pagination rejects the provider's search cap and failing pages", async () => {
  const capped = new GitHubCliApi(() => includedResponse({ total_count: 1001, workflow_runs: [run()] }));
  await assert.rejects(capped.listRuns("queued"), /search limit/);
  const failedPage = new GitHubCliApi(() => {
    throw Object.assign(new Error("page 2 failed"), { stdout: JSON.stringify({ total_count: 101, workflow_runs: [run()] }) });
  });
  await assert.rejects(failedPage.listRuns("queued"), /GitHub API request failed/);
  const missingBoundary = new GitHubCliApi(() => JSON.stringify({ total_count: 1, workflow_runs: [run()] }));
  await assert.rejects(missingBoundary.listRuns("queued"), /GitHub CLI response/);
  const emptyBody = new GitHubCliApi(() => "HTTP/2.0 200 OK\r\n\r\n");
  await assert.rejects(emptyBody.listRuns("queued"), /run page/);
});

test("inventory scans every non-terminal status before mutations", async () => {
  const f = fixture(); const read = f.api.listRuns; const calls = [];
  f.api.listRuns = async status => { calls.push(status); return read(status); };
  await execute(f);
  assert.deepEqual(new Set(calls), new Set(["queued", "in_progress", "pending", "waiting"]));
  assert.equal(calls.length, 4);
  const g = fixture(); const settled = [];
  g.api.listRuns = async status => { settled.push(status); if (status === "in_progress") throw new Error("inventory denied"); return []; };
  await assert.rejects(execute(g, { dryRun: false }), /inventory denied/);
  assert.equal(settled.length, 4);
  assert.deepEqual(g.state.cancels, []);
});

test("default process execution captures stdout and labels bounded timeouts", async () => {
  const api = new GitHubCliApi();
  assert.equal(await api.execute(process.execPath, ["-e", "console.log('ok')"], { encoding: "utf8" }), "ok\n");
  await assert.rejects(api.execute(process.execPath, ["-e", "setTimeout(() => {}, 1000)"],
    { encoding: "utf8", timeout: 5 }), error => error.code === "ETIMEDOUT");
  await api.delay(0);
});

test("CLI adapter uses fixed repository endpoints and one normal cancel POST", async () => {
  const calls = [];
  const api = new GitHubCliApi((command, args, options) => { calls.push({ command, args, options }); return ""; });
  await api.getRun(1); await api.getPullRequest(10); await api.getQueue(); await api.cancelRun(1);
  assert.equal(calls.length, 4);
  assert.equal(calls[0].args[1], `repos/${POLICY.repository}/actions/runs/1`);
  assert.ok(calls[2].args.includes("-f")); assert.ok(calls[2].args.some(arg => arg.startsWith("query=") && arg.includes("mergeQueue")));
  assert.deepEqual(calls[3].args.slice(-2), ["--method", "POST"]);
});

test("independent CLI reads overlap instead of serializing child processes", async () => {
  let started = 0;
  const completions = [];
  const api = new GitHubCliApi(() => {
    started++;
    return new Promise(resolve => completions.push(resolve));
  });
  const first = api.request(`repos/${POLICY.repository}/actions/runs/1`);
  const second = api.request(`repos/${POLICY.repository}/actions/runs/2`);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(started, 2);
  for (const complete of completions) complete(JSON.stringify({ id: started }));
  await Promise.all([first, second]);
});

test("CLI reads retry bounded transient process failures without increasing the request timeout", async () => {
  const delays = [];
  let calls = 0;
  let delayElapsed = false;
  const api = new GitHubCliApi((command, args, options) => {
    calls++;
    assert.equal(options.timeout, POLICY.requestTimeoutMs);
    if (calls < POLICY.maxAttempts) {
      throw Object.assign(new Error("spawnSync gh ETIMEDOUT"), { code: "ETIMEDOUT", signal: "SIGTERM" });
    }
    assert.equal(delayElapsed, true);
    return JSON.stringify({ id: 1 });
  }, ms => {
    delays.push(ms);
    return new Promise(resolve => setTimeout(() => { delayElapsed = true; resolve(); }, 0));
  });
  assert.equal((await api.request(`repos/${POLICY.repository}/actions/runs/1`)).id, 1);
  assert.equal(calls, POLICY.maxAttempts);
  assert.deepEqual(delays, Array(POLICY.maxAttempts - 1).fill(POLICY.retryDelayMs));
});

test("CLI retries transient transport details on reads", async () => {
  let calls = 0;
  const api = new GitHubCliApi(() => {
    calls++;
    if (calls === 1) throw Object.assign(new Error("gh transport failed"), { stderr: "connect ECONNRESET" });
    return JSON.stringify({ id: 1 });
  }, () => {});
  assert.equal((await api.request(`repos/${POLICY.repository}/actions/runs/1`)).id, 1);
  assert.equal(calls, 2);
});

test("CLI retries transient 5xx reads but never replays cancellation POSTs", async () => {
  for (const [method, expectedCalls] of [[undefined, POLICY.maxAttempts], ["POST", 1]]) {
    let calls = 0;
    const api = new GitHubCliApi(() => {
      calls++;
      throw Object.assign(new Error("gh failed"), { stdout: JSON.stringify({ status: 502 }) });
    }, () => {});
    const endpoint = `repos/${POLICY.repository}/actions/runs/1${method === "POST" ? "/cancel" : ""}`;
    await assert.rejects(api.request(endpoint, { method }), /GitHub API request failed/);
    assert.equal(calls, expectedCalls);
  }
  let persistent = 0;
  const api = new GitHubCliApi(() => {
    persistent++;
    throw Object.assign(new Error("gh failed"), { stdout: JSON.stringify({ status: 502 }) });
  }, () => {});
  await assert.rejects(api.request(`repos/${POLICY.repository}/actions/runs/1`), /GitHub API request failed/);
  assert.equal(persistent, POLICY.maxAttempts);
});

test("CLI adapter preserves typed HTTP failures without treating process exit codes as HTTP status", async () => {
  for (const [stdout, expected] of [
    [JSON.stringify({ status: "409", message: "Cannot cancel a workflow run that has not been queued yet." }), 409],
    [JSON.stringify({ status: 403 }), 403],
    [JSON.stringify({ status: 500 }), 500],
    [JSON.stringify({ status: 200 }), null],
    [JSON.stringify({ status: [409] }), null],
    [JSON.stringify({ status: null }), null],
    [JSON.stringify({ status: "409.0" }), null],
    [JSON.stringify({ status: "unknown" }), null],
    ["HTTP/2.0 503 Service Unavailable\r\n\r\nprovider error", 503],
    ["HTTP/2.0 200 OK\r\n\r\n{}", null],
    ["not JSON", null], [undefined, null],
  ]) {
    const original = Object.assign(new Error("gh failed"), { status: 1, stdout });
    const api = new GitHubCliApi(() => { throw original; });
    await assert.rejects(api.cancelRun(1), error => {
      assert.equal(error.httpStatus, expected);
      assert.equal(error.cause, original);
      return true;
    });
  }
});

test("commit-to-PR lookup is paginated without guessing branch ownership", async () => {
  const calls = [];
  const api = new GitHubCliApi((command, args) => {
    calls.push(args);
    assert.ok(args[1].includes(`/commits/${sha("a")}/pulls?per_page=100`));
    const page = Number(new URLSearchParams(args[1].split("?")[1]).get("page"));
    return includedResponse([association(page === 1 ? 10 : 20)], page === 1);
  });
  assert.deepEqual((await api.getCommitPullRequests(sha("a"))).map(pr => pr.number), [10, 20]);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(args => !args.includes("--paginate") && !args.includes("--slurp") && args.includes("--include")));
  assert.deepEqual(new URLSearchParams(calls[0][1].split("?")[1]).get("page"), "1");
  assert.deepEqual(new URLSearchParams(calls[1][1].split("?")[1]).get("page"), "2");
  await assert.rejects(api.getCommitPullRequests("invalid"), /commit identity/);
  for (const body of [null, {}, "invalid"]) {
    await assert.rejects(new GitHubCliApi(() => includedResponse(body)).getCommitPullRequests(sha("a")), /commit PR page/);
  }
  let pages = 0;
  const endless = new GitHubCliApi(() => { pages++; return includedResponse([], true); });
  await assert.rejects(endless.getCommitPullRequests(sha("a")), /pagination limit/);
  assert.equal(pages, maxPaginationPagesForTest);
});

test("trusted event entrypoint saves proof and rejects candidate execution contexts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "merged-run-cleanup-"));
  try {
    const eventPath = join(dir, "event.json");
    const env = { GITHUB_REPOSITORY: POLICY.repository, GITHUB_REF: "refs/heads/master", GITHUB_SHA: sha("f"),
      GITHUB_EVENT_NAME: "push", GITHUB_EVENT_PATH: eventPath };
    const payload = { repository: repo(), ref: "refs/heads/master" };
    await writeFile(eventPath, JSON.stringify(payload));
    for (const mode of ["--dry-run", "--apply"]) {
      const f = fixture();
      const report = await main({ env, args: [mode], api: f.api, directory: dir });
      assert.deepEqual(JSON.parse(await readFile(join(dir, "merged-proof.json"), "utf8")), report);
    }
    await assert.rejects(main({ env: { ...env, GITHUB_REF: "refs/pull/10/merge" }, args: ["--apply"] }), /Trusted/);
    await assert.rejects(main({ env, args: [] }), /Explicit mode/);
    await writeFile(eventPath, JSON.stringify({ repository: repo(), ref: "refs/heads/feature" }));
    await assert.rejects(main({ env, args: ["--apply"] }), /Unsupported/);
    for (const event of ["workflow_run", "delete", "schedule", "workflow_dispatch"]) {
      const eventPayload = { repository: repo(), workflow_run: { event: "pull_request" },
        ref_type: "branch", ref: `gh-readonly-queue/master/pr-10-${sha("b")}` };
      await writeFile(eventPath, JSON.stringify(eventPayload));
      await main({ env: { ...env, GITHUB_EVENT_NAME: event }, args: ["--dry-run"], api: fixture([]).api, directory: dir });
    }
    await writeFile(eventPath, JSON.stringify({ repository: repo(), action: "closed" }));
    await assert.rejects(main({ env: { ...env, GITHUB_EVENT_NAME: "pull_request_target" }, args: ["--apply"] }), /Unsupported/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("workflow only checks out trusted default-branch code and its scheduler is read-only detection", async () => {
  const workflow = await readFile(new URL("../../../.github/workflows/reap-obsolete-merge-groups.yml", import.meta.url), "utf8");
  assert.match(workflow, /push:\s+branches: \[master\]/);
  assert.doesNotMatch(workflow, /pull_request_target/);
  assert.match(workflow, /ref: \$\{\{ github.sha \}\}/);
  assert.match(workflow, /GH_TOKEN: \$\{\{ github.token \}\}/);
  // The indefinite runner-acquisition state emits no workflow lifecycle event,
  // and the leak cases of the global reconciliations by definition produce no
  // reliable lifecycle event either, so the bounded sweep is the primary
  // surface for all of them. It must not introduce broad force cancellation,
  // candidate checkout or a PAT.
  assert.match(workflow, /schedule:\s*\n\s*- cron: "\*\/10 \* \* \* \*"/);
  assert.doesNotMatch(workflow, /force-cancel|BOT_PAT|pull_request\.head\.sha/);
  assert.match(workflow, /cancel-in-progress: false/);
  assert.match(workflow, /types: \[completed\]/);
  const watch = workflow.split("  watch:")[1].split("  merged:")[0];
  assert.match(watch, /actions: read/);
  assert.doesNotMatch(watch, /actions: write|cancel-merged-pr-runs\.mjs/);
  const legacy = workflow.split("  inspect:")[1].split("  recover:")[0];
  assert.doesNotMatch(legacy, /workflow_run/);
  assert.match(legacy, /REAPER_OPERATION: reap/);
});

test("independent reconciliation jobs cannot evict each other's queued work", async () => {
  const workflow = await readFile(new URL("../../../.github/workflows/reap-obsolete-merge-groups.yml", import.meta.url), "utf8");
  assert.doesNotMatch(workflow, /^concurrency:/m);
  const legacy = workflow.split("  inspect:")[1].split("  merged:")[0];
  const merged = workflow.split("  merged:")[1];
  assert.match(legacy, /group: obsolete-unmerged-queue-control\s+cancel-in-progress: false/);
  assert.match(merged, /group: merged-pr-validation-control\s+cancel-in-progress: false/);
  assert.match(legacy, /reap-obsolete-merge-groups.mjs --apply/);
  assert.doesNotMatch(legacy, /cancel-merged-pr-runs.mjs --apply|pull_request_target/);
  assert.match(merged, /cancel-merged-pr-runs.mjs --apply/);
  assert.match(merged, /github.repository == 'bible-on-site\/bible-on-site' &&\s+\(github.event_name == 'push'/);
  assert.match(merged, /github.event_name == 'push'/);
  assert.match(workflow, /group: obsolete-merge-group-tests-\$\{\{ github.event.pull_request.number \}\}\s+cancel-in-progress: true/);
});

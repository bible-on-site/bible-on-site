---
name: throughput
description: Pipelined multi-PR delivery for this repo's slow CI — event-driven milestone CI sweeps instead of blocking, parallel subagent implementation lanes, evidence-based flake triage, nothing dropped. Use when working through multiple tasks/issues/PRs, when the user asks for throughput or parallel delivery, when CI is slow and work must pipeline, or when deciding whether to wait on CI.
---

# Throughput — pipelined delivery against slow CI

Full CI here takes 30–60+ minutes per run and the merge queue re-runs the full suite. Blocking on it serializes everything. This skill pipelines delivery: **local validation is the quality gate, CI is asynchronous confirmation, and the main thread never waits on CI while work remains.**

Read [CI-REFERENCE.md](CI-REFERENCE.md) for the verified commands, module lanes, coverage gates, merge-queue mechanics, and the flake catalog. It is load-bearing — every procedure below uses it.

## The two phases

**Pipeline phase** — tasks remain. Never block on CI. Check it only in one-shot milestone sweeps, then continue working.

**Drain phase** — no tasks remain. Now CI-watching IS the work: drive every in-flight PR to merged and report final observed state. Blocking waits are acceptable here — but prefer useful waiting (review threads, flake issues, backlog prep).

## Implementation lanes

Work happens in lanes. The main thread is one lane plus the coordinator; background subagents (`.devin/agents/pr-worker.md`) are additional lanes.

Per lane, per task:

1. Own worktree `bos-wt/<slug>`, branch `devin/<issue>-<slug>` from fresh `origin/master`. Never share a worktree; never touch another lane's checkout.
2. Implement with tests. Coverage gates are hard requirements (per-module targets in CI-REFERENCE) — add tests before pushing, not after codecov fails.
3. Validate locally before pushing (per-module command table in CI-REFERENCE). A CI failure you could have caught locally costs a 30–60 minute cycle — it is a process failure, not bad luck.
4. Push once. Re-pushes cancel in-progress PR runs (concurrency `cancel-in-progress`), destroying CI signal — batch every pending fix into the same push; never drip-feed.
5. PR creation is a state machine, not a wait: check `gh pr list --head <branch>` — if a PR exists, `gh pr edit` the body and move on. If none, check whether the Auto Create PR workflow is enabled AND has a pending/running run for this push: then let it finish (it takes a short while) and re-check. If it is disabled or finished without producing a PR — the de-facto path while it stays `disabled_manually` — create it yourself with `gh pr create --base <base> --fill` (never bare `gh pr create` — it opens an interactive editor and hangs or fails in noninteractive lanes). Never create before checking, or creation collides; never end a lane without a PR — a pushed branch without a PR has no CI at all (CI triggers on `pull_request`, not branch pushes).
6. Record the lane: branch, PR number, local-validation evidence. Move on — zero polling.

## Milestone sweeps — the only CI checks in pipeline phase

Sweep when: a lane pushes or a subagent completes · you are about to merge or enqueue · you are about to start work that depends on a pending merge · the user messages. Between sweeps: no CI watching, no `--watch` (broken in Git Bash on Windows anyway), no polling loops.

One-shot batch status — run it, act on it, get back to work:

```bash
gh pr list --state open --limit 30 --json number,title,headRefName,mergeStateStatus,statusCheckRollup \
  --jq '.[] | "\(.number)\t\(.mergeStateStatus)\t\(.headRefName)\t\([.statusCheckRollup[]? | ([.conclusion, .state, .status] | map(select(. != null and . != "")) | .[0] // "PENDING")] | group_by(.) | map("\(.[0])x\(length)") | join(","))\t\(.title[0:60])"'
```

Then, in order:

1. **Merge the green** — required checks green AND every review thread triaged/resolved (mandatory per ruleset) → `gh pr merge <n> --squash`, confirm the queue entry per CI-REFERENCE. For subagent-authored PRs, read the actual diff before merging (`gh pr diff <n>`) — green checks prove gates passed, not that the change is the right one; you own what you merge. A green PR run is not merge evidence: the queue runs its own full-suite `merge_group` run, tracked at the next sweep.
2. **Triage the red** — classify with evidence (below), act, move on.
3. **Dispatch** — next task into a lane (subagent or self). When the assigned queue empties: if ongoing backlog work is in scope (explicit user instruction or standing rule), pull the next independent item by priority instead of idling; otherwise enter the drain phase. Waiting on CI is never a reason to stop producing while in-scope work remains.

## Failure triage — evidence required

Never dismiss a failure as "unrelated" without evidence; never block the pipeline on one either. Module lanes and their trigger paths are defined in `devops/github/ci/determine-changes.ts` — check whether the diff can even affect the failing job. If unsure, treat as RELATED.

| Class | Evidence | Action |
| ----- | -------- | ------ |
| **RELATED** — the diff caused it | Failing job's module is touched by the diff; error references changed files/behavior; codecov/patch or a project flag dropped; reproduces locally | Priority interrupt: fix forward in that lane's branch. Batch with any other pending fixes — one push. |
| **FLAKY-INFRA** — infrastructure noise | Signature matches the flake catalog (emulator/simulator boot, runner/artifact/network faults); same job green on master or other PRs at nearby commits; failing module untouched by the diff | `gh run rerun <run-id> --failed` once — kick and forget, re-check next sweep. Same signature twice → spawn the `flake-triage` subagent or file the detailed issue. Never rerun-loop. |
| **PRE-EXISTING** — master broken independently | Same failure visible on master runs or unrelated PRs | File/update the tracking issue; spawn a fix lane if the cause is in-repo. Your lane continues; note the merge blockage, don't sit on it. |

CANCELLED checks on a PR run are usually self-inflicted: someone re-pushed and the concurrency rule killed the run. That is not flakiness — it is the drip-feed anti-pattern. The fix is batching, not reruns.

Every failure ends in exactly one state: **fixed-forward**, **green-on-rerun**, or **tracked with a named owner** (subagent id or issue number). Report states, never hopes.

## Subagent fan-out

- Independent tasks → parallel `pr-worker` background subagents, one worktree each. Every subagent is a full agent session with its own cost — fan out for real parallelism, not reflexively. Collision-prone tasks (same files/lines, one renames what the other edits) → do NOT race them: stack instead — base the dependent branch on the other lane's branch (`gh pr create --base <parent-branch>`); restack onto master when the bottom merges.
- Spawn prompts must be self-contained: absolute worktree path, branch name, full task spec, module validation commands, push instructions, required report format. Subagents cannot see this conversation. Template:

  ```text
  Implement issue #<n> in this repository.
  Worktree: <absolute path to repo>/bos-wt/<slug> — create it from origin/master
  with: git worktree add bos-wt/<slug> -b devin/<n>-<slug> origin/master (run in the main checkout).
  Branch: devin/<n>-<slug>. Task: <full spec, acceptance criteria, relevant file paths>.
  Validate before pushing: <module commands from CI-REFERENCE>.
  Then commit, push once, and report per your profile's report format. Do not watch CI, do not merge.
  ```

- Background subagents cannot ask for permissions — they inherit only what was already approved this session. Do your own lane work first so exec/edit/write grants exist before fanning out.
- Unrelated failures or flaws found mid-task → `flake-triage` subagent or detailed issue — never inline-fix outside your lane's scope.
- Heavy module builds (app/Android/iOS, Rust workspaces) serialize poorly on one machine — stagger heavy lanes instead of launching them all at once.
- The main thread keeps: merge decisions, stacking/restacking, conflict resolution, triage dispositions, final quality. Never two agents in one worktree.
- For work that does not need this machine at all, a detailed issue can alternatively be handed to a Devin Cloud session (`devin_session_create`) as the separate thread.

## Filing issues for separate-thread work

Follow the repo's issue rules exactly (`.cursor/rules/github-issues.mdc`): Priority + Difficulty + Type + Component labels and project assignment. The body must carry the evidence so the picking-up thread never re-investigates from zero:

- failing run/job URLs, head SHA, PR number
- error excerpt and the triage classification with its evidence (flake signature, master comparison)
- frequency: first seen, recurring pattern, related past issues
- what was already tried (rerun result) and the concrete next step

## Drain phase

Work queue empty → sweep everything: merge the green, drive the red per triage, verify `merge_group` runs of queued PRs. End only when every lane is merged or explicitly reported with its observed state and owner. The delivery contract is unchanged: a local fix is not a fix — everything lands merged or is reported as a hard blocker with the exact remaining action.

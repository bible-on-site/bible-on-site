# CI Reference — verified facts for pipelined delivery

Repo-specific operational facts for the throughput skill. Verified against the live repository (2026-12-22). When this file and the repo disagree, the repo wins — re-verify and update this file.

## What "green" means (ruleset `default` on master)

Required status checks:

- `Cross Module CI` — the aggregate gate of the monolithic `ci.yml`
- `codecov/project/{admin,app,api,bulletin,data,website}` — per-module coverage, `threshold: 0%` (may not drop at all)
- `codecov/patch` — diff coverage
- `submit-nuget` — dependency snapshot

Additional merge gates: CodeQL code scanning (errors / high-or-higher), code quality (errors), **every review thread must be resolved**, pushes dismiss stale reviews (`dismiss_stale_reviews_on_push`). Codacy gates diff coverage at 70%.

Coverage targets (`codecov.yml`): website 99% · app 98.5% · api 97% · bulletin 90% · admin 86% · data 84%.

## Merge queue

Squash-only, grouping strategy `ALLGREEN` (up to 5 entries can batch, 1 built at a time, 5-min minimum wait), check response timeout 120 min. Queue runs set `FORCE_FULL_SUITE` (e2e impact-selection is bypassed — full e2e within whatever lanes run), but module detection still gates the lanes, and the ~17-minute iOS distribution validation is PR-only by design (scarce macOS runner time). A queued PR is still a full extra CI run — do not enqueue speculatively.

Enqueue and confirm — `gh pr merge`'s "merge queue controls the strategy" notice is not a failure:

```bash
gh pr merge <n> --squash
gh api graphql -f query='query($owner:String!,$repo:String!,$number:Int!){ repository(owner:$owner,name:$repo){ pullRequest(number:$number){ mergeQueueEntry { position state } state mergedAt } } }' \
  -f owner=bible-on-site -f repo=bible-on-site -F number=<n>
```

- `mergeQueueEntry: null` + `state: MERGED` → done, record the merge commit.
- `mergeQueueEntry` present → queued; the `merge_group` run is the evidence to check at the next sweep. Track it: `gh run list --workflow "Continuous Integration" --event merge_group --limit 3`.
- A queue-run failure ejects the PR — fix per triage, then re-enqueue.
- To pull a PR out of the queue use the GraphQL `dequeuePullRequest` mutation; disabling auto-merge does not remove an active entry.
- Review-thread resolution and triage dispositions (embrace/defer/dismiss, summary posted as a PR comment) are mandatory before enqueueing — see `.github/instructions/git-practices.instructions.md` → *Review Comment Triage*.

## Timing expectations (observed 2026-12)

| Scope | Wall time |
| ----- | --------- |
| Full-suite PR run (app modules in scope) | 35–60+ min — iOS shards alone run 20–30 min |
| Module-scoped run (website/api/admin/data only) | 5–17 min |
| Merge-group run | lane-gated like PR runs but no iOS distribution validation; observed ~6 min for a narrow change — scales with the lanes the diff triggers |

These numbers are why this skill exists: every avoided push-spam cycle saves up to an hour; every locally-caught failure saves a full round trip.

## Module lanes and pre-push validation

Module change detection is `devops/github/ci/determine-changes.ts` — modules have a home directory plus cross-module trigger paths (e.g. `data/recitation/recitation.sqlite` triggers website and api). Read it before claiming a failure "can't be related".

| Module | Home | Pre-push validation |
| ------ | ---- | ------------------- |
| Website | `web/bible-on-site` | `bun run lint`, `bun run test:unit` (+ `bun run build` for build-affecting changes) |
| API | `web/api` | cargo test/clippy per `api-practices`; `cargo make test-e2e` when endpoints change |
| App | `app/BibleOnSite` | `dotnet run --project devops -- TestUnit` |
| Admin | `web/admin` | `bun install --frozen-lockfile` + its unit tests |
| Bulletin | `web/bulletin` | module tests |
| Data | `data/` | cargo tests |

Validation pitfalls that burn CI cycles (from `.github/copilot-instructions.md`):

- Run website date-sensitive tests in UTC: `TZ=UTC bun run test:unit` — they pass locally and fail in CI otherwise.
- `bun install --frozen-lockfile` in **every** touched npm module — catches lockfile drift before the Dockerized jobs do.
- Never regenerate lockfiles on Windows — drops `libc` fields from native-binary entries; regenerate inside the `node:26.10.0-alpine` packaging image.

## Sweep and inspection commands

Batch sweep (one shot — verified output shape):

```bash
gh pr list --state open --limit 30 --json number,title,headRefName,mergeStateStatus,statusCheckRollup \
  --jq '.[] | "\(.number)\t\(.mergeStateStatus)\t\(.headRefName)\t\([.statusCheckRollup[]? | ([.conclusion, .state, .status] | map(select(. != null and . != "")) | .[0] // "PENDING")] | group_by(.) | map("\(.[0])x\(length)") | join(","))\t\(.title[0:60])"'
```

Per-PR failing checks with run/job ids (machine-readable):

```bash
gh pr checks <n> --json name,state,link,bucket --jq '.[] | select(.bucket=="fail" or .bucket=="cancel") | "\(.bucket)\t\(.name)\t\(.link)"'
```

The link carries both ids: `.../actions/runs/<run-id>/job/<job-id>`.

Inspect and retry:

```bash
gh run view --job <job-id> --log        # exact failing job log
gh run view <run-id> --log-failed       # all failed logs in the run
gh run rerun <run-id> --failed          # re-runs only failed jobs — the cheap kick
gh run list --branch master --workflow "Continuous Integration" --limit 5   # master health comparison
```

Do not use `gh run watch` / `--watch` / `--exit-status` in this environment: Git Bash on Windows reopens an alternate buffer and hides output (`copilot-instructions.md` known workaround). One-shot reads only.

## Flake catalog — known infrastructure signatures

Patterns documented in `.github/tool-registry.md` and observed run history. Match the signature before classifying FLAKY-INFRA; no match → treat as RELATED.

| Signature | Where | Notes |
| --------- | ----- | ----- |
| Android emulator boot stall / snapshot `.lock` contention | App Mobile E2E Android jobs | AVD cache lock collides with a live host PID; upstream file-lock behavior documented in the registry |
| `simctl list devices` stall, iOS boot deadline exhausted | App Mobile E2E iOS jobs | iOS boot-identity handoff gap; simulator/runtime OS stall |
| Runner cancellation with no failing step | any job | Usually self-inflicted: a re-push cancelled the run via concurrency `cancel-in-progress`. Not a flake — batch pushes instead |
| Job cancelled with **zero executed steps** | macOS/iOS jobs most often | GitHub-hosted runner capacity starvation kills the job before a runner is ever acquired — the cancellation can carry a runner-unavailable annotation, and no step log exists at all. Verify through the jobs API (`steps` empty or every step unstarted) before classifying. Rerun is the correct response, bounded and evidence-checked each time |
| Step dies with `exit code 105` | cargo-make steps | **105 is cargo-make's own task-failure exit code** (verified: any failing task propagates as 105, not the inner command's code) — the step really ran and the task really failed. Treat as product evidence and reproduce locally; do not classify as infrastructure. The coincidental `Internal server error` correlation-ID annotations and empty log streams seen on 2026-12-30 were a fleet-wide GitHub log-pipeline outage, not evidence about the failure itself — the browser-rendered annotations panel is the workaround when API log streams return zero bytes |
| Artifact upload/download network faults | packaging/coverage jobs | Transient infrastructure |
| `digest-mismatch` on `actions/download-artifact` | downstream consumers | Red herring — it is an *input* of the download step, not proof of corruption; check the producing job first |

A rerun that fails again with the identical signature is no longer a rerun problem — it is a tracked investigation (flake-triage lane or issue).

## Operational gotchas that cost cycles

- **PR creation is a state machine**: never `gh pr create` before checking `gh pr list --head <branch>` (creation collides with the automation), and never end a lane without a PR — CI triggers on `pull_request` events only, so a branch without a PR has no CI at all. Wait only when the Auto Create PR workflow is enabled AND has a pending/running run for the push; if it is disabled or finished without producing one, create the PR manually with `gh pr create --base <base> --fill` (bare `gh pr create` is interactive and fails noninteractively). Verified 2026-12-22: the workflow is `disabled_manually`, making manual creation the de-facto path — re-check `gh api repos/bible-on-site/bible-on-site/actions/workflows/auto-create-pr.yml --jq .state` before assuming either way.
- **Concurrency cancellation**: `ci.yml` cancels in-progress PR runs on new pushes. Every extra push destroys the previous run's signal — the batching rule is mechanical, not stylistic.
- **Frozen-payload reruns**: re-running a workflow reuses the original event payload (`GITHUB_EVENT_PATH`), so gates that read the PR body (the migration-accounting gate) never see a body edit through a rerun of a pre-edit run. The edit itself already triggered a fresh run because `ci.yml` includes `edited` in its `pull_request` trigger types — rerun *that* run instead. Cost #4567 a full cycle on 2026-12-30.
- **UTC**: CI runs in UTC with clean installs; validate date/locale-sensitive suites with `TZ=UTC` locally.
- **prek auto-fixes**: pre-commit hooks modify files at commit time; re-stage and amend before pushing, or the first CI cycle tests the wrong bytes.

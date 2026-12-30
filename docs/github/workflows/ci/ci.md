# CI Workflow

| Workflow | Purpose |
|----------|---------|
| [`ci.yml`](../../../../.github/workflows/ci.yml) | Main CI pipeline (detect, test, package, release, dispatch CD) |
| [`app-mobile-e2e.yml`](../../../../.github/workflows/app-mobile-e2e.yml) | Native E2E orchestrator — resolves perushim input, plans runtime-balanced iOS shards, fans out Android and shared-build + planned iOS legs, merges iOS results |
| [`app-mobile-e2e-runner.yml`](../../../../.github/workflows/app-mobile-e2e-runner.yml) | Reusable native leg — one Android or single-shard iOS `build-and-run`, one iOS `build`, or one iOS `prebuilt-run` shard |
| [`shared-dockerize.yml`](../../../../.github/workflows/shared-dockerize.yml) | Docker image packaging |
| [`app-package.yml`](../../../../.github/workflows/app-package.yml) | App packaging (MSIX, AAB, IPA + asset packs/payloads) |
| [`shared-release.yml`](../../../../.github/workflows/shared-release.yml) | Release automation (tag, GitHub Release, trigger CD) |
| [`ci-data-deploy.yml`](../../../../.github/workflows/ci-data-deploy.yml) | Reusable data deployment and MySQL rehearsal checks |
| [`perek-images.yml`](../../../../.github/workflows/perek-images.yml) | Perek image tooling checks (path-scoped `devops/perek-images`, independent) |
| [`testflight-distribution.yml`](../../../../.github/workflows/testflight-distribution.yml) | TestFlight group distribution; also dispatchable for recovery |
| [`testflight-status.yml`](../../../../.github/workflows/testflight-status.yml) | Read-only inspection of the published iOS build (recovery aid) |
| [`codeql.yml`](../../../../.github/workflows/codeql.yml) | CodeQL analysis (independent check) |
| [`dependency-review.yml`](../../../../.github/workflows/dependency-review.yml) | PR dependency review (independent check) |
| [`dependency-submission.yml`](../../../../.github/workflows/dependency-submission.yml) | Dependency snapshot submission |
| [`version-bump-reconciliation.yml`](../../../../.github/workflows/version-bump-reconciliation.yml) | Hourly trusted safety net for version bumps skipped while the merge queue stays busy |
| [`xcode-mcpbridge-poc.yml`](../../../../.github/workflows/xcode-mcpbridge-poc.yml) | Diagnostic PoC for Xcode's mcpbridge device driver (dispatch only) |
| [`pr-artifacts.yml`](../../../../.github/workflows/pr-artifacts.yml) | Unprivileged `pull_request` trigger for PR context artifact publication |
| [`pr-artifacts-publish.yml`](../../../../.github/workflows/pr-artifacts-publish.yml) | Trusted `workflow_run` publisher for metadata-only PR context artifacts |

## Triggers and concurrency

### Explicit pull request creation

Contributors and assigned agents open pull requests explicitly and choose
whether the work is a draft or ready for review. Publishing a branch does
not open a pull request.

The two former branch-publication workflows were disabled repository-wide
and removed with their scripts and tests on November 17, 2026. Historical
branches can still contain those workflows, so keep their GitHub workflow
IDs `216311524` and `421128633` inactive. Re-enabling them would allow old
branch activity to recreate completed or deliberately closed work.

`ci.yml` runs on `push` to `master`, on `pull_request` to `master`, on
`merge_group` (merge-queue validation), and on `workflow_dispatch`. The
concurrency group `ci-<event>-<pr-or-run-id>` cancels superseded runs of the
same pull request only; `master`, dispatched and merge-queue runs are unique
groups and are never cancelled by this rule.

### Pull request context artifacts

`pr-artifacts.yml` is only the unprivileged `pull_request` trigger half of
PR context publication. It has empty workflow and job permissions, does not
check out or execute the pull request head, and does not upload an artifact or
other attacker-controlled claim. Its successful completion exists solely to
create the trusted `workflow_run` signal consumed by
`pr-artifacts-publish.yml`.

The publisher runs from the trusted default-branch commit and is the only
half with write access, job-scoped to `pull-requests: write`. It derives the
head repository, branch, commit, actor and pull-request references from the
trusted `workflow_run` payload, never from a cross-boundary artifact, claim,
or legacy environment input. A target must exactly match that trusted head
identity; ambiguous or stale matches are skipped. Fork-origin runs, whose
`workflow_run.pull_requests` list is empty, use a bounded creation-ascending
`state=all` API search for exact-head candidates, stopping at the first pull
request created after the source run. Because the list endpoint does not expose
close/reopen intervals, every exact-head pull request that already existed when
the source run started counts in the uniqueness check. Publication proceeds
only for exactly one such candidate and only while that candidate remains open.
This can skip artifacts for reused fork branches, but it cannot redirect one to
a same-head sibling. The rendered artifact is bounded, metadata-only Markdown
and does not run or replace CI verification.

### Explicit service release recovery

The manual `release_recovery` choice defaults to `none`, which retains the
ordinary dispatch/check behavior. `admin`, `bulletin`, or `admin-and-bulletin`
may rebuild and release only the selected services. This is available only
on protected `master` at its current exact commit, after the latest normal
master **push** CI run for that same commit and its Cross Module CI gate
have succeeded. A failed, pending, PR, queue or earlier-commit run cannot
supply that approval.

Recovery selects the services' existing checks, native package validation
and current-run packaging. Admin always runs its full E2E suite regardless
of impact-selection defaults. The existing Cross Module CI and successful
package conditions still gate release. Website, API, native app, data and
perushim releases remain push-only; selecting recovery does not force their
module flags or native test suites.

The shared release flow rechecks current master before tag publication and
before exposing a verified draft. It downloads the selected **current-run**
artifact by numeric ID and verifies its Actions ZIP digest. It then hashes
the extracted canonical package separately and publishes
`release-recovery-admin.json` or `release-recovery-bulletin.json` alongside
that package. The receipt binds the source commit, selected modules, normal
green CI proof, recovery run/attempt/workflow, Actions archive ID/name/ZIP
digest, and contained package name/size/digest. CD receives one nested
`recovery` field, preserving the repository-dispatch key limit; no package
from a failed run is reused.

Published releases retain their original artifact/provenance on reruns;
drafts resume through the existing serialized module release path. Normal
collision handling and successful-release version bumps also apply to the
selected recovered services. A version bump can legitimately advance
master after publication, so CD retains the existing version/source and
deployment-ledger freshness checks rather than requiring source SHA to
remain the exact current master forever. Recovery additionally verifies
the published receipt and the actual selected package bytes.

The main workflow calls `ci-data-deploy.yml` when data-deploy tooling,
manual migrations, the Lambda handler or package pin, or its workflow inputs
change. Cross Module CI requires the called workflow to succeed when selected.

## Pipeline Stages

### 1. Setup & Detection

- **Setup Environment Variables** (`setup_env`): one consolidated
  control-plane job resolving tool versions (e.g. Playwright) and module
  paths used by every other job, plus two detection layers that share the
  same runner instead of acquiring one each for seconds of API work:
  - Baseline availability: checks which trusted `master` artifacts exist
    (name-filtered REST lookups) and emits one availability flag per
    baseline; each consumer then fetches the baseline directly by name
    through the REST API — same-run artifacts still resolve through ordinary
    `actions/download-artifact`. Covered baselines:
    per-module coverage (`{website,api,app,bulletin,admin,data}-coverage.master`),
    perushim data (`perushim-data-sql.master`,
    `perushim-sqlite-v2-indexed.master`) and per-platform app E2E coverage
    (`app-e2e-coverage.master.{android,ios}`).
  - Docker image availability: checks the GHCR Sefaria MongoDB image
    (tagged by the git tree hash of `data/sefaria/mongodb-docker`) and
    computes `can_publish_sefaria_mongo` (fork PRs get a read-only token
    and cannot push to GHCR).
- **Determine Changes** (`determine_changes`): one job running
  [`determine-changes.ts`](../../../../devops/github/ci/determine-changes.ts),
  which diffs the event's base revision (merge parent for PRs,
  `merge_group.base_sha` for the queue, `before` for pushes) and emits
  `<module>_module_changed` / `<module>_ci_changed` for every module.
  - `module_changed` means released content changed → package/release/bump.
  - `ci_changed` additionally covers test-only and tooling paths
    (`ciOnlyPattern`, `extraCiPattern`, `ciPaths`): a change that only touches
    tests or CI runs the module's checks but must not ship a release
    (#2210/#2132 — e.g. `web/bible-on-site/tests/**`,
    `app/BibleOnSite.Tests*/**`, `app/mobile-e2e/**`).
  - `.github/workflows/ci.yml` and `devops/github/ci/determine-changes.ts`
    normally behave as shared CI inputs and conservatively select every module.
    When their diff is wholly inside one job block or one module-routing entry,
    the router attributes it to that job's/entry's owning module instead; job
    ownership must be the same before and after the edit, and every ambiguous
    or structural edit remains shared. In merge-queue validation, ambiguous
    edits to these two orchestration files do not repeat every module lane that
    each queued pull request already ran; an exactly owned lane still runs so
    its required check exists. Perushim generation remains selected because
    CI-only Perushim inputs are deliberately queue-only. This scoping never
    changes `module_changed`.
  - `app_ios_swift` is a CI-only migration module: every `app-ios/**` path
    matches its `ciOnlyPattern`, so scaffold work runs the native Swift lane
    while `app_ios_swift_module_changed` remains false. It has no packaging,
    shared-release, version-bump, TestFlight, or deployment caller, and the
    MAUI `app` module keeps owning the store release path during the rewrite.
    Because the lane consumes no local composite action, setup-js/lcov-only
    changes do not spend scarce macOS runner time on it. The root
    `.swiftlint.yml` is an explicit CI path because the lane and Codacy share
    that SwiftLint contract. Renovate tracks the workflow's SwiftLint version
    and archive hash as one `github-release-attachments` dependency.
  - `docs_only` (#3621) means every touched path is an inert root
    `docs/` file or a module documentation path listed in the router
    **and** no module check fired. When it is true, the heavy validation
    surface skips — the independent suites (`database_backups`,
    `transcription_ci`, `perushim_data`) and every module job — so docs-only
    PRs, master pushes and queue entries cost only detection, the cheap
    unconditional guards, and the status-resolution tail.
    The workflow-policy, repository-root-evidence and migration-dashboard
    guards never depend on the classification outcome: they run as steps of
    the unconditional `determine_changes` job, which no `if` can skip, and
    they execute on every event because a classification bug or malicious
    diff must not be able to bypass them. Their execution order is part of
    the contract — the root-evidence scan is pure Node stdlib and runs
    immediately after checkout and Node setup, before any dependency
    lifecycle script (`setup-js`) or in-repo routing code can mutate the
    git index it inspects; the remaining guards validate the checked-out
    files themselves, which the pull request inherently controls. The
    detection tier (`setup_env`, carrying both availability detectors) still runs,
    and the prerequisite gate always evaluates their results so a failed
    detector cannot ride a skipped check to green. A missing coverage
    baseline keeps its normal recovery path: `baseline_recovery_required`
    re-fires the owning module job (and
    `build_sefaria_mongo_docker` mirrors every consumer trigger so a
    recovery run never waits on an image nobody built), while the checks
    for suites that stay skipped keep their docs gate inside the gate
    script. Renames still count both paths, `docs/aws/**` is
    operational source (CloudFormation, Lambda, nginx) that never
    qualifies, and source/script/manifest formats under `docs/` (e.g. the
    device-tests POC) are never documentation. A merge group whose
    combined delta includes non-documentation work is not docs-only, so
    the queue's conservative force-all still validates it.
- **Build Sefaria MongoDB Docker Image** (`build_sefaria_mongo_docker`):
  publishes the Data integration-test MongoDB image to GHCR, tagged by the git
  tree hash of `data/sefaria/mongodb-docker`, only when that tag is missing.
  Fork PRs receive it as a run artifact instead.

### 2. CI Jobs (Conditional)

Each module job runs only when its trigger fires: the module changed OR its CI
paths changed OR the module's trusted baseline is missing (a missing baseline
forces a full recovery run that republishes it). `needs` results are checked
explicitly (`always()` + `!failure()`) so a skipped prerequisite cannot
silently green a suite.

`app_android_ci_changed` is deliberately not a module-release flag. It selects
the isolated Kotlin scaffold for `app-android/**`, its reusable workflow, or
the central workflow/routing inputs that can invoke it, without selecting the
MAUI `app` module. The reusable lane runs host-unit tests in each enabled
debug/internal/production-shaped build lane, detekt Kotlin static analysis,
Android lint, and the debug assembly. The scaffold can therefore block merges
without entering MAUI packaging, store-release, version-bump, or mobile-e2e
lanes.

`ubuntu-latest` is a floating GitHub-hosted alias, not an Ubuntu version pin.
Jobs whose toolchain contract depends on an exact Ubuntu userspace use explicit
labels (`ubuntu-26.04` for x64 and `ubuntu-26.04-arm` for ARM64); jobs on the
floating alias must remain compatible with whichever generally available image
GitHub currently serves.

| Job | Key | Module | Tests |
|-----|-----|--------|-------|
| Website CI | `website_e2e` | `web/bible-on-site` | Lint, unit, E2E (coverage) — dev-server E2E, no production build |
| Website Performance | `website_performance` | `web/bible-on-site` | Lighthouse + production build / standalone server |
| API CI | `api_e2e` | `web/api` | Lint, fmt, unit, E2E (llvm-cov) |
| Admin CI | `admin_ci` | `web/admin` | Lint, typecheck, unit, E2E (coverage), local S3/RustFS checks |
| App CI | `app_ci` | `app` | Lint, unit, integration (coverage) |
| App Mobile E2E | `app_mobile_e2e` | `app` | Reusable → [`app-mobile-e2e.yml`](../../../../.github/workflows/app-mobile-e2e.yml) — Appium suite on Android + iOS (see below) |
| App iOS native audio CI | `app_ios_ci` | `app` decoder (app-owned manifest verified by the website suite) | **PR and merge queue only** — Playwright WebKit/Chromium recitation checks; `skipped` accepted elsewhere |
| App iOS Swift package CI | `app_ios_swift_linux_ci` | `app-ios` | **PR and merge queue only** — strict toolchain `swift-format` and pure-Foundation SwiftPM tests on `ubuntu-26.04` inside a digest-pinned official Swift Ubuntu 26.04 (`resolute`) container; never packages, releases, or uploads artifacts |
| App iOS Swift scaffold CI | `app_ios_swift_ci` | `app-ios` | **PR and merge queue only** — pinned strict SwiftLint, unsigned simulator build, and single-simulator XCTest unit/UI contract suites on `macos-26` (the MAUI e2e/packaging lanes stay on `xcode-27` — the .NET 11 iOS workload builds only against Xcode 27.2); never packages, releases, or uploads artifacts |
| Native Android CI | `native_android_ci` | `app-android` validation-only scaffold | Reusable → [`ci-app-android.yml`](../../../../.github/workflows/ci-app-android.yml) — Gradle host-unit tests in every enabled build lane, detekt Kotlin static analysis, Android lint, and debug assembly; no MAUI package or release work |
| Bulletin CI | `bulletin_ci` | `web/bulletin` | Lint, fmt, unit (coverage) |
| Data CI | `data_ci` | `data` | Lint, unit, integration (Sefaria MongoDB image) |
| Recitation alignment and RustFS | `recitation_ci` | `data`/`website` decoder | Alignment invariants, preprocessor, deploy-routing and RustFS storage tests |
| Perushim Data | `perushim_data` | `data/sefaria/pipelines/perushim-view` plus bundled-scripture inputs | Producer job — verifies the checked-in tanah-view SQLite against the canonical JSON/current generators, then regenerates `perushim-data-sql` + `perushim-sqlite-v2-indexed` artifacts consumed by website/app jobs |

**Differential E2E selection (#2085, shadow mode):** every E2E job downloads the
suite's coverage-tree baseline and computes a selection manifest while the
suite still runs everything (`select`/`baseline-download` +
`collect-playwright`/`collect-appium`, all in
[`devops/github/ci/e2e-impact/`](../../../../devops/github/ci/e2e-impact/) and
[`devops/e2e-coverage-trees/`](../../../../devops/e2e-coverage-trees/)).
Selection **enforcement is opt-in**: only the mobile workflow exposes
`e2e_selection_mode=enforce` / `force_full_suite` inputs. See
[E2E impact selection](../../../tests/app/e2e-impact.md) and the
[coverage-tree spec](../../../devops/e2e-test-selection.md).

### 3. Cross Module CI (`cross_module_ci`)

- **Check Prerequisites** — the required merge gate, failing closed:
  - The control-plane jobs (`determine_changes`, `setup_env`) must
    succeed — module jobs skip silently when they fail, so an unchecked
    failure would pass untested. Because the policy guards run as steps
    inside `determine_changes` and the availability detectors inside
    `setup_env`, these two results also enforce every cheap guard and
    detector on every event: diff classification can never switch them off.
  - Every suite whose own trigger fired (`<module>_module_changed`,
    `<module>_ci_changed`, or a missing coverage/Docker-image baseline) must
    report `success` — a failed, skipped, or cancelled triggered suite still
    blocks the merge. Only a suite whose trigger did not fire may pass untested.
  - `app_ios_ci` (native audio) and `app_ios_swift_ci` (rewrite scaffold) run
    on PRs and merge-queue entries only, so `skipped` is accepted on other
    events. When either lane's own module or CI trigger fires on a PR or queue
    entry, the gate requires that exact lane to succeed.
  - `package_api` / `package_bulletin` / `package_admin` must succeed on every
    non-`push` event (PR, merge queue, dispatch) where that module's
    `module_changed` or `ci_changed` fired — the release Docker build is a
    pre-merge check.
  - `native_android_ci` is required whenever `app_android_ci_changed` fired;
    it is validation-only, so it has no coverage, package, or release tail.
  - `recitation_ci` is required when data/website-affecting changes exist;
    `perushim_data` must succeed when the pipeline changed or a perushim
    baseline is missing.
- Restores per-module coverage — from the module job's own run artifact when
  it ran, else the `*.master` baseline fetched by name through the REST API.
- Merges the **app** report's three layers — unit + integration + per-platform
  mobile E2E (`merge-lcov.mts --relocate app/BibleOnSite/ --hits-only`):
  executed-hit records union in, the instrumented build's larger zero-hit
  universe is dropped so it cannot inflate the flag's denominator (#2271);
  a successful `app_mobile_e2e` must contribute both platform reports.
  The combined report is stored as `app-coverage.<run>` and, on master,
  replaces `app-coverage.master`.
- Runs the devops test suites (`bun run test:version`, `determine-changes`,
  `e2e-impact`, `e2e-coverage-trees`, `codecov-report-state`,
  `bencher-comparison` tests).
- Publishes per-flag coverage to Codecov (`website`, `api`, `app`, `bulletin`,
  `admin`, `data`) and the cross-module merge to Codacy, then
  polls Codecov's report state (`codecov-report-state.mjs`) — distinguishing
  pass, explicit fail, and unresolved/outage paths.
- `website_publish_test_results_to_codecov` uploads the website's JUnit
  results as a Codecov `test_results` report.

All Codecov coverage and test-results uploads use `CODECOV_BRANCH_OVERRIDE`.
For `merge_group`, this is the complete `github.ref_name`, preserving the
`gh-readonly-queue/master/...` branch. The CLI otherwise
[reduces that name to `master`](https://github.com/codecov/codecov-cli/blob/main/codecov_cli/helpers/ci_adapters/github_actions.py),
so even an early JUnit upload can move the README badges to a synthetic commit
with no coverage report. Queue reports now remain on their queue branch.

For every other event the override is empty, preserving the action's native
PR head SHA, fork/tokenless handling, and push/dispatch identity. A normal or
admin merge gets a new `master` report from the **actual merged SHA** in its
`push` run; it does not reuse or wait for a queue report. This also prevents a
late queue upload from replacing that report. If master CI is still pending
or fails before coverage publication, that commit still has no valid baseline;
merging early does not create coverage evidence. Existing coverage thresholds
and failure gates continue to apply. The README badge URLs stay branch-based.

### 4. Packaging and pre-merge builds

`package_api`, `package_bulletin` and `package_admin` also run on PR, merge-queue and dispatch
events whenever their module's `module_changed` or `ci_changed` fires. Those
runs execute the exact release Docker build (same Dockerfile, `web` context,
BuildKit with `type=gha` layer cache) but skip every artifact upload, so nothing is released
or deployed; `cross_module_ci` gates them under the same triggers. Any
Dockerfile under a module dir counts as `module_changed`; the shared
`web/.dockerignore` context, `shared-dockerize.yml` (API) and
`web/api/entities` (compiled into the Bulletin image) count as `ci_changed`.
`Package Website Preview` checks the native ARM64 image against local MySQL
fixture data on same-repository PRs, merge-queue events and manual runs from
other refs. The preview job has no AWS OIDC permission. Fork PRs run the
credential-free architecture checks. `Package Website` uses the production
database through SSM and temporary RDS access on `master` pushes and manual
runs from `master` that trigger packaging. `master` pushes publish the
corresponding release. Website Performance also validates the app before merge.
The website build uses the daemon's docker driver, so the large image lands
directly in the local image store instead of making an export/import round
trip through a docker-container builder. No remote dependency cache is
maintained: native dependency installation is cheaper than the cache transfer
and builder cleanup. The database-backed `builder` stage always runs fresh
(`--no-cache-filter`).

The production package job normally removes its temporary database ingress in an
`always()` step. If its hosted runner disappears, that step cannot run.
[`rds-build-access-cleanup.yml`](../../../../.github/workflows/rds-build-access-cleanup.yml)
therefore also cleans access after CI completes, using trusted default-branch
code and the existing deployment role. One serialized cleanup sweeps every
tagged build lease on the `tanah-mysql` security groups: a newer completion
supersedes the queued run without losing coverage, because each sweep revokes
the leases of **all** completed attempts, not only its trigger's. It verifies
the exact repository, workflow, attempt and every completed job of each owning
build before using AWS credentials on its rules, then rechecks each rule's
ownership before revoking its exact ID and confirming absence. Active attempts
and foreign rules are preserved. No new IAM permission, database credential,
service setting or public URL is needed.

Shared website packaging also uses the dedicated
`ci-rds-build-access-lock` branch as its strongly serialized holder registry.
The branch head's commit message records the mutex owner, each shared security
group rule ID, and the builds holding that rule. Joining and leaving packaging
jobs update that registry inside the same compare-and-swap lock transaction;
EC2 holder tags are only backup/recovery metadata, so a stale tag read never
decides whether the final holder may revoke access. Before reusing a registered
rule, a packaging grant rechecks that rule ID under the same lock. A confirmed
missing rule is replaced through the ordinary grant path while the registered
holder set is carried onto the replacement; an inconclusive AWS read fails
before any mutation instead of discarding those holders. Both
`shared-dockerize.yml` and `rds-build-access-cleanup.yml` therefore require
`contents: write` for the GitHub token even though the registry holds no
source content. If the branch is absent, the first mutually exclusive registry
operation bootstraps it with an empty tree and root state commit. Do not delete
or rewrite the branch while any CI run can still package the website: doing so
discards the authoritative holder set. If the branch becomes corrupted, first
cancel or drain website packaging, then delete only that branch and dispatch
the cleanup sweep; the sweep bootstraps an empty registry and uses the EC2
backup tags conservatively while recovering completed leases. Restoring
`contents: read` prevents new shared packaging grants before their first AWS
mutation and must be treated as a CI access outage until the write permission
is restored.

For an older completed run, manually dispatch **Clean completed CI database
access** with its exact `run_id` and `run_attempt` — or leave both empty to
sweep every stale lease. Repeating a completed cleanup is harmless. Incomplete
metadata or changed ownership fails the job without guessing. Reverting the
cleanup workflow disables independent recovery while retaining the package
job's ordinary cleanup.

| Job | Kind | Output | Purpose |
|-----|------|--------|---------|
| Package Website | `shared-dockerize.yml` | Docker `.tar.gz` | AWS ECS |
| Package API | `shared-dockerize.yml` | Docker `.tar.gz` | AWS ECS |
| Package Admin | inline | Docker `.tar.gz` | AWS ECS |
| Package Bulletin | inline | Lambda `.zip` | AWS Lambda |
| Package App | `app-package.yml` (needs `perushim_data`) | MSIX + AAB + IPA + iOS asset packs (`.aar`) + payloads | Stores / TestFlight |

### 5. Release (Master `push` only)

- `release_website`, `release_api`, `release_admin`, `release_bulletin`,
  `release_app` — each requires `cross_module_ci` + its `package_*` success,
  runs `shared-release.yml`: tag + GitHub Release + `repository_dispatch` to
  the module's CD event (`deploy-aws` / `deploy-bulletin` / `deploy-app`).
  The app release hands five artifacts to CD: MSIX, AAB, IPA, asset packs,
  payloads (see [CD](../cd/cd.md)).
- `release_data` — resolves the pinned SQL archive (this run's perushim
  artifact or the bound master baseline) and dispatches `deploy-data`.
- `bump_versions` — after any release, publishes the next version bump on
  master (`[skip ci]`), with collision-retry publication when a tag exists
  elsewhere. Because a direct master push invalidates every in-flight
  merge-group validation, the publisher first waits for the merge queue to
  be empty (bounded by a 45-minute budget inside the 60-minute job) before
  pushing; if the queue never empties, the publication is skipped with a
  warning instead of invalidating that validation. The hourly trusted
  `Version bump reconciliation` workflow reconstructs and retries a missed
  publication behind the same gate. See
  [version-verification.md](../../version-verification.md).

#### Pending API recovery

A failed master run can leave real API changes unpublished. A later CI-only
repair has no API files in its push diff, so event-diff selection alone would
never rebuild that pending release. On master pushes where API content was not
already selected, [`pending-api-release.mjs`](../../../../devops/github/ci/pending-api-release.mjs)
compares the checked-out API tree with the immutable tag commit of the latest
published canonical API release. Drafts, prereleases and bare tags are not a
published baseline. Delivery metadata must agree with the tag when present.

Only the API package's own manifest and source-less lockfile version are
normalized. Dependencies, source, build inputs, file modes, additions and
deletions remain meaningful; an automatic version-only bump cannot trigger a
new release. Real unpublished changes with an equal or newer API version select
fresh API checks and packaging. An equal version reaches the existing
`shared-release` tag-collision guard, which skips publishing and deployment for
that run and requests a retry version bump on master. The bumped run must pass
fresh quality gates before releasing under its new tag. Other module flags stay
unchanged, and all existing Cross Module CI, release and CD provenance guards
still apply. Nothing promotes an artifact from a failed source run.

Available pinned commits are reused. A missing commit is fetched without
changing repository history depth; depth-limited fetches are restricted to
checkouts that were already shallow.

The lookup is read-only and fails the selection job on metadata, provenance,
fetch or a changed source whose version is older than the published release.
It runs only as a fallback on master pushes; ordinary API-change pushes retain
their existing version-collision path.
Removing the reconciliation step and its API output ORs disables this recovery
without changing the ordinary release path. Its regression suite runs in the
selection job on every CI event.

## Native E2E (`app-mobile-e2e.yml` + `app-mobile-e2e-runner.yml`)

The reusable orchestrator composes one orchestration layer over reusable legs:

```
plan_android     (select -> runtime plan -> android-matrix)
android_shard_N  (runner: build-and-run, needs plan_android)
merge_android    (always(), needs every planned shard)
plan_ios         (select -> runtime plan -> ios-matrix)
build_ios        (runner: build, needs plan_ios; skipped for a one-shard plan)
ios_shard_N      (runner: prebuilt-run, needs build_ios + plan_ios;
                  one-shard plan: build-and-run)
merge_ios        (always(), needs every planned shard)
```

- **Leg contract** ([`app-mobile-e2e-runner.yml`](../../../../.github/workflows/app-mobile-e2e-runner.yml)):
  Android shards run on `ubuntu-latest` with a warm AVD snapshot
  (booted emulator + state, keyed by the config recipe +
  `KVM-EMU-PACKAGE`/`SDK-PACKAGE`, saved only on trusted pushes);
  iOS legs run on `xcode-27` (arm64, Xcode 27).
  A `plan_ios` plan with several shards is split into a single shared build
  plus independent `prebuilt-run` shards (#2263); a one-shard plan builds and
  runs on one runner, acquiring the serialized fleet once (#4257); Android plans its shards in
  the same control plane. Each leg lives inside its own slice of
  `app/.artifacts/mobile-e2e/<platform|ios-shardN>/`, so per-leg caches,
  diagnostics and merge artifacts never collide.
- **Shared iOS build** (#2266): for multi-shard plans, `build_ios` compiles the app once, uploads
  `app-mobile-e2e-build.<run>.ios`, each shard restores it byte-for-byte and
  rewrites embedded `artifact_upload_base_url`/`artifact_key`/`run` markers
  (`rewrite-shared-app-runtime-markers.mjs`) before validating the runtime
  directories against the build's checksum manifest.
- **Sharding** (#2263): each platform's plan job selects the affected cases
  once and assigns them to runtime-balanced shards. Matrix entries carry the
  encoded assignment to their runners, so legs execute exactly their
  `case-manifest.json` without a control-plane artifact download. Union
  validation in `merge-runner-shards.mjs` proves no planned scenario is
  dropped or duplicated before any merge output is trusted.
- **Merge legs** (`merge_android`/`merge_ios`): require every planned shard's
  pilot `success`, verify each shard's manifest equals its plan assignment
  and the disjoint union covers the planned run set, merge per-shard LCOV
  into `app-e2e-coverage.<run>.<platform>`, then publish the complete
  `*.master.<platform>` baselines only when the merged evidence is
  `complete` — and only on a `push` to `master`; a `workflow_dispatch` does
  not refresh baselines. Diagnostic/provisional per-test artifacts are still
  uploaded from PR runs, but never as baselines.
- **Session lifecycle per leg** (#2248/#2253/#2255): resolve/simctl-create the
  device → start async boot + shared state restore in parallel with node/bun
  restore, Appium/WDA agent prep, and (iOS) shared-build download → the pilot
  waits on every started gate before `Run ... shard`. The harness keeps one
  Appium session per xUnit device-collection and replays the identical
  per-test wipe inside it (terminate → remove → install → activate), so only
  a transport failure builds a fresh WDA session. A supervisor watchdog plus
  per-test/batch deadlines bound runaway legs; cleanup captures diagnostics,
  deletes the cloned device, and reports the bounded outcome.
- **Perushim input** (`perushim_notes_sqlite_artifact`): the Android legs and
  the iOS build package the same `perushim-sqlite-v2-indexed`
  catalog/notes pair `package_app` ships — this run's artifact via
  `actions/download-artifact` when the pipeline regenerated it, else the
  `master` baseline fetched by name through the REST API.

## Cache and reuse strategy

Mobile caches are owned by the native runner legs (plus `actions/cache` inside
`ci.yml` for NuGet). The NuGet leg of dependency submission shares the mobile
Android workload-pack cache identity so its merge-queue restore can reuse the
same multi-GB payload; a cold master submission also publishes that exact key,
because mobile-e2e is module-gated and can go for long stretches without a
cache-writing leg. Gradle dependency submission disables action-managed cache
restoration: each base/head snapshot job is ephemeral, and the disabled path
does not load the action's proprietary enhanced-cache provider. The bun store
cache shared by every JS job preamble in
`ci.yml` and the `cd-*` workflows is centralized in the
`.github/actions/setup-js` + `.github/actions/save-bun-store` composite
actions. Keys are derived on every leg by `hash-native-deps.mjs`
/ `nuget-cache-key.ts` (bounded `hashFiles` — the manifest file is hashed
directly when the file enumeration budget would be exceeded, #2184). Save
policy differs per cache: NuGet, node_modules and iOS `obj` intermediates save
only on `refs/heads/master`; the AVD snapshot, Android SDK and Android mobile-e2e
MAUI workload caches are event-gated (`!= pull_request && != merge_group`, so a
dispatch on any branch may save); the iOS simulator state saves whenever the
quiesce step succeeds — its key is content-scoped (toolchain id + device
recipe), so a PR save can only rewrite the state that same key already
describes. iOS legs do not cache MAUI workload packs: installing them from
NuGet is faster than restoring the archive.

| Cache | Key content | Notes |
|-------|-------------|-------|
| NuGet | `nuget-key-mac` recipe (maui package families + versions) | Restored on every leg |
| `app/mobile-e2e/node_modules` | `node-modules-<node>-<bun-lock sha>` | Exact hit skips `bun install --frozen-lockfile` |
| MAUI workloads | OS/architecture + .NET SDK + workload id + workload-set version | Exact-key restore only; the Android Linux key is shared with NuGet dependency submission, and cold master submissions can seed it |
| `BibleOnSite` obj + NuGet intermediates | `obj-<deps>-<stamp>` recipe | `app/BibleOnSite/obj` itself is excluded — stale signed intermediates break codesign |
| iOS simulator state | toolchain id + device recipe + `tests.sqlite` signature | `Finish ... simulator setup` replays ownership/battery flags, `simctl bootstatus`, validates the clone |
| Android AVD state | config recipe + emulator/SDK package stamps | One snapshot: booted state, system certs, resolved marker |
| Android SDK | license fingerprint + `SDK-PACKAGE` recipe | Save trusted pushes only |
| Playwright browsers | `playwright-<version>` (+ webkit variant for `app_ios_ci`) | Version pinned by `setup_env` |
| Docker LCOV image | BuildKit layer cache `lcov-cli` (type=gha) | Built per leg by `.github/actions/lcov-image`; ~seconds on cache hit |

Toolchain identity is stamped into every key via
`compute-ios-toolchain-id.mjs` / `hash-native-deps.mjs`, so Xcode/macOS/Node
drift invalidates caches instead of restoring mismatched state.

## Architecture
![ci](./ci.svg)

## Known Issues & Workarounds

### Reusable Workflow Result Evaluation Bug (GitHub Actions)

**Issue Reference:** [#1065](https://github.com/bible-on-site/bible-on-site/issues/1065)

**Problem:** GitHub Actions has a known issue where jobs depending on reusable workflows may be incorrectly skipped, even when the reusable workflow completes successfully. The `needs.X.result` and `needs.X.outputs.*` values don't propagate reliably in all cases.

**Symptom:** Release jobs (or other downstream jobs) get skipped with no clear reason, even though their upstream packaging jobs ran successfully.

**Workaround:** Use `always()` combined with explicit result checks in the `if` condition:

```yaml
# ❌ DON'T - May cause job to be skipped incorrectly
if: ${{ needs.package_website.outputs.module_version != '' && ... }}

# ✅ DO - Reliable pattern
if: ${{ always() && needs.cross_module_ci.result == 'success' && needs.package_website.result == 'success' && needs.package_website.outputs.module_version != '' && ... }}
```

**Rule: When Adding New Jobs That Depend on Reusable Workflows:**

1. **Always use `always()`** at the start of the `if` condition
2. **Explicitly check `.result == 'success'`** for ALL upstream reusable workflow jobs
3. **Then add your business logic conditions** (outputs, branch checks, etc.)

**Example - Adding a new release job:**
```yaml
release_new_module:
  name: Release New Module
  needs: [setup_env, determine_changes, cross_module_ci, package_new_module]
  # Note: Using always() + output check as a workaround for reusable workflow result evaluation issues (see #1065)
  # Also verify cross_module_ci and package_new_module passed to ensure quality gate
  if: ${{ always() && needs.cross_module_ci.result == 'success' && needs.package_new_module.result == 'success' && needs.package_new_module.outputs.module_version != '' && needs.determine_changes.outputs.new_module_module_changed == 'true' && needs.setup_env.outputs.is_master_branch == 'true' && github.event_name == 'push' }}
```

**Affected Jobs:** `release_website`, `release_api`, `release_admin`, `release_bulletin`, `release_app`

### Release Docker builds must run before merge (#2292)

**Incident:** [#2291](https://github.com/bible-on-site/bible-on-site/pull/2291)
bumped both Rust Dockerfiles to `rust:1.99.1-alpine` while that tag's manifest
list only had a `linux/arm64` image. Master run
[38809061508](https://github.com/bible-on-site/bible-on-site/actions/runs/38809061508)
failed both Package API and Package Bulletin at `FROM`: `no matching manifest
for linux/amd64 in the manifest list entries`. The PR
([38806417211](https://github.com/bible-on-site/bible-on-site/actions/runs/38806417211))
and merge-queue ([38807727130](https://github.com/bible-on-site/bible-on-site/actions/runs/38807727130))
runs were green because `package_*` only ran on master `push`, and the module
CI jobs build natively with `cargo`, never pulling the Dockerfile base image.

**Rule:** a release build path (Dockerfile, base image, build context) must
be exercised before merge. A packaging job that only runs on master `push`
needs a non-`push` validation run that skips publication, gated in
`cross_module_ci` under the job's own module/CI triggers.

### Draft release lookup and recovery

GitHub's release-by-tag endpoint returns published releases. For an interrupted
draft, use the authenticated, paginated release listing to find the exact tag;
authorization and transport failures must stop recovery. After the release action
uploads assets, use its numeric release ID to read and publish that draft only
after local files match every expected uploaded asset's size and digest.

Rerunning the same source resumes its draft. A published release retains its
original artifacts, source CI run and attempt. A different source using that
version must take the normal collision bump; never move its tag or overwrite its
published assets.

If an older workflow still uses the published-only endpoint and cannot resume its
draft, verify the original passing source quality, tag/source/attempt metadata,
Actions archive IDs and hashes, and all release asset bytes before publishing by
ID. Then rerun only the failed release jobs: their published-release path replays
the original payload and lets the normal CD guards and queued master version
publisher finish recovery.

See [GitHub's release API](https://docs.github.com/en/rest/releases/releases) and
validate changes with `bun run test:version` in `devops`.

TestFlight delivery reads the app identity, marketing version, and build number
from the published IPA and checks that exact iOS build through Apple's API.
An existing valid build resumes distribution without another binary upload.
Processing builds are polled; rejected builds and API errors fail the delivery.
If an earlier recorded delivery exists and Apple cannot confirm its build, a
retry does not upload again. Keep the original uploader error visible and use
the read-only **Inspect TestFlight build** workflow to inspect the published
release before recovery. The normal source, quality, freshness, and deployment
ledger guards still apply to every production write.

After a verified upload, app CD calls the separate **Distribute TestFlight build**
workflow. It specifies the iOS platform and both the exact app version and build
number. Upload and distribution have independent `app-ios` and `app-ios-beta`
deployment records. A distribution error fails its own job and record while
preserving the verified upload's success.

Retry distribution alone by manually running that workflow on `master` with the
published `ios_artifact_name` and its source `ci_run_id`. This recovery shares
the app CD lock, retains the source/quality/freshness guards, and verifies Apple's
exact build through the published IPA. It contains no binary upload step. A
successful repeated distribution skips all writes; a superseded release also
skips recovery. This implements
[issue #1183](https://github.com/bible-on-site/bible-on-site/issues/1183).
See [Apple's build query](https://developer.apple.com/documentation/appstoreconnectapi/get-v1-builds)
and [Fastlane's upload/distribution options](https://docs.fastlane.tools/actions/pilot/).


## Obsolete merge-group cleanup

A deleted queue branch, or one reused for a rebuilt replacement group, can
leave its old CI run queued or running. CI currently assigns each merge-group
run a unique concurrency key, so normal PR supersession does not remove these
runs. Reusing one queue-ref name for a replacement head does not make the
older run current.

`reap-obsolete-merge-groups.yml` runs `--apply` with `actions: write` when a
merge lands on `master`, validation starts, or a queue branch is deleted. It
consumes trusted default-branch code and GitHub metadata, never a candidate
checkout or artifact. The `push` event is the direct merged-PR signal: every
merged PR lands there, including fork PRs, and its checkout is the trusted
merge commit. GitHub restricts `pull_request_target` on public repositories
unless an Actions policy allows it, so this controller deliberately does not
use that event. Run starts reconcile validation that starts after the merge,
including re-runs that do not emit a `requested` event, without a scheduled
polling job or a separate credential. Because every pass reconciles the whole
active inventory across `queued`, `in_progress`, `requested`, `waiting`, and
`pending` runs, `requested` is intentionally absent as a second lifecycle
trigger; `in_progress` still catches that validation before its
capacity-constrained jobs consume scarce runners. The wider inventory matters
because concurrency-gated jobs otherwise escape cleanup while their containing
run waits to compete for capacity.
The merged-PR and unmerged-queue passes use independent job concurrency
groups. Each pass serializes its own pending events without interrupting a
running cancellation; a merged-validation pass cannot evict the queue pass's
pending work.
Validation of the controller itself uses normal PR concurrency to cancel
superseded test jobs.

`cancel-merged-pr-runs.mjs` cancels active PR, merge-group and native PR quality
runs whose associated PRs have merged. It covers every workflow, reads active
status inventories concurrently and validates each immutable run again before
cancellation. Each inventory page is a separate bounded `gh api --include`
request so multi-page pagination cannot consume one child process's whole 10s
deadline. When a broad paginating inventory is crowded by this maintenance
workflow's own `workflow_run` rows, the scan switches to exact validation-event
scopes for that burst. Active inventories are not atomic snapshots: their
`total_count` can change while runs start or finish. Malformed pages, failed
requests after the bounded transient-read retry, and counts above GitHub's
1,000-result filtered-search limit stop the pass. Later native events
reconcile status transitions. Independent association reads are batched, while
mutable commit associations are read again at the final fence. A fresh queue
fence protects each small cancellation batch rather than being repeated once
per candidate.
Master pushes, releases, dispatches, open PRs and commits still
referenced by the live queue are preserved. A merged PR's unfinished checks
are redundant validation; its normal master CI and deployment remain
independent, including after an administrative merge. Unknown associations
and incomplete queue visibility prevent cancellation. A durable intent
journal precedes each normal cancel request; an uncertain result is read
once and never retried or force-cancelled.
GitHub can return HTTP 409 even for a run displayed as queued when its backend
has not admitted the run yet. That run is recorded as deferred after the same
identity-checked reconciliation, and the remaining candidates are processed.
A later native event checks it again. Permission, transport and other provider
errors remain failures; the controller does not force an unavailable transition.

A candidate must belong to this exact repository and CI workflow, retain its
original run/ref/head identity, and appear in no current queue head or base.
Its exact queue ref must either be absent or point at a different replacement
head. An existing same-head ref still preserves the run because branch deletion
can lag a live validation. Complete bounded pages and two fresh proofs are
required. This older, separate pass only handles unmerged queue entries;
merged validation belongs to the merged-PR pass described above. Only a
positively verified merged PR is reused across candidates in one pass —
an irreversible state — while open or unmerged results are reread at every
fence. Already executing candidates are tried before older non-admitted
entries so HTTP 409 deferrals cannot consume the bounded POST budget ahead
of cancellable active work. Before starting a candidate, the pass reserves
normal-budget capacity for both proofs and the POST; when those fit, the
essential reconciliation read fits in its separate reserve. Insufficient
remaining capacity is a bounded `request-budget` skip rather than a sweep
failure. Unknown identity, incomplete topology, API errors and races fail
closed. The unmerged controller caps requests and permits at most two
accepted or uncertain cancellations per invocation. A confirmed
scheduler-admission HTTP 409 is not a cancellation and does not consume
that blast-radius budget, while cancellation POSTs remain capped at three
per invocation, matching the unchanged request budget's worst-case capacity.
The controller never force-cancels or retries a mutation.

The cleanup job requires a successful fsynced intent journal before every
POST and retains one outcome-reconciliation read, so unknown outcomes are not
retried. It uploads its proof artifact even after failure. For read-only
inspection, both helpers support `--dry-run`. Rollback changes the job to
that mode and restores `actions: read`; exact stale builds can still be
cleaned up manually after the same current-state checks.

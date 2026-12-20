# Module Version Bumps

Module versions are never bumped in pull requests. PR and merge-queue checks validate
the proposed code without requiring a version change.

After a module releases from `master`, the `Bump Versions` job increments its version
on `master`, including the website. The bump is pushed with `[skip ci]`, so master
normally holds the next unreleased version and the next merge can release it directly.
The app build-number consistency check in `devops/check-app-version.py` remains active.

Any push to `master` invalidates every in-flight merge-group validation, so before
pushing, the job waits until the merge queue is empty (confirmed by two consecutive
GraphQL reads). The wait is bounded at 45 minutes within the 60-minute job; if the
queue never empties, the bump is skipped with a warning rather than invalidating
that validation. A version bump is never urgent on the scale of a validation cycle.
The hourly `Version bump reconciliation` workflow is the safety net for a skipped
or otherwise missed publication. It reconstructs each module's missing normal or
collision-retry bump from the exact current-version tag: a published tag with no
later release-input change needs only bookkeeping, while release-input changes
after a published, draft or bare tag need a collision retry. An unchanged draft
or bare tag can still resume the same release content, so reconciliation leaves
it to that recovery path. Publication then uses the same empty-merge-queue gate.

If a release tag already exists but belongs to another commit, the release job warns,
skips tag creation and release, and sets `needs_bump`. The master bump job then increments
that module together with other required bumps, without `[skip ci]`. That push starts a
new CI run for the bumped module, which can package and release its new version. The
release workflow dispatches CD only for the exact tag commit, so retry runs do not deploy
the colliding release.

Hosted Renovate needs no version-bump configuration. It updates dependencies normally;
module version bumps happen only after releases on `master`.

## App platform build numbers

`ApplicationDisplayVersion` is the shared marketing version (e.g. 5.1.0). Each
platform also carries a store build number in `ApplicationVersion`:

- **Android, iOS and MacCatalyst** share one large integer:
  `major*10^7 + minor*10^5 + patch` (5.1.0 → 50100000). Android versionCode continues
  the Play Store numbering that started above 40000017; Apple CFBundleVersion must
  never regress, so the same encoding keeps it increasing across minor and major
  bumps even though the semantic patch resets to zero.
- **Windows** keeps `ApplicationVersion` at 0. MSIX merges it with the display
  version into a 4-part package version (`5.1.0.0`), and the Microsoft Store
  reserves that trailing revision component — the Nuke packer also pins it to 0.
  Because the marketing version leads, packages stay strictly increasing across
  minor bumps (`5.1.0.0` > `5.0.224.0`).

`devops/check-app-version.py` (pre-commit and CI) enforces this derivation and the
`devops/github/ci/bump-module-versions.ts` rewriter applies it, so an automated
patch bump like 5.1.0 → 5.1.1 advances every build number and never reintroduces a
zero or regressing counter.

## Concurrent releases and deployment

CI packages an immutable commit, creates its module tag and GitHub Release, and
dispatches CD with that commit and CI run ID. Deployment also requires that source run's
`Cross Module CI` to have passed. The master version bump follows the
release/dispatch; CD can still be running when the bump is pushed. CD never builds
from the bump commit or reads the next version from the moving master branch.

Release jobs queue per module, master bumps queue repository-wide, and CD queues
per production target with `cancel-in-progress: false` and `queue: max`. GitHub's
default single pending slot would otherwise cancel an older waiting job even with
`cancel-in-progress: false`. The maximum queue retains up to 100 pending jobs;
queue arrival order is not commit order. See
[GitHub concurrency syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#concurrency).

Each bump publication fetches master and tags, calculates its edits from that
head, and pushes without force. If another merge wins the push, it discards only
its own disposable CI bump commit and recalculates against the new master instead
of rebasing stale version edits. Authentication/policy failures remain failures.
Late collision retries skip a module when its latest tag already contains their
source commit. Normal release bumps remain idempotent and retain `[skip ci]`;
collision retry pushes run CI.

Inside the CD queue, a guard verifies the artifact's CI run, source SHA and release
tag. A newer published version supersedes an older queued dispatch. Data has no
version tag: a newer successful `Release Data` job or durable successful data deployment
supersedes older SQL dispatches, including when the newer CI is subsequently rerun.
Data checkout also uses the dispatching commit SHA, so its migration scripts and
SQL artifact come from the same CI run. API failures stop deployment.

## Recovery

A release is a draft until all required assets are uploaded and verified by name,
size and the GitHub SHA-256 digest when available. Missing files, partial uploads
and API failures stop publication and CD. Rerun the failed CI jobs to finish a tag-only
or draft release. Draft recovery uses the current passing CI build of the exact tag commit and
updates its delivery metadata. Downloads pin immutable archive IDs and verify
their SHA-256 checksums. Published assets are never replaced by a rerun.

Versioned CD downloads the published GitHub Release assets, not mutable CI artifacts:
a full CI rerun may rebuild the same artifact name, but cannot change the binary CD
uses. Release notes retain the exact source SHA, CI run ID, version and dispatch
payload. Rerunning a completed release replays that payload and finishes any missed
version bump. Legacy releases without this metadata advance the version on recovery
but do not automatically replay a dispatch.

Each CD target records its attempt and completion in GitHub Deployments. Repeated
successful deliveries skip production writes. App completion is separate for Android,
Windows and iOS, so rerunning a failed platform does not upload the successful platforms
again. Failed or interrupted attempts remain visible and retryable. This is completion
tracking, not a distributed transaction with the stores: if a runner or status write
fails after a store accepts an upload, inspect the store's version/build before retrying.

Normal bumps and collision retries publish together, with CI enabled only when an
unreleased collision actually needs packaging. Later collision requests reuse a retry
commit that already contains their source, preventing duplicate master builds. If that
retry CI fails, repair it and rerun its failed jobs; further collision requests do not
hide the failed run by continuously increasing versions.

For a failed dispatch, rerun the failed dispatch job or the release workflow. For a failed
CD, rerun failed jobs in that CD workflow. Queues retain at most 100 pending jobs; overflow,
manual cancellation, expired CI artifacts during draft recovery, and exhausted five-attempt
bump publication retries still require explicit recovery from the visible failed/cancelled
run. The workflow never force-pushes master or rolls production back automatically.

## CI reruns and SQL archive identity

Published release metadata records the original CI run and attempt. CD verifies the latest Cross Module CI result at or before that attempt, so a failed full rerun cannot invalidate already published binaries. A failed-jobs-only rerun can reuse its unchanged successful quality gate. A newer failed quality gate never inherits an earlier pass.

Data dispatches carry an immutable SQL artifact ID, SHA-256 archive digest, commit SHA, and CI attempt. CD verifies the archive's source, expiry, and checksum before accessing production. Data completion records include that artifact ID, allowing a new archive from a CI rerun to deploy while repeated dispatches of a completed archive are skipped. Successfully deployed later attempts also prevent older SQL from replacing them.

Legacy data dispatches using `refs/heads/master` resolve to their validated master push CI commit, never the current moving branch. Without an artifact ID they are bound once to a verified archive only if the source CI has never been rerun. After a rerun, their original SQL cannot be proven: use the new Release Data dispatch with an immutable artifact ID. Completed pinned SQL deliveries remain no-ops after archive expiry. Incomplete deliveries with deleted or expired archives fail visibly; they never fall back to replacement SQL.


## Handover from older workflows

An older master `bump_versions` job checks out current master but invokes separate
released/retry CLI steps. The publisher recognizes only that existing master push
job and handles both modes together with safe retries. It emits no edit summary,
so the older workflow skips its commit/rebase/push steps. Other callers retain
file-only behavior unless they explicitly request publishing.

Before merging this change, drain any production CD runs and version-bump jobs
already running with older code. To recover a historical CD failure after the handover, issue a fresh dispatch
from a current master release workflow so the new guards execute. Rerunning an old
CD run reuses its historical workflow code and does not acquire these new guards.

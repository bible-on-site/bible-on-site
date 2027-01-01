# Delivery Rule

For repository change, build, or fix tasks, including taking over an existing pull request, own delivery through verified merge by default. Validate the changes, commit and push them, and open or update the pull request. Merge once all required checks and reviews pass for its current head, all actionable findings are resolved, and authorization and repository policy permit it. Treat auto-merge and the merge queue as pending until the remote confirms the pull request was merged into the intended base. Record the merge commit. Stop short only when the user explicitly requests review before publication or a hard blocker prevents pushing or merging. Report the blocker and the exact remaining action.

Check the complete CI and review state, including workflow results and check annotations, coverage and quality reports, bot and issue comments (including Codacy), submitted reviews, and every review thread. Investigate failures and feedback against the current head. Fix each actionable finding, record evidence for findings that do not apply, and resolve addressed threads. Push corrections and repeat these checks after each push, before merging, and when verifying delivery.

When several tasks or pull requests are in flight, execute this delivery loop through the pipelined workflow in `.devin/skills/throughput/SKILL.md`. CI checks are event-driven milestone sweeps rather than foreground blocking, independent tasks run in parallel lanes (subagents with isolated worktrees), and failures or flaws unrelated to the in-flight change are handed to delegated subagents or detailed tracked issues instead of stalling the pipeline. The delivery outcome is unchanged: every change merges verified, and every flaw ends fixed or tracked with an owner.

Take responsibility for the overall quality of this project and every flaw encountered while working on it. Investigate and fix flaws whether they are related to the current request, predate the task, appear in another module, or are found by tests, CI, review, or direct inspection. Do not leave a known flaw merely because it does not block the pull request or was caused elsewhere. Validate and deliver each fix through the repository's normal commit, push, CI, and merge process. Stop with a known flaw unresolved only if the user explicitly defers it or a hard blocker prevents a fix; report the evidence and exact remaining action.

For changes limited to README files, skip local test suites. Commit and push, then request merge without waiting for optional CI. Follow any required checks or merge queue through verified merge.

# Task Permissions

For a task the user assigns, you may grant the local tool, Docker file-sharing, and workspace access permissions needed to complete and validate that task. Keep each grant scoped to the task and follow platform security prompts and repository policy. Do not ask the user to repeat this authorization.

You may use computer access to click buttons, enter values, and operate controls outside the active document or webpage, including browser controls, dialogs, and operating-system prompts, when needed for an authorized task. Follow the platform's requirements for any step that needs the user's direct participation.

# Worktree Isolation

Use a dedicated Git worktree for every task unless the entire task can be completed using API calls alone. Create or reuse a worktree belonging to the current task before changing repository files or running builds. Do not switch branches or modify files in another task's checkout. After delivery, archive the task's managed worktree or remove its unmanaged worktree.

# Data Ownership

Application content belongs in the database. Treat the Rust db-populator and local population scripts as temporary bootstrap and test tooling, not as a source of production content. Populate the local database from production with `sync-from-prod`; make lasting content changes through the database deployment or admin editing path. Do not add production place or article content to the Rust populator just to make it appear locally.

# Hebrew Text and Source Formatting

Use plain Hebrew letters in source references, separated by spaces, with no commas, geresh, or gershayim: `יהושע י א`, `יהושע כג א`, `שמואל ב ה ו`. Use the regular ASCII hyphen `-` for source ranges, such as `בראשית ל ו-ח`. Apply this consistently across the website, admin, native app, previews, and exports.

Use the regular ASCII double quote `"` in Hebrew UI text and abbreviations, such as `תנ"ך`, rather than typographic quotes or Hebrew gershayim `״`. Use the regular ASCII apostrophe `'` when an apostrophe is needed. Use the regular ASCII hyphen `-` rather than Hebrew maqaf `־` or typographic dashes in authored text. Preserve the biblical maqaf `־` in canonical scripture with taamim, and preserve database content at rest; accept legacy punctuation when parsing existing references and normalize their display.

Use Hebrew calendar dates and years in user-facing Bible On Site content, including portrait captions, attribution, previews, and exports. In the study calendar (`לוח לימוד`), a Gregorian date or year may appear as a secondary date alongside the primary Hebrew date. Preserve original source records and machine-readable dates.

# Dependency Upgrade Rule

For a dependency upgrade task, refresh every dependency kind within the user's requested scope: direct packages, transitive packages and lockfiles, toolchains, build images, CI actions, and related configuration. Make the code and test changes needed to work with current releases. Defer an upgrade only when a concrete, substantial incompatibility in the current open-source ecosystem makes alignment impractical. For each deferral, create a follow-up issue and link it beside the pin and in the corresponding Renovate rule. Do not defer merely because the upgrade requires repository code changes.

# Pull Request Branch Sync

Sync a pull request branch with its base only when both conditions hold: the current head has no green CI result, and there is an actual merge conflict. A branch being behind its base is not, by itself, a reason to sync.

# Coverage Gates

Codecov enforces per-module project coverage with `threshold: 0%`: a change may not lower any flag below its target. Targets (`codecov.yml`): website 99%, app 98.5%, api 97%, bulletin 90%, admin 86%, data 84%. The unflagged `codecov/project` check is informational only. Codacy additionally gates pull requests on diff coverage (70%).

Keep every touched module at or above its target: add or extend tests before pushing rather than after CI fails. Do not lower targets, raise thresholds, or misuse `istanbul ignore` comments to bypass a gate.

# Performance Failures

Do not increase timeouts, retries, sleeps, polling budgets, or hang-watchdog limits to make a failing or slow operation pass. Treat a timeout as evidence: reproduce it, measure the critical path, and fix the underlying algorithm, blocking work, contention, or delivery defect. Keep the existing interaction deadline as a regression check. A timeout change is permitted only when the user explicitly requests it after seeing the root cause and measured tradeoff.

# Visual Change Evidence

When a change affects user-visible UI, show before/after evidence in the pull request description and when reporting the result to the user: screenshots, screen recordings, or captured device/emulator frames. Prefer real captures from the app's own e2e artifacts over mockups.

Upload that evidence as issue/PR attachments or CI artifacts and link to it. Do not add the evidence files to Git.

For Android emulator frames use `app-android/tools/evidence-capture.mjs` rather than hand-rolled adb sequences. Capture the `internal` build type — the debug variant is a contract-probe shell without the product surfaces. The tool uninstalls before installing because `adb install -r` can report success without replacing a divergent build, relaunches cold per surface instead of pressing BACK (over-pressing exits the app into the launcher), and fails fast when the package vanishes mid-run. Multiple agent lanes share this machine's emulators, so keep capture sequences short and prefer a dedicated serial; verify no other lane is mid-test before installing. When evidence needs a master comparison build in a scratch worktree, `git worktree lock` it — unlocked scratch worktrees can be reaped by hygiene automation mid-capture.

# Artifact and Evidence Approval

Never commit or push artifacts or validation evidence into this repository without prior, explicit approval from **DoradSoft** for the particular materials and repository destination. This includes **before/after pictures**, other screenshots, recordings, traces, logs, generated reports, handoff bundles, downloadable archives and source/font snapshots. The restriction applies to every branch and directory, including module-scoped `docs/evidence/`; existing tracked evidence is not permission to add more.

Use issue/PR attachments, CI artifact storage or the appropriate release assets instead. Do not create a branch or PR just to host artifacts or evidence. A request to implement work, validate it, provide evidence or hand it off does not by itself approve checking those materials into Git. When DoradSoft explicitly approves an exception, record the approval and its exact scope in the PR description; do not infer or manufacture approval.

# Documentation Scope

Repository documentation describes features, processes and other **current state**, or **plans for future state**. Do not add implementation diaries, PR/change summaries, historical before/after writeups, past-state diffs or delivery/test-run reports as repository documentation. Keep task history and validation results in the issue, PR or CI record.

A historical comparison is allowed only when it is needed to explain an **important decision and why it was taken**. Keep it limited to that rationale. This documentation exception does not authorize committing artifacts, screenshots or other evidence; explicit DoradSoft approval is still required for those files.

# Pull Request Merge Authorization

Dorad grants Codex standing authorization to merge pull requests in this repository without requesting separate or per-PR approval. This includes AWS-related pull requests and subsequent revisions of their AWS-impacting changes. This merge authorization supersedes older per-PR AWS merge-approval requirements and auto-merge restrictions in repository documentation. Honor any explicit user request to review a particular task or pull request before merging.

AWS-related pull requests include infrastructure/IaC, IAM and networking, DNS/CDN/cache behavior, S3 access and public asset URLs, deployment workflows, production resource settings, and cost optimizations. Validate and push the changes, address actionable review feedback, and explain their production and backward-compatibility impact with rollback. Codex may merge them directly or use auto-merge under repository policy without additional approval from Dorad.

Production stability and backward compatibility of existing public and crawled URLs take priority over cost savings. Apply live AWS changes only within the user's explicit authorization, after verifying the target account, current state, validation and rollback.

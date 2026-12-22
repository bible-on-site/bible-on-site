# Copilot Instructions

## Documentation References

| Topic                | Documentation Path     |
| -------------------- | ---------------------- |
| **Practices**        | `docs/practices/`      |
| Repository Structure | `docs/repo-structure/` |
| GitHub CI/CD         | `docs/github/`         |
| AWS Infrastructure   | `docs/aws/`            |
| App Development      | `docs/app/`            |

## Known Workarounds

- **Terminal**: prepend a leading space to every command (temporary bug) — ` cd /path && command`.
- **Windows `nul` files**: delete before committing (`find . -name "nul" -type f -delete`).
- **Branches**: verify the branch does not already exist on remote before pushing (see `docs/practices/git.md`).
- **Quotes**: never use the Hebrew gershayim `"` — use ASCII `"`, escaped or encoded as the file format requires.
- **Non-interactive CLI on Windows**: no `gh ... --watch` in Git Bash (it reopens an alternate buffer and hides auditable output) — use REST/GraphQL snapshots or redirect the watcher to a file. Set `GH_PAGER=cat GH_FORCE_TTY=0 PAGER=cat` and `AWS_PAGER=''`.
- **MINGW path conversion**: prefix colon paths and leading-slash arguments with `MSYS_NO_PATHCONV=1` (e.g. `git show "origin/master:path"`, SSM names starting with `/`), or use the repository's root-level SSM names.

## Dependency & CI Maintenance

- **Validate a dep refresh locally before pushing** — CI runs in UTC with a clean `bun install --frozen-lockfile`:
  1. `cd web/bible-on-site && TZ=UTC bun run test:unit` — hebrew-date/tzeit tests (e.g. `constructTsetAwareHDate`) pass in local timezones but fail under UTC when date libs change.
  2. `bun install --frozen-lockfile` in **every** touched npm module (especially `web/admin`) to catch `package.json`/lockfile drift before the Dockerized CI jobs do.
  3. For .NET majors, `dotnet restore app/BibleOnSite.Tests/BibleOnSite.Tests.csproj` — catches `NU1605` downgrades without mobile workloads.
- **Renovate grouped "all non-major" PRs are risky**: their lockfile maintenance can drop transitive optional deps, breaking the Dockerized `bun install --frozen-lockfile`, and they auto-merge and re-break master. The `wasm32-wasi` chain (`@emnapi/*`, `@napi-rs/wasm-runtime`, `@tybys/wasm-util`) is anchored as `optionalDependencies` in `web/admin` and `web/bible-on-site` `package.json` so it cannot be pruned — keep those entries when the packages update. Other optional chains can still drop: if a grouped PR shows a lockfile-only diff, run `gh pr merge <n> --disable-auto`, then supersede with a hand-built branch carrying only the real dep change plus regenerated lockfiles. Admin CI and Website CI run "Verify Lockfile Sync With Packaging npm" (`bun install --frozen-lockfile` inside `node:26.10.0-alpine`); keep that step and verify Linux optional dependencies after lockfile updates.
- **Never regenerate lockfiles on Windows**: `bun install --lockfile-only` on Windows silently drops `libc` fields (and can drop `license`) from native-binary entries (`@img/*`, `@swc/*`, `@next/swc-*`, `@parcel/watcher-*`, `@unrs/*`, `@biomejs/*`), so Linux `bun install --frozen-lockfile` then installs both glibc and musl variants. Regenerate inside the `node:26.10.0-alpine` packaging image, or copy master's lockfile and patch only the bumped entries' `version`/`resolved`/`integrity`/`dependencies`.
- **Held dependencies** (authoritative list in `renovate.json`): the app's `macos` runner <26 and Appium drivers (vulnerable deps bundled in upstream tarballs; #1995). Website coverage plugin 0.0.33 requires Next 16.4 canary's newer SWC host, MongoDB uses its `bson-3` feature for BSON 3, and admin uses patched Nitro beta instead of the older nightly alias. Keep `.nvmrc` in sync with `engines`.
- **Module versions**: never bump module versions in pull requests. After a module releases on master, the release workflow bumps its version on master; if its version tag already belongs to another commit, a retry bump triggers a new master CI run. Keep `.csproj` build-number consistency with `python devops/check-app-version.py`.
- **CDs** (Bulletin / RDS / App) run from `repository_dispatch` in the release pipeline, never manually, so fixes land on the next release. The `db-populator` Lambda is external to this repo — diagnose via CloudWatch (`/aws/lambda/bible-on-site-db-populator`).

## Tool Learning Protocol

Check `.github/tool-registry.md`; if the entry is missing or outdated, research it (Context7 `resolve-library-id` → `get-library-docs`, official docs, GitHub), record tool/version/date/learnings there, then apply them.

## Quality Ownership

- **Never ignore a compiler or linter error/warning** — keep 0 problems in VS Code.
- **Never dismiss a test failure**: find the root cause (your change? environment? flaky?) and fix it — or hand it to a tracked owner (subagent or detailed issue filed per the issue rules) with the evidence, while the pipeline continues. Never call it "unrelated" and move on without an owner.
- **Never leave anything red, and never _assume_ a red is fixed.** Every red signal (CI, merge queue, CD for AWS/Bulletin/RDS/App, README/Project Status badges, Uptime Robot, codecov) is yours until **verified green with freshly observed evidence** or **tracked with its true current status**:
  1. **Track with evidence** — record the artifact (run ID, PR, issue, badge) and re-query the source of truth (`gh run list`/`gh run view`, badge endpoint, AWS). Report the status you observed, never the one you expect.
  2. **Diagnose before acting** — separate real failures from stale/transient ones (expired artifact, idle Lambda, OIDC hiccup) and from red herrings (`digest-mismatch` is an _input_ of `actions/download-artifact`).
  3. **Fix at the source** when it is in your control (code, config, workflow, reachable infra).
  4. **Only green is resolution.** A CD/badge reflects its latest run, so a merged preventive fix does not clear it; if clearing depends on a future release/dispatch/external action, say plainly it is **still red** and keep it tracked — and if you are blocked externally (Store submission, prod deploy confirmation, expired artifacts), file a tracked issue **and** state the exact action needed.
  5. **Never mask a red** — no `continue-on-error`, no inflated codecov `coverage.range`, no re-deploying stale artifacts. Prevent recurrence when the cause was systemic (e.g. too-short artifact retention).
- Check CI/PR status yourself with evidence; never ask the user to watch or confirm. When checks are green and policy allows, merge (or enqueue) yourself and verify the post-merge state.
- Client components in `web/bible-on-site` are forbidden unless explicitly requested.
- When the user's intent is clear, continue with the next aligned step instead of asking "next steps?".

## GitHub Issue Creation

See [instructions/github-issues.instructions.md](instructions/github-issues.instructions.md): every issue needs Priority + Difficulty + Type + Component labels and the matching project (App #4, API #3, website #2, Data #5, Admin #6).

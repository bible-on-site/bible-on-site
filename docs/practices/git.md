# Git Practices

## Pre-commit Hooks

The repository uses pre-commit hooks run by [prek](https://prek.j178.dev/) (a Rust drop-in for pre-commit reading the same `.pre-commit-config.yaml`):

| Item | Location |
| ---- | -------- |
| Configuration | `.pre-commit-config.yaml` at repository root |
| Python venv | `devops/.venv/` |
| Tool configurations | `devops/pyproject.toml` |

**Git hook installation**: prek installs the repository's git hooks itself (`prek install --hook-type pre-commit --hook-type post-commit`), wired into `devops/setup-dev-env.mts`. No Husky/npm hook layer remains.

### Running Hooks Manually

```bash
# Activate the Python virtual environment
source devops/.venv/Scripts/activate  # Windows
source devops/.venv/bin/activate      # Unix

# Run a specific hook
prek run <hook-id> --all-files
```

### Adding a New Pre-commit Hook

1. Add the repo and hook configuration to `.pre-commit-config.yaml`
2. Add any tool-specific configuration to `devops/pyproject.toml` under the appropriate `[tool.*]` section (if it cannot be inlined in `.pre-commit-config.yaml`)

When modifying the pre-commit process, always update `docs/devops/pre-commit.md` to reflect the changes.

## Git Workflow

### Manual Commit Process

When committing changes:

1. **Before committing**, review staged changes for PII (Personally Identifiable Information) such as AWS account IDs, API keys, passwords, email addresses, or other sensitive data. Use `git diff --cached` to inspect.
2. After `git commit`, pre-commit hooks may apply auto-fixes (e.g., formatting, import sorting)
3. Before pushing, always check for unstaged changes: `git status`
4. If pre-commit modified files, stage and amend:
   ```bash
   git diff-tree --no-commit-id --name-only -z -r HEAD | xargs -0 git add -- && git commit --amend --no-edit
   ```
   (Only re-stages files from the original commit; `-z`/`xargs -0` preserves whitespace-bearing and non-ASCII paths)
5. Only push after confirming no uncommitted auto-fixes remain

### Automatic Process (Copilot/Agents)

Copilot and agents follow the same workflow as above but should:

1. Always check for PII before committing
2. After committing, check `git status` for any auto-fix changes
3. If changes exist, stage and amend automatically
4. Verify clean working tree before pushing

### Branch Management

Use a dedicated Git worktree for every task unless the entire task can be completed using API calls alone. Create or reuse a worktree belonging to the current task before changing repository files or running builds. Do not switch branches or modify files in another task's checkout. After delivery, archive a managed worktree through the app or remove an unmanaged worktree and prune its registration.

**Before pushing to a branch**, always verify the branch doesn't already exist on remote (it may have been merged/deleted):

```bash
# Check if remote branch exists
git ls-remote --heads origin <branch-name>

# If empty output: branch doesn't exist, safe to push
# If output exists: branch exists, investigate before pushing
```

**Why this matters:** Pushing to an already-merged branch can cause conflicts and confusion. If the branch already exists:
1. Check if it was merged (PR closed)
2. If merged, create a new branch with a different name
3. If not merged, apply the branch sync rule below

### Pull Request Branch Sync

Start new branches from the intended base. Sync an existing pull request branch with its base only when both conditions hold: the current head has no green CI result, and there is an actual merge conflict. Being behind the base is not sufficient. When syncing is necessary, inspect the overlapping changes, resolve conflicts preserving both sides where appropriate, validate the resolution, and push with a clean tree.

### Pull Request Management
- Always create a new branch for each feature or fix
- Pull request is automatically created when publishing a branch
- The auto-create-PR runs as a GitHub Action and takes a short while after the push. **Do not immediately `gh pr create`** — it will collide with the auto-created PR. Instead, wait and check the Actions run (`gh run list --branch <branch>` / look for the "Auto Create PR" workflow), then locate the PR with `gh pr list --head <branch>`. Only create one manually if the workflow finished without producing a PR.
- The auto-created PR uses the commit message as its body; update it afterwards with `gh pr edit <number> --body ...` if a fuller description is warranted.
- **The agent owns the repo end-to-end and merges PRs itself** once the required checks are green and every review comment is triaged. Dorad assigns tasks and reviews plans and expensive/hard-to-reverse decisions — surface those for approval before proceeding (e.g. prod RDS/schema deploys, destructive infra changes), but do not wait for a human to merge routine work.
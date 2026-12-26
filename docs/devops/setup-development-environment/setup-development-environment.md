# Setup Development Environment

Any new developer or agent wanting to contribute to the project should follow these steps to set up their development environment.

## Prerequisites

To download necessary tools, clone the repository, and install dependencies, you need network access.

**Note:** You should clone into a path WITHOUT spaces to avoid issues when compiling native modules.

You'll need the following tools:

- [Git](https://git-scm.com)
- [Node.js](https://nodejs.org), version == 26.10.0
  - If using `nvm`, consider updating your default Node installation with `nvm alias default <VERSION>`
- [Python](https://www.python.org/downloads/) == [3.14.0, 3.14.2]
  - Make sure `python` can run from a command line prompt without error
  - Your Python version may not come with all the proper utilities. It is recommended to install the `setuptools` package (`pip install setuptools`); otherwise, you may encounter difficult-to-debug errors.
- [MySQL](https://dev.mysql.com/downloads) 9.7.4 CLI tools and a local 9.7.4 server
  (installed directly or run with Docker Compose)

For API development, you'll also need:

- [Rust](https://www.rust-lang.org/) == 1.98.1

For App development, you'll also need:

- Android Toolset
  The easiest way to install the following is from the SDK Manager, which is integrated in [Android Studio](https://developer.android.com/studio):
  - SDK Platform - Android 15.0 ("VanillaIceCream") - API Level 35
  - SDK Tools:
    - Android SDK Build-Tools - 35.0.0 + 35.0.1
    - Android SDK Command-line Tools - 17.0
    - Android Emulator - 35.3.11
    - Android Emulator hypervisor driver (installer) - 2.2.0
    - Android SDK Platform-Tools - 35.0.2
  - Headless alternative (no Android Studio): install the `cmdline-tools` zip under `%LOCALAPPDATA%\Android\Sdk\cmdline-tools\latest`, then use `sdkmanager` for `platform-tools`, `emulator`, `platforms;android-36`, `build-tools;36.0.0`, `system-images;android-36;google_apis;x86_64` and `extras;google;Android_Emulator_Hypervisor_Driver`. Acceleration: when a Hyper-V hypervisor is active (`Get-CimInstance Win32_ComputerSystem` → `HypervisorPresent=True`), the emulator accelerates via WHPX and no driver is needed; otherwise install AEHD once elevated via `extras\google\Android_Emulator_Hypervisor_Driver\silent_install.bat`. Verify with `emulator -accel-check`. Create and boot an AVD: `avdmanager create avd -n <name> -k "system-images;android-36;google_apis;x86_64" -d pixel_7`, then `emulator -avd <name> -no-snapshot -no-metrics -noaudio`. See `.github/tool-registry.md` ("Android emulator (local Windows)") for the full recipe.
- MAUI Toolset
  - `dotnet workload install maui`

For website E2E/performance tests and API testing, you'll also need:

- [Playwright](https://playwright.dev/)
  - `bun x playwright install`

## Setting Up the Development Environment

1. Fork the repository (if you want to send PRs)
2. Clone the repository
3. From the project's root, execute `bun install`
4. From `./devops`, execute `bun install`
5. From `./devops`, execute `bun run setup_dev_env`

### Local backend and emulator

From the repository root, run `bun run backend`. It reuses a healthy API already
on port 3003, or starts Docker Desktop and builds the API and RustFS with Compose.
The API uses the existing MySQL development database from `web/api/.dev.env`;
MySQL must accept connections from Docker's host gateway. Set `DB_URL` to choose
another existing database. Populate local application content with `sync-from-prod`
as described below.

Run `bun run backend -- --compose-mysql` to start the Compose MySQL service
before the API. The API connects over TLS using the service name `mysql` inside
the Compose network. Host tools use the loopback port regardless of which port
the API uses inside that network.

If Docker Desktop cannot start, `bun run backend -- --native` runs the same API
with Cargo and the installed MySQL service. Leave that terminal running; Ctrl+C
stops the API process tree. No database population or Docker reset occurs during
startup. Docker services can be stopped with
`docker compose -f devops/docker-compose.yml --profile backend stop api rustfs`.

The Android emulator reaches the backend at `http://10.0.2.2:3003`. Debug emulator
builds choose this address automatically. The Windows app uses the configured API
or production by default; set `API_URL=http://localhost:3003` to preview local data.

### Data and MySQL dev database

To run MySQL in Docker, start the optional database service from the repository
root. The service listens only on loopback and stores data in a dedicated volume.

```bash
docker compose -f devops/docker-compose.yml --profile mysql up -d --wait mysql
```

If an existing MySQL server uses port 3306, set `LOCAL_MYSQL_PORT` before
starting the service or running the Compose launcher. Set `DB_URL` to use the
same port for host-side tools.

The development MySQL database is named **tanah-dev**. Bootstrap it (structure + sefarim/perushim; demo «הרב לדוגמא» articles are **not** loaded by default):

```bash
cd data && cargo make mysql-populate-dev
```

For bundled demo articles only (optional): `cargo make mysql-populate-dev-with-test-articles`.

The **admin** app (`web/admin`) uses **`tanah-dev`** when `DB_URL` is unset and `NODE_ENV` is not `production` (`src/server/db-config.ts`). Use `.dev.env` from `bun run dev` so `DB_URL` points at `tanah-dev`; avoid pointing dev admin at **`tanah`** unless you intend to edit the non-dev database.

For production-like data on demand:

```bash
AWS_PROFILE=AdministratorAccess-250598594267 aws sso login
AWS_PROFILE=AdministratorAccess-250598594267 node devops/setup-dev-env.mts sync-from-prod
```

This auto-fetches prod DB credentials from SSM and temporarily opens RDS access for your IP. See [Sync from production](../../../data/README.md#sync-from-production-optional) in `data/README.md` for details.

Sync uses the RDS CA bundle to verify the source. If production still uses MD5
for `tanah_article.content_hash`, sync into MySQL 8.4 until the SHA-2 migration
is applied.

### Keeping `bun run dev` cheap

`predev` skips work that already ran on this machine:

- **Shared asset download mirror** - `sync-from-prod` keeps S3 downloads in `~/.cache/bible-on-site/s3-mirrors/<region>/<bucket>` across worktrees, refreshing only changed files before uploading to local RustFS. Keep this directory to avoid paying to download the whole bucket again. A lock serializes mirror use; after a killed sync, verify the process exited before removing its empty `.lock` directory. See the [S3 cost reassessment](../../aws/s3-delivery-cost-2026-11-01.md).
- **Prod sync checkpoint** — the website's `predev` syncs `tanah-dev` from prod only when production data actually changed. Each sync records prod's per-table `UPDATE_TIME` watermark in the dev DB (`dev_sync_checkpoint`); `predev` then probes it with a single `information_schema` read via `node devops/setup-dev-env.mts check-dev-db-freshness`. No prod writes → skip indefinitely; any write → sync immediately. `node devops/setup-dev-env.mts sync-from-prod` always forces a full sync; `DEV_DB_SYNC_FROM_PROD=0` disables syncing entirely.
- **S3 seed check** — the admin's `predev` runs `cargo make s3-populate-dev` only when the dev bucket is empty (the RustFS volume is shared across worktrees). `bun run s3:populate:dev` forces a reseed.
- **Install skip** — the website's `predev` runs `bun install` only when `package.json`/`bun.lock` changed since the last install (hash stamp in `node_modules`), and refreshes the local [flip-book](https://github.com/doradsoft/flip-book) build via `USE_LOCAL_FLIP_BOOK` copy instead of rewriting `package.json` to a `file:` dependency. Discovery prefers a sibling `flip-book` checkout and supports existing `html-flip-book` folders. Once a copied override is active, website builds also refresh it from its recorded source checkout before compiling; `bun run flip-book:npm` restores registry files and retires the owned snapshot.
- **Lower OS priority** — `bun run dev` (dev-all) starts servers one priority notch lower so builds and watchers can't starve the machine. `--normal-priority` restores default behavior.
- **Shared Rust compilation cache** — installing `sccache` and setting `RUSTC_WRAPPER=sccache` reuses dependency builds across all worktrees and checkouts; otherwise every fresh worktree compiles the same crates from scratch.

### VS Code

Install recommended extensions:

![VS Code recommended extensions](images/vscode-recommended-extensions.png)

### Playwright

1. Install Playwright's Chromium:

   ![Playwright install step 1](images/playwright-install-1.png)

   ![Playwright install step 2](images/playwright-install-2.png)

2. Navigate to the Playwright view:

   ![Playwright view](images/playwright-view.png)

3. Click the configs configuration button:

   ![Playwright configs button](images/playwright-configs-button.png)

4. Check the following configs:

   ![Playwright configs selection](images/playwright-configs-selection.png)

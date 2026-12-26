# Startup, offline-first behavior, and connectivity recovery

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

The app is **local-first**: first readable navigation never waits for the
network. This spec defines the cold-start sequence, what is bundled versus
fetched, how offline starts behave, and what happens when connectivity
returns.

## 1. Startup sequence (cold start)

This sequence describes the pinned MAUI implementation. Native Android
and iOS must make the bundled Al Heperek faces available from first render,
including launch UI, per [text-display.md](text-display.md).

Evidence: [`Pages/LoadingPage.xaml.cs`](../../../app/BibleOnSite/Pages/LoadingPage.xaml.cs),
[`Helpers/StartupRefreshGate.cs`](../../../app/BibleOnSite/Helpers/StartupRefreshGate.cs),
[`App.xaml.cs`](../../../app/BibleOnSite/App.xaml.cs),
[`MauiProgram.cs`](../../../app/BibleOnSite/MauiProgram.cs).

1. Process start → `MauiProgram` builds the host: fatal exception channels
   are logged to console before termination; fonts (AlHeperek
   regular/semibold/bold, TaameyD, Fluent icons) register; the
   local-notification channel is created on Android/iOS when push is
   compiled in; preferences storage is wrapped in the sync-stamping
   decorator (see [preferences-and-sync.md](preferences-and-sync.md)); DI
   registers singletons.
2. `App.CreateWindow` creates the `AppShell` — whose root content is
   `LoadingPage`. The loading screen shows the logo, an animated book image,
   `מתחבר לפרק...`, and the app title `תנ"ך על הפרק` / `לימוד יומי` on the
   brand-primary background. It never reports an analytics screen.
3. `LoadingPage.OnAppearing` runs the bootstrap **once** (re-entry guarded):
   - starts `PerekDataService.LoadAsync()` immediately — it is pure local
     work (packaged-DB refresh + SQLite reads) with no network dependency,
     so it overlaps everything below;
   - `AppConfig.InitializeAsync()` — resolves the API/assets configuration
     (must finish before any API client resolves URLs);
   - `PreferencesService.Load()` — loads all preferences (see
     [preferences-and-sync.md](preferences-and-sync.md));
   - fire-and-forget (never blocking, order as written):
     `PreferencesSyncService.StartAsync()` (cloud sync; anonymous/local-only
     when offline), `PushNotificationService.ApplyEnabledPreferenceAsync()`
     (idempotent topic re-subscription covering reinstalls/token churn),
     `DailyPerekReminderService.ApplyEnabledPreferenceAsync()` (local
     reminder scheduling plus the one-time legacy-push retirement — see
     [notifications.md](notifications.md));
   - `StartupRefreshGate.StartAfterLocalSnapshotsAsync`: awaits **only**
     the three local reads — perek catalog load, starter cache load
     (`starter_cache.json`), moadim cache load (`moadim_cache.json`) — then
     starts the API refreshes of starter/moadim data fire-and-forget.
4. Whether the bootstrap succeeded or threw, `NetworkService.StartMonitoring()`
   runs and the app **always** navigates forward: `AppShell.CompleteStartup()`
   swaps the root content to the home screen (or reader, legacy model). The
   loading page can never be a dead end.
5. A bootstrap failure is logged to console and the app proceeds offline to
   the reader/home. The parallel perek-catalog load's fault is explicitly
   observed so it never surfaces as an unobserved task exception.

**Contract**: the network must never delay first readable navigation. API
refreshes start after the local snapshot reads (so fresh network data cannot
be overwritten by a slower cache read) but stay fire-and-forget.

## 2. What is bundled vs fetched

### Bundled in the installed package (offline-available from first run)

| Asset | File | Size class |
| --- | --- | --- |
| Tanah view database | `Resources/Raw/sefaria-dump-5784-sivan-4.tanah_view.sqlite` | ~36 MB |
| Commentary catalog | `Resources/Raw/sefaria-dump-5784-sivan-4.perushim_catalog.sqlite` | ~40 KB |
| Recitation catalog | generated `recitation-catalog.json` (gitignored, required for release builds) | small |
| Fonts | Native: Al Heperek Regular, SemiBold, and Bold; icons remain separate. Pinned MAUI: AlHeperek ×3, TaameyD, Fluent icons. | — |
| עשרת הדברות taamim data | `aseret-hadibrot.json` embedded | small |
| Recitation decoder HTML/JS + licenses | raw assets | small |

The **content** databases the app reads are copies in the app-data
directory, refreshed from the packaged assets by
[`Helpers/PackagedDatabase.cs`](../../../app/BibleOnSite/Helpers/PackagedDatabase.cs):

- Refresh rule: a `.srcver` sidecar marker
  (`{version}+{build}:{size}:{mtimeUtcTicks}`) proves the copy belongs to
  the installed app version — a match skips even opening the packaged bytes.
- Otherwise the packaged asset is hashed (SHA-256) against the existing
  copy; identical content is kept (and re-marked), different content is
  replaced atomically (`AtomicFile` — temp file + move).
- If the installation has no packaged database (unusual) an existing copy is
  retained — offline continuity beats freshness.
- Marker write failure is non-fatal (costs one re-hash next launch).
- The databases are opened **read-only**.

Schemas and content contracts: [data-contracts.md](data-contracts.md).
Commentary **notes** and recitation **audio** are deliberately **not**
bundled in release — they arrive through store extension packs, and debug
builds bundle them because local installs cannot reach store delivery. See
[extension-packs.md](extension-packs.md).

### Fetched from the API (never blocking startup)

| Snapshot | Cache file | Contents |
| --- | --- | --- |
| Starter | `starter_cache.json` (app-data) | durable starter revision, authors, article headers with per-article revisions, per-perek article counters (929 entries), article Hebrew-date overrides, reading metrics, active perek-illustration metadata |
| Moadim | `moadim_cache.json` (app-data) | the published מועדים catalogue with full detail |

Cache contract (both services share the pattern — evidence
[`Services/StarterService.cs`](../../../app/BibleOnSite/Services/StarterService.cs),
[`Services/MoedService.cs`](../../../app/BibleOnSite/Services/MoedService.cs)):

- `LoadCachedAsync` reads only the disk cache — never the network. A cache
  miss or parse failure simply means no data yet.
- `TryRefreshAsync` fetches the API; concurrent callers share one in-flight
  request; failure is log-only and **never clears the last good data**
  (memory or disk).
- A successful refresh is persisted **before** the load is reported
  complete, so an immediate offline restart can use it.
- `LoadWithRetryAsync` (interactive loads): cached data wins immediately and
  the API refreshes in the background; with no usable cache the caller
  awaits one bounded refresh (starter fetch timeout: 5 s) so an online
  first run can still render.
- Starter refresh is revision-aware: when memory/cache already carries the
  durable revision, a 2 s `GetStarterRevision` probe runs first. Equal
  revision plus a current-generation snapshot (one that carries the
  illustration field, even if empty) skips the full payload; changed,
  missing, or failed probes fall back to the compatible full `GetStarter`
  fetch. Probe failure never blocks startup because the refresh remains
  fire-and-forget after local snapshots.
- A successful starter refresh also removes article-body cache rows whose
  article disappeared or whose known revision moved
  ([articles.md](articles.md) §8).
- Cache writes are atomic (temp + move).
- The starter response also carries per-article reading metrics so the
  offline reader keeps its reading-time badges, article Hebrew-date
  overrides (recurring month/day → article assignments, uniform month
  numbering 13/14 = Adar I/II), and editorial illustration metadata whose
  absence as a field marks a legacy API/cache generation.

## 3. Connectivity recovery

Evidence: [`Services/NetworkService.cs`](../../../app/BibleOnSite/Services/NetworkService.cs).

- After startup the app monitors platform connectivity. On an offline →
  online transition exactly one background refresh set runs:
  starter refresh → moadim refresh → push-notification preference re-apply →
  daily-reminder re-apply. (The reminder/push re-apply doubles as the retry
  point for deferred legacy-topic retirement — see
  [notifications.md](notifications.md).)
- The transition is recorded **before** awaiting, so duplicate connectivity
  notifications during a refresh cannot start duplicate work for the same
  offline period.
- Refresh failure here is log-only.
- Nothing in the app **requires** connectivity to read scripture: text,
  commentary catalog, schedules, bookmarks, and preferences are local.
  Connectivity is required for: articles/authors content beyond cached
  snapshots and revision-matching cached article bodies, illustration
  pixels not already cached, Tanahpedia, remote search kinds,
  extension-pack downloads, cloud sync, and push registration.

## 4. Reader-level load failure and recovery

The reader's own initial load failure produces a **retryable error overlay**
— never an endless spinner — unless superseded by a newer successful
navigation. See [perek-reader.md](perek-reader.md) §load lifecycle.

## 5. Search-index warmup (e2e-only deviation)

Production never pre-builds search indexes: the first perush/pasuk search
pays a lazy index build (or adopts the pack-delivered prebuilt index — see
[search.md](search.md)). Only the mobile-e2e harness marks launches
(`BIBLE_E2E` intent extra / persisted marker file) so indexes build while
earlier scenarios run, and even then only after the reader's first load
settles (`SearchIndexService.NotifyStartupSettled` — signalled from the home
screen's featured-perek load completing). This is a test seam, not app
behavior to reproduce — but the settle signal itself is real: the home
screen raises it when its first content load finishes.

## Acceptance criteria

- AC-1: With airplane mode on and no prior cache, a cold start reaches the
  home screen with the featured perek card populated from bundled data
  (or the reader in legacy builds) — no error screen, no infinite spinner.
- AC-2: With airplane mode on **and** a populated cache, article counts and
  the מועדים catalogue render from cache.
- AC-3: Toggling connectivity on after an offline start triggers a
  background refresh; article counts update without restarting the app.
- AC-4: A user who upgrades the app finds the content databases refreshed
  exactly once per version (subsequent launches skip re-hashing via the
  `.srcver` marker).
- AC-5: Killing the app mid-refresh never leaves a half-written cache file
  (atomic writes).
- AC-6: The loading screen is never visible after startup completes and
  never reappears within the session.
- AC-7: A current unchanged starter snapshot skips the full startup payload
  after the revision probe; a changed snapshot refreshes atomically and
  cleans stale article-body cache rows without disturbing first navigation.

## Test mapping

- Unit: `PackagedDatabase` tests, `StartupRefreshGate` tests, starter/moadim
  cache tests, `NetworkService` tests — `app/BibleOnSite.Tests`.
- Mobile e2e: startup scenarios run with the API pinned to an unreachable
  loopback (`http://127.0.0.1:1`) by `CompileMobileE2E` — the whole suite is
  an offline-first regression test.

## Gaps

- Exact timing of the loading-to-home transition animation is not
  contractual.
- The size/timeout of the moadim detail fetch is implementation detail; the
  starter 5 s timeout is contractual because interactive loads depend on it.

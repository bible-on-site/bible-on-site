# Testing entry points and spec-to-test traceability

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

The test suites are the executable half of this specification. This spec
maps each suite to the specs it pins, and documents how to run everything.

## 1. Test projects inventory

Evidence: [`app/`](../../../app/) directory; NUKE build in
[`app/devops/Build.Test.cs`](../../../app/devops/Build.Test.cs).

| Project | Kind | Framework | Runs on |
| --- | --- | --- | --- |
| `app/BibleOnSite.Tests` | Unit + integration | xunit on `net11.0` (compiles app sources directly — no MAUI workload needed) | dev machines, CI |
| `app/BibleOnSite.Tests.E2E` | Windows desktop e2e (in-process harness driving the real Shell) | xunit | Windows CI runner |
| `app/BibleOnSite.Tests.MobileE2E` | Appium mobile e2e (Android + iOS) | xunit (Microsoft.Testing.Platform) + Appium harness in `app/mobile-e2e/` | device/emulator lanes |
| `app/BibleOnSite.DeviceTests` | On-device unit tests (xHarness device test runner) | xunit | CI device lanes |
| `app/BibleOnSite.E2eCoverage` | e2e coverage instrumentation helpers | library | build-time |
| `app/devops.Tests` / `app/devops.Tests.Probes` | NUKE build/packaging logic tests | xunit | dev machines, CI |
| `app/devops/test_*.py` | packaging-script unit tests (perushim/recitation asset prep, iOS signing verification, dex metadata) | pytest | dev machines, CI |
| `app/mobile-e2e/*.test.mjs` | harness self-tests (boot, install, snapshot verification, sharding…) | node:test | dev machines, CI |

The unit test project deliberately **compiles the app's source files
directly** instead of referencing the MAUI project — so `TestUnit` never
needs a MAUI workload and runs fast on any machine.

## 2. Entry points (normative commands)

All run through the NUKE build — never raw CLI invocations:

```bash
dotnet run --project app/devops -- TestUnit         # unit only (fast)
dotnet run --project app/devops -- TestIntegration  # needs API at http://127.0.0.1:3003
dotnet run --project app/devops -- Test             # all unit+integration, CI mode (compiles all platforms first)
dotnet run --project app/devops -- TestE2E          # Windows desktop e2e (API auto-started by fixture)
dotnet run --project app/devops -- TestMobileE2E    # mobile e2e — requires MOBILE_E2E_ARTIFACTS, device lanes prepare via app/mobile-e2e npm scripts
dotnet run --project app/devops -- ListMobileE2E    # discover mobile scenarios without a device
dotnet run --project app/devops -- TestMobileE2EUnit # mobile-e2e config validation without devices
dotnet run --project app/devops -- CoverageUnit     # coverage-gated unit run
```

Test selection traits:

- `[Trait("Category", "Integration")]` — integration tests excluded from
  `TestUnit` (`--filter-not-trait "Category=Integration"`).
- `[Trait("Category", "MobileE2E")]` + `Platform=Android|iOS|Shared` —
  the mobile filter-query shape `(Category=MobileE2E)&((Platform=Shared)|(Platform={platform}))`.
- `MOBILE_E2E_SELECTION` — an e2e-impact manifest (#2085) can narrow the
  shard inside the process; an empty non-selectAll manifest **fails the
  run rather than silently skipping** — refusing zero-test runs is
  contractual.

## 3. E2e hooks inside the app (normative for the harness contract)

The app binary itself carries test hooks that a reimplementation's test
strategy should reproduce in spirit:

- **E2e launch marker**: `e2e.launch` file in the app-data directory
  ([`SearchIndexService.cs`](../../../app/BibleOnSite/Services/SearchIndexService.cs)
  lines ~81-143) — set from the platform launch intent on Android; marks
  the process so: analytics stay suppressed belt-and-braces, the search
  index warmup runs eagerly (`WarmupForE2e`), and Firebase emulator
  redirection can engage.
- **Unreachable-API pinning**: e2e packages carry `api-config.txt`
  pointing at an unreachable loopback host so tests exercise true offline
  behavior deterministically ([data-contracts.md](data-contracts.md) §1).
- **`DISABLE_ANALYTICS`** compile flag in Debug/e2e builds — analytics
  compile to no-ops.
- **Automation ids**: interactive elements carry stable `AutomationId`
  values that the Appium/Windows suites locate by (e.g. `BulletinJoin{Key}`,
  tile ids, selection-bar buttons). The id scheme is part of the test
  contract — renaming ids breaks suites.
- **E2e coverage token** (`e2e-coverage-token` file) — the coverage build
  validates that the instrumented binary and the coverage collector share
  one token, so stale coverage never silently merges into a fresh run.
- **Deterministic-time hooks**: several suites control clocks/reminders
  through seam constructors rather than wall-clock sleeps.

## 4. Suite-to-spec mapping

| Suite (examples, not exhaustive) | Pins |
| --- | --- |
| `Services/*Tests` (unit): `StarterServiceTests`, `StarterRevisionTests`, `StarterPerekIllustrationTests`, `ArticleContentCacheTests`, `PerekIllustrationImageLoaderTests`, `PerekDataServiceTests`, `PackagedDatabase*Tests` | [startup-and-connectivity](startup-and-connectivity.md), [data-contracts](data-contracts.md), [articles](articles.md), [perek-reader](perek-reader.md) |
| `ScriptureShareLinkBuilder*Tests` | [sharing](sharing.md) AC-1…AC-4, AC-7 |
| `HebrewTextFormatter` / `TaamimTextTransformer` / masking / `TikkunGlyphRun` tests | [text-display](text-display.md) |
| `Perushim*` service tests, `PerushProgressUnitsTests`, catalog-compat tests, validation tests | [perushim](perushim.md), [extension-packs](extension-packs.md), [perek-reader](perek-reader.md) §8 |
| `SearchIndexService*` / `Searcher*` / recent-search / `ArticleSearchServiceTests` / `ReadingMetricBadgeTests` | [search](search.md), [articles](articles.md) |
| `Recitation*ServiceTests`, timing/highlight tests, catalog validation | [recitation](recitation.md) |
| `ExtensionPack*` / delivery / verification tests | [extension-packs](extension-packs.md) |
| `PreferencesService*` / sync-stamping / cloud-sync tests | [preferences-and-sync](preferences-and-sync.md) |
| Notification scheduling/rotation/deep-link tests | [notifications](notifications.md) |
| `AnalyticsScreens` naming/clamping/spoof tests | [analytics](analytics.md) |
| `ReadingUnit*` / masora/parasha slicing tests | [division-readers](division-readers.md) |
| Hebrew-date/schedule/calendar tests, `LearningCalendarLayoutTests`, `ParashaListLayoutTests` | [learning-calendar](learning-calendar.md), [division-readers](division-readers.md) |
| Desktop input/layout unit tests: `DesktopInputPlanTests`, `DesktopUnitNavigationTests` (incl. wheel accumulation), `DesktopNavPlanTests`, `DesktopLayoutTests`, `DesktopSearchInputTests`, `WindowPlacementPlanTests`, `PopupFocusPlanTests`, `XamlPlatformTokenTests` | [navigation](navigation.md) §8, [perek-reader](perek-reader.md) §13 |
| Reader measurement/progress unit tests: `ReaderScrollMetricsTests`, `ReadingProgressAnchorResolverTests`, `ReadingProgressPlacementContractTests`, `TikkunReadingProgressTests`, carousel/chrome contract tests | [perek-reader](perek-reader.md) §§4, 8 |
| Illustration unit tests: `PerekIllustrationTests`, `PerekIllustrationGalleryTests`, `AspectRatioFrameTests`, `PerekIllustrationSwipeGestureTests` | [perek-reader](perek-reader.md) §4 |
| Windows e2e: `PerekWheelNavigationTests`, `ParashaWheelNavigationTests`, `TikkunFlowModeTests`, `PerushReadingProgressTests`, `SelectionModeTests`, `FloatingSearchBarTests`, `PickerPopupFocusTests`, `WindowsDesktopLayoutTests`, `LearningCalendarLayoutTests`, `ParashaListLayoutTests`, `BookmarkFlowTests`, `MinhagPreferencesFlowTests`, `SharedToolbarTests`, `WindowsNavigationPaneTests` (legacy model) | reader/navigation/selection/search/progress/compact-mode behaviors across [perek-reader](perek-reader.md), [navigation](navigation.md), [search](search.md), [learning-calendar](learning-calendar.md) |
| Mobile e2e (Appium): reader scroll/selection chrome, redefined verse-landing viewport assertions, calendar snapshot, tile navigation | the mobile-facing acceptance criteria across reader/calendar/home specs |

The forward-looking adaptive tablet/foldable regression matrix is not part of
this pinned suite inventory. Its AR-* rows and platform mapping requirements
live in [adaptive-reading.md](adaptive-reading.md) §7.

## 5. Coverage and quality gates

- `CoverageUnit` enforces the repo coverage gate over the app assemblies
  (threshold config in the NUKE build and `app/BibleOnSite.Tests.csproj`);
  e2e coverage merges through `E2eCoverageApply` with token validation.
- The full-repo gates (lint/format/typecheck per language) apply to the
  app tree like everything else — see the root CI workflow.

## 6. What the suites do NOT pin (explicit)

- Visual pixel-exactness — no screenshot-diff suite exists for the app at
  the pinned commit; visual contract is behavioral (chrome visibility,
  selection bars, badge presence).
- Store-signed production artifacts — signing is verified by scripts
  (`verify_ios_signing.py`, dex metadata verification) but full store
  pipeline validation is manual/CI-release-lane only.
- Analytics end-to-end delivery — suppression in e2e means the analytics
  stream is validated manually via Firebase DebugView
  ([analytics.md](analytics.md) gaps).
- Real-device push receipt — push tests cover registration logic and tap
  handling, not actual FCM/APNS delivery.

## Acceptance criteria

- AC-1: `TestUnit` runs green on a machine with only the .NET SDK — no
  MAUI workload, no emulator, no network.
- AC-2: `Test` (CI mode) green implies compile success for all target
  platforms.
- AC-3: Every spec in this directory names at least one suite in its Test
  mapping section; suites that pin multiple specs appear in each.
- AC-4: An empty mobile-e2e selection manifest fails the run instead of
  reporting a green zero-test pass.

## Gaps

- The complete test-file inventory is large and growing; this spec maps
  suite families rather than enumerating every file. The per-spec "Test
  mapping" sections carry the feature-level detail.
- Mobile e2e shard orchestration (sharding, device-farm layout) is CI
  infrastructure documented in `app/mobile-e2e/README.md`, not behavior.

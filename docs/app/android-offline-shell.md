# Native Android offline shell

> Part of the [native Android rewrite plan](android-rewrite.md) — phase 3
> slice 1, tracked as issue #4169. This document describes what the first
> product-facing slice of the Kotlin rewrite implements, what it deliberately
> defers, and the design decisions that shape later slices.

## Scope

The offline shell is the behavioral foundation every later slice plugs into:
cold start that reaches the home screen with no network, the home-navigation
model with its Back/exit policy, the reader launch-resolution channel, deep
links, process-death restoration, and the bundled-database adoption that makes
it all work offline. It is not a reader: the perek surface is an honest
scaffold that exercises the restoration/deep-link channel end to end, and the
tile destinations are scaffold surfaces carrying their route identity forward.

In scope:

- **Startup orchestration** (`startup/StartupPipeline.kt`) — a lane-based
  state machine mirroring the reference bootstrap: the catalog load is pure
  local work (packaged-database refresh plus SQLite reads) and starts first so
  it overlaps everything else; the snapshot lane reads durable preferences and
  the two offline caches in parallel. Startup completes when every local read
  finishes, successfully or degraded — first readable navigation never waits
  for the network, and a failing stage degrades offline rather than crashing.
  Exactly like the reference, completion always swaps away from the loading
  surface. Network refresh is deliberately absent from this slice (see below).
- **Database adoption** — the existing `content/` infrastructure performs the
  one-time bootstrap: the bundled `tanah_view` snapshot copies into app-private
  storage with atomic `.srcver` verification, schema/fingerprint validation,
  and crash-free degradation. The catalog lane reads the schedule first and the
  perek catalog second, through the validated read-only connection. Downloaded
  notes-pack adoption is not part of this slice.
- **The home screen** (`shell/home/`) — the full structural contract of
  `docs/app/spec/home-screen.md`: header with preferences affordance, the
  global-search fake field, hero tagline, the featured perek card with its
  three states (disabled loading, resolved with mode-dependent copy,
  error-plus-retry), the decorative verse, and the tile grid with the masora
  reflow. Tile destinations push scaffold surfaces; the ניווט בתנ"ך tile opens
  the cascading 929 index picker (group → sefer → perek) as a page-owned
  transient.
- **Navigation** (`navigation/`) — the home-navigation model only; the legacy
  flyout does not exist. A pure back-stack state machine with a normative
  consumption-order Back pipeline (transients → navigation → in-flight
  absorption → root exit confirmation), the navigation gate absorbing repeated
  user input while queueing dependent navigation, and the exact-copy exit
  confirmation dialog. Every Back input — system, gesture, or capsule — funnels
  through the single pipeline.
- **Deep links** (`links/`, `navigation/PendingAppLinkChannel.kt`,
  `shell/DeepLinkRouter.kt`) — the verified `/929/{perekId}[/{articleId}]`
  grammar with `?pasuk=N`/`#pasuk-N` anchors, claimed on both punycode Hebrew
  IDN hosts with `autoVerify` exactly like the reference. Cold-start links
  store as a pending target consumed during the reader's initial load; running
  links retarget the live reader when one exists in the stack, or push
  `calendarReader` when none does. Failed consumption restores the target.
- **Process-death restoration** (`restoration/`) — a versioned snapshot of the
  navigation stack written to the instance-state bundle. Version mismatch,
  corruption, over-depth, or invalid parameters discard the snapshot
  atomically — never a partial restore. The reader launch-resolution chain
  (navigation parameter → search landing → deep link → preference) is a pure
  host-tested function.
- **Automation-id compatibility** — see the inventory below.

Out of scope, arriving with their own slices:

- perek rendering, Hebrew RTL text layout, taamim, qri/ktiv presentation;
- sync, push, reminders, and every network behavior — the starter/moadim
  refresh seams plug into the existing lane structure when the sync slice
  lands, but this slice carries no network implementation because startup
  correctness is provable without it and the specification never lets the
  network delay navigation;
- search implementation, learning-calendar content, and all tile destination
  content;
- UI polish: artwork, animations, exact brand iconography, and feature-surface visual design.

## Design decisions

**Compose Material 3 shell surfaces.** Loading, home, scaffold, capsule,
index-picker, and exit-confirmation surfaces are Jetpack Compose Material 3
composables. Android 12+ uses the system dynamic light/dark palette; older
API levels fall back to explicit brand light/dark schemes, with a Material 3
typography and shape scale shared across the shell. The activity uses
`enableEdgeToEdge` while each full-bleed surface applies safe-drawing insets
to its content, keeping backgrounds edge to edge without putting copy or
controls under system bars. Rendering is declarative state observation; the
navigation gate, startup pipeline, and deep-link channel remain behavioral
collaborators rather than being replaced by a navigation framework.

Back handling deliberately keeps the platform dual mechanism instead of a
Compose navigation back handler: the `OnBackInvokedDispatcher` callback on
API 33+ (where targeting 36+ means gesture Back never reaches the legacy
path) and the `KEYCODE_BACK` key-event channel on older levels, the exact
channel the platform's legacy callback itself was invoked from. On API 34+
the callback is the animation-aware platform interface: gesture progress
feeds a bounded Compose scale/edge-drift rendering effect, while completion
and cancellation clear that progress. Both channels funnel into the single
consumption pipeline, so every press — system, gesture, or capsule — honors
the exit-confirmation contract, and the predictive-back gesture can never
bypass it. Route pushes and pops use short RTL-aware Material parallax
transitions and honor the system animator-off setting.

**Adaptive transient surfaces.** The cascading 929 picker is a Material 3
modal bottom sheet below the medium window-width breakpoint and a centered
Material 3 dialog at medium and expanded widths. Both presentations expose
the same cascading content, initial keyboard-focus target, collection and
selected-state semantics, 48dp minimum touch targets, ripples, Hebrew labels,
and automation ids. In short split-screen windows the picker uses the full
surface height, compacts its fixed vertical chrome, and shrinks the decorative
scroll indicators before letting a row fall below its 48dp target, while the
accessibility tree keeps every row and boundary indicator separate. Material 3
supplies the sheet's predictive-back scale and dismissal animation. The root
exit confirmation is a Material 3 alert dialog with the shared contract's
cancel-first/affirmative-last logical order and red destructive foreground.
Its outside dismissal resolves to the safe stay outcome.

**Threading without coroutines.** Startup overlap uses two explicit lanes over
a bounded executor with main-thread completion posting. The pipeline's
completion accounting is synchronized because the lanes genuinely race. This
is a deliberate small-surface choice; if later slices need structured
concurrency for sync work, the lane abstraction is the injection seam.

**Preferences continuity is structural.** The native `SharedPreferences`
binding reads the platform default file — at the production application
identity, byte-for-byte the file MAUI Essentials writes. Reads normalize at
the boundary exactly like the reference service; nothing in this slice writes
or resets user-authored state. The migration reader continues to read legacy
shapes without adopting them.

**Deep-link host validation stays at the platform edge.** Matching the
reference, the parser accepts any host carrying the `/929` grammar; the
manifest's verified intent filters do the host exclusion. The parser is
lenient enough for Unicode (non-punycode) Hebrew IDN spellings, which strict
URI parsing rejects.

## Automation-id compatibility inventory

The executable mobile-e2e contract locates elements on Android through
`By.Id("com.tanah.daily929:id/<AutomationId>")` — MAUI maps XAML
`AutomationId` to the Android **resource-id**, deliberately preserving
`content-desc` for screen-reader text. The Compose shell reproduces this
through `testTagsAsResourceId`: the root semantics opt-in exposes test tags
verbatim as UiAutomator resource names, and the shell tags each element with
its fully qualified production resource id. Semantic Hebrew accessibility
labels ride Compose content descriptions independently — automation ids never
consume the accessibility channel. The canonical bare-name inventory remains
declared in `res/values/ids.xml`.

Inventoried ids implemented in this slice:

| Area | Ids |
| --- | --- |
| Capsule chrome | `TopBarBackButton`, `TopBarHomeButton` |
| Home structure | `HomeScrollView`, `HomePreferences`, `HomeGlobalSearch` |
| Featured card | `HomeDailyPerek`, `HomeDailySource`, `HomeVerseCount`, `HomeArticleCount` |
| Tiles | `HomeIndex`, `HomeCalendar`, `HomeParasha`, `HomeTanahpedia`, `HomeMasora`, `HomeMoadim`, `HomeAuthors`, `HomeBulletin`, `HomeContact`, `HomeDonations`, `HomeTerms` |
| Index picker | `HomeIndexPicker`, `PerekPickerPopup`, `PerekPickerCard`, `PerekPickerGroupList`, `PerekPickerSeferList`, `PerekPickerPerekList`, `PickerGroupItem`, `PickerSeferItem`, `PickerPerekItem`, `PerekPickerGroupUp`, `PerekPickerGroupDown`, `PerekPickerSeferUp`, `PerekPickerSeferDown`, `PerekPickerPerekUp`, `PerekPickerPerekDown`, `PerekPickerCancel`, `PerekPickerConfirm` |
| Exit confirmation | `ExitConfirmationCard`, `ExitConfirmationTitle`, `ExitConfirmationMessage`, `ExitConfirmationStay`, `ExitConfirmationExit` |
| Reader scaffold | `PerekReaderSurface` |

Compose exposes the tag verbatim rather than adding the installing
application's package prefix. The shell therefore uses the fully qualified
production resource id as the tag in every validation lane, so locators see
exactly `com.tanah.daily929:id/<AutomationId>` before the production identity
ships. Item rows intentionally share the same repeated id as the MAUI
CollectionView rows did; row-level e2e disambiguates by visible text exactly
like the reference suite.

## Verification

Host tests pin every pure behavior contract: the navigation gate's
absorb/queue/release semantics, the back consumption order, exit-confirmation
swallowing, the navigation model's deep-link routing decision, the
pending-target channel's store/consume/restore rules, the `/929` grammar,
preference normalization and key inventory, the startup pipeline's
ordering/gating/degradation, the starter cache's tolerant parse, the
launch-resolution chain, and the snapshot's validate-or-discard discipline.
Golden-database tests continue to pin the catalog and schedule against the
real bundled snapshots.

Device verification of the offline contract: cold start in airplane mode
reaches the home screen with the featured card resolved — no error screen, no
endless spinner. The emulator evidence accompanies the slice's pull request.

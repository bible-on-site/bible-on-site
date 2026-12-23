# Analytics

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

Firebase Analytics on Android/iOS only, in the shared `tanah-al-haperek`
project. No-op on Windows/MacCatalyst. Privacy posture is contractual: no
advertising ID, no ad personalization, anonymous usage only.

Evidence: [`Services/AnalyticsService.cs`](../../../app/BibleOnSite/Services/AnalyticsService.cs),
[`Services/AnalyticsScreens.cs`](../../../app/BibleOnSite/Services/AnalyticsScreens.cs),
manifest/plist pins ([platform-and-release.md](platform-and-release.md) §5-6).

## 1. Collection posture (normative)

- **Automatic screen tracking is disabled** in both platform manifests —
  it only ever saw host containers, never logical pages. Screens are
  reported manually per §2.
- Firebase analytics collection defaults **off** in the manifest/plist
  (`firebase_analytics_collection_deactivated` /
  `FIREBASE_ANALYTICS_COLLECTION_ENABLED=false`); ADID collection and ad
  personalization are disabled; `AD_ID` permission is removed on Android.
- `DISABLE_ANALYTICS` builds (Debug, e2e) compile all analytics to no-ops.
- E2e-marked launches suppress even the managed events belt-and-suspenders.
- Analytics failures must never crash anything — every emit is inside a
  failure boundary.
- On iOS, analytics degrade gracefully when Firebase fails to initialize
  (a known iOS 26 SDK crash — the app continues fully functional without
  analytics).

## 2. Screen reporting model (#2119, #3378)

One logical `screen_view` per user-visible screen:

- `screen_name` — deterministic and readable: a legacy-stable `{kind}/{id}`
  prefix plus a public content label (e.g. `AlHaperek/154 תהלים קנד`).
- `screen_class` — the stable page family (`PerekPage`, `ArticlesPage`…);
  drill-down dimensions live in the name/parameters, never in the class.
- Content identity parameters accompany the event (`perek_id`,
  `perek_source`, `parasha_id`, `parasha_name`, `masora_unit_id`,
  `author_id`, `author_name`, …).
- GA4 caps parameter values at 100 characters — clamped eagerly so a long
  Hebrew label lands identically on both platforms; the `{kind}/{id}`
  prefix preserves the stable key when the tail is cut.
- Content parameters can never spoof the reserved `screen_name` /
  `screen_class` fields — the descriptor always wins those keys.

### Emission rules

- Shell `Navigated` reports the page's descriptor — except pages implementing
  `IAnalyticsScreenName` returning null or their own descriptor:
  - **Readers** emit their unit-scoped events themselves from lifecycle and
    carousel swipes (a Shell event would double-count).
  - `ArticleDetailPage` self-reports.
  - `LoadingPage` never reports.
- Articles catalogue/in-reader panels report their **browsing scope**
  (`Articles/{all|perek|author|parasha|masora|moed}[/{id} {label}]`) — a
  list visit is never an article row.
- Home reports as `Home`.

## 3. Event catalog beyond screens

The pinned app centers on screen_view analytics; custom events are minimal.
Explicit gap: no granular interaction-event taxonomy (button-level events)
exists at the pinned commit beyond what Plugin.Firebase and the screen
pipeline emit — a reimplementation must reproduce the screen catalog and
may add interaction events deliberately.

## 4. Privacy contract summary

| Item | Posture |
| --- | --- |
| User identity | anonymous only — no PII ever enters analytics |
| Advertising ID | not collected; permission removed |
| Ad personalization | disabled |
| Content parameters | public content identity only (perek/article/author ids and Hebrew labels) — never user data, search phrases, or preference values |
| Store privacy answers | must stay consistent with this posture ([platform-and-release.md](platform-and-release.md) §9) |

## Acceptance criteria

- AC-1: Every user-visible screen produces exactly one screen_view per
  visit — no doubles from reader swipes, none from the loading screen.
- AC-2: screen_class is always the page family; content scope lives in
  screen_name/parameters.
- AC-3: A 120-character Hebrew title clamps identically on Android and iOS
  with the stable id prefix intact.
- AC-4: Debug builds emit nothing.
- AC-5: Analytics initialization failure never affects app function.
- AC-6: No event ever carries a search phrase, preference value, or
  user-generated content.

## Test mapping

- Unit: `AnalyticsScreens` naming/clamping/spoof-protection tests,
  scope-naming tests.
- E2e: analytics are suppressed in e2e; verification is by unit tests and
  manual Firebase DebugView sessions (documented gap — no automated
  end-to-end analytics assertion exists).

## Gaps

- The exact full list of `{kind}/{id}` prefixes per screen family lives in
  `AnalyticsScreens.cs` — the naming scheme is contractual, individual
  labels are content.
- No automated verification of the production analytics stream exists;
  validation is manual via Firebase DebugView.

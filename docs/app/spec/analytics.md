# Analytics

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

Firebase Analytics on Android/iOS only, in the shared `tanah-al-haperek`
project. No-op on Windows/MacCatalyst. Privacy posture is contractual: no
advertising ID, no ad personalization, anonymous usage only.

Evidence: [`Services/AnalyticsService.cs`](../../../app/BibleOnSite/Services/AnalyticsService.cs),
[`Services/AnalyticsScreens.cs`](../../../app/BibleOnSite/Services/AnalyticsScreens.cs),
manifest/plist pins ([platform-and-release.md](platform-and-release.md) §5-6).
Native Android implementation evidence: `app-android/app/src/main/java/com/tanah/daily929/dev/analytics/`
and `shell/ShellRouteAnalytics.kt`.

## 1. Collection posture (normative)

- **Automatic screen tracking is disabled** in both platform manifests —
  it only ever saw host containers, never logical pages. Screens are
  reported manually per §2.
- Firebase analytics collection defaults **off** in the manifest/plist
  (`firebase_analytics_collection_enabled=false` on Android /
  `FIREBASE_ANALYTICS_COLLECTION_ENABLED=false` on iOS); debug-lane Android
  permanently deactivates collection. ADID collection and ad personalization
  are disabled; `AD_ID` permission is removed on Android.
- Debug and e2e analytics emit nothing. The pinned `DISABLE_ANALYTICS`
  builds compile all analytics to no-ops; native Android suppresses emitter
  construction and permanently deactivates debug-lane collection.
- E2e-marked launches suppress even the managed events belt-and-suspenders.
- Analytics failures must never crash anything — every emit is inside a
  failure boundary.
- On iOS, analytics degrade gracefully when Firebase fails to initialize
  (a known iOS 26 SDK crash — the app continues fully functional without
  analytics).

## 2. Screen reporting model (#2119, #3378, #4421)

One logical `screen_view` per user-visible screen:

- `screen_name` — a readable public label, such as `מלכים ב כא` or an
  article title. Perek and article names fall back to a stable ID label
  when the public label is unavailable.
- `screen_class` — the public website pathname for a shared destination,
  using browser URL encoding and no host, query, fragment or Shell state.
  App-only destinations and missing, invalid or overlong paths use the app
  screen family's stable name instead.
- `screen_type` — the app screen family (`PerekPage`, `ArticlesPage`,
  `ReaderArticles`, etc.), independent of the class.
- Content identity parameters accompany the event (`perek_id`,
  `perek_source`, `parasha_id`, `parasha_name`, `masora_unit_id`,
  `author_id`, `author_name`, …).
- GA4 caps parameter values at 100 characters. Public labels are clamped;
  paths are never truncated, since that would create a different key.
- Content parameters cannot overwrite `screen_name`, `screen_class` or
  `screen_type`.

| App destination | Website path (shown decoded for readability) |
| --- | --- |
| Home, search | `/`, `/search` |
| Perek 330, 335 | `/929/330`, `/929/335` |
| Article detail | `/929/{perekId}/{articleId}`, from the resolved article |
| Authors, author article list | `/929/authors`, `/929/authors/{authorSlug}` |
| Parasha list, unit | `/פרשה`, `/פרשה/{slug}` |
| Masora unit | `/מסורה/{unitId}`, the served path even when the SEO tag points at the equivalent perek |
| Moadim list, unit | `/מועדים`, `/מועדים/{slug}` |
| Tanahpedia, category, entry | `/pedia`, `/pedia/{categorySlug}`, `/pedia/{uniqueName}` |
| Learning calendar, daily bulletin | `/לוח`, `/dailyBulletin` |
| Contact, donations, terms | `/contact`, `/donation`, `/tos` |

In GA4 **Pages and screens → Page path and screen class**, new app events
use the web path so shared destinations can be broken down by **Platform**.
Historical events and older clients retain their prior values.

### Emission rules

- In the pinned implementation, Shell `Navigated` reports the page's
  descriptor unless the page opts out; native Android applies the same
  opt-out matrix from its central shell-route effect:
  - **Readers** emit their unit-scoped events themselves from lifecycle and
    carousel swipes (a Shell event would double-count).
  - `ArticleDetailPage` and the Tanahpedia entry page self-report after
    resolving metadata.
  - `LoadingPage` never reports.
- Startup loading never reports. The pinned startup replacement of
  `LoadingPage` with the root destination bypasses Shell `Navigated` and
  reports the swapped destination once; native Android keeps its loading
  surface outside the analytics effect for the same exactly-once result.
- A Tanahpedia entry's loading/error state does not consume its visit; a
  retry that resolves the entry emits the canonical `/pedia/{uniqueName}`
  screen once.
- Articles catalogue/in-reader panels report their **browsing scope**
  (`Articles/{all|perek|author|parasha|masora|moed}[/{id} {label}]`) — a
  list visit is never a perek or article detail row. Only the standalone
  author scope has a shared website path; other lists retain their app class.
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
- AC-2: shared destinations use the public path as `screen_class` and
  retain their family as `screen_type`; lists never borrow a detail path.
- AC-3: A 120-character Hebrew title clamps identically on Android and iOS;
  a pathname past the SDK limit falls back to the screen family.
- AC-4: Debug builds emit nothing.
- AC-5: Analytics initialization failure never affects app function.
- AC-6: No event ever carries a search phrase, preference value, or
  user-generated content.

## Test mapping

- Unit: `AnalyticsScreens` naming/clamping/spoof-protection tests,
  scope-naming tests, startup-swap and Tanahpedia retry lifecycle regression
  tests.
- Android native: host descriptor/lifecycle tests plus the suppressed
  UiAutomator capture override cover deep-link startup, swipes, activity
  recreation, panel open/close and Back. A collection-disabled device test
  validates the programmatic Firebase wiring. Production Firebase traffic
  remains excluded from automated lanes by the debug/E2E emission boundary.
- E2e: analytics are suppressed in e2e; production-stream verification is
  manual via an isolated stream or Firebase DebugView.

## Gaps

- No automated verification of the production analytics stream exists;
  validation is manual via Firebase DebugView.

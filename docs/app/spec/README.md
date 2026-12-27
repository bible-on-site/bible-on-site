# App behavioral specification — index

This directory is the versioned behavioral specification of the תנ"ך על הפרק
application (the .NET MAUI app under `app/`). It exists so that the Android
and iOS apps can be reimplemented independently — natively — against one
shared baseline, without inferring behavior from MAUI or from each other.
Tracked in [#4168](https://github.com/bible-on-site/bible-on-site/issues/4168).

## Pinned source commit

Every pinned-inventory behavior described here is specified **as of**:

| | |
| --- | --- |
| Commit | `6279840a283d1c6e2d1522a99f915323e448edc5` |
| Date | 2026-12-23 07:44:35 +0000 |
| Subject | `fix(deps): update all non-major bun dependencies (#4278)` |
| App version | `5.1.96` (display), build `50100096` |

All relative links in these specs point at files in this repository and are
normative **at the pinned commit**. When the tree later moves, check out the
pinned commit to resolve them. Where a spec quotes exact values (keys, route
strings, SQL, JSON shapes), the quote is the contract; the linked source is
the evidence. Inventory rows marked **Target-state** are forward decision
records instead: each declares its own evidence base and does not re-pin this
commit.

## How to read these specs

- **Normative language**: *must/should/may* describe required, recommended,
  and optional behavior for a faithful reimplementation. Statements without
  those keywords are observed facts at the pinned commit.
- **User-visible text** is quoted in Hebrew exactly as the app renders it —
  it is part of the contract, because store review and user muscle memory
  depend on it. A reimplementation may adjust copy only deliberately.
- **Acceptance criteria** are numbered per spec (`AC-n`) and are testable
  without reading the MAUI source.
- **Test mapping** links the existing test suites that pin the behavior.
  They are the executable half of this specification.
- **Gaps** are explicit. A gap means the behavior is implemented but not yet
  specified here to the depth a reimplementation needs, or the behavior
  itself is inconsistent/undecided. Gaps are never silently omitted — the
  per-spec "Gaps" sections roll up into the register below.
- **Platforms** are Android, iOS, Windows, and (compile-capable but not
  store-shipping) MacCatalyst. Where behavior differs, the spec says so per
  platform. `Tizen` code exists in the tree but its target framework is
  commented out — it is **not** a shipping platform and is out of scope.

### Native-rewrite target scope

The consuming rewrites are the native **Android and iOS** apps. This
specification inventories the whole MAUI app so behavior is not ambiguous,
but the following are intentionally **not** native-rewrite milestone
requirements:

- Windows-only desktop chrome and input mechanics (window placement,
  WinUI accelerators, wheel hit-testing, popup focus scopes, MSIX packaging).
  They remain normative for the existing Windows app and for migration
  continuity, not acceptance criteria of the Android/iOS rewrites.
- MacCatalyst, which compiles but does not ship at the pin, and Tizen,
  which does not compile as a target.
- The compile-time legacy flyout navigation model. It is documented because
  shared behavior still references it and the Windows rollback binary
  exercises it; the native apps implement the shipping home-navigation
  model only.
- MAUI-specific implementation mechanisms (CarouselView virtualization,
  WinUI/UIKit/Android handler wiring, the WebView-based audio decoder).
  The observable behavior is contractual; those mechanisms are not.

Everything else marked normative — especially scripture rendering,
navigation, local-first state, reading progress, commentary, recitation,
search, sharing, preferences/sync, notifications, analytics privacy, and
the data contracts — is in scope for native parity unless an individual
spec explicitly narrows it by platform.

### Native UX parity

Use the original cross-platform MAUI app as the UX baseline for every
migrated screen and flow on Android and iOS, including work already marked
implemented or verified. By default, preserve the familiar layout, visual
hierarchy, Hebrew RTL behavior, navigation, gestures, and reading position.
Compare the same task with comparable viewport sizes and content; fix
differences that do not benefit the reader.

Keep a native adaptation only when it makes the same task easier without
losing access to the same actions or changing where the reader returns.
Record the concrete benefit and link comparison evidence (screenshots or
recordings for visible differences) in the
[migration tracker](../migration/README.md). Reassess earlier verification
if it did not cover the difference.

Applies to both native migrations
([#4169](https://github.com/bible-on-site/bible-on-site/issues/4169),
[#4170](https://github.com/bible-on-site/bible-on-site/issues/4170))
and to the retroactive review
([#4390](https://github.com/bible-on-site/bible-on-site/issues/4390)).

## Spec inventory

| Spec | Covers | Depth |
| --- | --- | --- |
| [platform-and-release.md](platform-and-release.md) | App identities, versions, target frameworks, build flags, packaging, store requirements, update compatibility, build/test entry points | Deep |
| [startup-and-connectivity.md](startup-and-connectivity.md) | Cold start sequence, local-first startup, offline behavior, connectivity recovery, startup failure handling | Deep |
| [navigation.md](navigation.md) | Shell, routes, home-UX navigation model, legacy flyout model, Back/Up policy, deep links/app links, navigation serialization, Windows desktop window/input/focus contract | Deep |
| [adaptive-reading.md](adaptive-reading.md) | Tablet, foldable and resizable-desktop target-state decisions: spread activation, RTL arrangement, state continuity, input conflicts, reduced motion and native page-turn engines | Target-state |
| [home-screen.md](home-screen.md) | Home page content, featured perek, destination tiles, home search host | Standard |
| [perek-reader.md](perek-reader.md) | The core reader: carousel, pesukim, reading modes (tikkun / shnayim mikra), selection, gestures, chrome, reading progress, error recovery | Deep |
| [text-display.md](text-display.md) | Fonts, taamim variants, qri/ktiv, divine-name masking, letter spacing, HTML content rendering, RTL rules, accessibility idioms | Deep |
| [perushim.md](perushim.md) | Commentary catalog, notes pack, inline commentary, filtering, attribution | Deep |
| [recitation.md](recitation.md) | Recitation catalog contract, audio packs, playback, word timings, download/install/remove lifecycle, playback preferences | Deep |
| [extension-packs.md](extension-packs.md) | Store-delivered extension packs: Android PAD, Apple managed assets, Windows optional packages — delivery, verification, update, removal | Deep |
| [search.md](search.md) | Search kinds, local FTS index contract, remote kinds, UI, scoped search, result landing, recent searches | Deep |
| [division-readers.md](division-readers.md) | פרשה/מסורה/מועדים readers and how they differ from the perek reader | Standard |
| [learning-calendar.md](learning-calendar.md) | 929 schedule contract, Hebrew-date resolution, calendar page, PDF artifacts, מועדים catalogue | Deep |
| [articles.md](articles.md) | Authors, articles, article detail, reading metrics, in-reader article panel | Standard |
| [tanahpedia.md](tanahpedia.md) | Tanahpedia encyclopedia: categories, entries, occurrences, maps, today entities | Standard |
| [preferences-and-sync.md](preferences-and-sync.md) | Every preference key/default/range, preference pages, bookmarks, cloud sync contract (Firestore), device identity | Deep |
| [notifications.md](notifications.md) | Local daily-perek reminders, system-alert push, opt-ins, channels, tap handling | Deep |
| [sharing.md](sharing.md) | Share links, chapter/selection/article sharing, copy behavior | Standard |
| [analytics.md](analytics.md) | Screen catalog, event parameters, privacy gating, platform differences | Deep |
| [misc-screens.md](misc-screens.md) | Contact, donations, terms of service, daily bulletin, support/log export | Standard |
| [data-contracts.md](data-contracts.md) | Bundled SQLite schemas, GraphQL operations, endpoints, API signing, asset buckets, cache formats | Deep |
| [durable-state.md](durable-state.md) | Complete local-state matrix: preference keys, files, directories, caches, tombstones, migration behavior | Deep |
| [testing.md](testing.md) | Test projects, entry points, suites, e2e hooks, spec-to-test traceability | Standard |

Depth legend — **Deep**: behavior specified to reimplementation level.
**Standard**: behavior specified at feature level with key contracts; some
fine detail remains in the linked source/tests. **Target-state**: a forward
decision record rather than pinned MAUI inventory.

## Screen inventory (all pages at the pinned commit)

Routes are Shell route names; see [navigation.md](navigation.md) for the
navigation model. Analytics names are in [analytics.md](analytics.md).

| Page | Route | Reached from | Spec |
| --- | --- | --- | --- |
| `LoadingPage` | (startup content of root route `PerekPage`) | Cold start only | [startup-and-connectivity](startup-and-connectivity.md) |
| `HomePage` | root content (home-navigation builds) | Startup; capsule home button | [home-screen](home-screen.md) |
| `HomeSearchPage` | `HomeSearchPage` | Home global-search box | [search](search.md) |
| `PerekPage` | `PerekPage` (root route name), `calendarReader`, `searchReader` | Home featured card/index, calendar, search, deep links | [perek-reader](perek-reader.md) |
| `ParashaListPage` | `ParashaListPage` | Home/flyout tile | [division-readers](division-readers.md) |
| `ParashaPage` | `ParashaPage` | Parasha list, deep resume | [division-readers](division-readers.md) |
| `MasoraPage` | `MasoraPage` | Home tile (opt-in), flyout (opt-in) | [division-readers](division-readers.md) |
| `MoadimListPage` | `MoadimListPage` | Home/flyout tile | [learning-calendar](learning-calendar.md) |
| `MoedPage` | `MoedPage` | Moadim list | [learning-calendar](learning-calendar.md), [division-readers](division-readers.md) |
| `LearningCalendarPage` | `LearningCalendarPage` | Home/flyout tile | [learning-calendar](learning-calendar.md) |
| `AuthorsPage` | `AuthorsPage` | Home/flyout tile | [articles](articles.md) |
| `ArticlesPage` | `ArticlesPage` | Author rows, reader article panel, search results | [articles](articles.md) |
| `ArticleDetailPage` | `articleDetail` | Article rows, search results | [articles](articles.md) |
| `TanahpediaPage` | `TanahpediaPage` | Home/flyout tile | [tanahpedia](tanahpedia.md) |
| `TanahpediaEntityTypePage` | `tanahpediaCategory` | Tanahpedia categories | [tanahpedia](tanahpedia.md) |
| `TanahpediaEntryPage` | `tanahpediaEntry` | Entries, in-content `/pedia/` links, search | [tanahpedia](tanahpedia.md) |
| `BookmarksPage` | `BookmarksPage` | Preferences → סימניות | [preferences-and-sync](preferences-and-sync.md) |
| `PreferencesPage` | `PreferencesPage` | Home/flyout; `?section=packs` query swaps to pack management | [preferences-and-sync](preferences-and-sync.md) |
| `DisplayPreferencesPage` | `DisplayPreferencesPage` | Preferences rows | [preferences-and-sync](preferences-and-sync.md) |
| `PerekPreferencesPage` | `PerekPreferencesPage` | Preferences rows | [preferences-and-sync](preferences-and-sync.md) |
| `RecitationPreferencesPage` | `RecitationPreferencesPage` | Preferences rows | [recitation](recitation.md) |
| `SoundPreferencesPage` | `SoundPreferencesPage` | Preferences rows | [recitation](recitation.md) |
| `ExtensionPacksPage` | `ExtensionPacksPage` | Preferences rows | [extension-packs](extension-packs.md) |
| `SupportPreferencesPage` | `SupportPreferencesPage` | Preferences rows | [misc-screens](misc-screens.md) |
| `DailyBulletinPage` | `DailyBulletinPage` | Home/flyout tile | [misc-screens](misc-screens.md) |
| `ContactPage` | `ContactPage` | Home/flyout tile | [misc-screens](misc-screens.md) |
| `DonationsPage` | `DonationsPage` | Home/flyout tile | [misc-screens](misc-screens.md) |
| `TosPage` | `TosPage` | Home/flyout tile | [misc-screens](misc-screens.md) |

## Platform coverage at the pinned commit

| Platform | Target framework | Store | Status |
| --- | --- | --- | --- |
| Android | `net11.0-android` (min API 24) | Google Play | Shipping |
| iOS | `net11.0-ios` (min iOS 15) | Apple App Store | Shipping |
| Windows | `net11.0-windows10.0.19041.0` (min 10.0.17763) | Microsoft Store | Shipping |
| MacCatalyst | `net11.0-maccatalyst` (min 17.0) | — | Compiles; not store-shipping at the pinned commit (see [platform-and-release](platform-and-release.md)) |
| Tizen | (target framework commented out) | — | Not shipping |

## Revision and drift control

The pinned commit is the contract; behavior merged after it does not silently
amend these files. Before either native reimplementation consumes the spec for
a milestone, compare the pin with the target app release. If behavior has
drifted, re-pin the specification in a documentation PR that:

1. reviews the `app/` changes in `PINNED_COMMIT..TARGET_COMMIT`,
2. updates every affected behavior, acceptance criterion, test mapping and
   source link,
3. updates the pinned commit/date/app-version table above, and
4. appends a short entry to the revision log below.

Preference keys, stored types, defaults and sync eligibility are normative in
[preferences-and-sync.md](preferences-and-sync.md) and
[durable-state.md](durable-state.md). Other specs must link to those tables
rather than maintain a competing copy; if a conflict is found, those two
documents win until the conflict is corrected.

### Spec revision log

| Revision | Pinned commit | Change |
| --- | --- | --- |
| 1 | `7fccbac28a28a37c6749e79935a64f31a487c683` | Initial behavioral inventory for the native reimplementation baseline |
| 2 | `6279840a283d1c6e2d1522a99f915323e448edc5` | Re-pin to app 5.1.96: starter/article revisions and caches, perek illustrations, reading-progress measurement, perush metrics, Windows desktop contract, schema/test inventory updates |

## Gap register (rolled up)

Each spec ends with its own gaps. The headline items:

1. **MacCatalyst shipping status** is undefined — the target compiles and
   carries entitlements/assets, but no store release pipeline exists at the
   pinned commit. Reimplementation planning should treat iOS+iPadOS as the
   Apple baseline.
2. **Home navigation is compile-time selected** (`UseHomeNavigation`,
   default true). The legacy flyout model still compiles and is exercised by
   the Windows legacy e2e suite. Both models are specified in
   [navigation.md](navigation.md); a reimplementation implements the home
   model only.
3. Fine-grained animation timing, exact colors, and pixel layout are
   documented where they are behavioral (e.g. chrome hide/reveal) but the
   visual theme resource dictionary itself is not transcribed; see the gap
   note in [text-display.md](text-display.md).
4. The exact Hebrew wording of every error/empty state is captured for
   primary surfaces; secondary dialog copy is catalogued in
   [misc-screens.md](misc-screens.md) and the per-spec gaps.

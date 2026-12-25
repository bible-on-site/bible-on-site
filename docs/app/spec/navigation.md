# Navigation, shell, Back policy, and deep links

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

This spec defines how users move through the app: the navigation container,
the two compile-time navigation models, the route table, the Back/Up input
policy, deep links, and the serialization rules that keep navigation safe.

## 1. Compile-time navigation models

The `HOME_NAVIGATION` compile flag (`UseHomeNavigation` msbuild property,
**default true**) selects between two models. Evidence:
[`BibleOnSite.csproj`](../../../app/BibleOnSite/BibleOnSite.csproj) lines
26-27, [`Config/HomeUxPreview.cs`](../../../app/BibleOnSite/Config/HomeUxPreview.cs).

| | Home navigation (shipping default) | Legacy flyout (compile-time rollback) |
| --- | --- | --- |
| Root page after startup | `HomePage` | `PerekPage` (the reader itself) |
| Flyout drawer | **disabled** — no hamburger menu exists | enabled, right-edge/hamburger opened |
| Primary navigation | home tiles + capsule back/home buttons | flyout destination rows |
| `HomeSearchPage` route | registered | not registered |
| Windows nav pane | disabled (no pinned pane) | adaptive pinned/overlay pane |

**A reimplementation implements the home-navigation model only.** The legacy
model survives at the pinned commit for the Windows legacy e2e rollback
binary and is specified here for completeness because several shared
mechanisms (reader-division anchoring, flyout destination resolution) still
shape behavior that leaks into shared code paths.

## 2. The Shell container

Evidence: [`AppShell.xaml`](../../../app/BibleOnSite/AppShell.xaml),
[`AppShell.xaml.cs`](../../../app/BibleOnSite/AppShell.xaml.cs),
[`AppShell.HomeUx.cs`](../../../app/BibleOnSite/AppShell.HomeUx.cs).

- One Shell with a **single root ShellContent** whose route is `PerekPage`.
  At process start its content is `LoadingPage`;
  `AppShell.CompleteStartup()` swaps in the real root — `HomePage`
  (home model) or `PerekPage` (legacy) — in place, reusing the same native
  navigation container rather than pushing a second root. On Windows the
  swap is deferred until the loading page's `Loaded` event because the
  native frame drops earlier replacements.
- The Shell is RTL (`FlowDirection=RightToLeft`) with flyout width 300 and
  a translucent `#80000000` backdrop (the backdrop matters on iOS, where the
  default is transparent).
- On iOS/MacCatalyst the native root is forced RTL
  (`UISemanticContentAttribute.ForceRightToLeft`) so the (legacy) drawer
  opens from the right edge; `FlyoutHeader` is nulled there because the
  scroll-inset race can permanently hide the first flyout rows — the logo
  renders inside the scrolling content instead.
- Analytics screen reports are emitted from the Shell `Navigated` handler —
  see [analytics.md](analytics.md).

### Route table (all registered at startup)

Registration is in the `AppShell` constructor; the route **constants** live
in [`IAppNavigator.cs` (`AppRoutes`)](../../../app/BibleOnSite/Services/IAppNavigator.cs).

| Route string | Page | Notes |
| --- | --- | --- |
| `PerekPage` | `PerekPage` (root; `LoadingPage` until startup completes) | perek reader division |
| `calendarReader` | `PerekPage` | pushed above calendar/home so Back returns to the viewed context |
| `searchReader` | `PerekPage` | search-result landing reader |
| `ParashaListPage` / `ParashaPage` | parasha list / reader | |
| `MasoraPage` | `MasoraPage` | |
| `MoadimListPage` / `MoedPage` | moadim list / moed reader | |
| `LearningCalendarPage` | calendar | |
| `TanahpediaPage` / `tanahpediaCategory` / `tanahpediaEntry` | Tanahpedia | entry takes `?uniqueName=` |
| `ArticlesPage` / `articleDetail` / `AuthorsPage` | articles | detail takes `?articleId=&perekId=` |
| `DailyBulletinPage`, `TosPage`, `ContactPage`, `DonationsPage` | content pages | |
| `PreferencesPage` | settings overview | `?section=packs` query swaps content into pack management on the same page instance (and a later section-less entry restores the overview — the packs view must not trap the page) |
| `DisplayPreferencesPage`, `PerekPreferencesPage`, `RecitationPreferencesPage`, `SoundPreferencesPage`, `BookmarksPage`, `ExtensionPacksPage`, `SupportPreferencesPage` | preference detail pages | |
| `HomeSearchPage` | home search host | only registered in home-navigation builds |

### Reader divisions

`AppRoutes.ReaderDivisions` maps every live reader route to a division:
`PerekPage`/`calendarReader`/`searchReader` → **Perek**; `ParashaPage` →
**Parasha**; `MasoraPage` → **Masora**; `MoedPage` → **Moed**. The division
concept matters because a division groups interchangeable instances of one
reading surface: activating a division must land on a reader *of that
division*, never on a foreign reader the stack happened to end on.

### Navigation serialization (safety contract)

Evidence: `ShellAppNavigator` + `Helpers/NavigationGate` in
[`IAppNavigator.cs`](../../../app/BibleOnSite/Services/IAppNavigator.cs) and
[`NavigationGate.cs`](../../../app/BibleOnSite/Helpers/NavigationGate.cs).

- **Every** navigation funnels through one static `NavigationGate`. While a
  navigation is in flight, a second user-triggered `GoToAsync` is **absorbed**
  (dropped) — repeated taps cannot stack duplicate pages or fault the native
  controller (an unguarded second iOS transition is a fatal ObjC exception).
- Dependent/programmatic navigation (app links retargeting the reader) uses
  `GoToQueuedAsync`, which **queues** behind the in-flight transition instead
  of being dropped — the request must reach its destination.
- After `Shell.GoToAsync` resolves, the gate is held until Shell raises
  `Navigated`, bounded by a 1500 ms liveness wait (releases the gate when
  `Navigated` never arrives — a liveness bound, not a performance deadline).
- Navigation failures inside fire-and-forget tap handlers are caught and
  logged (`Console.Error`) rather than crashing — a deliberate failure
  boundary throughout the app.

## 3. Home-navigation model (shipping)

### Structure

- Root: [`HomePage`](../../../app/BibleOnSite/Pages/HomePage.xaml) — see
  [home-screen.md](home-screen.md). Everything else pushes above it.
- `Shell.FlyoutBehavior` is `Disabled` at the Shell level, and
  `ApplyNavPane` force-keeps it disabled plus `FlyoutIsPresented=false`.
  The flyout content template still exists in XAML but is unreachable in
  this model.
- App links while no reader is in the stack are opened by the shell itself:
  `OpenHomeUxAppLinkAsync` pushes `calendarReader`; the reader consumes the
  pending target. If any `PerekPage` already exists in the navigation stack,
  the reader owns the link instead. Failures keep the pending target for the
  next appearance. A link arriving while the startup root is still
  materializing is queued until the startup content raises `Loaded`, then
  the same queued navigation runs — the dependent reader transition never
  races the Shell content swap or disappears with the loading page.

### Capsule chrome in home-navigation builds

Evidence: [`Controls/SharedTopBar.cs`](../../../app/BibleOnSite/Controls/SharedTopBar.cs)
(`ConfigurePreviewNavigation`).

The shared top bar restyles: band height 72 px (vs 56), pill height 52
(vs 40), radius 16, white/`#111C2C` band colors. The capsule's two segments
are re-purposed — there is no hamburger:

1. **Back** (flow-first; AutomationId `TopBarBackButton`; semantic "חזרה"):
   flow-direction arrow glyph. Enabled only when in-app history or a
   page-owned transient surface exists (same rule as legacy). Pressing it
   routes into the shared Back pipeline.
2. **Home** (AutomationId `TopBarHomeButton`; semantic "מסך הבית"): home
   glyph, **always enabled**. Pressing it navigates to `//PerekPage` — an
   absolute route that pops the entire stack back to the root home page.

AutomationIds in home builds deliberately differ from the legacy ones
(`TopBarBackButton` moves to the first button; the second becomes
`TopBarHomeButton`) — the e2e suites depend on these ids.

### Reader chrome differences in home builds

The perek reader reconfigures substantially — evidence
[`PerekPage.HomeUx.cs`](../../../app/BibleOnSite/Pages/PerekPage.HomeUx.cs):

- The fan menu (previous/today/picker/next satellites) is hidden; the header
  bookmark button is hidden (bookmark moves into the reader menu overlay);
  the menu overlay gains a **share-chapter** action and a preferences entry.
- Top toolbar and bottom dock **overlay** the reading viewport and
  auto-hide: user scroll/drag reveals them, an idle timer (100 ms tick
  driving a scroll-idle state machine) hides them again, except while any
  interactive surface is active (selection, focused pasuk, playback,
  articles view, search, menu, perushim panel, picker). At scroll edges the
  corresponding bar stays because the header/footer reserve its space.
  Hide animation 240 ms, reveal 160 ms, cubic-out.
- The reading-progress bar translates up under the toolbar; article list and
  carousel headers inset below the 72 px bar.
- On Android the toolbar/picker get explicit native elevation (8/9 ×density)
  so the RecyclerView content cannot paint above them, with no shadow
  outline.

## 4. Legacy flyout model (compile-time rollback)

Evidence: flyout template in [`AppShell.xaml`](../../../app/BibleOnSite/AppShell.xaml),
tap handlers + `AppRoutes.FlyoutPage` logic.

### Destinations (in order, mirroring the website drawer)

1. על הפרק — `FlyoutAlHaperek`
2. מסורה על הפרק — opt-in only (visible when the מסורה preference is on)
3. פרשה על הפרק (list)
4. מועדים על הפרק (list)
5. הרבנים
6. עלון יומי
7. תנכפדיה
8. לוח לימוד יומי
9. תנאי שימוש / תרומות / צור קשר / העדפות

Group headings: לימוד על הפרק · חלוקות נוספות · אפשרויות לימוד נוספות ·
כלי לימוד · שונות. The selected-destination highlight tracks the settled
Shell location (`FlyoutMenuState`).

### Destination resolution rules (`AppRoutes.FlyoutPage`)

- Activating a **reader division** whose reader already exists in the stack
  navigates back to the deepest live reader of that division (pages above it
  pop). A foreign reader, intermediate menu pages, and pushed detail pages
  are all popped above it.
- The Perek division is special because its reader is the Shell root — it
  always exists beneath the stack.
- A **non-reader** destination pushes above the deepest live reader of any
  division (replacing a sibling menu page there), so Back returns to the
  reading — including search/calendar reader history.
- After any flyout activation the overlay drawer closes; a pinned Windows
  pane stays open.

### Windows adaptive navigation pane (legacy model only)

Evidence: `AppShell.xaml.cs` adaptive-pane region,
[`docs/app/windows-desktop-ux.md`](../windows-desktop-ux.md).

- The pin decision uses the **measured native client width minus the
  measured open-pane width**: docking is allowed only while at least
  `DesktopLayout.ReaderViewportMinWidth` (700 dip) remains for reading
  (stock pane width is 300 dip, so its compatibility breakpoint is 1000).
  Above that threshold the flyout **pins** as a locked navigation pane
  beside the content (`FlyoutBehavior.Locked`); below it, it is a transient
  overlay. The transition never pops an overlay open on a narrow crossing.
- The hamburger toggles collapse/expand when locked, opens the overlay
  otherwise. The collapse choice persists in
  `BibleOnSite.WindowsNavPanePinned` (Windows-only, MAUI Preferences —
  **not** part of cloud sync) and survives narrow/wide crossings.
- The native WinUI `NavigationView` back arrow and pane-toggle button are
  suppressed; the window title bar and shared top bar own their respective
  affordances. `FlyoutIsPresented` is re-asserted onto the native control
  after it finishes loading because MAUI drops the sync in minimal mode.
  See §8 for the shared desktop chrome layer.

## 5. Shared Back/Up policy

This section is normative for **both** models. It extracts and supersedes
[`docs/app/back-navigation-policy.md`](../back-navigation-policy.md) (which
predates home navigation — where they disagree, the capsule behavior in §3.2
is the current truth).

### Input unification

**Every** Back input — Android system/gesture/predictive Back, in-app capsule
button, iOS edge-swipe interactive pop, Windows title-bar button, keyboard
accelerators — lands in one pipeline: `IWindow.BackButtonClicked` →
`AppShell.OnBackButtonPressed`. No parallel pop handlers. On Android,
`MainActivity` registers an always-enabled `OnBackPressedCallback` so even
root presses (which MAUI's own callback would drop) reach the pipeline; when
the managed layer declines, the callback steps aside and re-dispatches to the
platform.

### Consumption order at any Back press

1. **Fullscreen media** exits first (`MediaFullscreen.TryExit`) — a
   transient surface always owns Back before navigation or exit.
2. **Page-owned transient surfaces** in page order: for the reader these are
   picker, fan menu, menu overlay, chapter search, perushim sheet, focused
   pasuk/selection surfaces — exact arbitration lives in `ReaderBackPolicy`
   (see [perek-reader.md](perek-reader.md)).
3. **Shell navigation**: pops the section stack. Presses landing inside an
   in-flight Navigating→Navigated window are consumed rather than
   double-popping (`NavigationSettleWatch`).
4. **Root exit confirmation** — only when the press would otherwise leave
   the app (Android/Windows; see below): a dialog titled `תנ"ך על הפרק`,
   message `מקווים שהלימוד היה מועיל, להתראות בפרק הבא!`, destructive-red
   `צא מהישומון` / neutral `המשך ללמוד`. Repeated presses while the dialog
   shows are swallowed. Evidence:
   [`Helpers/ExitConfirmation.cs`](../../../app/BibleOnSite/Helpers/ExitConfirmation.cs).

### Platform matrix

| Platform | In-app Back control | System/history Back | Root exit |
| --- | --- | --- | --- |
| Android | Capsule hidden by default; tri-state override in Preferences → תצוגה (`inAppBackButton`: default/show/hide — visibility only, never disables OS Back, ignored off-Android, **excluded from cloud sync**) | always-enabled dispatcher callback → shared pipeline; predictive-Back safe | exit confirmation |
| iOS/iPadOS | capsule visible on pushed pages (no universal system Back); native edge-swipe preserved | UIKit interactive pop gated on real history (`InteractivePopGestureRecognizer.Enabled = stack.Count > 1`) | **no root exit path** — iOS has no root Back source; stale interactive-pop probes are deferred/cancelled rather than showing the exit dialog |
| Windows | **no capsule Back** — the window title bar owns it (`TitleBar.LeadingContent`), disabled at root except when a transient overlay gives it work; Alt+Left and mouse XButton1 are shared window accelerators | same shared pipeline | exit confirmation |
| MacCatalyst | as iOS | as iOS | as iOS (no exit path) |

### Capsule layout contract (both models)

Evidence: `SharedTopBar` and the policy doc.

- One shared top bar for every ordinary page: band + 1 px separator,
  navigation capsule at the start edge, center slot (title pill or search
  field), trailing slot (page actions, reserved width).
- RTL interface: the first capsule control anchors the far-right edge. The
  Back arrow glyph resolves from the **effective flow direction** (nearest
  ancestor pinning LTR/RTL), never the device language: RTL → right-pointing
  arrow. FluentUI glyphs are not auto-mirrored; the selection in
  `SharedTopBar.BackGlyph` is the single mirroring step.
- Legacy model: the Back slot is **reserved** — at a root destination it
  stays visible but genuinely disabled (`IsEnabled=false` + grey glyph),
  never appearing/disappearing and shifting neighbors. The Android
  Show/Hide preference removes the affordance entirely when set to Hide.
- A disabled Back is non-actionable: the click handler re-derives live state
  before routing, so a stale enabled paint can never reach the pipeline and
  skip to leaving the app.
- `BackEnabled` derives from exactly one state: Shell back-stack depth > 1,
  OR any page-owned transient surface reported through the bar's
  `BackStateProvider` (focused pasuk, reader menu, open search, selection
  mode, media fullscreen, Tanahpedia in-place entry trail).
- `BackChrome.Apply` re-evaluates on every Shell `Navigated` and on every
  `PreferencesChanged`, so the Android visibility choice applies to open and
  future pages alike.

### iOS edge gestures

Evidence: `AppShell.xaml.cs` iOS region.

- A shared right-edge pan recognizer opens the legacy drawer on a right-edge
  leftward pull (RTL mirror of MAUI's left-edge flyout pan): touch must
  start in the right 10% band, horizontal intent must dominate
  (`|x| > |y|`, moving left). It cannot be prevented by other recognizers
  and is installed on the UIWindow. It is suppressed while the drawer is
  open, when the page disables the flyout (e.g. pasuk selection), or when
  navigation history exists (then the edge belongs to standard history Back).
- In home-navigation builds the drawer is disabled, so this gesture never
  fires — the edge belongs to history Back once pages are pushed.

## 6. Deep links and in-content links

Evidence: [`Helpers/AppLinkHelper.cs`](../../../app/BibleOnSite/Helpers/AppLinkHelper.cs),
[`Platforms/Android/MainActivity.cs`](../../../app/BibleOnSite/Platforms/Android/MainActivity.cs).

### Platform support matrix (pinned commit)

| Platform | Mechanism | Status |
| --- | --- | --- |
| Android | verified App Links: `https` on `xn--febl3a.co.il` / `xn--febl3a.com`, path prefix `/929`, `autoVerify` | **supported** |
| iOS | — | **not supported** (no associated domains/universal links at the pinned commit) |
| Windows | — | not supported (no protocol/URI activation) |

`929.org.il` is deliberately unclaimed: it is a Cloudflare redirect that
cannot host `/.well-known/assetlinks.json`, so filters for it could never
verify on Android 12+. The two Hebrew IDN domains (תנך.co.il / תנך.com,
punycode above) serve the site and host assetlinks.

### Link grammar

```
/929/{perekId}            — perek 1-929
/929/{perekId}/{articleId}— article within the perek context
?pasuk=N  or  #pasuk-N    — pasuk scroll anchor (1-based)
```

- `perekId` must be 1-929; `articleId` must be positive; both numeric.
- A pasuk anchor has meaning only without an article segment: article
  targets **drop** the anchor instead of carrying a dead field.
- Host is not validated inside the parser — the platform intent filter
  already constrains hosts.
- Links arriving before the reader loads are stored as a pending target and
  consumed during the reader's initial load; links arriving while the app
  runs raise an event that retargets the running reader (through the queued
  navigation path). In home builds the shell itself pushes `calendarReader`
  when no reader exists yet (§3.1).

### In-content HTML links

Links tapped inside rendered article/perush/Tanahpedia HTML are classified
against the same grammar (`ClassifyContentLink`):

| Kind | Behavior |
| --- | --- |
| `/929/...` perek/article/pasuk | navigates natively through the app-link channel |
| `/pedia/{slug}` | pushes the Tanahpedia entry page natively where a handler is supplied; otherwise browser |
| other site pages | external browser |
| external absolute URLs | external browser |
| fragment-only/relative/unresolvable | ignored |

### Notification links

Notification taps carry their own constrained link validation — see
[notifications.md](notifications.md).

## 7. Blocking dialogs

Evidence: [`docs/app/blocking-dialogs.md`](../blocking-dialogs.md),
`AppDialogs`/`Controls/AppDialogPopup`.

All blocking dialogs (alerts, confirmations, destructive confirmations, the
exit prompt) render through **one styled presenter**
(`AppDialogs.UsePresenter(Controls.AppDialogPopup.ShowAsync)`) so colors,
button order, radius, and typography cannot drift. `DisplayChoiceAsync`
returns true only on explicit accept — never on cancel or presentation
failure; destructive confirmations render the affirmative in red.

## 8. Windows desktop window contract

Evidence: [`Platforms/Windows/DesktopWindowChrome.cs`](../../../app/BibleOnSite/Platforms/Windows/DesktopWindowChrome.cs),
[`Helpers/DesktopInput.cs`](../../../app/BibleOnSite/Helpers/DesktopInput.cs),
[`Helpers/DesktopLayout.cs`](../../../app/BibleOnSite/Helpers/DesktopLayout.cs),
[`Helpers/DesktopNavPlan.cs`](../../../app/BibleOnSite/Helpers/DesktopNavPlan.cs),
[`Helpers/WindowPlacementPlan.cs`](../../../app/BibleOnSite/Helpers/WindowPlacementPlan.cs),
[`Platforms/Windows/PopupFocusScope.cs`](../../../app/BibleOnSite/Platforms/Windows/PopupFocusScope.cs),
[`Platforms/Windows/ReaderWheelNavigation.cs`](../../../app/BibleOnSite/Platforms/Windows/ReaderWheelNavigation.cs).

The Windows app is a desktop reader, not a stretched tablet window. One
shared per-window chrome layer owns this contract; pages opt in through
`IWindowsDesktopSurface` and the optional search/fullscreen/unit-navigation
surfaces. This section remains pinned inventory. By contrast, companion-spread
geometry, foldable/resizable state retention and native page-turn
implementation are forward-looking decisions in
[adaptive-reading.md](adaptive-reading.md).

### Window size and placement

- Minimum window size is 460×560 dip. First run opens centered in the work
  area at a desktop-class size (target 1140×840, clamped to the work area),
  not maximized.
- Placement persists in the Windows-only preference key
  `BibleOnSite.WindowsWindowPlacement` as invariant-culture
  `x,y,width,height|maximized` (`maximized` is `0`/`1`). It is applied
  before the platform window exists, so there is no visible jump.
- While running, only the restored/non-maximized frame updates the saved
  rectangle. Closing maximized (including after a minimize) restores
  maximized with the previous normal rectangle.
- Saved rectangles are repaired rather than trusted: malformed values fall
  back to first-run placement; valid rectangles clamp to the work area they
  overlap most, shrink when the display shrank, and keep at least an 80-dip
  grabbable edge on screen. This state is local and never cloud-synced
  ([durable-state.md](durable-state.md)).
- The Windows-only `alwaysOnTop` preference is pushed to the Win32 z-order
  band live, including after startup preference load and fullscreen/presenter
  transitions.

### Readable layout

- Desktop caps are normative: scripture/article reader column 920 dip,
  reader bottom bar 560 dip, perushim sheet 760 dip, generic content column
  960 dip. Caps center their content while the surrounding shell chrome and
  carousel cells still fill the viewport.
- The legacy navigation pane contract is in §4.3; in shipping home
  navigation there is no pinned pane at all. Where the pane exists, docking
  must leave at least 700 dip of reader viewport after subtracting the
  measured native open-pane width from the measured client width.

### Keyboard and mouse input

- Keyboard accelerators are real WinUI `KeyboardAccelerator`s rather than
  preview hooks: a focused child control first gets its normal caret,
  selection, scrolling, or inner-navigation keys. Only unclaimed input
  reaches the window layer.
- **Back input**: Alt+Left and mouse XButton1 share the exact Back pipeline.
  Their ordering is blocking dialog (safe dismiss) → open transient flyout →
  the current page's topmost transient surface → in-app navigation history.
  At root they are consumed without exiting; exit confirmation remains
  behind the real title-bar Back/system path. Esc uses the same transient
  peeling but **never navigates and never exits**.
- **Ctrl+F** invokes the current page's desktop search surface: readers open
  or refocus their unit search, home opens the search page, and catalogue
  pages focus their visible filter input. Pages without such a surface leave
  the key unhandled.
- **F11** toggles fullscreen only on a reader implementing the fullscreen
  surface and only while no flyout overlay owns input.
- **PgUp/PgDn** and unclaimed horizontal arrows step one reading unit on
  reader surfaces. In Hebrew RTL flow left means next (+1) and right means
  previous (−1). A picker, menu, search, selection, fullscreen chrome, or
  other transient surface makes the key do nothing rather than changing the
  unit underneath it; corpus edges leave the key unhandled.
- **Mouse wheel** belongs to the innermost scrollable reading pane first.
  Only overflow at that pane's edge accumulates toward unit navigation; one
  physical detent is 120 delta, high-resolution partial deltas accumulate,
  and even a multi-detent event performs at most one unit step while keeping
  only the partial remainder. Wheel toward the user steps next; wheel away
  steps previous. Fixed headings/chrome outside every reading pane,
  horizontal wheel input, modifier chords, direction changes, and scrollable
  panes reset accumulation and never repurpose input.
- The title bar has one Back button and the duplicate native WinUI
  NavigationView back/pane-toggle buttons are suppressed. Pages keep their
  shared top-bar navigation affordance.

### Keyboard focus and modal surfaces

- After every navigation — and after the startup content swap, which is not
  a navigation — the current page receives a sensible initial focus target.
  A page surface wins (for example an open reader search input); otherwise
  home-navigation pages focus their shared navigation control and legacy
  pages use the title-bar navigation entry point. Focus hand-off is
  re-evaluated when a page's native handler materializes, and unloaded pages
  are unhooked.
- Opening a transient navigation overlay moves focus to its first enabled
  row once native containers realize; closing it returns focus to the title
  bar navigation control. A locked pane is persistent chrome and does not
  steal focus on pin/unpin.
- In-tree modal overlays (unit pickers and search filter sheets) capture
  the pre-open focused element **once per open session**, move focus into
  the modal, and set Tab/Shift+Tab cycling inside it. Entry retries stop as
  soon as focus arrives by any path, so they never yank focus away from a
  user choice. Closing restores the captured element when focus is inside
  the dying popup or lost, but never when focus has legitimately moved to a
  live outside element.
- Catalogue filter inputs have a two-step Esc contract: a focused non-empty
  input clears its query; a focused empty input unfocuses. Neither step
  navigates Back.

### Reader carousel stability

Windows reader carousels show exactly one unit in the measured viewport
(zero peek insets) and keep programmatic jumps unanimated. Resize,
navigation, and native realization can expose recycled item containers
before the target exists; the shared carousel therefore re-resolves the
logical current item before deferred native scrolling, coalesces resize
notifications until after layout, and never snaps to a stale projection.
Reader-specific consequences are specified in
[perek-reader.md](perek-reader.md) §13.

## Acceptance criteria

- AC-1: In a shipping (home) build there is no way to open a flyout drawer;
  the root after startup is the home screen; capsule shows back+home.
- AC-2: Tapping the capsule home button from any depth returns to the home
  screen in one action.
- AC-3: Rapidly double-tapping any navigation tile/row never stacks two
  copies of the destination page.
- AC-4: With a perek open above home, pressing system Back (Android) returns
  to home; pressing it again at home shows the exit confirmation, and
  choosing `המשך ללמוד` keeps the app open without losing reader state.
- AC-5: Opening `https://xn--febl3a.com/929/154?pasuk=3` on Android cold-starts
  into the reader at פסוק ג of perek 154; the same link while the app is
  backgrounded retargets the running reader.
- AC-6: An in-article link to `/929/200/45` opens article 45 natively; a
  link to `/pedia/<slug>` opens the entry natively; an external link opens
  the browser.
- AC-7: At every root destination the capsule Back (legacy builds) is
  visible but disabled and non-actionable.
- AC-8: On iOS, the right-edge swipe performs history Back only when real
  navigation history exists.
- AC-9: In legacy builds, activating a flyout division whose reader is
  already in the stack returns to that reader with its state intact;
  activating a non-reader destination and pressing Back returns to the
  reading.
- AC-10: On Windows, Alt+Left and mouse Back peel transients before
  navigating, Esc never navigates, Ctrl+F reaches the page's search/filter
  surface, and PgUp/PgDn plus free horizontal arrows step one reading unit
  in the Hebrew direction only when no transient surface owns input.
- AC-11: On Windows, ordinary wheel input scrolls a reading pane; only a
  full detent overflowing its top/bottom edge steps one unit, while fixed
  chrome and horizontal/modified wheel input never navigate.
- AC-12: Closing and reopening the Windows app restores its last valid
  normal rectangle and maximized state within visible work-area bounds;
  corrupt or off-screen placement falls back safely.
- AC-13: Opening a Windows picker or filter sheet traps Tab inside the
  modal and closing it restores the pre-open focus unless focus was
  deliberately moved elsewhere.

## Test mapping

- Unit: `BackChromePolicyTests`, `BackChromeTests`, `BackExitPlanTests`,
  `NavigationGateTests`, `NavigationSettleWatchTests`, `NavigationTests`,
  navigation failure/recovery tests, `AppLinkHelper` tests, flyout-destination
  tests (#3263), `ReaderBackPolicyTests`, `DesktopInputPlanTests`,
  `DesktopUnitNavigationTests`, `DesktopNavPlanTests`,
  `WindowPlacementPlanTests`, `PopupFocusPlanTests`, `DesktopSearchInput` tests —
  all in `app/BibleOnSite.Tests`.
- Mobile e2e: configuration tests for Android/iOS back/edge gestures,
  `HomeReaderDestinationTests`, `IosReaderTests`.
- Windows e2e: navigation, popup-focus, wheel, and layout suites in
  `app/BibleOnSite.Tests.E2E` (`WindowsDesktopLayoutTests`,
  `PerekWheelNavigationTests`, `ParashaWheelNavigationTests`, picker/focus
  suites), including the legacy-pane rollback binary
  (`UseHomeNavigation=false`).

## Gaps

- `NavigationSettleWatch`'s exact timing window is implementation detail;
  the normative rule (presses during a transition are consumed once) is
  stated but millisecond constants are not contractual.
- The Windows title-bar drag/double-click behavior is OS chrome and
  unverifiable from CI; see the validation notes in the superseded policy
  doc.
- Exact flyout row subtitles/copy live in `AppShell.xaml`; they are
  catalogued but not individually contractual in the legacy-only model.

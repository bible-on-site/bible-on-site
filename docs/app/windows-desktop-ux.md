# Windows desktop UX (#2766)

The Windows build shares the touch-first MAUI layouts with mobile. This
document records the desktop input model, the adaptive column rules, the
defects found in the usability audit, and what is deferred to later
increments.

## Keyboard and pointer model

| Input | Behavior |
| --- | --- |
| `Alt+Left` | Shared Back pipeline (same as title-bar Back and mouse Back). |
| Mouse X1 (Back) button | Same Back pipeline. X2 is ignored: mouse-forward normally means forward navigation history, which the app does not maintain; reusing it as a next-unit command would be ambiguous. |
| `Esc` | Peels the topmost transient surface only — never navigates, never exits. |
| `Ctrl+F` | Opens/re-focuses the in-page search on Perek and Parasha readers, and on Tanahpedia (landing + entity-type), Articles and Authors pages (`IWindowsSearchSurface`). |
| `PgUp` / `PgDn` | Previous/next reading unit on all four readers (Perek, Parasha, Masora, Moed — `IWindowsUnitNavSurface`). Only fires while no transient surface owns input and the corpus has a previous/next unit. |
| Reader unit chevrons | Windows shows explicit previous/next toolbar buttons on the same four readers. In Hebrew reading order the physical-right chevron is previous and the physical-left chevron is next; their tooltips advertise `PageUp`/`PageDown`, and keyboard activation returns focus to the persistent button after the asynchronous carousel navigation completes. |
| `Left` / `Right` | RTL-aware unit navigation on the same readers and gates: `Left` advances to the next unit and `Right` returns to the previous unit, matching Hebrew reading flow and the reader fan/calendar directional icons. These remain WinUI keyboard accelerators rather than preview-key hooks, so a focused text input keeps caret movement and a focused scrollable/item control keeps its native key handling; only unclaimed arrows step the unit. |
| Mouse wheel | The vertically scrollable reading pane under the pointer owns ordinary scrolling. At its top/bottom edge, one full physical wheel detent overflows into previous/next reading unit on all four readers through the same transient-surface and corpus-edge gates; a unit whose content fits entirely already sits at both edges. Wheel input over fixed reader chrome outside every pane (a unit heading, the column gutters) neither scrolls nor navigates. Horizontal wheel input and modified wheel chords are not repurposed. |
| Touch or pen swipe | On the reading surface, a deliberate physical swipe to the left advances and a swipe to the right returns to the previous unit, matching the flat sliding-pager direction in the shared adaptive-reading contract (#4262 D-4). Perek, Parasha, Masora and Moed use the same transient-surface and corpus-edge gates as keyboard navigation. Vertical gestures scroll; mouse drags do not page. |
| `F11` | Toggles the reader fullscreen presentation on Perek, Parasha and Masora (`IWindowsFullscreenSurface`); `Esc`/Back still exit it first. Ignored while the flyout is open or on non-reader pages. |
| `Tab` / `Enter` / `Space` | Flyout rows are native WinUI buttons on Windows — focusable, activatable, with hover/pressed/focus visuals and automation names. |
| Unit picker popups | Opening a picker moves keyboard focus to the selected row in its first cascading list. `Tab` and `Shift+Tab` cycle within the modal surface, and dismissal restores focus to the control that opened it. |
| Search filter sheets | Opening a filter sheet moves keyboard focus to its first operable control. `Tab` and `Shift+Tab` cycle within the modal sheet, and dismissal restores focus to the filter control that opened it. |

Back ordering (title-bar button, `Alt+Left`, mouse Back — one pipeline in
`Platforms/Windows/DesktopWindowChrome.cs` → `DesktopInputPlan`):

1. Open blocking dialog (`AppDialogPopup.TryDismissTopmost`) → close it
   with the safe-dismiss result.
2. Open shell flyout *overlay* → close it. A locked nav pane is
   persistent chrome, not an overlay — it never consumes Back.
3. Page's topmost transient surface (`IWindowsDesktopSurface.DismissTopmostSurface`):
   reader pages peel fullscreen → picker popup → open fan menu → options
   menu → search → pasuk selection/recitation state.
4. In-app Shell navigation (with the exit confirmation handled by the
   existing `#2467`/`#2460` pipeline — keyboard Back never exits the app).

`Esc` runs steps 1–3 only and consumes the press when something was
dismissed. `Ctrl+F` routes to `IWindowsSearchSurface`; on the Tanahpedia
pages the same surface's `HandleBack()` peels the filter sheet before
closing the whole search panel.

The per-page `*WindowsBack.cs` partials (Alt+Left + focus wiring,
triplicated across Perek/Parasha/Masora) were replaced by the shared
`DesktopWindowChrome` layer plus the `IWindowsDesktopSurface`/
`IWindowsSearchSurface` page contracts. Initial focus lands on the
reader's entry surface on pages that expose one, with a generic fallback
to the shared top bar's navigation button for ordinary pages.

## Home navigation

The app starts on Home. Its search control, daily chapter, and destination
tiles are keyboard accessible. The page toolbar's Home button returns to that
root. The title bar provides the Windows Back control. Use the reader options
menu to jump to the beginning of a reading or open Preferences while keeping
the current reader in the back stack.

## Adaptive navigation pane in the fallback layout

For builds using the fallback layout (`-p:UseHomeNavigation=false`), above `DesktopLayout.NavPaneBreakpoint` (1008 dips of window content
width — WinUI's own expanded-pane threshold) the Shell flyout locks into
a persistent navigation pane beside the content; below it the flyout
returns to a transient overlay. The decision logic lives in
`Helpers/DesktopNavPlan.cs` (pure, unit-tested) and is applied by
`AppShell.ApplyNavPaneWidth` on attach and on every window resize.

- Wide ↔ narrow crossings keep the user's collapse choice: widening
  restores the remembered pinned/collapsed state (an overlay open during
  the crossing counts as reveal intent and lands pinned); narrowing lands
  with the overlay closed.
- The shared hamburger is adaptive: it toggles the locked pane between
  the expanded pane and the collapsed icon rail, and opens the overlay
  in narrow mode (on touch it stays unreachable while the overlay covers
  it, so a press still always opens).
- The collapse choice persists across launches
  (`Preferences["BibleOnSite.WindowsNavPanePinned"]`, Windows only).
  WinUI's locked pane materializes open and can sync `FlyoutIsPresented`
  back to true after the state was applied — the Shell clamps it back to
  collapsed while the remembered choice is collapsed
  (`AppShell.OnShellPropertyChanged`).
- The current destination is highlighted on the pane rows
  (`FlyoutMenuState.CurrentDestination` → per-row `IsSelected`, resolved
  from `CurrentState.Location` via the `AppRoutes` map so registration
  and selection cannot drift) and exposed to screen readers as UIA
  `ItemStatus` (`נבחר` — a `Button` has no SelectionItem pattern).
- A page-level `FlyoutBehavior.Disabled` override (reader selection /
  open search) still wins; on exit the page returns to the ambient
  adaptive behavior instead of forcing Flyout.

## Window behavior

- Minimum window size 460×560 dips.
- First run opens at 1140×840 centered in the work area.
- Bounds + maximized state persist across launches
  (`Preferences["BibleOnSite.WindowsWindowPlacement"]`, `"x,y,w,h|m"` in
  dips); a saved position is kept only when it still intersects a
  connected display, otherwise it is clamped to the primary work area.
- The normal (non-maximized) frame is tracked while running so a
  maximized close restores maximized with the previous normal rect.
- Stacking is ordinary overlapped by default; the Windows-only
  always-on-top opt-in (Preferences → תצוגה) is the single switch that
  moves the window into the topmost band, applied immediately and
  persisted (see increment 4).

## Layout rules

Caps live in `Helpers/DesktopLayout.cs` and apply on Windows only (other
platforms keep `Fill`):

| Constant | Applies to |
| --- | --- |
| `ReaderColumnMaxWidth` (920) | Scripture columns in Perek/Parasha/Masora carousel pages; expanded search results panel. |
| `ReaderBarMaxWidth` (560) | Floating reader bottom bar (its actions were scattered to window edges). |
| `ReaderSheetMaxWidth` (760) | Perushim bottom sheet below the reader-spread breakpoint. |
| `ContentColumnMaxWidth` (960) | Article detail, Tanahpedia entry, Preferences card and settings forms; Articles, Authors, Moadim, parasha-catalogue, learning-calendar and Tanahpedia landing/entity-type content columns. |
| `NavPaneBreakpoint` (1008) | Window width at which the flyout locks into the persistent nav pane. |
| `ReaderCompanionMinWidth`/`MaxWidth` (360–560), `ReaderSpreadGap` (16) | Wide reader companion geometry for articles and docked perushim, planned by `DesktopSpreadPlan`. |

At least `ReaderSpreadMinWidth` (1076 dip), opening articles keeps the
scripture reader visible on the physical right and places a single-column
articles companion on the physical left. Opening the perushim selector in
reading mode docks it as a full-height companion in the same left lane
instead of overlapping the text as a bottom sheet. The reader lane keeps at
least `ReaderViewportMinWidth`; the companion grows from 360 toward 560 dip
with the window. The floating bottom bar and reading-progress hairline align
to the scripture lane instead of the whole window. Narrowing below the rule
collapses articles back to the single-pane articles/text swap and perushim
back to the partial-height bottom sheet; widening restores the active spread
without reloading the unit, article or perushim selection, reading position
or recitation state. Other platforms keep the existing swap and sheet.

The docked selector has square corners, no drag grip, and a native WinUI
close button with a Hebrew tooltip and accessible name. Narrator can identify
the selector title as a level-two heading. The header wraps and sizes to its
contents rather than imposing a fixed height. In Windows contrast themes the
pane uses system window and window-text colors for its surface and border;
the close button retains WinUI theme and keyboard-focus visuals. Because a
contrast theme is not itself a light or dark theme, the window also tracks
the active contrast polarity and selects the matching authored light/dark
palette so explicit MAUI ink does not invert against WinUI text backplates.
The narrow bottom sheet keeps its rounded top edge and drag-to-dismiss
affordance.

On Windows, check the header and keyboard traversal with Narrator and text
scaling up to 200%, and check the divider, border, and focus cues with a
contrast theme enabled. Repeat after snapping and after moving between
monitors with different display scaling; the layout breakpoint is in dip.

`PointerOver` in the shared Button/ImageButton styles now dims to 0.85 —
touch platforms never enter that state.

Reader Back additionally peels the perek/unit picker and the open fan
menu after fullscreen but before menu/search/selection — the pickers
previously fell through to page navigation while still visible (all
platforms benefit).

## Audited defects addressed in this increment

Observed on the pre-change build (master `55797a0`) with UIA + window
rect measurements:

- Flyout destination rows surfaced as `ControlType.Text`/`Custom` with
  `IsKeyboardFocusable=false` — `TapGestureRecognizer` grids: not tab
  stops, no Enter/Space activation, no focus visual, no automation name.
  Now `ControlType.Button`, focusable, with `title, subtitle` names.
- The window opened at the unmanaged OS default — measured 3072×807
  (full monitor width) — and never restored size or position. It now
  opens at 1140×840 centered, clamps resize to a 460×560 minimum, and
  persists bounds + maximized state across launches.
- Icon-only reader controls reported empty UIA names
  (`FullScreenButton`, `ArticlesButton`, `PerekPickerButton`,
  `NextPerekButton`, `PrevPerekButton`, `TodayButton`,
  `PerushimChevronButton`): no automation name, no tooltip. All now
  carry Hebrew descriptions and pointer labels.
- `Esc` did nothing anywhere (verified: the open flyout ignored it —
  pixels unchanged). Now shared dismissal of flyout + page surfaces.
- Alt+Left wiring was triplicated per reader page with fragile
  lifecycle bookkeeping; picker popups and the open fan menu were not in
  any Back chain (Back navigated away underneath them).
- Maximized window stretched scripture, the perushim sheet, search
  results, articles and preferences edge-to-edge; the bottom bar's
  proportional offsets pushed its actions to the window corners.

## Audited defects addressed in increment 2

Observed on master `e6787d9` (Windows Server 2022, 100% scale, 1140×840
window) with UIA tree dumps of the running Debug build:

- The native `NavigationView` pane toggle stayed in the title bar as a
  second menu button with the English UIA name `Open Navigation`, next
  to the shared top-bar hamburger, and swapped sides with the title-bar
  Back between root and pushed pages. It is now kept hidden
  (`DesktopWindowChrome.OnShellHandlerChanged`); the shared hamburger is
  the single menu entry point.
- Every `CollectionView`/`CarouselView` row (each pasuk, article, list
  and calendar row) was announced by UIA/Narrator as
  `Microsoft.Maui.Controls.Platform.ItemTemplateContext`. Rows now get a
  name composed from their own visible text
  (`Platforms/Windows/ListItemAutomationNames.cs` +
  `Helpers/AccessibleItemText.cs`), rebuilt on container recycling;
  nested buttons keep their own names.
- The inactive title-bar Back at a navigation root rendered as a filled
  grey tile (shared Disabled style) — the heaviest glyph in the title
  bar. It is now a transparent, dimmed glyph.
- The fullscreen action had no keyboard shortcut; `F11` now toggles it
  and the tooltips advertise `F11` / `Esc`.

## Audited defects addressed in increment 3

Nav-pane, overlay, highlight and fullscreen behaviors verified on the
Debug build at 125% display scale with UIA bounds and screenshots; the
dialog-dismissal ordering is unit-level reviewed code (live dialog
triggering needs a real pointer on tap-gesture rows):

- A wide window kept navigation behind a transient flyout — the pane now
  locks open beside the content (≈375 px rows) and collapses to a 60 px
  icon rail on hamburger press; the choice persists across restarts.
- The nav pane gave no sense of place — the current destination now
  paints the Fluent-style accent indicator and reports `נבחר` as UIA
  `ItemStatus`; the marker follows detail pages pushed inside a
  destination (deepest route segment owns the highlight).
- `Esc`/Back ignored the shared blocking dialogs — both now peel an open
  `AppDialogPopup` first (a weak-reference open-dialog registry) before
  overlay/page surfaces, and the card carries its own `Escape`
  accelerator for focus inside the dialog.
- The floating exit-fullscreen circle was a draggable `Border` — no tab
  stop, no keyboard activation, no UIA button role. It is now a native
  WinUI `Button` (`ReaderExitFullscreenButtonHandler`): focusable,
  Enter/Space invocable, with its drag-to-reposition preserved on raw
  pointer events (a press that travels past the slop becomes a drag and
  its trailing Click is suppressed).
- The hamburger was open-only; on a locked pane a press had no collapse
  path. It now toggles the pane/overlay through `IAdaptiveNavPane`.
- A collapsed locked pane silently reopened on startup — WinUI's locked
  presenter materializes open and syncs `FlyoutIsPresented` back to
  true; the Shell now clamps the drift while the remembered choice is
  collapsed (verified: restart restores the icon rail).

## Audited defects addressed in increment 4

Owner acceptance criteria for the newest pass: one Windows Back control
whenever history exists, and ordinary window stacking by default behind a
clearly labelled Windows-only always-on-top opt-in.

- **Duplicate Back.** UIA dumps on a pushed page showed *two* enabled Back
  buttons: the title-bar `TitleBarBackButton` and the native WinUI
  `NavigationViewBackButton`. The earlier `BackChromePolicy` carve-out was
  insufficient because `BackChrome.Apply` only writes
  `BackButtonBehavior` while `Shell.GetNavBarIsVisible(page)` is true, and
  every destination sets `NavBarIsVisible=false` — so the Shell toolbar
  state that drives the native arrow was never touched. The suppression
  now lives at the platform layer
  (`DesktopWindowChrome.OnShellHandlerChanged`): once the Shell handler's
  `NavigationView` materializes, MAUI's `Toolbar→IsBackButtonVisible`
  binding is severed (`ClearValue`), the arrow is pinned
  `Collapsed`, and a property-changed callback re-clamps any later
  template/toolbar re-show — the same pattern already used for the pane
  toggle. Verified on the running build: root shows only the disabled
  title-bar Back; pushed Tanahpedia/Preferences pages show only the
  enabled title-bar Back; returning to root disables it again. The
  title-bar button, `Alt+Left` and mouse Back all still ride the shared
  `RunBack()` ordering.
- **Window stacking.** Windows had no always-on-top control at all and no
  documented stacking contract. Ordinary overlapped stacking is now the
  explicit default, and Preferences → תצוגה gained a Windows-only
  **"תמיד מעל חלונות אחרים"** switch (off by default, persisted under the
  non-synced `alwaysOnTop` key so it never leaks to other platforms or
  reinstalls). WinUI 3 exposes no managed topmost API, so
  `Platforms/Windows/WindowZOrder.cs` applies the choice with
  `SetWindowPos`/`HWND_TOPMOST|HWND_NOTOPMOST` (`SWP_NOACTIVATE` — it never
  steals focus or raises the window). `DesktopWindowChrome` applies the
  stored value once the platform HWND exists, re-applies on every
  `PreferencesChanged` (immediate toggle), and force re-asserts after a
  presenter swap so fullscreen/presenter transitions restore the chosen
  band. Verified at runtime via `WS_EX_TOPMOST`: absent key → not topmost;
  `alwaysOnTop=True` → topmost after relaunch; `alwaysOnTop=False` →
  ordinary stacking restored.

## Audited defects addressed in increment 5

Observed on the Debug build at 125% display scale with UIA tree dumps and
screenshots; synthesized input is inert in this session (cursor does not
move, elevated always-on-top Task Manager holds the foreground), so key
presses could not be driven live — accelerator wiring is covered by unit
tests and code review while every UIA-visible change below was verified
in the running tree:

- **List rows announced CLR type names again.** The increment-2 fix had
  silently stopped working: .NET 11 defaults Windows `CollectionView` to
  `Handlers.Items2.CollectionViewHandler2`
  (`RuntimeFeature.IsWindowsCollectionView2HandlerEnabled = true`), whose
  platform view is a WinUI `ItemsView` — not a `ListViewBase` — so the
  mapper append never ran and `ItemContainer` peers fell back to
  `Child.ToString()`: every pasuk read as
  `BibleOnSite.Models.PasukDisplayItem`, every unrealized row as
  `Microsoft.Maui.Controls.Handlers.Items2.ElementWrapper`.
  `ListItemAutomationNames` now also attaches to `ItemsView`: it locates
  the template `ItemsRepeater`, names each container on `ElementPrepared`
  (plus an already-realized-children sweep, a `Loaded` pass and a
  `LayoutUpdated` retry while the name is still empty — WinUI reports a
  null `LayoutUpdated` sender, so the retry delegate captures its
  element), clears names on `ElementClearing`, and drops every cleared
  or content-less container to `AccessibilityView.Raw` so pooled rows
  disappear from the UIA control/content views instead of announcing a
  type name. Verified: 0 framework-named rows among 39 list items in the
  reader tree including the offscreen/virtualized peers that previously
  read `Items2.ElementWrapper`; every pasuk row announces its verse
  text. The legacy `ListViewBase` path is kept for `CarouselView` and for
  the handler-1 feature-switch fallback.
- **Closed fan-menu satellites stayed in the focus/UIA tree.** They were
  transparent and input-transparent but still `IsKeyboardFocusable` and
  announced. `ReaderFanMenu` now sets `IsVisible=false` on closed/reset
  satellites and restores it on open — verified: open tree lists all
  four (`הפרק הבא`/`בחירת פרק`/`הפרק של היום`/`הפרק הקודם`), closed tree
  lists none.
- **No reader keyboard paging.** `PgUp`/`PgDn` did nothing. A shared
  `IWindowsUnitNavSurface.TryNavigateUnit(direction)` contract is now
  routed by `DesktopWindowChrome` and implemented on all four readers
  (Perek/Parasha/Masora/Moed); the readers decline the press when a
  transient surface owns input or the corpus edge is reached (decision
  logic unit-tested in `DesktopUnitNavigationTests`).
- **`Ctrl+F` stopped at the readers.** Tanahpedia landing and
  entity-type pages implement `IWindowsSearchSurface` via
  `TanahpediaSearch.OpenAsync()`/`HandleBack()` (Esc/Back peel the filter
  sheet before the panel); Articles and Authors gained focus/open and
  dismissal paths for their inline search.
- **Gesture-only Moadim cards.** List cards were `Border` +
  `TapGestureRecognizer` — no tab stop, no UIA invoke. Now the shared
  `TappableView` (keyboard/UIA invocable) with identical visuals.
- **Wide-monitor sprawl.** Articles, Authors, Moadim and both Tanahpedia
  pages stretched edge-to-edge; they now cap at
  `DesktopLayout.ContentColumnMaxWidth` (960) centered, Windows only.
- **No text selection anywhere useful.** `PasukTextLabel` gained an
  opt-in `Selectable` flag mapped to WinUI
  `TextBlock.IsTextSelectionEnabled`, enabled only on the focused-pasuk
  overlay — reader rows keep their tap/double-tap/right-click/long-press
  gesture chain untouched.
- **Ordinary pages had no initial focus.** `DesktopWindowChrome` now
  falls back to the shared top bar's navigation button when the page
  does not expose a desktop surface (`SharedTopBar` focus helper).

## Audited defects addressed in increment 6

The settings/preference-row deferral was already satisfied by the shared
`TappableView` migration: current preference rows are native invokable
WinUI buttons. The remaining source-observed modal defect was instead in
the search filter sheets:

- The corpus and Tanahpedia filter sheets are in-tree modal overlays, but
  unlike the unit pickers they had no focus owner: opening one left focus
  on the covered search page, `Tab` could walk that covered page, and
  closing did not deterministically restore the opening filter control.
  Both sheets now use the shared Windows `PopupFocusScope` — WinUI tab-cycle
  containment, initial focus on the first operable sheet control, and focus
  restoration to the captured opener. While a sheet is open, `Ctrl+F`
  re-enters that sheet instead of focusing the covered search input. The
  animated close keeps modal ownership through the collapse animation, then
  transfers focus before hiding the overlay; immediate close paths reset the
  scope so a later sheet never restores a stale target.
  Back/Esc ordering, query text, filter state and result navigation are
  unchanged.

## Desktop search and secondary pages

On Windows, corpus results and recent searches and Tanahpedia results use
two columns at 680 DIP of search panel width and one below that threshold.
Both search content panels cap at 920 DIP; their headers span the available
width. The Tanahpedia filter sheet has a labelled dismiss button like the
corpus filter sheet. In corpus results, arrow keys move focus without
navigating; Enter opens the focused result. Contact, Donations, and Terms
content cap at 960 DIP on Windows without changing the shared toolbar width.

## Settings accessibility and layout

Settings forms use level-2 section headings and name preference controls
with their Hebrew labels. The Perek startup choices keep native button
activation and expose the current choice through Windows UIA `ItemStatus`
(`נבחר`). Display, Perek, Recitation, Sound, Support and Extension Packs
use the same centered 960-DIP Windows cap as the Settings overview;
the cap does not apply on mobile.

## Deferred

- Per-page layout beyond column caps, and the bottom-bar's absolute layout redesign.
- `Ctrl+F` on the remaining non-reader surfaces and finer arrow-key pasuk
  navigation within a unit.
- Full Narrator/Accessibility Insights pass (increments 2–3 fixed the
  UIA names/roles found in tree dumps).
- Windows display-scaling matrix (100/125/150/200%) and text-scaling
  verification.
- Live verification of the remaining gesture-driven in-page tap targets
  from an automated session: `SendInput`/`mouse_event`/`PostMessage`
  injection did not reach MAUI `TapGestureRecognizer`s or
  `KeyboardAccelerator`s in the audit environment. A physical-input pass
  is still owed for those remaining gesture surfaces.

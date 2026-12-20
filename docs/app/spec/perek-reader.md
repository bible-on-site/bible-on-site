# Perek reader (על הפרק)

> Part of the [app specification](README.md) at pinned commit
> `7fccbac28a28a37c6749e79935a64f31a487c683`.

The perek reader is the app's core reading surface: one of the 929 perakim
at a time, swiped horizontally, with layered reading modes, pesukim
selection, playback, commentary, and articles. This spec covers the reader
itself; commentary content is [perushim.md](perushim.md), playback details
are [recitation.md](recitation.md), in-chapter search is [search.md](search.md).

Evidence: [`Pages/PerekPage.xaml`](../../../app/BibleOnSite/Pages/PerekPage.xaml),
[`PerekPage.xaml.cs`](../../../app/BibleOnSite/Pages/PerekPage.xaml.cs),
[`PerekPage.HomeUx.cs`](../../../app/BibleOnSite/Pages/PerekPage.HomeUx.cs),
[`PerekPage.Recitation.cs`](../../../app/BibleOnSite/Pages/PerekPage.Recitation.cs),
[`PerekPage.Search.cs`](../../../app/BibleOnSite/Pages/PerekPage.Search.cs),
[`ViewModels/PerekViewModel.cs`](../../../app/BibleOnSite/ViewModels/PerekViewModel.cs),
and the shared reader coordinators under `Helpers/Reader*.cs` (introduced in
#2573 so all four reader pages share one implementation with per-division
adapters).

## 1. Reader instances and identity

- Three routes host perek readers: the root `PerekPage`, `calendarReader`,
  `searchReader` — all `PerekPage` instances in the Perek reader division
  (see [navigation.md](navigation.md)).
- The carousel holds **all 929 perakim** as items; position = perekId − 1.
  Horizontal swipe (RTL: next chapter is a leftward swipe) moves between
  perakim. Swipes lazy-load the target perek's pesukim (~5 ms SQLite read),
  clear selection, persist the new perek as last-learnt, and fire background
  work (perushim load, adjacent-perek preload, article count refresh) —
  never blocking the next swipe.
- Only the displayed carousel page belongs in the accessibility tree;
  off-screen carousel pages are excluded (`IsOffscreenCarouselPage`).

## 2. Which perek opens first

`GetInitialPerekId()` resolution order (first match wins):

1. An explicit navigation parameter (`?perekId=`, e.g. a calendar day tap).
2. A search-result landing (`searchReader` route carries the result).
3. A cold-start deep link ([navigation.md](navigation.md) §6). A
   pasuk-anchored link synthesizes a pasuk-search landing so the reader
   scrolls to that pasuk and highlights it; an article link additionally
   pushes `articleDetail` after the load settles.
4. The `BIBLE_E2E_PEREK` environment override (test seam).
5. The user's `perekToLoad` preference: **today's perek** (default) or
   **last learnt** — see [preferences-and-sync.md](preferences-and-sync.md).
   "Today" is Jerusalem-time, tzeit-aware: after civil dusk (zenith 96° at
   Jerusalem, NOAA solar approximation matching the website to ~a minute)
   the Hebrew date rolls to the next day. Friday/Saturday resolve to
   Thursday's perek. Unscheduled dates resolve through the cycle logic of
   `PerekScheduleService`; without any schedule data the fallback is the
   closest scheduled perek, finally perek 1.

### Today's-perek resolution contract

Evidence: `PerekDataService.GetTodaysPerekId`,
`PerekScheduleService` (see [data-contracts.md](data-contracts.md)).

- Study cycles: 929 perakim per cycle, 1299-day cycles, a new cycle starts
  every 1302 days (3 unscheduled gap days). Confirmed cycles come from the
  bundled `tanah_perek_date` table; future cycles are **projected** (Sunday
  start, Sun–Thu study days, Fri/Sat review) and flagged as estimated.
- Within a cycle: a scheduled date studies its assigned perek; an
  in-cycle date without assignment **reviews** the most recently scheduled
  perek. Review days list every perek studied in the same calendar week
  (Sunday through that day).
- Dates before the program or in inter-cycle gaps have no schedule.

## 3. Load lifecycle and failure handling

- First load shows a loading overlay (`PerekLoad*` automation ids); any load
  failure lands on a **retryable error panel** (never a spinner forever,
  #2084) — unless a newer navigation already put a perek on screen, in which
  case the failure is stale and must not cover it. Retry re-runs the load.
- After load: the carousel snaps without animation to the target position,
  adjacent perakim preload, the chapter's perushim load in background, and
  the search-landing (if any) applies.
- Returning to an already-running reader honors a pending `?perekId=` query
  like a fresh navigation, re-checks perushim availability (packs may have
  been installed meanwhile), and re-raises the search introduction.

## 4. Page anatomy

```
┌ ReaderToolbar (SharedTopBar; hidden while searching/selection-mode) ─┐
│  [capsule back/home] [perek source title ▾] [bookmark] [⋮ menu]      │
├ ReadingProgressBar (hairline, word-weighted fraction) ───────────────┤
│ ContentArea:                                                         │
│   PerekCarousel → per perek:                                         │
│     header: source, header line, Hebrew date, reading-time badge,    │
│             [play ▶] (when recitation published + qriynot on)        │
│     dedication lines (when present)                                  │
│     PasukimCollection (vertical) or TikkunScrollView (flow)          │
│   ArticlesCollection (replaces text surface in articles mode)        │
│   overlays: PerushimSheet, ReaderMenuOverlay, FocusedPasukOverlay,   │
│             FloatingSearchBar, SelectionBar, RecitationDecoder/Player│
├ ReaderBottomBar: [פרושים ▴] [הצגת הטקסט] [מאמרים] [מסך מלא] ─────────┤
│ ReaderFanMenu (legacy builds): prev/today/picker/next satellites     │
└ PerekPickerPopup (full-page index) ──────────────────────────────────┘
```

In home-navigation builds the toolbar and bottom bar **overlay** the reading
viewport and auto-hide on scroll (see [navigation.md](navigation.md) §3.3);
the fan menu and header bookmark button are hidden, and the ⋮ menu gains
share + preferences entries plus the bookmark action.

### Toolbar

- Center title: the perek's canonical source (`בראשית א`, with additional
  letter for split books), tappable → opens the perek picker. In focused-
  pasuk mode the title becomes `{source} {pasuk}` (#2466).
- Bookmark toggle (`ReaderBookmarkButton`, legacy builds): adds/removes the
  perek bookmark; see [preferences-and-sync.md](preferences-and-sync.md).
- ⋮ menu (`ReaderMenuOverlay`, AutomationId `ReaderMenuOverlay`) — contents:
  - **טעמי עשרת הדברות** picker (visible only when the perek contains an
    עשרת הדברות passage) — meshulav/tachton/elyon display variants.
  - **שניים מקרא** checkbox — hidden in articles mode.
  - **תיקון קוראים** checkbox — hidden in articles mode.
  - **הסתר שם השם** checkbox — the masking master toggle; replacement
    variants are configured in Preferences.
  - Home builds add: bookmark action, **שיתוף** (share chapter), scroll-to-
    start, **preferences** entry.
  - Rows are CheckBox + Label pairs (separate accessibility elements);
    scripture-only rows collapse entirely in articles mode — no blank space
    or focus stop (#3401). The backdrop tap dismisses the menu; menu content
    taps never dismiss.

### Bottom bar

- **פרושים** (chevron-up): opens the perushim bottom sheet — see
  [perushim.md](perushim.md).
- **הצגת הטקסט**: returns from articles mode to the scripture surface.
- **מאמרים**: switches the content area to the perek's articles list; the
  button carries the article count badge from starter counters.
- **מסך מלא** (F11 on Windows): reader fullscreen — hides the toolbar and
  bottom bar, shows a floating exit-fullscreen button. Entering fullscreen
  closes chapter search. F11/escape and the floating button exit it.

### Fan menu (legacy builds only)

A floating action button (`CircularMenuButton`, nav glyph) fans out four
satellites: **previous perek**, **today** (jump to today's perek),
**picker** (open the perek index), **next perek**. The scrim tap closes.
Prev/next disable at the edges of the 929-perek corpus. In home builds the
fan menu is removed entirely and its functions live in the toolbar title
(picker) and capsule.

## 5. Reading modes

### Default mode

Vertical list of pesukim. Each pasuk row shows the pasuk number in Hebrew
letters and the text in the Al Heperek scripture face, justified, RTL —
typography details in [text-display.md](text-display.md).

### שניים מקרא (shnayim mikra)

Every pasuk renders twice consecutively. Rows bind to `PasukDisplayItem`
copies that map back to the same logical pasuk — taps/selection/playback
act on the pasuk regardless of which copy is touched. Toggling the mode
re-renders in place.

### תיקון קוראים (tikkun korim)

The chapter renders as a **continuous flow** (`TikkunFlowView`) instead of
per-pasuk rows — the scroll-training view. Tapping the text **toggles
hiding niqqud and taamim** (the marks), leaving the consonantal text; the
mode remembers nothing — leaving tikkun mode always restores the marked
display (`TikkunMarksHidden` resets). The pasuk numbers remain visible in
the flow.

### טעמי עשרת הדברות (taamim variants)

Evidence: [`Helpers/TaamimVariants.cs`](../../../app/BibleOnSite/Helpers/TaamimVariants.cs),
`aseret-hadibrot.json` embedded data.

- Applies only to perakim containing an עשרת הדברות passage
  (`TaamimVariants.IsPassagePerek`). Three display modes: **Meshulav**
  (canonical dual-marked corpus — the default and the identity-preserving
  text), **Tachton**, **Elyon**.
- The mapping is keyed by canonical perek/pasuk/segment coordinates and is
  source-verified offline data shared with the website; switching modes is
  a pure display transform — it never changes reference identity, search,
  or recitation matching.
- The choice is global and durable: the `taamimMode` preference is persisted
  and cloud-synced ([preferences-and-sync.md](preferences-and-sync.md)), loaded
  into the ambient static `TaamimVariants.Mode` at startup, and re-renders
  through the text-display revision when changed.

### הסתר שם השם (divine-name masking)

Evidence: [`Helpers/DivineNameMasking.cs`](../../../app/BibleOnSite/Helpers/DivineNameMasking.cs),
preferences contract in [preferences-and-sync.md](preferences-and-sync.md).

- A master toggle (menu checkbox + preference) plus **per-name replacement
  options**: אלהים (default: hyphenated `א-להים`), יהוה (default: `ה'`),
  אל (default `א-ל`), שדי (default: as-is). Options per name — as-is,
  elokim-family substitution (ה→ק), hyphenation, `ה'`/`ד'` (yhwh only),
  custom text. Constraints: יהוה cannot render as-is; אל has no custom
  option.
- Masking is a display transform over the canonical text applied at render
  time; it composes with taamim variants through a shared text-display
  revision counter. It never affects search keys, recitation matching, or
  copied/shared text beyond what the display shows (copy/share use the
  display text — see §7).

## 6. Pasuk interaction

### Tap

- **Single tap** on a pasuk: if קריינות is enabled and the pasuk can play,
  plays just that pasuk's recording (pasuk preview); otherwise nothing.
  While chapter search is open, any tap first closes the search.
- **Double tap** (same pasuk, timing via `DoubleTap` tracker): opens the
  **focused pasuk** view — even when the first tap already started a
  preview (the preview keeps playing into the focused view).
- On Android taps are detected natively (`LongPressBehavior.NativeTapped`)
  because MAUI's gesture recognizers fail inside the nested
  CarouselView > CollectionView templates; other platforms use pointer
  press/release timers.

### Long press / right-click — selection mode

- Long-press (mobile: native recognizer; desktop: press timer,
  `ReaderGestureTiming.LongPressDurationMs`) or right-click (Windows)
  **toggles the pasuk's selection** and enters selection mode. Entering
  selection triggers a haptic vibration (`SelectionHaptics`) and never
  interrupts in-flight playback or its moving word marker (#2473).
- While in selection mode, tapping pesukim toggles their selection.
- A tap-release after a long-press is debounced so it cannot immediately
  undo the selection.

### Selection bar

When pesukim are selected (or chapter-recitation mode or an in-flight clip
keeps it up), the normal toolbar is replaced by the selection bar:

- Back arrow — clears the selection.
- Count of selected pesukim.
- **Share** — shares the selected pesukim (see §7).
- **Copy** — copies the display text of the selected pesukim to the
  clipboard.
- **Recitation** button with contextual visual state (Play/Pause/Resume/
  Downloading) and a Hebrew hint describing availability: no recording for
  this perek, recording mismatched to installed text, word/pasuk recitation
  unavailable (alignment not ready), or the download-in-place offer (#3704).
  The exact enablement matrix is [recitation.md](recitation.md).
- The whole toolbar band paints the accent color in selection mode.

### Focused pasuk (deep-reading view)

- Full-screen overlay: the pasuk source label (`{sefer} {perek} {pasuk}`),
  the pasuk text (selectable on desktop for copy, #2766), a play button
  (plays the whole pasuk) or download spinner, a recitation hint line, and
  **all commentaries for the pasuk** in a scrollable list (perush name in
  bold + HTML content) — see [perushim.md](perushim.md).
- Back exits focus **without** stopping playback; the selection bar stays.
  The perushim sheet, if open beneath, survives with scroll position/query
  intact (#3307).
- Chapter search while focused scopes to the pasuk
  (`SetFocusedPasukScope`).

## 7. Sharing and copying

Evidence: [`Helpers/ScriptureShareLinkBuilder.cs`](../../../app/BibleOnSite/Helpers/ScriptureShareLinkBuilder.cs).

- Chapter share (home-build menu) and selection share produce the pasuk
  display text plus a canonical public URL on the **Hebrew-spelled origin**
  `https://תנך.co.il`:
  - whole perek: `/929/{perekId}`
  - pasuk anchor: `/929/{perekId}#pasuk-{n}`
  - selection: anchored at the first selected pasuk in order — unless the
    selection covers the whole perek, in which case it degrades to the
    whole-perek URL (no anchor).
- Share uses the platform share sheet (`Share.RequestAsync`); copy uses the
  clipboard. Empty text shares nothing.

## 8. Reading progress

Evidence: `PerekViewModel.UpdateReadingProgress`, `ReadingProgressEngine`,
issue #2607.

- A hairline progress bar above the content shows the **word-weighted
  fraction** of the chapter already scrolled past, computed from stored
  per-pasuk word metrics in the bundled database — not a naive pasuk count.
- The anchor is the pasuk at the viewport top; when the content tail is
  visible the fraction reads 100% (the web engine's rule). A chapter that
  fits entirely on screen reads 100%.
- Missing metric data (older packs) degrades to no progress and no badge —
  reading never blocks on metrics.
- The header shows a **reading-time badge** (`PerekReadingTimeBadge`) from
  the article/perek reading metrics (word count → estimated minutes).

## 9. Reader search (in-chapter)

The floating search bar (`FloatingSearchBar`) searches within the current
chapter (or the focused pasuk scope). Full contract: [search.md](search.md).
While open it replaces the content area and the toolbar. A "search in
Tanah..." introduction hint (`SearchIntroduction`) appears for new users.

## 10. Articles mode

- The מאמרים bottom-bar button swaps the content area to the perek's
  articles list (`ReaderArticlesView`), grouped per the reader division;
  the badge count comes from the starter counters (0 = no badge; counts
  only render when starter data is loaded).
- A late-arriving starter snapshot rebuilds the list live (#3886).
- Articles open `articleDetail?articleId=&perekId=` — see
  [articles.md](articles.md).
- In articles mode scripture-only menu rows hide and the ⋮ menu shows only
  הסתר שם השם.

## 11. Dedications

Perek-scoped dedication lines render under the header when present
(`DedicationService` — direct scopes plus perek → sefer → helek ancestor
resolution, expired rows excluded server-side). Contract:
[articles.md](articles.md) §7.

## 12. Back arbitration inside the reader

Evidence: [`Helpers/ReaderBackPolicy.cs`](../../../app/BibleOnSite/Helpers/ReaderBackPolicy.cs).

Back presses are owned foreground-first in exactly this order:

1. Exit-fullscreen chrome
2. Unit picker popup
3. Fan menu
4. Reader menu overlay
5. Chapter search
6. Focused pasuk
7. Perushim sheet
8. Selection surfaces (pesukim selection / chapter recitation / in-flight
   clip)
9. (none) — falls through to Shell navigation/exit

A covered surface must not intercept a press meant for the overlay above it.
Only when nothing transient is up does Back navigate.

## 13. Windows desktop specifics

Evidence: [`PerekPage.DesktopSurface.cs`](../../../app/BibleOnSite/Pages/PerekPage.DesktopSurface.cs).

- F11 toggles reader fullscreen; the bottom bar labels the button
  `מסך מלא (F11)`.
- Alt+Left is a Back accelerator.
- Keyboard/unit navigation surface (`IWindowsUnitNavSurface`) supports
  direct perek navigation.
- Pesukim text is not selectable in the list rows (the tap chain owns
  pointer input) but is selectable in the focused-pasuk view.

## Acceptance criteria

- AC-1: Cold start with default preferences opens today's perek per the
  Jerusalem/tzeit resolution; changing the preference to last-learnt reopens
  the last-read perek after restart.
- AC-2: Swiping to the next perek shows it within one frame budget of the
  lazy SQLite read, persists it as last-learnt, and never blocks a rapid
  second swipe.
- AC-3: Enabling שניים מקרא doubles every pasuk in place; both copies share
  selection/playback identity.
- AC-4: In תיקון קוראים tapping the text hides/shows niqqud+taamim; leaving
  the mode always restores marked text.
- AC-5: On a perek containing עשרת הדברות, switching tachton/elyon changes
  only the affected segments and never breaks recitation matching or pasuk
  identity.
- AC-6: Long-press enters selection with haptic feedback; share of a
  whole-perek selection carries no `#pasuk` anchor; share of pesukim 2-4
  anchors `#pasuk-2`.
- AC-7: Double-tap opens the focused pasuk view listing all installed
  commentaries for that pasuk; Back returns to the chapter with scroll
  position and playback intact.
- AC-8: With the perushim sheet open beneath a focused pasuk, one Back press
  closes the focus and leaves the sheet open with its scroll/query state.
- AC-9: A failed first load shows a retryable error; retry succeeds when the
  cause clears; a concurrent successful navigation is never overwritten by a
  stale failure.
- AC-10: The progress hairline reflects word-weighted position and reads
  full when the chapter end is visible.
- AC-11: Airplane-mode reading of any perek works fully offline except
  articles/perushim that were never downloaded.

## Test mapping

- Unit: `ReaderBackPolicyTests`, `ReaderSurfaceStateTests`, reading-progress
  engine tests, taamim/divine-name masking tests, `PerekViewModel` tests,
  carousel/scroll-top helpers — `app/BibleOnSite.Tests`.
- Mobile e2e: reader scenarios (swipe, selection, focus, playback) in
  `app/BibleOnSite.Tests.MobileE2E`.
- Windows e2e: `app/BibleOnSite.Tests.E2E` reader suites incl. fullscreen
  and picker flows.

## Gaps

- Exact animation durations/easings of chrome hide/reveal (240/160 ms
  cubic-out at the pinned commit) are calibrated implementation values, not
  contractual.
- The pasuk row visual internal layout (border, spacing) is a design detail;
  the typography contract is in [text-display.md](text-display.md).
- Gesture timing constants (`ReaderGestureTiming`) are contractual only in
  their roles (long-press duration, scroll debounce), not exact values.

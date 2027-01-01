# Perek reader (על הפרק)

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

The perek reader is the app's core reading surface: one of the 929 perakim
at a time, swiped horizontally, with layered reading modes, pesukim
selection, playback, commentary, and articles. This spec covers the pinned
reader inventory; commentary content is [perushim.md](perushim.md), playback
details are [recitation.md](recitation.md), in-perek search is
[search.md](search.md).

Tablet/foldable spread, adaptive state retention and the native page-turn
strategy are forward-looking implementation decisions in
[adaptive-reading.md](adaptive-reading.md), not part of this pinned inventory.

Evidence: [`Pages/PerekPage.xaml`](../../../app/BibleOnSite/Pages/PerekPage.xaml),
[`PerekPage.xaml.cs`](../../../app/BibleOnSite/Pages/PerekPage.xaml.cs),
[`PerekPage.HomeUx.cs`](../../../app/BibleOnSite/Pages/PerekPage.HomeUx.cs),
[`PerekPage.Recitation.cs`](../../../app/BibleOnSite/Pages/PerekPage.Recitation.cs),
[`PerekPage.Search.cs`](../../../app/BibleOnSite/Pages/PerekPage.Search.cs),
[`ViewModels/PerekViewModel.cs`](../../../app/BibleOnSite/ViewModels/PerekViewModel.cs),
[`Controls/PerekIllustrationGallery.xaml`](../../../app/BibleOnSite/Controls/PerekIllustrationGallery.xaml),
[`Models/PerekIllustration.cs`](../../../app/BibleOnSite/Models/PerekIllustration.cs),
[`Services/PerekIllustrationImageLoader.cs`](../../../app/BibleOnSite/Services/PerekIllustrationImageLoader.cs),
the shared reader coordinators under `Helpers/Reader*.cs` (introduced in
#2573 so all four reader pages share one implementation with per-division
adapters), and the reading-measurement helpers
[`ReaderScrollMetrics.cs`](../../../app/BibleOnSite/Helpers/ReaderScrollMetrics.cs),
[`PerushProgressUnits.cs`](../../../app/BibleOnSite/Helpers/PerushProgressUnits.cs),
[`TikkunReadingProgress.cs`](../../../app/BibleOnSite/Helpers/TikkunReadingProgress.cs),
[`ReadingProgressAnchorResolver.cs`](../../../app/BibleOnSite/Helpers/ReadingProgressAnchorResolver.cs).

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

### Native Android page identity

The Kotlin reader uses the portable Android `FlipBook` pager from
[doradsoft/flip-book](https://github.com/doradsoft/flip-book). Gradle resolves
`io.github.doradsoft:flip-book:0.1.7` from Maven Central and checks its
[signature](../android-dependency-verification.md). The [adaptive reading contract](adaptive-reading.md)
defines the shared navigation and gesture rules.

[`PerekReaderSurface`](../../../app-android/app/src/main/java/com/tanah/daily929/dev/reader/ui/PerekReaderSurface.kt)
configures `pageRange = 1..LAST_PEREK_ID` and `ReadingDirection.RIGHT_TO_LEFT`.
Each position is the perek ID itself. The first and last positions are 1 and
929. The zero-based index above applies to the pinned MAUI carousel.

The pager owns horizontal turns and keeps at most the current page and its
two neighbors attached. The app's `FlipBook.PageAdapter` binds each position
to a reusable `PerekPageContentView`. A completed turn calls
`onPositionCommitted`, which resets recitation, updates navigation and loads
the new perek's perushim. A cancelled drag leaves those states intact.
`snapTo(perekId)` displays a programmatic target without issuing a second
navigation callback. The reader reserves keyboard input while menus,
selection or modal commentary controls are active.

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
- A starter snapshot that arrives after the reader opened refreshes the
  article badge/list and reapplies the illustration metadata to every
  realized reader perek; image bytes still load lazily in the background.
- Returning to an already-running reader honors a pending `?perekId=` query
  like a fresh navigation, re-checks perushim availability (packs may have
  been installed meanwhile), and re-raises the search introduction.

## 4. Page anatomy

```
┌ ReaderToolbar (SharedTopBar; hidden while searching/selection-mode) ─┐
│  [capsule back/home] [perek source title ▾] [bookmark] [⋮ menu]      │
├ ReadingProgressLayer (scripture + commentary hairlines) ─────────────┤
│ ContentArea:                                                         │
│   PerekCarousel → per perek:                                         │
│     header: source, header line, Hebrew date, reading-time badge,    │
│             [play ▶] (when recitation published + qriynot on)        │
│     dedication lines (when present)                                  │
│     scrolling header: editorial illustration gallery (when present)  │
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

### Editorial perek illustrations

Evidence: [`Controls/PerekIllustrationGallery.xaml`](../../../app/BibleOnSite/Controls/PerekIllustrationGallery.xaml),
[`Models/PerekIllustration.cs`](../../../app/BibleOnSite/Models/PerekIllustration.cs),
[`Services/PerekIllustrationImageLoader.cs`](../../../app/BibleOnSite/Services/PerekIllustrationImageLoader.cs),
[`Services/StarterService.cs`](../../../app/BibleOnSite/Services/StarterService.cs).

The perek reader can show editorial illustrations for the chapter. This is
metadata-driven optional content, never a rendering prerequisite:

- The starter snapshot carries `perekIllustrations`. Only entries with a
  WebP **display** variant participate; a perek's gallery orders them by
  editorial `sortOrder` and then id. The regular perek reader hosts the
  gallery in the scrolling header of `PasukimCollection`; it is not part of
  the division readers' multi-perek units and it collapses completely when
  the perek has no usable illustrations. In home-navigation builds the
  chapter heading itself is prepended to the same scrolling header, so the
  illustrations scroll with the chapter rather than pinning under the
  toolbar.
- The gallery frame reserves the display variant's aspect ratio before
  pixels arrive (16:9 when dimensions are absent), is capped at 520 dip,
  and centers in the reading column. Image pixels download asynchronously
  into the shared metadata object — scripture text, swiping, and recycled
  carousel pages never wait for the network. A zero-image state takes no
  space.
- Pixel loading is a durable-cache concern only in the disposable cache
  directory: `perek-illustrations/{sha256(s3Key)}.webp`. The asset URL is
  the assets origin plus each S3 key segment percent-encoded; downloads use
  a 15 s client timeout and an 8 MiB asset cap, share concurrent requests
  for the same key while a consumer remains, write atomically, discard empty
  or oversized downloads without writing them, and replace undecodable disk
  entries. Disk entries are evicted least-recently-used within 32 MiB,
  decoded memory entries within 24 MiB and 32 entries, and bitmap decoding
  samples down to at most 1600×1600 pixels. Gallery frames keep only their
  latest generation in flight, cancel loads that lose their final consumer,
  and never present a stale bitmap. Any failure or missing bytes yields null
  rather than an error surface.
- While pixels load, the frame shows a spinner described `טוען איור`; on
  failure it shows `האיור אינו זמין כרגע` inside the reserved frame. The
  caption remains available. Captions render at most two lines with tail
  truncation; `captionMarkdown` supports only `**emphasis**` spans as bold
  and falls back to the plain caption, while credit is appended as a plain
  ` · {credit}` suffix. Image accessibility text falls back in the chain
  alt text → description → caption.
- Multiple illustrations expose non-looping navigation: position text
  `{current}/{count}` (accessibility `איור {current} מתוך {count}`), RTL
  previous/next chevrons described `האיור הקודם`/`האיור הבא`, and disabled
  buttons at the ends. A single illustration hides those controls and does
  not claim horizontal gestures.
- On Android the nested gallery owns an axis-locked horizontal drag inside
  its visible bounds: right-to-left advances and left-to-right returns in
  Hebrew reading flow, vertical drags remain ordinary chapter scrolling,
  and the outer perek carousel must not consume the same gesture. On
  Windows, focused gallery buttons also answer the matching Hebrew-flow
  arrows through accelerators scoped to the gallery, so unclaimed arrows
  still belong to perek navigation.
- Illustrations are optional rollout data. A pre-rollout starter response
  or cache without the `perekIllustrations` field degrades to no gallery;
  because revision equality cannot prove such a snapshot is complete, the
  starter refresh performs the full refresh once rather than treating the
  missing field as current ([startup-and-connectivity.md](startup-and-connectivity.md) §2).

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
the flow. The scripture progress hairline stays live in this mode (§8);
the surface is scripture-only, so commentary never renders there and the
commentary hairline hides rather than freezing at its last value.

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
- A masked name keeps the vowels and taamim of every letter it keeps
  (`אֱ-לֹהִ֑ים`, `אֵ֑-ל`, `לַה֑'`). `ה'`, `ד'` and custom text take only the taamim,
  on their last letter. The website, Android app and iOS app do this; the MAUI
  app still drops both.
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

Evidence: `PerekViewModel.UpdateReadingProgress`,
`PerekViewModel.UpdateTikkunReadingProgress`,
[`Helpers/ReadingProgressEngine.cs`](../../../app/BibleOnSite/Helpers/ReadingProgressEngine.cs),
[`Helpers/ReaderScrollMetrics.cs`](../../../app/BibleOnSite/Helpers/ReaderScrollMetrics.cs),
[`Helpers/PerushProgressUnits.cs`](../../../app/BibleOnSite/Helpers/PerushProgressUnits.cs),
[`Helpers/TikkunReadingProgress.cs`](../../../app/BibleOnSite/Helpers/TikkunReadingProgress.cs),
issue #2607.

The reading-progress layer holds two stacked hairlines at the top of the
reader viewport: the scripture axis first and the inline-commentary axis
beneath it in the commentary color. Both are current-position indicators —
back-scrolling lowers them; they are not completion records.

### Scripture axis

- The perek axis is the **word-weighted fraction** of the chapter before
  the current reading anchor, computed from the stored
  `tanah_perek_pasuk_metric` rows in the bundled database — not a naive
  pasuk count. The virtualized list keeps display-item granularity: the
  anchor is the first visible pasuk, and the anchor pasuk's own words count
  only after scrolling advances beyond it.
- Completion is deliberately measured at reading content, not at layout
  padding: the final **reading row's** bottom edge must be inside the
  native scroller viewport after subtracting the portion occluded by the
  floating bottom bar. The blank footer exists only to keep that row clear
  of the dock and never counts as unread or read text. An unrealized final
  row cannot complete the axis.
- The end measurement is re-evaluated when rows load or resize, when the
  native scroller reports a layout/content-size pass, when fullscreen or
  home-preview chrome visibility changes, and when the list handler or
  viewport is recreated/resized. Native layout subscriptions attach to the
  exact live scroller object and are re-armed after handler replacement;
  chrome fade transitions re-measure at completion because a fading overlay
  does not relayout the scroller.
- Pasuk rows are realized and measured by object identity. Because the
  display-item converter can rebuild rows for font/masking/שניים מקרא
  changes, the cached anchor re-resolves to the replacement item for the
  same logical pasuk and copy flags before measurement; a transient rebuild
  must not erase the logical anchor. Likewise a virtualized adapter's
  transient negative first-visible index is ignored rather than resetting
  the anchor to the chapter start.
- A programmatic search/deep-link landing is an intentional reading
  position: once the target row remains landed for consecutive settled
  frames, it publishes itself as the anchor even when the platform emitted
  no user-scroll tick. End completion still uses the native final-row
  measurement above.
- A chapter whose reading end fits inside the unobstructed viewport reads
  100% even without a scroll event. Missing metric data degrades to zero/no
  visible progress and no badge — reading never blocks on metrics.
- The header shows a **reading-time badge** (`PerekReadingTimeBadge`) from
  the stored perek metric (word count → estimated minutes); a missing or
  verified-empty metric hides it.

### Inline-commentary axis

Evidence: [`perushim.md`](perushim.md) §6 for the metric tables.

- When inline perushim are selected, a second hairline measures the
  word-weighted position through the **rendered commentary blocks**: pasuk
  order, then the pasuk's selected perushim in the same catalog order used
  for display. Stored `tanah_note_metric` rows are validated per perush
  (ordered `pasuk:note_idx` units, nonnegative counts, exact cumulative
  totals, and equality with the per-perek perush metric). Unknown,
  corrupt, incomplete, or legacy-pack data collapses the whole commentary
  projection rather than painting partial progress as complete.
- Commentary interpolation uses the measured fraction of each realized
  perush block inside the anchor row that has passed the viewport top.
  Missing/unrealized blocks contribute no fabricated share; reaching the
  same reading-content end as the scripture axis completes the commentary
  axis too.
- The commentary hairline is visible only when a complete projection
  exists **and** the surface is not תיקון קוראים. It is described
  `התקדמות קריאת הפירושים המוצגים`.

### תיקון קוראים axis

- In the continuous flow, shaped words carry their canonical pasuk number
  in reading order. The anchor is the first pasuk whose drawable word
  intersects the unobstructed viewport; pasuk markers and paragraph-break
  ink carry no progress metadata. This matters because two pesukim can
  share one justified line and שניים מקרא intentionally repeats copies —
  the anchor follows reading order, not vertical geometry alone.
- Flow completion uses the bottom edge of drawable reading content against
  the viewport minus visible bottom chrome; trailing intentional paragraph
  whitespace cannot hold completion hostage. Scroll, flow layout/size,
  viewport resize, and chrome changes all re-evaluate the same measurement.
- The scripture hairline therefore remains live in תיקון קוראים, while the
  commentary hairline hides because that surface renders no commentary.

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

Evidence: [`PerekPage.DesktopSurface.cs`](../../../app/BibleOnSite/Pages/PerekPage.DesktopSurface.cs),
[`Platforms/Windows/DesktopWindowChrome.cs`](../../../app/BibleOnSite/Platforms/Windows/DesktopWindowChrome.cs),
[`Platforms/Windows/ReaderWheelNavigation.cs`](../../../app/BibleOnSite/Platforms/Windows/ReaderWheelNavigation.cs),
[`Helpers/DesktopInput.cs`](../../../app/BibleOnSite/Helpers/DesktopInput.cs),
[`Helpers/DesktopLayout.cs`](../../../app/BibleOnSite/Helpers/DesktopLayout.cs).
The shared window/placement/focus contract is
[navigation.md](navigation.md) §8; the reader-specific surface is:

- **Readable widths**: the scripture column caps at 920 dip and centers,
  the floating bottom bar caps at 560 dip, and the perushim sheet caps at
  760 dip. The carousel cell itself still fills the measured viewport —
  only the inner reading column is capped — so adjacent chapters cannot
  peek around the centered column. Windows sets carousel peek insets to
  exactly zero (touch platforms keep the one-dip swipe hint) and keeps
  programmatic jumps unanimated.
- **Keyboard**: F11 toggles reader fullscreen (the bottom bar labels the
  button `מסך מלא (F11)`) unless the picker or chapter search owns input;
  Ctrl+F opens/refocuses chapter search unless the picker is open; Alt+Left
  and the mouse Back button run the shared Back pipeline; Esc peels only
  transient surfaces and never navigates. PgUp/PgDn and unclaimed
  Left/Right arrows step one perek when no transient surface owns input —
  left means next and right means previous in Hebrew RTL reading flow.
  Focused controls keep their own caret/navigation/scrolling keys first.
- **Unit actions and touch/pen**: the Windows toolbar carries explicit
  previous/next chevrons (physical right for previous, physical left for
  next) with `PageUp`/`PageDown` shortcut hints. A deliberate horizontal
  touch or pen swipe on the reading surface follows the same Hebrew order;
  vertical gestures scroll and mouse drags do not page. Keyboard activation
  of a chevron returns focus to that persistent button when asynchronous
  carousel navigation completes.
- **Mouse wheel**: the wheel handler attaches to the reading surface, not
  the window. Ordinary vertical scrolling keeps priority. Only when the
  innermost vertical reading pane under the pointer is already at the
  scrolled edge does a full physical wheel detent (120 delta, accumulating
  high-resolution partial deltas) overflow into one previous/next-perek
  step. Fixed chrome neither navigates nor accumulates; horizontal wheel
  input, modifier chords, and direction changes reset accumulation; even a
  multi-detent event performs at most one navigation and preserves only the
  partial remainder.
- **Transient input ownership**: unit stepping, fullscreen, and Back all
  refuse to act underneath the picker, search, selection, menu, or
  fullscreen chrome. In-tree modal surfaces use the Windows popup focus
  contract: Tab cycles inside the modal, entry retries stop as soon as
  focus arrives by any path, and close restores the pre-open focus unless
  focus legitimately moved elsewhere. The search filter sheet follows the
  same scope; Ctrl+F while it is open targets the sheet rather than the
  covered search input.
- **Resize/navigation stability**: after resize, navigation, or native
  carousel realization, the current logical perek is re-resolved before any
  deferred native `ScrollIntoView`; layout notifications are coalesced and
  evaluated after the WinUI layout pass so carousel correction never
  re-enters measure and never snaps to a stale projection.
- **Focus**: arriving at the reader gives focus to an open search input or
  otherwise to the page's navigation entry point; Back can restore an
  already-open search surface whose native presenter was destroyed, and the
  focus retry loop yields once the user focuses any other element.
- Pesukim text is not selectable in the list rows (the tap chain owns
  pointer input) but is selectable in the focused-pasuk view.

## 14. Native flip-book page model (iOS and iPadOS)

The native reader keeps the platform page-turn implementation inside a
[FlipBook Swift package](https://github.com/doradsoft/flip-book/tree/master/swift).
Xcode pins the revision of a tested Swift tag. The package owns generic
turn and spread tests. The app tests its layout policy, anchor restoration
and complete reader flows. The reader supplies logical pages and
reading state; the library owns the `UIPageViewController`, its data source
and delegate, RTL physical turn direction, single-page/spread adaptation,
programmatic turns, completion, and cancellation. UIKit-specific delegate or
gesture details do not leak into feature code. Any blocking UIKit limitation
is documented as a reproduction against this section before it shapes reader
behavior. The web implementation guidance is the shared
[flip-book integration workflow](../../../.github/instructions/flipbook-integration.instructions.md)
and the behavior/performance evidence in
[sefer-turn-performance.md](../../website/sefer-turn-performance.md); matching
semantics matter, while implementation stays native.

### Logical pages, spread, and usable space

- One logical page is one perek. It owns the active pasuk/reading position,
  selection, pane focus, and recitation anchor for that perek.
- Compact width, accessibility Dynamic Type, or insufficient usable width
  after navigation chrome uses **one reading pane**: the perek scripture.
- Regular width with enough usable space uses a **two-page RTL spread** with a
  centered spine and double-sided pages. The primary perek pane is on the
  right and its companion perushim/articles pane is on the left. The two
  panes are one logical page and remain paired across every completed turn.
- A separating hinge or folded geometry is treated as unusable space. When a
  hinge materially reduces either pane, the reader falls back to one pane
  instead of splitting text across the hinge.
- UIKit models a centered-spine spread as a flattened sequence of leaf views,
  not as paired logical pages. The wrapper therefore keeps the companion and
  primary leaves adjacent in that sequence so one completed turn advances both
  leaves of the same logical perek together. Edge-spine single-pane reading is
  single-sided; double-sided pages are enabled only for a centered-spine
  spread. UIKit's scroll transition accepts exactly one view controller, so
  a reduced-motion non-curl spread composes the paired panes inside one
  logical leaf instead of using a centered spine or double-sided page.
- Resizing across the boundary does not change the logical perek. The active
  pasuk, selected pane, scroll/reading position, selection, and recitation
  anchor are retained in canonical reader state and reapplied to the new
  layout. Switching layouts is not a perek turn and must not advance history.
- Navigation state restoration stores the logical page/perek target in the
  canonical shell route. The flip-book restoration payload is limited to the
  logical page index and spread flag; it is validated against the 929-page
  corpus before use. In-reader turns retarget the existing reader route in
  place without arming a shell transition or publishing a replacement
  navigation path.

### Direction, input, and cancellation

- Hebrew logical forward order is perek `n` → `n + 1`; next chapter is a
  leftward touch/pointer/keyboard turn and previous chapter is rightward.
  The wrapper translates that logical order to UIKit's direction vocabulary.
  Page-curl uses logical book order, while UIKit's scroll transition exposes
  physical leaf order and may chain several leaf transitions in one strong
  pan. RTL scroll therefore reverses the data-source edge vocabulary, and
  every completed transition reconciles canonical state with the realized
  visible leaf so a strong pan cannot leave visible and persisted positions
  on different perakim.
- Programmatic previous/next turns use the same completion contract as
  interactive turns and never bypass route-state persistence.
- An interactive turn that is released before completion reports cancellation
  exactly once, leaves the source perek active, and must not mutate the
  canonical navigation target, active pasuk, selection, or recitation anchor.
- A completed turn reports completion exactly once, updates the visible page
  and canonical reader target, clears transient pasuk selection unless the
  target already carries one, and preserves pane pairing.
- Keyboard and pointer input follow the same RTL rules: unclaimed left input
  advances and right input returns. Focused editing/scroll controls keep
  their own keys first. Reduced motion keeps the navigation API but may
  present a non-curl transition when the platform requires it; VoiceOver
  exposes only the realized visible pane(s) and every control keeps a stable
  automation identifier.

### Shared regression cases

| Input/state | Expected outcome |
| --- | --- |
| Compact-width next swipe | advances one perek; only scripture pane exists |
| Regular-width next swipe | advances one logical spread; perek remains right, companion remains left |
| Partial swipe released early | cancellation callback; source perek remains selected and persisted |
| Programmatic next/previous control | completion callback; canonical reader target changes after the turn |
| Width crosses spread boundary | same perek/pasuk/pane/selection/recitation anchor retained; no extra turn callback |
| Accessibility Dynamic Type in regular width | single reading pane, full Dynamic Type scaling, no horizontal clipping |
| Corpus edge | no page is synthesized beyond perek 1 or 929; input is inert at the edge |
| VoiceOver/pointer/keyboard | only visible panes exposed; same logical direction rules as touch |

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
  full exactly when the final reading row's edge is visible inside the
  unobstructed viewport; the blank footer alone never completes it, and a
  chapter fitting on screen completes without scrolling.
- AC-11: Airplane-mode reading of any perek works fully offline except
  articles/perushim that were never downloaded.
- AC-12: With starter illustration metadata available, the gallery reserves
  the correct frame before pixels arrive, renders cached/downloaded images
  without blocking scripture, and shows the non-blocking unavailable
  fallback for a failed asset. Without metadata it consumes no space.
- AC-13: A multi-image gallery steps in editorial order through its buttons
  and Android horizontal swipe, clamps at both ends, and never lets the
  same horizontal gesture turn the outer perek carousel; vertical drag
  remains chapter scrolling.
- AC-14: With complete perush metrics and inline commentary selected, the
  commentary hairline advances through rendered blocks and reaches full at
  the reading-content end; legacy/incomplete metrics hide it. Entering
  תיקון קוראים hides the commentary axis while keeping the scripture axis
  live.
- AC-15: On Windows, wheel overflow at a reading edge, PgUp/PgDn, and free
  horizontal arrows each step exactly one perek in the Hebrew direction,
  while scrollable content, transient surfaces, and focused controls retain
  their own input.

## Test mapping

- Unit: `ReaderBackPolicyTests`, `ReaderSurfaceStateTests`, reading-progress
  engine tests, `ReaderScrollMetricsTests`, `ReadingProgressAnchorResolverTests`,
  `ReadingProgressPlacementContractTests`, `PerushProgressUnitsTests`,
  `TikkunReadingProgressTests`, `PerekIllustrationTests`,
  `PerekIllustrationGalleryTests`, `PerekIllustrationImageLoaderTests`,
  `PerekIllustrationSwipeGestureTests`, `StarterPerekIllustrationTests`,
  taamim/divine-name masking tests, `PerekViewModel` tests,
  carousel/scroll-top helpers, popup-focus and Windows input/layout helpers —
  `app/BibleOnSite.Tests`.
- Mobile e2e: reader scenarios (swipe, selection, focus, playback) in
  `app/BibleOnSite.Tests.MobileE2E`, including the redefined verse-landing
  viewport contract.
- Windows e2e: `app/BibleOnSite.Tests.E2E` reader suites incl. fullscreen,
  picker/focus, wheel navigation, desktop-layout measurement, and
  `TikkunFlowModeTests`.

## Gaps

- Exact animation durations/easings of chrome hide/reveal (240/160 ms
  cubic-out at the pinned commit) are calibrated implementation values, not
  contractual.
- The pasuk row visual internal layout (border, spacing) is a design detail;
  the typography contract is in [text-display.md](text-display.md).
- Gesture timing constants (`ReaderGestureTiming`) are contractual only in
  their roles (long-press duration, scroll debounce), not exact values.
- Editorial illustration content, the server-side image pipeline, and the
  exact published variant set are content/infrastructure. The app contract
  consumes only the starter metadata shape. Variants carry byte counts but
  no content hash, so cache trust is the atomic nonempty-file contract
  rather than content authentication.
- The exact WinUI/Android native scrolling implementation is platform
  detail; the contract is the observable gesture ownership, one-unit steps,
  and stale-projection safety described above.

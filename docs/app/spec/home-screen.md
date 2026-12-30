# Home screen

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

The home screen is the root of the shipping navigation model — a launchpad
combining the daily-learning entry point with tiles to every app area.

Evidence: [`Pages/HomePage.xaml`](../../../app/BibleOnSite/Pages/HomePage.xaml),
[`HomePage.xaml.cs`](../../../app/BibleOnSite/Pages/HomePage.xaml.cs),
[`Pages/HomeSearchPage.xaml.cs`](../../../app/BibleOnSite/Pages/HomeSearchPage.xaml.cs).

## 1. Structure (top to bottom)

1. **Header**: the על הפרק wordmark with book icon, plus the `העדפות`
   button (`HomePreferences`) that opens Preferences.
2. **Global search field** (`HomeGlobalSearch`, placeholder `חיפוש בתנ"ך
   ובאפליקציה`) — a tappable fake field that pushes `HomeSearchPage`.
3. **Hero tagline**: `פרק אחד. עולם שלם.` (two lines, display size) with a
   small `היום` label.
4. **Featured perek card** (`HomeDailyPerek`) — see §2.
5. **Decorative verse**: `גַּל עֵינַי וְאַבִּיטָה נִפְלָאוֹת מִתּוֹרָתֶךָ`
   attributed `תהלים קיט יח`.
6. **Tile grid** (2 columns) — see §3.
7. **PerekPickerPopup** (`HomeIndexPicker`) — the full 929 index, hosted by
   the home screen itself and opened by the ניווט בתנ"ך tile.

## 2. Featured perek card

- Content depends on the `perekToLoad` preference
  ([preferences-and-sync.md](preferences-and-sync.md)):
  - **Today's** (default): heading `הפרק היומי`, caption `פותחים היום`,
    action `לפרק של היום` with a ← arrow.
  - **Last learnt**: heading `הפרק האחרון שלמדתי`, caption hidden, action
    `המשך לימוד`.
- The resolved card shows the perek number as a large decorative Hebrew
  numeral that is not announced by accessibility services. The card also shows
  the perek source (`HomeDailySource` — `טוען את הפרק…` while loading), the perek title
  (max 2 lines), pasuk count (`HomeVerseCount`), and article count
  (`HomeArticleCount` — labeled `מאמרים היום` for today's perek, `מאמרים`
  otherwise; counts refresh when the starter snapshot arrives).
  The pinned MAUI card used Taamey D for the decorative numeral; native
  Android and iOS use Al Heperek per [text-display.md](text-display.md).
- The card is **disabled until the perek resolves** — tapping it before
  load does nothing; the accessibility announcement includes the resolved
  source (`פתיחת הפרק היומי, {source}` / `המשך לימוד בפרק האחרון, {source}`).
- Tapping pushes the reader at the featured perek (`calendarReader` — see
  [navigation.md](navigation.md) §3).
- **Error state**: load failure shows `לא ניתן לטעון את הפרק כרגע` with a
  `ניסיון נוסף` retry button — never a spinner forever.
- Resolution uses the same catalog logic as the reader
  (`GetHomePerek(perekToLoad, lastLearntPerek)`), and completion of the
  first featured load raises the startup-settle signal
  ([startup-and-connectivity.md](startup-and-connectivity.md) §5).

## 3. Destination tiles

In grid order (each with icon, Hebrew heading, subtitle):

| Tile | AutomationId | Destination | Copy |
| --- | --- | --- | --- |
| ניווט בתנ"ך | `HomeIndex` | 929 index popup | `לפי ספר ופרק` |
| לוח שנה | `HomeCalendar` | learning calendar | `בקצב של היום שלך` |
| פרשה על הפרק | `HomeParasha` | parasha list | `סיפורי התורה, לפי פרשות. עוד שבוע, עוד מבט.` — hero-sized card with `לכל הפרשות` action |
| תנכפדיה | `HomeTanahpedia` | Tanahpedia | `אנשים, מקומות ומושגים` — **spans 2 columns** when the masora tile is hidden |
| מסורה על הפרק | `HomeMasora` | masora reader | `חלוקה מסורתית` — **visible only when the `masoraMenuEnabled` preference is on** |
| מועדים על הפרק | `HomeMoadim` | moadim list | hero card: `לימוד התנ"ך במעגל השנה`, `קריאות החגים ומועדים, מקורותיהם בתנ"ך ומאמרים`, action `לחגים ולמועדים`, decorative ט״ו badge |
| הרבנים הכותבים | `HomeAuthors` | authors | `איתור מאמר לפי המחבר` |
| עלון יומי | `HomeBulletin` | daily bulletin | `גליון יומי אצלכם בתיבה` |
| יצירת קשר | `HomeContact` | contact | `רעיונות, שאלות ומשוב` |
| תרומות | `HomeDonations` | donations | `תמיכה בתוכנית` |
| תנאי שימוש ופרטיות | `HomeTerms` | terms | — |

- When the masora preference is off, the masora tile is hidden and the
  Tanahpedia tile spans both columns of its row.
- Every tile carries a semantic description; decorative arrows are excluded
  from the accessibility tree.

## 4. Home search host (`HomeSearchPage`)

- Pushed by the global search field; hosts the unified search experience
  ([search.md](search.md)) with the full kind set. On Windows, Ctrl+F from
  the home screen takes the same route, and Ctrl+F on the search host
  refocuses the already-open input.
- Back from the search page is always consumed by the search surface itself
  (`UnifiedSearch.HandleBack()`) — closing an open result/detail layer
  first, then popping. On Windows the initial focus is the search input;
  the home page's initial focus is its global search affordance, while its
  open 929 picker owns Esc/Back first.
- Result routing per [search.md](search.md) §5.

## 5. App-link handoff

While the home screen is visible, pending deep links are consumed through
the shell (`OpenHomeUxAppLinkAsync`) — the home page itself participates in
re-applying links when it reappears. See [navigation.md](navigation.md) §3.

## 6. Analytics

The screen reports as `Home` — see [analytics.md](analytics.md).

## Acceptance criteria

- AC-1: Cold start lands on home with the featured card resolving to
  today's perek by default, fully offline.
- AC-2: Switching the perek-to-load preference to last-learnt changes the
  card heading/action copy on the next appearance.
- AC-3: The card cannot be tapped before its content resolves.
- AC-4: With masora preference off, no masora tile exists and Tanahpedia
  spans the row; enabling it reflows the grid.
- AC-5: A load failure shows the retry state; retry recovers when the cause
  clears.
- AC-6: Every tile navigates to its destination; Back returns home.
- AC-7: Tapping the search field pushes the search host; typing immediately
  filters without a second tap.

## Test mapping

- Unit: `GetHomePerek` selection logic tests (catalog/preferences matrix).
- Mobile e2e: `HomeReaderDestinationTests`, home tile navigation scenarios.

## Gaps

- Exact tile artwork/colors are brand design; the icon glyphs are catalogued
  in the XAML.
- The precise reflow breakpoints of the 2-column grid on tablets/foldables
  are layout details, not contractual behavior.

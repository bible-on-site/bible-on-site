# Learning calendar, 929 schedule, and the מועדים catalogue

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

The 929 program is a daily-learning cycle: one perek per study day, 929
perakim per cycle. This spec defines the schedule arithmetic, Hebrew-date
resolution, the calendar page, the PDF artifacts, and the server-driven
מועדים catalogue.

Evidence: [`Services/PerekScheduleService.cs`](../../../app/BibleOnSite/Services/PerekScheduleService.cs),
[`Helpers/HebrewDateHelper.cs`](../../../app/BibleOnSite/Helpers/HebrewDateHelper.cs),
[`Pages/LearningCalendarPage.xaml`](../../../app/BibleOnSite/Pages/LearningCalendarPage.xaml),
[`Services/CalendarPdfAssetService.cs`](../../../app/BibleOnSite/Services/CalendarPdfAssetService.cs),
[`Services/MoedService.cs`](../../../app/BibleOnSite/Services/MoedService.cs).

## 1. Schedule arithmetic (normative)

- **929 perakim** per cycle, one per study day.
- A cycle spans **1299 days**; a new cycle starts exactly **1302 days** after
  the previous one (3 unscheduled gap days between cycles).
- **Confirmed cycles** come from the bundled database's `tanah_perek_date`
  table — one row per perek per cycle, including historical irregularities
  (e.g. cycle-9 Saturday shifts). Confirmed data always wins.
- **Projected cycles** (beyond confirmed data) follow the established rule:
  start Sunday, study days Sunday–Thursday, Friday/Saturday review.
  Projected results are **flagged as estimated** everywhere they surface.
- Day statuses:
  - **Study** — a perek is newly assigned on this date.
  - **Review** — in-cycle date without its own assignment: reviews the most
    recently scheduled perek of that cycle (which also covers non-weekend
    shifts stored in the data). `ReviewPerekIds` lists every perek studied
    in the same calendar week (Sunday through this day) — null on study and
    unscheduled days (#2365).
  - **None** — before the program or in inter-cycle gaps.
- Resolved days and built months are immutable once loaded (#2455) —
  the schedule never mutates mid-session.

## 2. Hebrew-date resolution (normative)

- All "today" computation uses **Jerusalem time** (Israel Standard/Daylight
  time), not device-local time.
- The day rolls at **tzeit** (civil dusk, zenith 96°) computed for
  Jerusalem coordinates (31.778N, 35.235E) via the NOAA solar declination /
  equation-of-time approximation — matching the website's computation to
  ~a minute. Polar edge cases fall back to 19:30 (never occurs in
  Jerusalem). After tzeit, the Hebrew date is the *next* day.
- **Weekend adjustment** for the daily-perek resolution: Friday/Saturday
  resolve to Thursday's perek.
- Hebrew month numbering in the database and several contracts is the
  **legacy** numbering: 1=Tishrei … 5=Shevat, 6/13/14 = Adar variants
  (Adar/Adar I/Adar II), 7=Nisan … 12=Elul. Article date overrides use
  uniform month numbering 13/14 for Adar I/II. Conversions live in
  `HebrewDateHelper` — a reimplementation must replicate the numbering
  exactly or calendar-linked content lands on wrong days.

## 3. The calendar page (לוח לימוד יומי)

### Views and chrome

- Title `לוח לימוד יומי` in the shared top bar.
- **View switcher**: חודשי (month) / שנתי (year) / מחזור מלא (full cycle).
- Navigation: prev/next month chevrons (`CalendarPrevMonth`/
  `CalendarNextMonth`), היום today button (`CalendarToday`), month/year/
  cycle pickers (`CalendarMonthPicker`, `CalendarYearPicker`,
  `CalendarCyclePicker`).
- **PDF download** (`CalendarDownloadPdf`) — see §4.
- Weekday headers א ב ג ד ה ו ש — RTL, Sunday at the right edge.
- On Windows (`WinUI`) the calendar content column (`CalendarContentColumn`)
  caps at `DesktopLayout.ContentColumnMaxWidth` — 960 dip — while retaining
  Fill layout inside the cap so star columns use the full capped width.
  Touch platforms keep unconstrained fill.

### Month view

- Grid of weeks × weekdays; leading blanks before the 1st.
- Each day cell: Hebrew day number, perek source for study days, חזרה
  label for review days, merged-day display where applicable
  (`MergedDayText`), accessibility text describing the day.
- Today is visually distinguished; projected days are marked estimated.

### Year view

Twelve mini-month grids (`MiniMonth*`) — same day semantics compressed.

### Interaction

- Tapping a study/review day pushes the `calendarReader` at the day's
  perek — a distinct perek-reader instance so Back returns to the viewed
  month with its scroll position ([navigation.md](navigation.md)).
- The selected date participates in the reader's article Hebrew-date
  override resolution: an article assigned (server-side) to a recurring
  month/day is surfaced when the reader context matches the selected date
  **or** today — see [articles.md](articles.md).

## 4. Calendar PDF artifacts

- A generator publishes print-ready calendar PDFs to the shared assets
  bucket with a publish-switch manifest at
  `generated/calendar-pdf/manifest.json`.
- The app resolves artifact URLs from that static manifest
  (`CalendarPdfAssetService`) — no per-download API call is made for
  artifacts the manifest already publishes.
- The download button's availability/tooltip (`PdfAvailabilityText`)
  reflects the artifact's publication state; tapping downloads/opens the
  PDF through the platform.

## 5. The מועדים catalogue

Evidence: `MoedService`, `Models/MoedUnit.cs`; reader behavior in
[division-readers.md](division-readers.md) §4.

- The catalogue is **server-driven**: published occasions (e.g. תשעה באב)
  with full detail — name, canonical Hebrew URL slug (the deep-link key),
  Hebrew-month/date display labels, annual-order wheel position, sections
  with ordered canonical ranges, server-resolved article ids.
- Fetch operations: `GetMoadim` (list) and `GetMoed($slug)` (detail) — see
  [data-contracts.md](data-contracts.md).
- **Offline contract**: the catalogue caches to `moadim_cache.json` —
  cached load keeps listing/detail pages fully usable offline; a cache
  miss simply means no data yet; refresh failures never clear last good
  data ([startup-and-connectivity.md](startup-and-connectivity.md) §2).
- A monotonic `CatalogueRevision` bumps on every replacement so open pages
  can refresh.
- The listing page (`MoadimListPage`) shows occasions in annual order —
  display ordering, never a calendrical rule.
- The home screen surfaces the upcoming-moed context through the moadim
  hero tile ([home-screen.md](home-screen.md)).

## Acceptance criteria

- AC-1: The calendar renders today's cell correctly at any device timezone
  — including after sunset in Jerusalem when the device is in another
  timezone.
- AC-2: Friday and Saturday show the Thursday perek as the daily study
  context; review days list the week's studied perakim.
- AC-3: Dates in projected cycles are visually marked estimated.
- AC-4: Tapping a day opens its perek; Back restores the same month view.
- AC-5: The PDF button downloads the published artifact when the manifest
  publishes it and explains unavailability otherwise.
- AC-6: With airplane mode on, the moadim list renders from cache after
  one successful prior fetch; without cache it degrades empty without
  errors.
- AC-7: A catalogue edit reaches the app after a connectivity recovery
  refresh without an app-store update.
- AC-8: On a maximized Windows window the calendar grid remains capped and
  centered at the desktop content width rather than stretching edge to edge.

## Test mapping

- Unit: `PerekScheduleService` cycle/review/projection tests,
  `HebrewDateHelper` tzeit/weekend/numbering tests,
  `LearningCalendarPolicy` tests, `LearningCalendarLayoutTests`,
  `MoedService` cache/refresh tests, `CalendarPdfAssetService` manifest tests.
- E2e: calendar navigation scenarios in the mobile suites and the Windows
  `LearningCalendarLayoutTests` width measurement.

## Gaps

- The exact published-cycle history (which cycle numbers are confirmed) is
  database content — see [data-contracts.md](data-contracts.md).
- PDF visual design is generated content, not app behavior.
- The precise mapping of moed slugs is catalogue content, not enumerated
  here.

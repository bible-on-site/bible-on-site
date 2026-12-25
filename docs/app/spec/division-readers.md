# Division readers (parasha, masora, moed) and the learning calendar

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

Beyond the perek reader, the app offers three alternative reading divisions
— alternative ways of slicing the same canonical text — plus the 929
learning calendar. All division readers share the perek reader's
infrastructure (chrome coordinators, recitation engine, selection,
perushim) through per-division adapters (#2573); this spec covers what is
distinctive about each.

Evidence: [`Services/ParashaDataService.cs`](../../../app/BibleOnSite/Services/ParashaDataService.cs),
[`Services/MasoraDataService.cs`](../../../app/BibleOnSite/Services/MasoraDataService.cs),
[`Services/MoedService.cs`](../../../app/BibleOnSite/Services/MoedService.cs),
[`Models/ParashaUnit.cs`](../../../app/BibleOnSite/Models/ParashaUnit.cs),
[`Models/MoedUnit.cs`](../../../app/BibleOnSite/Models/MoedUnit.cs),
[`Services/PerekScheduleService.cs`](../../../app/BibleOnSite/Services/PerekScheduleService.cs),
[`Pages/LearningCalendarPage.xaml`](../../../app/BibleOnSite/Pages/LearningCalendarPage.xaml).

## 1. The shared reading-unit contract

All divisions express readings as ordered inclusive **canonical ranges**
`{startPerekId, startPasuk, startSegmentIndex?} → {endPerekId, endPasuk,
endSegmentIndex?}`:

- Coordinates use the **global canonical perek id (1-929)** — never the
  displayed chapter number — plus 1-based pasuk; segment indexes are
  optional 0-based intra-pasuk bounds (Masoretic breaks only).
- Ranges may cross perakim and sefarim; auxiliary readings may repeat
  pesukim. Boundary pesukim are included whole when a range clips a perek.
- Data source for parasha/masora: the bundled tanah-view SQLite's shared
  `tanah_reading_unit`/`tanah_reading_unit_range` tables (contract version
  1 — see [data-contracts.md](data-contracts.md)). The unit row's **`slug`**
  column is required at the pinned schema generation: decimal `unit_id` for
  מסורה and the hyphen-joined Hebrew parasha name for פרשה. Moed units come
  from the API catalogue (cached offline).
- A division is **unavailable** when the packaged database ships no units
  for it — or predates the required unit schema such as `slug` — and its
  surfaces degrade rather than error.

## 2. פרשה על הפרק (parasha reader)

- **54 units** — the weekly Torah perashiyot; joined pairs keep separate
  unit identities. The unit heading is the parasha name.
- Each unit: one contiguous primary **Torah range** plus ordered auxiliary
  **Haftarah** readings. Haftarah customs (ספרדים/אשכנזים/תימנים variants)
  are never flattened: each keeps its own id, conjunctive label
  (e.g. ספרדים ותימנים), and ordered range list. The user's haftara custom
  preference selects the default variant — see
  [preferences-and-sync.md](preferences-and-sync.md).
- **Aliyah layers**: per unit, the base 7-aliyah division scheme plus
  custom substitutes, each a labelled layer with inclusive boundaries
  (ordinal, role, label, start coordinates). Joined readings carry their
  own layers with applicability constraints; published customs the base
  division represents are recorded, legacy/unclassified data stays visible.
  The user's aliyah custom preference selects the default layer.
- UX: unit picker popup (scroll columns), carousel navigation between
  units, same reading modes/selection/playback as the perek reader.
  Recitation chains across the unit's perakim in reading order.
- `ParashaListPage` is the listing above the reader (the flyout/menu
  destination); it links into specific units. On Windows its rows cap and
  center at the desktop content width (960 dip — [navigation.md](navigation.md)
  §8) instead of stretching edge to edge; touch platforms keep
  unconstrained fill.
- Units resolve perek-level deep links and resume points to the selected
  reading instance (`GetParashaContainingPasuk`).

## 3. מסורה על הפרק (masora reader)

- The Masoretic division units are **sparse** over the 929 perakim;
  containment resolves through per-perek range buckets.
- Units use segment-level bounds (the only division with intra-pasuk
  coordinates).
- Visibility is **opt-in**: the masora menu/tile appears only when the
  `masoraMenuEnabled` preference is on ([preferences-and-sync.md](preferences-and-sync.md)).
- Same reader infrastructure: picker, carousel, selection, playback,
  perushim — but no options menu (no taamim/shnayim-mikra rows; those are
  perek/parasha features — the masora reader keeps its direct picker).
- The masora reader surfaces per-pasuk masora data rows
  (`MasoraPasukRow`).

## 4. מועדים על הפרק (moed reader)

- Units are the **published occasions** from the DB-backed API catalogue
  (e.g. תשעה באב) — content-managed server-side so a catalogue edit reaches
  the app on refresh with no app-store release.
- Unit structure: name (identity), Hebrew-month/date labels (display-only
  context), annual-order wheel position (never a calendar rule), ordered
  **sections** (e.g. מגילת איכה, custom-scoped הפטרה) — labels are distinct
  identities: mutually alternative readings stay separate sections, never
  merged. Each section has ordered pasuk-granular ranges (segment bounds
  always null).
- `ArticleIds` on a unit is the server-resolved union of range-linked and
  explicitly linked articles, deduplicated in order — the moed reader's
  articles mode uses it.
- The listing (`MoadimListPage`) shows the catalogue in annual order with
  detail pages per moed; a banner/tile on the home screen surfaces the
  upcoming moed.
- Recitation keys per section (`moed:{unitId}:s{sectionId}`).

## 5. What all division readers share (normative)

- The same chrome: top bar, bottom bar (perushim/text/articles/fullscreen),
  selection model, focused-pasuk view, perushim sheet, chapter search,
  recitation engine with multi-perek clip queue, reading progress, Windows
  desktop surfaces. On Windows all division readers participate in unit
  stepping (PgUp/PgDn and free horizontal arrows), edge-overflow wheel
  navigation, initial focus, and fullscreen; parasha additionally has an
  in-page search surface, while masora/moed deliberately do not implement
  Ctrl+F search. The shared input/focus/placement contract is
  [navigation.md](navigation.md) §8.
- Analytics emit unit-scoped screen views from lifecycle and carousel
  swipes (see [analytics.md](analytics.md)).
- Swiping between units lazy-loads rows; the carousel rebinds on lazy
  load completion.
- Sharing a selection builds division-aware canonical URLs
  (`/{divisionRoot}/{unitSlug}` with range anchors carrying canonical
  coordinates; fallback to the precise perek/pasuk URL when the unit slug
  or coordinates are unresolved) — see
  [perek-reader.md](perek-reader.md) §7.

Tablet/foldable spread and native page-turn behavior must apply to these
division readers as reading units, not only to the perek reader. That shared
forward-looking contract lives in [adaptive-reading.md](adaptive-reading.md)
and is outside this pinned inventory.

## 6. Learning calendar

The 929 schedule arithmetic, calendar page, PDF artifacts, and the
server-driven מועדים catalogue are specified in
[learning-calendar.md](learning-calendar.md). The calendar's interaction
with the division model: tapping a day pushes the `calendarReader` (a
Perek-division instance) so Back returns to the viewed month —
[navigation.md](navigation.md).

## Acceptance criteria

- AC-1: The parasha reader shows 54 units in order; selecting a Haftarah
  custom in Preferences changes the default auxiliary reading; alternative
  customs remain selectable and unmerged.
- AC-2: Joined parashiyot keep separate identities and their own aliyah
  layers.
- AC-3: Masora surfaces are hidden until the opt-in preference is enabled;
  then the reader opens with segment-accurate ranges.
- AC-4: The moadim list reflects catalogue edits after a connectivity
  refresh without an app update; offline it renders from cache.
- AC-5: Tapping a calendar day opens the correct perek; Back returns to the
  same calendar month with scroll position.
- AC-6: Future-cycle days beyond confirmed data render marked as projected.
- AC-7: Swiping between parasha units preserves reading modes, and
  recitation chains the unit's perakim in reading order.
- AC-8: Sharing a selection spanning a Haftarah jump produces a URL that
  lands on the shared pasuk.
- AC-9: On Windows, every division reader steps exactly one unit with
  PgUp/PgDn/free arrows or edge-overflow wheel only when no transient
  surface owns input; masora/moed leave Ctrl+F unhandled because they have
  no unit search surface.

## Test mapping

- Unit: `ParashaDataService`/`MasoraDataService`/`MoedService` tests,
  schedule-service cycle/review/projection tests, range clipping and
  `PerekIdsForRange` tests, share-link builder tests —
  `app/BibleOnSite.Tests`.
- E2e: calendar navigation scenarios, parasha reader suites, Windows
  `ParashaWheelNavigationTests` and division picker/focus coverage.

## Gaps

- The exact unit list of each division is **content** from the bundled
  database / API catalogue — not enumerated here.
- Visual layout details of pickers and calendar cells are design details;
  the interaction contract is as specified.
- The moed annual-order wheel is display ordering only; no calendrical
  computation is contractual beyond what the catalogue carries.

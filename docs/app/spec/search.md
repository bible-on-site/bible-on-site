# Search

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

The app has one unified search architecture used in two surfaces: the global
search (home search field → `HomeSearchPage`) and the in-reader floating
chapter search. Both share `SearchViewModel` and the result model.

Evidence: [`ViewModels/SearchViewModel.cs`](../../../app/BibleOnSite/ViewModels/SearchViewModel.cs),
[`Services/SearchIndexService.cs`](../../../app/BibleOnSite/Services/SearchIndexService.cs),
[`Controls/FloatingSearchBar.xaml.cs`](../../../app/BibleOnSite/Controls/FloatingSearchBar.xaml.cs),
[`Helpers/HomeNavigationSearch.cs`](../../../app/BibleOnSite/Helpers/HomeNavigationSearch.cs),
[`Models/SearchFilter.cs`](../../../app/BibleOnSite/Models/SearchFilter.cs),
[`Models/SearchResult.cs`](../../../app/BibleOnSite/Models/SearchResult.cs).

## 1. Search kinds and availability

Seven kinds (`SearchFilter`), each with a Hebrew display name:

| Kind | Hebrew | Provider | Prerequisite |
| --- | --- | --- | --- |
| Screen | מסך | local navigation index (always available, no content index or connection needed) | none |
| Author | רב | starter-snapshot authors matched locally | starter data |
| Perek | פרק | local catalog (name/source match) | bundled data |
| Pasuk | תוכן פסוק | local FTS5 index over verses | bundled data (lazy index build) |
| Perush | תוכן פירוש | local FTS5 index over commentary notes | **commentary pack installed** |
| Articles | תוכן מאמרים | **remote** GraphQL semantic index | network |
| Tanahpedia | תנכפדיה | **remote** GraphQL — same provider as the website's `/search` | network |

**Availability rules (normative, #2454)**:

- Every kind starts **selected**; selection is user intent and survives.
- A kind whose prerequisite is currently missing is **skipped** during
  execution without losing its selection — the results surface carries an
  availability message instead: `חיפוש {kind} זמין רק עם חיבור רשת` for
  remote kinds offline; `לחיפוש בפירושים, הורידו את הפירושים בהגדרות` plus a
  download link row for commentary without the pack.
- The filter sheet shows unavailable kinds disabled with the reason
  (`חיבור רשת נדרש` / `נדרשת חבילת פירושים`).
- When a skipped kind regains its prerequisite, an open search **re-runs**
  so its results stop missing the regained kind.
- בחר הכל toggles only currently-available kinds, leaving stored intent on
  unavailable ones.
- Availability probes are defensive: a probe failure assumes available and
  lets the bounded request surface real errors. Only a *determined-missing*
  commentary pack counts as unavailable.

### Filters beyond kinds

- **Sefarim filter**: per-sefer checkboxes grouped by the Torah/Neviim/
  Ketuvim structure (ids 1-35 in the filter space), all enabled by default,
  with group-level and global בחר הכל.
- Scoped surfaces (the focused-pasuk search) narrow the kind list to their
  own; the reader's selection is parked and restored across scope entries
  (#2466). A kind outside the active scope can only be turned off, never on.

## 2. Query processing

- Phrase normalization (`SearchText.Normalize`) — whitespace/cantillation-
  insensitive matching; a leading `הרב ` prefix is stripped for author
  searches; empty/whitespace queries are the "all" sentinel and return
  nothing.
- Tokenization for the navigation index: all tokens must appear in the
  destination's combined title+subtitle+search-terms haystack.
- Pasuk/perush content search runs against FTS5 tables with a tiered
  fallback: exact phrase first, then exact words, then prefix matches, then
  a fuzzy AND-clause form — each tier only fills the remaining hit budget
  (clamped 1-50).
- **Debounced input** cancels superseded searches; a stale debounce
  continuation must never cancel the newer query or clear its results.
  Result publication is version-stamped.

## 3. The local FTS5 index contract

Evidence: `SearchIndexService` header comments and layout logic.

- Index file: `hebrew-search.sqlite` in the **cache** directory — a
  disposable derived index; the content databases stay read-only.
- Two independently-gated tables: `verses` (always buildable) and `notes`
  (requires the commentary pack). Concurrent builds are serialized per
  table; readers can query verses while notes still build.
- **Delivered-index adoption**: the commentary pack ships a prebuilt index
  (the device never rebuilds it, #2222). Adoption validates the delivered
  file; rejection writes a `.delivered-fat` style fingerprint marker
  (`fingerprint|size`) so a rejected delivery is never copied twice.
- **Layout versioning** (#3309): the current slim `notes_documents` layout
  stores note identity only (perek, pasuk, perush, sefer, note_idx) and
  resolves hit bodies from the notes DB's compressed `note_blob` rows —
  avoiding ~250 MB of duplicated text. Legacy fat layouts (text stored in
  the index) are still read; a fat working index is swapped for the slim
  file when the pack redelivers.
- Note-body hits are cached in a bounded LRU (256 entries / 8 MB, keyed by
  index generation + note identity) because debounced searches overlap
  heavily; the byte bound keeps long notes from becoming a resident copy of
  the pack.
- **Ordering**: relevance (BM25-ish score) with **generation ordering** —
  commentary hits order by commentator era (perush year mapping from the
  catalog), pesukim before perushim, then canonical source order
  (perek × 1000 + pasuk). Sort preference: relevance vs source order
  (`SearchSort`).
- Indexes in the cache directory may be evicted by the OS; they rebuild
  lazily on next search. Production never pre-builds at startup — the first
  content search pays the build (or adopts the delivered file). The e2e
  warmup gate is a test-only deviation — see
  [startup-and-connectivity.md](startup-and-connectivity.md) §5.

## 4. Result model and presentation

- Result kinds: `ScreenSearchResult` (score pinned at 100,000 — navigation
  always ranks top), `AuthorSearchResult` (with thumbnail), `PerekSearchResult`,
  `PasukSearchResult`, `PerushSearchResult`, article hits, Tanahpedia hits.
- Every hit renders: category chip (Hebrew kind name), title, and an HTML
  **snippet** with the matched phrase highlighted
  (`SearchText.Snippet`). Thumbnails where available (authors).
- Article hits also render a reading-time badge
  (`SearchResultReadingTimeBadge`) when the API batches a persisted metric
  for the **full article body** — never the excerpt or abstract. The badge
  is the shared rounded label (for example `זמן קריאה משוער: 2 דקות` for
  61 seconds); absent metrics and verified-empty bodies render no badge.
  Other result kinds expose no reading-time badge, so unrelated catalogues
  cannot accidentally inherit one.
- Result list is paged by a user-adjustable limit (default 10, clamped
  1-50) with load-more growth.
- Remote kinds merge beside the local pipeline: article/Tanahpedia requests
  run concurrently with local index queries and a slow/unreachable API never
  holds back local results; the result list stays single-writer.

## 5. Result routing (what tapping a hit does)

Evidence: `HomeSearchPage` result routing, reader search navigation.

| Hit kind | Navigation |
| --- | --- |
| Screen | the destination route (or the in-place index action `@index` opening the perek picker) |
| Author | `ArticlesPage?authorId=&authorName=` |
| Article | `articleDetail?articleId=&perekId=&searchExcerpt=&searchPhrase=` — the detail highlights the phrase |
| Perek | the search reader (`searchReader`) at that perek |
| Pasuk | the search reader at the perek, scrolled to and highlighting the pasuk |
| Perush | the search reader at the pasuk with commentary context |
| Tanahpedia | the entry route (`tanahpediaEntry?uniqueName=`) — the page resolves synonyms/ambiguity itself |

The search reader (`searchReader` route) is a distinct Perek reader
instance in the Perek division — Back returns to the search context (see
[navigation.md](navigation.md)).

## 6. In-reader chapter search

- The floating search bar opens over the reader (placeholder scoped to the
  current unit source); while open it replaces the content surface.
- Scope: the current chapter by default; while a pasuk is focused the scope
  narrows to that pasuk and the header says so.
- Results navigate **within the chapter** — scroll-and-highlight rather
  than page navigation, when the hit is in the current unit. Landing is
  platform-verified rather than one fire-and-forget `ScrollTo`, because a
  virtualized/recycled row can silently undo an early scroll:
  - a pasuk hit lands with its row at the top of the **readable viewport** —
    the later of the list's own top and the bottom of overlay toolbar chrome,
    with bottom-dock occlusion likewise excluded. When the list physically
    cannot scroll far enough, keeping the row visible inside that viewport
    is the final landing rather than oscillating forever;
  - a perush hit first enables/reveals the matched perush when needed, then
    lands the matched note line below the same chrome with the perush-name
    header kept visible when both fit. The target band is 96 dip below the
    readable top; a very long pasuk whose name and match cannot share the
    viewport accepts the readable match itself;
  - the landing is re-verified over consecutive settled frames. Once the
    requested row stays landed, that row becomes the intentional reading-
    progress anchor even if the platform never emitted a user-scroll tick.
- The reader's chapter search paints above every other reader overlay and
  owns Back while open ([perek-reader.md](perek-reader.md) §12).
- A user-initiated close is a focus-restoring dismissal: the in-reader
  surface returns focus to the unit source after its header is restored,
  and the global search host opened from a perek returns focus to that
  source after the Shell pop. Lifecycle or mode-transition closes do not
  claim focus.

## 7. Screen/navigation search index

The navigation destinations are a fixed local catalog (title, subtitle,
route, extra search terms in Hebrew+English): home, calendar, masora,
authors, Tanahpedia index, preferences, parasha list, moadim, daily
bulletin, contact, donations, terms. An empty query surfaces the first four
destinations as suggestions. This index works fully offline with no content
loaded.

## 8. Search history

Evidence: `Services/SearchHistoryService.cs`.

- Recent phrases persist locally (`RecentSearches.v1` preference key): up to
  20 entries, most-recent-first, deduplicated by normalized form, entries
  trimmed to ≤512 chars; corrupt storage degrades to empty.
- History is local-only — **not** cloud-synced.

## Acceptance criteria

- AC-1: Airplane-mode search still serves screen/perek/pasuk kinds and
  explains which kinds are unavailable and why.
- AC-2: Without the commentary pack, perush search shows the download hint
  row; installing the pack and returning re-runs the search to include
  commentary hits.
- AC-3: Typing quickly never shows results for a superseded query.
- AC-4: Tapping a pasuk hit opens the reader with that pasuk's first
  readable row at the unobstructed viewport top and the highlight visible;
  Back returns to search results, and the landed row becomes the reading-
  progress anchor.
- AC-5: Screen results always outrank content results.
- AC-6: A slow API never delays local pasuk results; remote hits merge in
  when they arrive.
- AC-7: Commentary hits order by commentator generation (Rashi-era before
  late acharonim) within relevance ordering.
- AC-8: The first-ever perush search after pack install uses the delivered
  prebuilt index — no multi-minute device-side build.
- AC-9: An article hit with a persisted full-body metric shows the rounded
  reading-time badge in the result row; one without a metric, with a
  verified-empty metric, or of any non-article kind shows no badge.

## Test mapping

- Unit: `SearchViewModel` tests (availability/skipped-kind re-run, filter
  management, debounce versioning), `SearchIndexService` tests (tiered
  query fallback, generation ordering, adoption/rejection markers, LRU
  bounds), `SearchHistoryService` tests, `HomeNavigationSearch` tests,
  `ArticleSearchService`/result-badge tests, snippet/highlight tests.
- E2e: search scenarios across mobile suites (including the warmup
  posture); Windows e2e search suites.

## Gaps

- Exact BM25 ranking constants are implementation detail; the ordering
  contract is tiered fallback + generation/source ordering as described.
- The snippet extraction window length is implementation detail; the
  contract is highlighted match in context.
- Remote article/Tanahpedia search ranking is server-side — see
  [data-contracts.md](data-contracts.md) for the operations.

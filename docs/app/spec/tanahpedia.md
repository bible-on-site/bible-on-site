# Tanahpedia (תנכפדיה)

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

Tanahpedia is the encyclopedia layer: people, places, events, concepts —
the same published content the website serves under `/pedia`, fetched
entirely through the GraphQL API. Drafts/review states live in an admin
workflow needing no client support.

Evidence: [`Services/TanahpediaService.cs`](../../../app/BibleOnSite/Services/TanahpediaService.cs),
[`Models/TanahpediaModels.cs`](../../../app/BibleOnSite/Models/TanahpediaModels.cs),
[`Models/TanahpediaCategory.cs`](../../../app/BibleOnSite/Models/TanahpediaCategory.cs),
[`ViewModels/TanahpediaSearchViewModel.cs`](../../../app/BibleOnSite/ViewModels/TanahpediaSearchViewModel.cs).

## 1. Content model

- **Entry**: id, uniqueName (the canonical URL/deep-link key), title,
  admin-authored HTML body, updatedAt.
- **Entry detail** = entry + linked entities + occurrences + reading metric
  + progress units + images — everything the reader page needs in **one
  round trip**.
- **Entities**: PERSON, PLACE, EVENT, WAR, ANIMAL, OBJECT, TEMPLE_TOOL,
  PLANT, ASTRONOMICAL_OBJECT, SAYING, SEFER, TANAH_SEFER, PROPHECY, NATION.
- **Occurrences**: Tanah text references attached to an entry's entities —
  perek (1-929) + pasuk + optional sub-pasuk segment bounds. Occurrences
  deep-link into the scripture readers.
- **Images**: published assets only; entry-scope images first, then entity
  images in stored order — the same merge as the website; each with
  caption/credit. Private editorial fields never leave the API.
- **Reading metric/progress units** power the entry reading-time badge
  (`זמן קריאה משוער: X`) and reading progress like articles.

## 2. Taxonomy and browsing

- The landing taxonomy mirrors the website's `CATEGORY_HIERARCHY` /
  `CATEGORY_LABELS` — identical ordering and Hebrew labels: אישים
  (with נביאים/מלכים/מפרשי התנ"ך subcategories), מקומות, אירועים, and the
  remaining top-level groups.
- Subcategory filters exist only where the taxonomy defines them:
  PROPHET/KING under PERSON; BEHEMA/CHAYA/OF/SHERETZ/TAHOR/TAMEH under
  ANIMAL — everything else is a plain entity-type listing.
- **Category pages** (`TanahpediaCategory` route): entity listings paged
  through `TanahpediaEntities(entityType, sub, limit, offset)` with
  category counts (`TanahpediaCategoryCounts`) and per-category homepages
  (`TanahpediaCategoryHomepage`).
- **Family data** for persons: parent/child/spouse edges with source-cited
  unions, sibling derivation, gender/birth-date fields (YYYYMMDD) — null
  when unrecorded (`TanahpediaPersonFamily`).
- **Places** carry GeoJSON polygon geometries
  (`TanahpediaPlaceGeometries`) for map rendering.
- **Today entities** (`TanahpediaTodayEntities(hebrewMonth, hebrewDay)`)
  surface date-linked entities — the Hebrew-date numbering follows the
  contract in [learning-calendar.md](learning-calendar.md) §2.

## 3. Entries, synonyms, and ambiguity

- The entry page resolves `?uniqueName=` itself: exact entries, synonym
  redirection (`TanahpediaSynonymTargets(name)`), and ambiguous names all
  resolve inside the page — callers never need to pre-resolve.
- Entries page: recent entries (`TanahpediaRecentEntries`), paged full
  listing (`TanahpediaEntries`).
- In-place navigation: following an in-content `/pedia/` link to another
  entry pushes within the page's own trail — the page-family Back behavior
  handles the in-place history ([navigation.md](navigation.md) — the
  Tanahpedia in-place entry trail participates in Back-enabled state).

## 4. Search integration

- Remote search (`SearchTanahpediaEntries(phrase, limit, categories)`) —
  same provider as the website's `/search`; limit capped at 50; request
  budget 8 s. Integrated as the תנכפדיה kind in unified search
  ([search.md](search.md)).
- Tanahpedia-internal search surfaces use the same service.

## 5. Offline behavior

Tanahpedia is **network-only** at the pinned commit: no durable cache of
entries/categories exists. Offline surfaces degrade to empty/error states
with retry. (Explicit gap — see below.)

## 6. Deep links and rendering

- `/pedia/{slug}` links inside any rendered HTML open the entry page
  natively ([navigation.md](navigation.md) §6).
- Entry bodies render through the shared `HtmlView` subset
  ([text-display.md](text-display.md) §6), scaled by the article font
  factor.
- Place geometries render as map polygons — the map presentation is a
  platform surface; its interaction detail is a spec gap.

## Acceptance criteria

- AC-1: The landing grid matches the website taxonomy exactly — same
  categories, order, and Hebrew labels.
- AC-2: Opening `/pedia/<synonym>` lands on the canonical entry after
  in-page resolution.
- AC-3: An entry shows its entities, occurrences, images (entry first,
  then entity images), and reading-time badge in one load.
- AC-4: Tapping an occurrence opens the scripture reader at the referenced
  pasuk (with segment context where present).
- AC-5: Category listings page correctly and never duplicate rows across
  pages.
- AC-6: Offline, the Tanahpedia surfaces show their empty/retry state
  without crashing; returning online recovers content.
- AC-7: Today's date-linked entities match the Hebrew date per the
  Jerusalem/tzeit contract.

## Test mapping

- Unit: `TanahpediaService` operation tests, taxonomy/category mapping
  tests, synonym-resolution tests, model merge tests.
- E2e: Tanahpedia browsing/search scenarios in mobile suites.

## Gaps

- No offline caching at the pinned commit — a reimplementation may add one
  keyed by `updatedAt` but must preserve the single-round-trip detail
  contract.
- Map rendering interaction details (zoom/pan/polygon taps) are not yet
  specified to reimplementation depth.
- Family-graph rendering layout is a design detail; the data contract is
  specified.
- Image asset delivery specifics (CDN paths, sizing variants) are server
  contract — see [data-contracts.md](data-contracts.md) gaps.

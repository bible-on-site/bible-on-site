# Perushim (commentary)

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

Perushim are the classic commentaries layered onto the reading experience:
inline beneath pesukim, in a bottom sheet for selection, and complete in the
focused-pasuk view. The delivery mechanics (asset packs, download, removal)
are [extension-packs.md](extension-packs.md); this spec covers behavior.

Evidence: [`Services/PerushimCatalogService.cs`](../../../app/BibleOnSite/Services/PerushimCatalogService.cs),
[`Services/PerushimNotesService.cs`](../../../app/BibleOnSite/Services/PerushimNotesService.cs),
[`Controls/PerushimSheet.xaml`](../../../app/BibleOnSite/Controls/PerushimSheet.xaml),
[`Controls/InlinePerushimView.xaml`](../../../app/BibleOnSite/Controls/InlinePerushimView.xaml),
[`Controls/FocusedPasukOverlay.xaml`](../../../app/BibleOnSite/Controls/FocusedPasukOverlay.xaml).

## 1. Data architecture: catalog vs notes

Two separate SQLite databases with deliberately different delivery:

| Database | Bundled? | Contents |
| --- | --- | --- |
| `sefaria-dump-5784-sivan-4.perushim_catalog.sqlite` | **yes** (~40 KB in the app package) | perush metadata: id, name, priority |
| `sefaria-dump-5784-sivan-4.perushim_notes.sqlite` | **no** — extension pack | the commentary text per pasuk (hundreds of MB), stored reading metrics, plus a ready-to-query FTS5 search index sidecar (`…hebrew_search.sqlite`) |

- The catalog refreshes from the installed app on every use through the
  `PackagedDatabase` mechanism — generated IDs can change between releases,
  so a copy from an older app version is **unsafe** and is always replaced
  (see [startup-and-connectivity.md](startup-and-connectivity.md) §2).
- Notes must match the bundled catalog generation. The service validates the
  local notes DB against the catalog; incompatible payloads are rejected
  (see [extension-packs.md](extension-packs.md) for the fingerprint contract).
- Both databases open read-only.
- Current notes packs also carry two metric tables: `tanah_perush_metric`
  (per perush+perek stored word-count/reading-time metadata) and
  `tanah_note_metric` (`perush_id, perek_id, pasuk, note_idx, word_count,
  cumulative_words`, keyed so selected perushim can be read in one batched
  ordered query). Packs predating those tables still work as commentary;
  the metric reads degrade to empty/null without blocking reading (§6).
- Without notes, all perushim surfaces degrade to empty states with a
  download affordance — never errors, never blocked reading.

## 2. Availability states

`PerushimNotesService` distinguishes:

- **not determined yet** (initializing) — the reader kicks initialization
  off the UI path because first-time materialization copies hundreds of MB
  inside the service lock (#2430); the page reloads perushim when the
  operation-completed hook fires.
- **available** — notes DB present, valid, queryable.
- **pending** — a download/materialization is in progress.
- **missing** — no notes installed (never downloaded, or delivery not yet
  completed).
- **removed by user** — a `.removed` marker file exists (the deliberate
  removal is remembered so the pack is not silently re-materialized; see
  [extension-packs.md](extension-packs.md)).

The reader re-checks availability on every appearance — installing the pack
in Preferences and returning shows perushim **without an app restart**.

## 3. The perushim sheet (selector)

Opened from the bottom bar **פרושים** chevron. On a wide Windows reader
(at the `DesktopSpreadPlan` breakpoint) it docks as a full-height companion
pane on the physical left while scripture remains on the right; below that
breakpoint and on other platforms it remains the overlapping bottom sheet.
Contents:

- Drag handle; heading **פירושים**.
- Search field (`חיפוש פירוש`) filtering the perush list by name.
- The inline-limit message: `ניתן להציג עד {N} פירושים על הפרק. ניתן לשנות
  בהעדפות.` and the selection status `נבחרו {x} מתוך {N}`.
- The perush rows: checkbox + name + reading-time badge (per-perush stored
  reading metrics), ordered by **priority** (Targum first, Rashi second,
  etc. — the catalog's priority column).
- Empty states: when notes are missing, an explanatory message with a
  **הורדת חבילת פירושים** button navigating to the pack download; a
  secondary log-export affordance exists for support diagnostics.

### Selection rules

- Checking a perush shows its notes **inline beneath each pasuk** of the
  chapter (see §4).
- The number of simultaneously checked perushim is capped at the
  `inlineCommentaryLimit` preference (default 5, clamped 1-100 — see
  [preferences-and-sync.md](preferences-and-sync.md)). At the cap, further
  checks are refused (the status line communicates the cap).
- Selections are **session state, not persisted** — they reset when leaving
  the reader. (The sheet survives Back-arbitration intact underneath a
  focused pasuk — [perek-reader.md](perek-reader.md) §12.)
- When notes/catalog become unavailable, the checked list and perush list
  clear in the correct order (checked first, so the list never renders
  checked rows that no longer exist).
- Concurrent loads are generation-stamped: a superseded load resuming late
  never republishes catalog/checked/notes state over newer state (#3310).
  Loads for adjacent perakim are preloaded into a cache consumed by the
  swipe path.

## 4. Inline commentary (beneath pesukim)

- Each checked perush renders beneath every pasuk it covers: perush name in
  bold (primary/accent color) followed by the HTML commentary body —
  justified, RTL, line height 1.4, sized by the perush font factor
  ([text-display.md](text-display.md)).
- Notes of the same perush under one pasuk aggregate into one rendered
  commentary block in note-index order. Blocks under the pasuk follow the
  catalog/display priority order, not the order in which the user happened
  to check boxes. This rendered-block order is also the reading-progress
  axis order (§6).
- A perush row surfaces as **one unit**: a fixed-height loading slot holds
  the row until the HTML body materializes, so the name never flashes alone
  and recycled cells never pair a new name with stale content (#2451).
- Links inside commentary HTML obey the content-link classification
  ([navigation.md](navigation.md) §6).

## 5. Focused-pasuk commentary

The focused-pasuk view ([perek-reader.md](perek-reader.md) §6) lists **all**
commentaries covering the pasuk — independent of the sheet's checked
selection and not limited by the inline cap. Same rendering rules as inline.

## 6. Reading metrics and progress

Evidence: [`Services/PerushimNotesService.cs`](../../../app/BibleOnSite/Services/PerushimNotesService.cs)
(`GetPerushMetricsForPerekAsync`, `GetNoteProgressUnitsForPerekAsync`),
[`Helpers/PerushProgressUnits.cs`](../../../app/BibleOnSite/Helpers/PerushProgressUnits.cs).

Perushim carry stored reading metrics (word count → estimated minutes)
rendered as a badge in the sheet rows. Metrics are best-effort: absent
metrics hide the badge without affecting anything else.

The same notes pack also powers a second reading-progress hairline in the
perek reader ([perek-reader.md](perek-reader.md) §8):

- `GetNoteProgressUnitsForPerekAsync(perekId, perushIds)` reads
  `tanah_note_metric` in one ordered, parameter-bound IN query keyed by
  `(perush_id, perek_id)`. A unit key is `{pasuk}:{note_idx}` and carries
  that note's word count plus cumulative words within the perush/perek.
  A `SQLiteException` — notably a pack predating the metric tables —
  degrades to an empty map.
- The projection validates each selected perush independently: keys must
  parse and advance strictly in pasuk/note-index order, remain inside the
  chapter, carry nonnegative word counts, keep exact cumulative totals,
  and sum to the perush's stored perek metric. Valid notes aggregate into
  the same `(pasuk, perush)` blocks the inline reader renders.
- The flattened axis follows visual reading order — pasukim in chapter
  order, then selected perushim in catalog/display order. Any unknown,
  corrupt, or incomplete selected perush collapses the entire projection
  to hidden rather than presenting a partial axis as if complete.
- During scrolling, blocks in earlier pasukim count in full, realized
  blocks in the anchor row interpolate by the measured portion already
  above the viewport top, later pasukim count zero, and the reader's
  reading-content-end measurement completes the axis. Unrealized blocks
  never fabricate interpolation.
- The hairline is described `התקדמות קריאת הפירושים המוצגים` and hides in
  תיקון קוראים because that scripture-only surface renders no commentary.

## 7. Ordering contract

- Sheet ordering: catalog **priority** ascending (Targum, Rashi, …).
- Search-result ordering for commentary search uses BM25 plus generation
  ordering by commentary years — see [search.md](search.md).

## 8. Diagnostics

- The notes validation status (build timestamps, availability flags) is
  assembled into an exportable diagnostic log from the sheet's empty state —
  a support feature, not user-facing UI copy.

## Acceptance criteria

- AC-1: A fresh install opens the sheet to the empty state with the download
  button; no commentary renders anywhere.
- AC-2: After installing the pack, returning to the reader shows the perush
  list without restarting the app.
- AC-3: Checking Rashi renders its notes beneath every covered pasuk of the
  chapter, in priority order when multiple are checked.
- AC-4: Checking perushim beyond the limit is refused and the limit message
  names the current cap; raising the cap in Preferences immediately allows
  more.
- AC-5: The focused-pasuk view lists commentaries for the pasuk even when
  none are checked in the sheet.
- AC-6: Rapid swiping across perakim never mixes one perek's commentary into
  another's rows (generation stamping).
- AC-7: Removing the pack in Preferences and returning to the reader clears
  all commentary surfaces without a restart.
- AC-8: On a current pack, checking perushim with complete metrics shows
  the commentary progress hairline and advances it through the rendered
  perush/pasuk blocks; a pack lacking or corrupting the metric tables hides
  the axis while still rendering commentary.
- AC-9: Multiple checked perushim render beneath each pasuk in catalog
  priority order with each perush's notes aggregated in note-index order.

## Test mapping

- Unit: perushim load generation/ordering tests, notes validation tests,
  inline-limit tests, `PerushimNotesServiceTests`, `PerushProgressUnitsTests` —
  `app/BibleOnSite.Tests` (`*Perushim*`).
- Mobile/Windows e2e: `PerushReadingProgressTests` covers the live
  commentary hairline; the synthetic-perushim seam
  (`TryApplySyntheticPerushimForE2e`) lets e2e exercise inline/focused
  rendering without the real pack.

## Gaps

- The exact set of perushim and their priority values is **content** carried
  by the catalog database (generated from Sefaria — see
  [data-contracts.md](data-contracts.md)), not enumerated in this spec.
- Commentary-authorship attribution policy is documented in
  [`docs/app/commentary-attribution.md`](../commentary-attribution.md) —
  mined but not restated here; treat it as background context.

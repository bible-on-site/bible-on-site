# Shared reading-metrics contract (#2607)

A shared, database-backed description of _how much reading_ a content unit
carries — word counts, estimated reading time, and word-positioned blocks
for scroll/progress mapping. Metrics are **persisted in MySQL** so the
website and the native app show identical numbers; no client re-counts
content at request time.

## Counting policy

- Hebrew silent-reading baseline: **220 words per minute**
  (`READING_WORDS_PER_MINUTE` in `web/shared/reading-metrics/policy.ts`).
- `estimated_seconds = ceil(word_count * 60 / 220)`.
- `word_count = NULL` → metric unknown / not computed; **omit the UI badge**.
- `word_count = 0` → verified empty content; shows a zero estimate.
- Hebrew-aware counting (`web/shared/reading-metrics/`): HTML is converted
  to plain text first — markup, entities, scripts/styles, and
  non-counted decoration are stripped; words split on Hebrew-aware
  whitespace/word boundaries. The TypeScript counter and its Rust port feed
  admin writes, imports/packs, and the backfill, so stored values share one
  definition.
- `calc_version` pins the counting algorithm version. Version **2** is
  the current article policy: canonical/legacy footnote and endnote
  apparatus (for example `ol.footnotes`, `role="doc-endnotes"`, or a
  `section` labelled `הערות שוליים`) is reference material rather than
  main prose, so article words and progress blocks stop at that boundary;
  ordinary headings, lists and non-reference superscripts remain counted.
  `source_hash` (SHA-256 over the canonical counted text, after that
  article end-matter exclusion) lets readers/backfill detect content
  drift without recounting.

## Tables

Defined in `data/mysql/tanah_reading_metrics_upgrade.sql` (registered in
`devops/deploy/data-deploy/sql-files.json` and applied by the Rust
db-populator after the base tables exist). The script creates tables via
dynamic `CONCAT(...)` SQL because the data-deploy Lambda rewrites literal
`CREATE TABLE` into destructive drop/recreate operations.

| Table                           | Granularity                            | Key                      |
| ------------------------------- | -------------------------------------- | ------------------------ |
| `tanah_perek_metric`            | whole perek                            | `perek_id`               |
| `tanah_perek_pasuk_metric`      | one row per pasuk                      | `(perek_id, pasuk)`      |
| `tanah_article_metric`          | whole article                          | `article_id`             |
| `tanah_article_metric_block`    | ordered readable HTML blocks           | `(article_id, block_idx)`|
| `tanah_note_metric`             | single perush note                     | `(perush_id, perek_id, pasuk, note_idx)` |
| `tanah_perush_metric`           | perush within a perek                  | `(perush_id, perek_id)`  |
| `tanahpedia_entry_metric`       | whole Tanahpedia entry                 | `entry_id`               |
| `tanahpedia_entry_metric_block` | ordered readable HTML blocks           | `(entry_id, block_idx)`  |

Aggregate rows carry `word_count`, `estimated_seconds`,
`words_per_minute`, `calc_version`, `source_hash`, `computed_at`.
Block/pasuk rows carry ordered `word_count` plus `cumulative_words`
— the word-position axis GUIs use to convert scroll offsets into reading
progress.

Foreign-key cascades exist only where the referenced table survives data
deploys (articles, Tanahpedia entries). Perek/perush metric tables
intentionally omit FKs. Perush imports replace metrics transactionally for
changed work/chapter pairs; remaining staleness is detected via
`source_hash`/`calc_version` and repaired by the backfill. Perush note
deletions outside that import path leave no FK trail either, so the perush
backfill pass also prunes `tanah_note_metric`/`tanah_perush_metric` rows
whose source notes (or whole groups) no longer exist.

Article metric and block writes also participate in the native article
cache contract. `AFTER INSERT`/`UPDATE`/`DELETE` triggers on
`tanah_article_metric` and `tanah_article_metric_block` touch the parent
`tanah_article` row with a no-op `id = id` assignment. The central article
`BEFORE UPDATE` trigger performs the actual `revision` increment, so a
metric recalculation or progress-block replacement cannot outlive the
revision key used by the app's durable article cache. The parent save also
activates the existing starter article-update trigger, advancing the durable
starter revision that tells the app to refresh its article list. The trigger
bodies deliberately do not name `revision`: rolling back that additive column
and its central trigger leaves metric writes valid instead of causing a
write outage.

## Writers

- **Admin write path** (`web/admin/src/server/reading-metrics.ts`):
  article create/update and Tanahpedia entry create/revision-apply/
  restore recompute metrics inside the same transaction — the content
  change and its metric commit atomically. The metric upsert doubles as
  the schema probe: its missing-schema failure degrades on pre-upgrade
  databases, before anything was written. Once it succeeds the schema is
  present, so any later failure — including a missing block table from a
  partial migration — aborts the write instead of committing a metric
  without its positional blocks.
- **Perushim MySQL import** (`data/sefaria/pipelines/perushim-view`):
  the Rust generator computes note and perush×perek rows with the shared
  `data/reading-metrics` counter and stages them beside the incoming notes.
  Its merge replaces those rows for every changed work/chapter pair in the
  same transaction as the note replacement; unchanged pairs keep their rows,
  and pre-upgrade databases without the optional tables still import notes.
  When notes or effective catalog metadata changed and the website ISR
  ledger exists, that transaction also publishes the `perushim` invalidation
  and its warmup work under the website revalidation commit lock. The
  backfill therefore does not need to write anything for readers to see the
  import; a byte-identical import publishes nothing.
- **Backfill** (`web/admin/scripts/backfill-reading-metrics.mts`,
  `bun run metrics:backfill` in `web/admin`): batches all kinds
  (`perek,article,perush,entry`), skips rows whose stored
  `source_hash`/`calc_version` are still current, `--force` recounts.
  It remains the repair path for initial population, calc-version bumps and
  metric rows orphaned outside the import writers. Kinds that wrote rows
  then POST the website `/api/revalidate` invalidations (tag
  `reading-metrics` for perek, `articles`, `perushim`, path
  `/pedia/[slug]` for entries) when `VITE_WEBSITE_URL` +
  `REVALIDATE_SECRET` are configured — without it, prerendered pages keep
  serving metric-less output indefinitely.
- **Offline scripture pack** (`data/sefaria/pipelines/tanah-view`): the
  bundled SQLite is generated from the checked-in website JSON corpus by
  `cd data && cargo make generate-tanah-view-sqlite-from-json`.
  `cargo make verify-tanah-view-sqlite-from-json` builds a fresh candidate
  outside the checkout and compares schema plus every logical row, ignoring
  only volatile generation timestamps. CI runs that verification whenever
  the corpus, scripture schema, generator, or shared Rust counting contract
  changes, so a stale pack fails until regenerated and committed.

## Readers

- **Website** (`web/bible-on-site/src/lib/reading-metrics/`):
  `getPerekMetric`, `getArticleMetrics`, `getPerushMetricsByPerekId`,
  `getPerushMetric`, `getEntryMetric`. Missing-table/column errors
  (ER_NO_SUCH_TABLE 1146, ER_BAD_FIELD_ERROR 1054) degrade to "metric
  unknown" so the website can ship before the data deploy. Consumers wrap
  the reads in `metricOrFallback`, so any other metric-query failure logs
  and renders the page badge-less instead of hiding the decorated
  content. `ReadingTime` renders the badge; `format.ts` formats Hebrew
  labels; JSON-LD adds `timeRequired` + `wordCount` only when a stored
  metric exists.
- **Native app / GraphQL**: the API exposes `readingMetric` and ordered
  `progressUnits` on `articleById`, `perekByPerekId` and
  `tanahpediaEntry` (`web/api`); the MAUI app consumes them — badges on
  article cards/detail, perush rows and Tanahpedia entries — plus
  word-weighted scroll progress on the perek (offline pasuk rows),
  selected inline commentary (offline note rows), article and entry
  readers. Offline scripture/notes packs carry the same metric tables
  via the tanah-view/perushim-view pipelines (`data/reading-metrics`).

## Progress semantics

Blocks are in reading order; `cumulative_words` is the count of
counted words _through the end of that block_. A GUI maps the reader's
position to a block, then reports `cumulative / aggregate.word_count`.
Pesukim are the perek's block unit; readable HTML blocks are the unit for
articles and entries; perushim expose both note-level
(`tanah_note_metric`) and aggregate rows. For calc-v2 articles the block
axis ends before footnotes/endnotes. Website and native readers therefore
pin completion to the end of the last counted prose block: scrolling
farther through reference apparatus cannot hold the bar below 100%, while
back-scrolling into the prose lowers the reported position again.

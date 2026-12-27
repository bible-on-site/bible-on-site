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
- `word_count = 0` → verified empty content with an honest zero-second
  estimate. It remains distinct from unknown `NULL` metadata and must not
  be rounded into a fabricated one-minute estimate.
- The TypeScript counter (`web/shared/reading-metrics/`) and its Rust port
  (`web/shared/reading-metrics-rs/`) feed admin writes, GraphQL revision
  applies, imports/packs, and the backfill, so stored values share one
  definition.

### Counted content scope

- **Perek:** the canonical pasuk segment stream only. Commentary, articles,
  source labels and doubled presentation chrome are outside the count. A
  ktiv segment paired with a differing qri is skipped in favor of the qri
  reading; an orphan ktiv (כתיב ולא קרי) is the only written form and is
  counted. פתוחה/סתומה section marks are layout, not words.
- **Article:** the full authored `content` HTML only — never the title,
  abstract, or a duplicate preview rendering of that abstract.
- **Perush:** the authored `note_content` HTML of the notes inside the
  selected perek/range, aggregated from the stored per-note rows rather
  than the commentator's whole corpus.
- **Tanahpedia:** the authored entry `content` HTML only. Map controls,
  generated family trees, occurrence tables and page chrome are not entry
  prose even when they render on the same page.

### HTML and token normalization

HTML is converted to a counting view without modifying the stored authored
text: script/style blocks vanish, markup and attributes drop, structural
block closes plus `br`/`hr` form the ordered `*_metric_block` boundaries,
and entities decode only after markup stripping so an encoded tag cannot
become markup. Script/style raw text has no recovery boundary: when no valid
close tag exists, it consumes the remainder of the fragment through EOF.
Numeric character references decode one reference at a time; every
surrogate-valued reference independently becomes U+FFFD and adjacent
surrogate references never combine into an astral scalar. The decoded
non-breaking space is whitespace, not a joiner.

Plain-text tokenization then applies these rules:

- Canonical decomposition drops every combining mark (Unicode `M*`), so
  niqqud and taamim never become words and never split one.
- ASCII/typographic quotes and Hebrew geresh/gershayim drop inside a token,
  so abbreviations such as תנ"ך and שליט"א remain single words.
- Biblical maqaf (`־`) and the ASCII hyphen join the words around them:
  בית־לחם and authored hyphenated compounds count as one word.
- Letters and digits are word characters; every other character —
  whitespace including NBSP, punctuation and sof pasuq — separates words.
- Joiners at token edges and a run containing only joiners do not count as
  words.

Unicode classification and canonical decomposition are pinned to **Unicode
18.0.0** for persisted metrics. TypeScript uses the generated tables in
`web/shared/reading-metrics/unicode-data.ts`; Rust uses exact
`unicode-normalization 0.1.26` and `unicode-properties 0.1.5` pins carrying
the same Unicode data. Host JavaScript `\p{...}`/`normalize()` tables, ICU,
and .NET category tables are deliberately outside the stored-metric contract,
so a runtime upgrade cannot change already-defined counting semantics. The
native app's `ReadableBlockCounter` does not tokenize or persist words, but it
uses the same generated Unicode letter/number ranges when deciding whether a
readable HTML segment carries a stored progress block.
`devops/generate-reading-metrics-unicode-data.mjs` regenerates and checks the
TypeScript/C# tables.

`calc_version` pins the counting algorithm version. Corrections made before
the first production backfill remain part of that pre-rollout version; once a
version has operational rows, later semantic changes require the next version.
Version **2** is the current article policy: canonical/legacy footnote and
endnote apparatus (for example `ol.footnotes`, `role="doc-endnotes"`, or a `section`
labelled `הערות שוליים`) is reference material rather than main prose, so
article words and progress blocks stop at that boundary; ordinary headings,
lists and non-reference superscripts remain counted. `source_hash` (SHA-256
over the canonical counted text, after that article end-matter exclusion)
lets readers/backfill detect content drift without recounting.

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

- **Admin and API write paths** (`web/admin/src/server/reading-metrics.ts`,
  `web/api/src/services/tanahpedia_revisions_service.rs`): article
  create/update, Tanahpedia entry create/revision-apply/restore, and GraphQL
  `applyEntryRevision` recompute metrics inside the same transaction — the
  content change and its metric commit atomically. The GraphQL revision
  writer is conservative for existing entries: a metadata-only revision does
  not fabricate metrics for content it did not overwrite. A null body on a
  newly created entry is verified empty and receives the canonical zero-word
  metric. The metric upsert doubles as the schema probe: its missing-schema
  failure degrades on pre-upgrade databases, before anything was written.
  Once it succeeds the schema is present, so any later failure — including a
  missing block table from a partial migration — aborts the write instead of
  committing a metric without its positional blocks.
- **Perushim MySQL import** (`data/sefaria/pipelines/perushim-view`):
  the Rust generator computes note and perush×perek rows with the shared
  `web/shared/reading-metrics-rs` counter and stages them beside the incoming
  notes.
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
  via the tanah-view/perushim-view pipelines
  (`web/shared/reading-metrics-rs`).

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

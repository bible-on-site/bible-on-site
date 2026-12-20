# Data contracts: databases, API, endpoints, signing

> Part of the [app specification](README.md) at pinned commit
> `7fccbac28a28a37c6749e79935a64f31a487c683`.

The wire and storage contracts a reimplementation must speak. Server-side
truth lives in the shared docs under `docs/data/`; this spec captures the
client-visible surface.

## 1. Endpoints and hosts

Evidence: [`Config/AppConfig.cs`](../../../app/BibleOnSite/Config/AppConfig.cs).

| Endpoint | Value |
| --- | --- |
| Production GraphQL API | `https://api.xn--febl3a.com` (api.תנך.com) |
| Public site / share origin | `https://תנך.co.il` (also `xn--febl3a.co.il`/`xn--febl3a.com` for app links) |
| Dev API | `http://localhost:3003` (Android emulator: `http://10.0.2.2:3003`) |
| Static assets | shared bucket (calendar PDFs under `generated/calendar-pdf/`, release payloads as GitHub `app-v*` release assets) |
| Accessibility statement | website-hosted URL |

Build-time raw-asset overrides (packaged files, gitignored):
`api-config.txt` (API URL override — e2e pins it to an unreachable
loopback), `mapbox-token.txt` (public Mapbox token; absent → OpenStreetMap
fallback like the website), `api-signing-key.txt` (§2).

## 2. API request signing (#3066)

Evidence: [`Services/ApiSigningHandler.cs`](../../../app/BibleOnSite/Services/ApiSigningHandler.cs).

- HMAC-SHA256 over the canonical string:
  ```
  v1\n{key-id}\n{METHOD}\n{path}\n{unix-timestamp}\n{nonce}\n{hex-sha256(body)}
  ```
  (lowercase hex digests; nonce is a random 32-hex-char GUID-N per request).
- Headers: `x-api-key-id`, `x-api-timestamp`, `x-api-nonce`,
  `x-api-signature`.
- The credential (`key-id:secret`) is packaged by CI as a raw asset or
  injected via `API_SIGNING_KEY` env; **without a credential the client is
  a pass-through** — unsigned dev/debug builds keep working while the API
  gate observes/graces. Production releases sign.
- Update compatibility: a reimplementation must obtain and package a
  credential through the same CI secret channel; the key format is
  `key-id:secret`.

## 3. GraphQL operations inventory

All operations are queries (no mutations) against the production endpoint.
Field lists are contractual where the client depends on them; full query
text in the cited sources.

| Operation | Purpose | Source |
| --- | --- | --- |
| `GetStarter` | authors, article headers, per-perek counters, Hebrew-date overrides, reading metrics — the startup snapshot | [`StarterService.cs`](../../../app/BibleOnSite/Services/StarterService.cs) |
| `ArticlesByPerekId($perekId)` | article headers for a perek | [`ArticleService.cs`](../../../app/BibleOnSite/Services/ArticleService.cs) |
| `ArticleById($id)` | full article content | same |
| `ArticlesByAuthorId($authorId)` | author's articles | same |
| `SearchArticles($phrase, $limit, $offset, $authorId)` | remote article search, server clamps limit 1-50 | same |
| `Dedications($context)` | dedication rows for reader surfaces | [`DedicationService.cs`](../../../app/BibleOnSite/Services/DedicationService.cs) |
| `GetMoadim` / `GetMoed($slug)` | מועדים catalogue list/detail | [`MoedService.cs`](../../../app/BibleOnSite/Services/MoedService.cs) |
| `TanahpediaEntries` / `TanahpediaRecentEntries` / `TanahpediaEntry($uniqueName)` / `SearchTanahpediaEntries` / `TanahpediaSynonymTargets` / `TanahpediaCategoryCounts` / `TanahpediaEntities` / `TanahpediaTodayEntities` / `TanahpediaCategoryHomepage` / `TanahpediaPersonFamily` / `TanahpediaPlaceGeometries` | the Tanahpedia surface ([tanahpedia.md](tanahpedia.md)) | [`TanahpediaService.cs`](../../../app/BibleOnSite/Services/TanahpediaService.cs) |

Client-side behavior contracts:

- GraphQL errors are logged and degrade to empty results — never crash.
- Search operations carry bounded timeouts (article/tanahpedia search: 8 s
  budget; starter fetch: 5 s).
- Article search deduplicates by article id and never drops author-scoped
  hits through global ranking.

## 4. REST endpoints used

- `POST/DELETE /api/push/device` — push registration
  ([notifications.md](notifications.md) §5). Bearer Firebase Auth ID token;
  server verifies subject == userId.
- Calendar-PDF manifest/artifacts — static bucket GETs.
- Release-payload downloads — GitHub release asset GETs.
- Everything else is GraphQL.

## 5. The bundled tanah-view database (normative schema surface)

`sefaria-dump-5784-sivan-4.tanah_view.sqlite` (~36 MB, read-only). Tables
the app reads:

| Table | Content | Key columns used |
| --- | --- | --- |
| `tanah_sefer` | the 39 sefarim | `id`, `name`, `tanach_us_name` (JSON for split books), `perek_id_from/to` |
| `tanah_perek` | 929 perakim | `id`, `perek`, `header` |
| `tanah_additional` | split-book additionals (שמואל א/ב…) | `sefer_id`, `perek_from/to`, `letter`, `tanach_us_name` |
| `tanah_pasuk_segment` | pasuk segments | `id`, `perek_id`, `pasuk_id`, `segment_type` |
| `tanah_pasuk_segment_value` | segment text | `id`, `value` |
| `tanah_pasuk_segment_qri_ktiv_offset` | qri/ktiv mapping | `id`, `qri_ktiv_offset` |
| `tanah_perek_date` | the 929 schedule — one row per perek per cycle | `perek_id`, `cycle`, `date` (numeric Hebrew), `hebdate`, `star_rise` (tzeit) |
| `tanah_reading_unit` / `tanah_reading_unit_range` | division units ([division-readers.md](division-readers.md)) — shared contract version 1, documented in [`docs/data/reading-units.md`](../../data/reading-units.md) | unit ids, slugs, ranges, roles, schemes |
| `tanah_perek_metric` | per-perek reading metrics | `perek_id`, word counts/estimated seconds |
| `tanah_perek_pasuk_metric` | per-pasuk word-position progress units | `perek_id`, `pasuk`, ordering |

Reading-metrics semantics: [`docs/data/reading-metrics.md`](../../data/reading-metrics.md) —
220 wpm Hebrew baseline, `estimated_seconds = ceil(words × 60 / 220)`,
calc-versioned counting (v2 excludes footnote apparatus), `source_hash`
drift detection. Null word count = no badge; zero = verified empty.

**Versioning/adoption contract**: the database is content-versioned by the
packaged-copy refresh mechanism
([startup-and-connectivity.md](startup-and-connectivity.md) §2) — there are
no in-place migrations; a new app version ships a new file and replaces the
copy. A reimplementation may choose a different update mechanism but must
preserve atomicity and the offline-always guarantee.

## 6. Commentary databases

| Database | Schema surface |
| --- | --- |
| `…perushim_catalog.sqlite` (bundled) | `perush(id, name, priority)`; `_metadata` key/value |
| `…perushim_notes.sqlite` (pack) | note rows keyed by (perek, pasuk, perush, note_idx) + compressed `note_blob` bodies; `_metadata` with `build_timestamp` (unix seconds) — the cross-validation anchor against the catalog; catalogmeta records generator (`cd data && cargo make generate-perushim-view-sqlite`), source (sefaria), generation date |
| `…hebrew_search.sqlite` (pack sidecar / cache) | FTS5 `verses`/`notes` tables + `notes_documents` (slim: identity-only; legacy fat layout still readable) — [search.md](search.md) §3 |

**Compatibility rule**: notes must match the bundled catalog (mapping
snapshot or shared `build_timestamp`). Mismatch = unavailable, never
partial use.

## 7. Cache file formats

| File | Format | Owner |
| --- | --- | --- |
| `starter_cache.json` | serialized starter GraphQL response | `StarterService` |
| `moadim_cache.json` | serialized moadim catalogue | `MoedService` |
| `hebrew-search.sqlite` | derived FTS5 index — disposable | `SearchIndexService` |
| `bookmarked-perek-names.json` | JSON int→string map | `PreferencesService` |
| `.srcver` sidecars | `{version}+{build}:{size}:{mtimeUtcTicks}` | `PackagedDatabase` |
| `.removed` markers | ISO-8601 timestamp text | `PerushimNotesService` |
| `asset_packs/{version}-{build}/` | generation-scoped pack extraction cache | delivery services |

All JSON cache writes are atomic (temp + move). Corrupt caches degrade to
cache-miss, never crash.

## 8. Firebase surface

- Project `tanah-al-haperek` shared with the legacy app: Analytics,
  Cloud Messaging, **anonymous Auth**, **Firestore** (preference sync
  document per uid — shape in [preferences-and-sync.md](preferences-and-sync.md) §4).
- Config files bundle in the app (`google-services.json`,
  `GoogleService-Info.plist`).
- Emulator redirection exists only under the `FIREBASE_EMULATOR` compile
  flag — never in production.

## Acceptance criteria

- AC-1: Every GraphQL operation matches the server's current schema (the
  integration test suite runs against a live local API).
- AC-2: Signed production requests validate server-side; unsigned dev
  builds still function.
- AC-3: The app reads every table it needs from the bundled database with
  zero network.
- AC-4: A database/content update replacing the packaged file propagates
  to devices through app updates only — there is no server-pushed content
  invalidation channel for bundled data.
- AC-5: Cache corruption never prevents startup or reading.

## Test mapping

- Integration tests (`[Trait("Category", "Integration")]`) exercise the
  real GraphQL surface against a local API at `http://127.0.0.1:3003`.
- Unit: signing-canonical-string tests, cache serialization tests,
  database query tests.

## Gaps

- The full column-level schema of every table is generated content —
  authoritative in `data/` (Rust pipeline) and `docs/data/`; this spec
  pins the client-used surface only.
- Firestore collection paths/security rules live in the Firebase project
  configuration, not the repo.
- The exact GraphQL schema (types beyond the queried fields) is
  server-owned; clients depend only on the operations above.
- Map/asset-bucket layout beyond the documented paths is infrastructure.

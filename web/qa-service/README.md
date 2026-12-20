# QA Service (Tanah Phase 0)

Rust Actix-Web service for keyword-retrieval questions over the full local
perush-note and Tanah-article corpus. It has no model downloads, GPU
requirement, or embedding startup cost; semantic retrieval and extractive
answering are later phases after this thin vertical slice is correct.

See [docs/bot_on_site/integration-plan.md](../../docs/bot_on_site/integration-plan.md).

## Run locally

The website's `predev` script builds the service and starts it in the
background. To run it explicitly:

```bash
cd web/qa-service
cargo make run
```

`.dev.env` supplies the local `DB_URL` and `QA_BIND` (`127.0.0.1:3004`).
The local database must contain the article tables (`tanah_article` and
`tanah_author`); website `predev` provisions or syncs them before starting
this service. Perush notes do not come from MySQL: they load from the
generated static v2 SQLite pack under `app/BibleOnSite` (materialized from
the committed `.sqlite.gz` on first run), the same durable corpus asset the
app and website serve.

## Endpoints

- `GET /health/ready` — readiness; `503` if the corpus loaded empty
- `POST /ask` — `{ "question": "...", "perekIds": [optional array] }`
  - Returns `{ "answers": [...], "noAnswer": bool }`
  - Each answer has `text` (the matched source chunk), retrieval `confidence`,
    `source`, and `context`
- `GET /debug/stats` — loaded chunk counts

## Pipeline

1. **INGEST:** Load all perush notes from the static SQLite pack and all
   articles from MySQL. Strip HTML and split long source text into overlapping
   chunks while retaining citation metadata.
2. **RETRIEVE:** Tokenize the question into distinct meaningful Hebrew/Latin
   terms, optionally filter by perek ids, and rank chunks by the fraction of
   terms present. Zero-match chunks are never returned.
3. **SURFACE:** Format matched source chunks verbatim with citations. Phase 0
   intentionally does not fabricate a narrower extracted span.

# QA Service (Tanah Phase 0)

Rust Actix-Web service for keyword-retrieval questions over the full local
perush-note and Tanah-article corpus mirrored by the reader. It has no model
downloads, GPU requirement, or embedding startup cost; semantic retrieval and
extractive answering are later phases after this thin vertical slice is correct.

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
`tanah_author`) and the commentary tables (`note`, `perush`, and `parshan`);
website `predev` provisions their schema and syncs their production rows when
credentials are available before starting this service. QA intentionally reads
the same MySQL commentary rows the website reader resolves, so a citation
cannot point at a static-pack note that is absent from the local reader. In a
fallback bootstrap with neither production sync nor generated commentary SQL,
the service therefore loads an empty corpus and stays unready instead of
offering citations the reader cannot open.

## Endpoints

- `GET /health/ready` — readiness; `503` if the corpus loaded empty
- `POST /ask` — `{ "question": "...", "perekIds": [optional array] }`
  - Returns `{ "answers": [...], "noAnswer": bool }`
  - Each answer has `text` (the matched source chunk), retrieval `confidence`,
    `source`, and `context`
- `GET /debug/stats` — loaded chunk counts

## Pipeline

1. **INGEST:** Load all perush notes and articles from MySQL. Strip HTML and
   split long source text into overlapping chunks while retaining citation
   metadata.
2. **RETRIEVE:** Tokenize the question into distinct meaningful Hebrew/Latin
   terms, optionally filter by perek ids, and rank chunks by the fraction of
   terms present. Zero-match chunks are never returned.
3. **SURFACE:** Format matched source chunks verbatim with citations. Phase 0
   intentionally does not fabricate a narrower extracted span.

# Article Link Proposals (#3103)

The article-linking pipeline reads article content, infers relationship
candidates and stores evidence-backed draft rows. A non-dry generation run
imports those drafts into ordinary Tanahpedia contribution PRs in the same
transaction. Review and merge therefore use the normal contribution flow and
its guarded executors; there is no separate article-link apply queue.

```
generate → draft rows + ordinary contribution PR
        → owner review → guarded merge → public relationship visible
```

## Hard guarantees

Generation **never**:

- publishes relationships or any other live data;
- marks coverage verified;
- rewrites article content;
- approves its own output (confidence is advisory, never a threshold);
- lets the model execute SQL — the model sees only a bounded target catalogue
  and its output is re-validated before anything is stored.

Draft rows and checkpoints are internal migration/review evidence. Live
relationship writes happen only after the ordinary contribution PR is merged,
through the typed API contracts and their freshness checks.

## Author attribution

Every article is uploaded for an explicitly selected author. That stored
attribution is authoritative context, never an inference target. The linking
pipeline must not guess, assign or replace an author, even when the article
contains a byline.

The prompt excludes author targets, and validation turns model-authored
`author` suggestions into abstentions instead of storing actionable drafts.
Author assignment remains part of upload/import and the existing attribution
workflows, not article-link generation.

## Generation engines

- **`heuristic` (default, offline)** — `buildHeuristicDrafts` extracts
  scripture citations from the article's plain-text view
  (`extractPlainText`), resolves them against the target catalogue and emits
  covering-source drafts with the citation as evidence. No network,
  deterministic.
- **`llm`** — sends a strict prompt (system: [src/lib/article-linking/prompt.ts])
  through the shared `callOpenAiJson` server caller (`OPENAI_API_KEY`,
  `OPENAI_MODEL`, server-side only). Output is parsed as JSON and run through
  `validateModelOutput`, which re-anchors evidence quotes in the plain text,
  resolves citation/entity mentions against the same bounded catalogue and
  abstains from anything unresolvable, ambiguous, out-of-range or unsupported.
- **`both`** — runs the two engines; their checkpoints are independent.

Checkpoints (`tanah_article_link_checkpoint`, keyed by
article+generator+prompt version+content hash) make re-generation of unchanged
input a no-op; `force: true` bypasses them and `dryRun: true` validates without
persisting drafts, checkpoints or contribution PRs.

Engine versions are independent: changing the LLM prompt does not invalidate
the heuristic engine's existing checkpoints or duplicate its drafts. A
successful run is checkpointed even when it produces no eligible proposals,
including when the model only attempts a forbidden author suggestion. Failed
calls remain retryable and dry runs never write checkpoints. A response with
invalid structure or only malformed items is a failed generation, rather than
a successful empty result.

## Draft storage and PR promotion

`tanah_article_link_proposal` (DDL in
`data/mysql/tanah_article_link_proposal_upgrade.sql`, lazily ensured by
`ensureLinkSchema`) is a **draft/audit table only** — public consumers never
read it and generation never touches the live relationship tables. Each row
carries the normalized `target_json`, `target_label`, `evidence_json`
(plain-text quotes + UTF-16 spans), rationale, confidence, conflict,
dedupe/decision keys, generator/model/prompt-version provenance,
`base_content_hash` + `base_snapshot_json` (the state generation saw) and its
legacy review/apply audit columns.

The legacy `status`/`legacy_status` values are migration metadata and a
rollback fence, not a live review lifecycle. Non-dry generation inserts missing
draft rows with `INSERT IGNORE`, then `promoteLegacyArticleLinkProposals`
imports the article's actionable rows into the ordinary contribution store in
the same transaction. The run returns the resulting contribution IDs as
`prIds`; the composer opens that PR for normal review.

Legacy rows remain important audit evidence. They must not be dropped merely
because the old queue was removed: promotion and legacy-ID redirection still
read them, and the status fence protects rollback/migration safety.

## Merge path

An article-link contribution PR contains validated `article_links` commands.
When a doradsoft owner merges it, the normal contribution executor applies the
changes through the typed contracts:

- article-owned relationship state goes through
  `updateArticleRelationships` with `ARTICLE_API_KEY`
  (src/server/article-relationships-api.ts), including content/coverage
  freshness expectations;
- dedication changes use the dedication aggregate workflow and preserve
  expiry semantics;
- unsupported or unsafe commands fail validation instead of guessing.

This is the same guarded merge path used by other contribution PRs; generated
article-link rows do not have a privileged SQL shortcut.

## Admin surface

The article contribution composer exposes generation through
`generateLinkProposals`. For each requested article it returns per-article
outcomes plus ordinary contribution IDs. Generation errors are surfaced in the
composer; successful non-dry runs open the resulting ordinary PR.

`/link-proposals` is only a compatibility redirect. It accepts a legacy
proposal `id` or an `articleId`, resolves/promotes the matching contribution,
and redirects to the canonical `/pr/$number` page. If no contribution exists,
it redirects to the ordinary PR list. There is no status-filtered proposal
queue or card actions in the admin UI.

## Module map

| Path | Role |
| ---- | ---- |
| `src/lib/article-linking/types.ts` | Draft/snapshot/evidence contract |
| `html-text.ts` | Safe HTML→plain-text extraction (evidence anchors) |
| `hebrew-numerals.ts` | גמטריא parsing for citations |
| `citations.ts` | Citation tokenization (`בראשית יח, ב`, `שמואל ב ה, ז-ח`, …) |
| `catalogue.ts` | Bounded perek/dedication targets; authors supply current-attribution context only |
| `heuristic.ts` | Deterministic citation→covering-source drafts |
| `prompt.ts` | LLM prompt + schema instructions |
| `validate.ts` | Strict model-output validation/normalization |
| `src/server/article-link-pipeline.ts` | Server-side generation, checkpoints, validation and PR promotion |
| `src/server/article-link-proposals.ts` | Server-fn generation and legacy locator surface — only RPC stubs reach the client |
| `src/server/tanahpedia/contribution-article-import.server.ts` | Draft-row grouping/import into ordinary contribution PRs |
| `src/server/article-relationships-api.ts` | #3102 GraphQL mutation caller (`ARTICLE_API_KEY`) |
| `src/server/llm-json.ts` | Shared OpenAI JSON caller (also used by the Tanahpedia assistant) |
| `src/server/editor-identity.ts` | Actor identity (Cognito sub / dev `local`) |

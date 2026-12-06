# Article Link Proposals (#3103)

The LLM/heuristic article-linking pipeline reads article content, infers
relationship candidates and produces **evidence-backed draft proposals**.
Those drafts are promoted into ordinary Tanahpedia contribution PRs in the
same transaction that stores them. Human review, correction and merge happen
only in that contribution workflow; there is no separate proposal queue,
approval action or apply action.

```
generate → stored draft + ordinary contribution PR
         → doradsoft PR review/edit/merge → public relationship visible
```

## Hard guarantees

Generation **never**:

- publishes relationships or any other live data;
- marks coverage verified;
- rewrites article content;
- approves or applies its own output (confidence is advisory, never a threshold);
- executes model-written SQL — the model sees only a bounded target catalogue
  and its output is re-validated before anything is stored.

The ordinary contribution PR remains the only review surface. Its existing
doradsoft gate, guarded merge executor, freshness checks and durable recovery
intent decide whether a change reaches production. A rejected or abandoned PR
leaves live data untouched.

## Author attribution

Every article is uploaded for an explicitly selected author. That stored
attribution is authoritative context, never an inference target. The linking
pipeline must not guess, assign or replace an author, even when the article
contains a byline or an editor would review the suggestion.

The prompt excludes author targets, and validation turns model-authored
`author` suggestions into abstentions instead of storing drafts. Explicit
author assignment during upload and manual attribution edits remain available
through their existing editor/API workflows.

## Generation engines

- **`heuristic` (default, offline)** — `buildHeuristicDrafts` extracts
  scripture citations from the article's plain-text view
  (`extractPlainText`), resolves them against the target catalogue and
  emits covering-source drafts with the citation as evidence. No network,
  deterministic.
- **`llm`** — sends a strict prompt (system: [src/lib/article-linking/prompt.ts])
  through the shared `callOpenAiJson` server caller (`OPENAI_API_KEY`,
  `OPENAI_MODEL`, server-side only). Output is parsed as JSON and run
  through `validateModelOutput`, which re-anchors evidence quotes in the
  plain text, resolves citation/entity mentions against the same bounded
  catalogue and demotes anything unresolvable, ambiguous, out-of-range or
  pending-schema to `held` instead of guessing.
- **`both`** — runs the two engines; their checkpoints are independent.

Checkpoints (`tanah_article_link_checkpoint`, keyed by
article+generator+prompt version+content hash) make re-generation of
unchanged input a no-op; `force: true` bypasses them and `dryRun: true`
validates without persisting.

Engine versions are independent: changing the LLM prompt does not invalidate
the heuristic engine's existing checkpoints or duplicate its drafts. A
successful run is checkpointed even when it produces no eligible proposals,
including when the model only attempts a forbidden author suggestion. Failed
calls remain retryable and dry runs never write checkpoints. A response with
invalid structure or only malformed items is a failed generation, rather
than a successful empty result.

## Storage and promotion

`tanah_article_link_proposal` (DDL in
`data/mysql/tanah_article_link_proposal_upgrade.sql`, lazily ensured by
`ensureLinkSchema`) is a **draft/provenance table only** — public consumers
never read it and generation never touches the live relationship tables.
Each row carries the normalized `target_json`, `target_label`, evidence
quotes and UTF-16 spans, rationale, confidence, conflict, dedupe/decision
keys, generator/model/prompt-version provenance, and the base content hash
and snapshot generation saw. Historical review/apply audit columns remain
only so old rows keep their evidence; new rows do not enter a separate
review lifecycle.

The `dedupe_key` (`INSERT IGNORE`) prevents duplicate drafts across reruns;
`decision_key` preserves the stable semantic identity of a suggestion. Rows
are inserted in bounded multi-row batches inside the generation transaction.

Before generated rows are written, the pipeline validates their literal
scripture grounding against the currently locked article and chapters. In
that same transaction it calls `promoteLegacyArticleLinkProposals`, which
groups the article's pending legacy drafts into the ordinary contribution
schema. The response returns stable PR ids. Review then proceeds entirely
through the PR surface (`/?tab=prs`).

## Legacy URLs

`/link-proposals` is retained only as a redirect shim. It resolves a legacy
proposal id or article id through `getArticleLinkContribution`, triggers the
same promotion path when needed and redirects to the relevant ordinary PR
surface. It does not render a queue or expose independent review mutations.

## Admin surface

Article generation remains available from the article workflow for authorized
editors. The article edit page links to the article's contribution PRs with
`PRs לקישורי מאמר זה`; there is intentionally no separate proposals entry in
the root navigation.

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
| `src/server/article-link-pipeline.ts` | Server-side implementation (schema ensure, loaders, generation, PR promotion) |
| `src/server/article-link-proposals.ts` | Server-fn surface — only RPC stubs reach the client |
| `src/server/llm-json.ts` | Shared OpenAI JSON caller (also used by the Tanahpedia assistant) |
| `src/server/article-relationships-api.ts` | #3102 GraphQL mutation caller (`ARTICLE_API_KEY`) used by the contribution merge executor |

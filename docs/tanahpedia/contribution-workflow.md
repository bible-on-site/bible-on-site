# Issues and pull requests

Implementation scope: GitHub/GitLab-inspired issue and pull-request queues in the
Tanahpedia admin. Issues support unassigned, human, AWS LLM, and local LLM
assignees. Assignment, authorship, and review are separate identities.

The user extended the original 30-hour work window by 10 hours, then explicitly
continued the task through production verification after that window ended.

## Decisions

- The admin home opens the issue queue directly, with a second tab for PRs.
  The welcome promotion and duplicate navigation cards are removed. Bookmarks
  under `/issues` and `/pull-requests` redirect to home while retaining their
  discussion ID and filters. The header keeps brand, navigation and logout in
  one desktop row; narrow screens use one accessible expandable menu.
- Issues describe a problem; PRs carry evidence and typed operations. The
  description and changes have separate tabs. Diffs show domain fields,
  family relationships, and coordinates rather than source files.
- Every PR requires approval from `doradsoft`, except PRs authored by
  `doradsoft`. Model-generated PRs retain a model author even when a human
  starts generation. A verified account identity determines review authority.
  Exemption follows the current revision's author: another editor changing an
  owner-authored PR cannot inherit that exemption.
- Human edits and automatic content rebases require a fresh owner review. Automatic API migrations never invalidate approvals,
  including conversions that remove fields or operations. Merge checks the
  current API contract, reviewed revision and target state. An issue is closed
  only after a successful merge when the PR requests it.
- New-entry proposals contain confirmed metadata and an empty body only. LLMs
  cannot propose encyclopedia prose, SQL, arbitrary API methods, or credentials.
- Durable records, comments, reviews, and applied-operation history live in
  MySQL. Local browser storage is not the issue/PR source of truth.
- Authored edits retain immutable previous proposal snapshots, including their
  evidence and operation sequence. Review and merge events also retain the
  exact proposal they approved or applied. Historical versions are available
  in the discussion as raw sequences with their original API versions.
- Queue filtering and counts run on the server before pagination. Keyset pages
  contain 100 discussions, with an explicit load-more action; newer closed
  history cannot hide older open issues or linked discussions. Assignment-only
  edits preserve approval, while changing proposal content creates a revision.
- PERSON display-name changes also update MAIN person names. Their reviewed
  values participate in conflict checks and appear in the diff, so independent
  name edits cannot be silently overwritten.
- Assigning an LLM queues implementation of an issue or review-comment handling
  on the same PR. New human comments trigger another pass. Model output passes
  the same typed validation as human input and cannot approve or merge changes.
- A valid agent lease may receive fixed, typed feedback for invalid current-call
  read arguments. Rejected reads supply no receipt, catalogue entries or output
  schema. Auth, stale context, prior-receipt replay, linked-PR authority and
  storage failures remain fatal. Local and AWS agents may correct their own
  arguments within the original deadline; the server never retargets a call.
- Issues can optionally select a change kind and an existing target. The model's
  issue implementation is constrained to that scope, and its dynamic context
  includes the canonical target and read locators. Free-form issues remain
  available. Scope is versioned with the issue; it does not override a human's
  later feedback on an existing PR.
- Family relationship choices come from the existing family API contract:
  biological/adoptive/step/foster parenthood and marriage/pilegesh/
  forbidden-with-gentile/banned-incest/betrothal unions. They share one Family
  relationship category in the composer. Additional kinship categories are not
  inferred from this request.

UX references: [GitHub pull requests](https://docs.github.com/en/pull-requests/get-started/about-pull-requests),
[GitLab review workflow](https://docs.gitlab.com/user/project/merge_requests/reviews/),
and [GitLab approval settings](https://docs.gitlab.com/user/project/merge_requests/approvals/settings/).
Local structured generation follows [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs).

## Supported changes

All additional category types reviewed by the user are included. The current
contract has 48 operation kinds; family choices use the nine existing API types.

| Category | Structured changes |
| --- | --- |
| Family | Biological, adoptive, step and foster parenthood; marriage, pilegesh, forbidden-with-gentile, banned-incest and betrothal unions; their roles, order, dates and source citations |
| Person | Display/MAIN name, additional names and nicknames, human/divine name giver, sex, birth/death dates, death cause, birth/death/activity places — each fact either a linked place entity or a free-text alternative, with several activity places allowed |
| Roles | Prophet and king roles, reign dates and nation |
| Places | Modern identification, paired coordinates, alternative identifications |
| Events | Locations and date ranges |
| Wars | Sides, person participants, nation participants |
| Nations | Source nations, territories and their date periods |
| Sayings | Date, location, human/nation/divine speaker, person/nation audience |
| Prophecies | Prophet, person/nation recipients, good/adverse classification |
| Animals | Kind and purity using the schema's enums |
| Plants / astronomy | Creation day |
| Books | Match to an existing canonical biblical book |
| Entry identity | Existing entry title, entry/entity links, complete alias target sets and disambiguation labels |
| Sources | Entity/verse/segment links; scripture/commentary or bibliographic references attached to existing entities, entries or structured facts |
| Article links | Primary chapter, verse coverage, dedication assignments with UTC expiry, and existing moed links |
| Assets | Existing 3D asset key, format and label; no upload or access-policy change |
| New entries | Empty entry and linked subtype for all 13 creatable entity types |
| Place profiles | One new empty place entry or an existing place, exact scripture word occurrences, and an optional sourced identification |

No operation edits article or saying prose. Hebrew dates use the existing
uniform month numbering, with zero for unknown components and the death-date
`-1` sentinel for not yet deceased. Forms expose year/month/day controls.
Existing prefixed record identifiers are accepted alongside UUIDs; discussion
and worker-job IDs retain strict UUID validation.

Each record operation whitelists its table, fields, enums and reference types.
References must exist when preparing and merging a proposal. Unique collisions
fail the transaction rather than update a different, unreviewed row. Deletions
refuse implicit cascades: dependent facts and source attachments require explicit
removal operations, applied before their parent. Roles and war sides retain their
owner when edited. Competing facts can share an alternative-group identifier and
carry separate evidence. Moving one source preserves other citations sharing its
old source group.

## Place profiles and Tanah word links

A place profile is one reviewable operation for one place. The Changes tab
highlights the exact pointed word or phrase in the full canonical Pasuk.
The merge writes the same curated occurrence rows used by the existing Moses
and Jerusalem entries. Separate occurrences in the same Pasuk keep separate
rows. An existing profile adds missing facts, and a new profile creates the
empty entry, its place entity, and its links in one transaction after approval.

In Changes, doradsoft can select whole changes or individual proposed place
links and individual property values to dismiss. Existing values revert to the
reviewed base. Reviewers can select individual alias targets and article links,
including a single exact Pasuk reference. The draft editor marks required or
incompatible values that need a replacement. The proposal stays open until an
editor supplies those replacements or the reviewer dismisses the remaining change.
The held sequence cannot be approved, merged or applied by an agent. Saving a
dismissal records the selected parts and the previous revision. An open remainder
follows the ordinary review policy for its new revision. When no changes remain,
the proposal closes.
Explicitly reopening restores the last active sequence for a fresh review.

Scripture links open the cited Perek and Pasuk. A citation opens the
commentary when the cited passage has a published note. If the note is
unavailable, reviewers can still open the scripture location.

The agent can page through canonical Perakim to discover names, then search
spellings throughout the Tanah. Bundle v16 tells the agent to check what each
matched span names in its Pasuk and read nearby Pesukim when needed. When
proposing or reviewing spans, include geographic uses of the same place and
skip uses referring to a people, tribe, inhabitants, a polity acting as a
group, or a person. For example, מצרים names the land in שמות יב מא and the
Egyptians in שמות יד ל. Agents note unresolved or excluded matches in the PR.
They can use ordinal ranges to reference Tanah-wide search pages that the
server can replay. They can work through a large discovery issue in batches and
keep one PR per place. Place PR merges leave the linked issue open by default.

Coordinate claims carry separate identification and coordinate citations.
Choose the consensus basis for an agreed identification, or the commentary
basis when a named ancient source identifies the place with a reliably mapped
site. Leave coordinates empty when either step is unresolved. Both citations
must be part of the reviewed PR evidence before merge.

API v7 adds the place profile operation with an identity adapter for v6
sequences, so the upgrade preserves prior reviews. A content merge that
changes an overlapping word link or resolves a proposed new address refreshes
the comparison and requires fresh review. Bundle v15 exposes the scripture
reads and place profile vocabulary over the existing worker protocol.

API v8 also represents article coverage verification without changing links.
The v7-to-v8 identity adapter preserves existing reviewed operations and
approvals. The released agent bundle is v17.

## Queue by changed object

Use the changed-object filter on the PR list to find one article, entry,
entity, or proposed address. The selected object stays in the URL. The list
uses the existing numbered cursor and counts together with an indexed object
lookup. Article link destinations are references, so a proposal that links to an
entry from article prose is grouped under the article. A new entry uses its
proposed address until it exists.

New proposals have one main object. An object can have one open PR. Existing
open PRs remain readable after the queue index is built. If multiple older PRs
target the same object, the queue shows them and asks the editor to resolve
them before new work can be appended.

The authenticated server function **getOpenContributionForSubject** accepts
an object key such as { kind: "article", id: "42" }. It returns the open PR's
ID, number, title, and version, with an indicator if additional older PRs
exist. It returns null when the object is free.

**appendContributionForSubject** accepts subject, changes, optional evidence,
and an optional note. It adds compatible work to the existing PR in one
transaction, records the contributor in the timeline, and asks for review of
the new revision. A repeated change can return unchanged. Conflicts identify
the open PR and leave it intact. Registered and legacy agents use this path
when they generate another proposal for the same object. Work that needs an
incompatible merge executor can wait until the open PR is closed or merged.
A reused PR appears under each contributing issue. Reviewers can see each
close-on-merge choice on the PR and in its revision history. Links in the
editor open in a new tab to preserve drafts. Linking an issue to work already
in the PR retains the current review. Changing a closure choice creates a new
review revision. If a domain rebase moves a proposal onto an occupied object,
the proposal records a repairable conflict while other PR comparisons refresh.

The first production release briefly holds the contribution workspace and
agent jobs while the previous admin task drains. Verify the running admin
image matches the release digest and the preceding tasks have stopped. Then
call the authenticated **activateContributionSubjectIndex** server function
with `{ confirm: "old-admin-drained" }` under the existing general admin
service identity. It backfills missing and outdated projections and activates
the queue only after that succeeds. The generation and affectedness indexes
commit together with the `queue-v2` marker. Retrying activation leaves live
jobs intact. Verify that the contribution list loads and that queued work
resumes. The public site, API and other admin sections remain available.

If API deployment reaches the migration hook during this hold, the hook
checks again every 30 seconds for up to ten minutes. Only an authenticated
response identifying pending queue activation causes a retry. If the wait
expires, complete activation and rerun the failed API deployment step.
A storage or authentication error still fails the hook immediately.

To roll back, restore the previous admin image and verify that it is the
only writer. Preserve the contribution records, review history, projection
tables and `queue-v1` marker. Clear only the reserved activation row (empty
subject kind, subject ID `queue-v2`) before deploying forward. Repeat the
drain and activation so work from the older version is included.

## Links from article prose to Tanahpedia

A PR proposes one or more links for one article. A place creation PR remains
separate. Once that entry exists, an article PR can link to it. Separate
suggestions for the same article can add compatible passages to its open PR.
Existing older duplicates still rebase against the latest HTML and require
fresh review for changes. A competing destination at an already linked
occurrence requires repair. The reviewer sees the wording in context
with links to the published article and each destination, and can dismiss
individual references or select a different occurrence. On merge, the proposal
wraps each selected passage in a normal link to the current Tanahpedia entry on
תנך.co.il. The link is saved in the article HTML, so it is visible in the regular
editor, website, and app and survives subsequent edits that retain it. The merge
preserves the rest of the HTML and updates search and reading metrics in the
same transaction. Automatic article decorations continue to follow their
existing article revision rules.

When article HTML changes under an open PR, unchanged occurrences can relocate
automatically if their surrounding text still identifies exactly one match.
The moved proposal requires fresh review. Deleted, ambiguous, or overlapping
references pause the merge and keep the existing proposal available for editing
or dismissal. Scripts and cross-element spans are excluded from the picker.
The regular article editor detects if a merge changed its loaded article and
keeps unsaved edits in the open tab while the latest version is opened separately.

A local or AWS agent reads the article, requests exact passage matches and
matching entry names or aliases, and can propose only verified occurrence and
destination pairs. The reviewer decides when a name genuinely denotes the
proposed entry. Unresolved names can be left for manual selection. The additive
API v9 operation ships with the v18 agent bundle. The v8-to-v9 identity adapter
preserves existing reviews. The article write uses the current schema.

## Article links

Article links use the ordinary home PR queue, evidence, visual diff and owner
review gate. One PR groups commands for one article; unrelated targets use
separate PRs. Add/remove intents retain unrelated links when the current base
refreshes. The composer previews one selected article without loading its prose.
The queue's deterministic discovery form reuses the existing citation matcher;
repeated discovery opens its existing PR. Local agents can read complete source
text through the paged `article_text` tool and propose the same operation kind.

Existing proposals retain immutable original rows, review decisions, generator
metadata and evidence in their import audit. Active proposals require ordinary
owner review; historical applied/rejected proposals remain historical. Invalid
or unsupported sequences become gray PRs with raw recovery in the same record.
Technical origin metadata stays out of the generated description and quote.
Structured article evidence binds exact UTF-16 spans and source hashes; a content
refresh relocates only an unambiguous surviving quote. Structured evidence links
to the published article at its current chapter. The saved passage remains
visible in the admin. Editing its quote manually clears the previous structured
anchor while retaining the original audit.

The legacy write fence uses an in-place rename of physical `status` to
`legacy_status`, followed by a virtual compatibility `status` that masks approved
rows as stale. The rename waits for earlier legacy transactions before retiring
the old apply path; interrupted initialization resumes the missing virtual column.
Original status remains available for audit. Retain this fence on rollback:
old legacy approval/apply writes fail closed. Ordinary article editing and public
URLs remain available. The migration needs `ALTER`, with no trigger/SUPER grant.

Article merges record durable intent before their guarded API call and finish
dedication changes with the local merged marker. An interrupted response can
resume without repeating satisfied writes; typed repair captures the actual
current state and requires review under normal content rules. Deploy the additive
API coverage precondition before API5 admin merges; old API callers remain valid.

Alias changes review the complete destination set, including labels. These
operations can explicitly change public alias routing after approval and merge;
they cannot rename an existing alias in place or replace a canonical entry URL.
The feature deployment itself preserves existing public and crawled URLs.

## Configuration and operation

The queues are `/issues` and `/pull-requests` in the existing authenticated admin.
The four assignee kinds remain available even when a model is not configured.
Assigning an enabled agent queues durable work: an issue assignment implements
the issue as reviewable PRs; a PR assignment reads its current state and resolves
feedback in that same PR. Human comments, requests for changes, authored edits
and reopening automatically queue another pass. Agent responses do not trigger
themselves. Missing model configuration, disabled agents or insufficient evidence
remain visible as needing input; they do not discard the discussion.

An active assigned pass blocks merging until it finishes or the PR is unassigned.
Assignment and response-only passes preserve approval. A pass that changes the
proposal creates a model-authored revision and requires owner review. Original
comments stay immutable; responses reference their exact comment IDs and record
whether they were addressed or need input. Existing linked proposals are visible
to issue agents so completed work can be acknowledged without duplicate PRs.
Model-facing target records label existing values as `current`; proposed changes
use `after`. The prompt explains each available operation and illustrates a title
replacement. A creation at an occupied canonical address fails validation before
any proposal is saved; an already pending creation follows the content-rebase
conversion described below.

Server-only environment variables:

| Variable | Purpose |
| --- | --- |
| `BEDROCK_MODEL_ID` | Enables AWS generation using Bedrock Converse |
| `BEDROCK_REGION` | Bedrock region, falling back to `AWS_REGION` and then `us-east-1` |
| `TANAHPEDIA_DORADSOFT_SUB` | Binds the reviewer to an immutable verified Cognito subject when the Cognito username differs from `doradsoft` |
| `TANAHPEDIA_DEV_ACTOR` | Optional local QA identity; honored only with non-production `SKIP_AUTH=true` |

Bedrock uses the AWS SDK's normal server credential chain and requires
`bedrock:InvokeModel` for the configured model. No IAM grants are created by the
feature. Local inference runs on the workstation, through an outbound worker;
the deployed admin does not connect to workstation localhost. No hosted OpenAI
fallback is used for issue generation.

Run Ollama with `qwen3:8b`, sign into the existing AWS SSO profile, then run
`node devops/contribution-worker.mjs --watch`. The worker defaults to the
production admin and `AdministratorAccess-250598594267`. Use `--once` for one
job, `--issue <UUID>` to select an issue, or `--origin http://localhost:3102 --dev`
for an explicitly local preview. `--ollama` selects the local inference endpoint;
`--model` supplies the legacy generation fallback. Assignment-driven runs use
their registered model, which is changed on the Agents page. The user requested automatic startup at Windows
sign-in; its launcher lives outside the repository so archiving this worktree
does not remove it.

Assignment saves the queue request in the same transaction as the discussion
change. An explicit rerun remains available for recovery. Local workers claim
one issue or PR using a three-minute hashed lease, run inference under the
existing two-minute deadline, and submit output for server validation. AWS
assignments use the same protocol through a serial background runtime. A changed
discussion, assignment, agent configuration, API contract or read catalogue
rejects stale output. PR creation or revision, per-comment responses and the
completion receipt commit together; an identical replay returns that receipt.
Runtime v5 introduced Ollama's native read functions and assistant/tool messages;
the current runtime v8 retains that transport. Once research ends, one separate request receives the
complete constrained result schema. This avoids losing schema constraints in
Ollama's native function-parameter representation. Both phases share the existing
120-second execution deadline, 16K context and 4,096-token output limit; reads
still pass through the same server lease, identity and receipt validation.
Native turns reuse model residency and prefix cache during one job. Their memory
idle TTL is bounded by the remaining original deadline at dispatch; Ollama starts
that TTL after responding, so it is a crash fallback, not an absolute expiry.
After completion/failure acknowledgement, the worker sends an empty unload
request for the configured model, using the existing 30-second I/O bound and an
independent cleanup signal. A release warning preserves the primary outcome;
the acknowledgement confirms a request, not immediate physical memory release.
Legacy protocol 1 still unloads after each response. The change avoids measured
repeated model loading/prefill without extending inference or adding retries.
Every native read batch still executes against the server and retains its real
receipts/history. A whole batch repeating the latest identical arguments, data
and schema moves directly to the single final generation. Before another research
request, 45 seconds or less remaining also selects that final phase. This is a
soft reserve within the original deadline; it neither cancels nor extends an
in-flight request. Changed data or schema remains new information.
Runtime v7 also budgets the next research turn using Ollama's full
`prompt_eval_count`, including cached tokens, plus a conservative UTF-8 byte
estimate of newly appended messages and chat framing. It reserves the existing
4,096-token output allowance and selects the final phase before another research
request would consume that reserve. This estimate is not a tokenizer; Ollama's
strict context/output checks still apply. Final generation keeps all source
pages, human feedback and read results, and omits the native tool declarations.
Cumulative `records` arrays omit exact repeats of their latest previously
supplied value, including initial `currentRecords`; changed values are supplied
again. The original server receipts, schema validation and freshness checks
remain unchanged. Missing evidence still requires clarification.
The native system prompt includes only operation guides permitted by the
server's finite result-kind constraints. Other declared operation guides are
omitted; general instructions and the complete read-tool declarations remain.
Human text and model hints cannot select this scope. A trusted read that changes
the result contract refreshes the guide before the next inference, and changed
system text also consumes the context reserve. Open, referenced or unknown
contracts retain the full guide. Final JSON requests omit optional indentation
and keep generated prose concise while preserving exact human quotations.
Source totals guide read planning: a short article can use one complete page
within the declared tool limits; unread text cannot be claimed as reviewed.
The local grammar cannot enforce JSON Schema `uniqueItems`; the server still
validates the complete result. For API v5 article-link proposals only, the worker
compacts exact repetitions of idempotent commands on independent relationship
fields and same-action set additions/removals. API v5 primary-perek, coverage,
moed and dedication commands write separate fields. Exact repeated coordinates
or moed IDs inside a command are removed, keeping the first value and its
position. These sets compare independently of item order. A different action/value on the same
field retains its order, including add/remove/add and replace A/B/A. Unknown
commands reset this optimization. Other operation kinds and
other API versions retain their sequence. It never compacts human
text or evidence; invalid output remains subject to the server's normal checks.
A disconnected worker can be replaced after lease expiry, with three automatic
claim attempts per request. An editor can explicitly retry or cancel by closing,
editing or reassigning the issue. Background job refreshes preserve unsaved drafts.

The worker reads the existing service client's credentials in memory through
AWS SSO and requests only `admin-api/contributions`. It retains a short-lived
access token and never copies the service secret to disk. This scope only grants
claim, bundle/context reads, complete and fail endpoints; ordinary `admin-api/service` tokens and
browser cookies cannot authenticate them. Worker tokens cannot review, merge or
use the general admin API. Logs omit evidence, prompts, tokens and lease secrets.
Malformed JSON from a model, context, worker endpoint or token response produces
a fixed diagnostic, without a parser snippet or retained raw error cause.
Expired SSO requires another AWS sign-in; queued issues remain saved meanwhile.
The user chose to keep reusing AWS SSO rather than maintain a separate worker
credential; refreshing that existing session lets the watch worker resume.
Watch mode resumes after transport outages under the existing abortable poll
interval; one-shot failures remain observable. The Windows launcher additionally
restarts an exited process and keeps the model service bound to loopback.

`devops/contribution-config.mjs --reviewer-sub <verified-sub> --receipt <private-file>`
plans the configuration. Add `--apply` to append the scope to the existing
Cognito resource/client and bind the reviewer in a cloned admin task definition.
It verifies account, pool, enabled subject and stable service, preserves all
current writable settings, refuses unknown AWS fields and saves a private
rollback receipt, including the running image digest, before writes. No additional
Cognito client or IAM grant is created. The CloudFormation files document the
settings and are not applied as a replacement stack.

The local smoke used Ollama 0.40.16 with `qwen3:4b` on CPU: an issue produced a
metadata-only PERSON entry proposal with its supplied evidence, a visual diff,
and a disabled merge button pending owner review. The entry was not applied. A second real workstation smoke produced the new
PERSON birth-date operation under API v2; it retained model authorship, the supplied
synthetic evidence and the owner review gate, and was closed without applying it.
Smaller models can choose an incorrect relationship even with valid JSON;
structured output constrains the operation protocol, while source correctness
still requires human review. Unknown IDs and invented source citations are rejected.
An additional real v4 title-edit check exposed a `qwen3:4b` limitation: it selected
the right operation but copied the current title despite describing the requested
replacement. The server rejected this unchanged proposal, and the synthetic issue
and earlier incorrect creation proposal were closed without applying content.
Structured output does not guarantee that a small model follows the requested
edit; an editor can retry with another local model or create the PR manually.
The final workstation check restored missing bundled CUDA libraries and detected
the RTX 4070 Laptop GPU without changing its driver. `qwen3:8b` then produced the
correct v4 title edit on the same issue: approximately 7.5 seconds of inference,
with the unchanged 120-second deadline and 16K context. The visual diff showed
the requested replacement, model authorship and the mandatory owner review.
That synthetic PR and issue were closed without applying content. The worker now
defaults to this tested 8B model. `LOCAL_LLM_MODEL` sets the default for new local
registrations; existing registered model choices survive CD and are edited in admin.
The current worker reuses model residency during one job and requests unloading
after its completion/failure acknowledgement, returning memory between jobs.
Legacy protocol 1 retains its per-response unload behavior.

## Agent versions and context

`/contribution-agents` registers named configurations on the existing local or AWS
runtime. Registration does not install executable packages. The provider, model
and enabled setting are persisted independently from the released instructions
and tool declarations. Default local/AWS configurations preserve the four
existing assignment choices. Configuration changes use optimistic versions;
editing a stale management screen cannot overwrite a concurrent update.

Each release builds an immutable, content-hashed instruction/tool bundle with its
own monotonically increasing version, separate from the contribution API version.
CD refreshes registered agents; registration and the admin update action select
the latest known bundle. Provider/model choices survive that refresh. Historical
bundles remain available for audit, and every queued run records its agent
configuration version and bundle hash. An older process cannot downgrade a newer
registration. Reusing one release version for different bundle content fails
closed; instruction or tool changes require a new bundle version.

Dynamic context is refreshed for each run rather than baked into that bundle.
The initial context includes the current issue/PR, evidence, operation sequence,
review and API/comparison state, linked issues and the related proposal index.
An agent can read a connected issue's opening report, evidence and discussion
by selecting its issue ID. Read tools provide explicit pages of complete
discussion, immutable history, related PRs and catalogue searches, plus exact
current records. Pages expose totals and continuation cursors. The model can
retrieve relevant dynamic context within the existing inference deadline and
context window.
Completion rechecks context fingerprints and tool-read records so concurrent
changes cannot silently apply a stale result. The final transaction locks the
relevant issues and related proposals before validating that context, retaining
those locks through completion. Merging a linked PR uses the same issue-first
order. Compatibility filtering runs before candidate pagination, so older
incompatible work cannot hide a supported assignment later in the queue.

Updating a configuration or bundle replaces incompatible pending work without
changing the proposal's review revision. During a rolling deployment, a server
only claims and executes bundles/API versions it implements exactly; older
servers leave newer work intact. Protocol-1 issue generation remains available
only for legacy task records. It cannot claim assignment-driven protocol-2 jobs.
For the initial protocol-2 rollout, pause existing workstation workers before
deploying admin: pre-feature servers do not recognize the new job envelope.
Wait until the old admin tasks have drained, then upgrade and resume the worker
and verify a fresh assignment and comment pass. Retain the previous worker file.

## API evolution

The merge operation contract is currently version 5, independently of package or
release versions. Versions 1 through 4 are retained in migration history. `convertApiVersion`
and its asynchronous counterpart compose explicit directed adapters through
intermediate versions. Register reverse adapters when a reverse route is needed;
no reverse transformation is inferred. Retain historical adapters for PRs that
skip releases. An adapter may drop obsolete fields or operations. The converter
does not contain approval logic.

The v1-to-v2 adapter captures MAIN-name preconditions for old person-renaming
operations under the same entity/person/name lock order as preparation and
merging. It preserves the original sequence, revision and approval. This is an
automatic API upgrade under the user's explicit policy, including its broader
name-write effect. Contextual adapters can perform authoritative lookups inside
the migration transaction; storage failures abort the CD pass rather than mark
individual PRs incompatible.

If the boot migration encounters a transient storage failure, ordinary production
requests (including health checks) re-enter its startup guard. An in-flight or
successful pass remains shared, and the comparison-recovery worker starts after
the migration succeeds; a temporary database outage does not require redeploying.

The v2-to-v3 adapter captures the structured target fact for source attachments.
Its fields and human reference labels appear in the changes view. A merge checks
that fact again before writing. Free-text evidence in the Description remains
unchanged. As with every API adapter, this automatic contract upgrade preserves
approval.

The v3-to-v4 adapter adds existing-entry title operations without changing saved
sequences or approvals. Resolving a creation to an existing entry belongs to the
content-rebase path, which creates a new revision and requires renewed review.

The explicit v4-to-v5 identity adapter adds article-link operations while keeping
existing sequences and approvals intact. Agent instructions/tools advance
independently to bundle v10; the worker protocol remains v2.

Bundle v5 closes the `search`/`record` kind vocabulary against the same pure registry
used by server dispatch: 28 reference families and 46 `target:<operationKind>` names.
This fixes an observed unsupported `source` lookup without broadening read authority.
Chapter lookup uses `perek`; verses remain integer coordinates within a chapter.
Exact `currentRecords` and supplied referenced IDs already count as completed reads,
so agents reuse them and fetch only missing records or paged article text. API v5,
the native worker transport and its existing execution deadline are unchanged.

Bundle v6 uses the shared scripture catalogue to resolve Hebrew and legacy Arabic
chapter references deterministically. Search and exact reads return the same plain
Hebrew labels, including split-book letters. Full verse references are checked
against known verse bounds; ambiguous book parts remain separate results. Book-only
and free-text searches retain pagination. Exact reference validation locks only the
chapter, book and additional-letter rows, without unrelated calendar joins.

Bundle v7 adds deterministic citation candidates to `article_text`, using the
existing discovery matcher over the same complete plaintext. Returned coordinates
are integers with exact source quotes, absolute UTF-16 spans and source hashes;
ambiguous citations remain held. Candidates overlap the requested text window,
including references crossing its boundary, and have independent bounded
`citationCursor`/`citationLimit` pagination with explicit total/nextCursor. Both
resolved and identifiable held chapter dependencies join the current read receipts,
so changed bounds or book parts invalidate completion. These candidates guide
literal reference handling without removing reviewed semantic-link proposals.

Bundle v8 clarifies exact quotation intent: human-requested verbatim text is
copied without translation, paraphrase, spelling corrections or Unicode/whitespace
normalization, while unrequested fields are retained. Runtime, read tools and
operation schemas are unchanged from v7.

Bundle v9 retains exact quotation handling and tells agents to finalize from the
verified context when research repeats unchanged information or the transport
reserves the remaining time for its final answer. Missing evidence still yields
clarification. This does not extend the existing execution deadline or change the
read tools, typed operations or approval rules.

Bundle v10 enforces the current agent policy on the server and in the decoder:
new verse-article coverage additions/replacements require explicit, resolved literal
citations from that exact article. Ranges expand deterministically; chapter constants
and chapter-specific verse lists preserve coordinate pairs without a large repeated
schema. Meaning-only links are deferred until explicit citations are exhausted;
there is no semantic fallback. This applies to modern workers, retained issue
generation and retained discovery models. Source hashes and chapter fingerprints
are rechecked under current locks before any proposal/revision/checkpoint writes.
Existing canonical links and the current PR's prior sequence can be retained;
removal/clear and other link metadata keep their normal validation, and human
manual proposals remain independent. Retained discovery advances to linking-v3
and retained issue generation to tanahpedia-issues-v4; historical proposals and
heuristic-v1 checkpoints are preserved.

Agent bundle v19 and the retained issue prompt tanahpedia-issues-v5 group
compatible operations by the object they change. A proposed article link changes
the article, for example, and the entry it links to remains a reference. Separate
drafts for the same object can join one proposal during a single generation batch
when all selected changes are compatible.

For clear human requests to append/replace an exact quotation in a named title or
description, v10 derives an exact field constraint from pending human comments.
Both the decoder and final transaction enforce the original bytes, and a false
addressed response is rejected before a revision is saved. Constrained agent
fields preserve whitespace/Unicode while retaining existing size/nonblank checks.
An addressed response to a recognized exact-copy request uses one fixed Hebrew
acknowledgement, enforced by the decoder, parser and final transaction. The model
cannot paraphrase the quotation in that acknowledgement; needs-input responses
and unrelated comments retain their ordinary text. Existing audit text is never rewritten.
Unclear, conflicting, negative or critical quotations stay outside this narrow
mechanism; evidence and model-authored text cannot grant edit authority. Manual
human editing is unchanged. The v10 release retained API v5, protocol v2 and runtime v5.

The current bundle v13 and worker runtime v8 retain API v5, protocol v2, literal
article-link grounding and exact-copy enforcement. They supply fixed, typed feedback
for invalid arguments in the current read call, after the normal identity, lease
and context checks. A rejected read supplies no receipt, records or result schema.
Local and AWS agents can correct those arguments within the original execution
deadline; authentication, stale-context, replay and storage failures remain fatal.

Status questions use an unchanged response rather than a replacement draft.
Current `item.reviewStatus` distinguishes required doradsoft approval, requested
changes, approval and the owner's review exemption; satisfying review alone does
not prove every merge gate. The local transport retains real tool calls, source
results and human feedback, but excludes unverified intermediate model prose and
thinking from subsequent research and final generation. `READS_COMPLETE` ends
research and grants no merge authority.

Clear, unconditional preservation commands in pending human feedback constrain
the named title, description, evidence or operation sequence in both the decoder
and final locked transaction. Text remains byte-exact, and locked evidence does
not receive automatic source additions. The finite Hebrew/English parser leaves
quoted examples, competing edits and unclear conditions for clarification rather
than guessing intent. Omitted draft fields retain current values; identical drafts
create no revision or review invalidation. Canonical before-value and structured
source refreshes still follow the normal content-rebase rules.

For generated article-link PRs and agent revisions, resolved citations from the
job's actual source reads also become structured PR evidence. The server checks
the current source hash, exact UTF-16 span and chapter identity/bounds, includes only citations supporting
proposed verse links, and preserves existing evidence and editor notes. Existing
spans refresh before deduplication and source-limit checks, so repeated pages or
revisions do not duplicate a citation. No model-written quotation is
accepted through this path. Supplementing evidence requires a revised draft;
an unchanged response cannot claim that a requested edit was applied. Older
receipts without citation spans remain readable. The normal 30-source limit
fails explicitly rather than silently removing existing sources.

Every successful public API CD calls `/api/contributions/migrate`. A separate
production admin boot pass handles the other deployment order, because these
typed domain merge operations run in the admin service's transaction. Breaking
changes to that operation contract must bump `CONTRIBUTION_API_VERSION` and ship
the corresponding adapters in the same release. The reusable converter is
independent of issues, PRs and storage.

The deployment endpoint accepts only a signed GitHub OIDC token for this
repository's `cd-aws.yml` on master, with a dedicated audience and immutable
repository ID. It does not accept browser sessions or ordinary service tokens.
The [GitHub OIDC claims](https://docs.github.com/en/actions/reference/security/oidc)
provide these deployment identity restrictions without a new stored secret or IAM grant.

Opening or merging a PR also upgrades a legacy sequence saved by an old admin
process after a deployment scan. Merge commits compatibility and comparison checks first;
even a refused merge leaves a failed conversion gray and recoverable. It retains
the existing approval. The subsequent content transaction checks the version
again, so a concurrent authored edit or review still requires a reload.
Content merges encountered while a PR is gray retain a deferred comparison marker
without touching its raw sequence or approval. After API recovery, the comparison
is refreshed separately: intervening content changes require owner review, while
an unchanged comparison retains approval. Storage failures retain the marker for
retry. This keeps API conversion and content review as distinct policies.

The keyset scan visits all open PRs rather than the UI's initial result limit.
Each PR migrates in its own locked transaction. Successful conversions update
the active sequence without changing its revision or approval events. The input
sequence and adapter path are retained. A conversion/validation failure leaves
the PR open and gray with **couldn't migrate to latest API**, blocks merging,
hides the visual diff, and displays the plain original sequence. Other PRs still
migrate. Infrastructure failures fail the CD hook so it can be rerun.

A later adapter can recover a gray PR automatically with its approval intact.
The status distinguishes a browser tab with an older contract, an unsuccessful
version conversion, and a sequence that fails validation within the current
contract. Conversion and validation failures show the saved reason. A stale tab
offers a reload so it can use the current application.

Editors can repair the raw sequence in the same PR. Current-version validation
failures also offer the visual editor when all proposed operations load in that
editor. Manual repair refreshes base values and labels from the database and
creates an authored revision under the usual review rules. The previous failed
sequence remains in history.
If all obsolete operations are removed by a successful migration, merging is an
explicit no-op that retains the audit record.

Other options considered: retain version-specific executors until every old PR
finishes (larger permanent support surface); store high-level intentions and
compile an operation sequence at merge time (less exact review predictability);
or convert lazily on read/merge (leaves dormant PR failures undiscovered until
used). Deployment-time upgrades with explicit adapters provide an early audit
and a recoverable raw sequence, as requested.

## Refresh after content merges

Every content merge durably queues a scan of pending PR sequences in the same
transaction. The scan visits all open PRs, refreshing affected before-states,
reference labels, MAIN-name preconditions and structured cited facts. The refresh
retains the proposed edits and picks up current values for unedited or dismissed
fields and alias members. Free-text evidence remains unchanged. Equal operations become
explicit no-ops and are not written again. Editing an existing proposal retains
these satisfied updates and deletions while rechecking current targets and
references, so evidence or remaining changes can still be edited. New proposals
continue to reject unchanged operations. Incompatible API sequences retain
their untouched raw sequence for the API migration path.

A changed comparison creates a new revision authored by the system and requires
fresh doradsoft review, including an originally owner-authored proposal. Its
previous exact proposal remains on the refresh event. An owner-authored edit can
then use the normal author exemption; an owner approval applies to the refreshed
revision. An unchanged comparison creates no extra revision. API migrations
remain distinct and preserve approval, as explicitly requested by the user.

If a target can no longer be refreshed, the proposal and prior sequence remain
available with an explanation and merging is blocked until an authored repair.
A storage interruption retains the committed merge's pending marker. Startup
and a server worker replay pending refreshes; equal comparisons prevent duplicate
revisions. The normal post-merge path drains immediately, with a 30-second
background pass for interrupted work. A refresh failure never reports an already
committed content merge as rolled back.

Entry and alias operations share the public address space. When another merge
makes a pending creation's name resolve to an existing entry, refresh rewrites it
as edits of that entry's title and compatible entity display name. Its canonical
address, alias destinations and article prose stay intact. Authoritative before
values replace the creation base, and the changed sequence requires fresh
doradsoft review. Ambiguous aliases or multiple/incompatible entity targets
remain blocked for manual repair. Any entry/alias merge refreshes pending address
proposals even when they reference different record IDs. Initial creations still
reject occupied alias addresses; an explicitly reviewed alias removal plus a
replacement creation can be applied atomically.

Existing-entry title edits append the normal immutable APPLIED revision, so an
older prose-editor save conflicts instead of reverting the reviewed title. The
server preserves the current body and canonical address exactly, including null,
empty and legacy values. Resolution locks the entry before its entity, matching
the merge path; a native concurrent-write regression checks that order.

## Deployment and rollback

`tanahpedia_contribution_upgrade.sql` adds the contribution table, two queue
indexes, an agent registry and immutable instruction/tool bundle storage.
It is idempotent and leaves all existing content, schema, and public URLs intact.
The admin also safely ensures its owned tables outside application transactions,
matching the existing proposal queue pattern. Issue/PR state and domain changes
commit atomically on merge. Evidence and reviewed before/after values are retained.

Roll back the admin image to disable the new screens while retaining these tables;
do not drop review history. A content merge is corrected using a new reviewed
inverse change based on the current state, rather than rewriting its audit record.
Rolling back across a contract change requires an explicit reverse adapter;
otherwise the older runtime fails closed and shows the raw sequence until the
upgrade/recovery path is restored. Existing public routes are preserved by the
deployment; later reviewed alias or new-entry operations have the effects shown
in their domain diffs.

For a rollback between version-aware agent releases, stop the newer workstation
worker and restore its previous executable before starting it again. Retain
registry, bundles and queued jobs. Version-aware servers skip unsupported bundles
instead of downgrading registrations or executing newer work; restore the matching
admin/worker release to resume it. Rolling back to the pre-feature admin
`0.1.195` requires keeping contribution automation and workstation workers paused
until protocol 2 is restored: that older image lacks these task gates. Do not
resume old generation or merge agent-assigned proposals on that image while new
jobs remain pending. Existing public content remains available during this pause.
This release creates no new IAM grants, Cognito clients or public content routes.

For configuration rollback, first re-read the healthy current task definition and
Cognito client/resource settings. Restore only the settings changed by this
configuration operation, using its private receipt and a fresh task-definition
clone that preserves the current image references and runtime settings. The saved
running image digest records provenance; a configuration rollback does not restore
older application bytes. A binary rollback uses the normal reviewed release path
and the protocol compatibility checks above. Stop the local worker before removing
its scope. Preserve the original general admin service scope and client settings.

Validation tasks: `bun run test:unit`, `bun run coverage:unit`,
`bun run coverage:contributions:mysql`, `bun run lint`, and `bun run build` in
`web/admin`. The MySQL suite creates and removes its own random loopback-only
database from the canonical repository schema; it never edits the local corpus.
Unit and native MySQL coverage use the same V8 provider and source coordinates,
and both are required in the published admin report. Browser coverage confirms
hits on that combined universe without adding instrumenter-specific coordinates.
Coverage targets remain unchanged.

Local browser validation uses the task-specific `tanah_e2e_4243` fixture database.
The shared `tanah_test` corpus no longer contained its required article/author
fixtures despite a previously successful population. Keeping this task's fixture
separate removes shared-database interference. Coverage and browser report
directories are excluded from Vite's watch
set: writing generated HTML must not reload an editor. The deployment-tool suite
uses four test processes to avoid Windows child-process contention; its original
process deadlines remain unchanged.

/**
 * The LLM/heuristic article-linking pipeline (#3103): generation produces
 * evidence-backed DRAFT proposals only — never a relationship write, never
 * coverage verification, never content edits, never SQL from the model.
 * Persisted suggestions are grouped into ordinary contribution PRs in the
 * proposal/checkpoint transaction. Review and merge use that PR's doradsoft
 * gate, guarded API executor and durable recovery intent. Legacy rows retain
 * their original model/reviewer audit; they no longer own an apply workflow.
 *
 * Server-only implementation module — the public server-fn wrappers that
 * client routes may import live in ./article-link-proposals.
 */
import { createHash, randomUUID } from "node:crypto";
import type mysql from "mysql2/promise";
import {
	cataloguePasukLabel,
	cataloguePerekById,
	cataloguePerekLabel,
	type TargetCatalogue,
} from "~/lib/article-linking/catalogue";
import { extractCitations } from "~/lib/article-linking/citations";
import { buildHeuristicDrafts } from "~/lib/article-linking/heuristic";
import { extractPlainText } from "~/lib/article-linking/html-text";
import {
	buildArticleLinkSystemPrompt,
	buildArticleLinkUserMessage,
	HEURISTIC_GENERATOR_ID,
	HEURISTIC_PROMPT_VERSION,
	LINK_PROMPT_VERSION,
} from "~/lib/article-linking/prompt";
import type {
	ArticleGenerationOutcome,
	ArticleLinkSnapshot,
	DraftProposal,
	PasukCoordinate,
} from "~/lib/article-linking/types";
import {
	type RawModelOutput,
	validateModelOutput,
} from "~/lib/article-linking/validate";
import { canonicalJson } from "~/lib/canonical-json";
import {
	type ArticleLiteralGrounding,
	assertLiteralArticleCoverage,
	expandLiteralCitationCoordinates,
} from "~/lib/tanahpedia/contribution-article-grounding";
import {
	type ArticleLinkChangeInput,
	validateArticleLinkChange,
} from "~/lib/tanahpedia/contribution-article-links";
import {
	type ArticleReviewSource,
	articleReviewToken,
} from "./article-review-token.server";
import { isCoveringSourceSchemaMissing } from "./covering-sources";
import { execute, query, queryOne, transaction, txExecute } from "./db";
import { callOpenAiJson, llmConfigured } from "./llm-json";
import { assertCurrentAgentArticleGrounding } from "./tanahpedia/contribution-article-grounding.server";
import {
	articleLinkContributionIds,
	ensureArticleLinkPromotionSchema,
	promoteLegacyArticleLinkProposals,
} from "./tanahpedia/contribution-article-import.server";
import { articleSourceHash } from "./tanahpedia/contribution-article-links.server";

// ---------------------------------------------------------------------------
// Lazy schema ensure — same DDL as data/mysql/tanah_article_link_proposal_upgrade.sql,
// run once per process outside transactions (MySQL DDL implicitly commits).
// ---------------------------------------------------------------------------

const ENSURE_PROPOSAL_SQL = `CREATE TABLE IF NOT EXISTS tanah_article_link_proposal (
	id CHAR(36) NOT NULL,
	run_id CHAR(36) NOT NULL COMMENT 'generation run grouping',
	article_id MEDIUMINT NOT NULL,
	relationship_key VARCHAR(40) NOT NULL COMMENT 'shared registry key (#3102)',
	action VARCHAR(10) NOT NULL COMMENT 'add|remove|replace|clear',
	target_json JSON NOT NULL COMMENT 'canonical normalized target payload',
	target_label VARCHAR(500) NOT NULL,
	evidence_json JSON NULL COMMENT '[{quote,spanStart,spanEnd}] in the plain-text view',
	rationale TEXT NULL,
	confidence DECIMAL(4,3) NULL COMMENT 'advisory only — never auto-approves',
	conflict VARCHAR(500) NULL COMMENT 'collision/ambiguity surfaced to the reviewer',
	status VARCHAR(12) NOT NULL DEFAULT 'pending' COMMENT 'pending|held|approved|rejected|applied|stale',
	dedupe_key CHAR(64) NOT NULL COMMENT 'sha256 incl. generator+prompt_version+content_hash',
	decision_key CHAR(64) NOT NULL COMMENT 'sha256 of article+relationship+action+canonical target',
	generator VARCHAR(120) NOT NULL COMMENT 'openai:<model> | heuristic:<ver>',
	model VARCHAR(120) NULL,
	prompt_version VARCHAR(40) NOT NULL,
	base_content_hash CHAR(32) NOT NULL DEFAULT '' COMMENT 'freshness token; empty when undeployed',
	base_snapshot_json JSON NULL,
	prompt_tokens INT NULL,
	completion_tokens INT NULL,
	review_patch_json JSON NULL COMMENT 'human-edited final patch, separate from model output',
	review_notes VARCHAR(1000) NULL,
	reviewer VARCHAR(200) NULL COMMENT 'Cognito sub, or local in dev',
	reviewed_at TIMESTAMP(6) NULL,
	applied_at TIMESTAMP(6) NULL,
	applied_snapshot_json JSON NULL COMMENT 'post-apply relationship state',
	created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
	updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
	PRIMARY KEY (id),
	UNIQUE KEY uq_link_proposal_dedupe (dedupe_key),
	KEY idx_link_proposal_queue (status, article_id),
	KEY idx_link_proposal_run (run_id),
	KEY idx_link_proposal_decision (decision_key),
	CONSTRAINT fk_link_proposal_article FOREIGN KEY (article_id)
		REFERENCES tanah_article (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

const ENSURE_CHECKPOINT_SQL = `CREATE TABLE IF NOT EXISTS tanah_article_link_checkpoint (
	article_id MEDIUMINT NOT NULL,
	generator VARCHAR(120) NOT NULL,
	prompt_version VARCHAR(40) NOT NULL,
	content_hash CHAR(32) NOT NULL DEFAULT '',
	run_id CHAR(36) NOT NULL,
	proposal_count INT NOT NULL DEFAULT 0,
	processed_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
	PRIMARY KEY (article_id, generator, prompt_version, content_hash),
	CONSTRAINT fk_link_checkpoint_article FOREIGN KEY (article_id)
		REFERENCES tanah_article (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

let linkSchemaReady: Promise<void> | null = null;

export function ensureLinkSchema(): Promise<void> {
	linkSchemaReady ??= execute(ENSURE_PROPOSAL_SQL)
		.then(() => execute(ENSURE_CHECKPOINT_SQL))
		.then(() => undefined)
		.catch((err: unknown) => {
			linkSchemaReady = null;
			throw err;
		});
	return linkSchemaReady;
}

/** Test hook: resets the memoized ensure so tests re-run it. */
export function _resetLinkSchemaCache(): void {
	linkSchemaReady = null;
}

// ---------------------------------------------------------------------------
// Loaders
// ---------------------------------------------------------------------------

interface ArticleGenRow extends ArticleReviewSource {
	id: number;
	coverage_verified: number;
}

const ARTICLE_REVIEW_FIELDS =
	"id, perek_id AS perekId, author_id AS authorId, name, abstract, content";

async function loadArticleRow(
	articleId: number,
): Promise<ArticleGenRow | null> {
	try {
		return await queryOne<ArticleGenRow>(
			`SELECT ${ARTICLE_REVIEW_FIELDS}, coverage_verified
			 FROM tanah_article WHERE id = ?`,
			[articleId],
		);
	} catch (error) {
		if (!isCoveringSourceSchemaMissing(error)) throw error;
		return await queryOne<ArticleGenRow>(
			`SELECT ${ARTICLE_REVIEW_FIELDS}, 0 AS coverage_verified
			 FROM tanah_article WHERE id = ?`,
			[articleId],
		);
	}
}

/** The bounded target catalogue — perakim, authors, dedications. */
async function loadTargetCatalogue(): Promise<TargetCatalogue> {
	const [perakim, authors, dedications] = await Promise.all([
		query<{
			id: number;
			sefer_name: string | null;
			additional_letter: string | null;
			perek_in_context: number | null;
			pasuk_count: number | null;
		}>(
			`SELECT id, sefer_name, additional_letter, perek_in_context, pasuk_count
			 FROM tanah_perek_view ORDER BY perek_id`,
		),
		query<{ id: number; name: string }>(
			"SELECT id, name FROM tanah_author ORDER BY id",
		),
		query<{ id: number; subject: string }>(
			"SELECT id, subject FROM tanah_dedication ORDER BY id",
		),
	]);
	return {
		perakim: perakim
			.filter((p) => p.sefer_name && p.perek_in_context !== null)
			.map((p) => ({
				id: p.id,
				seferName: p.sefer_name as string,
				additionalLetter: p.additional_letter,
				perekInContext: p.perek_in_context as number,
				pasukCount: p.pasuk_count,
			})),
		authors,
		dedications,
	};
}

async function loadCoveringSources(
	articleId: number,
): Promise<PasukCoordinate[]> {
	try {
		return await query<PasukCoordinate>(
			`SELECT perek_id AS perekId, pasuk
			 FROM tanah_article_covering_source WHERE article_id = ?
			 ORDER BY perek_id, pasuk`,
			[articleId],
		);
	} catch (error) {
		if (!isCoveringSourceSchemaMissing(error)) throw error;
		return [];
	}
}

async function loadDedicationIds(articleId: number): Promise<number[]> {
	const rows = await query<{ dedication_id: number }>(
		"SELECT dedication_id FROM tanah_article_dedication WHERE article_id = ? ORDER BY dedication_id",
		[articleId],
	);
	return rows.map((r) => r.dedication_id);
}

async function loadSnapshot(row: ArticleGenRow): Promise<ArticleLinkSnapshot> {
	const [coveringSources, dedicationIds] = await Promise.all([
		loadCoveringSources(row.id),
		loadDedicationIds(row.id),
	]);
	return {
		perekId: row.perekId,
		authorId: row.authorId,
		coverageVerified: row.coverage_verified === 1,
		coveringSources,
		dedicationIds,
	};
}

/** The plain-text matching view the model and the extractor both see. */
function articlePlainText(row: ArticleGenRow): string {
	return [row.name, row.abstract ?? "", row.content ?? ""]
		.map((part) => extractPlainText(part))
		.filter(Boolean)
		.join("\n");
}

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------

// canonicalJson (~/lib/canonical-json) is the dedupe/decision key input.

const sha256 = (input: string) =>
	createHash("sha256").update(input).digest("hex");

function dedupeKey(
	generator: string,
	promptVersion: string,
	articleId: number,
	contentHash: string,
	draft: DraftProposal,
): string {
	return sha256(
		canonicalJson([
			"dedupe",
			generator,
			promptVersion,
			articleId,
			contentHash,
			draft.relationshipKey,
			draft.action,
			draft.target,
		]),
	);
}

function decisionKey(articleId: number, draft: DraftProposal): string {
	return sha256(
		canonicalJson([
			"decision",
			articleId,
			draft.relationshipKey,
			draft.action,
			draft.target,
		]),
	);
}

/** Injectable for tests — the production default calls OpenAI. */
type LlmCaller = (params: { system: string; user: string }) => Promise<{
	content: string;
	model: string;
	promptTokens: number | null;
	completionTokens: number | null;
}>;
let llmCaller: LlmCaller = callOpenAiJson;
export function _setLinkLlmCaller(caller: LlmCaller | null): void {
	llmCaller = caller ?? callOpenAiJson;
}

const MAX_ARTICLES_PER_RUN = 50;

export interface GenerateLinkProposalsInput {
	articleIds: number[];
	/** Re-generate even when a checkpoint for unchanged content exists. */
	force?: boolean;
	/** Validate + compute drafts without persisting (reviewer preview). */
	dryRun?: boolean;
	/** "heuristic" (default, offline) | "llm" | "both". */
	engine?: "heuristic" | "llm" | "both";
}

interface InsertableProposal {
	id: string;
	runId: string;
	articleId: number;
	draft: DraftProposal;
	generator: string;
	model: string | null;
	promptTokens: number | null;
	completionTokens: number | null;
	baseContentHash: string;
	snapshot: ArticleLinkSnapshot;
}

function promptVersionFor(generator: string): string {
	return generator === HEURISTIC_GENERATOR_ID
		? HEURISTIC_PROMPT_VERSION
		: LINK_PROMPT_VERSION;
}

function insertProposalParams(item: InsertableProposal) {
	const promptVersion = promptVersionFor(item.generator);
	return [
		item.id,
		item.runId,
		item.articleId,
		item.draft.relationshipKey,
		item.draft.action,
		JSON.stringify(item.draft.target),
		item.draft.targetLabel.slice(0, 500),
		item.draft.evidence.length ? JSON.stringify(item.draft.evidence) : null,
		item.draft.rationale,
		item.draft.confidence,
		item.draft.conflict?.slice(0, 500) ?? null,
		item.draft.status,
		dedupeKey(
			item.generator,
			promptVersion,
			item.articleId,
			item.baseContentHash,
			item.draft,
		),
		decisionKey(item.articleId, item.draft),
		item.generator.slice(0, 120),
		item.model?.slice(0, 120) ?? null,
		promptVersion,
		item.baseContentHash,
		JSON.stringify(item.snapshot),
		item.promptTokens,
		item.completionTokens,
	];
}

async function insertProposals(
	conn: mysql.PoolConnection,
	items: InsertableProposal[],
): Promise<number> {
	let inserted = 0;
	const row = `(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
	for (let start = 0; start < items.length; start += 100) {
		const batch = items.slice(start, start + 100);
		const result = await txExecute(
			conn,
			`INSERT IGNORE INTO tanah_article_link_proposal
			 (id, run_id, article_id, relationship_key, action, target_json,
			  target_label, evidence_json, rationale, confidence, conflict,
			  legacy_status, dedupe_key, decision_key, generator, model,
			  prompt_version, base_content_hash, base_snapshot_json,
			  prompt_tokens, completion_tokens)
			 VALUES ${batch.map(() => row).join(",\n")}`,
			batch.flatMap(insertProposalParams),
		);
		inserted += result.affectedRows;
	}
	return inserted;
}

async function upsertCheckpoint(
	conn: mysql.PoolConnection,
	articleId: number,
	generator: string,
	contentHash: string,
	runId: string,
	proposalCount: number,
): Promise<void> {
	await txExecute(
		conn,
		`INSERT INTO tanah_article_link_checkpoint
		 (article_id, generator, prompt_version, content_hash, run_id, proposal_count)
		 VALUES (?, ?, ?, ?, ?, ?)
		 ON DUPLICATE KEY UPDATE run_id = VALUES(run_id),
		     proposal_count = VALUES(proposal_count), processed_at = CURRENT_TIMESTAMP(6)`,
		[
			articleId,
			generator.slice(0, 120),
			promptVersionFor(generator),
			contentHash,
			runId,
			proposalCount,
		],
	);
}

async function checkpointExists(
	articleId: number,
	generator: string,
	contentHash: string,
): Promise<boolean> {
	const row = await queryOne<{ article_id: number }>(
		`SELECT article_id FROM tanah_article_link_checkpoint
		 WHERE article_id = ? AND generator = ? AND prompt_version = ? AND content_hash = ?`,
		[
			articleId,
			generator.slice(0, 120),
			promptVersionFor(generator),
			contentHash,
		],
	);
	return row !== null;
}

/** Generation input guard — shared with the server-fn validator. */
export function validateGenerateInput(
	data: GenerateLinkProposalsInput,
): GenerateLinkProposalsInput {
	if (!Array.isArray(data.articleIds) || data.articleIds.length === 0) {
		throw new Error("יש לבחור לפחות מאמר אחד");
	}
	if (data.articleIds.length > MAX_ARTICLES_PER_RUN) {
		throw new Error(`ניתן לעבד עד ${MAX_ARTICLES_PER_RUN} מאמרים בהרצה אחת`);
	}
	return data;
}

/**
 * Draft generation for a bounded article set. Generation ONLY writes
 * proposal/checkpoint rows — relationship tables stay untouched, and the
 * checkpoint makes unchanged articles cost zero on rerun.
 */
export async function runLinkGeneration(
	data: GenerateLinkProposalsInput,
): Promise<{
	runId: string;
	outcomes: ArticleGenerationOutcome[];
	prIds: string[];
}> {
	await ensureLinkSchema();
	if (!data.dryRun) await ensureArticleLinkPromotionSchema();
	const runId = randomUUID();
	const engine = data.engine ?? "heuristic";
	const wantsLlm = engine === "llm" || engine === "both";
	const catalogue = await loadTargetCatalogue();
	const outcomes: ArticleGenerationOutcome[] = [];

	for (const articleId of data.articleIds) {
		try {
			const row = await loadArticleRow(articleId);
			if (!row) {
				outcomes.push({
					articleId,
					outcome: "error",
					proposals: [],
					error: "article not found",
				});
				continue;
			}
			const contentHash = articleReviewToken(row);
			const plainText = articlePlainText(row);
			const snapshot = await loadSnapshot(row);
			const citationExtraction = extractCitations(plainText, catalogue);
			const literalCitations = citationExtraction.resolved;
			const grounding: ArticleLiteralGrounding = {
				articleId: String(articleId),
				sourceHash: articleSourceHash(row),
				coordinates: expandLiteralCitationCoordinates(literalCitations),
				chapters: [
					...new Set(literalCitations.map((citation) => citation.perekId)),
				]
					.sort((a, b) => a - b)
					.map((id) => {
						const perek = cataloguePerekById(catalogue, id);
						if (!perek) throw new Error("Missing literal citation chapter");
						return {
							id,
							fingerprint: createHash("sha256")
								.update(
									canonicalJson({
										seferName: perek.seferName,
										additionalLetter: perek.additionalLetter,
										perekInContext: perek.perekInContext,
										pasukCount: perek.pasukCount,
									}),
								)
								.digest("hex"),
						};
					}),
			};
			const drafts: InsertableProposal[] = [];
			const successfulGenerators = new Set<string>();

			const wantHeuristic = engine === "heuristic" || engine === "both";
			const llmGenerator = `openai:${process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini"}`;
			const runHeuristic =
				wantHeuristic &&
				(data.force ||
					!(await checkpointExists(
						articleId,
						HEURISTIC_GENERATOR_ID,
						contentHash,
					)));
			const runLlm =
				wantsLlm &&
				(llmConfigured() || llmCaller !== callOpenAiJson) &&
				(data.force ||
					!(await checkpointExists(articleId, llmGenerator, contentHash)));
			if (!runHeuristic && !runLlm) {
				outcomes.push({
					articleId,
					outcome:
						wantsLlm && !llmConfigured() && llmCaller === callOpenAiJson
							? "error"
							: "skipped-checkpoint",
					proposals: [],
					error:
						wantsLlm && !llmConfigured() && llmCaller === callOpenAiJson
							? "OPENAI_API_KEY is not configured"
							: undefined,
				});
				continue;
			}

			if (runHeuristic) {
				const { drafts: heuristicDrafts } = buildHeuristicDrafts(
					citationExtraction,
					snapshot,
				);
				for (const draft of heuristicDrafts) {
					drafts.push({
						id: randomUUID(),
						runId,
						articleId,
						draft,
						generator: HEURISTIC_GENERATOR_ID,
						model: null,
						promptTokens: null,
						completionTokens: null,
						baseContentHash: contentHash,
						snapshot,
					});
				}
				successfulGenerators.add(HEURISTIC_GENERATOR_ID);
			}

			if (runLlm) {
				const generator = llmGenerator;
				const perekModel = cataloguePerekById(catalogue, row.perekId);
				const perekLabel = perekModel
					? cataloguePerekLabel(perekModel)
					: `פרק ${row.perekId}`;
				const llmResult = await llmCaller({
					system: buildArticleLinkSystemPrompt(),
					user: buildArticleLinkUserMessage({
						articleId,
						articleName: row.name,
						articleAbstract: row.abstract,
						plainText,
						current: {
							perekId: row.perekId,
							perekLabel,
							authorId: row.authorId,
							authorName:
								catalogue.authors.find((a) => a.id === row.authorId)?.name ??
								null,
							coverageVerified: row.coverage_verified === 1,
							coveringSources: snapshot.coveringSources.map((c) => {
								const perek = cataloguePerekById(catalogue, c.perekId);
								return {
									perekId: c.perekId,
									pasuk: c.pasuk,
									label: perek
										? cataloguePasukLabel(perek, c.pasuk)
										: `${c.perekId}:${c.pasuk}`,
								};
							}),
							dedications: snapshot.dedicationIds.map((id) => ({
								dedicationId: id,
								subject:
									catalogue.dedications.find((d) => d.id === id)?.subject ??
									null,
							})),
						},
						catalogue,
					}),
				});
				let parsed: RawModelOutput;
				try {
					parsed = JSON.parse(llmResult.content) as RawModelOutput;
				} catch {
					throw new Error("המודל החזיר JSON לא תקין");
				}
				if (
					!parsed ||
					typeof parsed !== "object" ||
					Array.isArray(parsed) ||
					(!Object.hasOwn(parsed, "proposals") &&
						!Object.hasOwn(parsed, "abstentions")) ||
					(Object.hasOwn(parsed, "proposals") &&
						!Array.isArray(parsed.proposals)) ||
					(Object.hasOwn(parsed, "abstentions") &&
						!Array.isArray(parsed.abstentions))
				) {
					throw new Error(
						"LLM response must be an object containing proposals and/or abstentions arrays; correct the response and retry generation",
					);
				}
				const validated = validateModelOutput(parsed, {
					catalogue,
					plainText,
					snapshot,
				});
				const submittedItems =
					(parsed.proposals?.length ?? 0) + (parsed.abstentions?.length ?? 0);
				if (
					submittedItems > 0 &&
					validated.drafts.length === 0 &&
					validated.abstentions.length === 0
				) {
					throw new Error(
						"LLM returned only malformed proposals or abstentions; correct the response and retry generation",
					);
				}
				for (const draft of validated.drafts) {
					drafts.push({
						id: randomUUID(),
						runId,
						articleId,
						draft,
						generator,
						model: llmResult.model,
						promptTokens: llmResult.promptTokens,
						completionTokens: llmResult.completionTokens,
						baseContentHash: contentHash,
						snapshot,
					});
				}
				successfulGenerators.add(generator);
			}

			const coverageChanges: ArticleLinkChangeInput[] = [];
			for (const item of drafts) {
				const draft = item.draft;
				if (
					draft.relationshipKey !== "coveringSources" ||
					!["add", "replace"].includes(draft.action)
				)
					continue;
				const coordinates =
					"pasukCoordinates" in draft.target
						? draft.target.pasukCoordinates
						: undefined;
				if (!coordinates?.length) {
					if (
						draft.action === "add" &&
						item.generator !== HEURISTIC_GENERATOR_ID
					)
						throw new Error(
							"Literal citations could not be resolved; no proposals were created",
						);
					continue;
				}
				const change = validateArticleLinkChange({
					kind: "article_links",
					targetId: String(articleId),
					after: {
						commands: [
							{
								relationshipKey: "coveringSources",
								action: draft.action,
								target: { pasukCoordinates: coordinates },
							},
						],
					},
				});
				assertLiteralArticleCoverage(
					change,
					{ ...snapshot, sourceHash: grounding.sourceHash },
					[grounding],
				);
				coverageChanges.push(change);
			}
			if (data.dryRun) {
				outcomes.push({
					articleId,
					outcome: "dry-run",
					proposals: drafts.map((d) => d.draft),
				});
				continue;
			}

			const inserted = await transaction(async (conn) => {
				await assertCurrentAgentArticleGrounding(conn, coverageChanges, {
					people: [],
					places: [],
					entities: [],
					targets: [],
					articleGroundings: [grounding],
				});
				const count = await insertProposals(conn, drafts);
				await promoteLegacyArticleLinkProposals(conn, articleId);
				for (const generator of successfulGenerators) {
					await upsertCheckpoint(
						conn,
						articleId,
						generator,
						contentHash,
						runId,
						drafts.filter((draft) => draft.generator === generator).length,
					);
				}
				return count;
			});
			outcomes.push({
				articleId,
				outcome: "generated",
				proposals: drafts.map((d) => d.draft),
				error:
					inserted === drafts.length
						? undefined
						: `${inserted}/${drafts.length} inserted (dedupe)`,
			});
		} catch (error) {
			outcomes.push({
				articleId,
				outcome: "error",
				proposals: [],
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}
	return {
		runId,
		outcomes,
		prIds: data.dryRun ? [] : await articleLinkContributionIds(data.articleIds),
	};
}

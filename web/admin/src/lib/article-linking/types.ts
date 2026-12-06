/**
 * The LLM/heuristic article-linking draft contract (#3103).
 *
 * Proposals are evidence-backed DRAFTS only — generation never publishes
 * relationships, verifies coverage, rewrites content, approves its own
 * output or executes relationship SQL. Every proposal flows through the
 * shared relationship registry (#3102) for validation, and an authorized
 * contribution PR applies validated changes through the production write path.
 */

/** Registry operation names a proposal may carry. */
export type LinkProposalAction = "add" | "remove" | "replace" | "clear";

/** One canonical pasuk coordinate (same shape as the write contract). */
export interface PasukCoordinate {
	perekId: number;
	pasuk: number;
}

/** Normalized target payloads — keyed by the registry relationship key.
 * Stored verbatim in `target_json`; legacy `review_patch_json` values retain
 * historical human edits of the same shape. */
export interface PerekTarget {
	perekId: number;
}
export interface AuthorTarget {
	authorId: number;
}
export interface CoveringTarget {
	pasukCoordinates: PasukCoordinate[];
	/** Only meaningful on replace; the write contract decides verification. */
	coverageVerified?: boolean;
}
export interface DedicationLinkTarget {
	dedicationId: number;
	/** "YYYY-MM-DD HH:mm:ss" UTC, or null/omitted for ongoing. */
	expiresAt?: string | null;
}
/** Pending-schema (#3098): a recurring Hebrew month/day — never fabricated. */
export interface HebrewDateTarget {
	/** Hebrew month name as proposed (e.g. "ניסן") — unresolved text, not an id. */
	month: string;
	day: number;
}
/** Pending-schema (#3101): a moed by name — the model may not invent an id. */
export interface MoedTarget {
	moedName: string;
}
export type ProposalTarget =
	| PerekTarget
	| AuthorTarget
	| CoveringTarget
	| DedicationLinkTarget
	| HebrewDateTarget
	| MoedTarget;

/** Exact article evidence anchoring a proposal to the source snapshot. */
export interface ProposalEvidence {
	/** The exact quote as it appears in the article's plain-text view. */
	quote: string;
	/**
	 * UTF-16 offsets in the plain-text view extracted from the article
	 * content snapshot the proposal was generated on (NOT HTML offsets).
	 */
	spanStart: number | null;
	spanEnd: number | null;
}

/** The relationship state a proposal was generated against — both the
 * base record and (post-apply) the exact after-record. */
export interface ArticleLinkSnapshot {
	perekId: number;
	authorId: number;
	coverageVerified: boolean;
	coveringSources: PasukCoordinate[];
	/** tanah_article_dedication ids currently assigned to the article. */
	dedicationIds: number[];
}

/** A validated candidate before persistence — `status` is `pending` or
 * `held`; nothing else may leave generation. */
export interface DraftProposal {
	relationshipKey: string;
	action: LinkProposalAction;
	target: ProposalTarget;
	targetLabel: string;
	evidence: ProposalEvidence[];
	rationale: string | null;
	confidence: number | null;
	conflict: string | null;
	status: "pending" | "held";
}

/** The result of generating for one article. */
export interface ArticleGenerationOutcome {
	articleId: number;
	/** 'generated' | 'skipped-checkpoint' | 'skipped-unchanged' | 'error' */
	outcome: string;
	proposals: DraftProposal[];
	error?: string;
}

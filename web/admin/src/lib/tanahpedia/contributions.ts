import { canonicalJson } from "~/lib/canonical-json";
import {
	FAMILY_PARENT_CHILD_RELATIONSHIP_TYPES,
	FAMILY_PARENT_ROLES,
	FAMILY_UNION_END_REASONS,
	FAMILY_UNION_TYPES,
	type FamilyParentChildRelationshipType,
	type FamilyParentRole,
	type FamilyUnionEndReason,
	type FamilyUnionType,
} from "~/server/tanahpedia/family-api-spec";
import {
	type GeoJsonPolygon,
	validateUntrustedGeoJsonPolygon,
} from "../../../../shared/tanahpedia/geojson";
import type { ContributionAgentRunStatus } from "./contribution-agent-activity";
import { CONTRIBUTION_AGENT_TARGET_KINDS } from "./contribution-agent-read-kinds";
import type {
	ContributionAgentProvider,
	ContributionAgentResponse,
	ContributionAgentTask,
} from "./contribution-agents";
import {
	type ContributionApiMigration,
	migrationBlocked,
} from "./contribution-api";
import {
	type ArticleLinkChange,
	type ArticleLinkChangeInput,
	articleLinksHaveEffect,
	contributionArticleId,
	validateArticleLinkChange,
	validateArticleLinkState,
} from "./contribution-article-links";
import {
	type ArticleMentionBase,
	type ArticleMentionChange,
	type ArticleMentionChangeInput,
	articleMentionsHaveEffect,
	validateArticleMentionChange,
} from "./contribution-article-mentions";
import type { ContributionDismissal } from "./contribution-dismissals";
import {
	contributionIdentifierKey,
	contributionRecordId,
} from "./contribution-identifiers";
import {
	type PlaceOccurrenceContext,
	type PlaceProfileBase,
	type PlaceProfileChange,
	type PlaceProfileInput,
	placeProfileHasEffect,
	validatePlaceProfile,
} from "./contribution-place-profile";
import {
	CONTRIBUTION_RECORDS,
	type ContributionRecordInput,
	isContributionRecordKind,
	validateContributionRecord,
} from "./contribution-records";
import type { RequiredReplacement } from "./contribution-review-properties";
import {
	type SpecialChangeInput,
	validateSpecialChange,
} from "./contribution-specials";
import {
	type ContributionSubjectKey,
	validateContributionSubjectKey,
} from "./contribution-subjects";
import type { EntityType } from "./labels";
import { ADMIN_CREATABLE_ENTITY_TYPES } from "./schema-registry";

export type Assignee =
	| { kind: "unassigned" }
	| { kind: "human"; id: string; name: string }
	| { kind: "aws_llm"; agentId?: string }
	| { kind: "local_llm"; agentId?: string };

export interface Contributor {
	id: string;
	name: string;
	kind: "human" | "aws_llm" | "local_llm" | "system";
	isDoradsoft: boolean;
}

export interface Evidence {
	citation: string;
	quote: string;
	url: string | null;
	note: string;
	articleSource?: {
		articleId: string;
		contentHash: string;
		sourceHash?: string;
		spanStart: number;
		spanEnd: number;
	};
}

/** Normalize recognizable scripture references for display, retaining stored
 * evidence and arbitrary bibliographic citations exactly as supplied. */
export function contributionCitation(value: string): string {
	const candidate = value
		.replace(/["'׳״“”‘’]/g, "")
		.replace(/[,、:]/g, " ")
		.replace(/[־–—]/g, "-")
		.replace(/\s*-\s*/g, "-")
		.replace(/\s+/g, " ")
		.trim();
	return /^(?:בראשית|שמות|ויקרא|במדבר|דברים|יהושע|שופטים|שמואל [אב]|מלכים [אב]|ישעיהו|ירמיהו|יחזקאל|הושע|יואל|עמוס|עובדיה|יונה|מיכה|נחום|חבקוק|צפניה|חגי|זכריה|מלאכי|תהלים|משלי|איוב|שיר השירים|רות|איכה|קהלת|אסתר|דניאל|עזרא|נחמיה|דברי הימים [אב]) [א-ת]{1,3}(?: [א-ת]{1,3}(?:-[א-ת]{1,3})?)?$/.test(
		candidate,
	)
		? candidate
		: value;
}

export interface ParentChildChange {
	parentId: string;
	childId: string;
	relationshipType: FamilyParentChildRelationshipType;
	parentRole: FamilyParentRole;
	sourceCitation: string | null;
	altGroupId: string | null;
	birthOrder: number | null;
}

export interface UnionChange {
	person1Id: string;
	person2Id: string;
	unionType: FamilyUnionType;
	unionOrder: number | null;
	startDate: number | null;
	endDate: number | null;
	endReason: FamilyUnionEndReason | null;
	sourceCitation: string | null;
	personSourceCitation: string | null;
	altGroupId: string | null;
}

export interface PlaceChange {
	placeId: string;
	modernName: string | null;
	latitude: number | null;
	longitude: number | null;
	/** Omitted preserves a stored polygon; null explicitly removes it. */
	polygon?: GeoJsonPolygon | null;
	altGroupId: string | null;
}

export interface EntryShellChange {
	title: string;
	uniqueName: string;
	entityType: Exclude<EntityType, "TANAH_SEFER">;
	displayName: string;
}

export type ChangeInput =
	| ContributionRecordInput
	| SpecialChangeInput
	| ArticleLinkChangeInput
	| ArticleMentionChangeInput
	| PlaceProfileInput
	| { kind: "parent_child"; targetId?: string; after: ParentChildChange | null }
	| { kind: "union"; targetId?: string; after: UnionChange | null }
	| { kind: "place"; targetId?: string; after: PlaceChange | null }
	| { kind: "metadata"; targetId: string; after: { displayName: string } }
	| { kind: "entry"; targetId?: string; after: EntryShellChange };

export interface IssueScope {
	kind: ChangeInput["kind"];
	targetId?: string;
}

export const CONTRIBUTION_ISSUE_SCOPE_KINDS: readonly ChangeInput["kind"][] = [
	...CONTRIBUTION_AGENT_TARGET_KINDS,
	"place_profile",
];

export function validateIssueScope(value: unknown): IssueScope | undefined {
	if (value == null) return undefined;
	const input = record(value, "scope");
	rejectUnknown(input, ["kind", "targetId"]);
	const kind = oneOf(input.kind, CONTRIBUTION_ISSUE_SCOPE_KINDS, "scope.kind");
	if (input.targetId === undefined) return { kind };
	if (kind === "entry" || kind === "place_profile")
		throw new Error(
			kind === "entry"
				? "Entry creation cannot select an existing target"
				: "Choose a place in each proposed profile",
		);
	const targetId =
		kind === "article_links" || kind === "article_mentions"
			? contributionArticleId(input.targetId)
			: contributionRecordId(input.targetId, "scope.targetId");
	return { kind, targetId };
}

/** Scope constrains model implementation of an issue, never subsequent human PR work. */
export function assertIssueScopeChanges(
	changes: ChangeInput[],
	value?: IssueScope,
): void {
	const scope = validateIssueScope(value);
	if (!scope) return;
	for (const change of changes) {
		if (
			change.kind !== scope.kind ||
			(scope.targetId !== undefined &&
				(!change.targetId ||
					contributionIdentifierKey(change.targetId) !==
						contributionIdentifierKey(scope.targetId))) ||
			(scope.kind === "entry" && change.targetId !== undefined)
		)
			throw new Error("The generated change is outside the issue scope");
	}
}

export type ChangeValue =
	| string
	| number
	| boolean
	| null
	| { [key: string]: ChangeValue }
	| ChangeValue[];
export type ChangeState = Record<string, ChangeValue>;

export interface ReviewedChange {
	kind: ChangeInput["kind"];
	targetId: string;
	before: ChangeState | null;
	after: ChangeState | null;
	labels: Record<string, string>;
	/** Display-only context attached to place changes when reading a PR. */
	occurrenceContexts?: Record<string, PlaceOccurrenceContext>;
	personNames?: { id: string; name: string }[];
	sourceTarget?: {
		kind: string;
		id: string;
		state: ChangeState;
	};
}

export interface ContributionEvent {
	id: string;
	kind:
		| "created"
		| "edited"
		| "comment"
		| "assigned"
		| "approved"
		| "changes_requested"
		| "changes_dismissed"
		| "closed"
		| "reopened"
		| "merged"
		| "generated"
		| "generation_queued"
		| "agent_response"
		| "rebased";
	actor: Contributor;
	body: string;
	at: string;
	revision: number;
	snapshot?: ContributionRevisionSnapshot;
	dismissal?: {
		fromRevision: number;
		dismissals: ContributionDismissal[];
	};
	responses?: ContributionAgentResponse[];
	agentReviewHandoff?: {
		reviewEventId: string;
		agentName: string;
		enqueued: boolean;
	};
	run?: {
		jobId: string;
		agentId: string;
		bundleVersion: string;
		model: string;
	};
}

export interface ContributionReviewDraft {
	changes: ReviewedChange[];
	replacements: RequiredReplacement[];
}

export function reviewedContributionChanges(item: {
	changes: ReviewedChange[];
	reviewDraft?: ContributionReviewDraft;
}) {
	return item.reviewDraft?.changes ?? item.changes;
}

export interface ContributionRevisionSnapshot {
	revision: number;
	version: number;
	apiVersion: number;
	author: Contributor;
	title: string;
	description: string;
	evidence: Evidence[];
	changes: ReviewedChange[];
	issueId: string | null;
	issueLinks?: ContributionIssueLink[];
	closeIssue: boolean;
	scope?: IssueScope;
	reviewDraft?: ContributionReviewDraft;
	at: string;
}

export function contributionSnapshot(
	item: Contribution,
): ContributionRevisionSnapshot {
	return structuredClone({
		revision: item.revision,
		version: item.version,
		apiVersion: item.apiVersion ?? 1,
		author: item.revisionAuthor ?? item.author,
		title: item.title,
		description: item.description,
		evidence: item.evidence,
		changes: item.changes,
		issueId: item.issueId,
		...(item.issueLinks ? { issueLinks: item.issueLinks } : {}),
		closeIssue: item.closeIssue,
		scope: item.scope,
		...(item.reviewDraft ? { reviewDraft: item.reviewDraft } : {}),
		at: new Date().toISOString(),
	});
}

export interface ContributionGeneration {
	id: string;
	status:
		| "queued"
		| "running"
		| "completed"
		| "needs_input"
		| "failed"
		| "cancelled";
	requestedAt: string;
	requestedBy: string;
	attempts: number;
	apiVersion: number;
	worker: string | null;
	model: string | null;
	leaseHash: string | null;
	leaseExpiresAt: string | null;
	claimedVersion: number | null;
	contextHash: string | null;
	outputHash: string | null;
	prIds: string[];
	error: string | null;
	task?: ContributionAgentTask;
	provider?: ContributionAgentProvider;
	agentId?: string;
	agentVersion?: number;
	bundleVersion?: string;
	bundleHash?: string;
	triggerEventIds?: string[];
	trigger?: "assignment" | "comment" | "edit" | "reopen" | "manual";
	result?: {
		outcome: "implemented" | "revised" | "clarification" | "unchanged";
		summary: string;
		addressedCommentIds: string[];
		pendingCommentIds: string[];
		revision: number;
		changed: boolean;
	};
}

export interface ContributionIssueLink {
	issueId: string;
	closeOnMerge: boolean;
}

export interface Contribution {
	id: string;
	number: number;
	kind: "issue" | "pr";
	state: "open" | "closed" | "merged";
	title: string;
	description: string;
	author: Contributor;
	revisionAuthor?: Contributor;
	assignee: Assignee;
	scope?: IssueScope;
	evidence: Evidence[];
	changes: ReviewedChange[];
	issueId: string | null;
	issueLinks?: ContributionIssueLink[];
	revision: number;
	version: number;
	events: ContributionEvent[];
	createdAt: string;
	updatedAt: string;
	closeIssue: boolean;
	provenance: { model: string; provider: string; promptVersion: string } | null;
	apiVersion?: number;
	apiMigration?: ContributionApiMigration;
	apiMigrationHistory?: ContributionApiMigration[];
	generation?: ContributionGeneration;
	revisionHistory?: ContributionRevisionSnapshot[];
	/** Held proposal with required values dismissed. Never part of the executable sequence. */
	reviewDraft?: ContributionReviewDraft;
	domainConflict?: string;
	/** The open claim that prevented a refreshed comparison from replacing this proposal. */
	subjectConflict?: {
		subject: ContributionSubjectKey;
		contributionNumber: number;
	};
	rebasePending?: boolean;
	deferredContentMerge?: { id: string; number: number };
	/** Durable intent precedes external API writes. Retries use the same reviewed
	 * revision; authored edits cannot race an unresolved external write. */
	articleLinkMerge?: { id: string; revision: number; startedAt: string };
	legacyArticleLinks?: { articleId: number; proposalIds: string[] };
}

export function contributionIssueLinks(
	item: Pick<Contribution, "issueId" | "issueLinks" | "closeIssue">,
): ContributionIssueLink[] {
	const additional = item.issueLinks ?? [];
	return item.issueId
		? [{ issueId: item.issueId, closeOnMerge: item.closeIssue }, ...additional]
		: additional;
}

export interface ContributionDetail extends Contribution {
	/** Queue position and lease status at the time the detail was read. */
	agentRunStatus?: ContributionAgentRunStatus;
	/** A failed current-version sequence still has inputs the visual editor can load. */
	canEditMigrationSequence?: boolean;
	/** Current public article routes for display, independent of stored revisions. */
	articlePerekIds?: Readonly<Record<string, number>>;
	/** Names of published commentary anchors for the proposal's cited locations. */
	commentarySourceNames?: Readonly<Record<string, string>>;
}

export function contributionCommentaryLocation(state: ChangeState | null) {
	const { perekId, perushId, pasukNumber } = state ?? {};
	if (
		typeof perekId !== "number" ||
		typeof perushId !== "number" ||
		!Number.isInteger(perekId) ||
		!Number.isInteger(perushId) ||
		perekId < 1 ||
		perekId > 929 ||
		perushId < 1 ||
		perushId > 32767
	)
		return undefined;
	const pasuk = pasukNumber ?? null;
	if (
		pasuk !== null &&
		(typeof pasuk !== "number" ||
			!Number.isInteger(pasuk) ||
			pasuk < 1 ||
			pasuk > 176)
	)
		return undefined;
	return {
		key: `${perekId}:${perushId}:${pasuk ?? 0}`,
		perekId,
		perushId,
		pasuk,
	};
}

export interface ContributionListRequest {
	kind?: Contribution["kind"];
	state?: "open" | "closed" | "all";
	q?: string;
	assignee?: Assignee["kind"];
	before?: number;
	relatedTo?: string;
	subject?: ContributionSubjectKey;
}
export interface ContributionPage {
	items: Contribution[];
	nextCursor: number | null;
	counts: {
		issues: number;
		prs: number;
		open: number;
		closed: number;
		all: number;
	};
}
export function validateContributionList(
	raw: unknown,
): ContributionListRequest {
	const input = record(raw ?? {});
	if (
		input.kind !== undefined &&
		(typeof input.kind !== "string" || !["issue", "pr"].includes(input.kind))
	)
		throw new Error("Invalid discussion kind");
	if (
		input.state !== undefined &&
		(typeof input.state !== "string" ||
			!["open", "closed", "all"].includes(input.state))
	)
		throw new Error("Invalid discussion state");
	if (
		input.assignee !== undefined &&
		(typeof input.assignee !== "string" ||
			!["unassigned", "human", "aws_llm", "local_llm"].includes(input.assignee))
	)
		throw new Error("Invalid assignee filter");
	if (
		input.before !== undefined &&
		(!Number.isSafeInteger(input.before) || Number(input.before) < 1)
	)
		throw new Error("Invalid discussion cursor");
	const subject =
		input.subject === undefined
			? undefined
			: validateContributionSubjectKey(input.subject);
	if (subject && input.kind === "issue")
		throw new Error("Subject filters apply to PRs");
	return {
		kind: subject ? "pr" : (input.kind as ContributionListRequest["kind"]),
		...(subject ? { subject } : {}),
		state: input.state as ContributionListRequest["state"],
		assignee: input.assignee as ContributionListRequest["assignee"],
		q:
			input.q === undefined
				? undefined
				: (optionalText(input.q, "search", 500) ?? undefined),
		before: input.before as number | undefined,
		relatedTo:
			input.relatedTo === undefined
				? undefined
				: uuidField(input.relatedTo, "relatedTo"),
	};
}

export const CHANGE_LABELS: Record<ChangeInput["kind"], string> = {
	...(Object.fromEntries(
		Object.entries(CONTRIBUTION_RECORDS).map(([kind, spec]) => [
			kind,
			spec.label,
		]),
	) as Record<ContributionRecordInput["kind"], string>),
	alias_mapping: "כינוי ופירושונים",
	source_reference: "מקור לטענה",
	parent_child: "קשר הורה וילד",
	union: "זוגיות",
	place: "זיהוי מקום",
	metadata: "מטא-נתונים",
	entry: "ערך חדש",
	article_links: "קישורי מאמר",
	article_mentions: "קישורים לתנכפדיה במאמר",
	place_profile: "מקום ומופעים במקרא",
};

/** Proper names and the canonical migration status requested for both queues. */
export const CONTRIBUTION_UI = {
	reviewer: "doradsoft",
	awsLlm: "AWS LLM",
	localLlm: "Local LLM",
	migrationFailed: "couldn't migrate to latest API",
} as const;

export const FIELD_LABELS: Record<string, string> = {
	parentId: "הורה",
	childId: "ילד",
	relationshipType: "סוג קשר",
	parentRole: "תפקיד ההורה",
	person1Id: "איש ראשון",
	person2Id: "איש שני",
	unionType: "סוג זוגיות",
	unionOrder: "סדר זוגיות",
	startDate: "תאריך התחלה",
	endDate: "תאריך סיום",
	endReason: "סיבת סיום",
	sourceCitation: "מקור",
	personSourceCitation: "מקור לאיש",
	altGroupId: "דעה חלופית",
	birthOrder: "סדר לידה",
	placeId: "מקום",
	modernName: "שם מודרני",
	latitude: "קו רוחב",
	longitude: "קו אורך",
	polygon: "גבול שטח",
	displayName: "שם תצוגה",
	title: "כותרת",
	uniqueName: "שם ייחודי",
	entityType: "סוג יישות",
};

export function assigneeLabel(assignee: Assignee): string {
	if (assignee.kind === "human") return assignee.name;
	return {
		unassigned: "ללא שיוך",
		aws_llm: CONTRIBUTION_UI.awsLlm,
		local_llm: CONTRIBUTION_UI.localLlm,
	}[assignee.kind];
}

/** Generated PRs initially sit with the reviewer. Explicit assignments take
 * precedence over returning review feedback to the generating agent. */
export function agentForDefaultReviewAssignee(
	item: Contribution,
): Extract<Assignee, { kind: "local_llm" | "aws_llm" }> | undefined {
	const { assignee, author } = item;
	if (
		item.kind !== "pr" ||
		item.provenance?.provider !== "contribution_agent" ||
		assignee.kind !== "human" ||
		assignee.id !== "doradsoft" ||
		item.events.some((event) => event.kind === "assigned") ||
		(author.kind !== "local_llm" && author.kind !== "aws_llm") ||
		!author.id.startsWith("agent:")
	)
		return;
	try {
		return {
			kind: author.kind,
			agentId: uuidField(author.id.slice(6), "agentId"),
		};
	} catch {
		return;
	}
}

export function record(
	value: unknown,
	field = "input",
): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new Error(`${field}: object required`);
	return value as Record<string, unknown>;
}

export function textField(value: unknown, field: string, max = 255): string {
	if (typeof value !== "string" || !value.trim() || value.trim().length > max)
		throw new Error(`${field}: required, maximum ${max} characters`);
	return value.trim();
}

function optionalText(value: unknown, field: string, max = 400): string | null {
	return value == null || value === "" ? null : textField(value, field, max);
}

export function uuidField(value: unknown, field: string): string {
	const id = textField(value, field, 36);
	if (
		!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
	)
		throw new Error(`${field}: UUID required`);
	return id.toLowerCase();
}

function oneOf<T extends string>(
	value: unknown,
	allowed: readonly T[],
	field: string,
): T {
	if (typeof value !== "string" || !allowed.includes(value as T))
		throw new Error(`${field}: invalid value`);
	return value as T;
}

function integer(
	value: unknown,
	field: string,
	min = -2147483648,
): number | null {
	if (value == null || value === "") return null;
	if (
		typeof value !== "number" ||
		!Number.isSafeInteger(value) ||
		value < min ||
		value > 2147483647
	)
		throw new Error(`${field}: invalid integer`);
	return value;
}

function coordinate(
	value: unknown,
	field: string,
	limit: number,
): number | null {
	if (value == null || value === "") return null;
	if (
		typeof value !== "number" ||
		!Number.isFinite(value) ||
		Math.abs(value) > limit
	)
		throw new Error(`${field}: invalid coordinate`);
	return Math.round(value * 1e8) / 1e8;
}

export function rejectUnknown(
	input: Record<string, unknown>,
	fields: string[],
): void {
	for (const key of Object.keys(input))
		if (!fields.includes(key)) throw new Error(`Unsupported field: ${key}`);
}

export function validateAssignee(value: unknown): Assignee {
	const input = record(value, "assignee");
	const kind = oneOf(
		input.kind,
		["unassigned", "human", "aws_llm", "local_llm"] as const,
		"assignee.kind",
	);
	if (kind === "human")
		return {
			kind,
			id: textField(input.id, "assignee.id", 200),
			name: textField(input.name, "assignee.name", 120),
		};
	if ((kind === "local_llm" || kind === "aws_llm") && input.agentId != null)
		return { kind, agentId: uuidField(input.agentId, "assignee.agentId") };
	return { kind };
}

export function validateEvidence(value: unknown): Evidence[] {
	if (!Array.isArray(value) || value.length > 30)
		throw new Error("evidence: maximum 30 sources");
	return value.map((raw) => {
		const input = record(raw, "evidence");
		const citation = textField(input.citation, "citation", 500);
		const url = optionalText(input.url, "url", 2000);
		if (url && !["http:", "https:"].includes(new URL(url).protocol))
			throw new Error("Evidence URLs must use http or https");
		const quote =
			input.articleSource !== undefined &&
			typeof input.quote === "string" &&
			input.quote.length <= 8000
				? input.quote
				: (optionalText(input.quote, "quote", 8000) ?? "");
		let articleSource: Evidence["articleSource"];
		if (input.articleSource !== undefined) {
			const source = record(input.articleSource, "articleSource");
			rejectUnknown(source, [
				"articleId",
				"contentHash",
				"sourceHash",
				"spanStart",
				"spanEnd",
			]);
			const articleId = contributionArticleId(source.articleId);
			if (
				typeof source.contentHash !== "string" ||
				!/^[0-9a-f]{32}$/.test(source.contentHash) ||
				(source.sourceHash !== undefined &&
					(typeof source.sourceHash !== "string" ||
						!/^[0-9a-f]{64}$/.test(source.sourceHash))) ||
				!Number.isSafeInteger(source.spanStart) ||
				!Number.isSafeInteger(source.spanEnd) ||
				Number(source.spanStart) < 0 ||
				Number(source.spanEnd) > 4000000 ||
				Number(source.spanEnd) - Number(source.spanStart) !== quote.length ||
				!quote.length
			)
				throw new Error("Invalid structured article evidence span or hash");
			articleSource = {
				articleId,
				contentHash: source.contentHash,
				...(source.sourceHash === undefined
					? {}
					: { sourceHash: source.sourceHash as string }),
				spanStart: Number(source.spanStart),
				spanEnd: Number(source.spanEnd),
			};
		}
		return {
			citation,
			quote,
			url,
			note: optionalText(input.note, "note", 4000) ?? "",
			...(articleSource ? { articleSource } : {}),
		};
	});
}

export function validateChange(value: unknown): ChangeInput {
	const input = record(value, "change");
	rejectUnknown(input, ["kind", "targetId", "after"]);
	if (input.kind === "article_links") return validateArticleLinkChange(input);
	if (input.kind === "article_mentions")
		return validateArticleMentionChange(input, {
			allowUnresolvedOverlap: true,
		});
	if (input.kind === "place_profile") return validatePlaceProfile(input);
	if (isContributionRecordKind(input.kind))
		return validateContributionRecord(input);
	if (input.kind === "alias_mapping" || input.kind === "source_reference")
		return validateSpecialChange(input);
	const kind = oneOf(
		input.kind,
		["parent_child", "union", "place", "metadata", "entry"] as const,
		"change.kind",
	);
	const targetId =
		input.targetId == null || input.targetId === ""
			? undefined
			: contributionRecordId(input.targetId, "targetId");
	if (input.after === null) {
		if (!targetId || kind === "entry" || kind === "metadata")
			throw new Error("This change cannot delete its target");
		return { kind, targetId, after: null };
	}
	const after = record(input.after, "after");
	const citation = () => optionalText(after.sourceCitation, "sourceCitation");
	const alt = () =>
		after.altGroupId == null || after.altGroupId === ""
			? null
			: contributionRecordId(after.altGroupId, "altGroupId");
	if (kind === "parent_child") {
		rejectUnknown(after, [
			"parentId",
			"childId",
			"relationshipType",
			"parentRole",
			"sourceCitation",
			"altGroupId",
			"birthOrder",
		]);
		const parentId = contributionRecordId(after.parentId, "parentId"),
			childId = contributionRecordId(after.childId, "childId");
		if (
			contributionIdentifierKey(parentId) === contributionIdentifierKey(childId)
		)
			throw new Error("A person cannot be their own parent");
		return {
			kind,
			targetId,
			after: {
				parentId,
				childId,
				relationshipType: oneOf(
					after.relationshipType,
					FAMILY_PARENT_CHILD_RELATIONSHIP_TYPES,
					"relationshipType",
				),
				parentRole: oneOf(after.parentRole, FAMILY_PARENT_ROLES, "parentRole"),
				sourceCitation: citation(),
				altGroupId: alt(),
				birthOrder: integer(after.birthOrder, "birthOrder", 1),
			},
		};
	}
	if (kind === "union") {
		rejectUnknown(after, [
			"person1Id",
			"person2Id",
			"unionType",
			"unionOrder",
			"startDate",
			"endDate",
			"endReason",
			"sourceCitation",
			"personSourceCitation",
			"altGroupId",
		]);
		const person1Id = contributionRecordId(after.person1Id, "person1Id"),
			person2Id = contributionRecordId(after.person2Id, "person2Id");
		if (
			contributionIdentifierKey(person1Id) ===
			contributionIdentifierKey(person2Id)
		)
			throw new Error("A union requires two different people");
		return {
			kind,
			targetId,
			after: {
				person1Id,
				person2Id,
				unionType: oneOf(after.unionType, FAMILY_UNION_TYPES, "unionType"),
				unionOrder: integer(after.unionOrder, "unionOrder", 1),
				startDate: integer(after.startDate, "startDate"),
				endDate: integer(after.endDate, "endDate"),
				endReason:
					after.endReason == null || after.endReason === ""
						? null
						: oneOf(after.endReason, FAMILY_UNION_END_REASONS, "endReason"),
				sourceCitation: citation(),
				personSourceCitation: optionalText(
					after.personSourceCitation,
					"personSourceCitation",
				),
				altGroupId: alt(),
			},
		};
	}
	if (kind === "place") {
		rejectUnknown(after, [
			"placeId",
			"modernName",
			"latitude",
			"longitude",
			"polygon",
			"altGroupId",
		]);
		const latitude = coordinate(after.latitude, "latitude", 90),
			longitude = coordinate(after.longitude, "longitude", 180);
		if ((latitude === null) !== (longitude === null))
			throw new Error("Latitude and longitude must be supplied together");
		let polygon: GeoJsonPolygon | null | undefined;
		if (after.polygon !== undefined) {
			if (after.polygon === null) polygon = null;
			else {
				const validation = validateUntrustedGeoJsonPolygon(after.polygon);
				if (!validation.valid)
					throw new Error(
						`Invalid identification polygon: ${validation.error}`,
					);
				polygon = validation.polygon;
			}
		}
		return {
			kind,
			targetId,
			after: {
				placeId: contributionRecordId(after.placeId, "placeId"),
				modernName: optionalText(after.modernName, "modernName", 255),
				latitude,
				longitude,
				...(polygon !== undefined ? { polygon } : {}),
				altGroupId: alt(),
			},
		};
	}
	if (kind === "metadata") {
		rejectUnknown(after, ["displayName"]);
		if (!targetId) throw new Error("metadata requires an existing entity");
		return {
			kind,
			targetId,
			after: { displayName: textField(after.displayName, "displayName") },
		};
	}
	rejectUnknown(after, ["title", "uniqueName", "entityType", "displayName"]);
	const uniqueName = textField(after.uniqueName, "uniqueName").normalize("NFC");
	if (/[/%?#\\]/.test(uniqueName))
		throw new Error("uniqueName must be a plain path segment");
	return {
		kind,
		targetId,
		after: {
			title: textField(after.title, "title"),
			uniqueName,
			entityType: oneOf(
				after.entityType,
				ADMIN_CREATABLE_ENTITY_TYPES,
				"entityType",
			),
			displayName: textField(after.displayName, "displayName"),
		},
	};
}

export function validateChanges(value: unknown): ChangeInput[] {
	if (!Array.isArray(value) || value.length === 0 || value.length > 40)
		throw new Error("A PR requires 1-40 typed changes");
	const changes = value.map(validateChange);
	if (
		changes.some(
			(change) =>
				change.kind === "article_links" || change.kind === "article_mentions",
		) &&
		changes.length !== 1
	)
		throw new Error(
			"An article-link PR contains one article aggregate; create separate PRs for other targets",
		);
	if (
		changes.length !== 1 &&
		changes.some((change) => change.kind === "place_profile")
	)
		throw new Error("A place profile PR covers one place");
	const targets = changes
		.filter((c) => c.targetId)
		.map((c) => `${c.kind}:${contributionIdentifierKey(c.targetId as string)}`);
	if (new Set(targets).size !== targets.length)
		throw new Error("A target can only appear once per PR");
	return changes;
}

export function latestContributionReview(
	pr: Pick<Contribution, "events" | "revision">,
	revision = pr.revision,
): ContributionEvent | undefined {
	return [...pr.events]
		.reverse()
		.find(
			(event) =>
				event.revision === revision &&
				event.actor.kind === "human" &&
				event.actor.isDoradsoft &&
				["approved", "changes_requested"].includes(event.kind),
		);
}

export function reviewStatus(
	pr: Contribution,
): "exempt" | "approved" | "changes_requested" | "required" {
	if (pr.reviewDraft) return "changes_requested";
	const revisionAuthor = pr.revisionAuthor ?? pr.author;
	if (revisionAuthor.kind === "human" && revisionAuthor.isDoradsoft)
		return "exempt";
	const review = latestContributionReview(pr);
	return review?.kind === "approved"
		? "approved"
		: review?.kind === "changes_requested"
			? "changes_requested"
			: "required";
}

export function assertMergeAllowed(pr: Contribution): void {
	if (pr.kind !== "pr" || pr.state !== "open")
		throw new Error("Only an open PR can be merged");
	if (pr.reviewDraft)
		throw new Error(
			"Supply replacements for the dismissed required values before merging",
		);
	if (
		["local_llm", "aws_llm"].includes(pr.assignee.kind) &&
		pr.generation &&
		["queued", "running"].includes(pr.generation.status)
	)
		throw new Error(
			"Wait for the assigned agent pass or unassign the PR before merging",
		);
	if (pr.domainConflict)
		throw new Error(
			`Refresh the proposal's changes before merging: ${pr.domainConflict}`,
		);
	if (migrationBlocked(pr))
		throw new Error(
			"Couldn't migrate to latest API. Recover the plain sequence before merging.",
		);
	if (
		(pr.changes.length === 0 && pr.apiMigration?.status !== "succeeded") ||
		pr.evidence.length === 0
	)
		throw new Error("A PR requires changes and evidence");
	if (!["exempt", "approved"].includes(reviewStatus(pr)))
		throw new Error("Approval from doradsoft is required for this revision");
	for (const change of pr.changes) {
		if (change.kind !== "place_profile") continue;
		const point = validatePlaceProfile(
			change as unknown as Record<string, unknown>,
		).after.identification;
		if (
			point &&
			[point.citation, point.coordinateCitation].some(
				(citation) =>
					!pr.evidence.some((evidence) => evidence.citation === citation),
			)
		)
			throw new Error(
				"Every place identification and coordinate citation must be in the reviewed evidence",
			);
	}
}

export function sameState(a: unknown, b: unknown): boolean {
	return canonicalJson(a) === canonicalJson(b);
}

/** Compare complete record states while honoring the place polygon tri-state:
 * when the proposal omits the additive field, applying it preserves the stored
 * value, so the field cannot make the proposal a diff by itself. */
export function changeStatesEqual(
	kind: ChangeInput["kind"],
	before: ChangeState | null,
	after: ChangeState | null,
): boolean {
	if (kind === "place" && before && after && !Object.hasOwn(after, "polygon")) {
		const compareBefore = { ...before };
		const compareAfter = { ...after };
		delete compareBefore.polygon;
		delete compareAfter.polygon;
		return sameState(compareBefore, compareAfter);
	}
	return sameState(before, after);
}

export function contributionHasEffect(change: ReviewedChange): boolean {
	if (change.kind === "article_mentions")
		return articleMentionsHaveEffect(
			change.before as unknown as ArticleMentionBase,
			change.after as unknown as ArticleMentionChange,
		);
	if (change.kind === "article_links")
		return articleLinksHaveEffect(
			validateArticleLinkState(change.before),
			change.after as unknown as ArticleLinkChange,
		);
	if (change.kind === "place_profile")
		return placeProfileHasEffect(
			change.before as unknown as PlaceProfileBase | null,
			change.after as unknown as PlaceProfileChange,
		);
	return (
		!changeStatesEqual(change.kind, change.before, change.after) ||
		(change.kind === "metadata" &&
			Boolean(
				change.personNames?.some((n) => n.name !== change.after?.displayName),
			))
	);
}

export function changedFields(change: ReviewedChange): string[] {
	return [
		...new Set([
			...Object.keys(change.before ?? {}),
			...Object.keys(change.after ?? {}),
		]),
	].filter((key) => {
		if (
			change.kind === "place" &&
			key === "polygon" &&
			change.after &&
			!Object.hasOwn(change.after, "polygon")
		)
			return false;
		return !sameState(
			change.before?.[key] ?? null,
			change.after?.[key] ?? null,
		);
	});
}

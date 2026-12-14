import { randomUUID } from "node:crypto";
import type { PoolConnection } from "mysql2/promise";
import { canonicalJson } from "~/lib/canonical-json";
import { latestContributionAgentResponses } from "~/lib/tanahpedia/contribution-agent-responses";
import { contributionReviewDispatch } from "~/lib/tanahpedia/contribution-agent-review";
import {
	CONTRIBUTION_API_VERSION,
	migrationBlocked,
} from "~/lib/tanahpedia/contribution-api";
import { appendContributionChanges } from "~/lib/tanahpedia/contribution-append";
import {
	applyContributionDismissals,
	validateContributionDismissals,
} from "~/lib/tanahpedia/contribution-dismissals";
import {
	matchesReplacement,
	reviewedPropertyValue,
} from "~/lib/tanahpedia/contribution-review-properties";
import {
	type ContributionSubjectKey,
	validateContributionSubjectKey,
} from "~/lib/tanahpedia/contribution-subjects";
import {
	agentForDefaultReviewAssignee,
	assertMergeAllowed,
	assigneeLabel,
	type ChangeState,
	type Contribution,
	type ContributionEvent,
	type ContributionGeneration,
	type Contributor,
	contributionHasEffect,
	contributionIssueLinks,
	contributionSnapshot,
	type Evidence,
	type ReviewedChange,
	record,
	rejectUnknown,
	reviewedContributionChanges,
	sameState,
	textField,
	uuidField,
	validateAssignee,
	validateChanges,
	validateEvidence,
	validateIssueScope,
} from "~/lib/tanahpedia/contributions";
import { ensureArticleSearchQueue } from "../article-content-write.server";
import { query } from "../db";
import { ensureDedicationExpirySnapshots } from "../dedication-expiry-snapshots.server";
import {
	articleChange,
	pediaInvalidation,
	revalidateWebsite,
} from "../website-revalidate";
import { appendAgentArticleMentionEvidence } from "./contribution-agent-article-mentions.server";
import { getAssignedContributionAgent } from "./contribution-agent-registry.server";
import { notifyContributionAgentWork } from "./contribution-agent-runtime.server";
import { refreshArticleLinkEvidence } from "./contribution-article-evidence.server";
import {
	applyReviewedArticleLinks,
	assertArticleLinkMergeBase,
	assertNoArticleLinkMerge,
	invalidateMergedArticleLinks,
	isArticleLinkPr,
} from "./contribution-article-merge.server";
import {
	applyChange,
	assertMetadataNames,
	prepareChanges,
	readChangeState,
} from "./contribution-changes.server";
import { readCurrentContribution } from "./contribution-migrations.server";
import {
	contributionApplyRank,
	loadDismissalVerseCounts,
} from "./contribution-records.server";
import {
	assertDistinctContributionAliases,
	readContributionSourceFact,
} from "./contribution-specials.server";
import {
	indexContributionIssueLink,
	insertContribution,
	readContribution,
	saveContribution,
	withContributions,
} from "./contribution-store.server";
import {
	loadContributionSubjects,
	loadDraftContributionSubjects,
	oneContributionSubjectGroup,
	type ProjectedContributionSubject,
} from "./contribution-subjects.server";
import {
	ContributionSubjectConflict,
	openSubjectContributions,
} from "./contribution-subjects-store.server";
import {
	pediaChangesForEntities,
	pediaChangesForEntryIds,
	pediaChangesForPersons,
} from "./paths";

export function addEvent(
	item: Contribution,
	actor: Contributor,
	kind: ContributionEvent["kind"],
	body: string,
): void {
	if (item.events.length >= 1000 && kind === "comment")
		throw new Error("This discussion has reached its event limit");
	item.events.push({
		id: randomUUID(),
		actor,
		kind,
		body,
		at: new Date().toISOString(),
		revision: item.revision,
		...([
			"approved",
			"changes_requested",
			"changes_dismissed",
			"merged",
		].includes(kind)
			? { snapshot: contributionSnapshot(item) }
			: {}),
	});
}

function rememberRevision(item: Contribution): void {
	item.revisionHistory = [
		...(item.revisionHistory ?? []),
		contributionSnapshot(item),
	];
}

function editedChanges(item: Contribution, value: unknown) {
	// A successful API conversion may explicitly retire every operation. Editing
	// its description/evidence must not invent an operation to retain that PR.
	if (
		Array.isArray(value) &&
		value.length === 0 &&
		item.changes.length === 0 &&
		item.apiMigration?.status === "succeeded"
	)
		return [];
	const inputs = validateChanges(value);
	// Check the submitted operation before address resolution can turn a new
	// entry into different operation kinds on an existing canonical target.
	for (const replacement of item.reviewDraft?.replacements ?? []) {
		const previous = item.reviewDraft?.changes.find((change) =>
			matchesReplacement(change, replacement),
		);
		const submitted = inputs.find(
			(change) =>
				change.targetId &&
				matchesReplacement(
					{ kind: change.kind, targetId: change.targetId },
					replacement,
				),
		);
		if (
			submitted &&
			previous &&
			sameState(
				reviewedPropertyValue(previous.after, replacement.property),
				reviewedPropertyValue(
					submitted.after as unknown as Contribution["changes"][number]["after"],
					replacement.property,
				),
			)
		)
			throw new Error(
				"Supply a different value for each dismissed required property",
			);
	}
	return inputs;
}

/** Apply a validated model-authored revision inside the worker's lease/result
 * transaction. The caller saves its response and completion receipt atomically. */
export async function applyContributionAgentRevision(
	conn: PoolConnection,
	item: Contribution,
	draft: {
		title?: unknown;
		description?: unknown;
		evidence?: unknown;
		changes?: unknown;
	},
	actor: Contributor,
	options: { verbatimFields?: readonly ("title" | "description")[] } = {},
): Promise<boolean> {
	assertNoArticleLinkMerge(item);
	if (item.kind !== "pr" || item.state !== "open" || item.reviewDraft)
		throw new Error(
			"Agent revisions require an open PR with a complete proposal",
		);
	if (!["local_llm", "aws_llm"].includes(actor.kind) || actor.isDoradsoft)
		throw new Error("Agent revisions require model authorship");
	const fieldText = (
		value: unknown,
		field: "title" | "description",
		max: number,
	) => {
		const validated = textField(value, field, max);
		if (!options.verbatimFields?.includes(field)) return validated;
		if (typeof value !== "string" || value.length > max)
			throw new Error(`${field}: exceeds maximum length`);
		return value;
	};
	const title =
		draft.title === undefined
			? item.title
			: fieldText(draft.title, "title", 255);
	const description =
		draft.description === undefined
			? item.description
			: fieldText(draft.description, "description", 20000);
	let evidence =
		draft.evidence === undefined
			? item.evidence
			: validateEvidence(draft.evidence);
	if (!evidence.length) throw new Error("PRs require evidence");
	const changes = await prepareChanges(
		conn,
		editedChanges(
			item,
			draft.changes === undefined
				? item.changes.map(({ kind, targetId, after }) => ({
						kind,
						targetId,
						after,
					}))
				: draft.changes,
		),
		{
			refresh: true,
			previous:
				item.changes[0]?.kind === "article_mentions" ? item.changes : undefined,
		},
	);
	evidence = await refreshArticleLinkEvidence(conn, { changes, evidence });
	if (
		sameState(
			{ title, description, evidence, changes },
			{
				title: item.title,
				description: item.description,
				evidence: item.evidence,
				changes: item.changes,
			},
		)
	)
		return false;
	rememberRevision(item);
	item.title = title;
	item.description = description;
	item.evidence = evidence;
	item.changes = changes;
	item.revisionAuthor = actor;
	item.apiVersion = CONTRIBUTION_API_VERSION;
	if (changes.length !== 0) delete item.apiMigration;
	delete item.domainConflict;
	delete item.subjectConflict;
	item.revision++;
	addEvent(
		item,
		actor,
		"edited",
		"הסוכן עדכן את ההצעה. נדרש אישור לגרסה המעודכנת.",
	);
	return true;
}

export function assertVersion(item: Contribution, version: unknown): void {
	if (!Number.isSafeInteger(version) || item.version !== version)
		throw new Error("This issue or PR changed. Reload before retrying.");
}

function cancelGeneration(item: Contribution, reason: string): void {
	if (
		item.generation &&
		["queued", "running"].includes(item.generation.status)
	) {
		item.generation.status = "cancelled";
		item.generation.error = reason;
	}
}

function closeReviewedContribution(
	item: Contribution,
	actor: Contributor,
): void {
	if (item.state !== "open") throw new Error("Item is already closed");
	item.state = "closed";
	cancelGeneration(item, "The issue was closed");
	addEvent(item, actor, "closed", "");
}

async function dismissReviewedChanges(
	conn: PoolConnection,
	item: Contribution,
	input: Record<string, unknown>,
	actor: Contributor,
): Promise<void> {
	if (actor.kind !== "human" || !actor.isDoradsoft)
		throw new Error("Only doradsoft can dismiss proposed changes");
	if (item.kind !== "pr" || item.state !== "open")
		throw new Error("Only open PRs support change dismissal");
	if (migrationBlocked(item))
		throw new Error("Upgrade or recover the PR before dismissing changes");
	if (!Number.isSafeInteger(input.revision) || input.revision !== item.revision)
		throw new Error(
			"This PR revision changed. Reload before dismissing changes.",
		);
	rejectUnknown(input, [
		"id",
		"version",
		"revision",
		"action",
		"dismissals",
		"body",
	]);
	const reason =
		input.body === undefined ? "" : textField(input.body, "reason", 10000);
	const changes = reviewedContributionChanges(item);
	const selections = validateContributionDismissals(input.dismissals);
	const result = applyContributionDismissals(
		changes,
		selections,
		item.reviewDraft?.replacements,
		await loadDismissalVerseCounts(conn, changes, selections),
	);
	const fromRevision = item.revision;
	rememberRevision(item);
	if (result.replacements.length) {
		item.reviewDraft = {
			changes: result.changes,
			replacements: result.replacements,
		};
		item.changes = [];
		delete item.apiMigration;
	} else if (result.changes.length) {
		delete item.reviewDraft;
		item.changes = result.changes;
	}
	// Reducing another author's proposal is a review action, not reviewer
	// authorship: retaining that author prevents an owner-review exemption.
	item.revision++;
	cancelGeneration(item, "A reviewer dismissed proposed changes");
	addEvent(
		item,
		actor,
		"changes_dismissed",
		`${result.changes.length ? "חלק מהשינויים נדחו וההצעה עודכנה." : "כל השינויים נדחו. ההצעה נסגרה ללא שינוי בנתונים."}${reason ? `\n${reason}` : ""}`,
	);
	item.events[item.events.length - 1].dismissal = {
		fromRevision,
		dismissals: result.dismissals,
	};
	// Closing retains the last reviewed sequence for history and the ordinary
	// deliberate reopen flow, rather than saving an invalid empty proposal.
	if (!result.changes.length) closeReviewedContribution(item, actor);
}

/** Accepted human feedback must not disappear behind an interrupted API merge.
 * Serialize on the PR, retain the attempt receipt, and refresh any observed
 * partial result before queueing the ordinary comment-resolution pass. */
async function reconcileInterruptedArticleFeedback(
	conn: PoolConnection,
	item: Contribution,
): Promise<void> {
	const attempt = item.articleLinkMerge;
	if (!attempt) return;
	let changes = item.changes;
	let evidence = item.evidence;
	let conflict: string | undefined;
	try {
		changes = await prepareChanges(
			conn,
			validateChanges(
				item.changes.map(({ kind, targetId, after }) => ({
					kind,
					targetId,
					after,
				})),
			),
			{ refresh: true },
		);
		evidence = await refreshArticleLinkEvidence(conn, { changes, evidence });
	} catch (error) {
		if (error && typeof error === "object" && "code" in error) throw error;
		conflict =
			error instanceof Error
				? error.message
				: "Could not refresh the interrupted article merge";
	}
	const changed =
		Boolean(conflict) ||
		!sameState(
			{ changes, evidence },
			{ changes: item.changes, evidence: item.evidence },
		);
	if (changed) {
		rememberRevision(item);
		item.changes = changes;
		item.evidence = evidence;
		item.revision++;
		item.revisionAuthor = {
			id: "system:article-merge-feedback",
			name: "המערכת",
			kind: "system",
			isDoradsoft: false,
		};
		item.domainConflict = conflict;
	}
	delete item.articleLinkMerge;
	addEvent(
		item,
		{
			id: "system:article-merge-feedback",
			name: "המערכת",
			kind: "system",
			isDoradsoft: false,
		},
		changed ? "rebased" : "comment",
		`ניסיון מיזוג ${attempt.id} נשמר בהיסטוריה לאחר תגובה חדשה. ${changed ? "ההשוואה רועננה לפי המצב בפועל ונדרשת סקירה מחודשת." : "ההשוואה לא השתנתה."}`,
	);
}

/** Assignment and human feedback commit their durable work request together.
 * Replacing an active job revokes its lease; a stale model cannot overwrite it. */
export async function queueAssignedContributionAgent(
	conn: PoolConnection,
	item: Contribution,
	actor: Contributor,
	trigger: NonNullable<ContributionGeneration["trigger"]>,
	triggerEventIds: string[] = [],
): Promise<boolean> {
	if (
		item.state !== "open" ||
		item.articleLinkMerge ||
		item.reviewDraft ||
		!["human", "system"].includes(actor.kind)
	)
		return false;
	const requestedReviewEventId =
		item.kind === "pr" && triggerEventIds.length
			? [...item.events]
					.reverse()
					.find(
						({ kind, id }) =>
							kind === "changes_requested" && triggerEventIds.includes(id),
					)?.id
			: undefined;
	const returningAgent =
		requestedReviewEventId && agentForDefaultReviewAssignee(item);
	const assignee = returningAgent || item.assignee;
	if (assignee.kind !== "local_llm" && assignee.kind !== "aws_llm")
		return false;
	// A config update waiting on this lock will reconcile after this PR
	// enters the agent's queue. An earlier update is visible to the locked read.
	const agent = await getAssignedContributionAgent(
		conn,
		assignee,
		Boolean(returningAgent),
	).catch((error: unknown) => {
		if (
			returningAgent &&
			error instanceof Error &&
			[
				"Registered agent not found",
				"Agent provider does not match the assignee",
			].includes(error.message)
		)
			return null;
		throw error;
	});
	if (!agent) return false;
	item.assignee = assignee;
	const canRun = agent.enabled && Boolean(agent.model);
	const previousTriggers =
		item.generation &&
		["queued", "running", "needs_input", "failed"].includes(
			item.generation.status,
		)
			? (item.generation.triggerEventIds ?? [])
			: [];
	const triggers = new Set([...previousTriggers, ...triggerEventIds]);
	let reviewEventId = requestedReviewEventId;
	if (!reviewEventId && item.kind === "pr" && previousTriggers.length) {
		const responses = latestContributionAgentResponses(item.events);
		reviewEventId = [...item.events]
			.reverse()
			.find(
				(event) =>
					event.kind === "changes_requested" &&
					triggers.has(event.id) &&
					responses.get(event.id)?.status !== "addressed",
			)?.id;
	}
	item.generation = {
		id: randomUUID(),
		status: canRun ? "queued" : "needs_input",
		requestedAt: new Date().toISOString(),
		requestedBy: actor.id,
		attempts: 0,
		apiVersion: CONTRIBUTION_API_VERSION,
		worker: null,
		model: null,
		leaseHash: null,
		leaseExpiresAt: null,
		claimedVersion: null,
		contextHash: null,
		outputHash: null,
		prIds: [],
		error: !agent.enabled
			? "הסוכן מושבת. ניתן להפעיל אותו בעמוד הסוכנים."
			: !agent.model
				? "יש להגדיר מודל לסוכן בעמוד הסוכנים."
				: null,
		task: item.kind === "issue" ? "issue_implementation" : "pr_resolution",
		provider: agent.provider,
		agentId: agent.id,
		bundleVersion: agent.installedVersion,
		bundleHash: agent.bundleHash,
		agentVersion: agent.version,
		trigger,
		triggerEventIds: [...triggers],
	};
	addEvent(
		item,
		actor,
		"generation_queued",
		canRun
			? reviewEventId
				? ""
				: "המשימה נשלחה לסוכן המשויך"
			: (item.generation.error ?? ""),
	);
	const event = item.events[item.events.length - 1];
	if (reviewEventId)
		event.agentReviewHandoff = {
			reviewEventId,
			agentName: agent.name,
			enqueued: canRun,
		};
	event.run = {
		jobId: item.generation.id,
		agentId: agent.id,
		bundleVersion: agent.installedVersion,
		model: agent.model ?? "",
	};
	return true;
}

function wakeAgent(item: Contribution): Contribution {
	if (item.generation?.status === "queued") notifyContributionAgentWork();
	return item;
}

type AppendWorkResult =
	| { status: "missing" }
	| { status: "conflict"; reason: string; number: number }
	| { status: "appended" | "unchanged"; contribution: Contribution };

function hasSubject(
	subjects: readonly ProjectedContributionSubject[],
	key: ContributionSubjectKey,
) {
	return (
		Boolean(oneContributionSubjectGroup(subjects)) &&
		subjects.some(
			(subject) => subject.kind === key.kind && subject.id === key.id,
		)
	);
}

async function appendPreparedWork(
	conn: PoolConnection,
	subject: ContributionSubjectKey,
	prepareIncoming: () => Promise<ReviewedChange[]> | ReviewedChange[],
	evidence: Evidence[],
	note: string,
	actor: Contributor,
	prelockedPrIds?: ReadonlySet<string>,
): Promise<AppendWorkResult> {
	const [current, additional] = await openSubjectContributions(conn, subject);
	if (!current) return { status: "missing" };
	const conflict = (reason: string): AppendWorkResult => ({
		status: "conflict",
		reason,
		number: current.number,
	});
	if (additional)
		return conflict(
			"למושא יש כמה PRs פתוחים מהגרסה הקודמת. סיים את הטיפול בהם לפני הוספת עבודה.",
		);
	if (prelockedPrIds && !prelockedPrIds.has(current.id))
		throw new ContributionSubjectConflict(subject, current.number);
	const item = await readContribution(conn, current.id, true);
	if (item.state !== "open") return { status: "missing" };
	if (
		migrationBlocked(item) ||
		item.domainConflict ||
		item.reviewDraft ||
		item.articleLinkMerge
	)
		return conflict("ה-PR הקיים צריך תיקון או השלמת מיזוג לפני הוספת שינויים.");

	let changes: ReviewedChange[];
	let sources: Evidence[];
	try {
		if (!hasSubject(await loadContributionSubjects(conn, item), subject))
			return conflict("ה-PR הקיים כבר משנה מושא אחר או יותר ממושא אחד.");
		const existing = await prepareChanges(
			conn,
			validateChanges(
				item.changes.map(({ kind, targetId, after }) => ({
					kind,
					targetId,
					after,
				})),
			),
			{ refresh: true, previous: item.changes },
		);
		const incoming = await prepareIncoming();
		const combined = appendContributionChanges(existing, incoming);
		if (!combined.changed) return { status: "unchanged", contribution: item };
		changes = await prepareChanges(conn, validateChanges(combined.changes), {
			refresh: true,
			previous: [...existing, ...incoming],
		});
		if (
			!hasSubject(
				await loadContributionSubjects(conn, { ...item, changes }),
				subject,
			)
		)
			return conflict("השינויים החדשים חורגים ממושא השינוי של ה-PR.");
		const uniqueEvidence = new Map(
			[...item.evidence, ...evidence].map((source) => [
				canonicalJson(source),
				source,
			]),
		);
		const combinedEvidence = await appendAgentArticleMentionEvidence(
			conn,
			changes,
			[...uniqueEvidence.values()],
		);
		sources = await refreshArticleLinkEvidence(conn, {
			changes,
			evidence: validateEvidence(combinedEvidence),
		});
	} catch (error) {
		if (error && typeof error === "object" && "code" in error) throw error;
		return conflict(
			error instanceof Error ? error.message : "לא ניתן לשלב את השינויים.",
		);
	}
	rememberRevision(item);
	item.changes = changes;
	item.evidence = sources;
	item.revisionAuthor = actor;
	item.revision += 1;
	item.apiVersion = CONTRIBUTION_API_VERSION;
	addEvent(item, actor, "edited", note);
	return {
		status: "appended",
		contribution: await saveContribution(conn, item),
	};
}

export async function appendOpenContributionWork(
	raw: unknown,
	actor: Contributor,
): Promise<AppendWorkResult> {
	const input = record(raw);
	const subject = validateContributionSubjectKey(input.subject);
	const changes = validateChanges(input.changes);
	const evidence = validateEvidence(input.evidence ?? []);
	const note =
		input.note === undefined
			? "נוספו שינויים תואמים ונדרש אישור לגרסה המעודכנת."
			: textField(input.note, "note", 2_000);
	return withContributions((conn) =>
		appendPreparedWork(
			conn,
			subject,
			() => prepareChanges(conn, changes),
			evidence,
			note,
			actor,
		),
	);
}

async function recordAdditionalIssue(
	conn: PoolConnection,
	proposal: Contribution,
	issueId: string | null,
	closeOnMerge: boolean,
): Promise<Contribution> {
	if (!issueId || issueId === proposal.issueId?.toLowerCase()) return proposal;
	const links = proposal.issueLinks ?? [];
	const previous = links.find((link) => link.issueId === issueId);
	if (previous && (previous.closeOnMerge || !closeOnMerge)) return proposal;

	proposal.issueLinks = [
		...links.filter((link) => link.issueId !== issueId),
		{ issueId, closeOnMerge },
	];
	if (!previous) await indexContributionIssueLink(conn, proposal.id, issueId);
	return saveContribution(conn, proposal);
}

export async function createContribution(
	raw: unknown,
	actor: Contributor,
	provenance: Contribution["provenance"] = null,
	existingConn?: PoolConnection,
	prelockedPrIds?: ReadonlySet<string>,
): Promise<Contribution> {
	const input = record(raw);
	if (input.kind !== "issue" && input.kind !== "pr")
		throw new Error("kind must be issue or pr");
	const title = textField(input.title, "title"),
		description = textField(input.description, "description", 20000);
	const evidence = validateEvidence(input.evidence ?? []);
	const scope = validateIssueScope(input.scope);
	if (input.kind !== "issue" && scope)
		throw new Error("Only issues support a change scope");
	const assignee = validateAssignee(input.assignee ?? { kind: "unassigned" });
	const changes = input.kind === "pr" ? validateChanges(input.changes) : [];
	if (input.kind === "pr" && evidence.length === 0)
		throw new Error("PRs require at least one evidence source");
	const issueId =
		input.issueId == null ? null : uuidField(input.issueId, "issueId");
	if (input.kind === "issue" && issueId)
		throw new Error("An issue cannot resolve another issue");
	const create = async (conn: PoolConnection) => {
		if (issueId) {
			const issue = await readContribution(conn, issueId, true);
			if (issue.kind !== "issue" || issue.state !== "open")
				throw new Error("The linked issue must be open");
			if (input.issueVersion !== undefined)
				assertVersion(issue, input.issueVersion);
		}
		const agentPr =
			input.kind === "pr" &&
			(actor.kind === "local_llm" || actor.kind === "aws_llm");
		const draftSubjects = agentPr
			? await loadDraftContributionSubjects(conn, changes)
			: [];
		const draftMaster = oneContributionSubjectGroup(draftSubjects);
		if (!existingConn && draftMaster) {
			const locks = new Set<string>();
			for (const subject of draftSubjects) {
				for (const pr of await openSubjectContributions(conn, subject))
					locks.add(pr.id);
			}
			for (const id of [...locks].sort())
				await readContribution(conn, id, true);
		}
		const now = new Date().toISOString();
		const preparedChanges = await prepareChanges(conn, changes);
		const freshEvidence = await refreshArticleLinkEvidence(conn, {
			changes: preparedChanges,
			evidence,
		});
		const item: Contribution = {
			id: randomUUID(),
			number: 0,
			kind: input.kind as Contribution["kind"],
			state: "open",
			title,
			description,
			author: actor,
			revisionAuthor: actor,
			assignee,
			...(scope ? { scope } : {}),
			evidence: freshEvidence,
			changes: preparedChanges,
			issueId,
			revision: 1,
			version: 1,
			events: [],
			createdAt: now,
			updatedAt: now,
			closeIssue: input.closeIssue !== false,
			provenance,
			apiVersion: CONTRIBUTION_API_VERSION,
		};
		if (draftMaster) {
			const subjects = await loadContributionSubjects(conn, item);
			if (hasSubject(subjects, draftMaster)) {
				for (const subject of subjects) {
					if (!hasSubject(draftSubjects, subject)) continue;
					const joined = await appendPreparedWork(
						conn,
						subject,
						() => preparedChanges,
						freshEvidence,
						description,
						actor,
						prelockedPrIds,
					);
					if (joined.status === "appended" || joined.status === "unchanged")
						return recordAdditionalIssue(
							conn,
							joined.contribution,
							issueId,
							item.closeIssue,
						);
					if (joined.status === "conflict") throw new Error(joined.reason);
				}
			}
		}
		addEvent(item, actor, "created", "");
		await queueAssignedContributionAgent(conn, item, actor, "assignment", [
			item.events[0].id,
		]);
		return insertContribution(conn, item);
	};
	return existingConn
		? create(existingConn)
		: withContributions(create).then(wakeAgent);
}

function editedIssueLinks(
	item: Contribution,
	value: unknown,
): Contribution["issueLinks"] {
	if (value === undefined) return item.issueLinks;
	if (item.kind !== "pr" || !Array.isArray(value))
		throw new Error(
			"Issue closure choices require a PR and an array of linked issues",
		);

	const updates = new Map<string, boolean>();
	const linkedIds = new Set(item.issueLinks?.map(({ issueId }) => issueId));
	for (const input of value) {
		const link = record(input);
		rejectUnknown(link, ["issueId", "closeOnMerge"]);
		const issueId = uuidField(link.issueId, "issueId");
		if (!linkedIds.has(issueId) || updates.has(issueId))
			throw new Error(
				"Issue closure choices must identify distinct linked issues",
			);
		if (typeof link.closeOnMerge !== "boolean")
			throw new Error("closeOnMerge must be boolean");
		updates.set(issueId, link.closeOnMerge);
	}

	return item.issueLinks?.map((link) => ({
		...link,
		closeOnMerge: updates.get(link.issueId) ?? link.closeOnMerge,
	}));
}

export async function editContribution(
	raw: unknown,
	actor: Contributor,
): Promise<Contribution> {
	const input = record(raw),
		id = uuidField(input.id, "id");
	const title = textField(input.title, "title"),
		description = textField(input.description, "description", 20000);
	const evidence = validateEvidence(input.evidence ?? []);
	return withContributions(async (conn) => {
		const item = await readContribution(conn, id, true);
		assertVersion(item, input.version);
		if (item.state !== "open") throw new Error("Reopen before editing");
		const issueLinks = editedIssueLinks(item, input.issueLinks);
		const closeIssue =
			input.closeIssue === undefined
				? item.closeIssue
				: input.closeIssue !== false;
		const scope =
			input.scope === undefined ? item.scope : validateIssueScope(input.scope);
		if (item.kind !== "issue" && scope)
			throw new Error("Only issues support a change scope");
		const changes =
			item.kind === "pr"
				? await prepareChanges(conn, editedChanges(item, input.changes), {
						// Existing proposals may retain operations satisfied by another
						// merge. Re-read all bases and references while allowing no-ops.
						refresh: true,
						previous:
							item.reviewDraft?.changes ??
							(item.changes[0]?.kind === "article_mentions"
								? item.changes
								: undefined),
					})
				: [];
		if (item.kind === "pr" && evidence.length === 0)
			throw new Error("PRs require evidence");
		const freshEvidence = await refreshArticleLinkEvidence(conn, {
			changes,
			evidence,
		});
		const assignee =
			input.assignee === undefined
				? item.assignee
				: validateAssignee(input.assignee);
		const assignmentChanged = !sameState(item.assignee, assignee);
		const contentChanged = !sameState(
			{
				title: item.title,
				description: item.description,
				evidence: item.evidence,
				changes: item.changes,
				closeIssue: item.closeIssue,
				issueLinks: item.issueLinks,
				scope: item.scope,
			},
			{
				title,
				description,
				evidence: freshEvidence,
				changes,
				closeIssue,
				issueLinks,
				scope,
			},
		);
		if (item.articleLinkMerge && !contentChanged)
			assertNoArticleLinkMerge(item);
		if (!contentChanged && !assignmentChanged) return item;
		if (assignmentChanged) {
			cancelGeneration(item, "The issue assignee changed");
			item.assignee = assignee;
			addEvent(item, actor, "assigned", assigneeLabel(assignee));
		}
		if (!contentChanged) {
			await queueAssignedContributionAgent(conn, item, actor, "assignment", [
				item.events[item.events.length - 1].id,
			]);
			return saveContribution(conn, item);
		}
		const heldReview = item.reviewDraft
			? [...item.events]
					.reverse()
					.find(
						(event) =>
							event.kind === "changes_requested" &&
							event.revision === item.revision,
					)
			: undefined;
		rememberRevision(item);
		if (item.articleLinkMerge) {
			addEvent(
				item,
				actor,
				"comment",
				`ניסיון מיזוג ${item.articleLinkMerge.id} נשמר בהיסטוריה. העריכה קראה מחדש את המצב בפועל; נדרש אישור להשוואה החדשה.`,
			);
			delete item.articleLinkMerge;
		}
		item.title = title;
		cancelGeneration(
			item,
			"The issue was edited after generation was requested",
		);
		item.description = description;
		item.scope = scope;
		item.evidence = freshEvidence;
		item.changes = changes;
		if (item.reviewDraft) delete item.deferredContentMerge;
		delete item.reviewDraft;
		delete item.domainConflict;
		delete item.subjectConflict;
		item.revisionAuthor = actor;
		item.apiVersion = CONTRIBUTION_API_VERSION;
		if (changes.length !== 0) delete item.apiMigration;
		item.closeIssue = closeIssue;
		if (issueLinks) item.issueLinks = issueLinks;
		item.revision += 1;
		addEvent(item, actor, "edited", "העדכון מבטל אישורים של גרסאות קודמות");
		await queueAssignedContributionAgent(conn, item, actor, "edit", [
			item.events[item.events.length - 1].id,
			...(heldReview ? [heldReview.id] : []),
		]);
		return saveContribution(conn, item);
	}).then(wakeAgent);
}

/** Human recovery is an authored edit. Recapture authoritative base states and
 * names instead of trusting editable before/labels from the raw sequence. */
export async function recoverContributionSequence(
	raw: unknown,
	actor: Contributor,
): Promise<Contribution> {
	const input = record(raw),
		id = uuidField(input.id, "id");
	if (input.apiVersion !== CONTRIBUTION_API_VERSION)
		throw new Error("Recovery must target the latest API version");
	if (!Array.isArray(input.sequence) || input.sequence.length > 40)
		throw new Error("Recovery requires at most 40 operations");
	// Recovery accepts current operation inputs; stored bases/preconditions are
	// discarded and recaptured authoritatively after the PR lock is acquired.
	const sequence = input.sequence.map((raw) => record(raw, "operation"));
	const changes = validateChanges(
		sequence.map(({ kind, targetId, after }) => ({ kind, targetId, after })),
	);
	return withContributions(async (conn) => {
		const item = await readContribution(conn, id, true);
		assertVersion(item, input.version);
		if (item.state !== "open" || !migrationBlocked(item) || item.reviewDraft)
			throw new Error(
				"Only an incompatible open PR without a held draft can be recovered",
			);
		rememberRevision(item);
		delete item.articleLinkMerge;
		item.changes = await prepareChanges(conn, changes);
		delete item.domainConflict;
		delete item.subjectConflict;
		try {
			item.evidence = await refreshArticleLinkEvidence(conn, item);
		} catch (error) {
			if (error && typeof error === "object" && "code" in error) throw error;
			// Recover the executable vocabulary first so the ordinary editor can
			// repair obsolete evidence. Do not trap a gray PR behind its raw-only UI.
			item.domainConflict =
				error instanceof Error
					? error.message
					: "Structured evidence requires repair";
		}
		item.revisionAuthor = actor;
		item.apiVersion = CONTRIBUTION_API_VERSION;
		delete item.apiMigration;
		item.revision++;
		addEvent(
			item,
			actor,
			"edited",
			"רצף הפעולות שוחזר ידנית. הרצף הקודם נשמר בהיסטוריה; נדרש אישור לגרסה הערוכה.",
		);
		await queueAssignedContributionAgent(conn, item, actor, "edit", [
			item.events[item.events.length - 1].id,
		]);
		return saveContribution(conn, item);
	}).then(wakeAgent);
}

async function redispatchContributionReview(
	id: string,
	input: Record<string, unknown>,
	actor: Contributor,
): Promise<Contribution> {
	if (actor.kind !== "human" || !actor.isDoradsoft)
		throw new Error("רק doradsoft יכול לשלוח מחדש בקשת שינויים לסוכן.");
	const reviewEventId = uuidField(input.reviewEventId, "reviewEventId");
	const result = await withContributions(async (conn) => {
		const item = await readContribution(conn, id, true);
		const dispatch = contributionReviewDispatch(item);
		if (!dispatch || dispatch.review.id !== reviewEventId)
			throw new Error(
				"בקשת השינויים כבר אינה זמינה לשליחה. יש לרענן את ההצעה ולבדוק את השיוך ואת מצב הסקירה.",
			);
		// Concurrent clicks can arrive with the version from before the handoff.
		// Return the existing work under the same lock without waking it again.
		if (dispatch.status !== "retryable") return { item, dispatched: false };
		assertVersion(item, input.version);
		if (
			!(await queueAssignedContributionAgent(conn, item, actor, "manual", [
				reviewEventId,
			]))
		)
			throw new Error(
				"הבקשה לא נשלחה. יש לשייך את ההצעה לסוכן זמין ולנסות שוב.",
			);
		return { item: await saveContribution(conn, item), dispatched: true };
	});
	return result.dispatched ? wakeAgent(result.item) : result.item;
}

export async function updateContribution(
	raw: unknown,
	actor: Contributor,
): Promise<Contribution> {
	const input = record(raw),
		id = uuidField(input.id, "id");
	if (input.action === "redispatch_review")
		return redispatchContributionReview(id, input, actor);
	return withContributions(async (conn) => {
		const item = await readContribution(conn, id, true);
		assertVersion(item, input.version);
		if (input.action !== "comment") assertNoArticleLinkMerge(item);
		if (input.action === "comment") {
			if (actor.kind === "human")
				await reconcileInterruptedArticleFeedback(conn, item);
			addEvent(item, actor, "comment", textField(input.body, "comment", 10000));
			if (actor.kind === "human")
				await queueAssignedContributionAgent(conn, item, actor, "comment", [
					item.events[item.events.length - 1].id,
				]);
		} else if (input.action === "assign") {
			if (item.state !== "open")
				throw new Error("Only open items can be assigned");
			const assignee = validateAssignee(input.assignee);
			if (!sameState(item.assignee, assignee))
				cancelGeneration(item, "The issue assignee changed");
			item.assignee = assignee;
			addEvent(item, actor, "assigned", assigneeLabel(item.assignee));
			await queueAssignedContributionAgent(conn, item, actor, "assignment", [
				item.events[item.events.length - 1].id,
			]);
		} else if (
			input.action === "approve" ||
			input.action === "request_changes"
		) {
			if (item.kind !== "pr" || item.state !== "open")
				throw new Error("Only open PRs can be reviewed");
			if (actor.kind !== "human" || !actor.isDoradsoft)
				throw new Error("Only doradsoft can approve or request changes");
			if (input.action === "approve" && item.reviewDraft)
				throw new Error(
					"Supply replacements for the dismissed required values before approval",
				);
			addEvent(
				item,
				actor,
				input.action === "approve" ? "approved" : "changes_requested",
				typeof input.body === "string" ? input.body.trim().slice(0, 10000) : "",
			);
			if (input.action === "request_changes")
				await queueAssignedContributionAgent(conn, item, actor, "comment", [
					item.events[item.events.length - 1].id,
				]);
		} else if (input.action === "dismiss_changes") {
			await dismissReviewedChanges(conn, item, input, actor);
			if (
				item.state === "open" &&
				!item.reviewDraft &&
				item.deferredContentMerge
			) {
				const { refreshDeferredContributionBase } = await import(
					"./contribution-rebases.server"
				);
				await refreshDeferredContributionBase(conn, item);
				return item;
			}
		} else if (input.action === "run_agent") {
			if (
				actor.kind !== "human" ||
				!(await queueAssignedContributionAgent(conn, item, actor, "manual"))
			) {
				throw new Error(
					"Run an agent on an open issue or PR assigned to an LLM",
				);
			}
		} else if (input.action === "queue_generation") {
			if (item.generation?.task)
				throw new Error("Use run_agent for registered agent work");
			if (
				item.kind !== "issue" ||
				item.state !== "open" ||
				item.assignee.kind !== "local_llm" ||
				actor.kind !== "human"
			)
				throw new Error(
					"Queue generation for an open issue assigned to Local LLM",
				);
			if (!item.evidence.length)
				throw new Error("Add evidence before requesting generation");
			if (
				item.generation &&
				(item.generation.status === "queued" ||
					(item.generation.status === "running" &&
						Date.parse(item.generation.leaseExpiresAt ?? "") > Date.now()))
			)
				throw new Error("Local generation is already queued or running");
			item.generation = {
				id: randomUUID(),
				status: "queued",
				requestedAt: new Date().toISOString(),
				requestedBy: actor.id,
				attempts: 0,
				apiVersion: CONTRIBUTION_API_VERSION,
				worker: null,
				model: null,
				leaseHash: null,
				leaseExpiresAt: null,
				claimedVersion: null,
				contextHash: null,
				outputHash: null,
				prIds: [],
				error: null,
			};
			addEvent(
				item,
				actor,
				"generation_queued",
				"נשלח לעובד Local LLM בתחנת העבודה",
			);
		} else if (input.action === "close") {
			closeReviewedContribution(item, actor);
		} else if (input.action === "reopen") {
			if (item.state !== "closed")
				throw new Error("Only closed items can reopen");
			rememberRevision(item);
			item.state = "open";
			item.revision += 1;
			addEvent(item, actor, "reopened", "");
			await queueAssignedContributionAgent(conn, item, actor, "reopen", [
				item.events[item.events.length - 1].id,
			]);
		} else {
			throw new Error("Unsupported issue/PR action");
		}
		return saveContribution(conn, item);
	}).then(wakeAgent);
}

function normalizeLegacyPlaceCoordinateStrings(
	state: ChangeState | null,
): ChangeState | null {
	if (!state) return state;
	let normalized: ChangeState | null = null;
	for (const key of ["latitude", "longitude"]) {
		const value = state[key];
		// mysql2 surfaced DECIMAL columns as strings when older snapshots were
		// captured. Only well-formed decimal notation is normalized; every other
		// value keeps its strict canonical comparison.
		if (typeof value !== "string" || !/^-?\d+(?:\.\d+)?$/.test(value)) continue;
		normalized ??= { ...state };
		normalized[key] = Number(value);
	}
	return normalized ?? state;
}

function sameStateAfterPlacePolygonUpgrade(
	kind: string,
	current: ChangeState | null,
	reviewed: ChangeState | null,
): boolean {
	const placeKind = kind === "place" || kind === "place_identification";
	const normalizedCurrent = placeKind
		? normalizeLegacyPlaceCoordinateStrings(current)
		: current;
	const normalizedReviewed = placeKind
		? normalizeLegacyPlaceCoordinateStrings(reviewed)
		: reviewed;
	const comparableCurrent =
		placeKind &&
		normalizedCurrent &&
		normalizedCurrent.polygon === null &&
		normalizedReviewed &&
		!Object.hasOwn(normalizedReviewed, "polygon")
			? Object.fromEntries(
					Object.entries(normalizedCurrent).filter(
						([key]) => key !== "polygon",
					),
				)
			: normalizedCurrent;
	return sameState(comparableCurrent, normalizedReviewed);
}

async function applyReviewedChanges(
	conn: PoolConnection,
	item: Contribution,
): Promise<void> {
	await assertDistinctContributionAliases(conn, item.changes);
	// Stable ordering prevents two PRs touching overlapping rows from locking
	// their target sets in opposite orders. All freshness checks precede writes.
	const changes = [...item.changes].sort((a, b) =>
		`${a.kind}:${a.targetId}`.localeCompare(`${b.kind}:${b.targetId}`),
	);
	for (const change of changes) {
		const current = await readChangeState(
			conn,
			change.kind,
			change.targetId,
			change.after ?? change.before,
		);
		// Match preparation's entity -> person -> MAIN-name lock order.
		await assertMetadataNames(conn, change);
		if (
			change.sourceTarget &&
			!sameStateAfterPlacePolygonUpgrade(
				change.sourceTarget.kind,
				await readContributionSourceFact(
					conn,
					change.sourceTarget.kind,
					change.sourceTarget.id,
				),
				change.sourceTarget.state,
			)
		)
			throw new Error(
				"Conflict: the cited fact changed. Refresh the source proposal before merging.",
			);
		if (!sameStateAfterPlacePolygonUpgrade(change.kind, current, change.before))
			throw new Error(
				`Conflict: ${change.kind} changed since this PR was prepared. Edit the PR to review a fresh diff.`,
			);
	}
	for (const change of [...changes].sort(
		(a, b) => contributionApplyRank(a) - contributionApplyRank(b),
	))
		if (contributionHasEffect(change))
			await applyChange(conn, change, `contribution-pr:${item.number}`);
}

export async function mergeContribution(
	raw: unknown,
	actor: Contributor,
): Promise<Contribution> {
	const input = record(raw),
		id = uuidField(input.id, "id");
	let prepared = await withContributions(async (conn) => {
		return readCurrentContribution(conn, id, (current) =>
			assertVersion(current, input.version),
		);
	});
	if (isArticleLinkPr(prepared)) {
		// A rolling deployment may receive a manual/agent PR before startup
		// backfill finishes. Fence the retired writers before canonical calls;
		// DDL stays outside every contribution transaction (implicit commit).
		const { ensureArticleLinkPromotionSchema } = await import(
			"./contribution-article-import.server"
		);
		await ensureArticleLinkPromotionSchema();
		await ensureDedicationExpirySnapshots();
		prepared = await withContributions(async (conn) => {
			const item = await readContribution(conn, id, true);
			assertVersion(item, prepared.version);
			assertMergeAllowed(item);
			if (!item.articleLinkMerge) {
				await assertArticleLinkMergeBase(conn, item);
				item.articleLinkMerge = {
					id: randomUUID(),
					revision: item.revision,
					startedAt: new Date().toISOString(),
				};
				// Commit recovery intent only after old writers have drained and
				// the reviewed base has been compared against their final state.
				await saveContribution(conn, item);
			}
			return item;
		});
	}
	if (prepared.changes[0]?.kind === "article_mentions") {
		assertMergeAllowed(prepared);
		await ensureArticleSearchQueue();
	}
	let merged = await withContributions(async (conn) => {
		// Lock every linked issue before the PR, in a consistent order.
		const issues = [];
		const links = contributionIssueLinks(prepared).sort((a, b) =>
			a.issueId.localeCompare(b.issueId),
		);
		for (const link of links) {
			const issue = await readContribution(conn, link.issueId, true);
			issues.push({ issue, closeOnMerge: link.closeOnMerge });
		}
		const item = await readContribution(conn, id, true);
		// Preparation may migrate the API or reconcile deferred comparisons.
		// Any later authored edit/review still requires the caller to reload.
		assertVersion(item, prepared.version);
		assertMergeAllowed(item);
		if (isArticleLinkPr(item)) await applyReviewedArticleLinks(conn, item);
		else await applyReviewedChanges(conn, item);
		item.state = "merged";
		cancelGeneration(item, "The PR was merged");
		delete item.articleLinkMerge;
		item.rebasePending = true;
		addEvent(
			item,
			actor,
			"merged",
			`${item.changes.filter(contributionHasEffect).length} שינויים הוחלו`,
		);
		await saveContribution(conn, item);
		for (const { issue, closeOnMerge } of issues) {
			if (!closeOnMerge || issue.state !== "open") continue;
			issue.state = "closed";
			cancelGeneration(issue, "The linked PR was merged");
			addEvent(issue, actor, "closed", `מוזג ב-PR #${item.number}`);
			await saveContribution(conn, issue);
		}
		return item;
	});
	try {
		const { resumePendingContributionRebases } = await import(
			"./contribution-rebases.server"
		);
		await resumePendingContributionRebases();
		merged = await withContributions((conn) =>
			readContribution(conn, merged.id),
		);
	} catch (error) {
		console.error(
			"Content merged; pending comparison refresh remains queued",
			error instanceof Error ? error.message : "unknown error",
		);
	}
	// Invalidate only after committing; a website read must see merged data.
	if (isArticleLinkPr(merged)) {
		await invalidateMergedArticleLinks(merged);
		return merged;
	}
	const [articleReferenceChange] = merged.changes;
	if (articleReferenceChange?.kind === "article_mentions") {
		await revalidateWebsite([
			articleChange({
				id: Number(articleReferenceChange.targetId),
				perekIds: [Number(articleReferenceChange.before?.perekId)],
				authorIds: [Number(articleReferenceChange.before?.authorId)],
			}),
		]);
		return merged;
	}
	try {
		const people = new Set<string>(),
			entities = new Set<string>(),
			places = new Set<string>();
		for (const change of merged.changes) {
			if (change.kind === "metadata") entities.add(change.targetId);
			if (change.kind === "place_profile" && !change.after?.entry)
				places.add(change.targetId);
			for (const state of [change.before, change.after]) {
				for (const key of ["parentId", "childId", "person1Id", "person2Id"])
					if (typeof state?.[key] === "string") people.add(state[key]);
				if (typeof state?.placeId === "string") places.add(state.placeId);
			}
		}
		if (places.size) {
			const rows = await query<{ entity_id: string }>(
				`SELECT entity_id FROM tanahpedia_place WHERE id IN (${[...places].map(() => "?").join(",")})`,
				[...places],
			);
			for (const row of rows) entities.add(row.entity_id);
		}
		const requests = await Promise.all([
			pediaChangesForPersons([...people]),
			pediaChangesForEntities([...entities]),
			pediaChangesForEntryIds(
				merged.changes
					.filter(
						(change) =>
							change.kind === "entry" ||
							(change.kind === "place_profile" && change.after?.entry != null),
					)
					.map((change) => change.targetId),
			),
		]);
		await revalidateWebsite(
			merged.changes.some(
				(c) =>
					![
						"parent_child",
						"union",
						"place",
						"metadata",
						"entry",
						"place_profile",
					].includes(c.kind),
			)
				? pediaInvalidation()
				: requests.flat(),
		);
	} catch {
		// Content is already committed. A scoped-resolution failure must not
		// report a failed merge or leave the affected pages cached indefinitely.
		console.error(
			"PR merged; scoped cache resolution failed, applying full pedia invalidation",
		);
		await revalidateWebsite(pediaInvalidation());
	}
	return merged;
}

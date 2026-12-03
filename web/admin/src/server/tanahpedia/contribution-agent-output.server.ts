import { canonicalJson } from "~/lib/canonical-json";
import { latestContributionAgentResponses } from "~/lib/tanahpedia/contribution-agent-responses";
import type { ContributionAgentResponse } from "~/lib/tanahpedia/contribution-agents";
import { validatePlaceProfile } from "~/lib/tanahpedia/contribution-place-profile";
import { derivePreservationConstraints } from "~/lib/tanahpedia/contribution-preservation-constraints";
import { deriveVerbatimFieldConstraints } from "~/lib/tanahpedia/contribution-verbatim-constraints";
import {
	assertIssueScopeChanges,
	type ChangeInput,
	type Contribution,
	latestContributionReview,
	type ReviewedChange,
	record,
	textField,
	uuidField,
	validateChanges,
} from "~/lib/tanahpedia/contributions";
import {
	assertAgentPlaceEvidence,
	materializeAgentPlaceChanges,
} from "./contribution-agent-place-profiles.server";
import {
	assertGeneratedReferences,
	contributionOutputSchema,
	type ModelCatalogue,
} from "./contribution-llm.server";

export const CONTRIBUTION_VERBATIM_ACKNOWLEDGEMENT =
	"הנוסח המדויק שהתבקש נשמר בשדה.";

export function pendingContributionAgentComments(item: Contribution): string[] {
	const responses = latestContributionAgentResponses(item.events);
	return item.events
		.filter(
			(event) =>
				event.actor.kind === "human" &&
				["comment", "changes_requested"].includes(event.kind) &&
				responses.get(event.id)?.status !== "addressed",
		)
		.map((event) => event.id);
}

export function contributionAgentVerbatimConstraints(item: Contribution) {
	if (item.kind !== "pr") return [];
	const pending = new Set(pendingContributionAgentComments(item));
	return deriveVerbatimFieldConstraints(
		item.events.filter(
			(event) => event.actor.kind === "human" && pending.has(event.id),
		),
		item,
	);
}

export function contributionAgentPreservationConstraints(item: Contribution) {
	if (item.kind !== "pr") return [];
	const pending = new Set(pendingContributionAgentComments(item));
	return derivePreservationConstraints(
		item.events.filter(
			(event) => event.actor.kind === "human" && pending.has(event.id),
		),
	);
}

/** An exact entry-title-only review does not ask the model to rebuild the place. */
function reviewedPlaceEntryTitle(item: Contribution, commentId: string) {
	if (item.changes.length !== 1) return;
	const [change] = item.changes;
	if (change.kind !== "place_profile") return;
	const review = latestContributionReview(item);
	if (
		review?.kind !== "changes_requested" ||
		review.id !== commentId ||
		!review.actor.isDoradsoft
	)
		return;
	const [field, instruction, ...extra] = review.body.trim().split(/\r?\n/u);
	if (field.trim() !== "כותרת הערך" || !instruction || extra.length) return;
	const [previous, requested, ...remaining] =
		instruction.split(/\s*(?:->|→)\s*/u);
	if (!previous || !requested || remaining.length || requested.length > 255)
		return;
	const current = validatePlaceProfile(
		{ targetId: change.targetId, after: change.after },
		true,
	);
	const entry = current.after.entry;
	const title = requested.trim();
	if (
		!entry ||
		entry.title !== previous.trim() ||
		!title ||
		title === entry.title
	)
		return;
	return {
		title,
		change: {
			...current,
			after: { ...current.after, entry: { ...entry, title } },
		},
	};
}

function proposedOperations(
	changes: readonly (ChangeInput | ReviewedChange)[],
) {
	return changes.map(({ kind, targetId, after }) => ({
		kind,
		targetId,
		after,
	}));
}

export function assertContributionAgentPreservationResult(
	item: Contribution,
	result: {
		draft?: {
			title?: string;
			description?: string;
			evidence?: Contribution["evidence"];
			changes?: (ChangeInput | ReviewedChange)[];
		};
	},
) {
	const draft = result.draft;
	const changes = draft?.changes;
	const projectedChanges =
		changes === undefined ? undefined : proposedOperations(changes);
	for (const { field } of contributionAgentPreservationConstraints(item)) {
		const actual = field === "changes" ? projectedChanges : draft?.[field];
		if (actual === undefined) continue;
		const expected =
			field === "changes" ? proposedOperations(item.changes) : item[field];
		if (canonicalJson(actual) !== canonicalJson(expected))
			throw new Error(`The human requested preserving the current ${field}`);
	}
}

export function assertContributionAgentVerbatimResult(
	item: Contribution,
	result: {
		draft?: { title?: unknown; description?: unknown };
		responses: readonly ContributionAgentResponse[];
	},
) {
	for (const constraint of contributionAgentVerbatimConstraints(item)) {
		const addressed = result.responses.some(
			(response) =>
				constraint.commentIds.includes(response.commentId) &&
				response.status === "addressed",
		);
		if (
			(addressed || Object.hasOwn(result.draft ?? {}, constraint.field)) &&
			(result.draft?.[constraint.field] ?? item[constraint.field]) !==
				constraint.expected
		)
			throw new Error(
				"The agent did not preserve the human's requested exact text",
			);
		if (
			result.responses.some(
				(response) =>
					constraint.commentIds.includes(response.commentId) &&
					response.status === "addressed" &&
					response.body !== CONTRIBUTION_VERBATIM_ACKNOWLEDGEMENT,
			)
		)
			throw new Error(
				"The agent did not use the required exact-text acknowledgement",
			);
	}
}

export function contributionAgentResultSchema(
	item: Contribution,
	catalogue: ModelCatalogue,
) {
	const prs = contributionOutputSchema(
		catalogue,
		item.evidence.length,
		item.kind === "issue" ? item.scope : undefined,
		item.kind === "pr" ? item.changes : [],
	).properties.pullRequests;
	const preservesEmpty =
		item.kind === "pr" &&
		item.changes.length === 0 &&
		item.apiMigration?.status === "succeeded";
	const requiresNewOperations =
		item.kind === "pr" && item.changes.length === 0 && !preservesEmpty;
	const draft = {
		...prs.items,
		properties: {
			...prs.items.properties,
			changes: {
				...prs.items.properties.changes,
				minItems: preservesEmpty ? 0 : 1,
			},
		},
	};
	const verbatim = contributionAgentVerbatimConstraints(item);
	const preserved = contributionAgentPreservationConstraints(item);
	for (const { field } of preserved) {
		const property = field === "evidence" ? "evidenceIndexes" : field;
		const expected =
			field === "evidence"
				? item.evidence.map((_source, index) => index)
				: field === "changes"
					? proposedOperations(item.changes)
					: item[field];
		Object.assign(draft.properties, {
			[property]: {
				...draft.properties[property],
				...(field === "evidence" ? { minItems: item.evidence.length } : {}),
				const: expected,
			},
		});
	}
	for (const constraint of verbatim)
		Object.assign(draft.properties, {
			[constraint.field]: {
				...draft.properties[constraint.field],
				const: constraint.expected,
			},
		});
	const commentIds = pendingContributionAgentComments(item);
	const shared = {
		summary: { type: "string", minLength: 1, maxLength: 10000 },
		responses: {
			type: "array",
			minItems: item.kind === "pr" ? commentIds.length : 0,
			maxItems: commentIds.length,
			items: {
				type: "object",
				additionalProperties: false,
				required: ["commentId", "status", "body"],
				properties: {
					commentId: commentIds.length
						? { enum: commentIds }
						: { type: "string" },
					status: { enum: ["addressed", "needs_input"] },
					body: { type: "string", minLength: 1, maxLength: 10000 },
				},
			},
		},
	};
	const exactResponses = (outcome: string) => ({
		...shared.responses,
		items: {
			oneOf: commentIds.flatMap((commentId) => {
				const constraints = verbatim.filter((constraint) =>
					constraint.commentIds.includes(commentId),
				);
				const needsInput =
					outcome !== "revised" &&
					constraints.some(
						(constraint) => item[constraint.field] !== constraint.expected,
					);
				const response = shared.responses.items;
				const properties = {
					...response.properties,
					commentId: { const: commentId },
				};
				return constraints.length && !needsInput
					? [
							{
								...response,
								properties: {
									...properties,
									status: { const: "addressed" },
									body: {
										...properties.body,
										const: CONTRIBUTION_VERBATIM_ACKNOWLEDGEMENT,
									},
								},
							},
							{
								...response,
								properties: { ...properties, status: { const: "needs_input" } },
							},
						]
					: [
							{
								...response,
								properties: {
									...properties,
									status: needsInput
										? { const: "needs_input" }
										: properties.status,
								},
							},
						];
			}),
		},
	});
	const branch = (outcome: string, payload: Record<string, unknown> = {}) => ({
		type: "object",
		additionalProperties: false,
		required: ["outcome", "summary", "responses", ...Object.keys(payload)],
		properties: {
			outcome: { const: outcome },
			...shared,
			...payload,
			...(verbatim.length ? { responses: exactResponses(outcome) } : {}),
		},
	});
	return {
		type: "object",
		oneOf: [
			...(item.kind === "pr"
				? [
						branch("revised", {
							draft: {
								...draft,
								required: [
									...(requiresNewOperations ? ["changes"] : []),
									...verbatim
										.filter(
											(constraint) =>
												item[constraint.field] !== constraint.expected,
										)
										.map((constraint) => constraint.field),
								],
							},
						}),
					]
				: prs.items.properties.changes.items.oneOf.some(
							(variant) => variant.properties,
						)
					? [branch("implemented", { pullRequests: { ...prs, minItems: 1 } })]
					: []),
			branch("unchanged"),
			branch("clarification"),
		],
	};
}

export function parseContributionAgentResult(
	content: string,
	item: Contribution,
	catalogue: ModelCatalogue,
) {
	const output = record(JSON.parse(content), "agent result");
	const outcome = output.outcome;
	if (
		typeof outcome !== "string" ||
		!(
			item.kind === "issue"
				? ["implemented", "unchanged", "clarification"]
				: ["revised", "unchanged", "clarification"]
		).includes(outcome)
	)
		throw new Error("Invalid agent outcome");
	const allowedFields = [
		"outcome",
		"summary",
		"responses",
		item.kind === "issue" ? "pullRequests" : "draft",
	];
	if (Object.keys(output).some((key) => !allowedFields.includes(key)))
		throw new Error("Unsupported agent result field");
	const summary = textField(output.summary, "agent summary", 10000);
	const verbatim = contributionAgentVerbatimConstraints(item);
	const preserved = contributionAgentPreservationConstraints(item);
	const fieldText = (
		value: unknown,
		field: "title" | "description",
		max: number,
	) => {
		const validated = textField(value, field, max);
		if (
			![...verbatim, ...preserved].some(
				(constraint) => constraint.field === field,
			)
		)
			return validated;
		if (typeof value !== "string" || value.length > max)
			throw new Error(`${field}: exceeds maximum length`);
		return value;
	};
	const pending = pendingContributionAgentComments(item);
	if (!Array.isArray(output.responses) || output.responses.length > 1000)
		throw new Error("Agent responses are required");
	const seen = new Set<string>();
	const responses: ContributionAgentResponse[] = output.responses.map((raw) => {
		const response = record(raw, "agent response"),
			commentId = uuidField(response.commentId, "commentId");
		if (!pending.includes(commentId) || seen.has(commentId))
			throw new Error(
				"Agent response must reference a pending human comment exactly once",
			);
		if (
			Object.keys(response).some(
				(key) => !["commentId", "status", "body"].includes(key),
			) ||
			typeof response.status !== "string" ||
			!["addressed", "needs_input"].includes(response.status)
		)
			throw new Error("Invalid agent response");
		seen.add(commentId);
		if (
			response.status === "addressed" &&
			verbatim.some((constraint) =>
				constraint.commentIds.includes(commentId),
			) &&
			response.body !== CONTRIBUTION_VERBATIM_ACKNOWLEDGEMENT
		)
			throw new Error(
				"The agent did not use the required exact-text acknowledgement",
			);
		return {
			commentId,
			status: response.status as ContributionAgentResponse["status"],
			body: textField(response.body, "agent response", 10000),
		};
	});
	if (item.kind === "pr" && pending.some((id) => !seen.has(id)))
		throw new Error(
			"Respond to every pending human comment before completing the PR pass",
		);
	if (outcome !== "implemented" && output.pullRequests !== undefined)
		throw new Error("Only implemented issues may create PRs");
	if (outcome !== "revised" && output.draft !== undefined)
		throw new Error("Only revised PRs may contain a replacement draft");
	const pullRequests =
		outcome === "implemented" && Array.isArray(output.pullRequests)
			? output.pullRequests.map((proposal) => {
					const raw = record(proposal);
					const changes = materializeAgentPlaceChanges(
						raw.changes,
						item,
						catalogue,
					);
					if (item.scope)
						assertIssueScopeChanges(validateChanges(changes), item.scope);
					return changes === raw.changes ? proposal : { ...raw, changes };
				})
			: output.pullRequests;
	if (outcome === "implemented" && item.scope && !Array.isArray(pullRequests))
		throw new Error("Agent PRs are required");
	let draft:
		| {
				title?: string;
				description?: string;
				evidence?: Contribution["evidence"];
				changes?: ReturnType<typeof validateChanges>;
		  }
		| undefined;
	const correction =
		item.kind === "pr" &&
		outcome !== "clarification" &&
		pending.length === 1 &&
		responses[0]?.status === "addressed"
			? reviewedPlaceEntryTitle(item, pending[0])
			: undefined;
	if (correction) {
		const changes = validateChanges([correction.change]);
		assertGeneratedReferences(changes, catalogue, item.changes);
		assertAgentPlaceEvidence(changes, item.evidence);
		draft = { changes };
		responses[0].body = `כותרת הערך עודכנה ל"${correction.title}".`;
	} else if (outcome === "revised") {
		const raw = record(output.draft, "agent draft");
		if (
			item.changes.length === 0 &&
			item.apiMigration?.status !== "succeeded" &&
			(raw.changes === undefined ||
				(Array.isArray(raw.changes) && raw.changes.length === 0))
		)
			throw new Error(
				"An empty PR requires a successful API migration to preserve empty changes",
			);
		if (
			Object.keys(raw).some(
				(key) =>
					!["title", "description", "evidenceIndexes", "changes"].includes(key),
			)
		)
			throw new Error("Unsupported agent draft field");
		draft = {};
		if (raw.title !== undefined)
			draft.title = fieldText(raw.title, "title", 255);
		if (raw.description !== undefined)
			draft.description = fieldText(raw.description, "description", 20000);
		if (raw.evidenceIndexes !== undefined) {
			if (
				!Array.isArray(raw.evidenceIndexes) ||
				(!raw.evidenceIndexes.length && item.evidence.length !== 0) ||
				raw.evidenceIndexes.some(
					(index) =>
						!Number.isInteger(index) ||
						index < 0 ||
						index >= item.evidence.length,
				)
			)
				throw new Error("The agent cited evidence not supplied by the PR");
			draft.evidence = item.evidence.filter((_source, index) =>
				(raw.evidenceIndexes as number[]).includes(index),
			);
		}
		if (raw.changes !== undefined) {
			draft.changes =
				item.changes.length === 0 &&
				item.apiMigration?.status === "succeeded" &&
				Array.isArray(raw.changes) &&
				raw.changes.length === 0
					? []
					: validateChanges(
							materializeAgentPlaceChanges(raw.changes, item, catalogue),
						);
			assertGeneratedReferences(draft.changes, catalogue, item.changes);
			const citations = new Set(item.evidence.map((source) => source.citation));
			for (const change of draft.changes)
				for (const field of [
					"sourceCitation",
					"personSourceCitation",
					"sourceText",
				]) {
					const value =
						change.after &&
						(change.after as unknown as Record<string, unknown>)[field];
					if (value && !citations.has(String(value)))
						throw new Error(
							"The agent invented a citation not supplied by the PR",
						);
				}
		}
		assertAgentPlaceEvidence(
			draft.changes ?? item.changes,
			draft.evidence ?? item.evidence,
		);
	}
	assertContributionAgentVerbatimResult(item, { draft, responses });
	assertContributionAgentPreservationResult(item, { draft });
	return {
		outcome: (correction ? "revised" : outcome) as
			| "implemented"
			| "revised"
			| "clarification"
			| "unchanged",
		...(correction ? { exactPlaceEntryChange: correction.change } : {}),
		summary: correction ? responses[0].body : summary,
		responses,
		draft,
		pullRequests,
	};
}

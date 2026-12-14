import { latestContributionAgentResponses } from "./contribution-agent-responses";
import { migrationBlocked } from "./contribution-api";
import {
	agentForDefaultReviewAssignee,
	type Contribution,
	latestContributionReview,
} from "./contributions";

export function contributionReviewDispatch(
	item: Contribution,
	now = Date.now(),
) {
	if (
		item.kind !== "pr" ||
		item.state !== "open" ||
		item.reviewDraft ||
		item.articleLinkMerge ||
		migrationBlocked(item) ||
		(item.assignee.kind !== "local_llm" &&
			item.assignee.kind !== "aws_llm" &&
			!agentForDefaultReviewAssignee(item))
	)
		return;

	const job = item.generation;
	const current = latestContributionReview(item);
	// A review held until a required replacement was supplied may have
	// moved with its job to the new revision.
	const carried =
		!current && job?.triggerEventIds?.length
			? [...item.events]
					.reverse()
					.find(
						(event) =>
							event.kind === "changes_requested" &&
							job.triggerEventIds?.includes(event.id),
					)
			: undefined;
	const review =
		current ?? (carried && latestContributionReview(item, carried.revision));
	if (
		review?.kind !== "changes_requested" ||
		(!current && review.id !== carried?.id)
	)
		return;

	const active =
		job?.status === "queued" ||
		(job?.status === "running" && Date.parse(job.leaseExpiresAt ?? "") > now);
	const response = latestContributionAgentResponses(item.events).get(review.id);
	const responded =
		response?.status === "addressed" ||
		(job?.status === "needs_input" && job.result?.outcome === "clarification");
	return {
		review,
		status: responded ? "responded" : active ? "active" : "retryable",
	} as const;
}

export function retryableContributionReview(item: Contribution) {
	const dispatch = contributionReviewDispatch(item);
	return dispatch?.status === "retryable" ? dispatch.review : undefined;
}

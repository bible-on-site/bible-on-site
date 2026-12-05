import { Link } from "@tanstack/react-router";
import type {
	ContributionAgentResponse,
	ContributionAgentSummary,
} from "~/lib/tanahpedia/contribution-agents";
import type {
	Contribution,
	ContributionDetail,
	ContributionEvent,
	ContributionGeneration,
} from "~/lib/tanahpedia/contributions";

export { latestContributionAgentResponses as latestAgentResponses } from "~/lib/tanahpedia/contribution-agent-responses";

export function isAgentAssigned(item: Contribution): boolean {
	return item.assignee.kind === "local_llm" || item.assignee.kind === "aws_llm";
}

const STATUS: Record<ContributionGeneration["status"], string> = {
	queued: "העבודה נמצאת בתור",
	running: "הסוכן מטפל בדיון",
	completed: "הסוכן סיים את העבודה",
	needs_input: "הסוכן ממתין להבהרה",
	failed: "עבודת הסוכן נכשלה",
	cancelled: "עבודת הסוכן בוטלה",
};
const TRIGGER: Record<
	NonNullable<ContributionGeneration["trigger"]>,
	string
> = {
	assignment: "שיוך לסוכן",
	comment: "תגובה חדשה",
	edit: "עריכת הדיון",
	reopen: "פתיחת הדיון מחדש",
	manual: "הפעלה נוספת",
};

function activeWorkStatus(
	state: Contribution["state"],
	status: ContributionGeneration["status"],
): ContributionGeneration["status"] {
	return state !== "open" && (status === "queued" || status === "running")
		? "cancelled"
		: status;
}

export function agentReviewHandoff(
	item: ContributionDetail,
	event: ContributionEvent,
	previous: ContributionEvent | undefined,
	agents: ContributionAgentSummary[],
) {
	if (event.kind !== "generation_queued" || !event.run) return;
	const { jobId, agentId } = event.run;
	const generation =
		item.generation?.id === jobId ? item.generation : undefined;
	const metadata = event.agentReviewHandoff;
	const followsReview =
		previous?.kind === "changes_requested" &&
		previous.revision === event.revision &&
		previous.actor.id === event.actor.id;
	if (
		!metadata &&
		(generation?.triggerEventIds
			? !item.events.some(
					({ id, kind }) =>
						kind === "changes_requested" &&
						generation.triggerEventIds?.includes(id),
				)
			: !followsReview)
	)
		return;
	const live =
		item.agentRunStatus?.id === jobId ? item.agentRunStatus : undefined;
	const current = live?.status ?? generation?.status;
	const status = current && activeWorkStatus(item.state, current);
	const expired =
		!live &&
		status === "running" &&
		!(Date.parse(generation?.leaseExpiresAt ?? "") > Date.now());
	const agentName =
		metadata?.agentName ??
		live?.agentName ??
		agents.find((agent) => agent.id === agentId)?.name ??
		(item.author.id === `agent:${agentId}` ? item.author.name : null) ??
		(generation?.provider === "aws_llm" ? "AWS LLM" : "Local LLM");
	const enqueued =
		metadata?.enqueued ?? event.body === "המשימה נשלחה לסוכן המשויך";
	const label = expired
		? "ממתין לעובד זמין להמשך הטיפול"
		: status === "queued" && live?.queuePosition != null
			? `מקום ${live.queuePosition} בתור`
			: status === "needs_input" && !enqueued
				? "נדרשת הגדרת הסוכן"
				: status
					? STATUS[status]
					: item.events.some(
								({ kind, run }) =>
									kind === "agent_response" && run?.jobId === jobId,
							)
						? "הסוכן הגיב"
						: "העבודה הוחלפה";
	const failure = status === "failed" ? generation?.error : undefined;
	return { agentName, enqueued, label, failure };
}

export function AgentWorkStatus({
	item,
	agents = [],
	proposals = [],
	showProposals = true,
	showError = true,
	detailSearch,
}: {
	item: Contribution;
	agents?: ContributionAgentSummary[];
	proposals?: Contribution[];
	showProposals?: boolean;
	showError?: boolean;
	detailSearch?: Record<string, unknown>;
}) {
	const job = item.generation;
	if (!job) return null;
	const status = activeWorkStatus(item.state, job.status);
	const expired =
		status === "running" &&
		!(Date.parse(job.leaseExpiresAt ?? "") > Date.now());
	const agent = agents.find((candidate) => candidate.id === job.agentId);
	return (
		<section
			className="contribution-card contribution-card-body contribution-agent-work"
			aria-label="פעילות הסוכן"
		>
			<strong role="status">
				{expired ? "ממתין לעובד זמין להמשך הטיפול" : STATUS[status]}
			</strong>
			{status === "queued" && (
				<p className="contribution-muted">
					{(job.provider ??
						(item.assignee.kind === "aws_llm" ? "aws_llm" : "local_llm")) ===
					"local_llm"
						? "הבקשה תישאר בתור עד שהעובד בתחנת העבודה יתחבר."
						: "הסוכן יקבל את הפנייה או ההצעה, השינויים והדיון המלא."}
				</p>
			)}
			<p className="contribution-muted">
				{agent?.name ?? (job.provider === "aws_llm" ? "AWS LLM" : "Local LLM")}
				{job.model && (
					<>
						{" "}
						· <bdi>{job.model}</bdi>
					</>
				)}
				{job.bundleVersion && (
					<>
						{" "}
						· הוראות וכלים <bdi>{job.bundleVersion}</bdi>
					</>
				)}
			</p>
			{job.worker && (
				<p className="contribution-muted">
					עובד: <bdi>{job.worker}</bdi>
				</p>
			)}
			{job.trigger && (
				<p className="contribution-muted">
					הופעל בעקבות {TRIGGER[job.trigger]}
				</p>
			)}
			{Boolean(job.triggerEventIds?.length) && (
				<p className="contribution-agent-links">
					הקשר לעבודה:{" "}
					{job.triggerEventIds?.map((id, index) => {
						const hash = `contribution-event-${encodeURIComponent(id)}`;
						const label = `אירוע ${index + 1}`;
						const params = { number: String(item.number) };
						return item.kind === "pr" ? (
							<Link
								className="contribution-link"
								key={id}
								to="/pr/$number"
								params={params}
								search={detailSearch}
								hash={hash}
							>
								{label}
							</Link>
						) : (
							<Link
								className="contribution-link"
								key={id}
								to="/issue/$number"
								params={params}
								search={detailSearch}
								hash={hash}
							>
								{label}
							</Link>
						);
					})}
				</p>
			)}
			{job.result && (
				<div>
					<p>{job.result.summary}</p>
					{job.result.pendingCommentIds.length > 0 && (
						<p>
							נדרשת הבהרה עבור {job.result.pendingCommentIds.length} תגובות.
						</p>
					)}
					{job.result.changed && item.kind === "pr" && (
						<p className="contribution-muted">
							ההצעה עודכנה לגרסה {job.result.revision}. נדרשת סקירה לפי כללי
							האישור.
						</p>
					)}
				</div>
			)}
			{showError && job.error && (
				<p className="contribution-error" role="alert">
					{job.error}
				</p>
			)}
			{showProposals &&
				job.prIds.map((id, index) => {
					const proposal = proposals.find(
						(candidate) => candidate.id === id && candidate.kind === "pr",
					);
					return (
						<p key={id}>
							{proposal ? (
								<Link
									className="contribution-link"
									to="/pr/$number"
									params={{ number: String(proposal.number) }}
									search={detailSearch}
								>
									פתיחת הצעה {index + 1} לסקירה
								</Link>
							) : (
								<Link
									className="contribution-link"
									to="/pull-requests"
									search={{ id }}
								>
									פתיחת הצעה {index + 1} לסקירה
								</Link>
							)}
						</p>
					);
				})}
		</section>
	);
}

export function AgentCommentResponse({
	response,
	pending,
}: {
	response?: ContributionAgentResponse;
	pending: boolean;
}) {
	if (!response) {
		return pending ? (
			<p className="contribution-muted">ממתין להתייחסות הסוכן</p>
		) : null;
	}
	return (
		<div className={`contribution-agent-response ${response.status}`}>
			<strong>
				{response.status === "addressed" ? "הסוכן התייחס להערה" : "נדרשת הבהרה"}
			</strong>
			<p>{response.body}</p>
		</div>
	);
}

export function AgentResponseLinks({ event }: { event: ContributionEvent }) {
	if (event.kind !== "agent_response" || !event.responses?.length) return null;
	return (
		<ul className="contribution-agent-links">
			{event.responses.map((response) => (
				<li key={response.commentId}>
					<a
						className="contribution-link"
						href={`#contribution-event-${encodeURIComponent(response.commentId)}`}
					>
						{response.status === "addressed"
							? "התייחסות להערה"
							: "בקשת הבהרה להערה"}
					</a>
				</li>
			))}
		</ul>
	);
}

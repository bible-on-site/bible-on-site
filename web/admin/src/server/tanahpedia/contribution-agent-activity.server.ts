import type { PoolConnection } from "mysql2/promise";
import type {
	ContributionAgentActivity,
	ContributionAgentJob,
	ContributionAgentRunStatus,
} from "~/lib/tanahpedia/contribution-agent-activity";
import {
	DEFAULT_AWS_AGENT_ID,
	DEFAULT_LOCAL_AGENT_ID,
} from "~/lib/tanahpedia/contribution-agents";
import type {
	Contribution,
	ContributionGeneration,
} from "~/lib/tanahpedia/contributions";
import { txQuery, txQueryOne } from "../db";

const PREVIEW_PER_STATUS = 5;
const field = (path: string) =>
	`JSON_UNQUOTE(JSON_EXTRACT(c.data,'$.${path}'))`;
const assignedKind = field("assignee.kind");
const jobId = field("generation.id");
const jobStatus = field("generation.status");
const claimableStatus = `CASE WHEN ${jobStatus}='running'
	AND ${field("generation.leaseExpiresAt")}<=? THEN 'queued'
	ELSE ${jobStatus} END`;
const assignedAgent = `COALESCE(${field("assignee.agentId")},
	CASE ${assignedKind}
		WHEN 'local_llm' THEN '${DEFAULT_LOCAL_AGENT_ID}'
		WHEN 'aws_llm' THEN '${DEFAULT_AWS_AGENT_ID}'
	END)`;
const activeWork = `SELECT c.id AS contributionId, c.kind AS contributionKind,
	c.number, c.title, ${jobId} AS id, ${assignedAgent} AS agentId,
	${claimableStatus} AS status
	FROM tanahpedia_contribution c
	WHERE c.kind IN ('issue','pr') AND c.state='open'
	AND ${assignedKind} IN ('local_llm','aws_llm')
	AND ${jobId} IS NOT NULL
	AND ${jobStatus} IN ('queued','running','needs_input')`;

type ActivityRow = Omit<
	ContributionAgentJob,
	"status" | "queuePosition" | "number"
> & {
	agentId: string;
	number: number | string;
	status: "queued" | "running" | "needs_input";
	jobCount: number | string;
	position: number | string;
};
const COUNT_KEY = {
	queued: "queuedCount",
	running: "runningCount",
	needs_input: "waitingCount",
} as const;

/** Read a bounded preview of each agent's work from the worker's existing leases. */
export async function readContributionAgentActivity(
	conn: PoolConnection,
	now = new Date().toISOString(),
): Promise<ContributionAgentActivity[]> {
	const rows = await txQuery<ActivityRow>(
		conn,
		`WITH active AS (${activeWork}), ranked AS (
			SELECT active.*,
				ROW_NUMBER() OVER (PARTITION BY agentId, status ORDER BY number) AS position,
				COUNT(*) OVER (PARTITION BY agentId, status) AS jobCount
			FROM active
		)
		SELECT * FROM ranked WHERE position<=?
		ORDER BY agentId, FIELD(status, 'running', 'queued', 'needs_input'), position`,
		[now, PREVIEW_PER_STATUS],
	);
	const byAgent = new Map<string, ContributionAgentActivity>();
	for (const { agentId, status, jobCount, position, ...job } of rows) {
		let activity = byAgent.get(agentId);
		if (!activity) {
			activity = {
				agentId,
				queuedCount: 0,
				runningCount: 0,
				waitingCount: 0,
				jobs: [],
			};
			byAgent.set(agentId, activity);
		}
		activity[COUNT_KEY[status]] = Number(jobCount);
		activity.jobs.push({
			...job,
			number: Number(job.number),
			status: status === "needs_input" ? "waiting" : status,
			queuePosition: status === "queued" ? Number(position) : null,
		});
	}
	return [...byAgent.values()];
}

export async function readContributionAgentRunStatus(
	conn: PoolConnection,
	{
		assignee,
		generation: job,
		number,
		state,
	}: Pick<Contribution, "assignee" | "number" | "state"> & {
		generation: ContributionGeneration;
	},
	now = new Date().toISOString(),
): Promise<ContributionAgentRunStatus> {
	const agentId =
		assignee.kind === "local_llm"
			? (assignee.agentId ?? DEFAULT_LOCAL_AGENT_ID)
			: assignee.kind === "aws_llm"
				? (assignee.agentId ?? DEFAULT_AWS_AGENT_ID)
				: null;
	const leaseExpired =
		job.status === "running" &&
		job.leaseExpiresAt !== null &&
		job.leaseExpiresAt <= now;
	const status = leaseExpired ? "queued" : job.status;
	const nameId = job.agentId ?? agentId;
	const agent = nameId
		? await txQueryOne<{ name: string }>(
				conn,
				"SELECT JSON_UNQUOTE(JSON_EXTRACT(data,'$.name')) AS name FROM tanahpedia_contribution_agent WHERE id=?",
				[nameId],
			)
		: null;
	let queuePosition: number | null = null;
	if (status === "queued" && agentId && state === "open") {
		const rank = await txQueryOne<{ preceding: number | string }>(
			conn,
			`WITH active AS (${activeWork} AND c.number<?)
			SELECT COUNT(*) AS preceding FROM active
			WHERE agentId=? AND status='queued'`,
			[now, number, agentId],
		);
		queuePosition = Number(rank?.preceding ?? 0) + 1;
	}
	return { id: job.id, status, agentName: agent?.name ?? null, queuePosition };
}

import type { ContributionGeneration } from "./contributions";

export interface ContributionAgentJob {
	id: string;
	contributionId: string;
	contributionKind: "issue" | "pr";
	number: number;
	title: string;
	status: "queued" | "running" | "waiting";
	queuePosition: number | null;
}

export interface ContributionAgentActivity {
	agentId: string;
	queuedCount: number;
	runningCount: number;
	waitingCount: number;
	jobs: ContributionAgentJob[];
}

export interface ContributionAgentRunStatus {
	id: string;
	status: ContributionGeneration["status"];
	queuePosition: number | null;
	agentName: string | null;
}

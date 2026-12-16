import { appendFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
	DescribeServiceDeploymentsCommand,
	DescribeServicesCommand,
	DescribeTasksCommand,
	ECSClient,
	ListServiceDeploymentsCommand,
	ListTasksCommand,
	type ServiceDeployment,
	type ServiceDeploymentBrief,
	type ServiceEvent,
	type Task,
} from "@aws-sdk/client-ecs";
import {
	CloudWatchLogsClient,
	DescribeLogGroupsCommand,
	FilterLogEventsCommand,
	type FilteredLogEvent,
} from "@aws-sdk/client-cloudwatch-logs";
import { GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { fromEnv, fromIni } from "@aws-sdk/credential-providers";
import type { AwsCredentialIdentityProvider } from "@smithy/types";
import * as dotenv from "dotenv";
import yargs from "yargs";
import { hideBin } from "yargs/helpers";

export const WEBSITE_ACCOUNT = "250598594267";
export const WEBSITE_REGION = "il-central-1";
export const WEBSITE_CLUSTER = "bible-on-site-cluster";
export const WEBSITE_SERVICE = "bible-on-site-website";
export const WEBSITE_LOG_GROUP = "/ecs/bible-on-site-website";
export const WEBSITE_HANDOVER_BUDGET_MS = 300_000;

const CLUSTER_ARN = `arn:aws:ecs:${WEBSITE_REGION}:${WEBSITE_ACCOUNT}:cluster/${WEBSITE_CLUSTER}`;
const SERVICE_ARN = `arn:aws:ecs:${WEBSITE_REGION}:${WEBSITE_ACCOUNT}:service/${WEBSITE_CLUSTER}/${WEBSITE_SERVICE}`;
const SERVICE_DEPLOYMENT_PREFIX = `arn:aws:ecs:${WEBSITE_REGION}:${WEBSITE_ACCOUNT}:service-deployment/${WEBSITE_CLUSTER}/${WEBSITE_SERVICE}/`;
const SERVICE_REVISION_PREFIX = `arn:aws:ecs:${WEBSITE_REGION}:${WEBSITE_ACCOUNT}:service-revision/${WEBSITE_CLUSTER}/${WEBSITE_SERVICE}/`;
const TASK_STREAM = /^ecs\/website\/([a-f0-9]{32})$/;
const EVENT_TASK = /\(task ([a-f0-9]{32})\)/g;
const EVENT_MARGIN_MS = 2_000;
const LOG_END_MARGIN_MS = 10_000;

export const WEBSITE_REPORT_READ_ONLY_OPERATIONS = [
	"GetCallerIdentity",
	"DescribeLogGroups",
	"FilterLogEvents",
	"ListServiceDeployments",
	"DescribeServiceDeployments",
	"DescribeServices",
	"ListTasks",
	"DescribeTasks",
] as const;

export type WebsiteReportReadOnlyOperation =
	(typeof WEBSITE_REPORT_READ_ONLY_OPERATIONS)[number];

export type WebsiteReportAWSCall = (
	operation: WebsiteReportReadOnlyOperation,
	input?: Record<string, unknown>,
) => Promise<unknown>;

type RequestHandler = NonNullable<ConstructorParameters<typeof ECSClient>[0]>["requestHandler"];

export interface WebsiteHandoverAWSConfig {
	profile?: string;
	useEnvCredentials?: boolean;
}

export interface WebsiteHandoverAWSCallerOptions {
	credentials?: AwsCredentialIdentityProvider;
	requestHandler?: RequestHandler;
}

interface FailureShape {
	name?: string;
	code?: string;
	$metadata?: { requestId?: string };
}

function errorShape(error: unknown): FailureShape {
	return typeof error === "object" && error !== null
		? (error as FailureShape)
		: {};
}

function sanitizedError(operation: string, error: unknown): Error {
	const shape = errorShape(error);
	const name = shape.name ?? "Error";
	return Object.assign(new Error(`${operation} failed (${name})`), {
		name,
		code: shape.code,
		requestId: shape.$metadata?.requestId,
	});
}

function operationError(message: string, error: unknown): Error {
	const shape = errorShape(error);
	const name = shape.name ?? "Error";
	return Object.assign(new Error(`${message} (${name})`), {
		name,
		code: shape.code,
		requestId: shape.$metadata?.requestId,
	});
}

/** A small read-only AWS caller. The operation allowlist is the write guard. */
export function createWebsiteReportAWSCaller(
	config: WebsiteHandoverAWSConfig,
	options: WebsiteHandoverAWSCallerOptions = {},
): { call: WebsiteReportAWSCall; close: () => void } {
	if (!config.useEnvCredentials && !config.profile)
		throw new Error(
			"AWS credentials are unavailable: pass --profile, set AWS_PROFILE, or provide environment credentials",
		);
	const credentials =
		options.credentials ??
		(config.useEnvCredentials
			? fromEnv()
			: fromIni({ profile: config.profile }));
	const clientConfig = {
		region: WEBSITE_REGION,
		credentials,
		maxAttempts: 1,
		requestHandler: options.requestHandler ?? {
			connectionTimeout: 10_000,
			requestTimeout: 20_000,
		},
	};
	const ecsClient = new ECSClient(clientConfig);
	const logsClient = new CloudWatchLogsClient(clientConfig);
	const stsClient = new STSClient(clientConfig);
	const clients = [ecsClient, logsClient, stsClient];

	function target(operation: WebsiteReportReadOnlyOperation, input: Record<string, unknown>) {
		switch (operation) {
			case "GetCallerIdentity":
				return {
					client: stsClient,
					command: new GetCallerIdentityCommand(input as never),
				};
			case "DescribeLogGroups":
				return {
					client: logsClient,
					command: new DescribeLogGroupsCommand(input as never),
				};
			case "FilterLogEvents":
				return {
					client: logsClient,
					command: new FilterLogEventsCommand(input as never),
				};
			case "ListServiceDeployments":
				return {
					client: ecsClient,
					command: new ListServiceDeploymentsCommand(input as never),
				};
			case "DescribeServiceDeployments":
				return {
					client: ecsClient,
					command: new DescribeServiceDeploymentsCommand(input as never),
				};
			case "DescribeServices":
				return {
					client: ecsClient,
					command: new DescribeServicesCommand(input as never),
				};
			case "ListTasks":
				return {
					client: ecsClient,
					command: new ListTasksCommand(input as never),
				};
			case "DescribeTasks":
				return {
					client: ecsClient,
					command: new DescribeTasksCommand(input as never),
				};
		}
	}

	return {
		async call(operation, input = {}) {
			if (!WEBSITE_REPORT_READ_ONLY_OPERATIONS.includes(operation))
				throw new Error(
					`Website handover evidence permits only read-only AWS operations: ${operation}`,
				);
			const selected = target(operation, input);
			try {
				return await (
					selected.client as unknown as {
						send: (
							command: object,
							options: { abortSignal: AbortSignal },
						) => Promise<unknown>;
					}
				).send(selected.command, { abortSignal: AbortSignal.timeout(20_000) });
			} catch (error) {
				// Never propagate SDK payloads. This collector does not read task
				// definitions, but the same evidence-journal boundary applies.
				throw sanitizedError(operation, error);
			}
		},
		close() {
			for (const client of clients) client.destroy();
		},
	};
}

export type LauncherBoundaryKind =
	| "listener"
	| "readiness"
	| "drainStart"
	| "discoveryRemoval"
	| "drainEnd";

export interface LauncherBoundary {
	kind: LauncherBoundaryKind;
	taskId: string;
	stream: string;
	at: Date;
	ingestionAt?: Date;
	elapsedMs?: number;
	status?: number;
	reason?: "saw no inbound connections" | "reached the deadline";
	quietMs?: number;
	routerCacheMs?: number;
	unreadableMinMs?: number;
	drainCapMs?: number;
	message: string;
}

const listenerLine = /^Website listener accepting connections after (\d+)ms$/;
const readinessLine = /^Website readiness probe: HTTP (\d{3}) after (\d+)ms$/;
const drainStartLine =
	/^Website draining cached DNS requests: forwarding SIGTERM after (\d+)ms without inbound connections, once this task has been out of discovery answers for (\d+)ms \((\d+)ms when discovery is unreadable\), or (\d+)ms at most$/;
const discoveryRemovalLine =
	/^Website task left discovery answers after (\d+)ms$/;
const drainEndLine =
	/^Website drain (saw no inbound connections|reached the deadline) after (\d+)ms; forwarding SIGTERM to server\.js$/;

function finiteDate(timestamp: number | undefined): Date | undefined {
	return timestamp !== undefined && Number.isFinite(timestamp)
		? new Date(timestamp)
		: undefined;
}

/** Parse one CloudWatch event into the launcher boundary it records, if any. */
export function parseLauncherBoundary(
	event: Pick<FilteredLogEvent, "logStreamName" | "message" | "timestamp" | "ingestionTime">,
): LauncherBoundary | undefined {
	const stream = event.logStreamName ?? "";
	const taskId = TASK_STREAM.exec(stream)?.[1];
	const at = finiteDate(event.timestamp);
	const message = event.message?.trimEnd() ?? "";
	if (!taskId || !at || !message) return undefined;
	const base = {
		taskId,
		stream,
		at,
		ingestionAt: finiteDate(event.ingestionTime),
		message,
	};
	let match = listenerLine.exec(message);
	if (match)
		return { ...base, kind: "listener", elapsedMs: Number(match[1]) };
	match = readinessLine.exec(message);
	if (match)
		return {
			...base,
			kind: "readiness",
			status: Number(match[1]),
			elapsedMs: Number(match[2]),
		};
	match = drainStartLine.exec(message);
	if (match)
		return {
			...base,
			kind: "drainStart",
			quietMs: Number(match[1]),
			routerCacheMs: Number(match[2]),
			unreadableMinMs: Number(match[3]),
			drainCapMs: Number(match[4]),
		};
	match = discoveryRemovalLine.exec(message);
	if (match)
		return {
			...base,
			kind: "discoveryRemoval",
			elapsedMs: Number(match[1]),
		};
	match = drainEndLine.exec(message);
	if (match)
		return {
			...base,
			kind: "drainEnd",
			reason: match[1] as LauncherBoundary["reason"],
			elapsedMs: Number(match[2]),
		};
	return undefined;
}

export interface WebsiteTaskEvidence {
	taskId: string;
	taskArn?: string;
	startedBy?: string;
	role: "replacement" | "source" | "unknown";
	described: boolean;
	lastStatus?: string;
	desiredStatus?: string;
	healthStatus?: string;
	createdAt?: Date;
	pullStartedAt?: Date;
	pullStoppedAt?: Date;
	startedAt?: Date;
	stoppingAt?: Date;
	executionStoppedAt?: Date;
	stoppedAt?: Date;
	stopCode?: string;
	stoppedReason?: string;
	launcher: Partial<Record<LauncherBoundaryKind, LauncherBoundary>>;
}

export type SegmentStatus = "measured" | "inferred" | "partial" | "missing";

export interface WebsiteHandoverSegment {
	id: string;
	label: string;
	taskId?: string;
	start?: Date;
	end?: Date;
	durationMs?: number;
	percentOfBudget?: number;
	status: SegmentStatus;
	evidence: string;
}

export interface WebsiteHandoverEventEvidence {
	at: Date;
	message: string;
	id?: string;
}

export interface WebsiteHandoverReport {
	accountId: string;
	region: string;
	cluster: string;
	service: string;
	logGroup: string;
	budgetMs: number;
	deployment: {
		arn: string;
		status: string;
		startedAt: Date;
		finishedAt: Date;
		durationMs: number;
		withinBudget: boolean;
		remainingMs: number;
		targetServiceRevision?: string;
		sourceServiceRevisions: string[];
	};
	segments: WebsiteHandoverSegment[];
	tasks: WebsiteTaskEvidence[];
	deploymentEvents: WebsiteHandoverEventEvidence[];
	serviceEvents: WebsiteHandoverEventEvidence[];
	launcherBoundaries: LauncherBoundary[];
	warnings: string[];
}

function validDate(value: Date | undefined): value is Date {
	return value instanceof Date && Number.isFinite(value.getTime());
}

function compareDates(left: Date | undefined, right: Date | undefined): number {
	return (left?.getTime() ?? 0) - (right?.getTime() ?? 0);
}

function firstTaskEvidenceTime(task: Task): number | undefined {
	const times = [
		task.createdAt,
		task.pullStartedAt,
		task.pullStoppedAt,
		task.startedAt,
		task.stoppingAt,
		task.executionStoppedAt,
		task.stoppedAt,
	]
		.filter(validDate)
		.map((date) => date.getTime());
	return times.length ? Math.min(...times) : undefined;
}

function firstLauncherEvidenceTime(
	launcher: WebsiteTaskEvidence["launcher"],
): number | undefined {
	const times = Object.values(launcher)
		.map((boundary) => boundary?.at)
		.filter(validDate)
		.map((date) => date.getTime());
	return times.length ? Math.min(...times) : undefined;
}

function taskWithinEvidenceWindow(
	task: Task,
	windowEnd: number,
	launcher: WebsiteTaskEvidence["launcher"],
): boolean {
	const times = [
		firstTaskEvidenceTime(task),
		firstLauncherEvidenceTime(launcher),
	].filter((time): time is number => time !== undefined);
	return times.length > 0 && Math.min(...times) <= windowEnd;
}

function shortTask(taskId: string | undefined): string {
	return taskId ? `${taskId.slice(0, 8)}…` : "—";
}

function revisionStartedBy(arn: string | undefined): string | undefined {
	if (!arn?.startsWith(SERVICE_REVISION_PREFIX)) return undefined;
	const suffix = arn.slice(SERVICE_REVISION_PREFIX.length);
	return /^\d+$/.test(suffix) ? `ecs-svc/${suffix}` : undefined;
}

function eventTaskIds(message: string | undefined): string[] {
	if (!message) return [];
	return [...message.matchAll(EVENT_TASK)].map((match) => match[1]);
}

function taskIdsFromStreams(events: FilteredLogEvent[]): string[] {
	return events.flatMap((event) => {
		const id = TASK_STREAM.exec(event.logStreamName ?? "")?.[1];
		return id ? [id] : [];
	});
}

function sortBoundaries(events: LauncherBoundary[]): LauncherBoundary[] {
	return [...events].sort((left, right) => {
		const byTime = left.at.getTime() - right.at.getTime();
		if (byTime) return byTime;
		return (left.ingestionAt?.getTime() ?? 0) - (right.ingestionAt?.getTime() ?? 0);
	});
}

function firstBoundaryByTask(
	boundaries: LauncherBoundary[],
): Map<string, Partial<Record<LauncherBoundaryKind, LauncherBoundary>>> {
	const byTask = new Map<
		string,
		Partial<Record<LauncherBoundaryKind, LauncherBoundary>>
	>();
	for (const boundary of sortBoundaries(boundaries)) {
		const launcher = byTask.get(boundary.taskId) ?? {};
		launcher[boundary.kind] ??= boundary;
		byTask.set(boundary.taskId, launcher);
	}
	return byTask;
}

function latestEvidenceTime(task: WebsiteTaskEvidence): number {
	const launcherTimes = Object.values(task.launcher).map((boundary) =>
		boundary?.at.getTime(),
	);
	return Math.max(
		0,
		task.createdAt?.getTime() ?? 0,
		task.pullStartedAt?.getTime() ?? 0,
		task.pullStoppedAt?.getTime() ?? 0,
		task.startedAt?.getTime() ?? 0,
		task.stoppingAt?.getTime() ?? 0,
		task.executionStoppedAt?.getTime() ?? 0,
		task.stoppedAt?.getTime() ?? 0,
		...launcherTimes.map((value) => value ?? 0),
	);
}

function criticalTask(
	tasks: WebsiteTaskEvidence[],
	role: "replacement" | "source",
): WebsiteTaskEvidence | undefined {
	return tasks
		.filter((task) => task.role === role)
		.sort((left, right) => latestEvidenceTime(right) - latestEvidenceTime(left))[0];
}

function segmentStatus(
	start: Date | undefined,
	end: Date | undefined,
	complete: SegmentStatus,
): SegmentStatus {
	if (start && end) return complete;
	if (start || end) return "partial";
	return "missing";
}

function percent(durationMs: number | undefined): number | undefined {
	return durationMs === undefined
		? undefined
		: (durationMs / WEBSITE_HANDOVER_BUDGET_MS) * 100;
}

function addSegment(
	segments: WebsiteHandoverSegment[],
	input: Omit<WebsiteHandoverSegment, "percentOfBudget" | "status"> & {
		completeStatus?: SegmentStatus;
	},
): void {
	const inverted =
		input.durationMs === undefined &&
		input.start !== undefined &&
		input.end !== undefined &&
		input.end < input.start;
	const status = inverted
		? "partial"
		: segmentStatus(input.start, input.end, input.completeStatus ?? "measured");
	const durationMs = inverted
		? undefined
		: (input.durationMs ??
			(input.start && input.end
				? input.end.getTime() - input.start.getTime()
				: undefined));
	segments.push({
		...input,
		evidence: inverted ? `${input.evidence}; end precedes start` : input.evidence,
		durationMs,
		percentOfBudget: percent(durationMs),
		status,
	});
}

function deploymentMilestones(
	deployment: ServiceDeployment,
): WebsiteHandoverEventEvidence[] {
	const milestones: WebsiteHandoverEventEvidence[] = [];
	const add = (at: Date | undefined, message: string) => {
		if (validDate(at)) milestones.push({ at, message });
	};
	add(deployment.createdAt, "service deployment created");
	add(deployment.startedAt, "service deployment started");
	add(deployment.stoppedAt, "service deployment stopped");
	add(
		deployment.finishedAt,
		`service deployment finished ${deployment.status ?? "with missing status"}`,
	);
	return milestones.sort((left, right) => compareDates(left.at, right.at));
}

export interface BuildWebsiteHandoverReportInput {
	deployment: ServiceDeployment;
	serviceEvents: ServiceEvent[];
	tasks: Task[];
	logEvents: FilteredLogEvent[];
	undescribedTaskIds?: string[];
	warnings?: string[];
}

/** Build the pure timing report from already collected read-only evidence. */
export function buildWebsiteHandoverReport({
	deployment,
	serviceEvents,
	tasks,
	logEvents,
	undescribedTaskIds = [],
	warnings = [],
}: BuildWebsiteHandoverReportInput): WebsiteHandoverReport {
	if (!validDate(deployment.startedAt) || !validDate(deployment.finishedAt))
		throw new Error("Website service deployment is missing bounded start/finish times");
	if (deployment.status !== "SUCCESSFUL")
		throw new Error(
			`Website service deployment is ${deployment.status ?? "missing status"}, not SUCCESSFUL`,
		);
	const deploymentStart = deployment.startedAt;
	const deploymentFinish = deployment.finishedAt;
	if (deploymentFinish < deploymentStart)
		throw new Error("Website service deployment finish precedes its start");
	const targetStartedBy = revisionStartedBy(deployment.targetServiceRevision?.arn);
	const sourceStartedBy = new Set(
		(deployment.sourceServiceRevisions ?? [])
			.map((revision) => revisionStartedBy(revision.arn))
			.filter((value): value is string => value !== undefined),
	);
	const parsed = sortBoundaries(
		logEvents.flatMap((event) => {
			const boundary = parseLauncherBoundary(event);
			return boundary ? [boundary] : [];
		}),
	);
	const launcherByTask = firstBoundaryByTask(parsed);
	const serviceWindowStart = deploymentStart.getTime() - EVENT_MARGIN_MS;
	const serviceWindowEnd = deploymentFinish.getTime() + EVENT_MARGIN_MS;
	const filteredEvents = serviceEvents
		.filter(
			(event): event is ServiceEvent & { createdAt: Date; message: string } =>
				validDate(event.createdAt) &&
				typeof event.message === "string" &&
				event.createdAt.getTime() >= serviceWindowStart &&
				event.createdAt.getTime() <= serviceWindowEnd,
		)
		.sort((left, right) => compareDates(left.createdAt, right.createdAt));
	const described = new Map<string, WebsiteTaskEvidence>();
	for (const task of tasks) {
		const taskId = task.taskArn?.split("/").at(-1);
		if (!taskId || !/^[a-f0-9]{32}$/.test(taskId)) continue;
		const launcher = launcherByTask.get(taskId) ?? {};
		let role: WebsiteTaskEvidence["role"] = "unknown";
		// A same-revision health replacement after the rollout is not evidence for that rollout.
		if (taskWithinEvidenceWindow(task, deploymentFinish.getTime(), launcher)) {
			if (targetStartedBy && task.startedBy === targetStartedBy) role = "replacement";
			else if (task.startedBy && sourceStartedBy.has(task.startedBy)) role = "source";
			else if (launcher.drainStart || launcher.discoveryRemoval || launcher.drainEnd)
				role = "source";
			else if (launcher.listener || launcher.readiness) role = "replacement";
		}
		described.set(taskId, {
			taskId,
			taskArn: task.taskArn,
			startedBy: task.startedBy,
			role,
			described: true,
			lastStatus: task.lastStatus,
			desiredStatus: task.desiredStatus,
			healthStatus: task.healthStatus,
			createdAt: task.createdAt,
			pullStartedAt: task.pullStartedAt,
			pullStoppedAt: task.pullStoppedAt,
			startedAt: task.startedAt,
			stoppingAt: task.stoppingAt,
			executionStoppedAt: task.executionStoppedAt,
			stoppedAt: task.stoppedAt,
			stopCode: task.stopCode,
			stoppedReason: task.stoppedReason,
			launcher,
		});
	}
	const evidenceTasks = [...described.values()];
	for (const [taskId, launcher] of launcherByTask) {
		if (described.has(taskId)) continue;
		const role = launcher.drainStart || launcher.discoveryRemoval || launcher.drainEnd
			? "source"
			: launcher.listener || launcher.readiness
				? "replacement"
				: "unknown";
		evidenceTasks.push({
			taskId,
			role,
			described: false,
			launcher,
		});
	}
	for (const taskId of undescribedTaskIds) {
		if (!evidenceTasks.some((task) => task.taskId === taskId))
			evidenceTasks.push({
				taskId,
				role: "unknown",
				described: false,
				launcher: {},
			});
	}
	evidenceTasks.sort((left, right) => left.taskId.localeCompare(right.taskId));

	const replacement = criticalTask(evidenceTasks, "replacement");
	const source = criticalTask(evidenceTasks, "source");
	const earlySuccess = deployment.deploymentConfiguration?.earlySuccessCriteria;
	const incompleteEarlySuccess =
		earlySuccess?.enable === true &&
		(earlySuccess.healthyPercent !== 100 ||
			earlySuccess.sourceServiceRevisionCleanup !== "BLOCKING");
	const reportWarnings = [...warnings];
	if (incompleteEarlySuccess)
		reportWarnings.push(
			"ECS early success criteria can finish the deployment before full target scale-up or source cleanup; the control-plane total is not authoritative handover proof",
		);
	if (!filteredEvents.length)
		reportWarnings.push(
			"No ECS service events remain in the service event history for the deployment window",
		);
	if (!replacement)
		reportWarnings.push("No replacement task evidence was found for the deployment");
	else if (!replacement.launcher.listener || !replacement.launcher.readiness)
		reportWarnings.push(
			`Replacement task ${replacement.taskId} is missing listener or readiness launcher evidence`,
		);
	if (!source)
		reportWarnings.push("No source task evidence was found for the deployment");
	else if (!source.launcher.drainStart || !source.launcher.drainEnd)
		reportWarnings.push(
			`Source task ${source.taskId} is missing drain start or drain completion launcher evidence`,
		);

	const listener = replacement?.launcher.listener;
	const readiness = replacement?.launcher.readiness;
	const drainStart = source?.launcher.drainStart;
	const discoveryRemoval = source?.launcher.discoveryRemoval;
	const drainEnd = source?.launcher.drainEnd;
	const segments: WebsiteHandoverSegment[] = [];
	addSegment(segments, {
		id: "protected-handover-total",
		label: "protected handover total",
		start: deploymentStart,
		end: deploymentFinish,
		completeStatus: incompleteEarlySuccess ? "partial" : "measured",
		evidence: incompleteEarlySuccess
			? "ECS service deployment startedAt → finishedAt; early success can precede full cleanup"
			: "ECS service deployment startedAt → finishedAt",
	});
	addSegment(segments, {
		id: "replacement-placement",
		label: "deployment start → replacement task pending",
		taskId: replacement?.taskId,
		start: deploymentStart,
		end: replacement?.createdAt,
		evidence: "ECS service deployment and task createdAt",
	});
	addSegment(segments, {
		id: "replacement-before-pull",
		label: "task pending → image pull start",
		taskId: replacement?.taskId,
		start: replacement?.createdAt,
		end: replacement?.pullStartedAt,
		evidence: "ECS task provisioning timestamps",
	});
	addSegment(segments, {
		id: "replacement-image-pull",
		label: "image pull",
		taskId: replacement?.taskId,
		start: replacement?.pullStartedAt,
		end: replacement?.pullStoppedAt,
		evidence: "ECS task pullStartedAt → pullStoppedAt",
	});
	addSegment(segments, {
		id: "replacement-container-start",
		label: "image pull complete → container RUNNING",
		taskId: replacement?.taskId,
		start: replacement?.pullStoppedAt,
		end: replacement?.startedAt,
		evidence: "ECS task lifecycle timestamps",
	});
	const listenerStart = replacement?.startedAt ??
		(listener?.elapsedMs !== undefined
			? new Date(listener.at.getTime() - listener.elapsedMs)
			: undefined);
	addSegment(segments, {
		id: "listener-start",
		label: "container start → first listening socket",
		taskId: replacement?.taskId,
		start: listenerStart,
		end: listener?.at,
		durationMs: replacement?.startedAt ? undefined : listener?.elapsedMs,
		completeStatus: replacement?.startedAt ? "measured" : "inferred",
		evidence: replacement?.startedAt
			? "ECS container RUNNING and launcher listener boundary"
			: "launcher listener elapsed time",
	});
	const warmDuration =
		listener?.elapsedMs !== undefined && readiness?.elapsedMs !== undefined
			? readiness.elapsedMs - listener.elapsedMs
			: undefined;
	addSegment(segments, {
		id: "readiness-warm",
		label: "first listening socket → first readiness response",
		taskId: replacement?.taskId,
		start: listener?.at,
		end: readiness?.at,
		durationMs: warmDuration,
		evidence: readiness?.status
			? `launcher readiness HTTP ${readiness.status}`
			: "launcher readiness boundary missing",
	});
	addSegment(segments, {
		id: "admission-propagation",
		label: "readiness response → source task STOPPING",
		taskId: source?.taskId,
		start: readiness?.at,
		end: source?.stoppingAt,
		completeStatus: "inferred",
		evidence:
			"upper bound for ECS health, Cloud Map registration and scheduler admission",
	});
	addSegment(segments, {
		id: "sigterm-delivery",
		label: "source STOPPING → launcher drain start",
		taskId: source?.taskId,
		start: source?.stoppingAt,
		end: drainStart?.at,
		evidence: "ECS task stoppingAt and launcher SIGTERM boundary",
	});
	addSegment(segments, {
		id: "cloud-map-removal",
		label: "drain start → task left discovery answers",
		taskId: source?.taskId,
		start: drainStart?.at,
		end: discoveryRemoval?.at,
		durationMs: discoveryRemoval?.elapsedMs,
		evidence: "launcher Cloud Map removal boundary",
	});
	const drainTailDuration =
		discoveryRemoval?.elapsedMs !== undefined && drainEnd?.elapsedMs !== undefined
			? drainEnd.elapsedMs - discoveryRemoval.elapsedMs
			: drainEnd?.elapsedMs;
	addSegment(segments, {
		id: "drain-decision",
		label: discoveryRemoval
			? "discovery removal → drain decision"
			: "drain start → drain decision",
		taskId: source?.taskId,
		start: discoveryRemoval?.at ?? drainStart?.at,
		end: drainEnd?.at,
		durationMs: drainTailDuration,
		evidence: drainEnd?.reason
			? `launcher drain reason: ${drainEnd.reason}`
			: "launcher drain completion boundary missing",
	});
	addSegment(segments, {
		id: "server-exit",
		label: "drain decision → execution stopped",
		taskId: source?.taskId,
		start: drainEnd?.at,
		end: source?.executionStoppedAt,
		evidence: "launcher forwarded SIGTERM and ECS executionStoppedAt",
	});
	addSegment(segments, {
		id: "eni-teardown",
		label: "execution stopped → task STOPPED",
		taskId: source?.taskId,
		start: source?.executionStoppedAt,
		end: source?.stoppedAt,
		evidence: "ECS task executionStoppedAt → stoppedAt (includes ENI teardown)",
	});
	addSegment(segments, {
		id: "control-plane-tail",
		label: "source STOPPED → deployment finished",
		taskId: source?.taskId,
		start: source?.stoppedAt,
		end: deploymentFinish,
		evidence: "ECS task lifecycle and service deployment completion",
	});

	const durationMs = deploymentFinish.getTime() - deploymentStart.getTime();
	return {
		accountId: WEBSITE_ACCOUNT,
		region: WEBSITE_REGION,
		cluster: WEBSITE_CLUSTER,
		service: WEBSITE_SERVICE,
		logGroup: WEBSITE_LOG_GROUP,
		budgetMs: WEBSITE_HANDOVER_BUDGET_MS,
		deployment: {
			arn: deployment.serviceDeploymentArn ?? "missing",
			status: deployment.status,
			startedAt: deploymentStart,
			finishedAt: deploymentFinish,
			durationMs,
			withinBudget: durationMs <= WEBSITE_HANDOVER_BUDGET_MS,
			remainingMs: WEBSITE_HANDOVER_BUDGET_MS - durationMs,
			targetServiceRevision: deployment.targetServiceRevision?.arn,
			sourceServiceRevisions: (deployment.sourceServiceRevisions ?? []).flatMap(
				(revision) => (revision.arn ? [revision.arn] : []),
			),
		},
		segments,
		tasks: evidenceTasks,
		deploymentEvents: deploymentMilestones(deployment),
		serviceEvents: filteredEvents.map((event) => ({
			at: event.createdAt,
			message: event.message,
			id: event.id,
		})),
		launcherBoundaries: parsed,
		warnings: reportWarnings,
	};
}

interface DescribeServiceDeploymentsResult {
	serviceDeployments?: ServiceDeployment[];
	failures?: { arn?: string; reason?: string }[];
}

interface ListServiceDeploymentsResult {
	serviceDeployments?: ServiceDeploymentBrief[];
	nextToken?: string;
}

interface DescribeServicesResult {
	services?: { serviceArn?: string; serviceName?: string; events?: ServiceEvent[] }[];
	failures?: { arn?: string; reason?: string }[];
}

interface ListTasksResult {
	taskArns?: string[];
	nextToken?: string;
}

interface DescribeTasksResult {
	tasks?: Task[];
	failures?: { arn?: string; reason?: string }[];
}

interface DescribeLogGroupsResult {
	logGroups?: { logGroupName?: string }[];
	nextToken?: string;
}

interface FilterLogEventsResult {
	events?: FilteredLogEvent[];
	nextToken?: string;
}

interface GetCallerIdentityResult {
	Account?: string;
}

function assertDeploymentArn(deploymentArn: string): void {
	if (
		!deploymentArn.startsWith(SERVICE_DEPLOYMENT_PREFIX) ||
		!/^[A-Za-z0-9_-]+$/.test(
			deploymentArn.slice(SERVICE_DEPLOYMENT_PREFIX.length),
		)
	)
		throw new Error(
			"deployment must be a website ECS service deployment ARN in the production service",
		);
}

async function listSuccessfulDeployments(
	call: WebsiteReportAWSCall,
): Promise<ServiceDeploymentBrief[]> {
	const deployments: ServiceDeploymentBrief[] = [];
	let nextToken: string | undefined;
	do {
		const page = (await call("ListServiceDeployments", {
			cluster: WEBSITE_CLUSTER,
			service: WEBSITE_SERVICE,
			status: ["SUCCESSFUL"],
			maxResults: 100,
			nextToken,
		})) as ListServiceDeploymentsResult;
		deployments.push(...(page.serviceDeployments ?? []));
		nextToken = page.nextToken;
	} while (nextToken);
	return deployments;
}

type FinishedServiceDeployment = ServiceDeployment & {
	finishedAt: Date;
};

type BoundedServiceDeployment = FinishedServiceDeployment & {
	startedAt: Date;
	status: "SUCCESSFUL";
};

function validateDeploymentCandidate(
	deployment: ServiceDeployment,
	arn: string,
	requireSuccessful = false,
): FinishedServiceDeployment {
	if (
		deployment.serviceDeploymentArn !== arn ||
		(deployment.clusterArn !== undefined &&
			deployment.clusterArn !== CLUSTER_ARN) ||
		(deployment.serviceArn !== undefined &&
			deployment.serviceArn !== SERVICE_ARN)
	)
		throw new Error(
			"Website service deployment identity does not match the production service",
		);
	if (
		deployment.status !== "SUCCESSFUL" &&
		(requireSuccessful || deployment.status !== undefined)
	)
		throw new Error(
			`Website service deployment is ${deployment.status ?? "missing status"}, not SUCCESSFUL`,
		);
	if (!validDate(deployment.finishedAt))
		throw new Error("Website service deployment candidate is missing a usable finish time");
	return deployment as FinishedServiceDeployment;
}

function validateDeployment(
	deployment: ServiceDeployment,
	arn: string,
): BoundedServiceDeployment {
	validateDeploymentCandidate(deployment, arn, true);
	if (!validDate(deployment.startedAt) || !validDate(deployment.finishedAt))
		throw new Error("Website service deployment is missing bounded start/finish times");
	if (deployment.finishedAt < deployment.startedAt)
		throw new Error("Website service deployment finish precedes its start");
	return deployment as BoundedServiceDeployment;
}

async function describeDeployment(
	call: WebsiteReportAWSCall,
	arn: string,
): Promise<BoundedServiceDeployment> {
	const result = (await call("DescribeServiceDeployments", {
		serviceDeploymentArns: [arn],
	})) as DescribeServiceDeploymentsResult;
	if ((result.failures ?? []).length || result.serviceDeployments?.length !== 1)
		throw new Error(
			`Website service deployment is unavailable: ${result.failures?.[0]?.reason ?? "missing"}`,
		);
	return validateDeployment(result.serviceDeployments[0], arn);
}

async function describeDeploymentCandidates(
	call: WebsiteReportAWSCall,
	arns: string[],
): Promise<Map<string, FinishedServiceDeployment>> {
	const deployments = new Map<string, FinishedServiceDeployment>();
	for (let index = 0; index < arns.length; index += 20) {
		const batch = arns.slice(index, index + 20);
		const result = (await call("DescribeServiceDeployments", {
			serviceDeploymentArns: batch,
		})) as DescribeServiceDeploymentsResult;
		if ((result.failures ?? []).length)
			throw new Error(
				`Website service deployment candidates are unavailable: ${result.failures?.[0]?.reason ?? "missing"}`,
			);
		const returned = result.serviceDeployments ?? [];
		if (returned.length !== batch.length)
			throw new Error("Website service deployment candidate evidence is incomplete");
		for (const deployment of returned) {
			const arn = deployment.serviceDeploymentArn;
			if (!arn || !batch.includes(arn))
				throw new Error("Website service deployment identity does not match the production service");
			deployments.set(arn, validateDeploymentCandidate(deployment, arn));
		}
		if (batch.some((arn) => !deployments.has(arn)))
			throw new Error("Website service deployment candidate evidence is incomplete");
	}
	return deployments;
}

async function resolveDeployment(
	call: WebsiteReportAWSCall,
	deploymentArn?: string,
): Promise<BoundedServiceDeployment> {
	if (deploymentArn) {
		assertDeploymentArn(deploymentArn);
		return describeDeployment(call, deploymentArn);
	}
	const deployments = await listSuccessfulDeployments(call);
	const valid = deployments.filter(
		(deployment) =>
			deployment.serviceDeploymentArn &&
			(deployment.clusterArn === undefined ||
				deployment.clusterArn === CLUSTER_ARN) &&
			(deployment.serviceArn === undefined ||
				deployment.serviceArn === SERVICE_ARN) &&
			(deployment.status === undefined || deployment.status === "SUCCESSFUL"),
	);
	const undatedArns = [
		...new Set(
			valid.flatMap((deployment) =>
				!validDate(deployment.finishedAt) && deployment.serviceDeploymentArn
					? [deployment.serviceDeploymentArn]
					: [],
			),
		),
	];
	const described = undatedArns.length
		? await describeDeploymentCandidates(call, undatedArns)
		: new Map<string, FinishedServiceDeployment>();
	const candidates = valid.map(
		(deployment) =>
			described.get(deployment.serviceDeploymentArn ?? "") ?? deployment,
	);
	const completionTime = (deployment: ServiceDeploymentBrief) => {
		const finishedAt = deployment.finishedAt;
		if (!validDate(finishedAt))
			throw new Error("Website service deployment is missing bounded finish time");
		return finishedAt;
	};
	const latest = candidates.sort((left, right) =>
		compareDates(completionTime(right), completionTime(left)),
	)[0];
	if (!latest?.serviceDeploymentArn)
		throw new Error("No completed website service deployment was found");
	const describedLatest = described.get(latest.serviceDeploymentArn);
	return describedLatest
		? validateDeployment(describedLatest, latest.serviceDeploymentArn)
		: describeDeployment(call, latest.serviceDeploymentArn);
}

async function describeServiceEvents(call: WebsiteReportAWSCall): Promise<ServiceEvent[]> {
	const result = (await call("DescribeServices", {
		cluster: WEBSITE_CLUSTER,
		services: [WEBSITE_SERVICE],
	})) as DescribeServicesResult;
	if ((result.failures ?? []).length || result.services?.length !== 1)
		throw new Error(
			`Website ECS service is unavailable: ${result.failures?.[0]?.reason ?? "missing"}`,
		);
	const service = result.services[0];
	if (service.serviceArn !== SERVICE_ARN || service.serviceName !== WEBSITE_SERVICE)
		throw new Error("Website ECS service identity does not match production");
	return service.events ?? [];
}

async function listServiceTasks(call: WebsiteReportAWSCall): Promise<string[]> {
	const taskArns: string[] = [];
	for (const desiredStatus of ["RUNNING", "STOPPED"]) {
		let nextToken: string | undefined;
		do {
			const page = (await call("ListTasks", {
				cluster: WEBSITE_CLUSTER,
				serviceName: WEBSITE_SERVICE,
				desiredStatus,
				maxResults: 100,
				nextToken,
			})) as ListTasksResult;
			taskArns.push(...(page.taskArns ?? []));
			nextToken = page.nextToken;
		} while (nextToken);
	}
	return taskArns;
}

async function describeTasks(
	call: WebsiteReportAWSCall,
	taskArns: string[],
): Promise<{ tasks: Task[]; undescribedTaskIds: string[]; warnings: string[] }> {
	const tasks: Task[] = [];
	const undescribedTaskIds: string[] = [];
	const warnings: string[] = [];
	for (let index = 0; index < taskArns.length; index += 100) {
		const batch = taskArns.slice(index, index + 100);
		if (!batch.length) continue;
		const result = (await call("DescribeTasks", {
			cluster: WEBSITE_CLUSTER,
			tasks: batch,
		})) as DescribeTasksResult;
		for (const task of result.tasks ?? []) {
			if (task.clusterArn !== CLUSTER_ARN || task.group !== `service:${WEBSITE_SERVICE}`) {
				warnings.push(
					`Ignoring task outside the website service: ${task.taskArn?.split("/").at(-1) ?? "unknown"}`,
				);
				continue;
			}
			tasks.push(task);
		}
		for (const failure of result.failures ?? []) {
			const id = failure.arn?.split("/").at(-1);
			if (id) undescribedTaskIds.push(id);
			warnings.push(
				`ECS task evidence unavailable for ${id ?? "unknown"}: ${failure.reason ?? "missing"}`,
			);
		}
	}
	return { tasks, undescribedTaskIds, warnings };
}

async function filterLauncherLogEvents(
	call: WebsiteReportAWSCall,
	startTime: number,
	endTime: number,
): Promise<FilteredLogEvent[]> {
	const events: FilteredLogEvent[] = [];
	let nextToken: string | undefined;
	do {
		const page = (await call("FilterLogEvents", {
			logGroupName: WEBSITE_LOG_GROUP,
			startTime,
			endTime,
			filterPattern: "Website",
			startFromHead: true,
			nextToken,
		})) as FilterLogEventsResult;
		events.push(...(page.events ?? []));
		nextToken = page.nextToken;
	} while (nextToken);
	return events;
}

async function websiteLogGroupExists(call: WebsiteReportAWSCall): Promise<boolean> {
	let nextToken: string | undefined;
	do {
		const page = (await call("DescribeLogGroups", {
			logGroupNamePrefix: WEBSITE_LOG_GROUP,
			nextToken,
		})) as DescribeLogGroupsResult;
		if (page.logGroups?.some((group) => group.logGroupName === WEBSITE_LOG_GROUP))
			return true;
		nextToken = page.nextToken;
	} while (nextToken);
	return false;
}

export interface CollectWebsiteHandoverEvidenceOptions {
	call: WebsiteReportAWSCall;
	deploymentArn?: string;
	record?: (event: string, value: unknown) => void;
}

/** Collect the production rollout evidence through read-only AWS operations. */
export async function collectWebsiteHandoverEvidence({
	call,
	deploymentArn,
	record = () => {},
}: CollectWebsiteHandoverEvidenceOptions): Promise<WebsiteHandoverReport> {
	let identity: GetCallerIdentityResult;
	try {
		identity = (await call("GetCallerIdentity", {})) as GetCallerIdentityResult;
	} catch (error) {
		throw operationError(
			"AWS credentials are unavailable or cannot establish the caller identity",
			error,
		);
	}
	if (identity.Account !== WEBSITE_ACCOUNT)
		throw new Error(
			`AWS caller identity is in account ${identity.Account ?? "unknown"}, not ${WEBSITE_ACCOUNT}`,
		);
	record("identity", { accountId: identity.Account, region: WEBSITE_REGION });

	let logGroupExists: boolean;
	try {
		logGroupExists = await websiteLogGroupExists(call);
	} catch (error) {
		throw operationError(
			`CloudWatch log group ${WEBSITE_LOG_GROUP} is unavailable or unreadable`,
			error,
		);
	}
	if (!logGroupExists)
		throw new Error(`CloudWatch log group ${WEBSITE_LOG_GROUP} does not exist`);
	record("log-group", { logGroup: WEBSITE_LOG_GROUP });

	const deployment = await resolveDeployment(call, deploymentArn);
	record("deployment", {
		arn: deployment.serviceDeploymentArn,
		status: deployment.status,
		startedAt: deployment.startedAt,
		finishedAt: deployment.finishedAt,
		targetServiceRevision: deployment.targetServiceRevision?.arn,
		sourceServiceRevisions: (deployment.sourceServiceRevisions ?? []).flatMap(
			(revision) => (revision.arn ? [revision.arn] : []),
		),
	});

	const [serviceEvents, logEvents] = await Promise.all([
		describeServiceEvents(call),
		filterLauncherLogEvents(
			call,
			deployment.startedAt.getTime() - EVENT_MARGIN_MS,
			deployment.finishedAt.getTime() + LOG_END_MARGIN_MS,
		),
	]);
	record("service-events", serviceEvents);
	const boundaries = sortBoundaries(
		logEvents.flatMap((event) => {
			const boundary = parseLauncherBoundary(event);
			return boundary ? [boundary] : [];
		}),
	);
	record("launcher-boundaries", boundaries);

	const taskArnSet = new Set(await listServiceTasks(call));
	const serviceWindowStart = deployment.startedAt.getTime() - EVENT_MARGIN_MS;
	const serviceWindowEnd = deployment.finishedAt.getTime() + EVENT_MARGIN_MS;
	for (const event of serviceEvents) {
		if (
			!validDate(event.createdAt) ||
			event.createdAt.getTime() < serviceWindowStart ||
			event.createdAt.getTime() > serviceWindowEnd
		)
			continue;
		for (const taskId of eventTaskIds(event.message)) {
			taskArnSet.add(
				`arn:aws:ecs:${WEBSITE_REGION}:${WEBSITE_ACCOUNT}:task/${WEBSITE_CLUSTER}/${taskId}`,
			);
		}
	}
	for (const taskId of taskIdsFromStreams(logEvents)) {
		taskArnSet.add(
			`arn:aws:ecs:${WEBSITE_REGION}:${WEBSITE_ACCOUNT}:task/${WEBSITE_CLUSTER}/${taskId}`,
		);
	}
	const described = await describeTasks(call, [...taskArnSet].sort());
	const report = buildWebsiteHandoverReport({
		deployment,
		serviceEvents,
		tasks: described.tasks,
		logEvents,
		undescribedTaskIds: described.undescribedTaskIds,
		warnings: described.warnings,
	});
	record("tasks", report.tasks);
	record("segments", report.segments);
	if (report.warnings.length) record("warnings", report.warnings);
	return report;
}

function cell(value: string): string {
	return value.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/[\r\n]/g, " ");
}

function seconds(milliseconds: number): string {
	return `${(milliseconds / 1000).toFixed(3)} s`;
}

function offset(milliseconds: number): string {
	const sign = milliseconds < 0 ? "-" : "+";
	return `${sign}${seconds(Math.abs(milliseconds))}`;
}

function formatPercent(value: number | undefined): string {
	return value === undefined ? "—" : `${value.toFixed(1)}%`;
}

function formatOptionalOffset(at: Date | undefined, origin: Date): string {
	return at ? offset(at.getTime() - origin.getTime()) : "—";
}

/** Render the compact operator-facing evidence table. */
export function renderWebsiteHandoverMarkdown(report: WebsiteHandoverReport): string {
	const origin = report.deployment.startedAt;
	const lines = [
		"# Website handover evidence",
		"",
		`- Deployment: \`${report.deployment.arn}\``,
		`- Status: ${report.deployment.status}; control-plane duration ${seconds(report.deployment.durationMs)} of ${seconds(report.budgetMs)} (${report.deployment.withinBudget ? `${seconds(report.deployment.remainingMs)} remaining` : `${seconds(-report.deployment.remainingMs)} over budget`})`,
		`- Window: ${report.deployment.startedAt.toISOString()} → ${report.deployment.finishedAt.toISOString()}`,
		`- Evidence sources: CloudWatch Logs \`${report.logGroup}\`, ECS service deployment, service events and task lifecycle (read-only)`,
		"- Segment rows follow the replacement/source task with the latest evidence in each role; the journal retains every collected task",
		"",
		"## Segments",
		"",
		"| Segment | Task | Start | End | Duration | Budget | Evidence |",
		"|---|---:|---:|---:|---:|---:|---|",
	];
	for (const segment of report.segments) {
		lines.push(
			`| ${cell(segment.label)} | ${shortTask(segment.taskId)} | ${formatOptionalOffset(segment.start, origin)} | ${formatOptionalOffset(segment.end, origin)} | ${segment.durationMs === undefined ? "—" : seconds(segment.durationMs)} | ${formatPercent(segment.percentOfBudget)} | ${cell(segment.evidence)}${segment.status === "measured" ? "" : ` (${segment.status})`} |`,
		);
	}
	lines.push("", "## Launcher boundaries", "");
	if (report.launcherBoundaries.length) {
		lines.push(
			"| Offset | Task | Boundary | Launcher elapsed | Detail |",
			"|---:|---:|---|---:|---|",
		);
		for (const boundary of report.launcherBoundaries) {
			const detail = boundary.kind === "readiness"
				? `HTTP ${boundary.status}`
				: boundary.kind === "drainEnd"
					? (boundary.reason ?? "")
					: boundary.kind === "drainStart"
						? `quiet ${boundary.quietMs}ms; cap ${boundary.drainCapMs}ms`
						: "";
			lines.push(
				`| ${offset(boundary.at.getTime() - origin.getTime())} | ${shortTask(boundary.taskId)} | ${boundary.kind} | ${boundary.elapsedMs === undefined ? "—" : `${boundary.elapsedMs}ms`} | ${cell(detail)} |`,
			);
		}
	} else lines.push("No launcher boundary lines were found in the deployment window.");
	lines.push("", "## ECS service-deployment milestones", "");
	if (report.deploymentEvents.length) {
		lines.push("| Offset | Milestone |", "|---:|---|");
		for (const event of report.deploymentEvents)
			lines.push(
				`| ${offset(event.at.getTime() - origin.getTime())} | ${cell(event.message)} |`,
			);
	}
	lines.push("", "## ECS service events", "");
	if (report.serviceEvents.length) {
		lines.push("| Offset | Event |", "|---:|---|");
		for (const event of report.serviceEvents)
			lines.push(
				`| ${offset(event.at.getTime() - origin.getTime())} | ${cell(event.message)} |`,
			);
	} else lines.push("No ECS service events were found in the deployment window.");
	if (report.warnings.length) {
		lines.push("", "## Warnings", "");
		for (const warning of report.warnings) lines.push(`- ${warning}`);
	}
	return `${lines.join("\n")}\n`;
}

export interface WebsiteHandoverReportCLIOptions {
	config: WebsiteHandoverAWSConfig;
	deploymentArn?: string;
	journal?: string;
	dependencies?: {
		append?: typeof appendFileSync;
		createCaller?: typeof createWebsiteReportAWSCaller;
		collect?: typeof collectWebsiteHandoverEvidence;
	};
}

/** Own the evidence journal, client lifetime and sanitized CLI failure boundary. */
export async function reportWebsiteHandover({
	config,
	deploymentArn,
	journal = process.env.WEBSITE_HANDOVER_JOURNAL,
	dependencies = {},
}: WebsiteHandoverReportCLIOptions): Promise<WebsiteHandoverReport> {
	const file = journal ?? join(tmpdir(), `website-handover-${randomUUID()}.ndjson`);
	writeFileSync(file, "", { flag: "wx", mode: 0o600 });
	const record = (event: string, value: unknown) => {
		const line = `${JSON.stringify({ event, value })}\n`;
		try {
			(dependencies.append ?? appendFileSync)(file, line);
		} catch {
			console.error("Website handover journal fallback:", line);
		}
	};
	let caller: ReturnType<typeof createWebsiteReportAWSCaller> | undefined;
	console.error("Website handover journal:", file);
	try {
		caller = (dependencies.createCaller ?? createWebsiteReportAWSCaller)(config);
		const collect = dependencies.collect ?? collectWebsiteHandoverEvidence;
		const report = await collect({
			call: caller.call,
			deploymentArn,
			record,
		});
		record("report", report);
		return report;
	} catch (error) {
		const shape = errorShape(error);
		record("cli-failed", { name: shape.name ?? "Error", code: shape.code ?? null });
		const message = error instanceof Error ? error.message : "unknown failure";
		throw new Error(`Website handover report failed: ${message}`);
	} finally {
		caller?.close();
	}
}

function credentialsConfig(argv: {
	profile?: string;
	useEnvCredentials?: boolean;
}): WebsiteHandoverAWSConfig {
	const profile = argv.profile ?? process.env.AWS_PROFILE;
	const useEnvCredentials =
		argv.useEnvCredentials ??
		(!argv.profile &&
			(process.env.CI === "true" || Boolean(process.env.AWS_ACCESS_KEY_ID)));
	if (!useEnvCredentials && !profile)
		throw new Error(
			"AWS credentials are unavailable: pass --profile, set AWS_PROFILE, or use AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY environment credentials",
		);
	return {
		profile,
		useEnvCredentials,
	};
}

async function main(): Promise<void> {
	dotenv.config({ path: "./deploy/ecr-deploy/.env", quiet: true });
	const argv = await yargs(hideBin(process.argv))
		.option("deployment", {
			describe: "Website ECS service deployment ARN (defaults to the latest SUCCESSFUL deployment)",
			type: "string",
		})
		.option("profile", {
			describe: "AWS profile for local read-only access (SSO or AWS login)",
			type: "string",
		})
		.option("use-env-credentials", {
			describe: "Use AWS environment credentials instead of a profile",
			type: "boolean",
		})
		.option("journal", {
			describe: "Path for the immutable NDJSON evidence journal",
			type: "string",
		})
		.strict()
		.help()
		.alias("help", "h")
		.parse();
	try {
		const report = await reportWebsiteHandover({
			config: credentialsConfig(argv),
			deploymentArn: argv.deployment,
			journal: argv.journal,
		});
		process.stdout.write(renderWebsiteHandoverMarkdown(report));
	} catch (error) {
		console.error(error instanceof Error ? error.message : error);
		process.exitCode = 1;
	}
}

if (
	process.argv[1] &&
	resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	await main();
}

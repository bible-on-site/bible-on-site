import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import type { ServiceDeployment, ServiceEvent, Task } from "@aws-sdk/client-ecs";
import type { FilteredLogEvent } from "@aws-sdk/client-cloudwatch-logs";
import type { HttpRequest } from "@smithy/types";
import {
	buildWebsiteHandoverReport,
	collectWebsiteHandoverEvidence,
	createWebsiteReportAWSCaller,
	parseLauncherBoundary,
	renderWebsiteHandoverMarkdown,
	reportWebsiteHandover,
	WEBSITE_ACCOUNT,
	WEBSITE_CLUSTER,
	WEBSITE_HANDOVER_BUDGET_MS,
	WEBSITE_LOG_GROUP,
	WEBSITE_REGION,
	WEBSITE_REPORT_READ_ONLY_OPERATIONS,
	WEBSITE_SERVICE,
	type WebsiteReportAWSCall,
	type WebsiteReportReadOnlyOperation,
	type WebsiteHandoverReport,
} from "./website-handover-report.mts";

const clusterArn = `arn:aws:ecs:${WEBSITE_REGION}:${WEBSITE_ACCOUNT}:cluster/${WEBSITE_CLUSTER}`;
const serviceArn = `arn:aws:ecs:${WEBSITE_REGION}:${WEBSITE_ACCOUNT}:service/${WEBSITE_CLUSTER}/${WEBSITE_SERVICE}`;
const deploymentArn = `arn:aws:ecs:${WEBSITE_REGION}:${WEBSITE_ACCOUNT}:service-deployment/${WEBSITE_CLUSTER}/${WEBSITE_SERVICE}/NCWGC2ZR-taawPAYrIaU5`;
const olderDeploymentArn = `arn:aws:ecs:${WEBSITE_REGION}:${WEBSITE_ACCOUNT}:service-deployment/${WEBSITE_CLUSTER}/${WEBSITE_SERVICE}/OLDER2ZR-taawPAYrIaU5`;
const revisionPrefix = `arn:aws:ecs:${WEBSITE_REGION}:${WEBSITE_ACCOUNT}:service-revision/${WEBSITE_CLUSTER}/${WEBSITE_SERVICE}/`;
const targetRevision = `${revisionPrefix}111`;
const sourceRevision = `${revisionPrefix}100`;
const replacementId = "a".repeat(32);
const sourceId = "b".repeat(32);
const taskArn = (id: string) =>
	`arn:aws:ecs:${WEBSITE_REGION}:${WEBSITE_ACCOUNT}:task/${WEBSITE_CLUSTER}/${id}`;
const start = new Date("2026-11-20T10:00:00.000Z");
const at = (milliseconds: number) => new Date(start.getTime() + milliseconds);
const finish = at(135_000);

function deployment(): ServiceDeployment {
	return {
		serviceDeploymentArn: deploymentArn,
		clusterArn,
		serviceArn,
		status: "SUCCESSFUL",
		createdAt: start,
		startedAt: start,
		finishedAt: finish,
		updatedAt: finish,
		targetServiceRevision: {
			arn: targetRevision,
			requestedTaskCount: 1,
			runningTaskCount: 1,
			pendingTaskCount: 0,
		},
		sourceServiceRevisions: [
			{
				arn: sourceRevision,
				requestedTaskCount: 0,
				runningTaskCount: 0,
				pendingTaskCount: 0,
			},
		],
	} as ServiceDeployment;
}

function replacementTask(): Task {
	return {
		taskArn: taskArn(replacementId),
		clusterArn,
		group: `service:${WEBSITE_SERVICE}`,
		startedBy: "ecs-svc/111",
		lastStatus: "RUNNING",
		desiredStatus: "RUNNING",
		healthStatus: "HEALTHY",
		createdAt: at(1_000),
		pullStartedAt: at(3_000),
		pullStoppedAt: at(15_000),
		startedAt: at(17_000),
	} as Task;
}

function sourceTask(): Task {
	return {
		taskArn: taskArn(sourceId),
		clusterArn,
		group: `service:${WEBSITE_SERVICE}`,
		startedBy: "ecs-svc/100",
		lastStatus: "STOPPED",
		desiredStatus: "STOPPED",
		healthStatus: "HEALTHY",
		stoppingAt: at(70_000),
		executionStoppedAt: at(121_000),
		stoppedAt: at(128_000),
		stopCode: "ServiceSchedulerInitiated",
	} as Task;
}

function logEvent(
	taskId: string,
	milliseconds: number,
	message: string,
): FilteredLogEvent {
	return {
		logStreamName: `ecs/website/${taskId}`,
		timestamp: at(milliseconds).getTime(),
		ingestionTime: at(milliseconds + 25).getTime(),
		message,
	};
}

function launcherEvents(): FilteredLogEvent[] {
	return [
		logEvent(
			replacementId,
			18_000,
			"Website listener accepting connections after 900ms",
		),
		logEvent(
			replacementId,
			45_000,
			"Website readiness probe: HTTP 200 after 27900ms",
		),
		logEvent(
			sourceId,
			70_500,
			"Website draining cached DNS requests: forwarding SIGTERM after 30000ms without inbound connections, once this task has been out of discovery answers for 10000ms (45000ms when discovery is unreadable), or 90000ms at most",
		),
		logEvent(
			sourceId,
			105_000,
			"Website task left discovery answers after 34500ms",
		),
		logEvent(
			sourceId,
			120_000,
			"Website drain saw no inbound connections after 49500ms; forwarding SIGTERM to server.js",
		),
	];
}

function serviceEvents(): ServiceEvent[] {
	return [
		{
			id: "outside",
			createdAt: at(-10_000),
			message: `(service ${WEBSITE_SERVICE}) has started 1 tasks: (task ${"c".repeat(32)}).`,
		},
		{
			id: "start",
			createdAt: at(2_000),
			message: `(service ${WEBSITE_SERVICE}) has started 1 tasks: (task ${replacementId}).`,
		},
		{
			id: "drain",
			createdAt: at(70_000),
			message: `(service ${WEBSITE_SERVICE}) has begun draining connections on 1 tasks.`,
		},
		{
			id: "steady",
			createdAt: at(134_000),
			message: `(service ${WEBSITE_SERVICE}) has reached a steady state.`,
		},
	] as ServiceEvent[];
}

function builtReport() {
	return buildWebsiteHandoverReport({
		deployment: deployment(),
		serviceEvents: serviceEvents(),
		tasks: [replacementTask(), sourceTask()],
		logEvents: launcherEvents(),
	});
}

function segment(report: WebsiteHandoverReport, id: string) {
	const row = report.segments.find((value) => value.id === id);
	assert.ok(row, `missing segment ${id}`);
	return row;
}

test("launcher boundary parser extracts every production boundary shape", () => {
	const parsed = launcherEvents().map((event) => parseLauncherBoundary(event));
	assert.deepEqual(
		parsed.map((boundary) => boundary?.kind),
		["listener", "readiness", "drainStart", "discoveryRemoval", "drainEnd"],
	);
	assert.equal(parsed[0]?.elapsedMs, 900);
	assert.equal(parsed[1]?.status, 200);
	assert.equal(parsed[1]?.elapsedMs, 27_900);
	assert.deepEqual(
		{
			quietMs: parsed[2]?.quietMs,
			routerCacheMs: parsed[2]?.routerCacheMs,
			unreadableMinMs: parsed[2]?.unreadableMinMs,
			drainCapMs: parsed[2]?.drainCapMs,
		},
		{
			quietMs: 30_000,
			routerCacheMs: 10_000,
			unreadableMinMs: 45_000,
			drainCapMs: 90_000,
		},
	);
	assert.equal(parsed[3]?.elapsedMs, 34_500);
	assert.equal(parsed[4]?.reason, "saw no inbound connections");
	assert.equal(
		parseLauncherBoundary(
			logEvent(
				sourceId,
				160_000,
				"Website drain reached the deadline after 90000ms; forwarding SIGTERM to server.js",
			),
		)?.reason,
		"reached the deadline",
	);
	assert.equal(
		parseLauncherBoundary({
			logStreamName: "ecs/website/not-a-task",
			timestamp: start.getTime(),
			message: "Website listener accepting connections after 1ms",
		}),
		undefined,
	);
	assert.equal(
		parseLauncherBoundary({
			logStreamName: `ecs/website/${replacementId}`,
			timestamp: start.getTime(),
			message: "Website readiness probe attempt failed: ECONNREFUSED",
		}),
		undefined,
	);
});

test("report segments split startup, admission, DNS drain, exit and ENI cleanup against the budget", () => {
	const report = builtReport();
	assert.equal(report.deployment.durationMs, 135_000);
	assert.equal(report.deployment.withinBudget, true);
	assert.equal(report.deployment.remainingMs, WEBSITE_HANDOVER_BUDGET_MS - 135_000);
	assert.equal(segment(report, "protected-handover-total").percentOfBudget, 45);
	assert.equal(segment(report, "replacement-placement").durationMs, 1_000);
	assert.equal(segment(report, "replacement-before-pull").durationMs, 2_000);
	assert.equal(segment(report, "replacement-image-pull").durationMs, 12_000);
	assert.equal(segment(report, "replacement-container-start").durationMs, 2_000);
	assert.equal(segment(report, "listener-start").durationMs, 1_000);
	assert.equal(segment(report, "readiness-warm").durationMs, 27_000);
	assert.equal(segment(report, "admission-propagation").durationMs, 25_000);
	assert.equal(segment(report, "admission-propagation").status, "inferred");
	assert.equal(segment(report, "sigterm-delivery").durationMs, 500);
	assert.equal(segment(report, "cloud-map-removal").durationMs, 34_500);
	assert.equal(segment(report, "drain-decision").durationMs, 15_000);
	assert.match(
		segment(report, "drain-decision").evidence,
		/saw no inbound connections/,
	);
	assert.equal(segment(report, "server-exit").durationMs, 1_000);
	assert.equal(segment(report, "eni-teardown").durationMs, 7_000);
	assert.equal(segment(report, "control-plane-tail").durationMs, 7_000);
	assert.equal(
		report.segments
			.filter((row) => row.id !== "protected-handover-total")
			.reduce((total, row) => total + (row.durationMs ?? 0), 0),
		135_000,
	);
	assert.deepEqual(
		report.serviceEvents.map((event) => event.id),
		["start", "drain", "steady"],
	);
	assert.deepEqual(
		report.deploymentEvents.map((event) => event.message),
		[
			"service deployment created",
			"service deployment started",
			"service deployment finished SUCCESSFUL",
		],
	);
	const replacement = report.tasks.find((task) => task.taskId === replacementId);
	const source = report.tasks.find((task) => task.taskId === sourceId);
	assert.equal(replacement?.role, "replacement");
	assert.equal(source?.role, "source");
	assert.equal(replacement?.launcher.readiness?.status, 200);
	assert.equal(source?.launcher.drainEnd?.reason, "saw no inbound connections");
	assert.deepEqual(report.warnings, []);
});

test("markdown emits the per-segment budget table plus launcher and ECS evidence", () => {
	const markdown = renderWebsiteHandoverMarkdown(builtReport());
	assert.match(markdown, /control-plane duration 135\.000 s of 300\.000 s/);
	assert.match(markdown, /first listening socket → first readiness response/);
	assert.match(markdown, /27\.000 s/);
	assert.match(markdown, /launcher drain reason: saw no inbound connections/);
	assert.match(markdown, /scheduler admission \(inferred\)/);
	assert.match(markdown, /service deployment finished SUCCESSFUL/);
	assert.match(markdown, /has begun draining connections on 1 tasks/);
	assert.match(markdown, /task left discovery answers/);
	assert.doesNotMatch(markdown, /task c{32}/);
});

test("markdown escapes backslashes before escaping table pipes", () => {
	const report = buildWebsiteHandoverReport({
		deployment: deployment(),
		serviceEvents: [
			{
				id: "escaping",
				createdAt: at(80_000),
				message: "backslash \\ pipe | newline\nnext\rend",
			},
		] as ServiceEvent[],
		tasks: [replacementTask(), sourceTask()],
		logEvents: launcherEvents(),
	});
	const markdown = renderWebsiteHandoverMarkdown(report);
	assert.ok(markdown.includes("backslash \\\\ pipe \\| newline next end"));
});

test("log-only tasks remain usable when historical ECS task descriptions have expired", () => {
	const report = buildWebsiteHandoverReport({
		deployment: deployment(),
		serviceEvents: [],
		tasks: [],
		logEvents: launcherEvents(),
		undescribedTaskIds: [replacementId, sourceId, "f".repeat(32)],
		warnings: [`ECS task evidence unavailable for ${sourceId}: MISSING`],
	});
	const replacement = report.tasks.find((task) => task.taskId === replacementId);
	const source = report.tasks.find((task) => task.taskId === sourceId);
	const serviceEventOnly = report.tasks.find((task) => task.taskId === "f".repeat(32));
	assert.equal(replacement?.role, "replacement");
	assert.equal(replacement?.described, false);
	assert.equal(source?.role, "source");
	assert.equal(serviceEventOnly?.role, "unknown");
	assert.equal(serviceEventOnly?.described, false);
	assert.equal(segment(report, "readiness-warm").durationMs, 27_000);
	assert.equal(segment(report, "cloud-map-removal").durationMs, 34_500);
	assert.equal(segment(report, "drain-decision").durationMs, 15_000);
	assert.equal(segment(report, "replacement-image-pull").status, "missing");
	assert.ok(
		report.warnings.some((warning) => warning.includes("MISSING")),
	);
});

test("launcher boundaries preserve task roles when startedBy metadata is missing", () => {
	const report = buildWebsiteHandoverReport({
		deployment: deployment(),
		serviceEvents: serviceEvents(),
		tasks: [
			{ ...replacementTask(), startedBy: undefined },
			{ ...sourceTask(), startedBy: undefined },
		],
		logEvents: launcherEvents(),
	});
	assert.equal(
		report.tasks.find((task) => task.taskId === replacementId)?.role,
		"replacement",
	);
	assert.equal(
		report.tasks.find((task) => task.taskId === sourceId)?.role,
		"source",
	);
	assert.equal(segment(report, "readiness-warm").durationMs, 27_000);
	assert.equal(segment(report, "cloud-map-removal").durationMs, 34_500);
});

test("the task with the latest evidence owns each critical role", () => {
	const retryId = "d".repeat(32);
	const retriedReplacement = {
		...replacementTask(),
		taskArn: taskArn(retryId),
		createdAt: at(46_000),
		pullStartedAt: at(47_000),
		pullStoppedAt: at(48_000),
		startedAt: at(50_000),
	} as Task;
	const report = buildWebsiteHandoverReport({
		deployment: deployment(),
		serviceEvents: serviceEvents(),
		tasks: [replacementTask(), retriedReplacement, sourceTask()],
		logEvents: launcherEvents(),
	});
	assert.equal(segment(report, "replacement-placement").taskId, retryId);
	assert.equal(segment(report, "replacement-placement").durationMs, 46_000);
	assert.equal(segment(report, "listener-start").taskId, retryId);
	assert.equal(segment(report, "listener-start").status, "partial");
	assert.ok(
		report.warnings.some((warning) =>
			warning.includes(`Replacement task ${retryId} is missing listener or readiness`),
		),
	);
});

test("post-rollout same-revision tasks do not replace rollout launcher evidence", () => {
	const lateId = "e".repeat(32);
	const postRolloutReplacement = {
		...replacementTask(),
		taskArn: taskArn(lateId),
		createdAt: new Date(finish.getTime() + 1_000),
		pullStartedAt: new Date(finish.getTime() + 2_000),
		pullStoppedAt: new Date(finish.getTime() + 3_000),
		startedAt: new Date(finish.getTime() + 4_000),
	} as Task;
	const timelessId = "f".repeat(32);
	const timelessReplacement = {
		taskArn: taskArn(timelessId),
		clusterArn,
		group: `service:${WEBSITE_SERVICE}`,
		startedBy: "ecs-svc/111",
		lastStatus: "RUNNING",
	} as Task;
	const report = buildWebsiteHandoverReport({
		deployment: deployment(),
		serviceEvents: serviceEvents(),
		tasks: [
			replacementTask(),
			postRolloutReplacement,
			timelessReplacement,
			sourceTask(),
		],
		logEvents: launcherEvents(),
	});
	assert.equal(
		report.tasks.find((task) => task.taskId === lateId)?.role,
		"unknown",
	);
	assert.equal(
		report.tasks.find((task) => task.taskId === timelessId)?.role,
		"unknown",
	);
	assert.equal(segment(report, "replacement-placement").taskId, replacementId);
	assert.equal(segment(report, "listener-start").taskId, replacementId);
	assert.equal(segment(report, "readiness-warm").durationMs, 27_000);
});

test("launcher evidence preserves rollout role when ECS task timestamps are missing", () => {
	const timelessId = "f".repeat(32);
	const timelessReplacement = {
		taskArn: taskArn(timelessId),
		clusterArn,
		group: `service:${WEBSITE_SERVICE}`,
		startedBy: "ecs-svc/111",
		lastStatus: "RUNNING",
	} as Task;
	const logEvents = launcherEvents().map((event) =>
		event.logStreamName === `ecs/website/${replacementId}`
			? { ...event, logStreamName: `ecs/website/${timelessId}` }
			: event,
	);
	const report = buildWebsiteHandoverReport({
		deployment: deployment(),
		serviceEvents: serviceEvents(),
		tasks: [timelessReplacement, sourceTask()],
		logEvents,
	});
	const evidence = report.tasks.find((task) => task.taskId === timelessId);
	assert.equal(evidence?.role, "replacement");
	assert.ok(evidence?.launcher.listener);
	assert.equal(segment(report, "listener-start").taskId, timelessId);
	assert.equal(segment(report, "listener-start").durationMs, 900);
	assert.equal(segment(report, "listener-start").status, "inferred");
});

test("missing launcher instrumentation is visible without failing evidence collection", () => {
	const report = buildWebsiteHandoverReport({
		deployment: deployment(),
		serviceEvents: [],
		tasks: [replacementTask(), sourceTask()],
		logEvents: [],
	});
	assert.equal(segment(report, "listener-start").status, "partial");
	assert.equal(segment(report, "readiness-warm").status, "missing");
	assert.equal(segment(report, "cloud-map-removal").status, "missing");
	assert.ok(
		report.warnings.some((warning) =>
			warning.includes("missing listener or readiness"),
		),
	);
	assert.ok(
		report.warnings.some((warning) => warning.includes("missing drain start")),
	);
	const markdown = renderWebsiteHandoverMarkdown(report);
	assert.match(markdown, /## Warnings/);
	assert.match(markdown, /missing listener or readiness/);
	assert.match(markdown, /No launcher boundary lines were found/);
	assert.match(markdown, /No ECS service events were found/);
});

test("report rejects foreign status or incoherent deployment bounds", () => {
	for (const [mutate, expected] of [
		[
			() => ({ ...deployment(), status: "IN_PROGRESS" as const }),
			/not SUCCESSFUL/,
		],
		[
			() => ({ ...deployment(), finishedAt: undefined }),
			/missing bounded start\/finish times/,
		],
		[
			() => ({
				...deployment(),
				startedAt: finish,
				finishedAt: start,
			}),
			/finish precedes its start/,
		],
	] as const) {
		assert.throws(
			() =>
				buildWebsiteHandoverReport({
					deployment: mutate() as ServiceDeployment,
					serviceEvents: [],
					tasks: [],
					logEvents: [],
				}),
			expected,
		);
	}
});

interface RecordedCall {
	operation: string;
	input: Record<string, unknown>;
}

function collectorFixture(
	options: { missingTask?: boolean; omitSummaryFinish?: boolean } = {},
) {
	const calls: RecordedCall[] = [];
	const events = launcherEvents();
	const call: WebsiteReportAWSCall = async (operation, input = {}) => {
		calls.push({ operation, input });
		switch (operation) {
			case "GetCallerIdentity":
				return { Account: WEBSITE_ACCOUNT };
			case "DescribeLogGroups":
				if (!input.nextToken)
					return { logGroups: [], nextToken: "log-groups-page-2" };
				return { logGroups: [{ logGroupName: WEBSITE_LOG_GROUP }] };
			case "ListServiceDeployments":
				if (!input.nextToken)
					return {
						serviceDeployments: [],
						nextToken: "deployments-page-2",
					};
				return {
					serviceDeployments: [
						{
							serviceDeploymentArn: deploymentArn,
							clusterArn,
							serviceArn,
							createdAt: start,
							startedAt: start,
							...(options.omitSummaryFinish ? {} : { finishedAt: finish }),
							status: "SUCCESSFUL",
						},
						...(options.omitSummaryFinish
							? [
									{
										serviceDeploymentArn: olderDeploymentArn,
										clusterArn,
										serviceArn,
										finishedAt: at(60_000),
										status: "SUCCESSFUL",
									},
								]
							: []),
					],
				};
			case "DescribeServiceDeployments":
				return { serviceDeployments: [deployment()], failures: [] };
			case "DescribeServices":
				return {
					services: [
						{
							serviceArn,
							serviceName: WEBSITE_SERVICE,
							events: serviceEvents(),
						},
					],
					failures: [],
				};
			case "FilterLogEvents":
				if (!input.nextToken)
					return { events: [], nextToken: "logs-page-2" };
				return { events };
			case "ListTasks": {
				if (input.serviceName !== WEBSITE_SERVICE) return { taskArns: [] };
				return {
					taskArns:
						input.desiredStatus === "RUNNING"
							? [taskArn(replacementId)]
							: [taskArn(sourceId)],
				};
			}
			case "DescribeTasks":
				return {
					tasks: options.missingTask ? [replacementTask()] : [replacementTask(), sourceTask()],
					failures: options.missingTask
						? [{ arn: taskArn(sourceId), reason: "MISSING" }]
						: [],
				};
		}
	};
	return { call, calls };
}

test("early success cleanup semantics are explicit in handover proof", () => {
	const withEarlySuccess = (
		healthyPercent: number,
		sourceServiceRevisionCleanup: "BLOCKING" | "DEFERRED",
	) =>
		({
			...deployment(),
			deploymentConfiguration: {
				earlySuccessCriteria: {
					enable: true,
					healthyPercent,
					sourceServiceRevisionCleanup,
				},
			},
		}) as ServiceDeployment;
	const input = (serviceDeployment: ServiceDeployment) => ({
		deployment: serviceDeployment,
		serviceEvents: serviceEvents(),
		tasks: [replacementTask(), sourceTask()],
		logEvents: launcherEvents(),
	});
	const deferredInput = input(withEarlySuccess(50, "DEFERRED"));
	const deferredSource = {
		...sourceTask(),
		executionStoppedAt: at(136_000),
		stoppedAt: at(140_000),
	} as Task;
	const deferred = buildWebsiteHandoverReport({
		...deferredInput,
		tasks: [replacementTask(), deferredSource],
	});
	assert.equal(segment(deferred, "protected-handover-total").status, "partial");
	assert.match(
		segment(deferred, "protected-handover-total").evidence,
		/early success can precede full cleanup/,
	);
	assert.equal(segment(deferred, "control-plane-tail").status, "partial");
	assert.equal(segment(deferred, "control-plane-tail").durationMs, undefined);
	assert.match(
		segment(deferred, "control-plane-tail").evidence,
		/end precedes start/,
	);
	assert.ok(
		deferred.warnings.some((warning) =>
			warning.includes("not authoritative handover proof"),
		),
	);
	const blocking = buildWebsiteHandoverReport(input(withEarlySuccess(100, "BLOCKING")));
	assert.equal(segment(blocking, "protected-handover-total").status, "measured");
	assert.ok(
		!blocking.warnings.some((warning) =>
			warning.includes("not authoritative handover proof"),
		),
	);
});

test("collector resolves the latest completed deployment and paginates partial CloudWatch and deployment pages", async () => {
	const { call, calls } = collectorFixture();
	const records: [string, unknown][] = [];
	const report = await collectWebsiteHandoverEvidence({
		call,
		record: (event, value) => records.push([event, value]),
	});
	assert.equal(report.deployment.arn, deploymentArn);
	assert.equal(report.deployment.durationMs, 135_000);
	assert.equal(report.launcherBoundaries.length, 5);
	assert.deepEqual(
		report.serviceEvents.map((event) => event.id),
		["start", "drain", "steady"],
	);
	assert.equal(segment(report, "cloud-map-removal").durationMs, 34_500);
	assert.deepEqual(
		[...new Set(calls.map(({ operation }) => operation))].sort(),
		[...WEBSITE_REPORT_READ_ONLY_OPERATIONS].sort(),
	);
	const groupCalls = calls.filter(
		({ operation }) => operation === "DescribeLogGroups",
	);
	assert.equal(groupCalls.length, 2);
	assert.equal(groupCalls[0].input.logGroupNamePrefix, WEBSITE_LOG_GROUP);
	assert.equal(groupCalls[1].input.nextToken, "log-groups-page-2");
	const logCalls = calls.filter(({ operation }) => operation === "FilterLogEvents");
	assert.equal(logCalls.length, 2);
	assert.equal(logCalls[0].input.nextToken, undefined);
	assert.equal(logCalls[1].input.nextToken, "logs-page-2");
	assert.equal(logCalls[0].input.logGroupName, WEBSITE_LOG_GROUP);
	assert.equal(logCalls[0].input.filterPattern, "Website");
	const deploymentCalls = calls.filter(
		({ operation }) => operation === "ListServiceDeployments",
	);
	assert.equal(deploymentCalls.length, 2);
	assert.equal(deploymentCalls[1].input.nextToken, "deployments-page-2");
	const taskListCalls = calls.filter(({ operation }) => operation === "ListTasks");
	assert.deepEqual(
		taskListCalls.map(({ input }) => [input.serviceName, input.desiredStatus, input.startedBy]),
		[
			[WEBSITE_SERVICE, "RUNNING", undefined],
			[WEBSITE_SERVICE, "STOPPED", undefined],
		],
	);
	for (const { operation } of calls)
		assert.ok(
			(WEBSITE_REPORT_READ_ONLY_OPERATIONS as readonly string[]).includes(operation),
			`${operation} must stay read-only`,
		);
	assert.deepEqual(
		records.map(([event]) => event),
		[
			"identity",
			"log-group",
			"deployment",
			"service-events",
			"launcher-boundaries",
			"tasks",
			"segments",
		],
	);
});

test("collector ranks an undated successful summary by its described finish time", async () => {
	const { call, calls } = collectorFixture({ omitSummaryFinish: true });
	const report = await collectWebsiteHandoverEvidence({ call });
	assert.equal(report.deployment.arn, deploymentArn);
	assert.equal(report.deployment.durationMs, 135_000);
	const describeCalls = calls.filter(
		({ operation }) => operation === "DescribeServiceDeployments",
	);
	assert.deepEqual(
		describeCalls.map(({ input }) => input.serviceDeploymentArns),
		[[deploymentArn]],
	);
});

test("collector batches undated deployment descriptions in API-sized groups", async () => {
	const fixture = collectorFixture();
	const arnPrefix = deploymentArn.slice(0, deploymentArn.lastIndexOf("/") + 1);
	const extraArns = Array.from(
		{ length: 20 },
		(_, index) => `${arnPrefix}extra-${index}`,
	);
	const undatedSummary = (arn: string) => ({
		serviceDeploymentArn: arn,
		clusterArn,
		serviceArn,
		createdAt: start,
		startedAt: start,
		status: "SUCCESSFUL" as const,
	});
	const fullDeployment = (arn: string, finishOffsetMs: number) =>
		({
			...deployment(),
			serviceDeploymentArn: arn,
			finishedAt: at(finishOffsetMs),
		}) as ServiceDeployment;
	const fullByArn = new Map<string, ServiceDeployment>([
		[deploymentArn, deployment()],
		...extraArns.map((arn, index): [string, ServiceDeployment] => [
			arn,
			fullDeployment(arn, 1_000 + index),
		]),
	]);
	const describeBatches: string[][] = [];
	const call: WebsiteReportAWSCall = async (operation, input = {}) => {
		if (operation === "ListServiceDeployments")
			return {
				serviceDeployments: [deploymentArn, ...extraArns].map(undatedSummary),
			};
		if (operation === "DescribeServiceDeployments") {
			const arns = input.serviceDeploymentArns as string[];
			describeBatches.push(arns);
			return {
				serviceDeployments: arns.map((arn) => fullByArn.get(arn)),
				failures: [],
			};
		}
		return fixture.call(operation, input);
	};
	const report = await collectWebsiteHandoverEvidence({ call });
	assert.equal(report.deployment.arn, deploymentArn);
	assert.deepEqual(
		describeBatches.map((batch) => batch.length),
		[20, 1],
	);
	assert.ok(describeBatches[0].includes(deploymentArn));
});

test("collector validates a start time only for the winning undated deployment", async () => {
	const fixture = collectorFixture();
	const callFor = (candidateFinishMs: number): WebsiteReportAWSCall =>
		async (operation, input = {}) => {
			if (operation === "ListServiceDeployments")
				return {
					serviceDeployments: [
						{
							serviceDeploymentArn: deploymentArn,
							clusterArn,
							serviceArn,
							createdAt: start,
							startedAt: start,
							finishedAt: finish,
							status: "SUCCESSFUL",
						},
						{
							serviceDeploymentArn: olderDeploymentArn,
							clusterArn,
							serviceArn,
							createdAt: start,
							startedAt: start,
							status: "SUCCESSFUL",
						},
					],
				};
			if (
				operation === "DescribeServiceDeployments" &&
				(input.serviceDeploymentArns as string[])[0] === olderDeploymentArn
			)
				return {
					serviceDeployments: [
						{
							...deployment(),
							serviceDeploymentArn: olderDeploymentArn,
							startedAt: undefined,
							finishedAt: at(candidateFinishMs),
						},
					],
					failures: [],
				};
			return fixture.call(operation, input);
		};
	const report = await collectWebsiteHandoverEvidence({ call: callFor(60_000) });
	assert.equal(report.deployment.arn, deploymentArn);
	await assert.rejects(
		collectWebsiteHandoverEvidence({ call: callFor(180_000) }),
		/missing bounded start\/finish times/,
	);
});

test("collector validates status only for the winning undated deployment", async () => {
	const fixture = collectorFixture();
	const callFor = (candidateFinishMs: number): WebsiteReportAWSCall =>
		async (operation, input = {}) => {
			if (operation === "ListServiceDeployments")
				return {
					serviceDeployments: [
						{
							serviceDeploymentArn: deploymentArn,
							createdAt: start,
							startedAt: start,
							finishedAt: finish,
						},
						{
							serviceDeploymentArn: olderDeploymentArn,
							createdAt: start,
							startedAt: start,
						},
					],
				};
			if (
				operation === "DescribeServiceDeployments" &&
				(input.serviceDeploymentArns as string[])[0] === olderDeploymentArn
			)
				return {
					serviceDeployments: [
						{
							...deployment(),
							serviceDeploymentArn: olderDeploymentArn,
							clusterArn: undefined,
							serviceArn: undefined,
							status: undefined,
							finishedAt: at(candidateFinishMs),
						},
					],
					failures: [],
				};
			return fixture.call(operation, input);
		};
	const report = await collectWebsiteHandoverEvidence({ call: callFor(60_000) });
	assert.equal(report.deployment.arn, deploymentArn);
	await assert.rejects(
		collectWebsiteHandoverEvidence({ call: callFor(180_000) }),
		/missing status/,
	);
});

test("collector keeps expired historical task descriptions as partial evidence", async () => {
	const { call } = collectorFixture({ missingTask: true });
	const report = await collectWebsiteHandoverEvidence({ call });
	assert.ok(
		report.warnings.some((warning) =>
			warning.includes(`ECS task evidence unavailable for ${sourceId}: MISSING`),
		),
	);
	const source = report.tasks.find((task) => task.taskId === sourceId);
	assert.equal(source?.role, "source");
	assert.equal(source?.described, false);
	assert.equal(segment(report, "cloud-map-removal").durationMs, 34_500);
});

test("collector ignores task descriptions outside the website service", async () => {
	const foreignId = "e".repeat(32);
	const fixture = collectorFixture();
	const call: WebsiteReportAWSCall = async (operation, input = {}) => {
		if (operation === "DescribeTasks")
			return {
				tasks: [
					replacementTask(),
					sourceTask(),
					{
						...sourceTask(),
						taskArn: taskArn(foreignId),
						group: "service:other-service",
					},
				],
				failures: [],
			};
		return fixture.call(operation, input);
	};
	const report = await collectWebsiteHandoverEvidence({ call });
	assert.ok(
		report.warnings.some((warning) =>
			warning.includes(`Ignoring task outside the website service: ${foreignId}`),
		),
	);
	assert.equal(
		report.tasks.some((task) => task.taskId === foreignId),
		false,
	);
});

test("collector rejects unreadable deployment or service evidence clearly", async () => {
	for (const failure of [
		{
			operation: "DescribeServiceDeployments",
			response: { serviceDeployments: [], failures: [{ reason: "MISSING" }] },
			expected: /Website service deployment is unavailable: MISSING/,
		},
		{
			operation: "DescribeServices",
			response: { services: [], failures: [{ reason: "ACCESSDENIED" }] },
			expected: /Website ECS service is unavailable: ACCESSDENIED/,
		},
	] as const) {
		const fixture = collectorFixture();
		const call: WebsiteReportAWSCall = async (operation, input = {}) => {
			if (operation === failure.operation) return failure.response;
			return fixture.call(operation, input);
		};
		await assert.rejects(
			collectWebsiteHandoverEvidence({ call, deploymentArn }),
			failure.expected,
		);
	}
});

test("collector rejects credentials failures and log group absence clearly without exposing SDK details", async () => {
	for (const failure of [
		{
			operation: "GetCallerIdentity",
			error: Object.assign(new Error("secret credential chain detail"), {
				name: "CredentialsProviderError",
			}),
			expected: /AWS credentials are unavailable or cannot establish the caller identity \(CredentialsProviderError\)/,
		},
		{
			operation: "DescribeLogGroups",
			error: Object.assign(new Error("secret IAM policy detail"), {
				name: "AccessDeniedException",
			}),
			expected:
				/CloudWatch log group \/ecs\/bible-on-site-website is unavailable or unreadable \(AccessDeniedException\)/,
		},
	] as const) {
		const call: WebsiteReportAWSCall = async (operation) => {
			if (operation === failure.operation) throw failure.error;
			if (operation === "GetCallerIdentity") return { Account: WEBSITE_ACCOUNT };
			return {};
		};
		await assert.rejects(
			collectWebsiteHandoverEvidence({ call }),
			(error: unknown) => {
				assert.ok(error instanceof Error);
				assert.match(error.message, failure.expected);
				assert.doesNotMatch(error.message, /secret/);
				return true;
			},
		);
	}

	const missingGroup: WebsiteReportAWSCall = async (operation) => {
		if (operation === "GetCallerIdentity") return { Account: WEBSITE_ACCOUNT };
		if (operation === "DescribeLogGroups") return { logGroups: [] };
		throw new Error(`unexpected operation ${operation}`);
	};
	await assert.rejects(
		collectWebsiteHandoverEvidence({ call: missingGroup }),
		/CloudWatch log group \/ecs\/bible-on-site-website does not exist/,
	);

	const wrongAccount: WebsiteReportAWSCall = async (operation) => {
		if (operation === "GetCallerIdentity") return { Account: "111111111111" };
		throw new Error(`unexpected operation ${operation}`);
	};
	await assert.rejects(
		collectWebsiteHandoverEvidence({ call: wrongAccount }),
		/account 111111111111, not 250598594267/,
	);
});

test("collector rejects a foreign or incomplete deployment before reading evidence", async () => {
	const calls: string[] = [];
	const call: WebsiteReportAWSCall = async (operation) => {
		calls.push(operation);
		if (operation === "GetCallerIdentity") return { Account: WEBSITE_ACCOUNT };
		if (operation === "DescribeLogGroups")
			return { logGroups: [{ logGroupName: WEBSITE_LOG_GROUP }] };
		if (operation === "DescribeServiceDeployments")
			return {
				serviceDeployments: [
					{
						...deployment(),
						status: "IN_PROGRESS",
						finishedAt: undefined,
					},
				],
				failures: [],
			};
		throw new Error(`unexpected operation ${operation}`);
	};
	await assert.rejects(
		collectWebsiteHandoverEvidence({ call, deploymentArn }),
		/not SUCCESSFUL/,
	);
	assert.deepEqual(calls, [
		"GetCallerIdentity",
		"DescribeLogGroups",
		"DescribeServiceDeployments",
	]);
	await assert.rejects(
		collectWebsiteHandoverEvidence({
			call,
			deploymentArn: deploymentArn.replace(WEBSITE_SERVICE, "other-service"),
		}),
		/production service/,
	);
});

test("AWS caller is explicitly read-only and requires credentials before network use", async () => {
	assert.deepEqual(WEBSITE_REPORT_READ_ONLY_OPERATIONS, [
		"GetCallerIdentity",
		"DescribeLogGroups",
		"FilterLogEvents",
		"ListServiceDeployments",
		"DescribeServiceDeployments",
		"DescribeServices",
		"ListTasks",
		"DescribeTasks",
	]);
	assert.throws(
		() => createWebsiteReportAWSCaller({}),
		/credentials are unavailable/,
	);
	const caller = createWebsiteReportAWSCaller(
		{
			useEnvCredentials: true,
		},
		{
			credentials: async () => ({
				accessKeyId: "TESTACCESSKEY",
				secretAccessKey: "test-secret",
			}),
		},
	);
	try {
		await assert.rejects(
			caller.call("UpdateService" as never),
			/permits only read-only AWS operations/,
		);
	} finally {
		caller.close();
	}
});

test("AWS caller serializes the read-only operations and sanitizes SDK failures", async () => {
	const seen: { operation: string; input: Record<string, unknown> }[] = [];
	let destroyed = 0;
	const caller = createWebsiteReportAWSCaller(
		{
			useEnvCredentials: true,
		},
		{
			credentials: async () => ({
				accessKeyId: "TESTACCESSKEY",
				secretAccessKey: "test-secret",
			}),
			requestHandler: {
				async handle(request: HttpRequest) {
					const body =
						typeof request.body === "string"
							? request.body
							: new TextDecoder().decode(request.body);
					const operation = body.includes("Action=GetCallerIdentity")
						? "GetCallerIdentity"
						: String(request.headers["x-amz-target"]).split(".").at(-1);
					assert.ok(operation, "missing AWS operation target");
					seen.push({ operation, input: body.startsWith("{") ? JSON.parse(body) : {} });
					if (operation === "GetCallerIdentity")
						return {
							response: {
								statusCode: 200,
								headers: { "content-type": "text/xml" },
								body: Readable.from([
									'<GetCallerIdentityResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><GetCallerIdentityResult><Account>' +
										WEBSITE_ACCOUNT +
										"</Account><Arn>arn:aws:iam::" +
										WEBSITE_ACCOUNT +
										":user/test</Arn><UserId>test</UserId></GetCallerIdentityResult><ResponseMetadata><RequestId>request</RequestId></ResponseMetadata></GetCallerIdentityResponse>",
								]),
							},
						};
					return {
						response: {
							statusCode: 200,
							headers: { "content-type": "application/x-amz-json-1.1" },
							body: Readable.from(["{}"]),
						},
					};
				},
				destroy() {
					destroyed++;
				},
			},
		},
	);
	const inputs: Record<WebsiteReportReadOnlyOperation, Record<string, unknown>> = {
		GetCallerIdentity: {},
		DescribeLogGroups: { logGroupNamePrefix: WEBSITE_LOG_GROUP },
		FilterLogEvents: { logGroupName: WEBSITE_LOG_GROUP },
		ListServiceDeployments: {
			cluster: WEBSITE_CLUSTER,
			service: WEBSITE_SERVICE,
		},
		DescribeServiceDeployments: { serviceDeploymentArns: [deploymentArn] },
		DescribeServices: {
			cluster: WEBSITE_CLUSTER,
			services: [WEBSITE_SERVICE],
		},
		ListTasks: {
			cluster: WEBSITE_CLUSTER,
			serviceName: WEBSITE_SERVICE,
			desiredStatus: "RUNNING",
		},
		DescribeTasks: {
			cluster: WEBSITE_CLUSTER,
			tasks: [taskArn(replacementId)],
		},
	};
	for (const operation of WEBSITE_REPORT_READ_ONLY_OPERATIONS)
		await caller.call(operation, inputs[operation]);
	caller.close();
	assert.deepEqual(
		seen,
		WEBSITE_REPORT_READ_ONLY_OPERATIONS.map((operation) => ({
			operation,
			input: inputs[operation],
		})),
	);
	assert.equal(destroyed, 3);

	const failing = createWebsiteReportAWSCaller(
		{
			useEnvCredentials: true,
		},
		{
			credentials: async () => ({
				accessKeyId: "TESTACCESSKEY",
				secretAccessKey: "test-secret",
			}),
			requestHandler: {
				async handle() {
					throw Object.assign(new Error("secret SDK transport detail"), {
						name: "AccessDeniedException",
						code: "AccessDenied",
						$metadata: { requestId: "request" },
					});
				},
				destroy() {},
			},
		},
	);
	try {
		await assert.rejects(
			failing.call("FilterLogEvents", { logGroupName: WEBSITE_LOG_GROUP }),
			(error: unknown) => {
				assert.ok(error instanceof Error);
				assert.match(error.message, /FilterLogEvents failed \(AccessDeniedException\)/);
				assert.doesNotMatch(error.message, /secret/);
				assert.equal((error as { code?: string }).code, "AccessDenied");
				return true;
			},
		);
	} finally {
		failing.close();
	}
});

test("journal owner writes sanitized evidence, closes clients and never overwrites a journal", async () => {
	const dir = await mkdtemp(join(tmpdir(), "website-handover-test-"));
	const journal = join(dir, "handover.ndjson");
	let closed = false;
	try {
		const expected = builtReport();
		const report = await reportWebsiteHandover({
			config: {},
			journal,
			dependencies: {
				createCaller: () => ({
					call: async () => ({}),
					close() {
						closed = true;
					},
				}),
				collect: async ({ record }) => {
					record?.("test-proof", { passed: true });
					return expected;
				},
			},
		});
		assert.equal(report, expected);
		assert.equal(closed, true);
		const lines = (await readFile(journal, "utf8")).trim().split("\n");
		assert.ok(lines.some((line) => line.includes('"test-proof"')));
		assert.ok(lines.some((line) => line.includes('"report"')));
		assert.doesNotMatch(lines.join("\n"), /secret/i);
		await assert.rejects(
			reportWebsiteHandover({
				config: {},
				journal,
				dependencies: {
					createCaller: () => ({ call: async () => ({}), close() {} }),
					collect: async () => expected,
				},
			}),
			/EEXIST/,
		);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test("journal owner records a sanitized failure and closes clients", async () => {
	const dir = await mkdtemp(join(tmpdir(), "website-handover-test-"));
	const journal = join(dir, "failure.ndjson");
	let closed = false;
	try {
		await assert.rejects(
			reportWebsiteHandover({
				config: {},
				journal,
				dependencies: {
					createCaller: () => ({
						call: async () => ({}),
						close() {
							closed = true;
						},
					}),
					collect: async () => {
						throw Object.assign(new Error("intentional proof failure"), {
							name: "IntentionalFailure",
							code: "ProofFailure",
						});
					},
				},
			}),
			/Website handover report failed: intentional proof failure/,
		);
		assert.equal(closed, true);
		const text = await readFile(journal, "utf8");
		assert.match(text, /"cli-failed"/);
		assert.match(text, /IntentionalFailure/);
		assert.match(text, /ProofFailure/);
		assert.doesNotMatch(text, /intentional proof failure/);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test("journal append failure falls back to stderr without losing the report", async () => {
	const dir = await mkdtemp(join(tmpdir(), "website-handover-test-"));
	const journal = join(dir, "fallback.ndjson");
	const errors: string[] = [];
	const originalError = console.error;
	console.error = (...parts: unknown[]) => {
		errors.push(parts.map(String).join(" "));
	};
	try {
		const expected = builtReport();
		const report = await reportWebsiteHandover({
			config: {},
			journal,
			dependencies: {
				append: () => {
					throw new Error("append unavailable");
				},
				createCaller: () => ({ call: async () => ({}), close() {} }),
				collect: async ({ record }) => {
					record?.("test-proof", { passed: true });
					return expected;
				},
			},
		});
		assert.equal(report, expected);
		assert.ok(
			errors.some((line) =>
				line.includes("Website handover journal fallback:") &&
				line.includes('"test-proof"'),
			),
		);
	} finally {
		console.error = originalError;
		await rm(dir, { recursive: true, force: true });
	}
});

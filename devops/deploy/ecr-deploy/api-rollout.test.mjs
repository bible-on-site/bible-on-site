import assert from "node:assert/strict";
import test from "node:test";
import { runAPIRollout } from "./api-rollout.mjs";
import {
	definitionArn,
	fixture,
	NEW_INSTANCE,
	ownedTags,
	RESTORED_INSTANCE,
	ROLLBACK_DEPLOYMENT_ARN,
	task,
	taskArn,
} from "./api-rollout-fixtures.test.mjs";
import { IMAGE_URI, LIMITS } from "./api-rollout-state.mjs";

test("protected latest handover waits for both public aliases and the unchanged cache window", async () => {
	const f = fixture(),
		result = await runAPIRollout(f);
	assert.equal(result.changed, true);
	assert.equal(result.instance, NEW_INSTANCE);
	assert.equal(result.task, taskArn("b"));
	assert.equal(result.protectionReleased, true);
	assert.equal(result.runtime.reportedDigest, f.backend.newImages.root);
	assert.equal(result.runtime.reportedDigestKind, "index");
	assert.equal(
		result.runtime.derivedNativeChild,
		f.backend.newImages.children.amd64,
	);
	assert.ok(result.elapsedMs < LIMITS.overall);
	const visible = f.backend.records.find(
		(row) => row.name === "replacement-visible",
	);
	assert.ok(visible.value.observedMs >= 20000);
	const release = f.backend.calls.find(
		(row) =>
			row.name === "UpdateTaskProtection" && !row.input.protectionEnabled,
	);
	assert.ok(release.at >= 62000);
	assert.equal(f.backend.old.lastStatus, "STOPPED");
	assert.equal(f.backend.protected, false);
	assert.deepEqual(ownedTags(f.backend), []);
	assert.equal(f.backend.updates, 1);
	assert.equal(f.monitor.baselines, 1);
	assert.equal(
		f.backend.state().deploymentConfiguration.deploymentCircuitBreaker
			.resetOnHealthyTask,
		true,
	);
	assert.deepEqual(
		f.backend.state().deploymentConfiguration.deploymentCircuitBreaker
			.thresholdConfiguration,
		{ type: "BOUNDED_PERCENT", value: 50 },
	);
	assert.equal(
		JSON.stringify(f.backend.records).includes("must-not-appear-in-journal"),
		false,
	);
});

function failPostReleaseSample(f, when, repeat = false) {
	const sample = f.monitor.sample.bind(f.monitor);
	let injected = false;
	f.monitor.sample = () => {
		sample();
		if (
			(injected && !repeat) ||
			f.backend.releasedAt === null ||
			f.backend.recovering ||
			!when()
		)
			return;
		injected = true;
		const sampleRow = f.monitor.rows.at(-1);
		delete sampleRow.version;
		delete sampleRow.instance;
		sampleRow.passed = false;
		sampleRow.error = {
			name: "Error",
			code: "PUBLIC_GRAPHQL_ERRORS",
			graphqlErrorCount: 1,
		};
	};
}

test("one draining-source public sample completes after a fresh replacement-only window", async () => {
	const f = fixture(),
		drainSampleMs = 14000;
	failPostReleaseSample(
		f,
		() => f.backend.at - f.backend.releasedAt >= drainSampleMs,
	);
	const result = await runAPIRollout(f);
	assert.equal(result.changed, true);
	assert.equal(result.protectionReleased, true);
	const failureIndex = f.monitor.rows.findIndex((row) => !row.passed);
	assert.notEqual(failureIndex, -1);
	const failure = f.monitor.rows[failureIndex];
	assert.equal(failure.error.code, "PUBLIC_GRAPHQL_ERRORS");
	assert.equal(failure.error.graphqlErrorCount, 1);
	assert.ok(failure.at - f.backend.releasedAt >= drainSampleMs);
	assert.ok(failure.at - f.backend.releasedAt < LIMITS.cache);
	assert.ok(result.elapsedMs - failure.at >= LIMITS.cache);
	const completed = f.backend.records.find(
		(row) => row.name === "rollout-completed",
	);
	const replacementWindow = f.monitor.rows
		.slice(failureIndex + 1)
		.filter((row) => row.at <= completed.at);
	assert.ok(replacementWindow.length * LIMITS.poll >= LIMITS.cache);
	assert.ok(
		replacementWindow.every(
			(row) =>
				row.passed &&
				row.version === "0.1.101" &&
				row.instance === NEW_INSTANCE,
		),
	);
	assert.equal(
		f.backend.calls.some((row) => row.name === "StopServiceDeployment"),
		false,
	);
});

test("one drain sample during marker cleanup completes", async () => {
	const f = fixture();
	let injected = false;
	f.backend.hook = async (name, input) => {
		if (
			injected ||
			name !== "UntagResource" ||
			input.resourceArn !== f.backend.old.taskArn
		)
			return;
		injected = true;
		f.backend.at += 2000;
		f.monitor.rows.push({
			passed: false,
			at: f.backend.at,
			route: "draining-source-public-sample",
		});
	};
	const result = await runAPIRollout(f);
	assert.equal(result.changed, true);
	assert.equal(result.protectionReleased, true);
	assert.equal(
		f.monitor.rows.filter((row) => !row.passed).length,
		1,
		"the cleanup-window failure was not exercised",
	);
});

test("a sample started before source release remains fatal", async () => {
	const f = fixture();
	const sample = f.monitor.sample.bind(f.monitor);
	let injected = false;
	f.monitor.sample = () => {
		sample();
		if (injected || f.backend.releasedAt === null || f.backend.recovering)
			return;
		injected = true;
		f.monitor.rows.push({
			passed: false,
			at: f.backend.releasedAt - 1,
			route: "pre-release-public-sample",
		});
	};
	await assert.rejects(runAPIRollout(f), /sample failed/);
	assert.ok(
		f.backend.calls.some((row) => row.name === "StopServiceDeployment"),
	);
	assert.ok(f.backend.records.some((row) => row.name === "recovery-completed"));
	assert.equal(
		f.backend.records.some((row) => row.name === "rollout-completed"),
		false,
	);
});

for (const [label, everySample] of [
	["repeated", false],
	["persistent", true],
]) {
	test(`${label} post-release public samples still roll back`, async () => {
		const f = fixture();
		let postReleaseSamples = 0;
		failPostReleaseSample(
			f,
			() => everySample || postReleaseSamples++ % 3 === 0,
			true,
		);
		await assert.rejects(runAPIRollout(f), /sample failed/);
		assert.ok(
			f.monitor.rows.filter((row) => !row.passed).length >= 2,
			`the ${label} failure was not exercised`,
		);
		assert.ok(
			f.backend.calls.some((row) => row.name === "StopServiceDeployment"),
		);
		assert.ok(
			f.backend.records.some((row) => row.name === "recovery-completed"),
		);
		assert.equal(
			f.backend.records.some((row) => row.name === "rollout-completed"),
			false,
		);
	});
}

test("one post-drain public sample remains fatal", async () => {
	const f = fixture();
	failPostReleaseSample(
		f,
		() => f.backend.at - f.backend.releasedAt > LIMITS.cache,
	);
	await assert.rejects(runAPIRollout(f), /sample failed/);
	assert.equal(f.backend.updates, 2);
	assert.ok(f.backend.records.some((row) => row.name === "recovery-completed"));
	assert.equal(
		f.backend.records.some((row) => row.name === "rollout-completed"),
		false,
	);
});

test("retirement after a protection-clear receipt completes handover without rollback", async () => {
	const f = fixture();
	f.backend.hook = async (name, input) => {
		if (
			name === "ListTagsForResource" &&
			input.resourceArn === f.backend.old.taskArn &&
			f.backend.releasedAt !== null
		) {
			f.backend.old.lastStatus = "STOPPED";
			f.backend.old.desiredStatus = "STOPPED";
			throw Object.assign(new Error("The specified task is stopped"), {
				name: "InvalidParameterException",
			});
		}
	};
	const result = await runAPIRollout(f);
	assert.equal(result.changed, true);
	assert.equal(result.protectionReleased, true);
	assert.equal(result.instance, NEW_INSTANCE);
	assert.equal(f.backend.protected, false);
	assert.equal(f.backend.updates, 1);
	assert.ok(
		f.backend.records.some((row) => row.name === "protection-marker-retired"),
	);
	assert.equal(
		f.backend.records.some(
			(row) => row.name === "rollout-failed" || row.name === "recovery-started",
		),
		false,
	);
	assert.equal(
		f.backend.calls.some((row) => row.name === "StopServiceDeployment"),
		false,
	);
});

test("the handover deadline stops a late source protection release", async () => {
	const f = fixture();
	let delayed = false;
	f.backend.hook = async (name) => {
		if (
			name === "ListTasks" &&
			!delayed &&
			f.backend.updates === 1 &&
			f.backend.at >= 60000
		) {
			delayed = true;
			f.backend.at += 250000;
		}
	};
	await assert.rejects(
		runAPIRollout(f),
		/API handover exceeded 300s before source release/,
	);
	assert.equal(delayed, true);
	const failureIndex = f.backend.records.findIndex(
		(row) => row.name === "rollout-failed",
	);
	assert.notEqual(failureIndex, -1);
	assert.equal(
		f.backend.records
			.slice(0, failureIndex)
			.some((row) => row.name === "protection-release-intent"),
		false,
	);
	assert.equal(
		f.backend.records.some((row) => row.name === "rollout-completed"),
		false,
	);
});

test("pre-mutation lease read failures journal their operation and phase", async () => {
	const f = fixture();
	f.backend.hook = async (name, input) => {
		if (name === "ListTagsForResource" && input.resourceArn === f.backend.old.taskArn)
			throw Object.assign(new Error("reset"), {
				name: "NetworkingError",
				code: "ECONNRESET",
			});
	};
	let failure;
	try {
		await runAPIRollout(f);
	} catch (error) {
		failure = error;
	}
	assert.ok(failure);
	assert.equal(failure.operation, "ListTagsForResource");
	assert.equal(failure.phase, "lease");
	const event = f.backend.records.find((row) => row.name === "rollout-failed");
	assert.equal(event.value.operation, "ListTagsForResource");
	assert.equal(event.value.phase, "lease");
	assert.equal(event.value.attempted, false);
	assert.equal(
		f.backend.calls.some((row) =>
			["TagResource", "UpdateTaskProtection", "UpdateService"].includes(row.name),
		),
		false,
	);
});

function laggingHistoryFixture(successAt = 115000) {
	const f = fixture();
	const prefix = "arn:aws:ecs:il-central-1:250598594267:";
	const serviceArn = `${prefix}service/bible-on-site-cluster/bible-on-site-api`;
	const clusterArn = `${prefix}cluster/bible-on-site-cluster`;
	const revisionArn = `${prefix}service-revision/bible-on-site-cluster/bible-on-site-api/22`;
	const deploymentArn = `${prefix}service-deployment/bible-on-site-cluster/bible-on-site-api/owned`;
	const epoch = Date.parse("2026-11-01T00:00:00Z");
	f.backend.mutateService = (value) => {
		if (f.backend.updates !== 1) return;
		f.backend.next.startedBy = "ecs-svc/22";
		value.deployments = [
			{
				id: "ecs-svc/22",
				status: "PRIMARY",
				createdAt: new Date(epoch + f.backend.started),
				taskDefinition: f.backend.current.taskDefinitionArn,
				rolloutState: "IN_PROGRESS",
				failedTasks: 0,
			},
		];
	};
	f.backend.hook = async (name, input) => {
		if (name === "ListServiceDeployments" && !input.status)
			return { serviceDeployments: [{ serviceDeploymentArn: deploymentArn }] };
		if (
			name === "DescribeServiceDeployments" &&
			input.serviceDeploymentArns[0] === deploymentArn
		)
			return {
				serviceDeployments: [
					{
						serviceDeploymentArn: deploymentArn,
						serviceArn,
						clusterArn,
						status:
							f.backend.at - f.backend.started >= successAt
								? "SUCCESSFUL"
								: "IN_PROGRESS",
						startedAt: new Date(epoch + f.backend.started),
						finishedAt: new Date(epoch + f.backend.started + successAt),
						deploymentConfiguration: f.backend.state().deploymentConfiguration,
						deploymentCircuitBreaker: {
							status: "MONITORING_COMPLETE",
							failureCount: 0,
						},
						targetServiceRevision: {
							arn: revisionArn,
							requestedTaskCount: 1,
							runningTaskCount: 1,
							pendingTaskCount: 0,
						},
						sourceServiceRevisions: [
							{
								arn: revisionArn.replace(/22$/, "11"),
								requestedTaskCount: 0,
								runningTaskCount: 0,
								pendingTaskCount: 0,
							},
						],
					},
				],
				failures: [],
				$clock: { serverDate: new Date(epoch + f.backend.at).toUTCString() },
			};
		if (
			name === "DescribeServiceRevisions" &&
			input.serviceRevisionArns[0] === revisionArn
		)
			return {
				serviceRevisions: [
					{
						serviceRevisionArn: revisionArn,
						serviceArn,
						clusterArn,
						taskDefinition: f.backend.current.taskDefinitionArn,
						containerImages: [
							{ containerName: "api", imageDigest: f.backend.newImages.root },
						],
					},
				],
				failures: [],
			};
	};
	return f;
}

test("successful deployment history completes within 180s despite a lagging legacy rollout summary", async () => {
	const f = laggingHistoryFixture();
	const result = await runAPIRollout(f);
	assert.equal(result.changed, true);
	assert.ok(result.elapsedMs < 180000);
	assert.equal(f.backend.updates, 1);
	assert.equal(f.backend.state().deployments[0].rolloutState, "IN_PROGRESS");
	assert.equal(f.backend.old.lastStatus, "STOPPED");
	assert.equal(f.backend.protected, false);
	assert.deepEqual(ownedTags(f.backend), []);
	assert.ok(
		f.backend.records.some((row) => row.name === "deployment-completed-proof"),
	);
});

test("late deployment history still triggers the unchanged 180s completion gate", async () => {
	const f = laggingHistoryFixture(190000);
	await assert.rejects(runAPIRollout(f), /completion exceeded 180s/);
	assert.equal(f.backend.protected, false);
	assert.deepEqual(ownedTags(f.backend), []);
});

test("ARM pinned and normal latest use actual native descriptors without changing service resources", async () => {
	const f = fixture();
	const result = await runAPIRollout({
		...f,
		architecture: "ARM64",
		imageMode: "pinned",
	});
	assert.equal(result.image.child, f.backend.newImages.children.arm64);
	assert.equal(result.runtime.reportedDigest, result.image.child);
	assert.equal(result.runtime.reportedDigestKind, "native-child");
	assert.deepEqual(result.runtime.actualCPUArchitectures, ["arm64"]);
	assert.equal(f.backend.current.runtimePlatform.cpuArchitecture, "ARM64");
	assert.equal(
		f.backend.current.containerDefinitions[0].image,
		`${IMAGE_URI}@${result.image.child}`,
	);
	assert.equal(f.backend.current.cpu, "256");
	assert.equal(f.backend.current.memory, "512");
	assert.equal(f.backend.state().desiredCount, 1);
});

test("ARM64-only release hands over from a paired index and pins the old ARM64 child", async () => {
	const f = fixture({ arm64Only: true });
	const result = await runAPIRollout({ ...f, arm64Only: true });
	assert.equal(result.changed, true);
	assert.deepEqual(result.runtime.actualCPUArchitectures, ["arm64"]);
	assert.equal(result.image.child, f.backend.newImages.children.arm64);
	const rollback = f.backend.records.find(
		(row) => row.name === "rollback-prepared",
	);
	assert.equal(rollback.value.image.child, f.backend.oldImages.children.arm64);
});

test("an ARM64-only release cannot publish over a running x86 API", async () => {
	const f = fixture();
	await assert.rejects(
		runAPIRollout({ ...f, arm64Only: true }),
		/requires an already ARM64 API service/,
	);
	assert.equal(f.backend.published, false);
	assert.equal(f.backend.updates, 0);
	assert.equal(f.backend.definitions.size, 1);
});

test("an already-current registry/runtime releases only its own lease without deploying", async () => {
	const f = fixture();
	f.backend.newImages = f.backend.oldImages;
	const result = await runAPIRollout({ ...f, version: "0.1.100" });
	assert.equal(result.changed, false);
	assert.equal(f.backend.updates, 0);
	assert.equal(f.backend.protected, false);
	assert.deepEqual(ownedTags(f.backend), []);
	assert.ok(
		[...f.backend.otherLeases.values()].every(
			(lease) => !lease.protected && Object.keys(lease.tags).length === 0,
		),
	);
});

test("a publisher failure releases the old task without a service mutation", async () => {
	const f = fixture();
	await assert.rejects(
		runAPIRollout({
			...f,
			publish: async () => {
				throw new Error("archive admission failed");
			},
		}),
		/archive admission/,
	);
	assert.equal(f.backend.updates, 0);
	assert.equal(f.backend.protected, false);
	assert.deepEqual(ownedTags(f.backend), []);
	assert.equal(f.monitor.running, false);
});

test("a public 502 triggers control-plane rollback before any fresh public baseline", async () => {
	const f = fixture();
	f.monitor.failPublic = true;
	f.monitor.legacy = true;
	await assert.rejects(runAPIRollout(f), /sample failed/);
	assert.ok(
		f.backend.calls.some((row) => row.name === "StopServiceDeployment"),
	);
	assert.equal(f.monitor.baselines, 1);
	assert.equal(f.backend.current.taskDefinitionArn, definitionArn(9));
	assert.equal(f.backend.old.lastStatus, "RUNNING");
	assert.equal(f.backend.protected, false);
	assert.deepEqual(ownedTags(f.backend), []);
	assert.ok(f.monitor.rows.some((row) => !row.passed));
	assert.ok(f.backend.records.some((row) => row.name === "recovery-completed"));
});

test("native rollback uses exact history when the restored primary summary lags", async () => {
	const f = fixture();
	f.monitor.failPublic = true;
	f.backend.mutateService = (value) => {
		if (f.backend.recovering) {
			value.deployments[0].rolloutState = "IN_PROGRESS";
			value.deployments.push({
				id: "ecs-svc/22",
				status: "INACTIVE",
				rolloutState: "FAILED",
			});
		}
	};
	f.backend.hook = async (name, input) => {
		if (name === "ListServiceDeployments" && !input.status)
			return {
				serviceDeployments: [
					{ serviceDeploymentArn: ROLLBACK_DEPLOYMENT_ARN },
					{
						serviceDeploymentArn: ROLLBACK_DEPLOYMENT_ARN.replace(
							/rollback$/,
							"initial",
						),
					},
				],
			};
	};
	await assert.rejects(runAPIRollout(f), /sample failed/);
	const proof = f.backend.records.find(
		(row) => row.name === "rollback-completed-proof",
	);
	assert.equal(proof.value.serviceDeploymentArn, ROLLBACK_DEPLOYMENT_ARN);
	assert.equal(proof.value.legacyRolloutState, "IN_PROGRESS");
	assert.equal(proof.value.task, f.backend.old.taskArn);
	assert.equal(f.backend.protected, false);
	assert.deepEqual(ownedTags(f.backend), []);
	assert.ok(
		f.backend.releasedAt >= f.backend.rollbackAt + 16000 + LIMITS.cache,
	);
	assert.ok(
		f.backend.calls.every(
			(row) => row.name !== "ListServiceDeployments" || row.input.status,
		),
	);
});

test("native rollback waits for delayed revision counts before releasing protection", async () => {
	const f = fixture();
	f.monitor.failPublic = true;
	const call = f.aws.call;
	f.aws.call = async (operation, input) => {
		const result = await call(operation, input);
		if (operation === "DescribeServiceDeployments") {
			const deployment = result.serviceDeployments[0];
			if (
				deployment.status === "ROLLBACK_SUCCESSFUL" &&
				f.backend.at - f.backend.rollbackAt < 21000
			)
				deployment.targetServiceRevision.pendingTaskCount = 1;
		}
		return result;
	};
	await assert.rejects(runAPIRollout(f), /sample failed/);
	assert.ok(
		f.backend.releasedAt >= f.backend.rollbackAt + 21000 + LIMITS.cache,
	);
	assert.equal(f.backend.protected, false);
	assert.deepEqual(ownedTags(f.backend), []);
});

for (const [trigger, expectedStops] of [
	["DescribeServiceDeployments", 0],
	["StopServiceDeployment", 1],
]) {
	test(`native rollback follows an automatic rollback that wins the ${trigger} race`, async () => {
		const f = fixture();
		f.monitor.failPublic = true;
		f.backend.hook = async (operation) => {
			if (operation !== trigger || f.backend.recovering) return;
			f.backend.beginRollback();
			f.backend.at += 16000;
			if (trigger === "StopServiceDeployment") {
				throw Object.assign(new Error("ECS already rolled back"), {
					name: "ConflictException",
				});
			}
		};
		await assert.rejects(runAPIRollout(f), /sample failed/);
		assert.equal(f.backend.updates, 1);
		assert.equal(
			f.backend.calls.filter((row) => row.name === "StopServiceDeployment")
				.length,
			expectedStops,
		);
		assert.ok(
			f.backend.records.some((row) => row.name === "rollback-completed-proof"),
		);
		assert.equal(f.backend.protected, false);
		assert.deepEqual(ownedTags(f.backend), []);
	});
}

test("a stop conflict without matching rollback readback retains protection", async () => {
	const f = fixture();
	f.monitor.failPublic = true;
	f.backend.hook = async (operation) => {
		if (operation === "StopServiceDeployment") {
			throw Object.assign(new Error("ECS stop conflict"), {
				name: "ConflictException",
			});
		}
	};
	await assert.rejects(runAPIRollout(f), /rollout and recovery failed/);
	assert.equal(f.backend.protected, true);
	assert.equal(ownedTags(f.backend).length, 1);
	assert.equal(f.backend.releasedAt, null);
	assert.equal(
		f.backend.calls.filter((row) => row.name === "StopServiceDeployment")
			.length,
		1,
	);
});

for (const [label, change] of [
	[
		"a different restored revision",
		(deployment) => {
			deployment.rollback.serviceRevisionArn =
				deployment.targetServiceRevision.arn;
		},
	],
	[
		"a surviving target task",
		(deployment) => {
			deployment.targetServiceRevision.runningTaskCount = 1;
		},
	],
]) {
	test(`native rollback retains protection with ${label}`, async () => {
		const f = fixture();
		f.monitor.failPublic = true;
		const call = f.aws.call;
		f.aws.call = async (operation, input) => {
			const result = await call(operation, input);
			if (operation === "DescribeServiceDeployments") {
				const deployment = result.serviceDeployments[0];
				if (deployment.status === "ROLLBACK_SUCCESSFUL") change(deployment);
			}
			return result;
		};
		await assert.rejects(runAPIRollout(f), /rollout and recovery failed/);
		assert.equal(f.backend.protected, true);
		assert.equal(ownedTags(f.backend).length, 1);
		assert.equal(f.backend.releasedAt, null);
	});
}

test("30s readiness failure restores the already-running source with the existing budgets", async () => {
	const f = fixture();
	f.backend.neverReady = true;
	await assert.rejects(runAPIRollout(f), /readiness exceeded 30s/);
	assert.ok(f.backend.records.some((row) => row.name === "recovery-completed"));
	assert.equal(f.backend.old.lastStatus, "RUNNING");
	assert.equal(f.backend.protected, false);
});

test("missing public replacement visibility reaches the 180s completion cap without clearing early", async () => {
	const f = fixture();
	f.monitor.publicAt = Infinity;
	await assert.rejects(runAPIRollout(f), /completion exceeded 180s/);
	const stop = f.backend.calls.find(
		(row) => row.name === "StopServiceDeployment",
	);
	const releases = f.backend.calls.filter(
		(row) =>
			row.name === "UpdateTaskProtection" && !row.input.protectionEnabled,
	);
	assert.equal(releases.length, 1);
	assert.ok(releases[0].at > stop.at);
});

test("a lost update acknowledgement still starts rollback and leaves evidence", async () => {
	const f = fixture(),
		original = f.backend.call.bind(f.backend);
	let failed = false;
	f.aws.call = async (name, input) => {
		const result = await original(name, input);
		if (name === "UpdateService" && !failed) {
			failed = true;
			throw Object.assign(new Error("lost"), { name: "TimeoutError" });
		}
		return result;
	};
	await assert.rejects(runAPIRollout(f), /lost/);
	assert.ok(f.backend.records.some((row) => row.name === "recovery-completed"));
	assert.equal(f.backend.protected, false);
});

test("a completed rollout with changed public contracts restores the immutable old native pin", async () => {
	const f = fixture();
	f.monitor.legacy = true;
	f.monitor.failFinalContracts = true;
	await assert.rejects(runAPIRollout(f), /changed contract/);
	assert.equal(f.backend.updates, 2);
	assert.equal(
		f.backend.current.containerDefinitions[0].image,
		`${IMAGE_URI}@${f.backend.oldImages.children.amd64}`,
	);
	assert.ok(f.backend.records.some((row) => row.name === "recovery-completed"));
	assert.equal(f.backend.protected, false);
	assert.deepEqual(ownedTags(f.backend), []);
});

test("another owner's protection is preserved and publication never starts", async () => {
	const f = fixture();
	f.backend.protected = true;
	await assert.rejects(runAPIRollout(f), /existing task protection/);
	assert.equal(f.backend.published, false);
	assert.equal(f.backend.protected, true);
	assert.equal(f.backend.updates, 0);
});

test("ambiguous recovery preserves owned protection and records the exact bounded lease", async () => {
	const f = fixture();
	f.monitor.failPublic = true;
	f.backend.hook = async (name) => {
		if (name === "DescribeServiceRevisions")
			return { serviceRevisions: [], failures: [{ reason: "MISSING" }] };
	};
	await assert.rejects(runAPIRollout(f), /rollout and recovery failed/);
	assert.equal(f.backend.protected, true);
	assert.equal(ownedTags(f.backend).length, 1);
	const failed = f.backend.records.find(
		(row) => row.name === "recovery-failed",
	);
	assert.equal(failed.value.protectedTask, taskArn("a"));
	assert.ok(Number.isFinite(failed.value.expiration));
	assert.match(failed.value.location, /APIRolloutAWS\.rollback/);
	assert.equal(f.monitor.running, false);
});

test("invalid deployment mode or architecture fails without publishing", async () => {
	const f = fixture();
	await assert.rejects(
		runAPIRollout({ ...f, imageMode: "floating-other-tag" }),
	);
	await assert.rejects(runAPIRollout({ ...f, architecture: "OTHER" }));
	assert.equal(f.backend.published, false);
});

test("a definitively rejected update reuses the unchanged healthy source without deploying a fallback", async () => {
	const f = fixture();
	f.backend.hook = async (name) => {
		if (name === "UpdateService")
			throw Object.assign(new Error("denied update"), {
				name: "AccessDeniedException",
			});
	};
	await assert.rejects(runAPIRollout(f), /denied update/);
	assert.equal(f.backend.updates, 0);
	assert.equal(f.backend.protected, false);
	assert.equal(
		f.backend.calls.filter((row) => row.name === "StopServiceDeployment")
			.length,
		0,
	);
	assert.ok(f.backend.records.some((row) => row.name === "recovery-completed"));
});

test("post-completion recovery protects the replacement before restoring the old image", async () => {
	const f = fixture();
	f.monitor.failFinalContracts = true;
	await assert.rejects(runAPIRollout(f), /changed contract/);
	const writes = f.backend.calls.filter((row) =>
		["UpdateTaskProtection", "UpdateService"].includes(row.name),
	);
	const restore = writes.findIndex(
		(row, i) =>
			row.name === "UpdateService" &&
			writes.slice(0, i).some((prior) => prior.name === "UpdateService"),
	);
	const protection = writes.findIndex(
		(row) =>
			row.name === "UpdateTaskProtection" &&
			row.input.tasks[0] === taskArn("b") &&
			row.input.protectionEnabled,
	);
	assert.ok(protection > 0 && protection < restore);
	assert.ok(
		[...f.backend.otherLeases.values()].every(
			(lease) => !lease.protected && Object.keys(lease.tags).length === 0,
		),
	);
});

test("automatic rollback after source protection cleared reuses the restored source", async () => {
	const f = fixture();
	const wait = f.wait;
	f.wait = async (ms) => {
		if (f.backend.releasedAt !== null && !f.backend.recovering) {
			assert.equal(f.backend.old.lastStatus, "RUNNING");
			assert.notEqual(
				f.backend.current.taskDefinitionArn,
				f.backend.original.taskDefinitionArn,
			);
			f.backend.beginRollback();
			f.backend.at += 16000;
			f.monitor.rows.push({ passed: false, route: "public-sample" });
		}
		await wait(ms);
	};
	await assert.rejects(
		runAPIRollout({ ...f, imageMode: "pinned" }),
		/sample failed/,
	);
	assert.equal(f.backend.updates, 1);
	assert.equal(f.backend.current.taskDefinitionArn, definitionArn(9));
	assert.ok(f.backend.records.some((row) => row.name === "recovery-completed"));
	assert.equal(f.backend.otherLeases.size, 0);
	assert.ok(
		f.backend.calls.every((row) => row.name !== "StopServiceDeployment"),
	);
});

test("completed automatic rollback reuses a recreated task on the original revision", async () => {
	const f = fixture({ pinnedBaseline: true });
	f.monitor.failFinalContracts = true;
	const contracts = f.monitor.contracts.bind(f.monitor);
	f.monitor.contracts = async (version, expected, instance) => {
		if (version === f.version) {
			assert.equal(f.backend.old.lastStatus, "STOPPED");
			f.backend.beginRollback(
				task(
					f.backend.original,
					f.backend.oldImages.children.amd64,
					"c",
					f.backend.at,
				),
			);
			f.backend.at += LIMITS.readiness + 1000;
		}
		return contracts(version, expected, instance);
	};
	await assert.rejects(
		runAPIRollout({ ...f, imageMode: "pinned" }),
		/changed contract/,
	);
	assert.equal(f.backend.updates, 1);
	assert.equal(f.backend.current.taskDefinitionArn, definitionArn(9));
	assert.equal(
		f.backend.records.find((row) => row.name === "rollback-prepared")?.value
			.definition,
		definitionArn(9),
	);
	assert.equal(f.backend.old.lastStatus, "STOPPED");
	assert.equal(f.backend.otherLeases.size, 0);
	assert.equal(
		f.backend.records.find((row) => row.name === "recovery-completed")?.value
			.task,
		taskArn("c"),
	);
	assert.equal(f.monitor.contractCalls.at(-1)?.instance, RESTORED_INSTANCE);
});

test("pre-mutation checks leave another ongoing deployment alone and remove only our lease", async () => {
	const f = fixture();
	const publish = async () => {
		f.backend.published = true;
		f.backend.mutateService = (service) => {
			service.deployments.push({
				taskDefinition: service.taskDefinition,
				rolloutState: "IN_PROGRESS",
			});
		};
	};
	await assert.rejects(
		runAPIRollout({ ...f, publish }),
		/one completed healthy deployment/,
	);
	assert.equal(f.backend.updates, 0);
	assert.equal(f.backend.protected, false);
	assert.deepEqual(ownedTags(f.backend), []);
	assert.equal(
		f.backend.calls.filter((row) => row.name === "StopServiceDeployment")
			.length,
		0,
	);
	assert.equal(
		f.backend.records.find((row) => row.name === "rollout-failed").value
			.attempted,
		false,
	);
});

test("an in-flight sample failing at monitor shutdown still rolls back the completed release", async () => {
	const f = fixture(),
		originalStop = f.monitor.stop.bind(f.monitor);
	let injected = false;
	f.monitor.stop = async () => {
		if (
			!injected &&
			f.backend.updates === 1 &&
			f.backend.old.lastStatus === "STOPPED"
		) {
			injected = true;
			f.monitor.rows.push({ passed: false, route: "late-public-sample" });
		}
		await originalStop();
	};
	await assert.rejects(runAPIRollout(f), /sample failed/);
	assert.equal(f.backend.updates, 2);
	assert.ok(f.backend.records.some((row) => row.name === "recovery-completed"));
	assert.equal(
		f.backend.records.some((row) => row.name === "rollout-completed"),
		false,
	);
	assert.equal(
		f.monitor.rows.find((row) => row.route === "late-public-sample").passed,
		false,
	);
});

test("the source grant must cover both existing rollout and recovery windows without renewal", async () => {
	const f = fixture();
	await assert.rejects(
		runAPIRollout({
			...f,
			publish: async () => {
				f.backend.published = true;
				f.backend.at += 400000;
			},
		}),
		/too close to expiration/,
	);
	assert.equal(f.backend.updates, 0);
	assert.equal(f.backend.protected, false);
	assert.deepEqual(ownedTags(f.backend), []);
	assert.equal(
		f.backend.calls.filter(
			(row) =>
				row.name === "UpdateTaskProtection" && row.input.protectionEnabled,
		).length,
		1,
	);
});

for (const status of ["DEACTIVATING", "STOPPING", "DEPROVISIONING"]) {
	test(`marker rejection during ${status} still waits for terminal drain before completing rollout`, async () => {
		const f = fixture();
		f.backend.hook = async (name, input) => {
			if (
				name === "ListTagsForResource" &&
				input.resourceArn === f.backend.old.taskArn &&
				f.backend.releasedAt !== null
			) {
				f.backend.old.lastStatus = status;
				f.backend.old.desiredStatus = "STOPPED";
				throw Object.assign(new Error("The specified task is stopped"), {
					name: "InvalidParameterException",
				});
			}
		};
		const result = await runAPIRollout(f);
		assert.equal(result.protectionReleased, true);
		assert.equal(f.backend.old.lastStatus, "STOPPED");
		assert.equal(f.backend.updates, 1);
		assert.ok(result.elapsedMs >= f.backend.releasedAt + 5000 + LIMITS.cache);
		assert.ok(result.elapsedMs < LIMITS.overall);
		assert.ok(
			f.backend.records.some(
				(row) =>
					row.name === "protection-marker-retiring" &&
					row.value.lastStatus === status,
			),
		);
		assert.equal(
			f.backend.records.some(
				(row) =>
					row.name === "rollout-failed" || row.name === "recovery-started",
			),
			false,
		);
		assert.equal(
			f.backend.calls.some((row) => row.name === "StopServiceDeployment"),
			false,
		);
	});
}

test("an acknowledged retiring marker cannot complete a rollout before the old task stops", async () => {
	const f = fixture();
	const evolve = f.backend.evolve.bind(f.backend);
	f.backend.evolve = () => {
		evolve();
		if (f.backend.releasedAt !== null && !f.backend.recovering) {
			f.backend.old.lastStatus = "STOPPING";
			f.backend.old.desiredStatus = "STOPPED";
		}
	};
	f.backend.hook = async (name, input) => {
		if (
			name === "ListTagsForResource" &&
			input.resourceArn === f.backend.old.taskArn &&
			f.backend.releasedAt !== null
		) {
			f.backend.evolve();
			throw Object.assign(new Error("The specified task is stopped"), {
				name: "InvalidParameterException",
			});
		}
	};
	await assert.rejects(runAPIRollout(f), /API ECS completion exceeded 180s/);
	assert.ok(f.backend.at >= LIMITS.completion);
	assert.ok(
		f.backend.records.some((row) => row.name === "protection-marker-retiring"),
	);
	assert.ok(f.backend.records.some((row) => row.name === "rollout-failed"));
	assert.equal(
		f.backend.records.some((row) => row.name === "rollout-completed"),
		false,
	);
});

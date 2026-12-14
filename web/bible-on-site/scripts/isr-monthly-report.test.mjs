import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
	ISR_EAGER_TELEMETRY_EVENT,
	ISR_TELEMETRY_EVENT,
	recordIsrInvalidation,
	recordIsrRegeneration,
	recordIsrWarmTarget,
} from "../isr-telemetry.mjs";
import { parseIsrLog, summarizeIsrMonth } from "./isr-monthly-report.mjs";

test("logs an exact publication ID and never logs raw route keys or tags", (t) => {
	const log = t.mock.method(console, "log", () => {});
	const publicationId = "9007199254740993";
	recordIsrInvalidation({
		publicationId,
		mode: "immediate",
		queueEligible: true,
		tags: ["private-tag", "private-tag"],
		at: Date.UTC(2026, 11, 1),
	});
	for (const cacheKey of ["/private-path", "/private-path", "/another-path"]) {
		recordIsrRegeneration({
			publicationId,
			kind: "APP_PAGE",
			cacheKey,
			elapsedMs: 23.45678,
		});
	}
	const messages = log.mock.calls.map(({ arguments: [message] }) => message);
	assert.doesNotMatch(
		messages.join("\n"),
		/private-tag|private-path|another-path/,
	);
	const [published, regenerated, repeat, another] = parseIsrLog(
		JSON.stringify(messages),
	);
	assert.equal(published.event, ISR_TELEMETRY_EVENT);
	assert.equal(published.at, "2026-12-01T00:00:00.000Z");
	assert.equal(published.tagCount, 1);
	assert.equal(regenerated.publicationId, publicationId);
	assert.equal(regenerated.processId, published.processId);
	assert.equal(regenerated.sequence, published.sequence + 1);
	assert.equal(regenerated.elapsedMs, 23.457);
	assert.match(regenerated.cacheKeyHash, /^[a-f0-9]{64}$/);
	assert.equal(regenerated.cacheKeyHash, repeat.cacheKeyHash);
	assert.notEqual(regenerated.cacheKeyHash, another.cacheKeyHash);
});

test("eager log records hash target paths and replica IDs and include cached route writes", (t) => {
	const log = t.mock.method(console, "log", () => {});
	recordIsrInvalidation({
		publicationId: "9",
		mode: "queued",
		queueEligible: true,
		tags: ["private-tag"],
		strategy: "eager",
		sourceEditCount: 3,
	});
	const target = {
		publicationId: "9",
		path: "/sitemap.xml",
		replicaId: "private-replica",
		kind: "APP_ROUTE",
	};
	recordIsrWarmTarget({ ...target, outcome: "planned" });
	recordIsrWarmTarget({ ...target, outcome: "written", elapsedMs: 1.23456 });
	recordIsrRegeneration({
		publicationId: "9",
		cacheKey: "private-key",
		kind: "APP_ROUTE",
		elapsedMs: 1.1,
	});
	const messages = log.mock.calls.map(({ arguments: [message] }) => message);
	assert.doesNotMatch(
		messages.join("\n"),
		/private-tag|private-replica|private-key|sitemap\.xml/,
	);
	const [published, planned, written, regenerated] = parseIsrLog(
		JSON.stringify(messages),
	);
	assert.equal(published.event, ISR_EAGER_TELEMETRY_EVENT);
	assert.equal(published.strategy, "eager");
	assert.equal(published.sourceEditCount, 3);
	assert.equal(planned.pathHash, written.pathHash);
	assert.equal(planned.replicaId, written.replicaId);
	assert.equal(written.kind, "APP_ROUTE");
	assert.equal(written.elapsedMs, 1.235);
	assert.equal(regenerated.kind, "APP_ROUTE");
});

test("uses eager target plans for the primary estimate and keeps actual outcomes and legacy data separate", () => {
	let sequence = 0;
	const event = (fields) => ({
		event: ISR_EAGER_TELEMETRY_EVENT,
		processId: "emitter",
		sequence: ++sequence,
		...fields,
	});
	const publication = (publicationId, at, fields = {}) =>
		event({
			type: "invalidation",
			publicationId,
			at,
			mode: "immediate",
			strategy: "eager",
			queueEligible: true,
			tagCount: 5,
			sourceEditCount: 1,
			...fields,
		});
	const target = (publicationId, path, outcome, fields = {}) =>
		event({
			type: "warm-target",
			publicationId,
			outcome,
			pathHash: path.repeat(64),
			at: "2026-12-04T10:00:00.000Z",
			replicaId: "replica-1",
			...fields,
		});
	const appRouteWrite = target("1", "a", "written", {
		kind: "APP_ROUTE",
		elapsedMs: 11,
	});
	const result = summarizeIsrMonth(
		[
			appRouteWrite,
			appRouteWrite,
			target("1", "a", "planned"),
			target("1", "a", "planned"),
			target("1", "a", "failed", { elapsedMs: 8 }),
			target("1", "b", "planned"),
			target("1", "b", "retired", { elapsedMs: 4 }),
			target("2", "a", "planned"),
			target("2", "a", "already-fresh", { elapsedMs: 1 }),
			target("2", "a", "planned", { replicaId: "replica-2" }),
			target("2", "a", "superseded", { replicaId: "replica-2", elapsedMs: 2 }),
			target("2", "c", "not-cacheable", { elapsedMs: 5 }),
			target("3", "a", "planned"),
			target("3", "a", "written", { kind: "APP_PAGE" }),
			target("5", "a", "planned"),
			target("5", "a", "failed"),
			target("6", "a", "planned"),
			target("7", "a", "failed"),
			publication("1", "2026-12-02T04:00:00.000Z"),
			publication("2", "2026-12-02T05:00:00.000Z"),
			publication("3", "2026-12-02T06:00:00.000Z", {
				mode: "queued",
				sourceEditCount: 3,
			}),
			publication("4", "2026-12-02T06:00:00.000Z", {
				event: ISR_TELEMETRY_EVENT,
				strategy: undefined,
			}),
			publication("5", "2026-12-02T06:00:00.000Z", { queueEligible: false }),
			publication("6", "2026-12-03T04:00:00.000Z"),
			event({
				event: ISR_TELEMETRY_EVENT,
				type: "regeneration",
				publicationId: "1",
				at: "2026-12-04T10:00:00.000Z",
				kind: "APP_ROUTE",
				cacheKeyHash: "a".repeat(64),
				elapsedMs: 9,
			}),
		],
		{ month: "2026-12" },
	);
	assert.equal(result.strategy, "eager");
	assert.equal(result.duplicateExportRecords, 1);
	assert.deepEqual(result.shadowBatch, {
		batchMinutes: 1440,
		observedTargets: 6,
		observedPlannedTargets: 5,
		observedAttemptedOnlyTargets: 1,
		potentiallyCoalesced: 1,
		projectedTargets: 5,
	});
	const immediate = result.cohorts.immediateEdits;
	assert.equal(immediate.plannedTargets, 5);
	assert.equal(immediate.attemptedTargets, 5);
	assert.equal(immediate.attempts, 6);
	assert.equal(immediate.attemptElapsedMs, 31);
	assert.equal(immediate.regenerations, 1);
	assert.equal(immediate.regenerationElapsedMs, 9);
	assert.deepEqual(immediate.warmWritesByKind, {
		APP_PAGE: 0,
		PAGES: 0,
		APP_ROUTE: 1,
		unknown: 0,
	});
	assert.deepEqual(immediate.outcomes, {
		written: 1,
		failed: 1,
		"already-fresh": 1,
		retired: 1,
		superseded: 1,
		"not-cacheable": 1,
	});
	assert.equal(result.cohorts.queuedFlushes.sourceEditsLogged, 3);
	assert.equal(result.cohorts.queuedFlushes.warmWritesByKind.APP_PAGE, 1);
	assert.equal(result.cohorts.immediateExceptions.outcomes.failed, 1);
	assert.equal(result.cohorts.unmatched.outcomes.failed, 1);
	assert.equal(result.lazy.cohorts.immediateEdits.publications, 1);
	assert.equal(result.lazy.shadowBatch.observedRegenerations, 0);
});

test("keeps the same cache key on separate replicas, route kinds and UTC windows distinct", () => {
	const event = ISR_TELEMETRY_EVENT;
	const cacheKeyHash = "a".repeat(64);
	let sequence = 0;
	const publication = (publicationId, at, fields = {}) => ({
		event,
		type: "invalidation",
		publicationId,
		at,
		tagCount: 2,
		processId: "route-process",
		sequence: ++sequence,
		mode: "immediate",
		queueEligible: true,
		...fields,
	});
	const generation = (publicationId, fields = {}) => ({
		event,
		type: "regeneration",
		publicationId,
		at: "2026-12-04T10:00:00.000Z",
		cacheKeyHash,
		elapsedMs: 20,
		processId: "cache-process",
		sequence: ++sequence,
		kind: "APP_PAGE",
		...fields,
	});
	const duplicate = generation("2");
	const report = summarizeIsrMonth(
		[
			// The capture can contain out-of-order records and overlapping exports.
			generation("1"),
			duplicate,
			duplicate,
			generation("2"),
			generation("2", { processId: "another-cache-process" }),
			generation("2", { kind: "PAGES" }),
			generation("3"),
			generation("4"),
			generation("5"),
			generation("6"),
			generation("7"),
			generation("2", { at: "2027-01-01T00:00:00.000Z" }),
			publication("1", "2026-12-02T04:00:00.000Z"),
			publication("2", "2026-12-02T05:00:00.000Z"),
			publication("3", "2026-12-03T05:00:00.000Z"),
			publication("4", "2026-12-04T05:00:00.000Z", { mode: "queued" }),
			publication("5", "2026-12-04T06:00:00.000Z", { queueEligible: false }),
			publication("7", "2026-11-30T05:00:00.000Z"),
		],
		{ month: "2026-12" },
	);
	assert.equal(report.duplicateExportRecords, 1);
	assert.deepEqual(report.cohorts.immediateEdits, {
		publications: 3,
		publishedTags: 6,
		regenerations: 7,
		regenerationElapsedMs: 140,
	});
	for (const cohort of [
		report.cohorts.queuedFlushes,
		report.cohorts.immediateExceptions,
	]) {
		assert.deepEqual(cohort, {
			publications: 1,
			publishedTags: 2,
			regenerations: 1,
			regenerationElapsedMs: 20,
		});
	}
	assert.equal(report.cohorts.unmatched.regenerations, 1);
	assert.deepEqual(report.shadowBatch, {
		batchMinutes: 1440,
		observedRegenerations: 7,
		distinctPublicationRegenerations: 6,
		potentiallyCoalesced: 1,
		projectedRegenerations: 6,
	});
});

test("reports unavailable rather than zero potential coalescing without an immediate sample", () => {
	assert.deepEqual(summarizeIsrMonth([], { month: "2026-12" }).shadowBatch, {
		batchMinutes: 1440,
		observedRegenerations: 0,
		distinctPublicationRegenerations: 0,
		potentiallyCoalesced: null,
		projectedRegenerations: null,
	});
	assert.throws(
		() => summarizeIsrMonth([], { month: "2026-13" }),
		/UTC calendar month/,
	);
	assert.throws(
		() => summarizeIsrMonth([], { month: "2026-12", batchMinutes: 0 }),
		/positive whole number/,
	);
});

test("CLI reads a CloudWatch log message export on stdin", () => {
	const script = fileURLToPath(
		new URL("./isr-monthly-report.mjs", import.meta.url),
	);
	const command = spawnSync(
		process.execPath,
		[script, "--month", "2026-12", "--batch-minutes", "60"],
		{
			input: JSON.stringify([
				"unrelated process output",
				JSON.stringify({
					event: ISR_TELEMETRY_EVENT,
					type: "invalidation",
					publicationId: "1",
					at: "2026-12-01T01:00:00.000Z",
					tagCount: 5,
					processId: "route-process",
					sequence: 1,
					mode: "immediate",
					queueEligible: true,
				}),
			]),
			encoding: "utf8",
		},
	);
	assert.equal(command.status, 0, command.stderr);
	const report = JSON.parse(command.stdout);
	assert.equal(report.cohorts.immediateEdits.publications, 1);
	assert.equal(report.shadowBatch.batchMinutes, 60);
	assert.equal(report.shadowBatch.potentiallyCoalesced, 0);
});

test("CLI supports a rolling UTC range with an exclusive end", () => {
	const script = fileURLToPath(
		new URL("./isr-monthly-report.mjs", import.meta.url),
	);
	const records = [
		"2026-12-15T07:59:59.999Z",
		"2026-12-15T08:00:00.000Z",
		"2027-01-14T23:59:59.999Z",
		"2027-01-15T00:00:00.000Z",
	].map((at, index) =>
		JSON.stringify({
			event: ISR_TELEMETRY_EVENT,
			type: "invalidation",
			publicationId: String(index + 1),
			at,
			tagCount: 1,
			processId: "route-process",
			sequence: index + 1,
			mode: "immediate",
			queueEligible: true,
		}),
	);
	const command = spawnSync(
		process.execPath,
		[script, "--from", "2026-12-15T08:00:00Z", "--to", "2027-01-15"],
		{ input: records.join("\n"), encoding: "utf8" },
	);
	assert.equal(command.status, 0, command.stderr);
	const report = JSON.parse(command.stdout);
	assert.equal(report.startUtc, "2026-12-15T08:00:00.000Z");
	assert.equal(report.endUtcExclusive, "2027-01-15T00:00:00.000Z");
	assert.equal(report.cohorts.immediateEdits.publications, 2);
	assert.throws(
		() => summarizeIsrMonth([], { from: "2026-02-30", to: "2026-04-01" }),
		/ISO UTC timestamp/,
	);
	assert.throws(
		() => summarizeIsrMonth([], { from: "2026-12-15", to: "2026-12-14" }),
		/after --from/,
	);
	assert.throws(
		() => summarizeIsrMonth([], { month: "2026-12", from: "2026-12-15" }),
		/Use --month or both/,
	);
});

test("UTC boundaries preserve supported fractional precision and reject noncanonical input", () => {
	for (const [fraction, milliseconds] of [
		[".1", "100"],
		[".12", "120"],
		[".123", "123"],
	]) {
		const report = summarizeIsrMonth([], {
			from: `2026-12-15T08:00:00${fraction}Z`,
			to: "2026-12-16",
		});
		assert.equal(report.startUtc, `2026-12-15T08:00:00.${milliseconds}Z`);
	}
	for (const from of [
		"2026-12-15T24:00:00Z",
		"2026-12-15T08:00:00+00:00",
		"2026-12-15T08:00:00.1234Z",
		`2026-12-15T08:00:00.${"0".repeat(4_096)}Z`,
	]) {
		assert.throws(
			() => summarizeIsrMonth([], { from, to: "2026-12-17" }),
			/--from must be YYYY-MM-DD or an ISO UTC timestamp ending in Z/,
		);
	}
});

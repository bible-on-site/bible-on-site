import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	buildPlan,
	DEFAULT_FALLBACK_MS,
	DEFAULT_MAX_SHARDS,
	DEFAULT_SETUP_MS,
	DEFAULT_TARGET_MS,
	expectedAcquisitionMs,
	planShards,
	shardManifest,
	supervisorDeadlineMs,
	type CaseEstimate,
	type FleetCostConfig,
	type PlanConfig,
} from "./shard-plan.ts";

const config = (overrides: Partial<PlanConfig> = {}): PlanConfig => ({
	maxShards: DEFAULT_MAX_SHARDS,
	targetMs: DEFAULT_TARGET_MS,
	setupMs: DEFAULT_SETUP_MS,
	fallbackMs: DEFAULT_FALLBACK_MS,
	...overrides,
});

const estimate = (id: string, ms: number, measured = true): CaseEstimate => ({
	id,
	estimatedMs: ms,
	measured,
});

const fleet = (overrides: Partial<FleetCostConfig> = {}): FleetCostConfig => ({
	width: 1,
	acquisitionMs: 10 * 60_000,
	acquisitionFailureRate: 0.5,
	acquisitionFailureMs: 15 * 60_000,
	runtimeInflation: 1.2,
	pilotOverheadMs: 60_000,
	...overrides,
});

const fleetConfig = (
	fleetOverrides: Partial<FleetCostConfig> = {},
	configOverrides: Partial<PlanConfig> = {},
): PlanConfig => config({
	setupMs: 19 * 60_000,
	fleet: fleet(fleetOverrides),
	...configOverrides,
});

const partition = (shards: { tests: string[] }[]) => shards.flatMap((shard) => shard.tests);

describe("planShards", () => {
	test("an empty run set schedules no shards", () => {
		assert.deepEqual(planShards([], config()), []);
	});

	test("a single case always lands on one shard", () => {
		const shards = planShards([estimate("A", 30 * 60_000)], config());
		assert.equal(shards.length, 1);
		assert.deepEqual(shards[0].tests, ["A"]);
	});

	test("small selections stay on one shard regardless of history", () => {
		const shards = planShards(
			[estimate("A", 60_000), estimate("B", 90_000), estimate("C", 120_000, false)],
			config({ targetMs: 10 * 60_000 }),
		);
		assert.equal(shards.length, 1);
	});

	test("balances longest-first onto the least-loaded shard", () => {
		// 15 + 5 vs 5 + 5 + 5 — the trait-split scenario #2263 replaces.
		const shards = planShards(
			[
				estimate("Pilot", 15 * 60_000),
				estimate("Reader", 5 * 60_000),
				estimate("Scroll", 5 * 60_000),
				estimate("Perushim", 5 * 60_000),
				estimate("Shared", 5 * 60_000),
			],
			config({ targetMs: 12 * 60_000, maxShards: 4 }),
		);
		// total 35min / 12min target → 3 shards; LPT places the biggest case
		// alone and pairs the five-minute cases on the remaining two.
		assert.equal(shards.length, 3);
		assert.deepEqual(
			shards.map((shard) => shard.tests),
			[["Pilot"], ["Perushim", "Scroll"], ["Reader", "Shared"]],
		);
		assert.equal(partition(shards).sort().join(","), "Perushim,Pilot,Reader,Scroll,Shared");
	});

	test("packs the full suite onto the fewest runners the default capacity allows", () => {
		// 18 cases ≈ 25m is the measured full suite: one runner, not three legs
		// each repeating ~6m of macOS setup.
		const suite = Array.from({ length: 18 }, (_, i) =>
			estimate(`T${String(i).padStart(2, "0")}`, 75_000 + i * 1_000));
		assert.equal(planShards(suite, config()).length, 1);
		const grown = suite.map((entry) => ({ ...entry, estimatedMs: entry.estimatedMs * 2 }));
		assert.equal(planShards(grown, config()).length, 2);
	});

	test("caps the shard count at the configured maximum", () => {
		const estimates = Array.from({ length: 20 }, (_, i) =>
			estimate(`T${String(i).padStart(2, "0")}`, 10 * 60_000));
		const shards = planShards(estimates, config({ maxShards: 3, targetMs: 60_000 }));
		assert.equal(shards.length, 3);
		assert.equal(partition(shards).length, 20);
	});

	test("never exceeds the case count", () => {
		const shards = planShards(
			[estimate("A", 60 * 60_000), estimate("B", 60 * 60_000)],
			config({ maxShards: 8, targetMs: 30 * 60_000 }),
		);
		assert.equal(shards.length, 2);
	});

	test("folds a scrap shard into the least-loaded peer", () => {
		const shards = planShards(
			[estimate("Big", 25 * 60_000), estimate("AlsoBig", 24 * 60_000), estimate("Tiny", 30_000)],
			config({ targetMs: 12 * 60_000, maxShards: 4 }),
		);
		// ceil(49.5/12) = 5 → capped to 3 cases... wait, count is also capped by
		// ordered.length (3) → 3 shards; then the 30s Tiny is under MIN_SHARD_MS
		// and folds into the lighter shard.
		assert.equal(shards.length, 2);
		assert.ok(partition(shards).includes("Tiny"));
	});

	test("is deterministic for identical inputs", () => {
		const estimates = [
			estimate("Z", 100_000), estimate("A", 300_000, false), estimate("M", 200_000),
		];
		const first = planShards(estimates, config({ targetMs: 100_000, maxShards: 3 }));
		const second = planShards([...estimates].reverse(), config({ targetMs: 100_000, maxShards: 3 }));
		assert.deepEqual(first, second);
	});

	test("equal estimates tie-break on sorted test id", () => {
		const shards = planShards(
			[estimate("B", 100_000), estimate("A", 100_000), estimate("C", 100_000)],
			config({ targetMs: 100_000, maxShards: 3 }),
		);
		assert.equal(shards.length, 3);
		assert.deepEqual(shards.map((shard) => shard.tests[0]), ["A", "B", "C"]);
	});
});

describe("fleet-aware shard planning", () => {
	const incidentSuite = () => [
		estimate("A", 17.1 * 60_000),
		estimate("B", 17.1 * 60_000),
	];
	const fleetPlan = (estimates: CaseEstimate[], planConfig: PlanConfig) => buildPlan({
		suite: "app-mobile-e2e",
		platform: "ios",
		mode: "shadow",
		testedSha: "b".repeat(40),
		snapshotSha: null,
		runSet: estimates.map((entry) => entry.id),
		estimates,
		config: planConfig,
	});
	const closeMinutes = (actualMs: number, expectedMinutes: number) => {
		assert.ok(
			Math.abs(actualMs / 60_000 - expectedMinutes) < 0.001,
			`expected ${actualMs}ms to be about ${expectedMinutes}min`,
		);
	};

	test("consolidates the measured full suite at serialized width 1", () => {
		const shards = planShards(incidentSuite(), fleetConfig());
		assert.equal(shards.length, 1);
		assert.deepEqual(shards[0].tests, ["A", "B"]);
	});

	test("records acquisition inputs, candidate costs, deadline slack, and blast radius", () => {
		const plan = fleetPlan(incidentSuite(), fleetConfig());
		const decision = plan.fleetDecision;
		assert(decision !== undefined);
		assert.equal(decision.width, 1);
		assert.equal(decision.expectedAcquisitionMs, 25 * 60_000);
		assert.equal(decision.selectedShards, 1);
		assert.deepEqual(decision.candidates.map((candidate) => candidate.shards), [1, 2]);
		const [one, two] = decision.candidates;
		closeMinutes(one.wallClockMs, 70.04);
		closeMinutes(one.runnerCostMs, 53.2);
		closeMinutes(one.acquisitionRiskMs, 15);
		closeMinutes(one.capacityRiskMs, 8.2);
		assert.equal(one.timeoutRiskMs, 0);
		closeMinutes(one.deadlineSlackMs, 2.96);
		closeMinutes(one.blastRadiusMs, 34.2);
		assert.equal(two.capacityRiskMs, 0);
		closeMinutes(two.acquisitionRiskMs, 30);
		assert.ok(one.costMs < two.costMs);
	});

	test("a wider low-cost fleet restores runtime-optimal finer shards", () => {
		const shards = planShards(
			incidentSuite(),
			fleetConfig({
				width: 2,
				acquisitionMs: 60_000,
				acquisitionFailureRate: 0,
			}),
		);
		assert.equal(shards.length, 2);
		assert.deepEqual(shards.map((shard) => shard.tests), [["A"], ["B"]]);
	});

	test("acquisition failure exposure can outweigh parallel width", () => {
		const shards = planShards(incidentSuite(), fleetConfig({ width: 2 }));
		assert.equal(shards.length, 1);
		const plan = fleetPlan(incidentSuite(), fleetConfig({ width: 2 }));
		assert.equal(plan.fleetDecision?.selectedShards, 1);
	});

	test("supervisor-deadline risk overrides acquisition savings", () => {
		const estimates = [estimate("A", 20 * 60_000), estimate("B", 20 * 60_000),
			estimate("C", 20 * 60_000), estimate("D", 20 * 60_000)];
		const shards = planShards(estimates, fleetConfig());
		assert.equal(shards.length, 4);
		const plan = fleetPlan(estimates, fleetConfig());
		const candidates = plan.fleetDecision?.candidates ?? [];
		assert.equal(candidates[0].shards, 1);
		assert.ok(candidates[0].deadlineSlackMs < 0);
		assert.ok(candidates[0].timeoutRiskMs > 0);
		assert.equal(candidates.at(-1)?.shards, 4);
		assert.equal(candidates.at(-1)?.deadlineSlackMs, 10 * 60_000);
	});

	test("runtime inflation can force a deadline-safe split despite acquisition savings", () => {
		const estimates = [estimate("A", 8 * 60_000), estimate("B", 8 * 60_000),
			estimate("C", 8 * 60_000), estimate("D", 8 * 60_000)];
		assert.equal(planShards(estimates, fleetConfig({ runtimeInflation: 1.2 })).length, 1);
		assert.equal(planShards(estimates, fleetConfig({ runtimeInflation: 1.4 })).length, 2);
		const plan = fleetPlan(estimates, fleetConfig({ runtimeInflation: 1.4 }));
		const one = plan.fleetDecision?.candidates[0];
		assert(one !== undefined);
		assert.ok(one.deadlineSlackMs < 0);
		assert.ok(one.timeoutRiskMs > 0);
	});

	test("wall-clock evidence schedules independent shards across the effective width", () => {
		const estimates = [estimate("A", 10 * 60_000), estimate("B", 10 * 60_000), estimate("C", 10 * 60_000)];
		const scoringConfig = {
			setupMs: 0,
			targetMs: 100 * 60_000,
			maxShards: 3,
		};
		const fleetInput = {
			acquisitionMs: 0,
			acquisitionFailureRate: 0,
			pilotOverheadMs: 0,
		};
		const wide = fleetPlan(estimates, fleetConfig({ width: 2, ...fleetInput }, scoringConfig));
		const narrow = fleetPlan(estimates, fleetConfig({ width: 1, ...fleetInput }, scoringConfig));
		const threeWide = wide.fleetDecision?.candidates.find((candidate) => candidate.shards === 3);
		const threeNarrow = narrow.fleetDecision?.candidates.find((candidate) => candidate.shards === 3);
		closeMinutes(threeWide?.wallClockMs ?? 0, 24);
		closeMinutes(threeNarrow?.wallClockMs ?? 0, 36);
	});

	test("geometric failed attempts price expected acquisition cost", () => {
		assert.equal(expectedAcquisitionMs(fleet()), 25 * 60_000);
		assert.equal(
			expectedAcquisitionMs(fleet({ acquisitionFailureRate: 0, acquisitionFailureMs: 99 * 60_000 })),
			10 * 60_000,
		);
	});

	test("uses the supervisor deadline contract the runner enforces", () => {
		assert.equal(supervisorDeadlineMs(5 * 60_000), 15 * 60_000);
		closeMinutes(supervisorDeadlineMs(17.1 * 60_000), 30.65);
		assert.equal(supervisorDeadlineMs(34.2 * 60_000), 45 * 60_000);
	});

	test("fleet inputs change the plan fingerprint and omit evidence in legacy mode", () => {
		const estimates = incidentSuite();
		const narrow = fleetPlan(estimates, fleetConfig());
		const wide = fleetPlan(estimates, fleetConfig({ width: 2, acquisitionMs: 60_000, acquisitionFailureRate: 0 }));
		assert.notEqual(narrow.fingerprint, wide.fingerprint);
		assert(narrow.fleetDecision !== undefined);
		const legacy = fleetPlan(estimates, config({ setupMs: 19 * 60_000 }));
		assert.equal(legacy.fleetDecision, undefined);
	});

	test("rejects invalid fleet acquisition and width inputs", () => {
		assert.throws(() => planShards(incidentSuite(), fleetConfig({ width: 0 })), /width/);
		assert.throws(
			() => planShards(incidentSuite(), fleetConfig({ acquisitionFailureRate: 1 })),
			/acquisitionFailureRate/,
		);
		assert.throws(
			() => planShards(incidentSuite(), fleetConfig({ runtimeInflation: 0 })),
			/runtimeInflation/,
		);
	});
});

describe("buildPlan", () => {
	const base = {
		suite: "app-mobile-e2e",
		platform: "ios",
		mode: "shadow" as const,
		testedSha: "b".repeat(40),
		snapshotSha: "a".repeat(40),
	};

	test("partitions the run set exactly once and reports totals", () => {
		const runSet = ["A", "B", "C"];
		const plan = buildPlan({
			...base,
			runSet,
			estimates: [estimate("A", 30 * 60_000), estimate("B", 20 * 60_000), estimate("C", 10 * 60_000, false)],
			config: config({ targetMs: 25 * 60_000 }),
		});
		assert.equal(plan.shards.length, 3);
		assert.equal(plan.kind, "ios-shard-plan");
		assert.equal(plan.totals.caseMs, 60 * 60_000);
		assert.equal(plan.totals.makespanMs, DEFAULT_SETUP_MS + 30 * 60_000);
		assert.deepEqual(plan.totals.unmeasuredIds, ["C"]);
		assert.equal(plan.runSet.join(","), "A,B,C");
	});

	test("balances Android cases into the requested two shards and preserves the manifest platform", () => {
		const plan = buildPlan({
			...base,
			platform: "android",
			runSet: ["A", "B", "C", "D"],
			estimates: [
				estimate("A", 300_000), estimate("B", 250_000),
				estimate("C", 150_000), estimate("D", 100_000),
			],
			config: config({ maxShards: 2, targetMs: 8 * 60_000 }),
		});
		assert.equal(plan.kind, "android-shard-plan");
		assert.deepEqual(plan.shards.map((shard) => shard.tests), [["A", "D"], ["B", "C"]]);
		assert.equal(shardManifest(plan, plan.shards[0]).platform, "android");
	});

	test("a duplicate run-set id is an invalid manifest, not a shard to plan", () => {
		assert.throws(
			() => buildPlan({
				...base,
				runSet: ["A", "A"],
				estimates: [estimate("A", 60_000)],
				config: config(),
			}),
			/duplicate/,
		);
	});

	test("repeated case estimates cannot replace a different case in the plan", () => {
		assert.throws(
			() => buildPlan({
				...base,
				runSet: ["A", "B"],
				estimates: [estimate("A", 60_000), estimate("A", 60_000)],
				config: config(),
			}),
			/partition/,
		);
	});

	test("empty run set produces an explicit zero-shard plan", () => {
		const plan = buildPlan({ ...base, runSet: [], estimates: [], config: config() });
		assert.deepEqual(plan.shards, []);
		assert.equal(plan.totals.makespanMs, DEFAULT_SETUP_MS);
	});
});

describe("shardManifest", () => {
	test("emits a MOBILE_E2E_SELECTION-compatible manifest per shard", () => {
		const plan = buildPlan({
			suite: "app-mobile-e2e",
			platform: "ios",
			mode: "enforce",
			testedSha: "b".repeat(40),
			snapshotSha: null,
			runSet: ["A", "B"],
			estimates: [estimate("A", 300_000), estimate("B", 100_000)],
			config: config({ targetMs: 100_000 }),
		});
		const manifest = shardManifest(plan, plan.shards[1]);
		assert.equal(manifest.selectAll, false);
		assert.equal(manifest.shard, 2);
		assert.equal(manifest.shards, 2);
		assert.deepEqual(manifest.selected, [{ id: "B", reasons: ["shard:2"] }]);
	});
});

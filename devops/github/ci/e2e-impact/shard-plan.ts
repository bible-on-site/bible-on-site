/**
 * Deterministic runtime-balanced mobile shard planning (#2263).
 *
 * The selector decides WHICH cases run; this module only partitions that
 * decided set across bounded parallel shards — timing shifts the balance,
 * never the membership. Cases are estimated by the history's rolling mean
 * (`CoverageTreeTest.timing`) and unmeasured cases take a fixed fallback
 * weight, so identical (runSet, history, config) inputs always produce the
 * identical plan.
 *
 * Without fleet cost inputs, shard count keeps the original capacity rule:
 *   ceil(total estimated case ms / per-shard target ms), clamped to
 *   [1, min(maxShards, case count)]. With fleet cost inputs (#4271), every
 *   feasible shard count is scored instead. The score prices scarce runner
 *   occupancy (case time plus repeated setup), validation wall clock under
 *   the effective fleet width (including acquisition latency and failure
 *   retries), capacity risk past `targetMs`, and supervisor-deadline risk
 *   under the conservative runtime-inflation multiplier. Thus width 1 can
 *   consolidate shards when acquisition dominates, while a wider or cheaper
 *   fleet restores finer runtime-optimal shards.
 *
 * Assignment is longest-processing-time-first onto the least-loaded shard;
 * equal estimates and equal loads both break ties on the sorted test id /
 * lowest shard index, keeping the plan byte-for-byte reproducible.
 */
import { pilotTimeoutMs } from "../../../../app/mobile-e2e/supervise.mjs";
import { fingerprint, SCHEMA_VERSION } from "./model.ts";

export interface CaseEstimate {
	id: string;
	estimatedMs: number;
	/** False when the estimate is the unmeasured fallback weight. */
	measured: boolean;
}

export interface ShardAssignment {
	/** 1-based shard index — also the matrix `shard` value and artifact suffix. */
	shard: number;
	tests: string[];
	estimatedMs: number;
}

export interface FleetCostConfig {
	/** Runners that can execute shards concurrently for this lane. */
	width: number;
	/** Expected latency of one successful runner acquisition. */
	acquisitionMs: number;
	/** Probability [0, 1) that one acquisition attempt dies runnerless. */
	acquisitionFailureRate: number;
	/** Wall-clock cost of one failed acquisition attempt. */
	acquisitionFailureMs: number;
	/** Conservative actual/planned runtime multiplier used for risk scoring. */
	runtimeInflation: number;
	/** Non-case time inside the supervised pilot, priced against its deadline. */
	pilotOverheadMs: number;
}

export interface PlanConfig {
	maxShards: number;
	/** Per-shard case-time capacity; excess is risk even when it fits. */
	targetMs: number;
	/**
	 * Estimated cost of one additional shard job: out-of-pilot
	 * bring-up/teardown plus measured pilot overhead.
	 */
	setupMs: number;
	/** Weight for a case with no timing history. */
	fallbackMs: number;
	/** When present, runner acquisition and effective width choose shard count. */
	fleet?: FleetCostConfig;
}

export interface FleetCandidateEvidence {
	shards: number;
	/** runnerCost + wallClock + acquisitionRisk + capacityRisk + timeoutRisk. */
	costMs: number;
	/** Mean case time plus repeated per-shard setup, across the fleet. */
	runnerCostMs: number;
	/** Expected runnerless-acquisition retry exposure; parallel legs do not
	 * parallelize away failure risk. */
	acquisitionRiskMs: number;
	/** Risk-adjusted elapsed time after scheduling on the effective width. */
	wallClockMs: number;
	/** Sum of per-shard case time beyond targetMs — blast-radius/headroom risk. */
	capacityRiskMs: number;
	/** Sum of risk-adjusted pilot demand beyond supervisor deadlines. */
	timeoutRiskMs: number;
	/** Smallest supervisor-deadline slack across shards; negative means risk. */
	deadlineSlackMs: number;
	/** Largest shard's mean case time — the re-execution blast radius. */
	blastRadiusMs: number;
}

export interface FleetDecisionEvidence {
	width: number;
	expectedAcquisitionMs: number;
	selectedShards: number;
	candidates: FleetCandidateEvidence[];
}

export interface ShardPlan {
	kind: `${string}-shard-plan`;
	schemaVersion: number;
	suite: string;
	platform: string;
	mode: "shadow" | "enforce";
	testedSha: string;
	snapshotSha: string | null;
	/** sha256 over (runSet, estimates, config) — replayability check. */
	fingerprint: string;
	/** Every case id the run must execute exactly once across all shards. */
	runSet: string[];
	shards: ShardAssignment[];
	config: PlanConfig;
	/** Fleet-width cost evidence behind the selected shard count, when used. */
	fleetDecision?: FleetDecisionEvidence;
	totals: {
		caseMs: number;
		/** setup + slowest shard — the end-to-end estimate, queue aside. */
		makespanMs: number;
		unmeasuredIds: string[];
	};
}

export const DEFAULT_MAX_SHARDS = 4;
// Keep 1.5 × target + 5m (supervise.mjs pilotTimeoutMs) within its 45m cap.
export const DEFAULT_TARGET_MS = 26 * 60_000;
/** Job bring-up measured from runs: caches, workload, app build, sim boot. */
export const DEFAULT_SETUP_MS = 18 * 60_000;
export const DEFAULT_FALLBACK_MS = 120_000;
export const MIN_SHARD_MS = 60_000;

export function supervisorDeadlineMs(estimatedMs: number): number {
	return pilotTimeoutMs("ios", estimatedMs);
}

function validateFleetConfig(fleet: FleetCostConfig): void {
	if (!Number.isInteger(fleet.width) || fleet.width <= 0) {
		throw new Error(`fleet width must be a positive integer, got ${fleet.width}`);
	}
	for (const [name, value] of [
		["acquisitionMs", fleet.acquisitionMs],
		["acquisitionFailureMs", fleet.acquisitionFailureMs],
		["pilotOverheadMs", fleet.pilotOverheadMs],
	] as const) {
		if (!Number.isFinite(value) || value < 0) {
			throw new Error(`fleet ${name} must be a non-negative number, got ${value}`);
		}
	}
	if (
		!Number.isFinite(fleet.acquisitionFailureRate) ||
		fleet.acquisitionFailureRate < 0 ||
		fleet.acquisitionFailureRate >= 1
	) {
		throw new Error(
			`fleet acquisitionFailureRate must be in [0, 1), got ${fleet.acquisitionFailureRate}`,
		);
	}
	if (!Number.isFinite(fleet.runtimeInflation) || fleet.runtimeInflation <= 0) {
		throw new Error(`fleet runtimeInflation must be positive, got ${fleet.runtimeInflation}`);
	}
}

/** Mean acquisition latency including the geometric cost of failed attempts. */
export function expectedAcquisitionMs(fleet: FleetCostConfig): number {
	validateFleetConfig(fleet);
	return (
		fleet.acquisitionMs +
		(fleet.acquisitionFailureRate / (1 - fleet.acquisitionFailureRate)) *
			fleet.acquisitionFailureMs
	);
}

function orderedEstimates(estimates: CaseEstimate[]): CaseEstimate[] {
	return [...estimates].sort(
		(a, b) => b.estimatedMs - a.estimatedMs || a.id.localeCompare(b.id),
	);
}

function assignShards(ordered: CaseEstimate[], count: number): ShardAssignment[] {
	const shards: ShardAssignment[] = Array.from({ length: count }, (_, index) => ({
		shard: index + 1,
		tests: [],
		estimatedMs: 0,
	}));
	for (const entry of ordered) {
		// reduce keeps the FIRST minimum — equal loads prefer the lower index.
		const target = shards.reduce((least, shard) =>
			shard.estimatedMs < least.estimatedMs ? shard : least,
		);
		target.tests.push(entry.id);
		target.estimatedMs += entry.estimatedMs;
	}
	// A shard carrying scraps is never worth its job setup: fold it into the
	// least-loaded peer while such a shard exists and more than one remains.
	while (shards.length > 1) {
		const smallest = shards.reduce((least, shard) =>
			shard.estimatedMs < least.estimatedMs ? shard : least,
		);
		if (smallest.estimatedMs >= MIN_SHARD_MS) break;
		shards.splice(shards.indexOf(smallest), 1);
		const target = shards.reduce((least, shard) =>
			shard.estimatedMs < least.estimatedMs ? shard : least,
		);
		target.tests.push(...smallest.tests);
		target.estimatedMs += smallest.estimatedMs;
	}
	for (const [index, shard] of shards.entries()) {
		shard.shard = index + 1;
		shard.tests.sort();
	}
	return shards;
}

/** Deterministic list-scheduling makespan for independent shard legs. */
function parallelMakespanMs(durations: number[], width: number): number {
	if (durations.length === 0) return 0;
	const lanes = Array.from({ length: Math.min(width, durations.length) }, () => 0);
	for (const duration of [...durations].sort((a, b) => b - a)) {
		let least = 0;
		for (const [index, load] of lanes.entries()) {
			if (load < lanes[least]) least = index;
		}
		lanes[least] += duration;
	}
	return Math.max(...lanes);
}

function evaluateFleetCandidate(
	shards: ShardAssignment[],
	config: PlanConfig,
	fleet: FleetCostConfig,
): FleetCandidateEvidence {
	const meanCaseMs = shards.reduce((sum, shard) => sum + shard.estimatedMs, 0);
	const runnerCostMs = meanCaseMs + shards.length * config.setupMs;
	// Successful acquisition latency can overlap when the fleet is wide, but a
	// runnerless acquisition fails the validation even when sibling legs keep
	// running. Price that retry exposure per acquisition point instead of
	// hiding it inside the parallel makespan.
	const acquisitionRiskMs =
		shards.length *
		(fleet.acquisitionFailureRate / (1 - fleet.acquisitionFailureRate)) *
		fleet.acquisitionFailureMs;
	const legDurations = shards.map(
		(shard) => fleet.acquisitionMs + config.setupMs + shard.estimatedMs * fleet.runtimeInflation,
	);
	const wallClockMs = parallelMakespanMs(legDurations, fleet.width);
	const capacityRiskMs = shards.reduce(
		(sum, shard) => sum + Math.max(0, shard.estimatedMs - config.targetMs),
		0,
	);
	const deadlineMargins = shards.map((shard) => {
		const requiredMs = shard.estimatedMs * fleet.runtimeInflation + fleet.pilotOverheadMs;
		return supervisorDeadlineMs(shard.estimatedMs) - requiredMs;
	});
	const timeoutRiskMs = deadlineMargins.reduce(
		(sum, margin) => sum + Math.max(0, -margin),
		0,
	);
	const deadlineSlackMs = Math.min(...deadlineMargins);
	const blastRadiusMs = Math.max(...shards.map((shard) => shard.estimatedMs));
	return {
		shards: shards.length,
		costMs: runnerCostMs + wallClockMs + acquisitionRiskMs + capacityRiskMs + timeoutRiskMs,
		runnerCostMs,
		acquisitionRiskMs,
		wallClockMs,
		capacityRiskMs,
		timeoutRiskMs,
		deadlineSlackMs,
		blastRadiusMs,
	};
}

function planWithFleet(
	ordered: CaseEstimate[],
	config: PlanConfig,
	fleet: FleetCostConfig,
): { shards: ShardAssignment[]; decision: FleetDecisionEvidence } {
	validateFleetConfig(fleet);
	const acquisitionMs = expectedAcquisitionMs(fleet);
	const maxCount = Math.min(config.maxShards, ordered.length);
	const assignments = new Map<number, ShardAssignment[]>();
	for (let count = 1; count <= maxCount; count++) {
		const candidate = assignShards(ordered, count);
		// Scrap folding can make two requested counts collapse to the same real
		// plan. Score each real shard count once, keeping the lower request.
		if (!assignments.has(candidate.length)) assignments.set(candidate.length, candidate);
	}
	const scored = [...assignments.values()].map((shards) => ({
		shards,
		evidence: evaluateFleetCandidate(shards, config, fleet),
	}));
	// A candidate whose conservative runtime already misses the supervisor
	// deadline is not a valid economy. Use it only when every candidate misses.
	const deadlineSafe = scored.filter((candidate) => candidate.evidence.deadlineSlackMs >= 0);
	const pool = deadlineSafe.length > 0 ? deadlineSafe : scored;
	let selected = pool[0];
	for (const candidate of pool.slice(1)) {
		// Iteration order is ascending shard count, so an exact cost tie keeps
		// the more consolidated plan rather than buying zero measured benefit.
		if (candidate.evidence.costMs < selected.evidence.costMs) selected = candidate;
	}
	return {
		shards: selected.shards,
		decision: {
			width: fleet.width,
			expectedAcquisitionMs: acquisitionMs,
			selectedShards: selected.shards.length,
			candidates: scored.map((candidate) => candidate.evidence),
		},
	};
}

function planAssignments(
	estimates: CaseEstimate[],
	config: PlanConfig,
): { shards: ShardAssignment[]; fleetDecision?: FleetDecisionEvidence } {
	if (estimates.length === 0) return { shards: [] };
	const ordered = orderedEstimates(estimates);
	if (config.fleet !== undefined) {
		const planned = planWithFleet(ordered, config, config.fleet);
		return { shards: planned.shards, fleetDecision: planned.decision };
	}
	const totalMs = ordered.reduce((sum, entry) => sum + entry.estimatedMs, 0);
	const count = Math.max(
		1,
		Math.min(config.maxShards, ordered.length, Math.ceil(totalMs / config.targetMs)),
	);
	return { shards: assignShards(ordered, count) };
}

export function planShards(
	estimates: CaseEstimate[],
	config: PlanConfig,
): ShardAssignment[] {
	return planAssignments(estimates, config).shards;
}

export function buildPlan(input: {
	suite: string;
	platform: string;
	mode: "shadow" | "enforce";
	testedSha: string;
	snapshotSha: string | null;
	runSet: string[];
	estimates: CaseEstimate[];
	config: PlanConfig;
}): ShardPlan {
	const plannedAssignments = planAssignments(input.estimates, input.config);
	const shards = plannedAssignments.shards;
	const byId = new Map(input.estimates.map((entry) => [entry.id, entry]));
	const expected = new Set(input.runSet);
	if (expected.size !== input.runSet.length) {
		throw new Error("The shard run set contains duplicate case ids.");
	}
	const planned = shards.flatMap((shard) => shard.tests);
	if (
		planned.length !== input.runSet.length ||
		new Set(planned).size !== expected.size ||
		planned.some((id) => !expected.has(id))
	) {
		throw new Error("The shard plan does not partition the run set exactly once.");
	}
	return {
		kind: `${input.platform}-shard-plan`,
		schemaVersion: SCHEMA_VERSION,
		suite: input.suite,
		platform: input.platform,
		mode: input.mode,
		testedSha: input.testedSha,
		snapshotSha: input.snapshotSha,
		fingerprint: fingerprint([
			input.runSet,
			input.estimates.map((entry) => [entry.id, entry.estimatedMs]),
			input.config,
		]),
		runSet: [...input.runSet].sort(),
		shards,
		config: input.config,
		...(plannedAssignments.fleetDecision === undefined
			? {}
			: { fleetDecision: plannedAssignments.fleetDecision }),
		totals: {
			caseMs: input.estimates.reduce((sum, entry) => sum + entry.estimatedMs, 0),
			makespanMs:
				input.config.setupMs +
				(shards.length === 0
					? 0
					: Math.max(...shards.map((shard) => shard.estimatedMs))),
			unmeasuredIds: input.runSet
				.filter((id) => byId.get(id)?.measured === false)
				.sort(),
		},
	};
}

/**
 * The manifest a shard's runner consumes through MOBILE_E2E_SELECTION — same
 * `selectAll`/`selected[].id` contract the C# harness already implements, so
 * unassigned cases skip inside the process rather than by filter magic.
 */
export function shardManifest(
	plan: ShardPlan,
	shard: ShardAssignment,
): Record<string, unknown> {
	return {
		schemaVersion: SCHEMA_VERSION,
		suite: plan.suite,
		platform: plan.platform,
		mode: "subset",
		selectAll: false,
		testedSha: plan.testedSha,
		shard: shard.shard,
		shards: plan.shards.length,
		estimatedMs: shard.estimatedMs,
		// The assignment is control plane: ids plus one provenance reason. The
		// file-to-test selection reasons stay in the selection manifest evidence.
		selected: shard.tests.map((id) => ({
			id,
			reasons: [`shard:${shard.shard}`],
		})),
	};
}

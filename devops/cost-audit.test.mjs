import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
	ACCOUNT_ID,
	GLOBAL_REGION,
	GUARD_CHECKS,
	OBSERVABILITY_CHECKS,
	REGION,
	audit,
	firstOfMonth,
	formatReport,
	main,
	parseArgs,
	parseCostAndUsage,
	spendAnomalies,
	spendQueries,
	summarizeUsage,
} from "./cost-audit.mjs";

const USAGE = "Usage: node devops/cost-audit.mjs";

test("parseArgs keeps audited defaults and validates every option", () => {
	assert.deepEqual(parseArgs([]), {
		profile: `AdministratorAccess-${ACCOUNT_ID}`,
		months: 3,
		service: null,
		skipSpend: false,
		asJson: false,
		help: false,
	});
	assert.deepEqual(parseArgs(["--profile", "ops", "--months", "6", "--service", "Amazon Simple Storage Service", "--skip-spend", "--json"]), {
		profile: "ops",
		months: 6,
		service: "Amazon Simple Storage Service",
		skipSpend: true,
		asJson: true,
		help: false,
	});
	for (const months of [undefined, "0", "-2", "37", "1.5", "NaN"]) {
		assert.throws(() => parseArgs(["--months", months]), /--months must be an integer between 1 and 36/);
	}
	assert.throws(() => parseArgs(["--profile", ""]), /--profile requires a name/);
	assert.throws(() => parseArgs(["--service", ""]), /--service requires a service name/);
	assert.throws(() => parseArgs(["--delete-bucket"]), /Unknown argument: --delete-bucket/);
});

test("month boundaries stay on the exclusive-end convention", () => {
	const today = new Date("2026-11-09T12:00:00Z");
	assert.equal(firstOfMonth(today).toISOString().slice(0, 10), "2026-11-01");
	assert.equal(firstOfMonth(today, -3).toISOString().slice(0, 10), "2026-08-01");
	assert.equal(firstOfMonth(today, 1).toISOString().slice(0, 10), "2026-12-01");

	const [monthly, daily] = spendQueries({ months: 3, today });
	assert.ok(monthly.args.includes("Start=2026-08-01,End=2026-11-01"));
	assert.ok(monthly.args.includes("MONTHLY"));
	assert.ok(monthly.args.includes("Type=DIMENSION,Key=SERVICE"));
	// The prior month rides along so spendAnomalies can compare month-to-date.
	assert.ok(daily.args.includes("Start=2026-10-01,End=2026-12-01"));
	assert.ok(daily.args.includes("DAILY"));
	assert.ok(!daily.args.includes("--filter"));
	// Service-grouped rows mix incompatible units, so quantity is only
	// requested for the single-service usage-type view.
	assert.ok(!monthly.args.includes("UsageQuantity"));
	assert.ok(!daily.args.includes("UsageQuantity"));

	const [, s3Daily] = spendQueries({ months: 1, service: "Amazon Simple Storage Service", today });
	assert.ok(s3Daily.args.includes("Type=DIMENSION,Key=USAGE_TYPE"));
	assert.ok(s3Daily.args.includes("UsageQuantity"));
	const filter = s3Daily.args[s3Daily.args.indexOf("--filter") + 1];
	assert.deepEqual(JSON.parse(filter), { Dimensions: { Key: "SERVICE", Values: ["Amazon Simple Storage Service"] } });
});

test("parseCostAndUsage flattens groups and never merges different units", () => {
	const response = {
		ResultsByTime: [
			{
				TimePeriod: { Start: "2026-10-01", End: "2026-11-01" },
				Groups: [
					{ Keys: ["Amazon Simple Storage Service"], Metrics: { UnblendedCost: { Amount: "65.72", Unit: "USD" }, UsageQuantity: { Amount: "660.506", Unit: "GB" } } },
					{ Keys: ["Amazon Elastic Compute Cloud"], Metrics: { UnblendedCost: { Amount: "15.10", Unit: "USD" }, UsageQuantity: { Amount: "730", Unit: "Hrs" } } },
					{ Keys: ["Amazon Simple Storage Service"], Metrics: { UnblendedCost: { Amount: "0.30", Unit: "USD" }, UsageQuantity: { Amount: "668366", Unit: "Requests" } } },
				],
			},
			{
				TimePeriod: { Start: "2026-09-01", End: "2026-10-01" },
				Groups: [{ Keys: ["Amazon Simple Storage Service"], Metrics: { UnblendedCost: { Amount: "0.037", Unit: "USD" }, UsageQuantity: { Amount: "1.259", Unit: "GB" } } }],
			},
		],
	};
	const rows = parseCostAndUsage(response);
	assert.equal(rows.length, 4);
	assert.equal(rows[0].start, "2026-09-01");
	assert.equal(rows[1].group, "Amazon Simple Storage Service");
	assert.equal(rows[1].costUsd, 65.72);
	assert.equal(rows[1].usageUnit, "GB");

	const totals = summarizeUsage(rows);
	assert.ok(Math.abs(totals.get("Amazon Simple Storage Service|GB") - 661.765) < 1e-9);
	assert.equal(totals.get("Amazon Simple Storage Service|Requests"), 668366);
	assert.equal(totals.get("Amazon Elastic Compute Cloud|Hrs"), 730);
	// GB and Requests stay in separate buckets; there is no combined quantity.
	assert.equal(totals.get("Amazon Simple Storage Service"), undefined);
});

test("log-retention evaluator accepts the audited 180/365/365 baseline only", () => {
	const check = GUARD_CHECKS.find((c) => c.id === "log-retention");
	const baseline = {
		logGroups: [
			{ logGroupName: "/ecs/bible-on-site-website", retentionInDays: 180 },
			{ logGroupName: "/ecs/bible-on-site-api", retentionInDays: 365 },
			{ logGroupName: "/ecs/bible-on-site-admin", retentionInDays: 365 },
		],
	};
	assert.equal(check.evaluate(baseline).ok, true);

	const neverExpire = structuredClone(baseline);
	delete neverExpire.logGroups[1].retentionInDays;
	const drift = check.evaluate(neverExpire);
	assert.equal(drift.ok, false);
	assert.match(drift.observed, /api=never/);

	const missing = check.evaluate({ logGroups: baseline.logGroups.slice(0, 2) });
	assert.equal(missing.ok, false);
	assert.match(missing.observed, /admin=missing/);
});

test("ecs-capacity evaluator enforces admin-only Spot and desired counts", () => {
	const check = GUARD_CHECKS.find((c) => c.id === "ecs-capacity");
	const baseline = {
		services: [
			{ serviceName: "bible-on-site-website", launchType: "FARGATE", desiredCount: 1, runningCount: 1 },
			{ serviceName: "bible-on-site-api", launchType: "FARGATE", desiredCount: 1, runningCount: 1 },
			{ serviceName: "bible-on-site-admin", capacityProviderStrategy: [{ capacityProvider: "FARGATE_SPOT", weight: 1 }], desiredCount: 1, runningCount: 1 },
		],
	};
	assert.equal(check.evaluate(baseline).ok, true);

	const adminOnDemand = structuredClone(baseline);
	adminOnDemand.services[2] = { serviceName: "bible-on-site-admin", launchType: "FARGATE", desiredCount: 1, runningCount: 1 };
	assert.equal(check.evaluate(adminOnDemand).ok, false);

	const websiteSpot = structuredClone(baseline);
	websiteSpot.services[0].capacityProviderStrategy = [{ capacityProvider: "FARGATE_SPOT", weight: 1 }];
	assert.equal(check.evaluate(websiteSpot).ok, false);

	const scaled = structuredClone(baseline);
	scaled.services[1].desiredCount = 3;
	const scaledResult = check.evaluate(scaled);
	assert.equal(scaledResult.ok, false);
	assert.match(scaledResult.observed, /api=FARGATE desired=3/);
});

test("ecs-capacity reads placement from weights and bases, not membership", () => {
	const check = GUARD_CHECKS.find((c) => c.id === "ecs-capacity");
	const baseline = {
		services: [
			{ serviceName: "bible-on-site-website", launchType: "FARGATE", desiredCount: 1, runningCount: 1 },
			{ serviceName: "bible-on-site-api", launchType: "FARGATE", desiredCount: 1, runningCount: 1 },
			{ serviceName: "bible-on-site-admin", capacityProviderStrategy: [{ capacityProvider: "FARGATE_SPOT", weight: 1 }], desiredCount: 1, runningCount: 1 },
		],
	};

	// A zero-weight Spot entry places no tasks; the admin strategy below is
	// effectively on-demand and must fail the exclusively-Spot guardrail.
	const inertSpot = structuredClone(baseline);
	inertSpot.services[2].capacityProviderStrategy = [
		{ capacityProvider: "FARGATE", weight: 1 },
		{ capacityProvider: "FARGATE_SPOT", weight: 0 },
	];
	assert.equal(check.evaluate(inertSpot).ok, false);

	// A nonzero on-demand base also places tasks before weighted ones.
	const basedOnDemand = structuredClone(baseline);
	basedOnDemand.services[2].capacityProviderStrategy = [
		{ capacityProvider: "FARGATE", base: 1, weight: 0 },
		{ capacityProvider: "FARGATE_SPOT", weight: 1 },
	];
	assert.equal(check.evaluate(basedOnDemand).ok, false);

	// Mixed Spot and on-demand weights are not exclusive either.
	const mixed = structuredClone(baseline);
	mixed.services[2].capacityProviderStrategy = [
		{ capacityProvider: "FARGATE", weight: 1 },
		{ capacityProvider: "FARGATE_SPOT", weight: 1 },
	];
	assert.equal(check.evaluate(mixed).ok, false);
});

test("ecs-capacity fails public services with no running task but tolerates Spot interruption on admin", () => {
	const check = GUARD_CHECKS.find((c) => c.id === "ecs-capacity");
	const baseline = {
		services: [
			{ serviceName: "bible-on-site-website", launchType: "FARGATE", desiredCount: 1, runningCount: 1 },
			{ serviceName: "bible-on-site-api", launchType: "FARGATE", desiredCount: 1, runningCount: 1 },
			{ serviceName: "bible-on-site-admin", capacityProviderStrategy: [{ capacityProvider: "FARGATE_SPOT", weight: 1 }], desiredCount: 1, runningCount: 1 },
		],
	};

	const websiteDown = structuredClone(baseline);
	websiteDown.services[0].runningCount = 0;
	websiteDown.services[0].pendingCount = 1;
	const downResult = check.evaluate(websiteDown);
	assert.equal(downResult.ok, false);
	assert.match(downResult.observed, /website=FARGATE desired=1 running=0 pending=1/);

	// Spot interruptions on admin are reported, not failed.
	const adminPaused = structuredClone(baseline);
	adminPaused.services[2].runningCount = 0;
	assert.equal(check.evaluate(adminPaused).ok, true);
});

test("router and CDN evaluators pin the audited state", () => {
	const router = GUARD_CHECKS.find((c) => c.id === "router");
	const running = { Reservations: [{ Instances: [{ State: { Name: "running" }, InstanceType: "t3.small" }] }] };
	assert.equal(router.evaluate(running).ok, true);
	assert.equal(router.evaluate({ Reservations: [{ Instances: [{ State: { Name: "running" }, InstanceType: "t3.micro" }] }] }).ok, false);
	assert.equal(router.evaluate({ Reservations: [{ Instances: [{ State: { Name: "stopped" }, InstanceType: "t3.small" }] }] }).ok, false);

	const cdn = GUARD_CHECKS.find((c) => c.id === "cdn-caching");
	const disabled = { Distribution: { DistributionConfig: { Enabled: true, DefaultCacheBehavior: { CachePolicyId: "4135ea2d-6df8-44a3-9df3-4b5a84be39ad" } } } };
	assert.equal(cdn.evaluate(disabled).ok, true);
	const cached = structuredClone(disabled);
	cached.Distribution.DistributionConfig.DefaultCacheBehavior.CachePolicyId = "658327ea-f89d-4fab-a63d-7e88639e58f6";
	assert.equal(cdn.evaluate(cached).ok, false);
});

const s3Gateway = {
	VpcEndpointId: "vpce-0388b3ea36b6a3214",
	VpcEndpointType: "Gateway",
	ServiceName: "com.amazonaws.il-central-1.s3",
	State: "available",
	RouteTableIds: ["rtb-test"],
};

test("the endpoint guard queries only the S3 gateway and requires an available route", () => {
	const check = GUARD_CHECKS.find((c) => c.id === "vpc-endpoints");
	assert.deepEqual(check.args, ["ec2", "describe-vpc-endpoints", "--vpc-endpoint-ids", s3Gateway.VpcEndpointId]);
	assert.equal(check.evaluate({ VpcEndpoints: [s3Gateway] }).ok, true);
	assert.equal(check.evaluate({}).ok, false);
	assert.equal(check.evaluate({ VpcEndpoints: [] }).ok, false);
	for (const change of [
		{ VpcEndpointId: "vpce-other" },
		{ State: "pending" },
		{ VpcEndpointType: "Interface" },
		{ ServiceName: "com.amazonaws.il-central-1.ssm" },
		{ RouteTableIds: [] },
		{ RouteTableIds: undefined },
	]) {
		assert.equal(check.evaluate({ VpcEndpoints: [{ ...s3Gateway, ...change }] }).ok, false);
	}
});

test("observability evaluators report gaps without failing", () => {
	const budgets = OBSERVABILITY_CHECKS.find((c) => c.id === "budgets");
	assert.equal(budgets.evaluate({ Budgets: [] }).observed, "none configured");
	assert.equal(budgets.evaluate({ Budgets: [{}] }).observed, "1 budget(s)");
	const logging = OBSERVABILITY_CHECKS.find((c) => c.id === "assets-bucket-logging");
	assert.equal(logging.evaluate({}).observed, "disabled");
	assert.equal(logging.evaluate({ LoggingEnabled: { TargetBucket: "logs-bucket" } }).observed, "enabled -> logs-bucket");
});

/** CLI double dispatching on argv, like the production wrapper. */
function fakeAws(responses, calls = []) {
	return async (command, args) => {
		calls.push({ command, args });
		const joined = args.join(" ");
		for (const [match, response] of Object.entries(responses)) {
			if (joined.includes(match)) {
				if (response instanceof Error) throw response;
				return { stdout: JSON.stringify(response) };
			}
		}
		throw new Error(`unexpected aws call: ${joined}`);
	};
}

const HEALTHY = {
	"get-caller-identity": { Account: ACCOUNT_ID },
	"describe-log-groups": {
		logGroups: [
			{ logGroupName: "/ecs/bible-on-site-website", retentionInDays: 180 },
			{ logGroupName: "/ecs/bible-on-site-api", retentionInDays: 365 },
			{ logGroupName: "/ecs/bible-on-site-admin", retentionInDays: 365 },
		],
	},
	"describe-scalable-targets": {
		ScalableTargets: [{
			ResourceId: "service/bible-on-site-cluster/bible-on-site-website",
			ScalableDimension: "ecs:service:DesiredCount",
			MinCapacity: 1,
			MaxCapacity: 3,
		}],
	},
	"describe-services": {
		services: [
			{ serviceName: "bible-on-site-website", launchType: "FARGATE", desiredCount: 1, runningCount: 1 },
			{ serviceName: "bible-on-site-api", launchType: "FARGATE", desiredCount: 1, runningCount: 1 },
			{ serviceName: "bible-on-site-admin", capacityProviderStrategy: [{ capacityProvider: "FARGATE_SPOT", weight: 1 }], desiredCount: 1, runningCount: 1 },
		],
	},
	"describe-instances": { Reservations: [{ Instances: [{ State: { Name: "running" }, InstanceType: "t3.small" }] }] },
	"describe-vpc-endpoints": { VpcEndpoints: [s3Gateway] },
	"get-distribution": { Distribution: { DistributionConfig: { Enabled: true, DefaultCacheBehavior: { CachePolicyId: "4135ea2d-6df8-44a3-9df3-4b5a84be39ad" } } } },
	"describe-budgets": { Budgets: [] },
	"get-anomaly-monitors": { AnomalyMonitors: [] },
	"list-bucket-metrics-configurations": {},
	"get-bucket-logging": {},
	"get-cost-and-usage": { ResultsByTime: [] },
};

test("audit verifies identity first and passes global calls through us-east-1", async () => {
	const calls = [];
	const report = await audit({ profile: "ops", months: 2, skipSpend: false }, { execute: fakeAws(HEALTHY, calls) });
	assert.equal(report.ok, true);
	assert.equal(report.account, ACCOUNT_ID);
	assert.equal(calls[0].args.join(" "), "sts get-caller-identity --output json --profile ops --region il-central-1");
	const regions = Object.fromEntries(calls.map((call) => [call.args[0], call.args[call.args.indexOf("--region") + 1]]));
	assert.equal(regions.logs, REGION);
	assert.equal(regions.ecs, REGION);
	assert.equal(regions.ec2, REGION);
	assert.equal(regions.cloudfront, GLOBAL_REGION);
	assert.equal(regions.ce, GLOBAL_REGION);
	assert.equal(regions.budgets, GLOBAL_REGION);
	for (const call of calls) {
		assert.equal(call.command, "aws");
		assert.ok(call.args.includes("--output"));
		assert.ok(call.args.includes("json"));
	}
});

test("audit refuses any account but the verified production account", async () => {
	const calls = [];
	const wrong = { ...HEALTHY, "get-caller-identity": { Account: "985796087238" } }; // nosemgrep: generic.secrets.security.detected-aws-account-id.detected-aws-account-id
	await assert.rejects(() => audit({ profile: "ops" }, { execute: fakeAws(wrong, calls) }), /Refusing to audit account 985796087238/);
	assert.equal(calls.length, 1);
});

test("guardrail drift fails the audit; observability gaps and errors do not", async () => {
	const drift = structuredClone(HEALTHY);
	drift["describe-log-groups"].logGroups[1].retentionInDays = 90;
	const denied = new Error("AccessDenied");
	denied.name = "AccessDeniedException";
	drift["describe-budgets"] = denied;
	const report = await audit({ profile: "ops", skipSpend: true }, { execute: fakeAws(drift) });
	assert.equal(report.ok, false);
	const retention = report.checks.find((c) => c.id === "log-retention");
	assert.equal(retention.ok, false);
	assert.match(retention.observed, /api=90d/);
	const budgets = report.checks.find((c) => c.id === "budgets");
	assert.equal(budgets.status, "skipped");
	assert.deepEqual(Object.keys(report.spend), []);
});

test("guardrail call errors fail the audit too", async () => {
	const broken = structuredClone(HEALTHY);
	broken["describe-services"] = new Error("ThrottlingException");
	const report = await audit({ profile: "ops", skipSpend: true }, { execute: fakeAws(broken) });
	assert.equal(report.ok, false);
	assert.equal(report.checks.find((c) => c.id === "ecs-capacity").status, "error");
});

test("--skip-spend issues no Cost Explorer call at all", async () => {
	const calls = [];
	await audit({ profile: "ops", skipSpend: true }, { execute: fakeAws(HEALTHY, calls) });
	assert.equal(calls.filter((call) => call.args[0] === "ce").length, 0);
});

test("spend queries follow NextPageToken and merge groups per period", async () => {
	const calls = [];
	// fakeAws matches on substring; emulate two pages via a stateful execute.
	let pageCalls = 0;
	const execute = async (command, args) => {
		calls.push({ command, args });
		const joined = args.join(" ");
		if (joined.includes("get-cost-and-usage")) {
			pageCalls++;
			const first = pageCalls % 2 === 1;
			return {
				stdout: JSON.stringify(
					first
						? {
								NextPageToken: "next",
								ResultsByTime: [
									{
										TimePeriod: { Start: "2026-10-01", End: "2026-11-01" },
										Groups: [{ Keys: ["Amazon S3"], Metrics: { UnblendedCost: { Amount: "10", Unit: "USD" } } }],
									},
								],
							}
						: {
								ResultsByTime: [
									{
										TimePeriod: { Start: "2026-10-01", End: "2026-11-01" },
										Groups: [{ Keys: ["Amazon EC2"], Metrics: { UnblendedCost: { Amount: "5", Unit: "USD" } } }],
									},
								],
							},
				),
			};
		}
		for (const [match, response] of Object.entries(HEALTHY)) {
			if (joined.includes(match)) return { stdout: JSON.stringify(response) };
		}
		throw new Error(`unexpected aws call: ${joined}`);
	};
	const report = await audit({ profile: "ops", months: 1 }, { execute });
	const tokenCalls = calls.filter((call) => call.args.includes("--next-page-token"));
	assert.equal(tokenCalls.length, 2); // one per query (monthly + daily)
	const groups = report.spend.monthly.rows.map((row) => row.group).sort();
	assert.deepEqual(groups, ["Amazon EC2", "Amazon S3"]);
});

test("formatReport prints every spend row without truncation", () => {
	const rows = Array.from({ length: 60 }, (_, i) => ({
		start: "2026-10-01",
		group: `svc-${i}`,
		costUsd: i,
		usageAmount: null,
		usageUnit: null,
	}));
	const text = formatReport({
		generatedAt: "2026-11-09T00:00:00.000Z",
		account: ACCOUNT_ID,
		region: REGION,
		profile: "ops",
		ok: true,
		checks: [],
		spend: { monthly: { rows } },
	});
	assert.equal((text.match(/svc-/g) ?? []).length, 60);
});

test("formatReport renders guardrail, observability and spend sections", () => {
	const report = {
		generatedAt: "2026-11-09T00:00:00.000Z",
		account: ACCOUNT_ID,
		region: REGION,
		profile: "ops",
		ok: false,
		checks: [
			{ id: "router", title: "Router", ok: false, expected: "running t3.small", observed: "stopped t3.small" },
			{ id: "budgets", title: "Budgets", observed: "none configured", recommendation: "see template" },
		],
		spend: { monthly: { rows: [{ start: "2026-10-01", group: "Amazon Simple Storage Service", costUsd: 65.72, usageAmount: 660.506, usageUnit: "GB" }] } },
	};
	const text = formatReport(report);
	assert.match(text, /## Guardrails/);
	assert.match(text, /\| Router \| DRIFT \|/);
	assert.match(text, /## Observability/);
	assert.match(text, /\$65\.72/);
	assert.match(text, /660\.506 GB/);
});

test("main prints the report and propagates the ok verdict", async () => {
	const written = [];
	const ok = await main(["--skip-spend"], { execute: fakeAws(HEALTHY), write: (line) => written.push(line) });
	assert.equal(ok, true);
	assert.match(written[0], /# AWS cost-safety audit/);
	const json = [];
	const okJson = await main(["--skip-spend", "--json"], { execute: fakeAws(HEALTHY), write: (line) => json.push(line) });
	assert.equal(okJson, true);
	assert.equal(JSON.parse(json[0]).account, ACCOUNT_ID);
	const help = [];
	assert.equal(await main(["--help"], { write: (line) => help.push(line) }), true);
	assert.ok(help[0].includes(USAGE));
});

test("spendAnomalies flags October-shaped spikes and ignores noise", () => {
	const today = new Date("2026-11-09T12:00:00Z");
	const row = (start, group, costUsd) => ({ start, group, costUsd, costUnit: "USD", usageAmount: null, usageUnit: null });
	const rows = [
		// The October 2026 S3 shape: prior month-to-date cents, current tens of dollars.
		row("2026-10-01", "Amazon Simple Storage Service", 0.01),
		row("2026-10-05", "Amazon Simple Storage Service", 0.02),
		row("2026-11-01", "Amazon Simple Storage Service", 12.5),
		row("2026-11-05", "Amazon Simple Storage Service", 18.0),
		// Steady small service doubling within the noise floor: not a spike.
		row("2026-10-03", "AWS Lambda", 0.02),
		row("2026-11-03", "AWS Lambda", 0.05),
		// Stable large service well under the factor.
		row("2026-10-04", "Amazon Elastic Compute Cloud", 8.0),
		row("2026-11-04", "Amazon Elastic Compute Cloud", 9.5),
	];
	const result = spendAnomalies(rows, today);
	assert.equal(result.ok, false);
	assert.match(result.observed, /Amazon Simple Storage Service \$0\.03->\$30\.50/);
	assert.ok(!result.observed.includes("Lambda"));
	assert.ok(!result.observed.includes("Elastic Compute Cloud"));

	// Days of the prior month past today's day-of-month never enter the
	// baseline: the excluded $100 must not hide the spike, and a zero baseline
	// is itself new spend worth flagging.
	const lateRows = [
		row("2026-10-15", "Amazon Simple Storage Service", 100.0),
		row("2026-11-05", "Amazon Simple Storage Service", 30.0),
	];
	assert.equal(spendAnomalies(lateRows, today).ok, false);
	// With the late day correctly excluded the prior baseline is 0; had it been
	// counted, the $100 baseline would have suppressed the flag.
	const includedRows = [
		row("2026-10-05", "Amazon Simple Storage Service", 100.0),
		row("2026-11-05", "Amazon Simple Storage Service", 30.0),
	];
	assert.equal(spendAnomalies(includedRows, today).ok, true);

	// No rows at all is quiet, not an error.
	assert.equal(spendAnomalies([], today).ok, true);
	assert.equal(spendAnomalies([], today).observed, "no spend spike");
});

test("audit wires the spend spike comparison as a failing guardrail", async () => {
	const spike = structuredClone(HEALTHY);
	spike["get-cost-and-usage"] = {
		ResultsByTime: [
			{
				TimePeriod: { Start: new Date().toISOString().slice(0, 8) + "01", End: "" },
				Groups: [{ Keys: ["Amazon Simple Storage Service"], Metrics: { UnblendedCost: { Amount: "40", Unit: "USD" } } }],
			},
		],
	};
	const report = await audit({ profile: "ops", months: 1 }, { execute: fakeAws(spike) });
	const anomaly = report.checks.find((c) => c.id === "spend-anomaly");
	assert.ok(anomaly, "spend-anomaly check present when spend is collected");
	assert.equal(anomaly.ok, false);
	assert.equal(report.ok, false);

	const quiet = await audit({ profile: "ops", months: 1 }, { execute: fakeAws(HEALTHY) });
	const quietAnomaly = quiet.checks.find((c) => c.id === "spend-anomaly");
	assert.equal(quietAnomaly.ok, true);
	assert.equal(quiet.ok, true);

	// --skip-spend skips the anomaly check entirely: zero Cost Explorer calls.
	const skipped = await audit({ profile: "ops", skipSpend: true }, { execute: fakeAws(HEALTHY) });
	assert.equal(skipped.checks.some((c) => c.id === "spend-anomaly"), false);
});

test("formatReport renders the spend-anomaly row in the guardrail table", () => {
	const text = formatReport({
		generatedAt: "2026-11-09T00:00:00.000Z",
		account: ACCOUNT_ID,
		region: REGION,
		profile: "ops",
		ok: false,
		checks: [
			{ id: "spend-anomaly", title: "Month-to-date spend tracks the same days last month", ok: false, expected: "no spike", observed: "Amazon S3 $0.03->$30.50" },
			{ id: "budgets", title: "Budgets", observed: "none configured", recommendation: "see template" },
		],
		spend: {},
	});
	const guardrailSection = text.split("## Observability")[0];
	assert.match(guardrailSection, /Month-to-date spend tracks the same days last month \| DRIFT/);
});

test("website capacity follows its bounded scaling range and requires serving tasks", () => {
	const check = GUARD_CHECKS.find((c) => c.id === "ecs-capacity");
	const example = structuredClone(HEALTHY["describe-services"]);
	const site = example.services[0];
	for (const [desiredCount, runningCount, ok] of [[1, 1, true], [2, 2, true], [3, 3, true], [4, 4, false], [0, 0, false], [2, 1, false], [2, 3, false]]) {
		Object.assign(site, { desiredCount, runningCount });
		assert.equal(check.evaluate(example).ok, ok);
	}
	const limits = GUARD_CHECKS.find((c) => c.id === "website-scaling");
	const target = HEALTHY["describe-scalable-targets"].ScalableTargets[0];
	assert.equal(limits.evaluate({}).ok, false);
	for (const change of [{ MaxCapacity: 4 }, { MinCapacity: 0 }, { ResourceId: "other" }, { ScalableDimension: "wrong" }]) {
		assert.equal(limits.evaluate({ ScalableTargets: [{ ...target, ...change }] }).ok, false);
	}
});

test("the single CloudFront Pro plan has an absolute ceiling, even after a high prior month", () => {
	const today = new Date("2026-12-19T12:00:00Z");
	const group = "CloudFront Flat-Rate Plans";
	const row = (costUsd) => ({ start: "2026-12-02", group, costUsd });
	assert.equal(spendAnomalies([row(14.12)], today).ok, true);
	assert.equal(spendAnomalies([row(15)], today).ok, true);
	assert.equal(spendAnomalies([row(15), row(0.01), { ...row(15), start: "2026-11-02" }], today).ok, false);
	assert.equal(spendAnomalies([row(15)], today, false).ok, false);
	assert.equal(spendAnomalies([{ ...row(11), group: "Amazon CloudFront" }], today).ok, false);
	assert.equal(spendAnomalies([{ ...row(20), start: "2026-12-20" }], today).ok, true);
});

test("empty bucket logging output means disabled, other empty results fail", async () => {
	const fake = fakeAws(HEALTHY);
	const execute = (cmd, args) => ["get-bucket-logging", "describe-services"].includes(args[1]) ? { stdout: "" } : fake(cmd, args);
	const report = await audit({}, { execute });
	assert.equal(report.checks.find((c) => c.id === "assets-bucket-logging").observed, "disabled");
	assert.equal(report.checks.find((c) => c.id === "ecs-capacity").status, "error");
});

test("Actions uses the step credentials and prints only check names and statuses", async () => {
	const calls = [];
	const output = [];
	const execute = fakeAws(HEALTHY, calls);
	assert.equal(await main(["--github-actions"], { execute, write: (line) => output.push(line) }), true);
	assert.ok(calls.every(({ args }) => !args.includes("--profile")));
	assert.ok(calls.some(({ args }) => args.includes("get-cost-and-usage")));
	assert.equal(output.length, 2 + GUARD_CHECKS.length + OBSERVABILITY_CHECKS.length);
	for (const line of output.slice(1)) assert.match(line, /^- [a-z-]+ — ok$/);
});

test("public audit fails without exposing AWS output on drift, missing permissions or errors", async () => {
	for (const change of [
		{ "describe-services": { services: [] } },
		{ "describe-budgets": new Error("sensitive details") },
		{ "get-caller-identity": { Account: "sensitive" } },
		{ "get-cost-and-usage": new Error("sensitive error") },
		{ "get-cost-and-usage": { ResultsByTime: [{
			TimePeriod: { Start: new Date().toISOString().slice(0, 10) },
			Groups: [{ Keys: ["sensitive"], Metrics: { UnblendedCost: { Amount: "1234" } } }],
		}] } },
	]) {
		const output = [];
		const execute = fakeAws({ ...HEALTHY, ...change });
		assert.equal(await main(["--github-actions"], { execute, write: (line) => output.push(line) }), false);
		assert.doesNotMatch(output.join(" "), /sensitive|1234|250598594267|arn:aws|bible-on-site/);
		assert.match(output.join(" "), /drift|skipped|could not complete/);
	}
});

test("scheduled role and workflow agree on the master branch and public output mode", () => {
	const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
	const workflow = read("../.github/workflows/cost-audit.yml");
	const role = read("../docs/aws/cloudformation/cost-audit-role.yaml");
	assert.ok(workflow.includes("github.ref == 'refs/heads/master' }}"));
	assert.ok(workflow.includes("node devops/cost-audit.mjs --github-actions | tee"));
	assert.ok(workflow.includes("shell: bash"));
	assert.doesNotMatch(workflow, /--profile|cost-audit-report/);
	assert.ok(role.includes(':ref:refs/heads/master"'));
	assert.doesNotMatch(role, /StringLike/);
	assert.ok(role.includes("application-autoscaling:DescribeScalableTargets"));
	assert.ok(role.includes("s3:GetMetricsConfiguration"));
});

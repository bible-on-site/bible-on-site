import assert from "node:assert/strict";
import test from "node:test";
import { ACCOUNT, DISABLED_CACHE, ERROR_CODES, assertOriginPolicy, distributionRequest, main, originPolicyConfig, parseArgs } from "./assets-cdn.mjs";

const id = "11111111-2222-3333-4444-555555555555";
function fixture(overrides = {}, handleOperation = () => undefined) {
	const calls = [];
	return { calls, aws(args) {
		calls.push(args);
		const operation = args[1];
		if (Object.hasOwn(overrides, operation)) return overrides[operation];
		const response = handleOperation(args);
		if (response !== undefined) return response;
		if (operation === "get-caller-identity") return { Account: ACCOUNT };
		if (operation === "get-bucket-location") return { LocationConstraint: "il-central-1" };
		if (operation === "get-bucket-policy-status") return { PolicyStatus: { IsPublic: true } };
		if (operation === "get-origin-request-policy") return { OriginRequestPolicy: { OriginRequestPolicyConfig: originPolicyConfig() } };
		assert.fail(`Unexpected AWS mutation or operation: ${operation}`);
	} };
}

test("request adds only an anonymous read-only distribution with disabled caching and no DNS aliases", () => {
	const request = distributionRequest(id, "assets-2026-11-01");
	const config = request.DistributionConfig;
	assert.equal(config.CallerReference, "assets-2026-11-01");
	assert.equal(config.DefaultCacheBehavior.CachePolicyId, DISABLED_CACHE);
	assert.deepEqual(config.DefaultCacheBehavior.AllowedMethods.Items, ["GET", "HEAD", "OPTIONS"]);
	assert.equal(config.DefaultCacheBehavior.OriginRequestPolicyId, id);
	assert.equal(config.Origins.Items[0].DomainName, "bible-on-site-assets.s3.il-central-1.amazonaws.com");
	assert.equal(config.Origins.Items[0].S3OriginConfig.OriginAccessIdentity, "");
	assert.equal(config.Aliases.Quantity, 0);
	assert.equal(config.DefaultCacheBehavior.Compress, false);
	assert.equal(config.Origins.Items[0].OriginAccessControlId, undefined);
	assert.equal(config.Logging, undefined);
	assert.equal(config.ViewerCertificate.CloudFrontDefaultCertificate, true);
	assert.deepEqual(config.CustomErrorResponses.Items, ERROR_CODES.map((ErrorCode) => ({ ErrorCode, ErrorCachingMinTTL: 0 })));
	assert.equal(config.CustomErrorResponses.Quantity, 10);
});

test("custom forwarding retains every query parameter and CORS input without cookie variants", () => {
	assertOriginPolicy(originPolicyConfig());
	for (const change of [
		{ QueryStringsConfig: { QueryStringBehavior: "none" } },
		{ CookiesConfig: { CookieBehavior: "all" } },
		{ HeadersConfig: { HeaderBehavior: "allViewer" } },
		{ HeadersConfig: { HeaderBehavior: "whitelist", Headers: { Quantity: 2, Items: ["Origin", "Access-Control-Request-Method"] } } },
	]) assert.throws(() => assertOriginPolicy({ ...originPolicyConfig(), ...change }), /Origin policy/);
	assert.throws(() => assertOriginPolicy(undefined), /Origin policy/);
});

test("generation verifies identity, public bucket and policy but makes no live write", () => {
	const io = fixture();
	const printed = [];
	const request = main(["--kind", "distribution", "--policy-id", id, "--reference", "stable-reference"], { ...io, write: (text) => printed.push(text) });
	assert.deepEqual(io.calls.map((args) => args[1]), ["get-caller-identity", "get-bucket-location", "get-bucket-policy-status", "get-origin-request-policy"]);
	assert.deepEqual(JSON.parse(printed[0]), request);
	const policyIo = fixture();
	assert.deepEqual(main(["--kind", "policy", "--profile", "chosen-profile"], { ...policyIo, write: () => {} }), originPolicyConfig());
	assert.ok(policyIo.calls.every((args) => args[args.indexOf("--profile") + 1] === "chosen-profile"));
});

test("wrong account, changed bucket region, private legacy bucket or incompatible policy stops generation", () => {
	for (const override of [
		{ "get-caller-identity": { Account: "123456789012" } },
		{ "get-bucket-location": { LocationConstraint: "us-east-1" } },
		{ "get-bucket-policy-status": { PolicyStatus: { IsPublic: false } } },
		{ "get-origin-request-policy": { OriginRequestPolicy: { OriginRequestPolicyConfig: {} } } },
	]) {
		assert.throws(() => main(["--kind", "distribution", "--policy-id", id, "--reference", "stable"], { ...fixture(override), write: () => assert.fail("Unsafe request printed") }));
	}
});

test("invalid CLI and unstable creation references fail before AWS access", () => {
	for (const args of [[], ["--apply"], ["--kind"], ["--kind", "unknown"], ["--kind", "distribution"], ["--kind", "distribution", "--policy-id", "wrong", "--reference", "stable"]]) assert.throws(() => parseArgs(args));
	for (const reference of ["", "../path", "contains spaces", "a".repeat(129)]) assert.throws(() => distributionRequest(id, reference), /reference/);
	assert.equal(parseArgs(["--kind", "policy"]).kind, "policy");
	for (const policyId of [id.replace("11111111", "g1111111"), id.replace("11111111", "1111111-"), "a".repeat(100_000)]) assert.throws(() => distributionRequest(policyId, "stable"), /UUID/);
});

const liveId = "E1WMX9UV9D2726";
const liveDomain = "dpcnux643agl3.cloudfront.net";
const liveArn = "arn:aws:cloudfront::" + ACCOUNT + ":distribution/" + liveId;
const liveEtag = "E123ABCDEF";
const legacyPolicy = "73124065-4c86-4344-8292-29c890dda481";
const managedPolicy = "88a5eaf4-2fd4-4709-b370-b4c650ea3fcf";
const alternateManagedPolicy = "b689b0a8-53d0-40ab-baf2-68738e2966ac";
const originPolicyTypes = new Map([
	[id, "custom"],
	[legacyPolicy, "custom"],
	[managedPolicy, "managed"],
	[alternateManagedPolicy, "managed"],
]);
const aclId = "feedbeef-2222-4333-8444-555555555555";
const aclName = "bible-on-site-assets-pro";
const aclArn = "arn:aws:wafv2:us-east-1:" + ACCOUNT + ":global/webacl/" + aclName + "/" + aclId;
const managedPolicyConfig = {
	Name: "Managed-CORS-S3Origin",
	HeadersConfig: {
		HeaderBehavior: "whitelist",
		Headers: { Quantity: 3, Items: ["Origin", "Access-Control-Request-Headers", "Access-Control-Request-Method"] },
	},
	CookiesConfig: { CookieBehavior: "none" },
	QueryStringsConfig: { QueryStringBehavior: "none" },
};

function awsOption(args, name) {
	const index = args.indexOf(name);
	assert.ok(index !== -1, "Expected AWS option " + name);
	return args[index + 1];
}

function rejectSubscription(message) {
	const error = new Error(message);
	error.name = "ValidationException";
	throw error;
}

function pricingFixture({
	policy = legacyPolicy,
	webAclId = "",
	status = "Deployed",
	cacheBehaviors = [],
	acl = {},
	managed = managedPolicyConfig,
} = {}) {
	const config = {
		...distributionRequest(policy, "existing-asset-distribution").DistributionConfig,
		CacheBehaviors: { Quantity: cacheBehaviors.length, Items: cacheBehaviors },
		WebACLId: webAclId,
		Logging: { Enabled: false, IncludeCookies: false, Bucket: "", Prefix: "" },
	};
	const webAcl = {
		Name: aclName,
		Id: aclId,
		ARN: aclArn,
		DefaultAction: { Allow: {} },
		Rules: [],
		Capacity: 0,
		ManagedByFirewallManager: false,
		RetrofittedByFirewallManager: false,
		VisibilityConfig: {
			SampledRequestsEnabled: false,
			CloudWatchMetricsEnabled: true,
			MetricName: aclName,
		},
		...acl,
	};
	const io = fixture({}, (args) => {
		if (args[1] === "get-distribution") {
			assert.equal(awsOption(args, "--id"), liveId);
			return {
				ETag: liveEtag,
				Distribution: { Id: liveId, ARN: liveArn, DomainName: liveDomain, Status: status, DistributionConfig: config },
			};
		}
		if (args[1] === "get-origin-request-policy") {
			const requestedPolicy = awsOption(args, "--id");
			assert.ok([legacyPolicy, managedPolicy].includes(requestedPolicy));
			return { OriginRequestPolicy: {
				Id: requestedPolicy,
				OriginRequestPolicyConfig: requestedPolicy === managedPolicy ? managed : originPolicyConfig(),
			} };
		}
		if (args[1] === "get-web-acl") {
			assert.equal(awsOption(args, "--scope"), "CLOUDFRONT");
			assert.equal(awsOption(args, "--name"), aclName);
			assert.equal(awsOption(args, "--id"), aclId);
			assert.equal(awsOption(args, "--region"), "us-east-1");
			return { WebACL: webAcl };
		}
		if (args[1] === "create-subscription") {
			assert.equal(awsOption(args, "--region"), "us-east-1");
			const { planFamily, planTier, resourceArns, approvalMode } = JSON.parse(awsOption(args, "--cli-input-json"));
			if (planFamily !== "CloudFront" || resourceArns?.length !== 2 ||
				!resourceArns.includes(liveArn) || !resourceArns.includes(webAcl.ARN)) {
				rejectSubscription("CloudFront requires a distribution and a web ACL");
			}
			if (status !== "Deployed" || config.WebACLId !== webAcl.ARN) {
				rejectSubscription("The deployed distribution must have the specified WAF web ACL");
			}
			const behaviors = [config.DefaultCacheBehavior, ...config.CacheBehaviors.Items];
			if (["FREE", "PRO"].includes(planTier)) {
				for (const { OriginRequestPolicyId } of behaviors) {
					if (!OriginRequestPolicyId) continue;
					const type = originPolicyTypes.get(OriginRequestPolicyId);
					assert.ok(type, "Missing policy type in AWS test fixture");
					if (type === "custom") {
						rejectSubscription("The following resources are not eligible for this subscription tier: " + liveArn + ".");
					}
				}
			}
			return { subscription: {
				planFamily,
				planTier,
				resourceArns,
				status: approvalMode === "MANUAL" && planTier !== "FREE" ? "PENDING_APPROVAL" : "ACTIVE",
			} };
		}
	});
	return { ...io, config };
}

function submitMockSubscription(io, payload) {
	return io.aws(["pricing-plan-manager", "create-subscription", "--cli-input-json", JSON.stringify(payload), "--region", "us-east-1"]);
}

const subscriptionPayload = {
	planFamily: "CloudFront",
	planTier: "PRO",
	resourceArns: [liveArn, aclArn],
	approvalMode: "MANUAL",
};

test("AWS pricing mock rejects custom origin request policies on Pro and permits them on higher tiers", () => {
	const customDefault = pricingFixture({ webAclId: aclArn });
	const customBehavior = pricingFixture({
		policy: managedPolicy,
		webAclId: aclArn,
		cacheBehaviors: [{ PathPattern: "/articles/*", OriginRequestPolicyId: legacyPolicy }],
	});
	for (const io of [customDefault, customBehavior]) {
		assert.throws(() => submitMockSubscription(io, subscriptionPayload), {
			name: "ValidationException",
			message: /not eligible for this subscription tier/i,
		});
	}
	for (const planTier of ["BUSINESS", "PREMIUM"]) {
		const io = pricingFixture({ webAclId: aclArn });
		const created = submitMockSubscription(io, { ...subscriptionPayload, planTier });
		assert.equal(created.subscription.status, "PENDING_APPROVAL");
	}
	const managed = pricingFixture({ policy: alternateManagedPolicy, webAclId: aclArn });
	assert.equal(submitMockSubscription(managed, subscriptionPayload).subscription.status, "PENDING_APPROVAL");
});

test("AWS pricing mock requires the web ACL from the deployed distribution", () => {
	for (const io of [
		pricingFixture({ policy: managedPolicy }),
		pricingFixture({ policy: managedPolicy, webAclId: aclArn, status: "InProgress" }),
	]) {
		assert.throws(() => submitMockSubscription(io, subscriptionPayload), {
			name: "ValidationException",
			message: /deployed distribution/i,
		});
	}
	const ready = pricingFixture({ policy: managedPolicy, webAclId: aclArn });
	assert.throws(() => submitMockSubscription(ready, { ...subscriptionPayload, resourceArns: [liveArn] }), {
		name: "ValidationException",
		message: /requires a distribution and a web ACL/i,
	});
});

test("Pro migration generates only the expected distribution settings change", () => {
	const io = pricingFixture();
	const printed = [];
	const before = structuredClone(io.config);
	const expected = structuredClone(io.config);
	expected.DefaultCacheBehavior.OriginRequestPolicyId = managedPolicy;
	expected.WebACLId = aclArn;
	const request = main(["--kind", "pro-migration", "--web-acl-arn", aclArn], {
		...io,
		write: (line) => printed.push(line),
	});
	assert.deepEqual(request, { Id: liveId, IfMatch: liveEtag, DistributionConfig: expected });
	assert.deepEqual(JSON.parse(printed[0]), request);
	assert.deepEqual(io.config, before);
	assert.deepEqual(io.calls.map((args) => args[1]).sort(), [
		"get-bucket-location", "get-bucket-policy-status", "get-caller-identity",
		"get-distribution", "get-origin-request-policy", "get-web-acl",
	]);
});

test("Pro subscription requires a deployed managed policy and exact web ACL", () => {
	for (const io of [
		pricingFixture({ webAclId: aclArn }),
		pricingFixture({ policy: managedPolicy }),
		pricingFixture({ policy: managedPolicy, webAclId: aclArn, status: "InProgress" }),
	]) {
		assert.throws(() => main(["--kind", "pro-subscription", "--web-acl-arn", aclArn], {
			...io,
			write: () => assert.fail("Unsafe Pro subscription request printed"),
		}), /policy|web acl|deployed/i);
	}
	const io = pricingFixture({ policy: managedPolicy, webAclId: aclArn });
	const request = main(["--kind", "pro-subscription", "--web-acl-arn", aclArn], { ...io, write: () => {} });
	assert.deepEqual(request, subscriptionPayload);
	assert.ok(io.calls.every((args) => args[0] !== "pricing-plan-manager"));
	assert.deepEqual(submitMockSubscription(io, request).subscription, {
		planFamily: "CloudFront",
		planTier: "PRO",
		resourceArns: [liveArn, aclArn],
		status: "PENDING_APPROVAL",
	});
});

test("Pro migration rejects unexpected WAF, managed policy, or origin state", () => {
	for (const io of [
		pricingFixture({ webAclId: aclArn.replace(aclId, id) }),
		pricingFixture({ acl: { DefaultAction: { Block: {} } } }),
		pricingFixture({ acl: { Rules: [{ Name: "blocking-rule" }] } }),
		pricingFixture({ managed: { ...managedPolicyConfig, QueryStringsConfig: { QueryStringBehavior: "all" } } }),
		pricingFixture({ policy: id }),
	]) {
		assert.throws(() => main(["--kind", "pro-migration", "--web-acl-arn", aclArn], {
			...io,
			write: () => assert.fail("Unsafe migration request printed"),
		}), /policy|web acl|rule|default action/i);
	}
});

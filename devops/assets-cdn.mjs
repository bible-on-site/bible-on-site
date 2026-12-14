#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Public account identifier for the wrong-account safety check, not a credential.
export const ACCOUNT = "250598594267"; // nosemgrep: generic.secrets.security.detected-aws-account-id.detected-aws-account-id
export const BUCKET = "bible-on-site-assets";
export const REGION = "il-central-1";
export const DISABLED_CACHE = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad";
export const ASSET_DISTRIBUTION = "E1WMX9UV9D2726";
export const ASSET_DOMAIN = "dpcnux643agl3.cloudfront.net";
export const LEGACY_ASSET_ORIGIN_POLICY = "73124065-4c86-4344-8292-29c890dda481";
export const MANAGED_S3_CORS = "88a5eaf4-2fd4-4709-b370-b4c650ea3fcf";
export const ASSET_WEB_ACL_NAME = "bible-on-site-assets-pro";
export const ERROR_CODES = [400, 403, 404, 405, 414, 500, 501, 502, 503, 504];
const CORS_HEADERS = ["Origin", "Access-Control-Request-Method", "Access-Control-Request-Headers"];
const ASSET_DISTRIBUTION_ARN = "arn:aws:cloudfront::" + ACCOUNT + ":distribution/" + ASSET_DISTRIBUTION;
const ASSET_ACL_PREFIX = "arn:aws:wafv2:us-east-1:" + ACCOUNT + ":global/webacl/" + ASSET_WEB_ACL_NAME + "/";
const PRO_REQUESTS = ["pro-migration", "pro-subscription"];

export function originPolicyConfig() {
	return {
		Name: "bible-on-site-assets-readonly-v1",
		Comment: "Public asset delivery: forward CORS and all queries, no cookies, no edge caching",
		HeadersConfig: { HeaderBehavior: "whitelist", Headers: { Quantity: 3, Items: CORS_HEADERS } },
		CookiesConfig: { CookieBehavior: "none" },
		QueryStringsConfig: { QueryStringBehavior: "all" },
	};
}

export function assertOriginPolicy(config, queries = "all") {
	const headers = config?.HeadersConfig;
	const actual = (headers?.Headers?.Items ?? []).map((name) => name.toLowerCase()).sort();
	const expected = CORS_HEADERS.map((name) => name.toLowerCase()).sort();
	if (headers?.HeaderBehavior !== "whitelist" || headers.Headers?.Quantity !== 3 || actual.join() !== expected.join() || config?.CookiesConfig?.CookieBehavior !== "none" || config?.QueryStringsConfig?.QueryStringBehavior !== queries) {
		throw new Error("Origin policy must forward exactly the three CORS headers, with cookies=none and queries=" + queries);
	}
}

function webAclId(arn) {
	const id = arn?.startsWith(ASSET_ACL_PREFIX) ? arn.slice(ASSET_ACL_PREFIX.length) : "";
	if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
		throw new Error("--web-acl-arn must identify the dedicated CloudFront asset ACL in this account");
	}
	return id;
}

function assertProMigrationState(distribution, aclArn) {
	const config = distribution?.DistributionConfig;
	const origin = config?.Origins?.Items?.[0];
	const behavior = config?.DefaultCacheBehavior;
	if (distribution?.Id !== ASSET_DISTRIBUTION || distribution.ARN !== ASSET_DISTRIBUTION_ARN || distribution.DomainName !== ASSET_DOMAIN || distribution.Status !== "Deployed" || !config?.Enabled) {
		throw new Error("Expected the enabled and deployed production asset distribution");
	}
	if (config.Aliases?.Quantity !== 0 || config.CacheBehaviors?.Quantity !== 0 || config.Origins?.Quantity !== 1 || origin?.DomainName !== [BUCKET, "s3", REGION, "amazonaws.com"].join(".") || behavior?.TargetOriginId !== origin.Id) {
		throw new Error("The asset distribution's origin, aliases or cache behaviors have changed");
	}
	const methods = behavior.AllowedMethods?.Items ?? [];
	if (behavior.CachePolicyId !== DISABLED_CACHE || methods.length !== 3 || !["GET", "HEAD", "OPTIONS"].every((method) => methods.includes(method)) || ![LEGACY_ASSET_ORIGIN_POLICY, MANAGED_S3_CORS].includes(behavior.OriginRequestPolicyId)) {
		throw new Error("The asset distribution's caching, methods or forwarding policy have changed");
	}
	if (config.WebACLId && config.WebACLId !== aclArn) throw new Error("Refusing to replace an existing asset WAF web ACL");
	return config;
}

function proRequest(options, read) {
	const aclArn = options["web-acl-arn"];
	const current = read("cloudfront", "get-distribution", "--id", ASSET_DISTRIBUTION);
	const config = assertProMigrationState(current.Distribution, aclArn);
	const managed = read("cloudfront", "get-origin-request-policy", "--id", MANAGED_S3_CORS).OriginRequestPolicy?.OriginRequestPolicyConfig;
	assertOriginPolicy(managed, "none");
	const acl = read("wafv2", "get-web-acl", "--scope", "CLOUDFRONT", "--name", ASSET_WEB_ACL_NAME, "--id", webAclId(aclArn)).WebACL;
	if (acl?.ARN !== aclArn || !acl.DefaultAction?.Allow || acl.DefaultAction.Allow.CustomRequestHandling || !Array.isArray(acl.Rules) || acl.Rules.length !== 0) {
		throw new Error("The dedicated asset WAF web ACL must allow by default with zero rules or injected headers");
	}
	if (options.kind === "pro-subscription") {
		if (config.DefaultCacheBehavior.OriginRequestPolicyId !== MANAGED_S3_CORS || config.WebACLId !== aclArn) {
			throw new Error("The managed forwarding policy and dedicated ACL must be deployed before preparing Pro enrollment");
		}
		return { planFamily: "CloudFront", planTier: "PRO", resourceArns: [ASSET_DISTRIBUTION_ARN, aclArn], approvalMode: "MANUAL" };
	}
	if (!current.ETag) throw new Error("A current CloudFront ETag is required");
	return {
		Id: ASSET_DISTRIBUTION,
		IfMatch: current.ETag,
		DistributionConfig: {
			...config,
			DefaultCacheBehavior: { ...config.DefaultCacheBehavior, OriginRequestPolicyId: MANAGED_S3_CORS },
			WebACLId: aclArn,
		},
	};
}

/** CLI request only: no existing bucket, IAM, DNS, router or ECS resource changes. */
export function distributionRequest(policyId, reference) {
	const groups = typeof policyId === "string" && policyId.length === 36 ? policyId.toLowerCase().split("-") : [];
	const lengths = [8, 4, 4, 4, 12];
	if (groups.length !== 5 || groups.some((group, index) => group.length !== lengths[index] || [...group].some((character) => !"0123456789abcdef".includes(character)))) throw new Error("--policy-id must be a CloudFront policy UUID");
	if (!/^[a-zA-Z0-9_-]{1,128}$/.test(reference ?? "")) throw new Error("--reference is required and must be a stable alphanumeric creation reference");
	return {
		DistributionConfig: {
			CallerReference: reference,
			Comment: "bible-on-site additive public asset delivery; caching disabled",
			Enabled: true,
			Aliases: { Quantity: 0 },
			Origins: { Quantity: 1, Items: [{ Id: "public-assets-s3", DomainName: `${BUCKET}.s3.${REGION}.amazonaws.com`, S3OriginConfig: { OriginAccessIdentity: "" } }] },
			DefaultCacheBehavior: {
				TargetOriginId: "public-assets-s3",
				ViewerProtocolPolicy: "redirect-to-https",
				AllowedMethods: { Quantity: 3, Items: ["GET", "HEAD", "OPTIONS"], CachedMethods: { Quantity: 2, Items: ["GET", "HEAD"] } },
				CachePolicyId: DISABLED_CACHE,
				OriginRequestPolicyId: policyId,
				Compress: false,
			},
			ViewerCertificate: { CloudFrontDefaultCertificate: true },
			CustomErrorResponses: { Quantity: ERROR_CODES.length, Items: ERROR_CODES.map((ErrorCode) => ({ ErrorCode, ErrorCachingMinTTL: 0 })) },
			PriceClass: "PriceClass_All",
			HttpVersion: "http2",
			IsIPV6Enabled: true,
		},
		Tags: { Items: [{ Key: "Project", Value: "bible-on-site" }, { Key: "Purpose", Value: "additive-assets-no-cache" }] },
	};
}

export function parseArgs(args) {
	const values = { profile: `AdministratorAccess-${ACCOUNT}` };
	for (let i = 0; i < args.length; i++) {
		const flag = args[i];
		if (!["--kind", "--policy-id", "--reference", "--profile", "--web-acl-arn"].includes(flag) || !args[i + 1] || args[i + 1].startsWith("--")) throw new Error(`Unknown or incomplete argument: ${flag}`);
		values[flag.slice(2)] = args[++i];
	}
	if (!["policy", "distribution", ...PRO_REQUESTS].includes(values.kind)) throw new Error("Use --kind policy, distribution, pro-migration, or pro-subscription");
	if (values.kind === "distribution") distributionRequest(values["policy-id"], values.reference);
	if (PRO_REQUESTS.includes(values.kind)) webAclId(values["web-acl-arn"]);
	return values;
}

/** Generate a reviewed request after read-only identity/bucket/policy preflight. */
export function main(args = process.argv.slice(2), { aws = (argv) => JSON.parse(execFileSync("aws", argv, { encoding: "utf8" })), write = console.log } = {}) {
	const options = parseArgs(args);
	const read = (service, operation, ...rest) => aws([service, operation, ...rest, "--profile", options.profile, "--region", service === "wafv2" ? "us-east-1" : REGION, "--output", "json", "--no-cli-pager"]);
	if (read("sts", "get-caller-identity").Account !== ACCOUNT) throw new Error(`Refusing another AWS account; expected ${ACCOUNT}`);
	if (read("s3api", "get-bucket-location", "--bucket", BUCKET).LocationConstraint !== REGION) throw new Error("Assets bucket is not in the expected Israel region");
	if (read("s3api", "get-bucket-policy-status", "--bucket", BUCKET).PolicyStatus?.IsPublic !== true) throw new Error("Legacy assets are no longer public; do not change their policy to make this plan work");
	let request = originPolicyConfig();
	if (options.kind === "distribution") {
		const policy = read("cloudfront", "get-origin-request-policy", "--id", options["policy-id"]);
		assertOriginPolicy(policy.OriginRequestPolicy?.OriginRequestPolicyConfig);
		request = distributionRequest(options["policy-id"], options.reference);
	}
	if (PRO_REQUESTS.includes(options.kind)) request = proRequest(options, read);
	write(JSON.stringify(request, null, 2));
	return request;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}

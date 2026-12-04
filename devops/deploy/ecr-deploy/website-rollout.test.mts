import assert from "node:assert/strict";
import { test } from "node:test";
import {
	acknowledgeWebsiteIsr,
	requestDeploymentToken,
	websiteOrigin,
} from "../../github/release/acknowledge-website-isr.mjs";
import { waitForWebsiteRollout } from "./website-rollout.mts";

const version = "0.2.900";
const noWait = async () => {};

test("manual rollout waits for the requested version and a single completed deployment", async () => {
	const service = {
		status: "ACTIVE",
		desiredCount: 1,
		runningCount: 1,
		pendingCount: 0,
		deployments: [{ status: "PRIMARY", rolloutState: "COMPLETED" }],
	};
	let awsCalls = 0;
	let publicCalls = 0;
	await waitForWebsiteRollout(
		version,
		async () => {
			awsCalls++;
			if (awsCalls === 1) {
				return {
					...service,
					runningCount: 2,
					deployments: [
						{ status: "PRIMARY", rolloutState: "IN_PROGRESS" },
						{ status: "ACTIVE", rolloutState: "COMPLETED" },
					],
				};
			}
			return service;
		},
		{
			attempts: 3,
			wait: noWait,
			fetchPage: async (url, options) => {
				assert.equal(
					String(url),
					`${websiteOrigin}/api/recitation?deployment=${version}`,
				);
				assert.deepEqual(options?.headers, { "Cache-Control": "no-cache" });
				const observed = ++publicCalls === 1 ? "0.2.899" : version;
				return new Response(null, {
					headers: { "X-Website-Version": observed },
				});
			},
		},
	);
	assert.equal(publicCalls, 3);
	assert.equal(awsCalls, 2);
});

test("an unverified manual rollout fails before the queue acknowledgment", async () => {
	await assert.rejects(
		waitForWebsiteRollout(version, async () => undefined, {
			attempts: 1,
			wait: noWait,
			fetchPage: async () => new Response(null, { status: 503 }),
		}),
		/did not reach a verified ECS rollout/,
	);
});

test("CI retries issuer availability and keeps the deployment audience", async () => {
	const url = "https://fixture.example/oidc?api-version=2";
	let attempts = 0;
	const token = await requestDeploymentToken(url, "request-fixture", {
		wait: noWait,
		fetchPage: async (requestUrl: URL, options: RequestInit) => {
			assert.equal(
				requestUrl.searchParams.get("audience"),
				"bible-on-site-website-isr-deployment",
			);
			assert.deepEqual(options.headers, {
				Authorization: "Bearer request-fixture",
			});
			if (++attempts === 1) return new Response(null, { status: 503 });
			return Response.json({ value: "token-fixture" });
		},
	});
	assert.equal(token, "token-fixture");
	assert.equal(attempts, 2);
});

test("acknowledgment retries a previous-version response and issuer outage without using a query credential", async () => {
	const headers = { "x-revalidate-secret": "operator-fixture" };
	const statuses = [409, 503, 204];
	let attempts = 0;
	await acknowledgeWebsiteIsr(version, headers, {
		wait: noWait,
		fetchPage: async (url: URL, options: RequestInit) => {
			assert.equal(
				String(url),
				`${websiteOrigin}/api/revalidate/deployment?version=${version}`,
			);
			assert.deepEqual(options.headers, headers);
			assert.equal(options.method, "POST");
			return new Response(null, { status: statuses[attempts++] });
		},
	});
	assert.equal(attempts, 3);
});

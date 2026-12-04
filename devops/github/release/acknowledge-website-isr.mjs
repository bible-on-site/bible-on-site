import { setTimeout as pause } from "node:timers/promises";
import { pathToFileURL } from "node:url";

export const websiteOrigin = "https://xn--febl3a.co.il";
const RETRYABLE_HTTP = new Set([429, 500, 502, 503, 504]);

async function requestWithRetry(
	url,
	init,
	context,
	{ attempts, timeout, retryable = RETRYABLE_HTTP, expected, fetchPage, wait },
) {
	let status;
	for (let attempt = 1; attempt <= attempts; attempt++) {
		const response = await fetchPage(url, {
			...init,
			redirect: "error",
			signal: AbortSignal.timeout(timeout),
		}).catch(() => undefined);
		status = response?.status;
		if (status === expected) return response;
		await response?.body?.cancel().catch(() => {});
		if (status && !retryable.has(status)) break;
		if (attempt < attempts) await wait(5_000);
	}
	throw new Error(
		`${context} failed (${status ? `HTTP ${status}` : "connection failure"})`,
	);
}

export async function acknowledgeWebsiteIsr(
	version,
	headers,
	{ fetchPage = fetch, wait = pause } = {},
) {
	const deployment = new URL("/api/revalidate/deployment", websiteOrigin);
	deployment.searchParams.set("version", version);
	await requestWithRetry(
		deployment,
		{ method: "POST", headers },
		"Website ISR acknowledgment",
		{
			attempts: 5,
			timeout: 15_000,
			expected: 204,
			retryable: new Set([404, 409, ...RETRYABLE_HTTP]),
			fetchPage,
			wait,
		},
	);
	console.log(
		`Acknowledged the ISR queue through website ${version}'s snapshot`,
	);
}

export async function requestDeploymentToken(
	tokenUrl,
	tokenRequest,
	{ fetchPage = fetch, wait = pause } = {},
) {
	const oidc = new URL(tokenUrl);
	oidc.searchParams.set("audience", "bible-on-site-website-isr-deployment");
	const response = await requestWithRetry(
		oidc,
		{ headers: { Authorization: `Bearer ${tokenRequest}` } },
		"GitHub OIDC token request",
		{ attempts: 3, timeout: 10_000, expected: 200, fetchPage, wait },
	);
	const { value: token } = await response.json();
	if (typeof token !== "string" || !token)
		throw new Error("Missing OIDC token");
	return token;
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(process.argv[1]).href
) {
	const version = process.env.MODULE_VERSION;
	const tokenUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
	const tokenRequest = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
	if (!version || !tokenUrl || !tokenRequest) {
		throw new Error(
			"The deployed version and GitHub OIDC environment are required",
		);
	}
	const token = await requestDeploymentToken(tokenUrl, tokenRequest);
	await acknowledgeWebsiteIsr(version, { Authorization: `Bearer ${token}` });
}

import { setTimeout as pause } from "node:timers/promises";

const deployment = new URL(
	"https://xn--febl3a.co.il/api/revalidate/deployment",
);
const version = process.env.MODULE_VERSION;
const tokenUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
const tokenRequest = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
if (!version || !tokenUrl || !tokenRequest) {
	throw new Error(
		"The deployed version and GitHub OIDC environment are required",
	);
}
deployment.searchParams.set("version", version);

const oidc = new URL(tokenUrl);
oidc.searchParams.set("audience", "bible-on-site-website-isr-deployment");
const tokenResponse = await fetch(oidc, {
	headers: { Authorization: `Bearer ${tokenRequest}` },
	redirect: "error",
	signal: AbortSignal.timeout(10_000),
});
if (!tokenResponse.ok) {
	throw new Error(
		`GitHub OIDC token request returned HTTP ${tokenResponse.status}`,
	);
}
const { value: token } = await tokenResponse.json();
if (typeof token !== "string" || !token) throw new Error("Missing OIDC token");

let status;
for (let attempt = 0; attempt < 5; attempt++) {
	const response = await fetch(deployment, {
		method: "POST",
		headers: { Authorization: `Bearer ${token}` },
		redirect: "error",
		signal: AbortSignal.timeout(15_000),
	}).catch(() => undefined);
	status = response?.status;
	await response?.body?.cancel();
	if (status === 204) {
		console.log(
			`Acknowledged the ISR queue through website ${version}'s snapshot`,
		);
		break;
	}
	if (status && status < 500 && ![404, 409, 429].includes(status)) break;
	if (attempt < 4) await pause(5_000);
}
if (status !== 204) {
	throw new Error(
		`Website ISR acknowledgment failed (${status ? `HTTP ${status}` : "connection failure"})`,
	);
}

/** @jest-environment node */

import { createRemoteJWKSet, customFetch, jwtVerify } from "jose";
import { after } from "next/server";
import { POST } from "@/app/api/revalidate/deployment/route";
import { acknowledgeRevalidationThrough } from "@/lib/revalidate/queue";
import { submitIndexNow } from "@/lib/seo/indexnow";
import packageJson from "../../../../package.json";

jest.mock("jose", () => ({
	createRemoteJWKSet: jest.fn(() => jest.fn()),
	customFetch: Symbol("customFetch"),
	jwtVerify: jest.fn(),
}));
jest.mock("@/lib/revalidate/queue", () => ({
	acknowledgeRevalidationThrough: jest.fn(),
}));
jest.mock("@/lib/seo/indexnow", () => ({
	...jest.requireActual("@/lib/seo/indexnow"),
	submitIndexNow: jest.fn(),
}));
jest.mock("next/server", () => ({ after: jest.fn() }));

const { [customFetch]: keyTransport } =
	jest.mocked(createRemoteJWKSet).mock.calls[0]?.[1] ?? {};

const githubKeyUrl =
	"https://token.actions.githubusercontent.com/.well-known/jwks";

function fetchIssuerKeys() {
	if (!keyTransport) throw new Error("Missing issuer transport");
	return keyTransport(githubKeyUrl, {
		method: "GET",
		headers: new Headers(),
		redirect: "manual",
		signal: new AbortController().signal,
	});
}

const releaseClaims = {
	repository_id: "810119373",
	ref: "refs/heads/master",
	workflow_ref:
		"bible-on-site/bible-on-site/.github/workflows/cd-aws.yml@refs/heads/master",
	event_name: "repository_dispatch",
};

function deploymentRequest(version = packageJson.version, authorized = true) {
	return new Request(
		`https://xn--febl3a.co.il/api/revalidate/deployment?version=${version}&checkpoint=2099-01-01`,
		{
			method: "POST",
			headers: authorized ? { authorization: "Bearer test-token" } : {},
		},
	);
}

describe("website deployment acknowledgment", () => {
	const configuredCheckpoint = process.env.WEBSITE_ISR_CHECKPOINT;
	const configuredSecret = process.env.REVALIDATE_SECRET;

	beforeEach(() => {
		process.env.WEBSITE_ISR_CHECKPOINT = "2026-12-04T13:00:00.123456Z";
		jest.mocked(jwtVerify).mockResolvedValue({
			payload: releaseClaims,
			protectedHeader: { alg: "RS256" },
		});
		jest.mocked(acknowledgeRevalidationThrough).mockResolvedValue([]);
	});

	afterEach(() => {
		if (configuredCheckpoint === undefined) {
			delete process.env.WEBSITE_ISR_CHECKPOINT;
		} else {
			process.env.WEBSITE_ISR_CHECKPOINT = configuredCheckpoint;
		}
		if (configuredSecret === undefined) delete process.env.REVALIDATE_SECRET;
		else process.env.REVALIDATE_SECRET = configuredSecret;
		jest.restoreAllMocks();
	});

	it("acknowledges using the packaged database checkpoint", async () => {
		expect((await POST(deploymentRequest())).status).toBe(204);
		expect(jwtVerify).toHaveBeenCalledWith("test-token", expect.any(Function), {
			algorithms: ["RS256"],
			audience: "bible-on-site-website-isr-deployment",
			issuer: "https://token.actions.githubusercontent.com",
			requiredClaims: ["exp"],
			subject: "repo:bible-on-site/bible-on-site:ref:refs/heads/master",
		});
		expect(acknowledgeRevalidationThrough).toHaveBeenCalledWith(
			"2026-12-04 13:00:00.123456",
		);
		expect(after).not.toHaveBeenCalled();
	});

	it("notifies IndexNow for edits covered by the verified deployment", async () => {
		jest.mocked(acknowledgeRevalidationThrough).mockResolvedValue(["/929/1/5"]);
		expect((await POST(deploymentRequest())).status).toBe(204);
		expect(submitIndexNow).not.toHaveBeenCalled();
		const notify = jest.mocked(after).mock.calls[0]?.[0];
		if (typeof notify !== "function") throw new Error("Missing callback");
		await notify();
		expect(submitIndexNow).toHaveBeenCalledWith([
			"/929/1/5",
			"/929/1",
			"/sitemap.xml",
		]);
	});

	it("requires a credential and a verified token", async () => {
		expect((await POST(deploymentRequest(undefined, false))).status).toBe(401);
		expect(jwtVerify).not.toHaveBeenCalled();
		jest.mocked(jwtVerify).mockRejectedValue(new Error("Invalid JWT"));
		expect((await POST(deploymentRequest())).status).toBe(401);
		expect(acknowledgeRevalidationThrough).not.toHaveBeenCalled();
	});

	it("accepts the existing deployment operator credential only in its header", async () => {
		process.env.REVALIDATE_SECRET = "deployment-fixture";
		const request = deploymentRequest(undefined, false);
		request.headers.set("x-revalidate-secret", "incorrect-fixture");
		expect((await POST(request)).status).toBe(401);
		expect(acknowledgeRevalidationThrough).not.toHaveBeenCalled();

		request.headers.set("x-revalidate-secret", "deployment-fixture");
		expect((await POST(request)).status).toBe(204);
		expect(jwtVerify).not.toHaveBeenCalled();
		expect(acknowledgeRevalidationThrough).toHaveBeenCalledWith(
			"2026-12-04 13:00:00.123456",
		);
	});

	it("rejects an explicit empty operator header without falling through to OIDC", async () => {
		process.env.REVALIDATE_SECRET = "deployment-fixture";
		const request = deploymentRequest();
		request.headers.set("x-revalidate-secret", "");
		expect((await POST(request)).status).toBe(401);
		expect(jwtVerify).not.toHaveBeenCalled();
		expect(acknowledgeRevalidationThrough).not.toHaveBeenCalled();
	});

	it("rejects an operator header when the serving task has no configured secret", async () => {
		delete process.env.REVALIDATE_SECRET;
		const request = deploymentRequest();
		request.headers.set("x-revalidate-secret", "deployment-fixture");

		expect((await POST(request)).status).toBe(401);
		expect(jwtVerify).not.toHaveBeenCalled();
		expect(acknowledgeRevalidationThrough).not.toHaveBeenCalled();
	});

	it("passes a successful key-service response to the verifier", async () => {
		const response = Response.json({ keys: [] });
		const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValue(response);
		jest.mocked(jwtVerify).mockImplementationOnce(async () => {
			expect(await fetchIssuerKeys()).toBe(response);
			return { payload: releaseClaims, protectedHeader: { alg: "RS256" } };
		});

		expect((await POST(deploymentRequest())).status).toBe(204);
		expect(fetch).toHaveBeenCalledWith(
			githubKeyUrl,
			expect.objectContaining({ method: "GET" }),
		);
		expect(acknowledgeRevalidationThrough).toHaveBeenCalledTimes(1);
	});

	it.each(["HTTP error", "network error"])(
		"treats an issuer key-service %s as a retryable deployment failure",
		async (failure) => {
			const fetch = jest.spyOn(globalThis, "fetch");
			if (failure === "HTTP error") {
				fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
			} else {
				fetch.mockRejectedValueOnce(new TypeError("Issuer connection reset"));
			}
			jest.spyOn(console, "error").mockImplementation(() => {});
			jest.mocked(jwtVerify).mockImplementationOnce(async () => {
				await fetchIssuerKeys();
				throw new Error("Fixture key service should fail");
			});

			expect((await POST(deploymentRequest())).status).toBe(503);
			expect(acknowledgeRevalidationThrough).not.toHaveBeenCalled();
		},
	);

	it.each([
		{ repository_id: "111" },
		{ ref: "refs/heads/test" },
		{
			workflow_ref:
				"bible-on-site/bible-on-site/.github/workflows/ci.yml@refs/heads/master",
		},
		{ event_name: "pull_request" },
	])("rejects tokens scoped outside CD (%o)", async (unexpectedClaims) => {
		jest.mocked(jwtVerify).mockResolvedValue({
			payload: { ...releaseClaims, ...unexpectedClaims },
			protectedHeader: { alg: "RS256" },
		});
		expect((await POST(deploymentRequest())).status).toBe(401);
		expect(acknowledgeRevalidationThrough).not.toHaveBeenCalled();
	});

	it("keeps pending edits when a different deployment answers", async () => {
		expect((await POST(deploymentRequest("0.0.0"))).status).toBe(409);
		expect(acknowledgeRevalidationThrough).not.toHaveBeenCalled();
	});

	it("keeps pending edits when the image has no checkpoint", async () => {
		delete process.env.WEBSITE_ISR_CHECKPOINT;
		const consoleError = jest
			.spyOn(console, "error")
			.mockImplementation(() => {});
		try {
			expect((await POST(deploymentRequest())).status).toBe(503);
			expect(acknowledgeRevalidationThrough).not.toHaveBeenCalled();
		} finally {
			consoleError.mockRestore();
		}
	});
});

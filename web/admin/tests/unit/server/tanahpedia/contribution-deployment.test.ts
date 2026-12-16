import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/tanahpedia/contribution-article-import.server", () => ({
	importLegacyArticleLinkProposals: vi
		.fn()
		.mockResolvedValue({ articles: 0, prIds: [] }),
}));

const mocks = vi.hoisted(() => ({
	verify: vi.fn(),
	migrate: vi.fn(),
	agents: vi.fn(),
	work: vi.fn(),
	notify: vi.fn(),
}));
vi.mock("~/server/tanahpedia/contribution-agent-registry.server", () => ({
	refreshRegisteredContributionAgents: mocks.agents,
}));
vi.mock("~/server/tanahpedia/contribution-agent-runtime.server", () => ({
	reconcileContributionAgentAssignments: mocks.work,
	notifyContributionAgentWork: mocks.notify,
}));
vi.mock("jose", () => ({
	createRemoteJWKSet: () => "github-keys",
	jwtVerify: mocks.verify,
}));
vi.mock("~/server/tanahpedia/contribution-migrations.server", () => ({
	migrateOpenContributionPrs: mocks.migrate,
}));

import {
	handleContributionMigrationRequest,
	MIGRATION_AUDIENCE,
} from "~/server/tanahpedia/contribution-deployment.server";

import { ContributionQueueActivationPending } from "~/server/tanahpedia/contribution-queue-activation.server";

const payload = {
	repository: "bible-on-site/bible-on-site",
	repository_id: "810119373",
	ref: "refs/heads/master",
	event_name: "repository_dispatch",
	workflow_ref:
		"bible-on-site/bible-on-site/.github/workflows/cd-aws.yml@refs/heads/master",
};
function request(token = "valid", method = "POST") {
	return new Request("https://admin.example/api/contributions/migrate", {
		method,
		headers: token
			? { Authorization: `Bearer ${token}` }
			: { Cookie: "admin_session=owner" },
	});
}
beforeEach(() => {
	vi.clearAllMocks();
	mocks.verify.mockResolvedValue({ payload });
	mocks.agents.mockResolvedValue({ updated: 2, unchanged: 1 });
	mocks.work.mockResolvedValue({ scanned: 3, queued: 1 });
	mocks.migrate.mockResolvedValue({
		apiVersion: 1,
		scanned: 3,
		migrated: 1,
		failed: 1,
		unchanged: 1,
	});
});
describe("deployment migration authentication", () => {
	it("accepts only the signed deployment identity and returns a content-free receipt", async () => {
		const response = await handleContributionMigrationRequest(request());
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			apiVersion: 1,
			scanned: 3,
			migrated: 1,
			failed: 1,
			unchanged: 1,
			articleLinks: { articles: 0, created: 0 },
			agents: { updated: 2, unchanged: 1, scanned: 3, queued: 1 },
		});
		expect(mocks.verify).toHaveBeenCalledWith(
			"valid",
			"github-keys",
			expect.objectContaining({
				issuer: "https://token.actions.githubusercontent.com",
				audience: MIGRATION_AUDIENCE,
				algorithms: ["RS256"],
				requiredClaims: ["exp", "iat", "sub"],
			}),
		);
		expect(response.headers.get("Cache-Control")).toBe("no-store");
	});
	it.each(["repository", "repository_id", "ref", "event_name", "workflow_ref"])(
		"rejects the wrong %s even with a valid JWT",
		async (key) => {
			mocks.verify.mockResolvedValue({
				payload: { ...payload, [key]: "untrusted" },
			});
			expect((await handleContributionMigrationRequest(request())).status).toBe(
				403,
			);
			expect(mocks.migrate).not.toHaveBeenCalled();
		},
	);
	it("rejects browser sessions, malformed or expired tokens and wrong methods", async () => {
		expect((await handleContributionMigrationRequest(request(""))).status).toBe(
			401,
		);
		expect(
			(await handleContributionMigrationRequest(request("x".repeat(16001))))
				.status,
		).toBe(401);
		expect(
			(await handleContributionMigrationRequest(request("valid", "GET")))
				.status,
		).toBe(405);
		mocks.verify.mockRejectedValue(new Error("expired"));
		expect((await handleContributionMigrationRequest(request())).status).toBe(
			401,
		);
		expect(mocks.migrate).not.toHaveBeenCalled();
	});
	it("marks only a pending queue activation as retryable", async () => {
		mocks.migrate.mockRejectedValueOnce(
			new ContributionQueueActivationPending(),
		);
		const response = await handleContributionMigrationRequest(request());
		expect(response.status).toBe(503);
		expect(response.headers.get("X-Contribution-Queue")).toBe(
			"activation-pending",
		);
		expect(response.headers.get("Retry-After")).toBe("30");
		expect(mocks.agents).not.toHaveBeenCalled();
		expect(mocks.work).not.toHaveBeenCalled();
	});
	it("fails the CD hook on a database error without leaking database details", async () => {
		mocks.migrate.mockRejectedValue(new Error("private database address"));
		const response = await handleContributionMigrationRequest(request());
		expect(response.status).toBe(503);
		expect(response.headers.has("X-Contribution-Queue")).toBe(false);
		expect(await response.text()).toBe("Migration storage unavailable");
	});
});

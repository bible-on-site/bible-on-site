import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ project: vi.fn() }));
vi.mock("~/lib/tanahpedia/contribution-article-links", async (original) => ({
	...(await original<
		typeof import("~/lib/tanahpedia/contribution-article-links")
	>()),
	projectArticleLinks: mocks.project,
}));

import { applyArticleLinkDismissals } from "~/lib/tanahpedia/contribution-article-dismissals";
import type {
	ArticleLinkCommand,
	ArticleLinkState,
} from "~/lib/tanahpedia/contribution-article-links";
import type {
	ChangeState,
	ReviewedChange,
} from "~/lib/tanahpedia/contributions";

const actualLinks = await vi.importActual<
	typeof import("~/lib/tanahpedia/contribution-article-links")
>("~/lib/tanahpedia/contribution-article-links");

beforeEach(() => {
	mocks.project.mockReset();
	mocks.project.mockImplementation(actualLinks.projectArticleLinks);
});

describe("article-link dismissal consistency guard", () => {
	it("rejects a narrowed patch when the remaining commands cannot reproduce it", () => {
		const before: ArticleLinkState = {
			contentHash: "a".repeat(32),
			sourceHash: "b".repeat(64),
			perekId: 51,
			authorId: 4,
			coverageVerified: true,
			coveringSources: [{ perekId: 51, pasuk: 11 }],
			dedicationAssignments: [{ dedicationId: 7, expiresAt: null }],
			moedIds: [],
		};
		const update: ArticleLinkCommand = {
			relationshipKey: "dedicationAssignments",
			action: "replace",
			target: { dedicationId: 7, expiresAt: "2030-01-02 03:04:05" },
		};
		const add: ArticleLinkCommand = {
			relationshipKey: "dedicationAssignments",
			action: "add",
			target: { dedicationId: 9, expiresAt: null },
		};
		const change: ReviewedChange = {
			kind: "article_links",
			targetId: "42",
			before: before as unknown as ChangeState,
			after: { commands: [update, add] } as unknown as ChangeState,
			labels: {},
		};
		let projections = 0;
		mocks.project.mockImplementation((base, patch) => {
			projections += 1;
			return projections === 2
				? base
				: actualLinks.projectArticleLinks(base, patch);
		});

		expect(() =>
			applyArticleLinkDismissals(change, [
				{
					kind: "set_member",
					property: "dedicationAssignments",
					memberKey: "7",
				},
			]),
		).toThrow("cannot reproduce the reviewed changes");
		expect(projections).toBe(2);
	});
});

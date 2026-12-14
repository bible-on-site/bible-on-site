import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	resolve: vi.fn(),
	resolveId: vi.fn(),
	redirect: vi.fn((value: unknown) => value),
}));
vi.mock("~/server/article-link-proposals", () => ({
	getArticleLinkContribution: mocks.resolve,
}));
vi.mock("~/server/tanahpedia/contributions", () => ({
	resolveContributionId: mocks.resolveId,
}));
vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (config: unknown) => config,
	redirect: mocks.redirect,
}));

import { Route } from "~/routes/link-proposals";

const route = Route as unknown as {
	validateSearch: (value: Record<string, unknown>) => {
		articleId: number | undefined;
		id?: string;
	};
	beforeLoad: (value: { search: Record<string, unknown> }) => Promise<unknown>;
};
beforeEach(() => {
	vi.clearAllMocks();
	mocks.resolve.mockResolvedValue(null);
	mocks.resolveId.mockResolvedValue({ id: "ordinary-pr", kind: "pr", number: 32 });
});
it("redirects the legacy queue into the ordinary home PR tab", async () => {
	await expect(
		route.beforeLoad({ search: { articleId: undefined } }),
	).rejects.toEqual({ to: "/", search: { tab: "prs" }, replace: true });
});
it("preserves a selected legacy article/proposal through its canonical PR URL", async () => {
	mocks.resolve.mockResolvedValue("ordinary-pr");
	const search = route.validateSearch({ articleId: "123", id: "legacy-id" });
	expect(search).toEqual({ articleId: 123, id: "legacy-id" });
	await expect(route.beforeLoad({ search })).rejects.toEqual({
		to: "/pr/$number",
		params: { number: "32" },
		replace: true,
	});
	expect(mocks.resolve).toHaveBeenCalledWith({ data: search });
	expect(mocks.resolveId).toHaveBeenCalledWith({ data: "ordinary-pr" });
});
it("keeps non-PR proposal evidence in the ordinary home PR tab", async () => {
	mocks.resolve.mockResolvedValue("ordinary-issue");
	mocks.resolveId.mockResolvedValue({ id: "ordinary-issue", kind: "issue", number: 33 });
	await expect(
		route.beforeLoad({ search: { articleId: 123 } }),
	).rejects.toEqual({ to: "/", replace: true });
});
it.each([0, -1, "abc", 1.5])(
	"discards invalid legacy article filter %s",
	(value) => {
		expect(
			route.validateSearch({ articleId: value }).articleId,
		).toBeUndefined();
	},
);
it("propagates lookup/storage failures without redirecting away from missing evidence", async () => {
	mocks.resolve.mockRejectedValue(new Error("Database unavailable"));
	await expect(
		route.beforeLoad({ search: { articleId: 123 } }),
	).rejects.toThrow("Database unavailable");
	expect(mocks.redirect).not.toHaveBeenCalled();
});

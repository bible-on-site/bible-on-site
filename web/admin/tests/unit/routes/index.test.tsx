import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	search: {} as Record<string, unknown>,
	resolveId: vi.fn(),
	resolveNumber: vi.fn(),
	createRouter: vi.fn((options: unknown) => ({ options })),
}));

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (options: unknown) => ({
		options,
		useSearch: () => mocks.search,
	}),
	createRouter: mocks.createRouter,
	notFound: () => ({ notFound: true }),
	redirect: (options: unknown) => options,
	Link: ({ to, children }: { to: string; children: ReactNode }) => (
		<a href={to}>{children}</a>
	),
}));
vi.mock("../../../src/routeTree.gen", () => ({ routeTree: {} }));
vi.mock("~/components/tanahpedia/ContributionWorkspace", () => ({
	ContributionWorkspace: ({ kind }: { kind: string }) => <h1>{kind}</h1>,
	contributionQueueSearch: (search: Record<string, unknown>) => ({
		...(search.q ? { q: search.q } : {}),
		...(search.state && search.state !== "open"
			? { state: search.state }
			: {}),
		...(search.assignee ? { assignee: search.assignee } : {}),
		...(search.issueId ? { issueId: search.issueId } : {}),
		...(search.subject ? { subject: search.subject } : {}),
	}),
	validateContributionHomeSearch: (search: unknown) => search,
	validateContributionSearch: (search: unknown) => search,
}));
vi.mock("~/server/tanahpedia/contributions", () => ({
	resolveContributionId: mocks.resolveId,
	resolveContributionNumber: mocks.resolveNumber,
}));

import { getRouter } from "~/router";
import { Route } from "~/routes/index";
import { Route as NumberedIssueRoute } from "~/routes/issue.$number";
import { Route as IssuesRoute } from "~/routes/issues";
import { Route as NumberedPrRoute } from "~/routes/pr.$number";
import { Route as PullRequestsRoute } from "~/routes/pull-requests";

function routeOptions(route: unknown) {
	return (
		route as {
			options: {
				beforeLoad?: (context: {
					search: Record<string, unknown>;
					location: { hash: string };
				}) => Promise<unknown>;
				loader?: (context: {
					params: { number: string };
				}) => Promise<unknown>;
				component?: () => ReactNode;
			};
		}
	).options;
}
function beforeLoad(route: unknown) {
	const load = routeOptions(route).beforeLoad;
	if (!load) throw new Error("Route beforeLoad is missing");
	return load;
}
function loader(route: unknown) {
	const load = routeOptions(route).loader;
	if (!load) throw new Error("Route loader is missing");
	return load;
}

function Page() {
	const Component = routeOptions(Route).component;
	if (!Component) throw new Error("Home route component is missing");
	return <Component />;
}

describe("Admin home", () => {
	beforeEach(() => {
		mocks.search = {};
		mocks.resolveId.mockReset();
		mocks.resolveNumber.mockReset();
		mocks.createRouter.mockClear();
	});

	it.each([
		[{}, "issue"],
		[{ tab: "prs" }, "pr"],
	])("opens directly in the requested contribution queue", (search, kind) => {
		mocks.search = search;
		render(<Page />);
		expect(screen.getByRole("heading", { level: 1, name: kind })).toBeVisible();
		expect(screen.queryByRole("link")).toBeNull();
	});

	it("leaves the home queue in place without a canonical contribution id", async () => {
		const load = beforeLoad(Route);
		await expect(
			load({ search: {}, location: { hash: "h" } }),
		).resolves.toBeUndefined();
		await expect(
			load({ search: { id: "new" }, location: { hash: "h" } }),
		).resolves.toBeUndefined();
		expect(mocks.resolveId).not.toHaveBeenCalled();
	});

	it("redirects a legacy home issue id and drops issue-only filters", async () => {
		mocks.resolveId.mockResolvedValue({ kind: "issue", number: 11 });
		await expect(
			beforeLoad(Route)({
				search: {
					id: "legacy-id",
					q: "term",
					state: "all",
					issueId: "scope",
					subject: "article:42",
					view: "changes",
				},
				location: { hash: "event-1" },
			}),
		).rejects.toEqual({
			to: "/issue/$number",
			params: { number: "11" },
			search: { q: "term", state: "all", view: "changes" },
			hash: "event-1",
			replace: true,
		});
	});

	it("redirects a legacy home PR id while preserving its queue filters", async () => {
		mocks.resolveId.mockResolvedValue({ kind: "pr", number: 12 });
		await expect(
			beforeLoad(Route)({
				search: {
					id: "legacy-id",
					q: "term",
					issueId: "scope",
					subject: "article:42",
				},
				location: { hash: "" },
			}),
		).rejects.toEqual({
			to: "/pr/$number",
			params: { number: "12" },
			search: { q: "term", issueId: "scope", subject: "article:42" },
			hash: "",
			replace: true,
		});
	});

	it("maps a missing legacy id to not-found and propagates lookup failures", async () => {
		mocks.resolveId.mockRejectedValue(new Error("Issue or PR not found"));
		await expect(
			beforeLoad(Route)({
				search: { id: "missing" },
				location: { hash: "" },
			}),
		).rejects.toEqual({ notFound: true });
		mocks.resolveId.mockRejectedValue(new Error("database unavailable"));
		await expect(
			beforeLoad(Route)({
				search: { id: "missing" },
				location: { hash: "" },
			}),
		).rejects.toThrow("database unavailable");
	});
});

describe("legacy queue redirects", () => {
	beforeEach(() => {
		mocks.resolveId.mockReset();
	});

	it.each([
		[IssuesRoute, "issue", "/issue/$number", 21, "issues"],
		[PullRequestsRoute, "pr", "/pr/$number", 22, "prs"],
	] as const)(
		"redirects a matching legacy id to the canonical numbered route",
		async (route, kind, to, number, tab) => {
			mocks.resolveId.mockResolvedValue({ kind, number });
			await expect(
				beforeLoad(route)({
					search: { id: "legacy-id", q: "term", state: "all", view: "changes" },
					location: { hash: "event-1" },
				}),
			).rejects.toEqual({
				to,
				params: { number: String(number) },
				search: { q: "term", state: "all", view: "changes" },
				hash: "event-1",
				replace: true,
			});
			await expect(
				beforeLoad(route)({ search: {}, location: { hash: "" } }),
			).rejects.toEqual({
				to: "/",
				search: { tab },
				replace: true,
			});
			await expect(
				beforeLoad(route)({ search: { id: "new" }, location: { hash: "" } }),
			).rejects.toEqual({
				to: "/",
				search: { id: "new", tab },
				replace: true,
			});
		},
	);

	it.each([
		[IssuesRoute, "pr"],
		[PullRequestsRoute, "issue"],
	] as const)(
		"rejects a canonical id from the wrong contribution kind",
		async (route, kind) => {
			mocks.resolveId.mockResolvedValue({ kind, number: 21 });
			await expect(
				beforeLoad(route)({
					search: { id: "legacy-id" },
					location: { hash: "" },
				}),
			).rejects.toEqual({ notFound: true });
		},
	);

	it.each([IssuesRoute, PullRequestsRoute])(
		"maps missing ids to not-found and propagates lookup failures",
		async (route) => {
			mocks.resolveId.mockRejectedValue(new Error("Issue or PR not found"));
			await expect(
				beforeLoad(route)({
					search: { id: "missing" },
					location: { hash: "" },
				}),
			).rejects.toEqual({ notFound: true });
			mocks.resolveId.mockRejectedValue(new Error("database unavailable"));
			await expect(
				beforeLoad(route)({
					search: { id: "missing" },
					location: { hash: "" },
				}),
			).rejects.toThrow("database unavailable");
		},
	);
});

describe("numbered contribution routes", () => {
	beforeEach(() => {
		mocks.resolveNumber.mockReset();
	});

	it.each([
		[NumberedIssueRoute, "issue"],
		[NumberedPrRoute, "pr"],
	] as const)("loads the canonical contribution id", async (route, kind) => {
		mocks.resolveNumber.mockResolvedValue({ id: "uuid", kind, number: 31 });
		await expect(loader(route)({ params: { number: "31" } })).resolves.toEqual({
			id: "uuid",
			kind,
			number: 31,
		});
		expect(mocks.resolveNumber).toHaveBeenCalledExactlyOnceWith({
			data: { kind, number: 31 },
		});
	});

	it.each([NumberedIssueRoute, NumberedPrRoute])(
		"rejects malformed numbers, missing rows, and propagates lookup failures",
		async (route) => {
			await expect(
				loader(route)({ params: { number: "0" } }),
			).rejects.toEqual({ notFound: true });
			await expect(
				loader(route)({ params: { number: "01" } }),
			).rejects.toEqual({ notFound: true });
			mocks.resolveNumber.mockRejectedValue(new Error("Issue or PR not found"));
			await expect(
				loader(route)({ params: { number: "31" } }),
			).rejects.toEqual({ notFound: true });
			mocks.resolveNumber.mockRejectedValue(new Error("database unavailable"));
			await expect(
				loader(route)({ params: { number: "31" } }),
			).rejects.toThrow("database unavailable");
		},
	);
});

describe("router fallback", () => {
	it("renders the default not-found page", () => {
		getRouter();
		const options = mocks.createRouter.mock.calls.at(-1)?.[0] as {
			defaultNotFoundComponent: () => ReactNode;
		};
		const NotFound = options.defaultNotFoundComponent;
		render(<NotFound />);
		expect(
			screen.getByRole("heading", { name: "הדף לא נמצא" }),
		).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "חזרה לניהול התנכפדיה" })).toHaveAttribute(
			"href",
			"/",
		);
	});
});

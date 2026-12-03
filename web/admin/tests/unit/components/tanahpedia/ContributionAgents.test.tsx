import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContributionAgentActivity } from "~/lib/tanahpedia/contribution-agent-activity";
import type { ContributionAgentSummary } from "~/lib/tanahpedia/contribution-agents";

const mocks = vi.hoisted(() => ({
	list: vi.fn(),
	activity: vi.fn(),
	install: vi.fn(),
	update: vi.fn(),
}));
vi.mock("~/server/tanahpedia/contributions", () => ({
	getContributionAgents: mocks.list,
	getContributionAgentActivity: mocks.activity,
	installContributionAgent: mocks.install,
	updateContributionAgent: mocks.update,
}));
vi.mock("@tanstack/react-router", () => ({
	Link: ({
		to,
		children,
		search,
		...props
	}: {
		to: string;
		children: React.ReactNode;
		search?: Record<string, string>;
	}) => (
		<a href={search ? `${to}?${new URLSearchParams(search)}` : to} {...props}>
			{children}
		</a>
	),
	createFileRoute: () => (config: unknown) => config,
}));

import { ContributionAgents } from "~/components/tanahpedia/ContributionAgents";
import { Route } from "~/routes/contribution-agents";

function agent(
	overrides: Partial<ContributionAgentSummary> = {},
): ContributionAgentSummary {
	return {
		id: "agent-1",
		version: 2,
		name: "Workstation",
		provider: "local_llm",
		model: "qwen3:8b",
		enabled: true,
		installedVersion: "1.0",
		bundleHash: "hash",
		latestVersion: "2.0",
		updateAvailable: true,
		createdAt: "2026-11-15T00:00:00Z",
		updatedAt: "2026-11-15T00:00:00Z",
		lastSeenAt: null,
		runtimeVersion: null,
		...overrides,
	};
}
let current: ContributionAgentSummary[], client: QueryClient;
function show() {
	client = new QueryClient({
		defaultOptions: {
			queries: { retry: false, staleTime: 300_000 },
			mutations: { retry: false },
		},
	});
	return render(
		<QueryClientProvider client={client}>
			<ContributionAgents />
		</QueryClientProvider>,
	);
}
async function card() {
	return screen.findByRole("article", { name: "Workstation" });
}
function activity(): ContributionAgentActivity {
	return {
		agentId: "agent-1",
		runningCount: 1,
		queuedCount: 5,
		waitingCount: 1,
		jobs: [
			{
				id: "job-1",
				contributionId: "pr-1",
				contributionKind: "pr",
				number: 32,
				title: "קישורים במאמר",
				status: "running",
				queuePosition: null,
			},
			{
				id: "job-2",
				contributionId: "issue-1",
				contributionKind: "issue",
				number: 31,
				title: "אזכורים בספר שמות",
				status: "queued",
				queuePosition: 2,
			},
			{
				id: "job-3",
				contributionId: "pr-2",
				contributionKind: "pr",
				number: 35,
				title: "קישורים לערכים",
				status: "waiting",
				queuePosition: null,
			},
		],
	};
}
function setVisibility(state: DocumentVisibilityState) {
	vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
	fireEvent(document, new Event("visibilitychange"));
}
describe("versioned agent configuration", () => {
	it("disables a pending configuration save and permits the runtime default model", async () => {
		let finish: (value: ContributionAgentSummary) => void = () => {};
		mocks.update.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finish = resolve;
				}),
		);
		show();
		const region = await card();
		const form = within(region).getByRole("form");
		fireEvent.change(within(form).getByLabelText("מודל"), {
			target: { value: " " },
		});
		fireEvent.submit(form);
		expect(
			await within(region).findByRole("button", { name: "מעדכן..." }),
		).toBeDisabled();
		expect(mocks.update).toHaveBeenCalledWith({
			data: expect.objectContaining({ model: null }),
		});
		await act(async () => {
			current = [agent({ model: null, version: 3 })];
			finish(current[0]);
		});
		expect(
			await within(region).findByRole("button", { name: "שמירת הגדרות הסוכן" }),
		).toBeEnabled();
	});
	it("restores the local model when switching providers and disables a pending installation", async () => {
		let finish: (value: ContributionAgentSummary) => void = () => {};
		mocks.install.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finish = resolve;
				}),
		);
		show();
		const form = await screen.findByRole("form", { name: "התקנת הגדרת סוכן" });
		fireEvent.change(within(form).getByLabelText("סביבת הרצה"), {
			target: { value: "aws_llm" },
		});
		fireEvent.change(within(form).getByLabelText("סביבת הרצה"), {
			target: { value: "local_llm" },
		});
		expect(within(form).getByLabelText("מודל")).toHaveValue("qwen3:8b");
		fireEvent.change(within(form).getByLabelText("שם הסוכן"), {
			target: { value: "New local worker" },
		});
		fireEvent.submit(form);
		expect(
			await within(form).findByRole("button", { name: "מתקין הגדרה..." }),
		).toBeDisabled();
		await act(async () => {
			const installed = agent({ id: "new-agent", name: "New local worker" });
			current.push(installed);
			finish(installed);
		});
		expect(
			await screen.findByRole("article", { name: "New local worker" }),
		).toBeInTheDocument();
	});
	beforeEach(() => {
		vi.clearAllMocks();
		setVisibility("visible");
		current = [agent()];
		mocks.list.mockImplementation(async () => current);
		mocks.activity.mockResolvedValue([]);
		mocks.install.mockImplementation(async ({ data }) => {
			const installed = agent({ id: "new-agent", ...data });
			current = [...current, installed];
			return installed;
		});
		mocks.update.mockImplementation(async ({ data }) => {
			const updated = agent({
				...current[0],
				...data,
				version: data.version + 1,
				...(data.action === "upgrade"
					? { installedVersion: "2.0", updateAvailable: false }
					: {}),
			});
			current = [updated];
			return updated;
		});
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});
	it("registers the route and displays state without changing any agent", async () => {
		expect((Route as unknown as { component: unknown }).component).toBe(
			ContributionAgents,
		);
		show();
		await card();
		expect(
			screen.getByRole("option", { name: "Local LLM - עובד בתחנת העבודה" }),
		).toHaveValue("local_llm");
		expect(screen.getByRole("option", { name: "AWS LLM" })).toHaveValue(
			"aws_llm",
		);
		expect(screen.getByText("טרם התחבר")).toBeInTheDocument();
		expect(screen.getByText(/בסביבות הרצה קיימות/)).toBeInTheDocument();
		expect(mocks.install).not.toHaveBeenCalled();
		expect(mocks.update).not.toHaveBeenCalled();
	});
	it("installs a versioned AWS configuration with the runtime's default model", async () => {
		show();
		const form = await screen.findByRole("form", { name: "התקנת הגדרת סוכן" });
		fireEvent.change(within(form).getByLabelText("שם הסוכן"), {
			target: { value: " AWS helper " },
		});
		fireEvent.change(within(form).getByLabelText("סביבת הרצה"), {
			target: { value: "aws_llm" },
		});
		expect(within(form).getByLabelText("מודל")).toHaveValue("");
		fireEvent.submit(form);
		await waitFor(() =>
			expect(mocks.install).toHaveBeenCalledWith({
				data: {
					name: "AWS helper",
					provider: "aws_llm",
					model: null,
					enabled: true,
				},
			}),
		);
		expect(
			await screen.findByRole("article", { name: "AWS helper" }),
		).toBeInTheDocument();
		expect(within(form).getByLabelText("שם הסוכן")).toHaveValue("");
	});
	it("sends the optimistic config version and retains edits after a rejected update", async () => {
		mocks.update.mockRejectedValue(new Error("Configuration changed; reload"));
		show();
		const region = await card();
		const form = within(region).getByRole("form");
		fireEvent.change(within(form).getByLabelText("שם הסוכן"), {
			target: { value: " My helper " },
		});
		fireEvent.change(within(form).getByLabelText("מודל"), {
			target: { value: "new-model" },
		});
		fireEvent.click(within(form).getByRole("checkbox"));
		fireEvent.submit(form);
		await waitFor(() =>
			expect(mocks.update).toHaveBeenCalledWith({
				data: {
					id: "agent-1",
					version: 2,
					action: "configure",
					name: "My helper",
					model: "new-model",
					enabled: false,
				},
			}),
		);
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Configuration changed; reload",
		);
		expect(within(form).getByLabelText("שם הסוכן")).toHaveValue(" My helper ");
	});
	it("upgrades instructions without overwriting an unsaved configuration draft", async () => {
		show();
		const region = await card();
		fireEvent.change(within(region).getByLabelText("שם הסוכן"), {
			target: { value: "Unsaved helper" },
		});
		fireEvent.click(
			within(region).getByRole("button", { name: "עדכון הוראות וכלים" }),
		);
		await waitFor(() =>
			expect(mocks.update).toHaveBeenCalledWith({
				data: { id: "agent-1", version: 2, action: "upgrade" },
			}),
		);
		expect(
			await screen.findByText("ההוראות והכלים מעודכנים"),
		).toBeInTheDocument();
		expect(within(region).getByLabelText("שם הסוכן")).toHaveValue(
			"Unsaved helper",
		);
		fireEvent.submit(within(region).getByRole("form"));
		await waitFor(() =>
			expect(mocks.update).toHaveBeenLastCalledWith({
				data: {
					id: "agent-1",
					version: 3,
					action: "configure",
					name: "Unsaved helper",
					model: "qwen3:8b",
					enabled: true,
				},
			}),
		);
	});
	it("preserves a dirty draft through refresh and requires explicitly loading the concurrent version", async () => {
		show();
		const region = await card();
		fireEvent.change(within(region).getByLabelText("שם הסוכן"), {
			target: { value: "My draft" },
		});
		current = [
			agent({
				version: 3,
				model: "someone-else",
				lastSeenAt: "2026-11-15T12:00:00Z",
				runtimeVersion: "worker-v2",
				enabled: false,
			}),
		];
		fireEvent.click(screen.getByRole("button", { name: "רענון מצב" }));
		expect(await screen.findByText(/הטיוטה שלך נשמרה/)).toBeInTheDocument();
		expect(within(region).getByLabelText("שם הסוכן")).toHaveValue("My draft");
		expect(
			within(region).getByRole("button", { name: "שמירת הגדרות הסוכן" }),
		).toBeDisabled();
		expect(screen.getByText("worker-v2")).toBeInTheDocument();
		expect(within(region).getByText(/מושבת/)).toBeInTheDocument();
		fireEvent.click(
			within(region).getByRole("button", { name: "טעינת ההגדרות העדכניות" }),
		);
		expect(within(region).getByLabelText("מודל")).toHaveValue("someone-else");
		expect(
			within(region).getByRole("button", { name: "שמירת הגדרות הסוכן" }),
		).toBeEnabled();
	});
	it("shows loading and empty states without a fake connectivity claim", async () => {
		let resolve: (value: ContributionAgentSummary[]) => void = () => {};
		mocks.list.mockReturnValue(
			new Promise<ContributionAgentSummary[]>((done) => {
				resolve = done;
			}),
		);
		show();
		expect(screen.getByText("טוען סוכנים...")).toBeInTheDocument();
		resolve([]);
		expect(
			await screen.findByText(/עדיין לא נרשמו סוכנים/),
		).toBeInTheDocument();
		expect(mocks.activity).not.toHaveBeenCalled();
	});
	it("keeps registration fields after failure and lets a failed registry read refresh", async () => {
		mocks.list.mockRejectedValueOnce(new Error("Registry unavailable"));
		mocks.install.mockRejectedValue(new Error("Install rejected"));
		show();
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Registry unavailable",
		);
		fireEvent.click(screen.getByRole("button", { name: "רענון מצב" }));
		await card();
		const form = screen.getByRole("form", { name: "התקנת הגדרת סוכן" });
		fireEvent.change(within(form).getByLabelText("שם הסוכן"), {
			target: { value: "Retained draft" },
		});
		fireEvent.submit(form);
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Install rejected",
		);
		expect(within(form).getByLabelText("שם הסוכן")).toHaveValue(
			"Retained draft",
		);
	});
	it("links running, queued and waiting work to its contribution and shows the backlog total", async () => {
		mocks.activity.mockResolvedValue([activity()]);
		show();
		const region = await within(await card()).findByRole("region", {
			name: "פעילות הסוכן",
		});
		expect(
			within(region).getByRole("link", { name: "PR #32 קישורים במאמר" }),
		).toHaveAttribute("href", "/?id=pr-1&tab=prs");
		expect(
			within(region).getByRole("link", { name: "Issue #31 אזכורים בספר שמות" }),
		).toHaveAttribute("href", "/?id=issue-1&tab=issues");
		expect(within(region).getByText("בטיפול")).toBeInTheDocument();
		expect(within(region).getByText("מקום 2 בתור")).toBeInTheDocument();
		expect(within(region).getByText("נדרשת פעולה")).toBeInTheDocument();
		expect(
			within(region).getByText("מוצגות 3 מתוך 7 עבודות"),
		).toBeInTheDocument();
	});
	it("marks cached activity as stale on a refresh error and shows idle after a successful response", async () => {
		mocks.activity.mockResolvedValueOnce([activity()]);
		show();
		await screen.findByText("בטיפול");
		mocks.activity.mockRejectedValueOnce(new Error("Unavailable"));
		fireEvent.click(screen.getByRole("button", { name: "רענון מצב" }));
		expect(
			await screen.findByText(/מוצג המצב האחרון שהתקבל/),
		).toBeInTheDocument();
		expect(screen.getByText("בטיפול")).toBeInTheDocument();
		mocks.activity.mockResolvedValue([]);
		fireEvent.click(screen.getByRole("button", { name: "רענון מצב" }));
		expect(
			await screen.findByText("אין עבודות פעילות או ממתינות"),
		).toBeInTheDocument();
	});
	it("does not treat a failed first activity request as an idle agent", async () => {
		mocks.activity.mockRejectedValueOnce(new Error("Unavailable"));
		show();
		expect(
			await screen.findByText("לא ניתן לטעון את פעילות הסוכנים."),
		).toBeInTheDocument();
		expect(
			screen.queryByText("אין עבודות פעילות או ממתינות"),
		).not.toBeInTheDocument();
	});
	it("polls only with the page visible and stops after leaving", async () => {
		vi.useFakeTimers();
		setVisibility("hidden");
		const page = show();
		const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
		await advance(20_000);
		expect(mocks.activity).not.toHaveBeenCalled();
		setVisibility("visible");
		await advance(1);
		expect(mocks.activity).toHaveBeenCalledTimes(1);
		await advance(10_100);
		expect(mocks.activity).toHaveBeenCalledTimes(2);
		setVisibility("hidden");
		await advance(20_000);
		expect(mocks.activity).toHaveBeenCalledTimes(2);
		setVisibility("visible");
		await advance(1);
		expect(mocks.activity).toHaveBeenCalledTimes(3);
		page.unmount();
		await advance(20_000);
		expect(mocks.activity).toHaveBeenCalledTimes(3);
	});
	it("aborts an in-flight activity read on hide and on unmount", async () => {
		const signals: AbortSignal[] = [];
		mocks.activity.mockImplementation(({ signal }) => {
			signals.push(signal);
			return new Promise(() => {});
		});
		const page = show();
		expect(
			await screen.findByText("טוען פעילות סוכנים..."),
		).toBeInTheDocument();
		setVisibility("hidden");
		await waitFor(() => expect(signals[0]?.aborted).toBe(true));
		setVisibility("visible");
		await waitFor(() => expect(signals).toHaveLength(2));
		page.unmount();
		expect(signals[1]?.aborted).toBe(true);
	});
});

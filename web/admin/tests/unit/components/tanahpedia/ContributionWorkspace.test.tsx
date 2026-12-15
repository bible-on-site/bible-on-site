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
import { canonicalJson } from "~/lib/canonical-json";
import { CONTRIBUTION_API_VERSION } from "~/lib/tanahpedia/contribution-api";
import type {
	Contribution,
	ContributionDetail,
	ContributionGeneration,
	Contributor,
} from "~/lib/tanahpedia/contributions";
import { contributionSnapshot } from "~/lib/tanahpedia/contributions";
import { WEBSITE_BASE } from "~/lib/website-base";

const mocks = vi.hoisted(() => ({
	search: {} as Record<string, unknown>,
	hash: "",
	navigate: vi.fn(),
	list: vi.fn(),
	session: vi.fn(),
	detail: vi.fn(),
	catalogue: vi.fn(),
	catalogueReferenceSearch: vi.fn(),
	catalogueReferenceLoad: vi.fn(),
	catalogueTargetSearch: vi.fn(),
	catalogueTargetLoad: vi.fn(),
	articlePreview: vi.fn(),
	articleSearch: vi.fn(),
	subjectSearch: vi.fn(),
	articleGenerate: vi.fn(),
	status: vi.fn(),
	agents: vi.fn(),
	create: vi.fn(),
	edit: vi.fn(),
	update: vi.fn(),
	merge: vi.fn(),
	recover: vi.fn(),
	generate: vi.fn(),
	resolveId: vi.fn(),
	resolveNumber: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => mocks.navigate,
	useSearch: () => mocks.search,
	useLocation: (options: { select: (location: { hash: string }) => string }) =>
		options.select({ hash: mocks.hash }),
	Link: ({
		to,
		params,
		search,
		hash,
		children,
		...props
	}: {
		to: string;
		params?: Record<string, unknown>;
		search?: Record<string, unknown>;
		hash?: string;
		children: React.ReactNode;
	}) => {
		let path = to;
		for (const [key, value] of Object.entries(params ?? {}))
			path = path.replace(`$${key}`, encodeURIComponent(String(value)));
		const query = search
			? new URLSearchParams(
					Object.entries(search)
						.filter(([, value]) => value !== undefined)
						.map(([key, value]) => [key, String(value)]),
				).toString()
			: "";
		return (
			<a
				href={`${path}${query ? `?${query}` : ""}${hash ? `#${hash}` : ""}`}
				{...props}
			>
				{children}
			</a>
		);
	},
	createFileRoute: () => (config: object) => ({
		...config,
		useSearch: () => mocks.search,
	}),
	redirect: (options: unknown) => options,
	notFound: () => ({ notFound: true }),
}));
vi.mock("~/server/tanahpedia/contributions", () => ({
	getContributions: mocks.list,
	getContributionSession: mocks.session,
	getContribution: mocks.detail,
	getContributionCatalogue: mocks.catalogue,
	searchContributionCatalogueReferences: mocks.catalogueReferenceSearch,
	loadContributionCatalogueReferences: mocks.catalogueReferenceLoad,
	searchContributionCatalogueTargets: mocks.catalogueTargetSearch,
	loadContributionCatalogueTargets: mocks.catalogueTargetLoad,
	getContributionArticleLinkPreview: mocks.articlePreview,
	searchContributionArticles: mocks.articleSearch,
	findContributionSubjects: mocks.subjectSearch,
	getContributionAgents: mocks.agents,
	createContributionItem: mocks.create,
	editContributionItem: mocks.edit,
	updateContributionItem: mocks.update,
	mergeContributionItem: mocks.merge,
	recoverContributionItem: mocks.recover,
	resolveContributionId: mocks.resolveId,
	resolveContributionNumber: mocks.resolveNumber,
}));
vi.mock("~/server/article-link-proposals", () => ({
	generateLinkProposals: mocks.articleGenerate,
}));

import {
	ContributionWorkspace,
	validateContributionHomeSearch,
	validateContributionSearch,
} from "~/components/tanahpedia/ContributionWorkspace";
import { Route as HomeRoute } from "~/routes/index";
import { Route as IssueRoute } from "~/routes/issues";
import { Route as PrRoute } from "~/routes/pull-requests";

const ID = "00000000-0000-4000-8000-000000000001",
	PRID = "00000000-0000-4000-8000-000000000002";
const alice: Contributor = {
	id: "alice",
	name: "Alice",
	kind: "human",
	isDoradsoft: false,
};
const owner: Contributor = {
	id: "owner",
	name: "doradsoft",
	kind: "human",
	isDoradsoft: true,
};
function item(overrides: Partial<Contribution> = {}): Contribution {
	return {
		id: ID,
		number: 1,
		kind: "issue",
		state: "open",
		title: "בדיקת מקורות",
		description: "תיאור מפורט",
		author: alice,
		assignee: { kind: "unassigned" },
		evidence: [
			{
				citation: "בראשית א א",
				quote: "ציטוט",
				url: "https://example.com",
				note: "הסבר",
			},
		],
		changes: [],
		issueId: null,
		revision: 1,
		version: 1,
		apiVersion: CONTRIBUTION_API_VERSION,
		events: [
			{
				id: "event",
				kind: "created",
				actor: alice,
				body: "",
				at: "2026-11-14T12:00:00Z",
				revision: 1,
			},
		],
		createdAt: "2026-11-14T12:00:00Z",
		updatedAt: "2026-11-14T12:00:00Z",
		closeIssue: true,
		provenance: null,
		...overrides,
	};
}
function articleChange(): Contribution["changes"][number] {
	return {
		kind: "article_links",
		targetId: "17",
		before: {
			contentHash: "a".repeat(32),
			sourceHash: "b".repeat(64),
			perekId: 1,
			authorId: 2,
			coverageVerified: false,
			coveringSources: [],
			dedicationAssignments: [],
			moedIds: [],
		},
		after: {
			commands: [
				{
					relationshipKey: "coveringSources",
					action: "add",
					target: { pasukCoordinates: [{ perekId: 1, pasuk: 1 }] },
				},
			],
		},
		labels: { "article:17": "מאמר לדוגמה", "perek:1": "בראשית א" },
	};
}
let issue: Contribution, pr: Contribution, client: QueryClient;
let extraRows: Contribution[];
function completedJob(
	overrides: Partial<ContributionGeneration>,
): ContributionGeneration {
	return {
		id: PRID,
		status: "completed",
		requestedAt: issue.createdAt,
		requestedBy: owner.id,
		attempts: 1,
		apiVersion: CONTRIBUTION_API_VERSION,
		worker: "Workstation",
		model: "local-model",
		leaseHash: null,
		leaseExpiresAt: null,
		claimedVersion: null,
		contextHash: null,
		outputHash: null,
		prIds: [],
		error: null,
		...overrides,
	};
}
function show(kind: "issue" | "pr" = "issue") {
	client = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	const view = () => (
		<QueryClientProvider client={client}>
			<ContributionWorkspace kind={kind} />
		</QueryClientProvider>
	);
	const mounted = render(view());
	mocks.navigate.mockImplementation(({ to, params, search }) => {
		if (
			(to === "/pr/$number" || to === "/issue/$number") &&
			params?.number !== undefined
		) {
			const resolved = [issue, pr, ...extraRows].find(
				(row) =>
					row.number === Number(params.number) &&
					row.kind === (to === "/pr/$number" ? "pr" : "issue"),
			);
			mocks.search = { ...search, ...(resolved ? { id: resolved.id } : {}) };
			mounted.rerender(view());
		} else if (search && Object.hasOwn(search, "view")) {
			mocks.search = search;
			mounted.rerender(view());
		}
		return Promise.resolve();
	});
	return mounted;
}

describe("issues and PR administration", () => {
	it("cancels editing back to the current discussion without navigating away", async () => {
		mocks.search = { id: ID };
		show();
		fireEvent.click(await screen.findByRole("button", { name: "עריכה" }));
		fireEvent.click(await screen.findByRole("button", { name: "ביטול" }));
		expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
			issue.title,
		);
		expect(mocks.navigate).not.toHaveBeenCalled();
	});
	it.each(["session", "agents"] as const)(
		"shows a %s lookup failure with the queue still visible",
		async (source) => {
			mocks[source].mockRejectedValue(new Error(`${source} unavailable`));
			show();
			expect(await screen.findByRole("alert")).toHaveTextContent(
				`${source} unavailable`,
			);
			expect(
				screen.getByRole("button", { name: "ניסיון נוסף" }),
			).toBeInTheDocument();
		},
	);
	it.each(["new", PRID])(
		"renders the ordinary %s view while agent configuration is still loading",
		async (id) => {
			mocks.search = { id };
			mocks.agents.mockReturnValue(new Promise(() => {}));
			show("pr");
			expect(
				await screen.findByRole("heading", { level: 1 }),
			).toHaveTextContent(id === "new" ? "הצעת שינוי חדשה" : pr.title);
			expect(screen.queryByRole("alert")).not.toBeInTheDocument();
		},
	);
	beforeEach(() => {
		mocks.search = {};
		mocks.hash = "";
		extraRows = [];
		for (const mock of [
			mocks.navigate,
			mocks.list,
			mocks.session,
			mocks.detail,
			mocks.catalogue,
			mocks.catalogueReferenceSearch,
			mocks.catalogueReferenceLoad,
			mocks.catalogueTargetSearch,
			mocks.catalogueTargetLoad,
			mocks.articlePreview,
			mocks.articleSearch,
			mocks.subjectSearch,
			mocks.articleGenerate,
			mocks.status,
			mocks.agents,
			mocks.create,
			mocks.edit,
			mocks.update,
			mocks.merge,
			mocks.recover,
			mocks.generate,
			mocks.resolveId,
			mocks.resolveNumber,
		])
			mock.mockReset();
		issue = item();
		pr = item({
			id: PRID,
			number: 2,
			kind: "pr",
			title: "שינוי שם",
			issueId: ID,
			changes: [
				{
					kind: "metadata",
					targetId: ID,
					before: { displayName: "ישן" },
					after: { displayName: "חדש" },
					labels: {},
				},
			],
		});
		mocks.list.mockImplementation(async ({ data }) => {
			const all = [issue, pr, ...extraRows];
			const parent = all.find((row) => row.id === data.relatedTo);
			const issueIds = [
				parent?.issueId,
				...(parent?.issueLinks ?? []).map((link) => link.issueId),
			];
			const base = all.filter(
				(row) =>
					(!data.kind || row.kind === data.kind) &&
					(!data.relatedTo ||
						row.id === data.relatedTo ||
						row.issueId === data.relatedTo ||
						row.issueLinks?.some((link) => link.issueId === data.relatedTo) ||
						issueIds.includes(row.id)) &&
					(!data.assignee || row.assignee.kind === data.assignee) &&
					(!data.subject ||
						row.changes.some(
							(change) => change.targetId === data.subject.id,
						)) &&
					(!data.q ||
						`${row.title} ${row.description} ${row.number} ${row.author.name}`
							.toLowerCase()
							.includes(data.q.toLowerCase())),
			);
			return {
				items: base.filter(
					(row) =>
						!data.state ||
						data.state === "all" ||
						(data.state === "open"
							? row.state === "open"
							: row.state !== "open"),
				),
				nextCursor: null,
				counts: {
					issues: all.filter(
						(row) => row.kind === "issue" && row.state === "open",
					).length,
					prs: all.filter((row) => row.kind === "pr" && row.state === "open")
						.length,
					open: base.filter((row) => row.state === "open").length,
					closed: base.filter((row) => row.state !== "open").length,
					all: base.length,
				},
			};
		});
		mocks.subjectSearch.mockResolvedValue([]);
		mocks.session.mockResolvedValue(owner);
		mocks.detail.mockImplementation(async ({ data }) =>
			data === PRID ? pr : issue,
		);
		mocks.catalogue.mockResolvedValue({
			people: [],
			places: [],
			entities: [],
			targets: [],
		});
		mocks.catalogueReferenceSearch.mockResolvedValue({
			items: [],
			total: 0,
			nextCursor: null,
		});
		mocks.catalogueReferenceLoad.mockResolvedValue([]);
		mocks.catalogueTargetSearch.mockResolvedValue({
			items: [],
			total: 0,
			nextCursor: null,
		});
		mocks.catalogueTargetLoad.mockResolvedValue([]);
		mocks.status.mockResolvedValue({
			local: { enabled: true, model: "local" },
			aws: { enabled: true, model: "aws" },
		});
		mocks.create.mockResolvedValue(issue);
		mocks.edit.mockResolvedValue(issue);
		mocks.update.mockResolvedValue(issue);
		mocks.merge.mockResolvedValue({ ...pr, state: "merged" });
		mocks.resolveId.mockImplementation(async ({ data }) => {
			const row = [issue, pr, ...extraRows].find(
				(candidate) => candidate.id === data,
			);
			if (!row) throw new Error("Issue or PR not found");
			return { id: data, kind: row.kind, number: row.number };
		});
		mocks.resolveNumber.mockImplementation(async ({ data }) => {
			const row = [issue, pr, ...extraRows].find(
				(candidate) =>
					candidate.kind === data.kind && candidate.number === data.number,
			);
			if (!row) throw new Error("Issue or PR not found");
			return { id: row.id, kind: row.kind, number: row.number };
		});
		mocks.navigate.mockResolvedValue(undefined);
		mocks.generate.mockResolvedValue([pr]);
		mocks.agents.mockResolvedValue([]);
	});
	afterEach(() => {
		client?.clear();
	});
	it("lists every issue linked to a reused proposal", async () => {
		const additional = item({
			id: "00000000-0000-4000-8000-000000000003",
			number: 3,
			title: "פנייה מקושרת נוספת",
		});
		extraRows.push(additional);
		pr.issueLinks = [{ issueId: additional.id, closeOnMerge: false }];
		mocks.search = { id: pr.id };
		show("pr");
		const link = await screen.findByRole("link", {
			name: /פנייה מקושרת נוספת/,
		});
		const url = new URL(
			link.getAttribute("href") ?? "",
			"https://fixture.invalid",
		);
		expect(url.pathname).toBe(`/issue/${additional.number}`);
		expect(url.search).toBe("");
	});
	it("edits the closing preference for each secondary issue independently", async () => {
		const additional = item({
			id: "00000000-0000-4000-8000-000000000003",
			number: 3,
			title: "פנייה מקושרת נוספת",
		});
		const unlistedId = "00000000-0000-4000-8000-000000000004";
		const unlistedLabel = `פנייה ${unlistedId}`;
		extraRows.push(additional);
		pr.issueLinks = [
			{ issueId: additional.id, closeOnMerge: false },
			{ issueId: unlistedId, closeOnMerge: true },
		];
		mocks.edit.mockResolvedValue(pr);
		mocks.search = { id: PRID };
		show("pr");

		fireEvent.click(await screen.findByRole("button", { name: "עריכה" }));
		const form = await screen.findByRole("form", {
			name: "טופס הצעת שינוי",
		});
		const editor = within(form);
		const namedLink = await editor.findByRole("link", {
			name: "#3 פנייה מקושרת נוספת",
		});
		const namedUrl = new URL(
			namedLink.getAttribute("href") ?? "",
			"https://fixture.invalid",
		);
		expect(namedUrl.pathname).toBe(`/issue/${additional.number}`);
		expect(namedUrl.search).toBe("");
		expect(namedLink).toHaveAttribute("target", "_blank");
		expect(namedLink.getAttribute("rel")?.split(/\s+/)).toContain("noopener");
		const fallbackLink = editor.getByRole("link", { name: unlistedLabel });
		expect(fallbackLink).toBeVisible();
		expect(fallbackLink).toHaveAttribute("target", "_blank");
		expect(fallbackLink.getAttribute("rel")?.split(/\s+/)).toContain(
			"noopener",
		);

		const primary = editor.getByRole("checkbox", {
			name: "סגירת הפנייה המקושרת לאחר מיזוג",
		});
		const first = editor.getByRole("checkbox", {
			name: "סגירה לאחר מיזוג #3 פנייה מקושרת נוספת",
		});
		const second = editor.getByRole("checkbox", {
			name: `סגירה לאחר מיזוג ${unlistedLabel}`,
		});
		expect(primary).toBeChecked();
		expect(first).not.toBeChecked();
		expect(second).toBeChecked();
		fireEvent.click(first);
		expect(first).toBeChecked();
		expect(second).toBeChecked();
		fireEvent.click(second);
		expect(first).toBeChecked();
		expect(second).not.toBeChecked();
		expect(primary).toBeChecked();

		fireEvent.submit(form);
		await waitFor(() =>
			expect(mocks.edit).toHaveBeenCalledWith({
				data: expect.objectContaining({
					id: PRID,
					version: pr.version,
					closeIssue: true,
					issueLinks: [
						{ issueId: additional.id, closeOnMerge: true },
						{ issueId: unlistedId, closeOnMerge: false },
					],
				}),
			}),
		);
	});
	it("labels deterministic authors honestly and explains resumable article merges", async () => {
		mocks.search = { id: PRID };
		pr.author = {
			id: "article-linker",
			name: "article-linker",
			kind: "system",
			isDoradsoft: false,
		};
		pr.changes = [articleChange()];
		show("pr");
		expect(await screen.findByText("כללים אוטומטיים")).toBeInTheDocument();
		expect(screen.getByText(/ההתקדמות נשמרת/)).toBeInTheDocument();
		expect(screen.queryByText(/כל השינויים יוחלו יחד/)).not.toBeInTheDocument();
	});
	it("offers an interrupted article merge for retry or typed recovery while keeping other mutations disabled", async () => {
		mocks.search = { id: PRID };
		pr.articleLinkMerge = {
			id: "intent",
			revision: 1,
			startedAt: pr.updatedAt,
		};
		pr.changes = [articleChange()];
		pr.assignee = { kind: "local_llm" };
		pr.events.push({
			id: "approval",
			kind: "approved",
			actor: owner,
			at: pr.updatedAt,
			body: "reviewed",
			revision: 1,
		});
		show("pr");
		expect(
			await screen.findByRole("heading", {
				name: "מיזוג קישורי המאמר ממתין להשלמה",
			}),
		).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "המשך מיזוג PR" })).toBeEnabled();
		expect(screen.getByRole("button", { name: "בקשת שינויים" })).toBeDisabled();
		expect(
			screen.getByRole("button", { name: "סגירה ללא מיזוג" }),
		).toBeDisabled();
		expect(screen.getByRole("button", { name: "הפעלה נוספת" })).toBeDisabled();
		expect(screen.getByRole("combobox", { name: "אחראי" })).toBeDisabled();
		fireEvent.change(screen.getByLabelText("הוספת תגובה"), {
			target: { value: "הערה מותרת" },
		});
		expect(screen.getByRole("button", { name: "שליחת תגובה" })).toBeEnabled();
		fireEvent.click(screen.getByRole("button", { name: "עריכה וסקירה מחדש" }));
		expect(
			await screen.findByRole("heading", { name: "עריכת הדיון" }),
		).toBeInTheDocument();
		expect(await screen.findByLabelText("מספר מאמר")).toHaveValue("17");
	});
	it("rereads a failed merge's newly reserved version before allowing a retry", async () => {
		mocks.search = { id: PRID };
		pr.author = owner;
		mocks.merge.mockImplementationOnce(async () => {
			pr = {
				...pr,
				version: 2,
				articleLinkMerge: {
					id: "intent",
					revision: 1,
					startedAt: pr.updatedAt,
				},
			};
			throw new Error("Interrupted merge");
		});
		show("pr");
		fireEvent.change(await screen.findByLabelText("הוספת תגובה"), {
			target: { value: "Retained draft" },
		});
		fireEvent.click(screen.getByRole("button", { name: "מיזוג PR" }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Interrupted merge",
		);
		expect(screen.getByLabelText("הוספת תגובה")).toHaveValue("Retained draft");
		fireEvent.click(screen.getByRole("button", { name: "המשך מיזוג PR" }));
		await waitFor(() =>
			expect(mocks.merge).toHaveBeenLastCalledWith({
				data: { id: PRID, version: 2, action: "merge" },
			}),
		);
	});
	it("wires demand catalogue searches through the shared composer", async () => {
		mocks.search = { id: "new" };
		mocks.catalogueTargetSearch.mockResolvedValue({
			items: [{ kind: "parent_child", id: PRID, label: "אברהם → יצחק" }],
			total: 1,
			nextCursor: null,
		});
		mocks.catalogueReferenceSearch.mockResolvedValue({
			items: [{ id: ID, name: "אברהם", entityType: "PERSON" }],
			total: 1,
			nextCursor: null,
		});
		show("pr");
		fireEvent.change(
			await screen.findByLabelText("קשר או זיהוי קיים - חיפוש"),
			{ target: { value: "אב" } },
		);
		await waitFor(() =>
			expect(mocks.catalogueTargetSearch).toHaveBeenCalledWith({
				data: { kind: "parent_child", q: "אב", cursor: 0, limit: 25 },
			}),
		);
		expect(
			await screen.findByRole("option", { name: "אברהם → יצחק" }),
		).toBeInTheDocument();
		fireEvent.change(screen.getByLabelText("סוג שינוי"), {
			target: { value: "metadata" },
		});
		fireEvent.change(await screen.findByLabelText("יישות - חיפוש"), {
			target: { value: "אבר" },
		});
		await waitFor(() =>
			expect(mocks.catalogueReferenceSearch).toHaveBeenCalledWith({
				data: { kind: "entity", q: "אבר", cursor: 0, limit: 25 },
			}),
		);
		expect(
			await screen.findByRole("option", { name: "אברהם (אישים)" }),
		).toBeInTheDocument();
	});
	it("loads an authenticated one-article preview in the normal PR composer", async () => {
		mocks.search = { id: "new" };
		mocks.articlePreview.mockResolvedValue({
			id: "17",
			title: "מאמר לדוגמה",
			state: { perekId: 1 },
			labels: { "perek:1": "בראשית א" },
			references: { dedication: [], moed: [] },
			hasMore: { dedication: false, moed: false },
		});
		show("pr");
		fireEvent.change(await screen.findByLabelText("סוג שינוי"), {
			target: { value: "article_links" },
		});
		fireEvent.change(screen.getByLabelText("מספר מאמר"), {
			target: { value: "17" },
		});
		fireEvent.click(screen.getByRole("button", { name: "טעינת המאמר" }));
		expect(
			await screen.findByRole("link", { name: "מאמר לדוגמה" }),
		).toBeInTheDocument();
		expect(mocks.articlePreview).toHaveBeenCalledWith({ data: "17" });
	});
	it("keeps link discovery inside the shared composer instead of a queue panel", async () => {
		show("pr");
		await screen.findByText("שינוי שם");
		expect(screen.queryByText("איתור קישורים למאמר")).not.toBeInTheDocument();
		expect(screen.queryByLabelText("מספר מאמר לאיתור")).not.toBeInTheDocument();
	});
	it("finds an article by title inside the shared composer", async () => {
		mocks.search = { id: "new" };
		mocks.articleSearch.mockResolvedValue([
			{
				id: "17",
				title: "מאמר לדוגמה",
				perekLabel: "בראשית א",
				authorName: "הרב דוגמה",
			},
		]);
		show("pr");
		fireEvent.change(await screen.findByLabelText("סוג שינוי"), {
			target: { value: "article_links" },
		});
		fireEvent.change(screen.getByLabelText("חיפוש מאמר לפי שם"), {
			target: { value: "לדוגמה" },
		});
		const list = await screen.findByRole("list", {
			name: "תוצאות חיפוש המאמרים",
		});
		expect(mocks.articleSearch).toHaveBeenCalledWith({
			data: { q: "לדוגמה" },
		});
		await act(async () =>
			fireEvent.click(
				within(list).getByRole("button", { name: /מאמר לדוגמה/ }),
			),
		);
		expect(screen.getByLabelText("מספר מאמר")).toHaveValue("17");
		expect(mocks.articlePreview).toHaveBeenCalledWith({ data: "17" });
	});
	it("discovers article links inside the shared composer and opens the ordinary PR", async () => {
		mocks.search = { id: "new" };
		mocks.articleGenerate.mockResolvedValue({
			runId: "discovery",
			outcomes: [],
			prIds: [PRID],
		});
		show("pr");
		fireEvent.change(await screen.findByLabelText("סוג שינוי"), {
			target: { value: "article_links" },
		});
		fireEvent.change(screen.getByLabelText("מספר מאמר"), {
			target: { value: "17" },
		});
		await act(async () =>
			fireEvent.click(
				screen.getByRole("button", { name: "איתור קישורים ופתיחת PR" }),
			),
		);
		await waitFor(() =>
			expect(mocks.navigate).toHaveBeenCalledWith({
				to: "/pr/$number",
				params: { number: String(pr.number) },
				search: {},
			}),
		);
		expect(mocks.articleGenerate).toHaveBeenCalledWith({
			data: {
				articleIds: [17],
				engine: "heuristic",
				force: false,
				dryRun: false,
			},
		});
	});
	it("rejects a discovery result that resolves to an issue instead of a PR", async () => {
		mocks.search = { id: "new" };
		mocks.articleGenerate.mockResolvedValue({
			runId: "discovery",
			outcomes: [],
			prIds: [PRID],
		});
		mocks.resolveId.mockResolvedValue({ id: PRID, kind: "issue", number: 1 });
		show("pr");
		fireEvent.change(await screen.findByLabelText("סוג שינוי"), {
			target: { value: "article_links" },
		});
		fireEvent.change(screen.getByLabelText("מספר מאמר"), {
			target: { value: "17" },
		});
		await act(async () =>
			fireEvent.click(
				screen.getByRole("button", { name: "איתור קישורים ופתיחת PR" }),
			),
		);
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Generated proposal not found",
		);
		expect(mocks.navigate).not.toHaveBeenCalled();
	});
	it("leaves edit mode to show the PR detail when discovery reuses the PR being edited", async () => {
		mocks.search = { id: PRID };
		pr.changes = [articleChange()];
		mocks.articleGenerate.mockResolvedValue({
			runId: "discovery",
			outcomes: [],
			prIds: [PRID],
		});
		show("pr");
		fireEvent.click(await screen.findByRole("button", { name: "עריכה" }));
		expect(
			await screen.findByRole("heading", { name: "עריכת הדיון" }),
		).toBeInTheDocument();
		expect(await screen.findByLabelText("מספר מאמר")).toHaveValue("17");
		await act(async () =>
			fireEvent.click(
				screen.getByRole("button", { name: "איתור קישורים ופתיחת PR" }),
			),
		);
		await waitFor(() =>
			expect(mocks.navigate).toHaveBeenCalledWith({
				to: "/pr/$number",
				params: { number: String(pr.number) },
				search: {},
			}),
		);
		expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
			pr.title,
		);
		expect(
			screen.queryByRole("heading", { name: "עריכת הדיון" }),
		).not.toBeInTheDocument();
	});
	it.each([
		{
			prIds: [],
			error: "article not found",
			message: "לא נמצא מאמר במספר הזה.",
		},
		{
			prIds: [PRID],
			error: "generation failed",
			message: "איתור הקישורים למאמר נכשל. אפשר לנסות שוב.",
		},
	])(
		"reports discovery failure inside the composer before opening any PR: $error",
		async ({ prIds, error, message }) => {
			mocks.search = { id: "new" };
			mocks.articleGenerate.mockResolvedValue({
				runId: "failed-discovery",
				outcomes: [{ articleId: 17, outcome: "error", proposals: [], error }],
				prIds,
			});
			show("pr");
			fireEvent.change(await screen.findByLabelText("סוג שינוי"), {
				target: { value: "article_links" },
			});
			fireEvent.change(screen.getByLabelText("מספר מאמר"), {
				target: { value: "17" },
			});
			await act(async () =>
				fireEvent.click(
					screen.getByRole("button", { name: "איתור קישורים ופתיחת PR" }),
				),
			);
			expect(await screen.findByRole("alert")).toHaveTextContent(message);
			expect(mocks.navigate).not.toHaveBeenCalled();
			expect(screen.getByLabelText("מספר מאמר")).toHaveValue("17");
		},
	);
	it("clears search and assignee filters without retaining empty URL values", async () => {
		mocks.search = { q: "term", assignee: "human" };
		show();
		fireEvent.change(await screen.findByLabelText("חיפוש דיונים"), {
			target: { value: "" },
		});
		fireEvent.change(screen.getByLabelText("סינון לפי אחראי"), {
			target: { value: "" },
		});
		expect(mocks.navigate).toHaveBeenCalledWith(
			expect.objectContaining({
				search: expect.objectContaining({ q: undefined }),
				replace: true,
			}),
		);
		expect(mocks.navigate).toHaveBeenCalledWith(
			expect.objectContaining({
				search: expect.objectContaining({ assignee: undefined }),
			}),
		);
	});
	it("keeps an unsent comment after a non-Error update failure", async () => {
		mocks.search = { id: ID };
		mocks.update.mockRejectedValue("disconnected");
		show();
		fireEvent.change(await screen.findByLabelText("הוספת תגובה"), {
			target: { value: "Retained comment" },
		});
		fireEvent.click(screen.getByRole("button", { name: "שליחת תגובה" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("העדכון נכשל");
		expect(screen.getByLabelText("הוספת תגובה")).toHaveValue(
			"Retained comment",
		);
	});
	it("shows migration history and raw sequences for a legacy proposal with no explicit API version", async () => {
		mocks.search = { id: PRID };
		pr.apiVersion = undefined;
		pr.apiMigrationHistory = [
			{
				id: "failed",
				status: "failed",
				from: 1,
				to: 2,
				at: pr.updatedAt,
				steps: [],
				error: "Retained migration failure",
				sequence: "Original sequence",
			},
			{
				id: "success",
				status: "succeeded",
				from: 2,
				to: 3,
				at: pr.updatedAt,
				steps: [],
				error: null,
				sequence: "Recovered sequence",
			},
			{
				id: "validation",
				status: "failed",
				from: CONTRIBUTION_API_VERSION,
				to: CONTRIBUTION_API_VERSION,
				at: pr.updatedAt,
				steps: [],
				error: "Retained validation failure",
				sequence: "Validated sequence",
			},
		];
		show("pr");
		fireEvent.click(await screen.findByRole("tab", { name: "שינויים 1" }));
		expect(
			screen.getAllByText("רצף הפעולות ממתין לשדרוג").length,
		).toBeGreaterThan(0);
		expect(screen.queryByRole("button", { name: "תיקון הרצף" })).toBeNull();
		expect(screen.getByText("Retained migration failure")).toBeInTheDocument();
		expect(screen.getByText("Original sequence")).toBeInTheDocument();
		expect(screen.getByText("Recovered sequence")).toBeInTheDocument();
		expect(screen.getByText("Validated sequence")).toBeInTheDocument();
		expect(
			screen.queryByText(
				`v${CONTRIBUTION_API_VERSION} → v${CONTRIBUTION_API_VERSION}`,
				{ exact: false },
			),
		).toBeNull();
	});
	it("never starts work from rendering or background reads", async () => {
		mocks.search = { id: ID };
		issue.assignee = { kind: "aws_llm" };
		show();
		expect(
			await screen.findByRole("button", { name: "הפעלה נוספת" }),
		).toBeEnabled();
		expect(mocks.generate).not.toHaveBeenCalled();
		expect(mocks.update).not.toHaveBeenCalled();
	});
	it("cancels a newly opened composer and returns to its queue", async () => {
		mocks.search = { id: "new" };
		show("pr");
		fireEvent.click(await screen.findByRole("button", { name: "ביטול" }));
		expect(mocks.navigate).toHaveBeenCalledWith({
			to: "/",
			search: { tab: "prs" },
		});
	});
	it("navigates a newly saved PR to the PR discussion", async () => {
		mocks.search = { id: "new" };
		mocks.create.mockResolvedValue(pr);
		show("pr");
		fireEvent.change(await screen.findByLabelText("כותרת"), {
			target: { value: "Create entry" },
		});
		fireEvent.change(screen.getByLabelText("תיאור"), {
			target: { value: "Supported shell" },
		});
		fireEvent.change(screen.getByLabelText("סוג שינוי"), {
			target: { value: "entry" },
		});
		fireEvent.change(screen.getByLabelText("שם ייחודי"), {
			target: { value: "new-entry" },
		});
		fireEvent.change(screen.getAllByLabelText("כותרת")[1], {
			target: { value: "New entry" },
		});
		fireEvent.change(screen.getByLabelText("שם תצוגה"), {
			target: { value: "New person" },
		});
		fireEvent.click(screen.getByRole("button", { name: "פתיחת PR" }));
		await waitFor(() =>
			expect(mocks.navigate).toHaveBeenCalledWith({
				to: "/pr/$number",
				params: { number: String(pr.number) },
				search: {},
			}),
		);
	});
	it.each([
		["queued", null, "העבודה נמצאת בתור"],
		["running", new Date(Date.now() + 60000).toISOString(), "הסוכן מטפל בדיון"],
		["running", null, "ממתין לעובד זמין להמשך הטיפול"],
		["completed", null, "הסוכן סיים את העבודה"],
		["failed", null, "עבודת הסוכן נכשלה"],
		["cancelled", null, "עבודת הסוכן בוטלה"],
	])(
		"shows durable workstation generation state %s",
		async (status, leaseExpiresAt, label) => {
			mocks.search = { id: ID };
			issue.assignee = { kind: "local_llm" };
			issue.generation = {
				id: PRID,
				status: status as NonNullable<Contribution["generation"]>["status"],
				requestedAt: issue.createdAt,
				requestedBy: owner.id,
				attempts: 1,
				apiVersion: CONTRIBUTION_API_VERSION,
				worker: status === "queued" ? null : "Workstation",
				model: status === "completed" ? "local-model" : null,
				leaseHash: null,
				leaseExpiresAt,
				claimedVersion: null,
				contextHash: null,
				outputHash: null,
				prIds: status === "completed" ? [PRID] : [],
				error: status === "failed" ? "Invalid model output" : null,
			};
			show();
			expect(await screen.findByText(String(label))).toBeInTheDocument();
			if (status === "failed")
				expect(screen.getByRole("alert")).toHaveTextContent(
					"Invalid model output",
				);
			if (status === "completed")
				expect(screen.getByText("local-model")).toBeInTheDocument();
			if (status === "queued" || (status === "running" && leaseExpiresAt))
				expect(
					screen.getByRole("button", { name: "הפעלה נוספת" }),
				).toBeDisabled();
		},
	);
	it("shows content conflicts and AWS authorship while retaining the proposal for repair", async () => {
		mocks.search = { id: PRID };
		pr.domainConflict = "The cited fact changed";
		pr.author = {
			id: "aws:model",
			name: "AWS model",
			kind: "aws_llm",
			isDoradsoft: false,
		};
		show("pr");
		expect(
			await screen.findByText("The cited fact changed"),
		).toBeInTheDocument();
		expect(
			screen.getByText("AWS LLM", { selector: ".contribution-type" }),
		).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "מיזוג PR" })).toBeDisabled();
	});
	it.each(["open", "closed"] as const)(
		"shows the saved context after an article reference conflict (%s)",
		async (state) => {
			mocks.search = { id: PRID };
			pr.state = state;
			pr.domainConflict = "בחר את המופע מחדש";
			const contentHash = "ab".repeat(32);
			pr.changes = [
				{
					kind: "article_mentions",
					targetId: "42",
					before: { perekId: 1, authorId: 2, existing: [], contentHash },
					after: { contentHash, links: [] },
					labels: { articleTitle: "מאמר לדוגמה" },
				},
			];
			show("pr");
			expect(await screen.findByText("בחר את המופע מחדש")).toBeInTheDocument();
			expect(
				screen.getByText("התצוגה בלשונית השינויים מציגה את ההקשר שנשמר בהצעה."),
			).toBeInTheDocument();
			const repair = screen.queryByRole("button", {
				name: "בחירה מחדש של מופעים",
			});
			if (state === "open") {
				expect(repair).toBeEnabled();
				expect(
					screen.getByText("נדרש תיקון של המופעים לפני הסקירה"),
				).toBeInTheDocument();
			} else {
				expect(repair).not.toBeInTheDocument();
			}
		},
	);

	it("retains stale review snapshots and the pending refresh marker after a content merge", async () => {
		mocks.search = { id: PRID };
		const snapshot = contributionSnapshot({ ...pr, apiVersion: undefined });
		pr.events.push({
			id: "old-review",
			kind: "approved",
			actor: owner,
			at: pr.updatedAt,
			revision: 1,
			body: "Reviewed previous proposal",
			snapshot,
		});
		pr.revision = 2;
		pr.state = "merged";
		pr.rebasePending = true;
		show("pr");
		expect(
			await screen.findByText(/רענון ההשוואות של ההצעות הממתינות נמצא בתור/),
		).toBeInTheDocument();
		expect(screen.getByText("Reviewed previous proposal")).toBeInTheDocument();
		expect(screen.getByText(/גרסה קודמת/)).toBeInTheDocument();
	});
	it("opens the current public article from live and historical evidence after a chapter move", async () => {
		mocks.search = { id: PRID };
		pr.changes = [articleChange()];
		pr.evidence = [
			{
				citation: "מקור במאמר",
				quote: "ציטוט שנשמר",
				url: null,
				note: "",
				articleSource: {
					articleId: "17",
					contentHash: "a".repeat(32),
					spanStart: 10,
					spanEnd: 20,
				},
			},
		];
		const snapshot = contributionSnapshot(pr);
		pr.revisionHistory = [snapshot];
		pr.events.push({
			id: "old-review",
			kind: "approved",
			actor: owner,
			at: pr.updatedAt,
			revision: 1,
			body: "",
			snapshot,
		});
		mocks.detail.mockResolvedValue({
			...pr,
			state: "merged",
			articlePerekIds: { "17": 31 },
		});
		show("pr");
		for (const summary of await screen.findAllByText(/הצגת גרסה 1/))
			fireEvent.click(summary);
		const links = screen.getAllByRole("link", { name: "פתיחת המקור" });
		expect(links).toHaveLength(3);
		for (const link of links)
			expect(link).toHaveAttribute(
				"href",
				`${WEBSITE_BASE}/929/31/17#article-view`,
			);
		expect(snapshot.changes[0].before?.perekId).toBe(1);
	});
	it("loads another keyset page and retains independently computed queue counts", async () => {
		mocks.list.mockImplementation(async ({ data }) => ({
			items: data.before
				? [{ ...issue, id: PRID, number: 1, title: "Older open issue" }]
				: [{ ...issue, number: 600 }],
			nextCursor: data.before ? null : 600,
			counts: { issues: 601, prs: 4, open: 601, closed: 2, all: 603 },
		}));
		show();
		fireEvent.click(
			await screen.findByRole("button", {
				name: "טעינת דיונים נוספים",
			}),
		);
		expect(await screen.findByText("Older open issue")).toBeInTheDocument();
		expect(mocks.list).toHaveBeenLastCalledWith({
			data: {
				kind: "issue",
				state: "open",
				q: undefined,
				assignee: undefined,
				before: 600,
			},
		});
		expect(
			screen.getByRole("link", { name: /Issues 601/ }),
		).toBeInTheDocument();
		expect(
			screen.queryByRole("button", {
				name: "טעינת דיונים נוספים",
			}),
		).not.toBeInTheDocument();
	});
	it("starts raw repair from the version current when editing opens after an assignment", async () => {
		pr.apiVersion = CONTRIBUTION_API_VERSION - 1;
		pr.apiMigration = {
			status: "failed",
			id: "failed-migration",
			from: pr.apiVersion,
			to: CONTRIBUTION_API_VERSION,
			at: pr.updatedAt,
			steps: [],
			error: "Missing adapter",
			sequence: canonicalJson(pr.changes),
		};
		mocks.search = { id: PRID };
		mocks.detail.mockImplementation(async () => structuredClone(pr));
		mocks.update.mockImplementation(async () => {
			pr = { ...pr, version: 2 };
			return structuredClone(pr);
		});
		mocks.recover.mockResolvedValue(pr);
		show("pr");
		fireEvent.click(await screen.findByRole("tab", { name: "שינויים 1" }));
		fireEvent.click(screen.getByRole("button", { name: "שמירת שיוך" }));
		await waitFor(() => expect(mocks.detail).toHaveBeenCalledTimes(2));
		fireEvent.click(screen.getByRole("button", { name: "תיקון הרצף" }));
		fireEvent.click(screen.getByRole("button", { name: "שמירת רצף מתוקן" }));
		await waitFor(() =>
			expect(mocks.recover).toHaveBeenCalledWith({
				data: expect.objectContaining({ version: 2 }),
			}),
		);
	});
	it("exposes the description, evidence and raw operations of prior reviewed revisions", async () => {
		mocks.search = { id: PRID };
		pr.revisionHistory = [
			{
				revision: 1,
				version: 1,
				apiVersion: 1,
				author: alice,
				title: "Original proposal",
				description: "Original rationale",
				evidence: [
					{
						citation: "Original evidence",
						quote: "Original quote",
						url: null,
						note: "",
					},
				],
				changes: pr.changes,
				issueId: ID,
				closeIssue: true,
				at: pr.createdAt,
			},
		];
		show("pr");
		fireEvent.click(await screen.findByText("הצגת גרסה 1 - Alice"));
		expect(screen.getByText("Original rationale")).toBeInTheDocument();
		expect(screen.getByText("Original evidence")).toBeInTheDocument();
		expect(screen.getByText("Original quote")).toBeInTheDocument();
		expect(screen.getByText(/"displayName": "חדש"/)).toBeInTheDocument();
	});
	it("shows the linked issue closing preferences saved in the current and historical revisions", async () => {
		const additional = item({
			id: "00000000-0000-4000-8000-000000000003",
			number: 3,
			title: "פנייה מקושרת נוספת",
		});
		extraRows.push(additional);
		pr.issueLinks = [{ issueId: additional.id, closeOnMerge: false }];
		pr.revisionHistory = [contributionSnapshot(pr)];
		pr.revision = 2;
		pr.version = 2;
		pr.closeIssue = false;
		pr.issueLinks = [{ issueId: additional.id, closeOnMerge: true }];
		mocks.search = { id: PRID };
		show("pr");

		const current = within(
			await screen.findByRole("region", { name: "פניות מקושרות" }),
		);
		const primaryLabel = "#1 בדיקת מקורות";
		const additionalLabel = "#3 פנייה מקושרת נוספת";
		const closes = "סגירה במיזוג";
		const stays = "מצב הפנייה נשמר במיזוג";
		expect(
			current.getByRole("link", { name: primaryLabel }).closest("li"),
		).toHaveTextContent(stays);
		expect(
			current.getByRole("link", { name: additionalLabel }).closest("li"),
		).toHaveTextContent(closes);

		fireEvent.click(screen.getByText("הצגת גרסה 1 - Alice"));
		const historical = within(
			await screen.findByRole("region", {
				name: "פניות מקושרות בגרסה זו",
			}),
		);
		expect(
			historical.getByRole("link", { name: primaryLabel }).closest("li"),
		).toHaveTextContent(closes);
		expect(
			historical.getByRole("link", { name: additionalLabel }).closest("li"),
		).toHaveTextContent(stays);
	});
	it("renders separate queues with creation and filtering controls", async () => {
		show();
		expect(await screen.findByText("בדיקת מקורות")).toBeInTheDocument();
		expect(screen.queryByText("שינוי שם")).not.toBeInTheDocument();
		expect(screen.getByRole("link", { name: "+ פנייה חדשה" })).toHaveAttribute(
			"href",
			"/?id=new&tab=issues",
		);
		fireEvent.change(screen.getByLabelText("חיפוש דיונים"), {
			target: { value: "אברהם" },
		});
		expect(mocks.navigate).toHaveBeenCalledWith(
			expect.objectContaining({
				search: expect.objectContaining({ q: "אברהם" }),
				replace: true,
			}),
		);
		fireEvent.change(screen.getByLabelText("סינון לפי אחראי"), {
			target: { value: "aws_llm" },
		});
		expect(mocks.navigate).toHaveBeenCalledWith(
			expect.objectContaining({
				search: expect.objectContaining({ assignee: "aws_llm" }),
			}),
		);
		fireEvent.click(screen.getByRole("button", { name: /סגורים/ }));
		expect(mocks.navigate).toHaveBeenCalledWith(
			expect.objectContaining({
				search: expect.objectContaining({ state: "closed" }),
			}),
		);
	});
	it("selects visible open rows, confirms bulk close, and retries only stale failures", async () => {
		const second = item({
			id: "00000000-0000-4000-8000-000000000003",
			number: 3,
			title: "פנייה נוספת",
			version: 3,
		});
		const closed = item({
			id: "00000000-0000-4000-8000-000000000004",
			number: 4,
			state: "closed",
			title: "פנייה סגורה",
		});
		extraRows = [second, closed];
		mocks.search = { state: "all" };
		mocks.update.mockImplementation(async ({ data }) => {
			if (data.id === second.id && data.version === 3) {
				second.version = 4;
				throw new Error("הדיון השתנה מאז הבחירה");
			}
			return {
				...issue,
				id: data.id,
				version: data.version + 1,
				state: data.action === "close" ? "closed" : "open",
			};
		});
		show();
		await screen.findByText(issue.title);

		fireEvent.click(
			screen.getByRole("checkbox", {
				name: "בחירת כל הדיונים הפתוחים המוצגים",
			}),
		);
		expect(screen.getByText("נבחרו 2 דיונים פתוחים")).toBeInTheDocument();
		expect(
			screen.getByRole("checkbox", { name: `בחירת דיון #${closed.number}` }),
		).toBeDisabled();
		fireEvent.click(
			screen.getByRole("checkbox", { name: `בחירת דיון #${issue.number}` }),
		);
		expect(screen.getByText("נבחרו 1 דיונים פתוחים")).toBeInTheDocument();
		fireEvent.click(
			screen.getByRole("checkbox", { name: `בחירת דיון #${issue.number}` }),
		);
		fireEvent.click(screen.getByRole("button", { name: "ניקוי בחירה" }));
		expect(screen.getByText("נבחרו 0 דיונים פתוחים")).toBeInTheDocument();
		const selectAll = screen.getByRole("checkbox", {
			name: "בחירת כל הדיונים הפתוחים המוצגים",
		});
		fireEvent.click(selectAll);
		fireEvent.click(selectAll);
		expect(screen.getByText("נבחרו 0 דיונים פתוחים")).toBeInTheDocument();
		fireEvent.click(selectAll);
		expect(screen.getByText("נבחרו 2 דיונים פתוחים")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "סגירה מרובה" }));
		expect(await screen.findByText("אישור סגירה מרובה")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "ביטול" }));
		expect(mocks.update).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "סגירה מרובה" }));
		fireEvent.click(
			await screen.findByRole("button", { name: "סגירת 2 דיונים" }),
		);

		expect(
			await screen.findByText("1 דיונים עודכנו בהצלחה."),
		).toBeInTheDocument();
		expect(mocks.update).toHaveBeenCalledTimes(2);
		expect(mocks.update).toHaveBeenCalledWith({
			data: { id: issue.id, version: issue.version, action: "close" },
		});
		expect(screen.getByText(/נכשל: #3/)).toHaveTextContent(
			"הדיון השתנה מאז הבחירה",
		);
		expect(
			screen.getByRole("checkbox", { name: `בחירת דיון #${second.number}` }),
		).toBeChecked();
		expect(
			screen.getByRole("checkbox", { name: `בחירת דיון #${issue.number}` }),
		).not.toBeChecked();

		fireEvent.click(
			screen.getByRole("button", { name: "ניסיון חוזר לשורות שנכשלו" }),
		);
		await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(3));
		expect(mocks.update).toHaveBeenLastCalledWith({
			data: { id: second.id, version: 4, action: "close" },
		});
		expect(
			await screen.findByText("1 דיונים עודכנו בהצלחה."),
		).toBeInTheDocument();
	});

	it("uses PR-specific wording in the bulk-close confirmation", async () => {
		show("pr");
		await screen.findByText(pr.title);
		fireEvent.click(
			screen.getByRole("checkbox", { name: `בחירת דיון #${pr.number}` }),
		);
		fireEvent.click(screen.getByRole("button", { name: "סגירה מרובה" }));
		expect(
			await screen.findByText(/הפעולה תסגור 1 הצעות ללא מיזוג/),
		).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "ביטול" }));
		expect(mocks.update).not.toHaveBeenCalled();
	});

	it("requires a human assignee name before bulk assignment", async () => {
		show();
		await screen.findByText(issue.title);
		fireEvent.click(
			screen.getByRole("checkbox", { name: `בחירת דיון #${issue.number}` }),
		);
		fireEvent.change(screen.getByLabelText("אחראי"), {
			target: { value: "human" },
		});
		const assign = screen.getByRole("button", { name: "שיוך מרובה" });
		expect(assign).toBeDisabled();
		fireEvent.change(screen.getByLabelText("שם משתמש אחראי"), {
			target: { value: "doradsoft" },
		});
		expect(assign).toBeEnabled();
		fireEvent.click(assign);
		expect(
			await screen.findByText("1 דיונים עודכנו בהצלחה."),
		).toBeInTheDocument();
		expect(mocks.update).toHaveBeenCalledExactlyOnceWith({
			data: {
				id: issue.id,
				version: issue.version,
				action: "assign",
				assignee: { kind: "human", id: "doradsoft", name: "doradsoft" },
			},
		});
	});

	it("bulk assigns selected rows and explains when assignment starts agent work", async () => {
		const second = item({
			id: "00000000-0000-4000-8000-000000000003",
			number: 3,
			title: "פנייה נוספת",
		});
		extraRows = [second];
		show();
		await screen.findByText(issue.title);
		fireEvent.click(
			screen.getByRole("checkbox", { name: `בחירת דיון #${second.number}` }),
		);
		fireEvent.change(screen.getByLabelText("אחראי"), {
			target: { value: "aws_llm" },
		});
		expect(
			screen.getByText("שיוך לסוכן מפעיל עבודה אוטומטית על כל דיון נבחר."),
		).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "שיוך מרובה" }));
		expect(
			await screen.findByText("1 דיונים עודכנו בהצלחה."),
		).toBeInTheDocument();
		expect(mocks.update).toHaveBeenCalledExactlyOnceWith({
			data: {
				id: second.id,
				version: second.version,
				action: "assign",
				assignee: { kind: "aws_llm" },
			},
		});
	});

	it("retries a failed bulk assignment with its original agent assignee", async () => {
		const second = item({
			id: "00000000-0000-4000-8000-000000000003",
			number: 3,
			title: "פנייה נוספת",
		});
		extraRows = [second];
		let failOnce = true;
		mocks.update.mockImplementation(async ({ data }) => {
			if (failOnce) {
				failOnce = false;
				throw "stale row";
			}
			return { ...second, id: data.id, version: data.version + 1 };
		});
		show();
		await screen.findByText(issue.title);
		fireEvent.click(
			screen.getByRole("checkbox", { name: `בחירת דיון #${second.number}` }),
		);
		fireEvent.change(screen.getByLabelText("אחראי"), {
			target: { value: "aws_llm" },
		});
		fireEvent.click(screen.getByRole("button", { name: "שיוך מרובה" }));
		expect(await screen.findByText("לא עודכן אף דיון.")).toBeInTheDocument();
		expect(screen.getByText(/נכשל: #3/)).toHaveTextContent("העדכון נכשל");
		fireEvent.click(
			screen.getByRole("button", { name: "ניסיון חוזר לשורות שנכשלו" }),
		);
		expect(
			await screen.findByText("1 דיונים עודכנו בהצלחה."),
		).toBeInTheDocument();
		expect(mocks.update).toHaveBeenLastCalledWith({
			data: {
				id: second.id,
				version: second.version,
				action: "assign",
				assignee: { kind: "aws_llm" },
			},
		});
	});

	it("summarizes mention additions, removals, empty command lists, and create/delete operations", async () => {
		const mentionBefore = {
			links: [
				null,
				[],
				{ spanStart: 1, spanEnd: 2, entryId: "entry-a" },
				{ spanStart: 3, spanEnd: 4 },
			],
		};
		const mentionAfter = {
			existing: [
				{ spanStart: 1, spanEnd: 2, entryId: "entry-a" },
				{ spanStart: 5, spanEnd: 6, entryId: "entry-b" },
			],
		};
		pr.changes = [
			{
				kind: "article_mentions",
				targetId: "17",
				before: mentionBefore,
				after: mentionAfter,
				labels: { "entry-a": "אברהם", "entryId:entry-b": "יצחק" },
			},
			{
				kind: "article_mentions",
				targetId: "17",
				before: {
					links: [{ spanStart: 1, spanEnd: 2, entryId: "entry-a" }],
				},
				after: {
					links: [{ spanStart: 1, spanEnd: 2, entryId: "entry-a" }],
				},
				labels: {},
			},
			{
				kind: "article_mentions",
				targetId: "17",
				before: null,
				after: {
					links: [{ spanStart: 7, spanEnd: 8, entryId: "unlabeled" }],
				},
				labels: {},
			},
			{
				kind: "article_links",
				targetId: "17",
				before: {},
				after: { commands: [] },
				labels: {},
			},
			{
				kind: "article_links",
				targetId: "17",
				before: {},
				after: {},
				labels: {},
			},
			{
				kind: "metadata",
				targetId: "created",
				before: null,
				after: { displayName: "חדש" },
				labels: {},
			},
			{
				kind: "metadata",
				targetId: "deleted",
				before: { displayName: "ישן" },
				after: null,
				labels: {},
			},
			null,
			{
				kind: "custom_kind",
				targetId: "fallback",
				before: {},
				after: { value: 1 },
				labels: {},
			},
		] as Contribution["changes"];
		mocks.search = { id: PRID };
		show("pr");
		expect(
			await screen.findByText(/הוספת 1 קישורים לתנכפדיה \(אברהם, יצחק\)/),
		).toBeInTheDocument();
		expect(screen.getByText(/הסרת 1 קישורים לתנכפדיה/)).toBeInTheDocument();
		expect(
			screen.getByText("שינוי: הוספת 1 קישורים לתנכפדיה"),
		).toBeInTheDocument();
		expect(screen.getByText(/עדכון קישורים לתנכפדיה/)).toBeInTheDocument();
		expect(screen.getByText(/עדכון קישורי מאמר/)).toBeInTheDocument();
		expect(screen.getByText(/יצירת/)).toBeInTheDocument();
		expect(screen.getByText(/מחיקת/)).toBeInTheDocument();
	});

	it("ignores malformed non-array change data while grouping list rows", async () => {
		pr.changes = null as unknown as Contribution["changes"];
		show("pr");
		expect(await screen.findByText(pr.title)).toBeInTheDocument();
		expect(screen.queryByText(/רשומה:/)).not.toBeInTheDocument();
	});

	it("separates affected records from proposed operations and links article destinations", async () => {
		pr.changes = [articleChange()];
		(pr as ContributionDetail).articlePerekIds = { "17": 1 };
		mocks.search = { id: PRID };
		show("pr");

		expect(
			await screen.findByText(/רשומה: מאמר · מאמר לדוגמה/),
		).toBeInTheDocument();
		expect(screen.getByText(/שינוי: 1 פעולות קישור במאמר/)).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "באתר" })).toHaveAttribute(
			"href",
			`${WEBSITE_BASE}/929/1/17#article-view`,
		);
		expect(screen.getByRole("link", { name: "בניהול" })).toHaveAttribute(
			"href",
			"/articles/17",
		);
	});

	it("renders failed migrations gray and shows the original sequence instead of a visual diff", async () => {
		pr.apiVersion = CONTRIBUTION_API_VERSION - 1;
		pr.apiMigration = {
			status: "failed",
			id: "failed-migration",
			from: CONTRIBUTION_API_VERSION - 1,
			to: CONTRIBUTION_API_VERSION,
			at: pr.updatedAt,
			steps: [],
			error: "Missing adapter",
			sequence: canonicalJson(pr.changes),
		};
		mocks.search = { id: PRID };
		show("pr");
		expect(
			await screen.findByRole("button", { name: "מיזוג PR" }),
		).toBeDisabled();
		expect(screen.getByRole("button", { name: "עריכה" })).toBeDisabled();
		expect(
			screen.getByRole("button", { name: "אישור השינויים" }),
		).toBeDisabled();
		expect(screen.getByText("Missing adapter")).toBeInTheDocument();
		expect(
			screen.getAllByText("couldn't migrate to latest API").length,
		).toBeGreaterThan(0);
		expect(screen.getByText(/API v\d+ → v\d+/)).toHaveTextContent(
			`API v${CONTRIBUTION_API_VERSION - 1} → v${CONTRIBUTION_API_VERSION}`,
		);
		fireEvent.click(screen.getByRole("tab", { name: "שינויים 1" }));
		expect(screen.getByText("רצף פעולות לשחזור ידני")).toBeInTheDocument();
		expect(screen.queryByRole("table")).not.toBeInTheDocument();
		expect(document.querySelector("pre")?.textContent).toContain(
			'"displayName": "חדש"',
		);
	});
	it("marks a newer sequence in the list as needing browser reload", async () => {
		pr.apiVersion = CONTRIBUTION_API_VERSION + 1;
		show("pr");
		expect(await screen.findByText("נדרש רענון הדף")).toBeInTheDocument();
		expect(screen.getByText(pr.title).closest("article")).toHaveClass(
			"incompatible",
		);
	});
	it.each([false, true])(
		"offers a reload for a newer sequence with no failed receipt (successful receipt %s)",
		async (hasReceipt) => {
			pr.apiVersion = CONTRIBUTION_API_VERSION + 1;
			if (hasReceipt)
				pr.apiMigration = {
					status: "succeeded",
					id: "successful-migration",
					from: CONTRIBUTION_API_VERSION,
					to: pr.apiVersion,
					at: pr.updatedAt,
					steps: [],
					error: null,
					sequence: canonicalJson(pr.changes),
				};
			mocks.search = { id: PRID, view: "changes" };
			show("pr");
			const reloadButton = await screen.findByRole("button", {
				name: "רענון הדף",
			});
			expect(reloadButton).toBeEnabled();
			const reload = vi.fn();
			vi.stubGlobal(
				"window",
				Object.create(window, { location: { value: { reload } } }),
			);
			try {
				fireEvent.click(reloadButton);
				expect(reload).toHaveBeenCalledOnce();
			} finally {
				vi.unstubAllGlobals();
			}
			expect(screen.getByRole("button", { name: "עריכה" })).toBeDisabled();
			expect(screen.getByRole("button", { name: "מיזוג PR" })).toBeDisabled();
			expect(screen.queryByText("couldn't migrate to latest API")).toBeNull();
			expect(screen.queryByText("רצף פעולות לשחזור ידני")).toBeNull();
			expect(screen.queryByRole("table")).toBeNull();
		},
	);
	it.each(["closed", "merged"] as const)(
		"keeps a %s proposal's newer saved sequence available after rollback",
		async (state) => {
			pr.state = state;
			pr.apiVersion = CONTRIBUTION_API_VERSION + 1;
			mocks.search = { id: PRID, view: "changes" };
			show("pr");
			expect(await screen.findByText("רצף פעולות לשחזור ידני")).toBeVisible();
			expect(screen.getByText(`API v${pr.apiVersion}`)).toBeVisible();
			expect(screen.queryByRole("button", { name: "רענון הדף" })).toBeNull();
			expect(screen.queryByRole("button", { name: "תיקון הרצף" })).toBeNull();
			expect(document.querySelector("pre")?.textContent).toContain(
				'"displayName": "חדש"',
			);
		},
	);
	it("keeps the actual failure visible when the repair target needs a newer browser", async () => {
		pr.apiMigration = {
			status: "failed",
			id: "future-version-failure",
			from: CONTRIBUTION_API_VERSION,
			to: CONTRIBUTION_API_VERSION + 1,
			at: pr.updatedAt,
			steps: [],
			error: "Unsupported published contract",
			sequence: canonicalJson(pr.changes),
		};
		mocks.search = { id: PRID, view: "changes" };
		show("pr");
		expect(
			await screen.findByText("Unsupported published contract"),
		).toBeVisible();
		expect(screen.getByRole("button", { name: "רענון הדף" })).toBeEnabled();
		expect(screen.queryByRole("button", { name: "תיקון הרצף" })).toBeNull();
	});
	it("shows malformed recorded input in raw repair even with no recorded reason", async () => {
		pr.changes = [null as unknown as Contribution["changes"][number]];
		pr.evidence[0].url = null;
		pr.apiMigration = {
			status: "failed",
			id: "invalid-operation",
			from: CONTRIBUTION_API_VERSION,
			to: CONTRIBUTION_API_VERSION,
			at: pr.updatedAt,
			steps: [],
			error: "",
			sequence: "[null]",
		};
		mocks.search = { id: PRID };
		show("pr");
		expect(await screen.findByText("לא נשמר פירוט על הכשל.")).toBeVisible();
		expect(screen.getByText("ציטוט")).toBeVisible();
		fireEvent.click(screen.getByRole("tab", { name: "שינויים 1" }));
		expect(document.querySelector("pre")?.textContent).toContain("null");
		expect(screen.getByRole("button", { name: "תיקון הרצף" })).toBeEnabled();
		expect(screen.getByRole("button", { name: "עריכה" })).toBeDisabled();
		expect(screen.queryByRole("table")).toBeNull();
	});
	it.each([
		{ labels: null, citation: "פרק 1 פסוק ב" },
		{
			labels: { "1:2:1:1": "בראשית א ב", invalid: 123 },
			citation: "בראשית א ב",
		},
	])(
		"uses the normal place editor for recoverable stored input ($citation)",
		async ({ labels, citation }) => {
			pr.changes = [
				{
					kind: "place_profile",
					targetId: ID,
					before: null,
					after: {
						entry: { title: "תל", uniqueName: "תל", displayName: "תל" },
						identification: null,
						occurrences: [
							{
								perekId: 1,
								pasukNumber: 2,
								segmentStart: 1,
								segmentEnd: 1,
								text: "תל",
							},
						],
					},
					labels:
						labels as unknown as Contribution["changes"][number]["labels"],
				},
			];
			pr.apiMigration = {
				status: "failed",
				id: "same-version-failure",
				from: CONTRIBUTION_API_VERSION,
				to: CONTRIBUTION_API_VERSION,
				at: pr.updatedAt,
				steps: [],
				error: "Noncanonical place profile base",
				sequence: canonicalJson(pr.changes),
			};
			pr.evidence[0].citation = citation;
			pr.evidence[0].url = null;
			mocks.detail.mockResolvedValue({ ...pr, canEditMigrationSequence: true });
			mocks.edit.mockResolvedValue(pr);
			mocks.search = { id: PRID };
			show("pr");
			const edit = await screen.findByRole("button", {
				name: "תיקון בעורך חזותי",
			});
			expect(edit).toBeEnabled();
			expect(
				screen.getByText("Noncanonical place profile base"),
			).toBeInTheDocument();
			expect(
				screen.getByText(`API v${CONTRIBUTION_API_VERSION}`),
			).toBeVisible();
			expect(screen.queryByText(/API v\d+ → v\d+/)).toBeNull();
			expect(screen.getByRole("button", { name: "מיזוג PR" })).toBeDisabled();
			if (labels)
				expect(
					screen.getByRole("link", { name: "פתיחת המקור" }),
				).toHaveAttribute("href", `${WEBSITE_BASE}/929/1#pasuk-2`);
			fireEvent.click(screen.getByRole("tab", { name: "שינויים 1" }));
			expect(screen.queryByRole("table")).toBeNull();
			fireEvent.click(edit);
			const title = await screen.findByLabelText("כותרת הערך");
			expect(title).toHaveValue("תל");
			expect(screen.getByText(citation, { exact: false })).toBeVisible();
			fireEvent.change(title, { target: { value: "תל בית שמש" } });
			fireEvent.submit(screen.getByRole("form", { name: "טופס הצעת שינוי" }));
			await waitFor(() =>
				expect(mocks.edit).toHaveBeenCalledWith({
					data: expect.objectContaining({
						id: PRID,
						version: pr.version,
						changes: [
							expect.objectContaining({
								kind: "place_profile",
								after: expect.objectContaining({
									entry: {
										title: "תל בית שמש",
										uniqueName: "תל",
										displayName: "תל",
									},
								}),
							}),
						],
					}),
				}),
			);
			expect(mocks.recover).not.toHaveBeenCalled();
		},
	);
	it("keeps a raw repair draft on errors and submits a validated-current-version recovery", async () => {
		pr.apiMigration = {
			status: "failed",
			id: "unparseable-sequence",
			from: CONTRIBUTION_API_VERSION,
			to: CONTRIBUTION_API_VERSION,
			at: pr.updatedAt,
			steps: [],
			error: "Unsupported API sequence",
			sequence: canonicalJson(pr.changes),
		};
		mocks.search = { id: PRID };
		mocks.recover.mockRejectedValueOnce(new Error("Invalid operation"));
		show("pr");
		fireEvent.click(await screen.findByRole("tab", { name: "שינויים 1" }));
		expect(screen.getByRole("button", { name: "עריכה" })).toBeDisabled();
		expect(screen.getByText("Unsupported API sequence")).toBeVisible();
		fireEvent.click(screen.getByRole("button", { name: "תיקון הרצף" }));
		const field = screen.getByLabelText("רצף פעולות לשחזור");
		const raw = JSON.stringify(pr.changes);
		fireEvent.change(field, { target: { value: raw } });
		const form = field.closest("form");
		if (!form) throw new Error("Recovery form missing");
		fireEvent.submit(form);
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Invalid operation",
		);
		expect(field).toHaveValue(raw);
		expect(mocks.recover).toHaveBeenCalledWith({
			data: {
				id: PRID,
				version: 1,
				apiVersion: CONTRIBUTION_API_VERSION,
				sequence: pr.changes,
			},
		});
	});
	it("explains migrated PRs whose obsolete operations were all removed", async () => {
		pr.author = owner;
		pr.changes = [];
		pr.apiMigration = {
			status: "succeeded",
			id: "successful-migration",
			from: 1,
			to: 1,
			at: pr.updatedAt,
			steps: [],
			error: null,
			sequence: "[]",
		};
		mocks.search = { id: PRID };
		show("pr");
		fireEvent.click(await screen.findByRole("tab", { name: "שינויים 0" }));
		expect(screen.getByText(/השדרוג הסיר פעולות/)).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "מיזוג PR" })).toBeEnabled();
	});
	it("filters by search and assignment while preserving deep-link search state", async () => {
		mocks.search = { q: "missing", assignee: "local_llm" };
		show();
		expect(
			await screen.findByText("לא נמצאו דיונים מתאימים"),
		).toBeInTheDocument();
	});
	it("finds named subjects by type and applies a stable PR queue filter", async () => {
		mocks.search = {
			q: "שינוי",
			state: "all",
			assignee: "unassigned",
			issueId: ID,
		};
		mocks.subjectSearch.mockResolvedValue([
			{ kind: "article", id: "42", label: "מאמר על משה" },
		]);
		show("pr");

		fireEvent.click(
			screen.getByRole("button", { name: "סינון לפי יעד השינוי" }),
		);
		const picker = within(
			screen.getByRole("region", { name: "בחירת יעד השינוי" }),
		);
		const subjectInput = picker.getByRole("searchbox", {
			name: "חיפוש יעד שינוי",
		});
		fireEvent.change(subjectInput, { target: { value: "מ" } });
		expect(picker.getByText("אפשר לחפש החל משני תווים.")).toBeVisible();
		expect(mocks.subjectSearch).not.toHaveBeenCalled();
		fireEvent.change(picker.getByRole("combobox", { name: "סוג יעד השינוי" }), {
			target: { value: "article" },
		});
		fireEvent.change(subjectInput, { target: { value: "משה" } });
		const result = await picker.findByRole("button", { name: /מאמר על משה/ });
		expect(mocks.subjectSearch).toHaveBeenCalledWith({
			data: { q: "משה", kind: "article" },
		});
		fireEvent.click(result);
		expect(
			screen.queryByRole("region", { name: "בחירת יעד השינוי" }),
		).not.toBeInTheDocument();
		expect(mocks.navigate).toHaveBeenCalledWith({
			to: "/",
			search: {
				q: "שינוי",
				state: "all",
				assignee: "unassigned",
				issueId: ID,
				subject: "article:42",
				tab: "prs",
			},
		});
	});

	it("shows distinct loading, failed, and empty states for searches across subject types", async () => {
		mocks.subjectSearch
			.mockRejectedValueOnce(new Error("Temporary lookup failure"))
			.mockResolvedValueOnce([]);
		show("pr");
		fireEvent.click(
			screen.getByRole("button", { name: "סינון לפי יעד השינוי" }),
		);
		const picker = within(
			screen.getByRole("region", { name: "בחירת יעד השינוי" }),
		);
		const input = picker.getByRole("searchbox", { name: "חיפוש יעד שינוי" });
		fireEvent.change(input, { target: { value: "  מקום  " } });
		expect(picker.getByRole("status")).toHaveTextContent("מחפש יעדים");
		expect(await picker.findByRole("alert")).toHaveTextContent(
			"חיפוש היעדים נכשל.",
		);
		expect(mocks.subjectSearch).toHaveBeenLastCalledWith({
			data: { q: "מקום", kind: undefined },
		});

		fireEvent.change(input, { target: { value: "מקום אחר" } });
		expect(picker.queryByRole("alert")).not.toBeInTheDocument();
		expect(await picker.findByText("לא נמצאו יעדים מתאימים.")).toBeVisible();
		expect(mocks.subjectSearch).toHaveBeenLastCalledWith({
			data: { q: "מקום אחר", kind: undefined },
		});
	});

	it("visually distinguishes address results from same-named entries and preserves the chosen address", async () => {
		mocks.subjectSearch.mockResolvedValue([
			{ kind: "address", id: "משה-רבנו", label: "משה" },
			{ kind: "entry", id: ID, label: "משה" },
		]);
		show("pr");
		fireEvent.click(
			screen.getByRole("button", { name: "סינון לפי יעד השינוי" }),
		);
		const picker = within(
			screen.getByRole("region", { name: "בחירת יעד השינוי" }),
		);
		fireEvent.change(
			picker.getByRole("searchbox", { name: "חיפוש יעד שינוי" }),
			{
				target: { value: "משה" },
			},
		);
		const address = await picker.findByRole("button", { name: /כתובת ערך/ });
		const entry = picker.getByRole("button", { name: /ערך בתנכפדיה/ });
		expect(address).toHaveTextContent("משה-רבנו");
		expect(entry.textContent).not.toContain(ID);
		fireEvent.click(address);
		expect(mocks.navigate).toHaveBeenLastCalledWith({
			to: "/",
			search: { subject: "address:משה-רבנו", tab: "prs" },
		});
		expect(
			validateContributionHomeSearch({
				tab: "prs",
				subject: "address:משה-רבנו",
			}).subject,
		).toBe("address:משה-רבנו");
	});

	it("preserves a named subject across state changes, PR detail and the queue back link", async () => {
		const subject = { kind: "entity", id: ID };
		const filters = {
			state: "all",
			q: "שינוי",
			assignee: "unassigned",
			subject: `entity:${ID}`,
		};
		mocks.search = filters;
		mocks.subjectSearch.mockResolvedValue([{ ...subject, label: "משה" }]);
		extraRows.push(
			item({
				...pr,
				id: "00000000-0000-4000-8000-000000000003",
				number: 3,
				title: "שינוי אחר",
				changes: [],
			}),
		);
		const queue = show("pr");
		const link = await screen.findByRole("link", { name: pr.title });
		expect(
			screen.queryByRole("link", { name: "שינוי אחר" }),
		).not.toBeInTheDocument();
		expect(
			await screen.findByRole("button", { name: "ישות · משה" }),
		).toBeVisible();
		expect(mocks.subjectSearch).toHaveBeenCalledWith({
			data: { q: "", selected: subject },
		});
		expect(mocks.list).toHaveBeenCalledWith({
			data: {
				kind: "pr",
				q: filters.q,
				state: filters.state,
				assignee: filters.assignee,
				subject,
			},
		});
		fireEvent.click(screen.getByRole("button", { name: /פתוחים 1/ }));
		expect(mocks.navigate).toHaveBeenCalledWith({
			to: "/",
			search: { ...filters, state: "open", tab: "prs" },
		});
		fireEvent.click(
			screen.getByRole("button", { name: "ניקוי סינון לפי יעד השינוי" }),
		);
		expect(mocks.navigate).toHaveBeenLastCalledWith({
			to: "/",
			search: { ...filters, subject: undefined, tab: "prs" },
		});

		const destination = new URL(
			link.getAttribute("href") ?? "",
			"https://fixture.invalid",
		);
		expect(destination.pathname).toBe(`/pr/${pr.number}`);
		expect(Object.fromEntries(destination.searchParams)).toEqual(filters);
		queue.unmount();
		mocks.search = {
			...Object.fromEntries(destination.searchParams),
			id: PRID,
		};
		show("pr");
		const back = await screen.findByRole("link", { name: /חזרה לרשימה/ });
		const returnUrl = new URL(
			back.getAttribute("href") ?? "",
			"https://fixture.invalid",
		);
		expect(Object.fromEntries(returnUrl.searchParams)).toEqual({
			...filters,
			tab: "prs",
		});
		expect(mocks.list).toHaveBeenLastCalledWith({ data: { relatedTo: PRID } });
	});

	it("carries the exact subject through a PR queue page cursor", async () => {
		const subject = { kind: "article", id: "79" };
		mocks.search = { subject: "article:79" };
		mocks.list.mockImplementation(async ({ data }) => ({
			items: data.before
				? [{ ...pr, number: 2, title: "הצעה נוספת במאמר" }]
				: [{ ...pr, id: ID, number: 1600 }],
			nextCursor: data.before ? null : 1600,
			counts: { issues: 3, prs: 1600, open: 2, closed: 3, all: 5 },
		}));
		show("pr");
		fireEvent.click(
			await screen.findByRole("button", { name: "טעינת דיונים נוספים" }),
		);
		expect(
			await screen.findByRole("link", { name: "הצעה נוספת במאמר" }),
		).toBeVisible();
		expect(mocks.list).toHaveBeenLastCalledWith({
			data: {
				kind: "pr",
				state: "open",
				q: undefined,
				assignee: undefined,
				subject,
				before: 1600,
			},
		});
		expect(screen.getByRole("button", { name: /פתוחים 2/ })).toBeVisible();
	});

	it("shows closed and merged items under the closed filter", async () => {
		mocks.search = { state: "closed" };
		pr.state = "merged";
		show("pr");
		expect(await screen.findByText("שינוי שם")).toBeInTheDocument();
	});
	it("reports no matching PRs for an ordinary subject filter and ignores it on Issues", async () => {
		mocks.search = { subject: "article:42" };
		const prQueue = show("pr");
		expect(await screen.findByText("לא נמצאו דיונים מתאימים")).toBeVisible();
		prQueue.unmount();
		show();
		expect(
			await screen.findByRole("link", { name: issue.title }),
		).toBeVisible();
		expect(
			screen.queryByRole("button", { name: /סינון לפי יעד השינוי/ }),
		).not.toBeInTheDocument();
		expect(mocks.list).toHaveBeenLastCalledWith({
			data: { kind: "issue", state: "open", q: undefined, assignee: undefined },
		});
	});

	it("has informative empty states for both queues", async () => {
		mocks.list.mockResolvedValue({
			items: [],
			nextCursor: null,
			counts: { issues: 0, prs: 0, open: 0, closed: 0, all: 0 },
		});
		show("pr");
		expect(await screen.findByText("השינוי הבא מתחיל כאן")).toBeInTheDocument();
	});
	it("shows request errors and supports refreshing", async () => {
		mocks.list.mockRejectedValue(new Error("Database unavailable"));
		show();
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Database unavailable",
		);
		fireEvent.click(screen.getByRole("button", { name: "ניסיון נוסף" }));
		await waitFor(() =>
			expect(mocks.list.mock.calls.length).toBeGreaterThan(1),
		);
	});
	it("renders description, evidence, timeline and linked PRs", async () => {
		mocks.search = { id: ID };
		extraRows.push(
			item({
				...pr,
				id: "00000000-0000-4000-8000-000000000003",
				number: 3,
				title: "הצעה שמוזגה",
				state: "merged",
			}),
			item({
				...pr,
				id: "00000000-0000-4000-8000-000000000004",
				number: 4,
				title: "הצעה שנסגרה",
				state: "closed",
			}),
			item({
				...pr,
				id: "00000000-0000-4000-8000-000000000005",
				number: 5,
				title: "הצעה שדורשת תיקון",
				apiVersion: CONTRIBUTION_API_VERSION + 1,
			}),
		);
		issue.events.push({
			id: "comment",
			kind: "comment",
			actor: owner,
			body: "הערה חשובה",
			at: issue.createdAt,
			revision: 1,
		});
		show();
		expect(await screen.findByText("תיאור מפורט")).toBeInTheDocument();
		expect(screen.getByText("הערה חשובה")).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "פתיחת המקור" })).toHaveAttribute(
			"href",
			"https://example.com/",
		);
		expect(
			await screen.findByRole("link", { name: /#2 שינוי שם/ }),
		).toHaveAttribute(
			"href",
			`/pr/${pr.number}?issueId=${issue.id}&state=all&view=changes`,
		);
		const linked = within(
			screen.getByRole("region", { name: "הצעות השינוי של הפנייה" }),
		);
		expect(linked.getByText("מוזג", { exact: true })).toBeVisible();
		expect(linked.getByText("סגור", { exact: true })).toBeVisible();
		expect(linked.getByText("נדרש רענון הדף")).toBeVisible();
	});
	it("opens an issue's filtered PR queue and carries the filters back from Changes", async () => {
		const unrelated = item({
			...pr,
			id: "00000000-0000-4000-8000-000000000003",
			number: 3,
			title: `${pr.title} ללא פנייה מקושרת`,
			issueId: null,
		});
		extraRows.push(unrelated);
		const filters = {
			issueId: ID,
			state: "all",
			q: pr.title,
			assignee: "unassigned",
		};
		mocks.search = filters;
		const queue = show("pr");
		const link = await screen.findByRole("link", { name: pr.title });
		expect(screen.queryByRole("link", { name: unrelated.title })).toBeNull();
		expect(mocks.list).toHaveBeenCalledWith({
			data: {
				relatedTo: ID,
				kind: "pr",
				state: "all",
				q: pr.title,
				assignee: "unassigned",
			},
		});
		const destination = new URL(
			link.getAttribute("href") ?? "",
			"https://fixture.invalid",
		);
		expect(destination.pathname).toBe(`/pr/${pr.number}`);
		expect(Object.fromEntries(destination.searchParams)).toEqual({
			...filters,
			view: "changes",
		});
		queue.unmount();
		mocks.search = {
			...Object.fromEntries(destination.searchParams),
			id: PRID,
		};
		show("pr");
		expect(
			await screen.findByRole("tabpanel", { name: "שינויים 1" }),
		).toBeVisible();
		const back = screen.getByRole("link", { name: /חזרה לרשימה/ });
		const returnUrl = new URL(
			back.getAttribute("href") ?? "",
			"https://fixture.invalid",
		);
		expect(Object.fromEntries(returnUrl.searchParams)).toEqual({
			...filters,
			tab: "prs",
		});
	});
	it("shows new linked PRs after the detail poll receives the agent receipt", async () => {
		mocks.search = { id: ID };
		const counts = { issues: 1, prs: 1, open: 1, closed: 0, all: 1 };
		mocks.list.mockResolvedValue({ items: [issue], counts, nextCursor: null });
		show();
		await screen.findByText(issue.description);
		expect(
			screen.queryByRole("region", { name: "הצעות השינוי של הפנייה" }),
		).toBeNull();
		mocks.list.mockResolvedValue({
			items: [pr, issue],
			counts,
			nextCursor: null,
		});
		client.setQueryData(["contribution", ID], {
			...issue,
			generation: completedJob({ prIds: [PRID] }),
		});
		expect(
			await screen.findByRole("link", { name: /#2 שינוי שם/ }),
		).toBeVisible();
		expect(mocks.list).toHaveBeenCalledTimes(2);
	});
	it("loads the related list once on cold visits to an issue with a completed job", async () => {
		mocks.search = { id: ID };
		let showIssue: (item: Contribution) => void = () => undefined;
		mocks.detail.mockReturnValue(
			new Promise<Contribution>((resolve) => {
				showIssue = resolve;
			}),
		);
		show();
		expect(await screen.findByText("טוען דיון...")).toBeVisible();
		expect(mocks.list).not.toHaveBeenCalled();
		await act(async () =>
			showIssue({
				...issue,
				generation: completedJob({ prIds: [PRID] }),
			}),
		);
		expect(
			await screen.findByRole("link", { name: /#2 שינוי שם/ }),
		).toBeVisible();
		expect(mocks.list).toHaveBeenCalledTimes(1);
	});
	it("does not open a new linked PR for a closed issue, including a direct composer URL", async () => {
		issue.state = "closed";
		mocks.search = { issueId: ID, state: "all" };
		const queue = show("pr");
		expect(
			await screen.findByRole("link", { name: /#1 בדיקת מקורות/ }),
		).toBeVisible();
		expect(screen.queryByRole("link", { name: "+ PR חדש" })).toBeNull();
		queue.unmount();
		mocks.search = { id: "new", issueId: ID, state: "all" };
		show("pr");
		expect(
			await screen.findByText("אפשר לפתוח PR מקושר רק לפנייה פתוחה."),
		).toBeVisible();
		expect(screen.queryByRole("form", { name: "טופס הצעת שינוי" })).toBeNull();
	});
	it("still edits an existing proposal from its issue-scoped Changes link", async () => {
		mocks.search = { id: PRID, issueId: ID, view: "changes" };
		issue.state = "closed";
		show("pr");
		fireEvent.click(await screen.findByRole("button", { name: "עריכה" }));
		expect(
			await screen.findByRole("form", { name: "טופס הצעת שינוי" }),
		).toBeVisible();
	});
	it("links agent events from Changes to Discussion in the same filtered queue", async () => {
		mocks.search = {
			id: PRID,
			issueId: ID,
			view: "changes",
			q: "שינוי",
			state: "all",
		};
		pr.generation = completedJob({ triggerEventIds: ["event"] });
		show("pr");
		const link = await screen.findByRole("link", { name: "אירוע 1" });
		const destination = new URL(
			link.getAttribute("href") ?? "",
			"https://fixture.invalid",
		);
		expect(destination.hash).toBe("#contribution-event-event");
		expect(destination.pathname).toBe(`/pr/${pr.number}`);
		expect(Object.fromEntries(destination.searchParams)).toEqual({
			issueId: ID,
			q: "שינוי",
			state: "all",
		});
	});
	it("looks up a cold contribution-event fragment after the discussion mounts", async () => {
		mocks.search = { id: PRID, issueId: ID };
		mocks.hash = "contribution-event-event";
		const findElement = vi.spyOn(document, "getElementById");
		try {
			show("pr");
			await screen.findByRole("tabpanel", { name: /תיאור ודיון/ });
			expect(findElement).toHaveBeenCalledWith(mocks.hash);
			expect(
				findElement.mock.results.find(
					(_, index) => findElement.mock.calls[index][0] === mocks.hash,
				)?.value,
			).toBeInstanceOf(HTMLElement);
		} finally {
			findElement.mockRestore();
		}
	});
	it("submits comments and explicit assignment changes", async () => {
		mocks.search = { id: ID };
		show();
		await screen.findByText("תיאור מפורט");
		fireEvent.change(screen.getByLabelText("הוספת תגובה"), {
			target: { value: "מידע חדש" },
		});
		fireEvent.click(screen.getByRole("button", { name: "שליחת תגובה" }));
		await waitFor(() =>
			expect(mocks.update).toHaveBeenCalledWith({
				data: expect.objectContaining({
					id: ID,
					action: "comment",
					body: "מידע חדש",
				}),
			}),
		);
		fireEvent.change(screen.getByLabelText("אחראי", { exact: true }), {
			target: { value: "aws_llm" },
		});
		fireEvent.click(
			screen.getByRole("button", { name: "שמירת שיוך והפעלת סוכן" }),
		);
		await waitFor(() =>
			expect(mocks.update).toHaveBeenCalledWith({
				data: expect.objectContaining({
					action: "assign",
					assignee: { kind: "aws_llm" },
				}),
			}),
		);
	});
	it("shows rejected mutations with the server's actionable reason", async () => {
		mocks.search = { id: ID };
		mocks.update.mockRejectedValue(new Error("Reload before retrying"));
		show();
		await screen.findByText("תיאור מפורט");
		fireEvent.click(screen.getByRole("button", { name: "סגירה ללא מיזוג" }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Reload before retrying",
		);
	});
	describe("agent review handoff in the PR discussion", () => {
		const review = {
			id: "review",
			kind: "changes_requested",
			actor: owner,
			body: "Review feedback",
			at: "2026-11-14T12:00:00Z",
			revision: 1,
		} as const;
		const handoff = {
			...review,
			id: "handoff",
			kind: "generation_queued",
			body: "",
			run: {
				jobId: PRID,
				agentId: ID,
				bundleVersion: "v1",
				model: "review-model",
			},
			agentReviewHandoff: {
				reviewEventId: review.id,
				agentName: "Review agent",
				enqueued: true,
			},
		} as const;
		const clarification = {
			...review,
			id: "clarification",
			kind: "agent_response",
			actor: { ...alice, name: "Review agent", kind: "local_llm" },
			body: "The agent requested clarification",
			run: { ...handoff.run, jobId: "clarification-job" },
			responses: [
				{
					commentId: review.id,
					status: "needs_input",
					body: "Which title should I use?",
				},
			],
		} satisfies Contribution["events"][number];
		it("shows a separate history node, exact queue place, and later running status", async () => {
			mocks.search = { id: PRID };
			const detail: ContributionDetail = {
				...pr,
				events: [...pr.events, review, handoff],
				generation: completedJob({
					status: "queued",
					agentId: ID,
					triggerEventIds: [review.id],
				}),
				agentRunStatus: {
					id: PRID,
					status: "queued",
					queuePosition: 3,
					agentName: "Review agent",
				},
			};
			mocks.detail.mockResolvedValue(detail);
			show("pr");
			const history = await screen.findByRole("region", {
				name: "היסטוריית הדיון",
			});
			const node = within(history).getByText("Review agent").closest("article");
			expect(node).toHaveTextContent("שינויים נשלחו לסוכן Review agent");
			expect(node).toHaveTextContent("מקום 3 בתור");
			expect(
				within(history).getByText("Review feedback").closest("article"),
			).not.toBe(node);
			client.setQueryData(["contribution", PRID], {
				...detail,
				agentRunStatus: {
					...detail.agentRunStatus,
					status: "running",
					queuePosition: null,
				},
			});
			expect(
				await within(history).findByText("הסוכן מטפל בדיון"),
			).toBeVisible();
		});
		it("recognizes historic handoffs from before dedicated review metadata", async () => {
			mocks.search = { id: PRID };
			pr.events.push(
				review,
				{
					...handoff,
					agentReviewHandoff: undefined,
					body: "המשימה נשלחה לסוכן המשויך",
				},
				{
					...review,
					id: "response",
					kind: "agent_response",
					body: "Agent answered",
					run: handoff.run,
				},
			);
			show("pr");
			const history = await screen.findByRole("region", {
				name: "היסטוריית הדיון",
			});
			expect(within(history).getByText("הסוכן הגיב")).toBeVisible();
		});
		it("shows stale queued work on a merged PR as cancelled and stops polling it", async () => {
			mocks.search = { id: PRID };
			const detail: ContributionDetail = {
				...pr,
				state: "merged",
				events: [...pr.events, review, handoff],
				generation: completedJob({ status: "queued", agentId: ID }),
				agentRunStatus: {
					id: PRID,
					status: "queued",
					queuePosition: 3,
					agentName: "Review agent",
				},
			};
			mocks.detail.mockResolvedValue(detail);
			vi.useFakeTimers();
			try {
				show("pr");
				await act(async () => vi.advanceTimersByTimeAsync(4000));
				const history = screen.getByRole("region", { name: "היסטוריית הדיון" });
				expect(within(history).getByText("עבודת הסוכן בוטלה")).toBeVisible();
				expect(within(history).queryByText("מקום 3 בתור")).toBeNull();
				const sidebar = screen.getByRole("region", { name: "פעילות הסוכן" });
				expect(within(sidebar).getByText("עבודת הסוכן בוטלה")).toBeVisible();
				expect(mocks.detail).toHaveBeenCalledOnce();
			} finally {
				vi.useRealTimers();
			}
		});
		function defaultReviewerRequest() {
			mocks.search = { id: PRID };
			pr.events.push(review);
			pr.provenance = {
				provider: "contribution_agent",
				model: "review-model",
				promptVersion: "v1",
			};
			pr.author = {
				id: `agent:${ID}`,
				name: "Review agent",
				kind: "local_llm",
				isDoradsoft: false,
			};
			pr.assignee = { kind: "human", id: "doradsoft", name: "doradsoft" };
		}
		it("redispatches the existing review and shows the returned reply", async () => {
			defaultReviewerRequest();
			mocks.update.mockImplementationOnce(async () => {
				const queued: ContributionDetail = {
					...pr,
					version: 2,
					assignee: { kind: "local_llm", agentId: ID },
					events: [...pr.events, handoff],
					generation: completedJob({
						status: "queued",
						agentId: ID,
						triggerEventIds: [review.id],
					}),
					agentRunStatus: {
						id: PRID,
						status: "queued",
						queuePosition: 2,
						agentName: "Review agent",
					},
				};
				pr = queued;
				return queued;
			});
			show("pr");
			const history = await screen.findByRole("region", {
				name: "היסטוריית הדיון",
			});
			expect(
				within(history).getByText("השינויים טרם נשלחו לסוכן."),
			).toBeVisible();
			fireEvent.click(
				within(history).getByRole("button", { name: "שליחה חוזרת לסוכן" }),
			);
			await waitFor(() =>
				expect(mocks.update).toHaveBeenCalledExactlyOnceWith({
					data: {
						id: PRID,
						version: 1,
						action: "redispatch_review",
						reviewEventId: review.id,
					},
				}),
			);
			expect(await within(history).findByText("מקום 2 בתור")).toBeVisible();
			expect(within(history).getAllByText(review.body)).toHaveLength(1);
			expect(
				within(history).queryByRole("button", { name: "שליחה חוזרת לסוכן" }),
			).toBeNull();

			const finished: ContributionDetail = {
				...pr,
				events: [
					...pr.events,
					{
						...review,
						id: "reply",
						kind: "agent_response",
						actor: pr.author,
						body: "Title updated in the proposal",
						run: handoff.run,
						responses: [
							{
								commentId: review.id,
								status: "addressed",
								body: "Applied the requested title",
							},
						],
					},
				],
				generation: completedJob({
					agentId: ID,
					triggerEventIds: [review.id],
				}),
				agentRunStatus: {
					id: PRID,
					status: "completed",
					queuePosition: null,
					agentName: "Review agent",
				},
			};
			pr = finished;
			client.setQueryData(["contribution", PRID], finished);
			expect(
				await within(history).findByText("Title updated in the proposal"),
			).toBeVisible();
			expect(
				within(history).getByText("Applied the requested title"),
			).toBeVisible();
			expect(within(history).getByText("הסוכן סיים את העבודה")).toBeVisible();
		});
		it("keeps the original review retryable when a follow-up to a clarification fails", async () => {
			mocks.search = { id: PRID };
			pr.assignee = { kind: "local_llm", agentId: ID };
			pr.events.push(
				review,
				clarification,
				{
					...review,
					id: "clarification-reply",
					kind: "comment",
					body: "Use the title from the review",
				},
				handoff,
			);
			pr.generation = completedJob({
				status: "failed",
				agentId: ID,
				triggerEventIds: [review.id],
				error: "Worker returned an invalid title",
			});
			mocks.update.mockRejectedValueOnce(new Error("The agent is unavailable"));
			show("pr");
			const history = await screen.findByRole("region", {
				name: "היסטוריית הדיון",
			});
			expect(within(history).getByText("עבודת הסוכן נכשלה")).toBeVisible();
			expect(within(history).getByRole("alert")).toHaveTextContent(
				"Worker returned an invalid title",
			);
			const button = within(history).getByRole("button", {
				name: "שליחה חוזרת לסוכן",
			});
			fireEvent.click(button);
			expect(
				await within(history).findByText("The agent is unavailable"),
			).toBeVisible();
			expect(button).toBeEnabled();
			expect(within(history).getAllByText(review.body)).toHaveLength(1);
		});
		it("hides redispatch while the current job awaits human clarification", async () => {
			mocks.search = { id: PRID };
			pr.assignee = { kind: "local_llm", agentId: ID };
			pr.events.push(review, handoff, { ...clarification, run: handoff.run });
			pr.generation = completedJob({
				status: "needs_input",
				agentId: ID,
				triggerEventIds: [review.id],
				result: {
					outcome: "clarification",
					summary: clarification.body,
					addressedCommentIds: [],
					pendingCommentIds: [review.id],
					revision: pr.revision,
					changed: false,
				},
			});
			show("pr");
			await screen.findByRole("button", { name: "בקשת שינויים" });
			const history = await screen.findByRole("region", {
				name: "היסטוריית הדיון",
			});
			expect(within(history).getByText("הסוכן ממתין להבהרה")).toBeVisible();
			expect(
				within(history).queryByRole("button", { name: "שליחה חוזרת לסוכן" }),
			).toBeNull();
		});
		it("keeps redispatch restricted to the reviewer", async () => {
			defaultReviewerRequest();
			mocks.session.mockResolvedValue(alice);
			show("pr");
			expect(
				await screen.findByText("השינויים טרם נשלחו לסוכן."),
			).toBeVisible();
			expect(
				screen.queryByRole("button", { name: "שליחה חוזרת לסוכן" }),
			).toBeNull();
		});
	});
	it("opens the typed changes tab and requires owner approval before merging", async () => {
		mocks.search = { id: PRID };
		show("pr");
		await screen.findByText("תיאור מפורט");
		expect(screen.getByRole("button", { name: "מיזוג PR" })).toBeDisabled();
		fireEvent.change(screen.getByLabelText("הוספת תגובה"), {
			target: { value: "תגובה נפרדת שטרם נשלחה" },
		});
		const changes = screen.getByRole("tab", { name: /שינויים/ });
		fireEvent.click(changes);
		fireEvent.click(changes);
		expect(mocks.navigate).toHaveBeenCalledTimes(1);
		expect(screen.getByText("ישן")).toBeInTheDocument();
		expect(screen.getByText("חדש")).toBeInTheDocument();
		const note = screen.getByLabelText("הערת סקירה (אופציונלית)");
		fireEvent.change(note, {
			target: { value: "הערת סקירה גלויה" },
		});
		mocks.update.mockRejectedValueOnce(new Error("צריך לטעון את ההצעה מחדש"));
		fireEvent.click(screen.getByRole("button", { name: "אישור השינויים" }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"צריך לטעון את ההצעה מחדש",
		);
		expect(note).toHaveValue("הערת סקירה גלויה");
		fireEvent.click(screen.getByRole("button", { name: "אישור השינויים" }));
		await waitFor(() => expect(note).toHaveValue(""));
		await waitFor(() =>
			expect(mocks.update).toHaveBeenNthCalledWith(2, {
				data: expect.objectContaining({
					action: "approve",
					body: "הערת סקירה גלויה",
				}),
			}),
		);
		fireEvent.click(screen.getByRole("button", { name: "בקשת שינויים" }));
		await waitFor(() =>
			expect(mocks.update).toHaveBeenCalledWith({
				data: expect.objectContaining({ action: "request_changes", body: "" }),
			}),
		);
		fireEvent.click(screen.getByRole("tab", { name: /תיאור ודיון/ }));
		expect(screen.getByLabelText("הוספת תגובה")).toHaveValue(
			"תגובה נפרדת שטרם נשלחה",
		);
	});
	it("keeps controls for a different change available while choosing all alias targets", async () => {
		mocks.search = { id: PRID, view: "changes" };
		pr.changes = [
			{
				kind: "alias_mapping",
				targetId: ID,
				before: { name: "כינוי", targets: [{ entryId: ID, label: "שם קודם" }] },
				after: {
					name: "כינוי",
					targets: [
						{ entryId: ID, label: "שם קודם" },
						{ entryId: PRID, label: "יעד חדש" },
					],
				},
				labels: { [PRID]: "יישות אחרת" },
			},
			{
				kind: "metadata",
				targetId: PRID,
				before: { displayName: "ישנה" },
				after: { displayName: "חדשה" },
				labels: {},
			},
		];
		show("pr");
		const member = await screen.findByRole("checkbox", {
			name: /^הסרת היעד.*יעד חדש/,
		});
		const property = screen.getByRole("checkbox", {
			name: "הסרת הערך המוצע עבור יעדי הכינוי",
		});
		const other = screen.getByRole("checkbox", { name: /^הסרת שינוי 2 / });
		fireEvent.click(member);
		expect(member).toBeChecked();
		fireEvent.click(property);
		expect(member).not.toBeChecked();
		expect(member).toBeDisabled();
		expect(other).toBeEnabled();
		fireEvent.click(other);
		expect(other).toBeChecked();
	});

	it("explains why a held draft cannot be approved or merged", async () => {
		mocks.search = { id: PRID, view: "changes" };
		const change = pr.changes[0];
		pr.changes = [];
		pr.reviewDraft = {
			changes: [change],
			replacements: [
				{
					kind: change.kind,
					targetId: change.targetId,
					property: "displayName",
				},
			],
		};
		show("pr");
		expect(
			await screen.findByRole("heading", { name: "נדרשים ערכים חלופיים" }),
		).toBeVisible();
		expect(
			screen.getByRole("button", { name: "אישור השינויים" }),
		).toBeDisabled();
		expect(screen.getByRole("button", { name: "מיזוג PR" })).toBeDisabled();
	});

	it("dismisses selected place facts while keeping their original revision identity", async () => {
		mocks.search = { id: PRID, view: "changes" };
		const first = {
			perekId: 51,
			pasukNumber: 11,
			segmentStart: 12,
			segmentEnd: 12,
			text: "פִּתֹ֖ם",
		};
		const second = { ...first, segmentStart: 14, segmentEnd: 14 };
		pr.changes = [
			{
				kind: "place_profile",
				targetId: ID,
				before: null,
				after: {
					entry: { title: "פתם", uniqueName: "פתם", displayName: "פתם" },
					occurrences: [first, second],
					identification: {
						modernName: "טאניס",
						latitude: 30.975,
						longitude: 31.88337,
						basis: "commentary",
						citation: "תרגום ירושלמי",
						coordinateCitation: "אטלס",
					},
				},
				labels: { "51:11:12:12": "שמות א יא", "51:11:14:14": "שמות א יא" },
			},
		];
		pr.events.push({
			id: "approval",
			kind: "approved",
			actor: owner,
			body: "",
			at: pr.createdAt,
			revision: pr.revision,
		});
		show("pr");
		const begin = await screen.findByRole("button", {
			name: "בחירת שינויים להסרה",
		});
		const merge = screen.getByRole("button", { name: "מיזוג PR" });
		expect(merge).toBeEnabled();
		fireEvent.click(begin);
		expect(merge).toBeDisabled();
		fireEvent.click(screen.getByRole("tab", { name: /תיאור ודיון/ }));
		expect(merge).toBeDisabled();
		fireEvent.click(screen.getByRole("tab", { name: /שינויים/ }));
		const whole = screen.getByRole("checkbox", { name: /^הסרת שינוי 1/ });
		const firstWord = screen.getByRole("checkbox", { name: /12-12/ });
		const secondWord = screen.getByRole("checkbox", { name: /14-14/ });
		const identification = screen.getByRole("checkbox", {
			name: /הסרת הזיהוי והקואורדינטות/,
		});
		const remove = screen.getByRole("button", { name: "הסרת השינויים שנבחרו" });
		expect(remove).toBeDisabled();
		fireEvent.click(firstWord);
		fireEvent.click(whole);
		expect(firstWord).not.toBeChecked();
		expect(secondWord).toBeDisabled();
		expect(identification).toBeDisabled();
		fireEvent.click(whole);
		fireEvent.click(firstWord);
		fireEvent.click(screen.getByRole("button", { name: "ביטול הבחירה" }));
		expect(merge).toBeEnabled();
		fireEvent.click(
			screen.getByRole("button", { name: "בחירת שינויים להסרה" }),
		);
		expect(screen.getByRole("checkbox", { name: /12-12/ })).not.toBeChecked();
		fireEvent.click(screen.getByRole("checkbox", { name: /12-12/ }));
		act(() => {
			pr = { ...pr, version: 2 };
			client.setQueryData(["contribution", PRID], pr);
		});
		await screen.findByRole("button", { name: "בחירת שינויים להסרה" });
		expect(merge).toBeEnabled();
		fireEvent.click(
			screen.getByRole("button", { name: "בחירת שינויים להסרה" }),
		);
		expect(screen.getByRole("checkbox", { name: /12-12/ })).not.toBeChecked();
		fireEvent.click(screen.getByRole("checkbox", { name: /14-14/ }));
		fireEvent.click(
			screen.getByRole("checkbox", { name: /הסרת הזיהוי והקואורדינטות/ }),
		);
		fireEvent.click(
			screen.getByRole("button", { name: "הסרת השינויים שנבחרו" }),
		);
		await waitFor(() =>
			expect(mocks.update).toHaveBeenCalledWith({
				data: {
					id: PRID,
					version: 2,
					revision: 1,
					action: "dismiss_changes",
					dismissals: [
						{
							kind: "place_occurrence",
							changeIndex: 0,
							occurrenceKey: "51:11:14:14",
						},
						{ kind: "place_identification", changeIndex: 0 },
					],
				},
			}),
		);
		expect(mocks.merge).not.toHaveBeenCalled();
		await screen.findByRole("button", { name: "בחירת שינויים להסרה" });
	});

	it("shows the dismissed selection and source revision in the discussion", async () => {
		mocks.search = { id: PRID };
		pr.revision = 3;
		pr.events.push({
			id: "dismissal",
			kind: "changes_dismissed",
			actor: owner,
			body: "הקישור הוסר לאחר סקירה",
			at: pr.updatedAt,
			revision: 3,
			dismissal: {
				fromRevision: 2,
				dismissals: [
					{
						kind: "place_occurrence",
						changeIndex: 0,
						occurrenceKey: "51:11:12:12",
					},
					{ kind: "place_identification", changeIndex: 0 },
				],
			},
		});
		show("pr");
		expect(
			await screen.findByText("הקישור הוסר לאחר סקירה"),
		).toBeInTheDocument();
		expect(screen.getByText(/הסיר שינויים מההצעה/)).toBeInTheDocument();
		expect(screen.getByText("2 נבחרו להסרה מגרסה 2")).toBeInTheDocument();
	});

	it("preserves an unsent dismissal reason and clears a submitted one", async () => {
		mocks.search = { id: PRID, view: "changes" };
		show("pr");
		fireEvent.click(
			await screen.findByRole("button", { name: "בחירת שינויים להסרה" }),
		);
		fireEvent.click(screen.getByRole("checkbox", { name: /^הסרת שינוי 1/ }));
		const reason = screen.getByLabelText("הערת סקירה (אופציונלית)");
		fireEvent.change(reason, { target: { value: "השם כבר מופיע" } });
		const dismiss = screen.getByRole("button", {
			name: "הסרת השינויים שנבחרו",
		});
		mocks.update.mockRejectedValueOnce(new Error("Update unavailable"));
		fireEvent.click(dismiss);
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Update unavailable",
		);
		expect(reason).toHaveValue("השם כבר מופיע");
		fireEvent.click(dismiss);
		await waitFor(() => expect(reason).toHaveValue(""));
		expect(mocks.update).toHaveBeenLastCalledWith({
			data: expect.objectContaining({
				action: "dismiss_changes",
				body: "השם כבר מופיע",
			}),
		});
		fireEvent.click(screen.getByRole("button", { name: "אישור השינויים" }));
		await waitFor(() =>
			expect(mocks.update).toHaveBeenLastCalledWith({
				data: expect.objectContaining({ action: "approve", body: "" }),
			}),
		);
	});

	it("hides dismissal controls from contributors", async () => {
		mocks.search = { id: PRID, view: "changes" };
		mocks.session.mockResolvedValue(alice);
		show("pr");
		await screen.findByText("חדש");
		expect(
			screen.queryByRole("button", { name: "בחירת שינויים להסרה" }),
		).not.toBeInTheDocument();
	});

	it("merges a doradsoft-authored PR without asking for another review", async () => {
		mocks.search = { id: PRID };
		pr.author = owner;
		show("pr");
		await screen.findByText("תיאור מפורט");
		expect(
			screen.queryByRole("button", { name: "אישור השינויים" }),
		).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "מיזוג PR" }));
		await waitFor(() =>
			expect(mocks.merge).toHaveBeenCalledWith({
				data: expect.objectContaining({ id: PRID, version: 1 }),
			}),
		);
	});
	it.each([
		["queued", null],
		["running", "2099-01-01T00:00:00Z"],
		["running", "2000-01-01T00:00:00Z"],
	] as const)(
		"blocks an approved PR while the assigned agent pass is %s even if its lease expired",
		async (status, leaseExpiresAt) => {
			mocks.search = { id: PRID };
			pr.assignee = { kind: "local_llm" };
			pr.events.push({
				id: "approval",
				kind: "approved",
				actor: owner,
				body: "Approved",
				at: pr.createdAt,
				revision: 1,
			});
			pr.generation = {
				id: "job",
				status,
				leaseExpiresAt,
				requestedAt: pr.createdAt,
				requestedBy: owner.id,
				attempts: 1,
				apiVersion: CONTRIBUTION_API_VERSION,
				worker: null,
				model: null,
				leaseHash: null,
				claimedVersion: null,
				contextHash: null,
				outputHash: null,
				prIds: [],
				error: null,
			};
			show("pr");
			expect(
				await screen.findByRole("heading", {
					name: "ממתין לסיום הטיפול של הסוכן",
				}),
			).toBeInTheDocument();
			const merge = screen.getByRole("button", { name: "מיזוג PR" });
			expect(merge).toBeDisabled();
			expect(merge.closest("section")).not.toHaveClass("ready");
			const rerun = screen.getByRole("button", { name: "הפעלה נוספת" });
			if (leaseExpiresAt?.startsWith("2000")) expect(rerun).toBeEnabled();
			else expect(rerun).toBeDisabled();
		},
	);
	it("hides owner approval actions from other editors", async () => {
		mocks.search = { id: PRID };
		mocks.session.mockResolvedValue(alice);
		show("pr");
		await screen.findByText("תיאור מפורט");
		expect(
			screen.queryByRole("button", { name: "אישור השינויים" }),
		).not.toBeInTheDocument();
		expect(screen.getByRole("button", { name: "מיזוג PR" })).toBeDisabled();
	});
	it.each(["local_llm", "aws_llm"] as const)(
		"offers a secondary rerun for the persisted %s assignment",
		async (kind) => {
			mocks.search = { id: ID };
			issue.assignee = { kind };
			show();
			fireEvent.click(
				await screen.findByRole("button", { name: "הפעלה נוספת" }),
			);
			await waitFor(() =>
				expect(mocks.update).toHaveBeenCalledWith({
					data: expect.objectContaining({
						id: ID,
						version: 1,
						action: "run_agent",
					}),
				}),
			);
			expect(mocks.generate).not.toHaveBeenCalled();
		},
	);
	it("keeps evidence and manual proposal creation available to an assigned issue", async () => {
		mocks.search = { id: ID };
		issue.evidence = [];
		issue.assignee = { kind: "aws_llm" };
		show();
		expect(await screen.findByText(/טרם נוספו מקורות/)).toBeInTheDocument();
		expect(
			screen.getByRole("link", { name: "פתיחת PR ידנית" }),
		).toHaveAttribute("href", `/?id=new&issueId=${ID}&tab=prs`);
		expect(
			screen.queryByRole("button", { name: "יצירת PRs עם AWS LLM" }),
		).not.toBeInTheDocument();
	});
	it("shows immutable comment-resolution receipts on a PR and keeps owner review required", async () => {
		mocks.search = { id: PRID };
		pr.assignee = { kind: "aws_llm" };
		pr.events.push(
			{
				id: "human-comment",
				kind: "comment",
				actor: alice,
				body: "Keep this original request",
				at: pr.createdAt,
				revision: 1,
			},
			{
				id: "response",
				kind: "agent_response",
				actor: { ...alice, kind: "aws_llm", name: "Agent" },
				body: "Updated proposal",
				at: pr.createdAt,
				revision: 2,
				responses: [
					{
						commentId: "human-comment",
						status: "addressed",
						body: "Corrected the date in the proposal",
					},
				],
				run: {
					jobId: "job",
					agentId: "agent",
					bundleVersion: "v2",
					model: "model",
				},
			},
		);
		show("pr");
		expect(
			await screen.findByText("Keep this original request"),
		).toBeInTheDocument();
		expect(
			screen.getByText("Corrected the date in the proposal"),
		).toBeInTheDocument();
		expect(
			screen.getByRole("link", { name: "התייחסות להערה" }),
		).toHaveAttribute("href", "#contribution-event-human-comment");
		expect(screen.getByRole("button", { name: "מיזוג PR" })).toBeDisabled();
		expect(screen.getByText(/תגובה חדשה תפעיל/)).toBeInTheDocument();
		fireEvent.change(screen.getByLabelText("הוספת תגובה"), {
			target: { value: "Please check another source" },
		});
		fireEvent.click(screen.getByRole("button", { name: "שליחת תגובה" }));
		await waitFor(() =>
			expect(mocks.update).toHaveBeenCalledWith({
				data: expect.objectContaining({
					action: "comment",
					body: "Please check another source",
				}),
			}),
		);
		expect(mocks.generate).not.toHaveBeenCalled();
	});
	it("renders closed discussions and allows reopening", async () => {
		mocks.search = { id: ID };
		issue.state = "closed";
		show();
		await screen.findByText("תיאור מפורט");
		fireEvent.click(screen.getByRole("button", { name: "פתיחה מחדש" }));
		await waitFor(() =>
			expect(mocks.update).toHaveBeenCalledWith({
				data: expect.objectContaining({ action: "reopen" }),
			}),
		);
	});
	it("displays merged PRs and provenance without merge controls", async () => {
		mocks.search = { id: PRID };
		pr.state = "merged";
		pr.author = { ...alice, kind: "local_llm", name: "model" };
		pr.provenance = {
			model: "qwen",
			provider: "local_llm",
			promptVersion: "v1",
		};
		show("pr");
		expect(await screen.findByText("ההצעה מוזגה בהצלחה")).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "מיזוג PR" }),
		).not.toBeInTheDocument();
		expect(screen.getByText("qwen")).toBeInTheDocument();
	});
	it("creates an issue from the linked form and navigates to its detail", async () => {
		mocks.search = { id: "new" };
		show();
		await screen.findByRole("form");
		fireEvent.change(screen.getByLabelText("כותרת"), {
			target: { value: "חדש" },
		});
		fireEvent.change(screen.getByLabelText("תיאור"), {
			target: { value: "תיאור חדש" },
		});
		fireEvent.submit(screen.getByRole("form"));
		await waitFor(() => expect(mocks.create).toHaveBeenCalled());
		expect(mocks.navigate).toHaveBeenCalledWith({
			to: "/issue/$number",
			params: { number: String(issue.number) },
			search: {},
		});
	});
	it("edits an issue using its current optimistic version", async () => {
		mocks.search = { id: ID };
		show();
		fireEvent.click(await screen.findByRole("button", { name: "עריכה" }));
		await screen.findByRole("form");
		fireEvent.change(screen.getByLabelText("כותרת"), {
			target: { value: "מעודכן" },
		});
		fireEvent.submit(screen.getByRole("form"));
		await waitFor(() =>
			expect(mocks.edit).toHaveBeenCalledWith({
				data: expect.objectContaining({ id: ID, version: 1, title: "מעודכן" }),
			}),
		);
	});
	it("preserves an unsent comment across a background issue refresh", async () => {
		mocks.search = { id: ID };
		show();
		const field = await screen.findByLabelText("הוספת תגובה");
		fireEvent.change(field, { target: { value: "טיוטה שלא נשלחה" } });
		issue = { ...issue, version: 2 };
		await client.invalidateQueries({ queryKey: ["contribution", ID] });
		await waitFor(() =>
			expect(mocks.detail.mock.calls.length).toBeGreaterThan(1),
		);
		expect(screen.getByLabelText("הוספת תגובה")).toHaveValue("טיוטה שלא נשלחה");
	});
	it("waits for the linked issue before initializing a manual PR's title and evidence", async () => {
		mocks.search = { id: "new", issueId: ID };
		let finish: (value: Contribution) => void = () => {};
		mocks.detail.mockReturnValue(
			new Promise<Contribution>((resolve) => {
				finish = resolve;
			}),
		);
		show("pr");
		expect(await screen.findByText("טוען נתונים לטופס...")).toBeInTheDocument();
		expect(screen.queryByRole("form")).not.toBeInTheDocument();
		await waitFor(() => expect(mocks.catalogue).toHaveBeenCalled());
		finish(issue);
		expect(await screen.findByLabelText("כותרת")).toHaveValue(issue.title);
		expect(screen.getByLabelText("הפניה למקור")).toHaveValue("בראשית א א");
		expect(screen.getByLabelText("ציטוט רלוונטי")).toHaveValue("ציטוט");
		fireEvent.change(screen.getByLabelText("כותרת"), {
			target: { value: "My manual draft" },
		});
		issue = { ...issue, version: 2, title: "Another editor's issue title" };
		mocks.detail.mockResolvedValue(issue);
		await client.invalidateQueries({ queryKey: ["contribution", ID] });
		expect(screen.getByLabelText("כותרת")).toHaveValue("My manual draft");
	});
	it("exposes a linked-issue failure and retries without opening a contextless composer", async () => {
		mocks.search = { id: "new", issueId: ID };
		mocks.detail
			.mockRejectedValueOnce(new Error("Linked issue unavailable"))
			.mockResolvedValue(issue);
		show("pr");
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Linked issue unavailable",
		);
		expect(screen.queryByRole("form")).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "ניסיון נוסף" }));
		expect(await screen.findByLabelText("כותרת")).toHaveValue(issue.title);
		expect(screen.getByLabelText("הפניה למקור")).toHaveValue("בראשית א א");
	});
	it("preserves a dirty assignment and its base version through a concurrent assignment update", async () => {
		mocks.search = { id: ID };
		show();
		fireEvent.change(await screen.findByLabelText("אחראי", { exact: true }), {
			target: { value: "human" },
		});
		fireEvent.change(screen.getByLabelText("שם משתמש אחראי"), {
			target: { value: "My unsaved editor" },
		});
		issue = { ...issue, version: 2, assignee: { kind: "local_llm" } };
		await client.invalidateQueries({ queryKey: ["contribution", ID] });
		expect(
			await screen.findByText(/הדיון עודכן מאז עריכת השיוך/),
		).toBeInTheDocument();
		expect(screen.getByLabelText("אחראי", { exact: true })).toHaveValue(
			"human",
		);
		expect(screen.getByLabelText("שם משתמש אחראי")).toHaveValue(
			"My unsaved editor",
		);
		const save = screen.getByRole("button", { name: "שמירת שיוך" });
		expect(save).toBeDisabled();
		fireEvent.submit(save.closest("form") as HTMLFormElement);
		expect(mocks.update).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "טעינת השיוך העדכני" }));
		expect(screen.getByLabelText("אחראי", { exact: true })).toHaveValue(
			"local_llm",
		);
		fireEvent.change(screen.getByLabelText("אחראי", { exact: true }), {
			target: { value: "aws_llm" },
		});
		mocks.update.mockImplementation(async ({ data }) => {
			issue = { ...issue, version: 3, assignee: data.assignee };
			return issue;
		});
		fireEvent.click(
			screen.getByRole("button", { name: "שמירת שיוך והפעלת סוכן" }),
		);
		await waitFor(() =>
			expect(mocks.update).toHaveBeenCalledWith({
				data: {
					id: ID,
					version: 2,
					action: "assign",
					assignee: { kind: "aws_llm" },
				},
			}),
		);
		await waitFor(() =>
			expect(
				screen.queryByText(/הדיון עודכן מאז עריכת השיוך/),
			).not.toBeInTheDocument(),
		);
	});
	it("follows a refreshed assignment when untouched and keeps a rejected draft when edited", async () => {
		mocks.search = { id: ID };
		show();
		await screen.findByLabelText("אחראי", { exact: true });
		issue = { ...issue, version: 2, assignee: { kind: "local_llm" } };
		await client.invalidateQueries({ queryKey: ["contribution", ID] });
		await waitFor(() =>
			expect(screen.getByLabelText("אחראי", { exact: true })).toHaveValue(
				"local_llm",
			),
		);
		expect(
			screen.queryByText(/הדיון עודכן מאז עריכת השיוך/),
		).not.toBeInTheDocument();
		fireEvent.change(screen.getByLabelText("אחראי", { exact: true }), {
			target: { value: "human" },
		});
		fireEvent.change(screen.getByLabelText("שם משתמש אחראי"), {
			target: { value: "Keep this draft" },
		});
		mocks.update.mockRejectedValue(new Error("The saved version changed"));
		fireEvent.click(screen.getByRole("button", { name: "שמירת שיוך" }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"The saved version changed",
		);
		expect(screen.getByLabelText("שם משתמש אחראי")).toHaveValue(
			"Keep this draft",
		);
		expect(mocks.update).toHaveBeenCalledWith({
			data: expect.objectContaining({ version: 2 }),
		});
	});
	it("retains a comment typed while an earlier comment is being submitted", async () => {
		let complete: (value: Contribution) => void = () => {};
		mocks.update.mockImplementation(
			() =>
				new Promise<Contribution>((resolve) => {
					complete = resolve;
				}),
		);
		mocks.search = { id: ID };
		show();
		const field = await screen.findByLabelText("הוספת תגובה");
		fireEvent.change(field, { target: { value: "תגובה ראשונה" } });
		fireEvent.click(screen.getByRole("button", { name: "שליחת תגובה" }));
		await waitFor(() => expect(mocks.update).toHaveBeenCalled());
		fireEvent.change(field, { target: { value: "תגובה חדשה" } });
		complete(issue);
		await waitFor(() =>
			expect(screen.getByRole("button", { name: "שליחת תגובה" })).toBeEnabled(),
		);
		expect(screen.getByLabelText("הוספת תגובה")).toHaveValue("תגובה חדשה");
	});
	it("submits edits against the snapshot opened by the editor despite a background update", async () => {
		mocks.search = { id: ID };
		show();
		fireEvent.click(await screen.findByRole("button", { name: "עריכה" }));
		await screen.findByRole("form");
		fireEvent.change(screen.getByLabelText("כותרת"), {
			target: { value: "טיוטה שלי" },
		});
		issue = { ...issue, version: 2, title: "שינוי של עורך אחר" };
		await client.invalidateQueries({ queryKey: ["contribution", ID] });
		expect(screen.getByLabelText("כותרת")).toHaveValue("טיוטה שלי");
		fireEvent.submit(screen.getByRole("form"));
		await waitFor(() =>
			expect(mocks.edit).toHaveBeenCalledWith({
				data: expect.objectContaining({
					id: ID,
					version: 1,
					title: "טיוטה שלי",
				}),
			}),
		);
	});
	it("cancels a linked draft and returns to the issue's PR queue", async () => {
		mocks.search = { id: "new", issueId: ID };
		show("pr");
		fireEvent.click(await screen.findByRole("button", { name: "ביטול" }));
		expect(mocks.navigate).toHaveBeenCalledWith({
			to: "/",
			search: { tab: "prs", issueId: ID },
		});
	});
	it("validates an atomic subject key and retains it only on a PR URL", () => {
		for (const subject of [
			"article",
			"article:042",
			"unknown:42",
			"entity:42",
			{ kind: "article", id: "42" },
		]) {
			expect(validateContributionSearch({ subject }).subject).toBeUndefined();
		}
		expect(validateContributionSearch({ subject: "article:42" }).subject).toBe(
			"article:42",
		);
		expect(
			validateContributionHomeSearch({ tab: "prs", subject: "article:42" })
				.subject,
		).toBe("article:42");
		expect(
			validateContributionHomeSearch({ tab: "issues", subject: "article:42" })
				.subject,
		).toBeUndefined();
	});

	it("validates deep-link and filter state and exposes both routes", async () => {
		expect(
			validateContributionSearch({
				id: "not-an-id",
				issueId: 2,
				q: 9,
				state: "bad",
			}),
		).toMatchObject({
			id: undefined,
			issueId: undefined,
			q: undefined,
			state: "open",
		});
		expect(
			validateContributionSearch({
				id: "new",
				issueId: ID,
				q: "a".repeat(600),
				state: "all",
				assignee: "human",
			}),
		).toMatchObject({
			id: "new",
			issueId: ID,
			state: "all",
			assignee: "human",
		});
		expect(validateContributionSearch({ q: "a".repeat(600) }).q).toHaveLength(
			500,
		);
		expect(
			validateContributionHomeSearch({ tab: "prs", id: PRID, view: "changes" }),
		).toMatchObject({ tab: "prs", id: PRID, view: "changes" });
		expect(validateContributionHomeSearch({ tab: "invalid" }).tab).toBe(
			"issues",
		);
		for (const [route, id, to, number] of [
			[IssueRoute, ID, "/issue/$number", issue.number],
			[PrRoute, PRID, "/pr/$number", pr.number],
		] as const) {
			const beforeLoad = (
				route as unknown as {
					beforeLoad: (context: {
						search: Record<string, unknown>;
						location: { hash: string };
					}) => Promise<never>;
				}
			).beforeLoad;
			await expect(
				beforeLoad({
					search: { id, q: "term", state: "all" },
					location: { hash: "contribution-event-1" },
				}),
			).rejects.toEqual(
				expect.objectContaining({
					to,
					replace: true,
					params: { number: String(number) },
					search: { q: "term", state: "all" },
					hash: "contribution-event-1",
				}),
			);
		}
	});
	it("clears an issue action error when switching the home queue", async () => {
		mocks.search = { tab: "issues", id: ID };
		mocks.update.mockRejectedValue(new Error("Issue update failed"));
		const Page = (HomeRoute as unknown as { component: () => React.ReactNode })
			.component;
		client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const view = render(
			<QueryClientProvider client={client}>
				<Page />
			</QueryClientProvider>,
		);
		fireEvent.change(await screen.findByLabelText("הוספת תגובה"), {
			target: { value: "Retry later" },
		});
		fireEvent.click(screen.getByRole("button", { name: "שליחת תגובה" }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Issue update failed",
		);
		mocks.search = { tab: "prs" };
		view.rerender(
			<QueryClientProvider client={client}>
				<Page />
			</QueryClientProvider>,
		);
		expect(
			await screen.findByRole("link", { name: "שינוי שם" }),
		).toBeInTheDocument();
		expect(screen.queryByText("Issue update failed")).not.toBeInTheDocument();
	});
	it.each([
		["issues", "בדיקת מקורות"],
		["prs", "שינוי שם"],
	])("opens the %s queue directly on the homepage", async (tab, title) => {
		mocks.search = { tab };
		const Page = (HomeRoute as unknown as { component: () => React.ReactNode })
			.component;
		client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		render(
			<QueryClientProvider client={client}>
				<Page />
			</QueryClientProvider>,
		);
		expect(await screen.findByRole("link", { name: title })).toHaveAttribute(
			"href",
			tab === "prs" ? `/pr/${pr.number}` : `/issue/${issue.number}`,
		);
	});
});

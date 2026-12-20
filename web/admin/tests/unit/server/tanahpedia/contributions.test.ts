import { beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalJson } from "~/lib/canonical-json";
import {
	CONTRIBUTION_API_VERSION,
	validateApiSequence,
} from "~/lib/tanahpedia/contribution-api";

const mocks = vi.hoisted(() => ({
	identity: vi.fn(),
	header: vi.fn(),
	verifyService: vi.fn(),
	activate: vi.fn(),
	resume: vi.fn(),
	list: vi.fn(),
	ensure: vi.fn(),
	findSubjects: vi.fn(),
	openSubject: vi.fn(),
	append: vi.fn(),
	read: vi.fn(),
	contexts: vi.fn(),
	catalogue: vi.fn(),
	create: vi.fn(),
	edit: vi.fn(),
	update: vi.fn(),
	merge: vi.fn(),
	recover: vi.fn(),
	status: vi.fn(),
	generate: vi.fn(),
	agents: vi.fn(),
	installAgent: vi.fn(),
	updateAgent: vi.fn(),
	reconcileAgents: vi.fn(),
	notifyAgents: vi.fn(),
	preview: vi.fn(),
	search: vi.fn(),
	searchReferenceChoices: vi.fn(),
	loadReferenceChoices: vi.fn(),
	searchTargetChoices: vi.fn(),
	loadTargetChoices: vi.fn(),
	query: vi.fn(),
	queryOne: vi.fn(),
}));
vi.mock("@tanstack/react-start/server", () => ({
	getRequestHeader: mocks.header,
}));
vi.mock("~/server/auth", () => ({
	verifyServiceAccessToken: mocks.verifyService,
}));
vi.mock("~/server/db", () => ({
	txQuery: mocks.query,
	txQueryOne: mocks.queryOne,
}));
vi.mock("~/server/tanahpedia/contribution-agent-registry.server", () => ({
	listContributionAgents: mocks.agents,
	installRegisteredContributionAgent: mocks.installAgent,
	updateRegisteredContributionAgent: mocks.updateAgent,
}));
vi.mock("~/server/tanahpedia/contribution-agent-runtime.server", () => ({
	reconcileContributionAgentAssignments: mocks.reconcileAgents,
	notifyContributionAgentWork: mocks.notifyAgents,
}));
vi.mock("@tanstack/react-start", () => ({
	createServerOnlyFn: (fn: unknown) => fn,
	createServerFn: () => ({
		handler: (fn: unknown) => fn,
		validator: (validator: (input: unknown) => unknown) => ({
			handler:
				(handler: (args: { data: unknown }) => unknown) =>
				(input: { data: unknown }) =>
					handler({ data: validator(input.data) }),
		}),
	}),
}));
vi.mock("~/server/tanahpedia/contribution-identity.server", () => ({
	contributionIdentity: mocks.identity,
}));
vi.mock("~/server/tanahpedia/contribution-article-links.server", () => ({
	readArticleLinkPreview: mocks.preview,
	searchArticleLinkTargets: mocks.search,
}));
vi.mock("~/server/tanahpedia/contribution-store.server", () => ({
	activateContributionQueue: mocks.activate,
	ensureContributionSchema: mocks.ensure,
	listContributions: mocks.list,
	withContributions: (fn: (conn: object) => unknown) => fn({}),
}));
vi.mock("~/server/tanahpedia/contribution-subjects-store.server", () => ({
	searchContributionSubjects: mocks.findSubjects,
	openSubjectContributions: mocks.openSubject,
}));
vi.mock("~/server/tanahpedia/contribution-migrations.server", () => ({
	readCurrentContribution: mocks.read,
	resumeContributionMigrationsAfterActivation: mocks.resume,
}));
vi.mock(
	"~/server/tanahpedia/contribution-scripture-occurrences.server",
	() => ({
		readScriptureOccurrenceContexts: mocks.contexts,
	}),
);
vi.mock("~/server/tanahpedia/contribution-changes.server", () => ({
	contributionCatalogue: mocks.catalogue,
}));
vi.mock(
	"~/server/tanahpedia/contribution-catalogue-search.server",
	async (importOriginal) => ({
		...(await importOriginal<
			typeof import("~/server/tanahpedia/contribution-catalogue-search.server")
		>()),
		searchContributionReferenceChoices: mocks.searchReferenceChoices,
		loadContributionReferenceChoices: mocks.loadReferenceChoices,
		searchContributionTargetChoices: mocks.searchTargetChoices,
		loadContributionTargetChoices: mocks.loadTargetChoices,
	}),
);
vi.mock("~/server/tanahpedia/contribution-service.server", () => ({
	appendOpenContributionWork: mocks.append,
	createContribution: mocks.create,
	editContribution: mocks.edit,
	updateContribution: mocks.update,
	mergeContribution: mocks.merge,
	recoverContributionSequence: mocks.recover,
}));
vi.mock("~/server/tanahpedia/contribution-llm.server", () => ({}));

import {
	activateContributionSubjectIndex,
	appendContributionForSubject,
	createContributionItem,
	editContributionItem,
	findContributionSubjects,
	getContribution,
	getContributionAgents,
	getContributionArticleLinkPreview,
	getContributionArticleMentionOccurrences,
	getContributionCatalogue,
	getContributionSession,
	getContributions,
	getOpenContributionForSubject,
	installContributionAgent,
	loadContributionCatalogueReferences,
	loadContributionCatalogueTargets,
	mergeContributionItem,
	recoverContributionItem,
	resolveContributionId,
	resolveContributionNumber,
	searchContributionArticles,
	searchContributionCatalogueReferences,
	searchContributionCatalogueTargets,
	updateContributionAgent,
	updateContributionItem,
} from "~/server/tanahpedia/contributions";

describe("one-time contribution queue activation", () => {
	const confirmed = { data: { confirm: "old-admin-drained" } };
	beforeEach(() => {
		mocks.header.mockReset();
		mocks.verifyService.mockReset();
		mocks.activate.mockReset();
		mocks.resume.mockReset();
	});

	it("activates only after valid general service authorization and returns its receipt", async () => {
		mocks.header.mockReturnValue("Bearer general-service");
		mocks.verifyService.mockResolvedValue(true);
		mocks.activate.mockResolvedValue({ active: true });
		await expect(activateContributionSubjectIndex(confirmed)).resolves.toEqual({
			active: true,
		});
		expect(mocks.header).toHaveBeenCalledExactlyOnceWith("authorization");
		expect(mocks.verifyService).toHaveBeenCalledExactlyOnceWith(
			"general-service",
		);
		expect(mocks.activate).toHaveBeenCalledExactlyOnceWith();
		expect(mocks.resume).toHaveBeenCalledExactlyOnceWith();
	});
	it("does not resume workers after a failed cutover", async () => {
		mocks.header.mockReturnValue("Bearer general-service");
		mocks.verifyService.mockResolvedValue(true);
		mocks.activate.mockRejectedValue(new Error("Backfill failed"));
		await expect(activateContributionSubjectIndex(confirmed)).rejects.toThrow(
			"Backfill failed",
		);
		expect(mocks.resume).not.toHaveBeenCalled();
	});
	it.each([
		{},
		{ confirm: "wrong-confirmation" },
		{ confirm: "old-admin-drained", reset: true },
	])(
		"requires explicit and exact confirmation that the old admin drained",
		(data) => {
			expect(() => activateContributionSubjectIndex({ data })).toThrow(
				/previous admin tasks/,
			);
			expect(mocks.verifyService).not.toHaveBeenCalled();
			expect(mocks.activate).not.toHaveBeenCalled();
		},
	);
	it.each(["Bearer worker-only", "Bearer invalid-token"])(
		"rejects a token without verified general admin service authorization",
		async (authorization) => {
			mocks.header.mockReturnValue(authorization);
			mocks.verifyService.mockResolvedValue(false);
			await expect(activateContributionSubjectIndex(confirmed)).rejects.toThrow(
				"Admin service authorization required",
			);
			expect(mocks.verifyService).toHaveBeenCalledExactlyOnceWith(
				authorization.slice(7),
			);
			expect(mocks.activate).not.toHaveBeenCalled();
		},
	);
	it.each([undefined, "Basic abc", "Bearer first, Bearer second"])(
		"rejects cookie-only sessions and missing or ambiguous bearer headers",
		async (authorization) => {
			mocks.header.mockImplementation((name) =>
				name === "cookie" ? "admin_session=browser-session" : authorization,
			);
			await expect(activateContributionSubjectIndex(confirmed)).rejects.toThrow(
				"Admin service authorization required",
			);
			expect(mocks.verifyService).not.toHaveBeenCalled();
			expect(mocks.activate).not.toHaveBeenCalled();
		},
	);
});

describe("changed-object RPCs", () => {
	const article = { kind: "article", id: "42" } as const;
	const actor = { id: "reviewer", kind: "human" };
	beforeEach(() => {
		mocks.identity.mockReset().mockResolvedValue(actor);
		mocks.ensure.mockReset().mockResolvedValue(undefined);
		mocks.findSubjects.mockReset();
		mocks.openSubject.mockReset();
		mocks.append.mockReset();
	});
	it("authenticates named and exact object lookups before reading the index", async () => {
		mocks.findSubjects.mockResolvedValue([{ ...article, label: "מאמר" }]);
		expect(
			await findContributionSubjects({
				data: { q: " שם ", kind: "article", selected: article },
			}),
		).toMatchObject([{ ...article, label: "מאמר" }]);
		expect(mocks.ensure).toHaveBeenCalled();
		expect(mocks.findSubjects).toHaveBeenCalledWith({
			q: "שם",
			kind: "article",
			selected: article,
		});
		expect(() => findContributionSubjects({ data: { q: 1 } })).toThrow("query");
		expect(() =>
			findContributionSubjects({ data: { q: "x".repeat(256) } }),
		).toThrow("query");
		expect(await findContributionSubjects({ data: { q: "שם" } })).toEqual([
			{ ...article, label: "מאמר" },
		]);
		expect(mocks.findSubjects).toHaveBeenLastCalledWith({
			q: "שם",
			kind: undefined,
			selected: undefined,
		});
		expect(() =>
			findContributionSubjects({ data: { q: "", kind: "person" } }),
		).toThrow("kind");
	});
	it("returns the open PR summary or signals that the object is free", async () => {
		const summary = { id: "pr", number: 124, title: "links", version: 9 };
		mocks.openSubject
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([summary, summary]);
		expect(await getOpenContributionForSubject({ data: article })).toBeNull();
		expect(await getOpenContributionForSubject({ data: article })).toEqual({
			...summary,
			additionalOpen: true,
		});
		expect(mocks.openSubject).toHaveBeenCalledWith({}, article);
		expect(() =>
			getOpenContributionForSubject({ data: { kind: "article", id: "0042" } }),
		).toThrow("subject");
	});
	it("passes the authenticated actor into append and keeps conflict results", async () => {
		const request = { subject: article, changes: [] };
		mocks.identity.mockRejectedValueOnce(new Error("authentication required"));
		await expect(
			appendContributionForSubject({ data: request }),
		).rejects.toThrow("authentication");
		expect(mocks.append).not.toHaveBeenCalled();
		mocks.append.mockResolvedValue({
			status: "conflict",
			number: 124,
			reason: "overlapping",
		});
		expect(await appendContributionForSubject({ data: request })).toMatchObject(
			{ status: "conflict", number: 124 },
		);
		expect(mocks.append).toHaveBeenCalledWith(request, actor);
	});
});

describe("contribution RPC boundary", () => {
	it("requires verified identity and a canonical numeric ID before article preview", async () => {
		mocks.identity.mockResolvedValue({ id: "human" });
		mocks.preview.mockResolvedValue({ id: "123", title: "מאמר", state: {} });
		expect(
			await getContributionArticleLinkPreview({ data: "123" }),
		).toMatchObject({ id: "123" });
		expect(mocks.preview).toHaveBeenCalledWith({}, "123");
		expect(() =>
			getContributionArticleLinkPreview({ data: "00123" }),
		).toThrow();
		mocks.identity.mockRejectedValue(new Error("Sign in"));
		mocks.preview.mockClear();
		await expect(
			getContributionArticleLinkPreview({ data: "123" }),
		).rejects.toThrow("Sign in");
		expect(mocks.preview).not.toHaveBeenCalled();
	});
	it("serves exact occurrences beyond the first page and resets a stale continuation", async () => {
		const html = Array.from({ length: 101 }, (_, index) =>
			["<p>", index, " משה</p>"].join(""),
		).join("");
		const fixture = { title: "מאמר", perekId: 9, authorId: 4, content: html };
		mocks.queryOne.mockResolvedValue(fixture);
		const articleId = "123";
		const quote = "משה";
		const first = await getContributionArticleMentionOccurrences({
			data: { articleId, quote },
		});
		expect(first).toMatchObject({
			articleId,
			page: 0,
			pageSize: 100,
			total: 101,
		});
		expect(first.occurrences).toHaveLength(100);
		const second = await getContributionArticleMentionOccurrences({
			data: { articleId, quote, page: 1, contentHash: first.contentHash },
		});
		expect(second).toMatchObject({
			page: 1,
			total: 101,
			occurrences: [{ prefix: "100 ", quote }],
		});
		expect(
			await getContributionArticleMentionOccurrences({
				data: {
					articleId,
					quote,
					page: Number.MAX_SAFE_INTEGER,
					contentHash: first.contentHash,
				},
			}),
		).toEqual(second);
		mocks.queryOne.mockResolvedValue({
			...fixture,
			content: "<p>במהדורה זו משה מופיע פעם אחת.</p>",
		});
		expect(
			await getContributionArticleMentionOccurrences({
				data: { articleId, quote, page: 1, contentHash: first.contentHash },
			}),
		).toMatchObject({
			page: 0,
			total: 1,
			occurrences: [{ quote, prefix: "במהדורה זו " }],
		});
		expect(
			await getContributionArticleMentionOccurrences({
				data: { articleId, quote: "" },
			}),
		).toMatchObject({ page: 0, total: 0, occurrences: [] });
		expect(() =>
			getContributionArticleMentionOccurrences({
				data: { articleId, quote, page: -1 },
			}),
		).toThrow("Invalid article occurrence page");
		expect(() =>
			getContributionArticleMentionOccurrences({
				data: { articleId, quote, contentHash: "invalid" },
			}),
		).toThrow("Invalid article occurrence search revision");
	});

	it("finds the exact linked text inside a prefixed Hebrew word for an editor", async () => {
		const html = "<p>קיבלנו ממשה את התשובה.</p>";
		mocks.queryOne.mockResolvedValue({
			title: "מאמר",
			perekId: 9,
			authorId: 4,
			content: html,
		});
		const result = await getContributionArticleMentionOccurrences({
			data: { articleId: "123", quote: "משה" },
		});
		expect(result.occurrences).toEqual([
			{
				spanStart: html.indexOf("משה"),
				spanEnd: html.indexOf("משה") + "משה".length,
				quote: "משה",
				prefix: "קיבלנו מ",
				suffix: " את התשובה.",
			},
		]);
	});

	it.each([false, "ש".repeat(256)])(
		"rejects invalid occurrence quotes before touching article data",
		(quote) => {
			mocks.queryOne.mockClear();
			expect(() =>
				getContributionArticleMentionOccurrences({
					data: { articleId: "123", quote },
				}),
			).toThrow("Enter up to 255 characters");
			expect(mocks.queryOne).not.toHaveBeenCalled();
		},
	);

	it("bounds and authenticates article title search without querying empty input", async () => {
		mocks.search.mockResolvedValue([{ id: "17", title: "מאמר" }]);
		expect(
			await searchContributionArticles({ data: { q: "  לדוגמה  " } }),
		).toEqual([{ id: "17", title: "מאמר" }]);
		expect(mocks.search).toHaveBeenCalledWith({}, "לדוגמה");
		expect(
			await searchContributionArticles({ data: { q: `${"x".repeat(130)}` } }),
		).toEqual([{ id: "17", title: "מאמר" }]);
		expect(mocks.search).toHaveBeenLastCalledWith({}, "x".repeat(120));
		expect(await searchContributionArticles({ data: { q: "   " } })).toEqual(
			[],
		);
		expect(await searchContributionArticles({ data: {} })).toEqual([]);
		expect(await searchContributionArticles({ data: [] })).toEqual([]);
		expect(await searchContributionArticles({ data: "  מחרוזת  " })).toEqual([
			{ id: "17", title: "מאמר" },
		]);
		expect(mocks.search).toHaveBeenLastCalledWith({}, "מחרוזת");
		expect(mocks.search).toHaveBeenCalledTimes(3);
		mocks.identity.mockRejectedValue(new Error("Sign in"));
		await expect(
			searchContributionArticles({ data: { q: "מאמר" } }),
		).rejects.toThrow("Sign in");
		expect(mocks.search).toHaveBeenCalledTimes(3);
	});
	beforeEach(() => {
		for (const mock of Object.values(mocks)) mock.mockReset();
		mocks.identity.mockResolvedValue({ id: "verified" });
		mocks.read.mockResolvedValue({
			kind: "issue",
			evidence: [],
			changes: [],
			events: [],
		});
		mocks.updateAgent.mockResolvedValue({ id: "agent", version: 2 });
		mocks.reconcileAgents.mockResolvedValue({ queued: 1 });
	});
	it("authenticates agent registration reads and writes and reconciles saved updates", async () => {
		mocks.agents.mockResolvedValue([{ id: "agent" }]);
		mocks.installAgent.mockResolvedValue({ id: "new" });
		expect(await getContributionAgents()).toEqual([{ id: "agent" }]);
		expect(await installContributionAgent({ data: { name: "Agent" } })).toEqual(
			{ id: "new" },
		);
		expect(
			await updateContributionAgent({
				data: { id: "agent", version: 1, action: "upgrade" },
			}),
		).toEqual({ id: "agent", version: 2 });
		expect(mocks.identity).toHaveBeenCalledTimes(3);
		expect(mocks.reconcileAgents).toHaveBeenCalledWith("agent");
		expect(mocks.notifyAgents).toHaveBeenCalledOnce();
	});
	it("never calls registration storage without a verified identity", async () => {
		mocks.identity.mockRejectedValue(new Error("unauthenticated"));
		await expect(getContributionAgents()).rejects.toThrow("unauthenticated");
		await expect(installContributionAgent({ data: {} })).rejects.toThrow(
			"unauthenticated",
		);
		await expect(updateContributionAgent({ data: {} })).rejects.toThrow(
			"unauthenticated",
		);
		expect(mocks.agents).not.toHaveBeenCalled();
		expect(mocks.installAgent).not.toHaveBeenCalled();
		expect(mocks.updateAgent).not.toHaveBeenCalled();
	});
	it("reports a post-commit reconciliation failure as saved configuration needing work recovery", async () => {
		mocks.reconcileAgents.mockRejectedValue(new Error("DB unavailable"));
		await expect(
			updateContributionAgent({
				data: { id: "agent", version: 1, action: "upgrade" },
			}),
		).rejects.toThrow("configuration was saved");
		expect(mocks.updateAgent).toHaveBeenCalledOnce();
		expect(mocks.notifyAgents).not.toHaveBeenCalled();
	});
	it("saving an unchanged configuration does not restart a clarification or invalidate active work", async () => {
		await updateContributionAgent({
			data: { id: "agent", version: 2, action: "configure" },
		});
		expect(mocks.reconcileAgents).not.toHaveBeenCalled();
		expect(mocks.notifyAgents).not.toHaveBeenCalled();
	});
	it("returns only a verified account session", async () => {
		expect(await getContributionSession()).toEqual({ id: "verified" });
	});
	it("authenticates list, detail and catalogue reads", async () => {
		await getContributions({ data: {} });
		await getContribution({ data: "00000000-0000-4000-8000-000000000001" });
		await getContributionCatalogue();
		expect(mocks.identity).toHaveBeenCalledTimes(3);
		expect(mocks.list).toHaveBeenCalled();
		expect(mocks.read).toHaveBeenCalledWith(
			expect.anything(),
			"00000000-0000-4000-8000-000000000001",
		);
		expect(mocks.catalogue).toHaveBeenCalled();
		expect(mocks.contexts).not.toHaveBeenCalled();
		expect(mocks.query).not.toHaveBeenCalled();
	});
	it("resolves current public Perakim for live and historical article sources without editing the snapshots", async () => {
		const data = "00000000-0000-4000-8000-000000000001";
		const stored = {
			kind: "pr",
			changes: [],
			evidence: [{ articleSource: { articleId: "42" } }],
			revisionHistory: [
				{ changes: [], evidence: [{ articleSource: { articleId: "53" } }, {}] },
			],
			events: [
				{},
				{
					snapshot: {
						changes: [],
						evidence: [
							{ articleSource: { articleId: "42" } },
							{ articleSource: { articleId: "67" } },
						],
					},
				},
			],
		};
		mocks.read.mockResolvedValue(stored);
		mocks.query.mockResolvedValue([
			{ id: 42, perekId: 17 },
			{ id: 53, perekId: 31 },
		]);
		await expect(getContribution({ data })).resolves.toEqual({
			...stored,
			articlePerekIds: { "42": 17, "53": 31 },
		});
		expect(mocks.query).toHaveBeenCalledOnce();
		expect(mocks.query).toHaveBeenCalledWith(
			{},
			expect.stringContaining("SELECT id,perek_id AS perekId"),
			['["42","53","67"]'],
		);
		expect(stored).not.toHaveProperty("articlePerekIds");
	});
	it("includes reviewed article-link and mention targets plus the legacy article context", async () => {
		const data = "00000000-0000-4000-8000-000000000001";
		const stored = {
			kind: "pr",
			changes: [],
			evidence: [],
			apiVersion: CONTRIBUTION_API_VERSION,
			reviewDraft: {
				changes: [
					{ kind: "article_links", targetId: 42 },
					{ kind: "article_mentions", targetId: 53 },
					{ kind: "entry", targetId: 99 },
				],
				replacements: [],
			},
			legacyArticleLinks: { articleId: 67 },
			events: [],
		};
		mocks.read.mockResolvedValue(stored);
		mocks.query.mockResolvedValue([
			{ id: 42, perekId: 17 },
			{ id: 53, perekId: 31 },
			{ id: 67, perekId: 41 },
		]);
		await expect(getContribution({ data })).resolves.toMatchObject({
			articlePerekIds: { "42": 17, "53": 31, "67": 41 },
		});
		expect(mocks.query).toHaveBeenCalledWith(
			{},
			expect.stringContaining("SELECT id,perek_id AS perekId"),
			['["42","53","67"]'],
		);
	});
	it("checks published commentary anchors once for the displayed draft and skips historical references", async () => {
		const data = "00000000-0000-4000-8000-000000000001";
		const source = {
			kind: "source_reference",
			before: { perekId: 51, perushId: 12, pasukNumber: 2 },
			after: { perekId: 52, perushId: 12, pasukNumber: 2 },
		};
		const perekSource = (
			perekId: number,
			pasukNumber: number | null = null,
		) => ({
			...source,
			before: null,
			after: { perekId, perushId: 12, pasukNumber },
		});
		const stored = {
			kind: "pr",
			changes: [],
			evidence: [],
			apiVersion: CONTRIBUTION_API_VERSION,
			reviewDraft: {
				changes: [
					source,
					perekSource(51),
					perekSource(51, 177),
					{ kind: "entry", before: null, after: { perekId: 99, perushId: 12 } },
				],
				replacements: [],
			},
			revisionHistory: [{ changes: [perekSource(29)], evidence: [] }],
			events: [
				{
					snapshot: {
						changes: [perekSource(27)],
						evidence: [],
					},
				},
			],
		};
		mocks.read.mockResolvedValue(stored);
		mocks.query.mockResolvedValue([
			{ key: "51:12:2", name: 'רש"י' },
			{ key: "51:12:0", name: 'רש"י' },
		]);
		await expect(getContribution({ data })).resolves.toEqual({
			...stored,
			commentarySourceNames: { "51:12:2": 'רש"י', "51:12:0": 'רש"י' },
		});
		expect(mocks.query).toHaveBeenCalledOnce();
		expect(mocks.query).toHaveBeenCalledWith(
			{},
			expect.stringContaining("requested.pasuk IS NULL OR n.pasuk"),
			[
				JSON.stringify([
					{ key: "51:12:2", perekId: 51, perushId: 12, pasuk: 2 },
					{ key: "52:12:2", perekId: 52, perushId: 12, pasuk: 2 },
					{ key: "51:12:0", perekId: 51, perushId: 12, pasuk: null },
				]),
			],
		);
		expect(stored).not.toHaveProperty("commentarySourceNames");

		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const error = new Error("Notes unavailable");
			mocks.query.mockRejectedValue(error);
			await expect(getContribution({ data })).resolves.toBe(stored);
			expect(log).toHaveBeenCalledWith(
				"Could not check published commentary sources",
				error,
			);
		} finally {
			log.mockRestore();
		}
	});
	it("exposes visual repair when a failed current-version place has valid proposal inputs", async () => {
		const data = "00000000-0000-4000-8000-000000000001";
		const version = CONTRIBUTION_API_VERSION;
		const change = {
			kind: "place_profile",
			targetId: data,
			before: { invalid: true },
			after: {
				entry: { title: "מצרים", uniqueName: "מצרים", displayName: "מצרים" },
				occurrences: [
					{
						perekId: 51,
						pasukNumber: 11,
						segmentStart: 12,
						segmentEnd: 12,
						text: "מִצְרַיִם",
					},
				],
				identification: null,
			},
			labels: {},
		};
		const receipt = {
			from: version,
			to: version,
			status: "failed",
			error: "A new place entry must have a null base",
			sequence: canonicalJson([change]),
		};
		const stored = {
			kind: "pr",
			state: "open",
			apiVersion: version,
			apiMigration: receipt,
			evidence: [],
			events: [],
			changes: [change],
		};
		expect(() => validateApiSequence(stored.changes)).toThrow(receipt.error);
		mocks.read.mockResolvedValue(stored);
		await expect(getContribution({ data })).resolves.toEqual({
			...stored,
			canEditMigrationSequence: true,
		});
		expect(stored).not.toHaveProperty("canEditMigrationSequence");
		expect(mocks.contexts).not.toHaveBeenCalled();

		for (const unrecoverable of [
			{ ...stored, changes: [{ ...change, kind: "unknown_operation" }] },
			{ ...stored, state: "closed" },
			{ ...stored, changes: [null] },
			{ ...stored, changes: [{ ...change, targetId: "" }] },
			{ ...stored, changes: [{ ...change, targetId: ` ${data}` }] },
			{ ...stored, reviewDraft: { replacements: [], changes: [change] } },
			{
				...stored,
				apiVersion: version - 1,
				apiMigration: { ...receipt, from: version - 1 },
			},
			{ ...stored, apiMigration: { ...receipt, status: "succeeded" } },
		]) {
			mocks.read.mockResolvedValue(unrecoverable);
			await expect(getContribution({ data })).resolves.toEqual(unrecoverable);
		}
	});

	it("adds canonical Pasuk context to current place PR details without changing the stored diff", async () => {
		const data = "00000000-0000-4000-8000-000000000001";
		const occurrence = {
			perekId: 51,
			pasukNumber: 11,
			segmentStart: 12,
			segmentEnd: 12,
			text: "פִּתֹ֖ם",
		};
		const entry = { title: "פתם", uniqueName: "פתם", displayName: "פתם" };
		const change = {
			kind: "place_profile",
			targetId: data,
			before: null,
			after: { entry, occurrences: [occurrence], identification: null },
			labels: { "51:11:12:12": "שמות א יא" },
		};
		const stored = {
			kind: "pr",
			evidence: [],
			events: [],
			apiVersion: CONTRIBUTION_API_VERSION,
			changes: validateApiSequence([change]),
		};
		const occurrenceContexts = {
			"51:11:12:12": { before: "אֶת־", after: " וְאֶת־רַעַמְסֵֽס׃" },
		};
		mocks.read.mockResolvedValue(stored);
		mocks.contexts.mockResolvedValue(occurrenceContexts);
		await expect(getContribution({ data })).resolves.toStrictEqual({
			...stored,
			changes: [{ ...change, occurrenceContexts }],
		});
		expect(mocks.contexts).toHaveBeenCalledWith([occurrence]);
		expect(stored.changes[0]).not.toHaveProperty("occurrenceContexts");

		const legacy = { ...stored, apiVersion: CONTRIBUTION_API_VERSION - 1 };
		mocks.read.mockResolvedValue(legacy);
		await expect(getContribution({ data })).resolves.toBe(legacy);

		const empty = { ...stored, changes: [] };
		mocks.read.mockResolvedValue(empty);
		await expect(getContribution({ data })).resolves.toBe(empty);
		const ordinary = {
			...stored,
			changes: validateApiSequence([
				{ ...change, kind: "entry", after: { ...entry, entityType: "PLACE" } },
			]),
		};
		mocks.read.mockResolvedValue(ordinary);
		await expect(getContribution({ data })).resolves.toBe(ordinary);

		const coordinatesOnly = {
			...stored,
			changes: validateApiSequence([
				{
					...change,
					after: {
						entry,
						occurrences: [],
						identification: {
							modernName: "טאניס",
							latitude: 30.975,
							longitude: 31.88337,
							basis: "consensus",
							citation: "אטלס",
							coordinateCitation: "אטלס",
						},
					},
				},
			]),
		};
		mocks.read.mockResolvedValue(coordinatesOnly);
		await expect(getContribution({ data })).resolves.toBe(coordinatesOnly);
		expect(mocks.contexts).toHaveBeenCalledOnce();

		const draft = {
			...stored,
			changes: [],
			reviewDraft: {
				changes: stored.changes,
				replacements: [
					{
						kind: "place_profile",
						targetId: change.targetId,
						property: "entry.title",
					},
				],
			},
		};
		mocks.read.mockResolvedValue(draft);
		await expect(getContribution({ data })).resolves.toMatchObject({
			changes: [],
			reviewDraft: { changes: [{ occurrenceContexts }] },
		});
		expect(draft.reviewDraft.changes[0]).not.toHaveProperty(
			"occurrenceContexts",
		);

		const error = new Error("Corpus unavailable");
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			mocks.read.mockResolvedValue(stored);
			mocks.contexts.mockRejectedValue(error);
			await expect(getContribution({ data })).resolves.toBe(stored);
			expect(log).toHaveBeenCalledWith(
				"Could not read canonical verse context",
				error,
			);
		} finally {
			log.mockRestore();
		}
	});
	it.each([
		[createContributionItem, "create"],
		[editContributionItem, "edit"],
		[updateContributionItem, "update"],
		[mergeContributionItem, "merge"],
		[recoverContributionItem, "recover"],
	] as const)("passes verified identities to mutations", async (fn, key) => {
		await fn({ data: { test: "payload" } });
		expect(mocks[key]).toHaveBeenCalledWith(
			{ test: "payload" },
			{ id: "verified" },
		);
	});

	it("fails closed on account resolution failures", async () => {
		mocks.identity.mockRejectedValue(new Error("unauthenticated"));
		await expect(getContributions({ data: {} })).rejects.toThrow();
		expect(mocks.list).not.toHaveBeenCalled();
	});
});

describe("contribution catalogue RPC boundary", () => {
	const page = { items: [], total: 0, nextCursor: null };
	const validReferencePage = {
		data: { kind: "person", q: "  אדם  ", cursor: 2, limit: 3 },
	};
	const validTargetPage = {
		data: { kind: "parent_child", q: "  אב  ", cursor: 4, limit: 5 },
	};
	beforeEach(() => {
		for (const mock of [
			mocks.identity,
			mocks.searchReferenceChoices,
			mocks.loadReferenceChoices,
			mocks.searchTargetChoices,
			mocks.loadTargetChoices,
		])
			mock.mockReset();
		mocks.identity.mockResolvedValue({ id: "verified" });
		mocks.searchReferenceChoices.mockResolvedValue(page);
		mocks.loadReferenceChoices.mockResolvedValue([]);
		mocks.searchTargetChoices.mockResolvedValue(page);
		mocks.loadTargetChoices.mockResolvedValue([]);
	});

	it("validates and delegates bounded reference and target searches", async () => {
		await expect(
			searchContributionCatalogueReferences(validReferencePage),
		).resolves.toBe(page);
		expect(mocks.searchReferenceChoices).toHaveBeenCalledExactlyOnceWith(
			{},
			"person",
			"אדם",
			2,
			3,
		);
		await expect(
			searchContributionCatalogueTargets(validTargetPage),
		).resolves.toBe(page);
		expect(mocks.searchTargetChoices).toHaveBeenCalledExactlyOnceWith(
			{},
			"parent_child",
			"אב",
			4,
			5,
		);
	});

	it.each([
		{ kind: "unknown", q: "x" },
		{ kind: "person", q: 1 },
		{ kind: "person", q: "x".repeat(256) },
		{ kind: "person", q: "x", cursor: -1 },
		{ kind: "person", q: "x", cursor: 0.5 },
		{ kind: "person", q: "x", cursor: Number.MAX_SAFE_INTEGER + 1 },
		{ kind: "person", q: "x", limit: 0 },
		{ kind: "person", q: "x", limit: 51 },
		{ kind: "person", q: "x", limit: 1.5 },
	])("rejects an invalid catalogue search before reading %#", (data) => {
		expect(() => searchContributionCatalogueReferences({ data })).toThrow(
			/Invalid contribution catalogue/,
		);
		expect(mocks.searchReferenceChoices).not.toHaveBeenCalled();
		expect(mocks.identity).not.toHaveBeenCalled();
	});

	it("uses the same page boundary for target searches", async () => {
		expect(() =>
			searchContributionCatalogueTargets({
				data: { kind: "parent_child", q: "x", limit: 51 },
			}),
		).toThrow("Invalid contribution catalogue page");
		await expect(
			searchContributionCatalogueTargets({
				data: { kind: "parent_child", q: "x" },
			}),
		).resolves.toBe(page);
		expect(mocks.searchTargetChoices).toHaveBeenCalledExactlyOnceWith(
			{},
			"parent_child",
			"x",
			0,
			25,
		);
	});

	it("validates and delegates exact reference and target selections", async () => {
		const ids = ["00000000-0000-4000-8000-000000000001", 17];
		await expect(
			loadContributionCatalogueReferences({ data: { kind: "person", ids } }),
		).resolves.toEqual([]);
		expect(mocks.loadReferenceChoices).toHaveBeenCalledExactlyOnceWith(
			{},
			"person",
			ids,
		);
		await expect(
			loadContributionCatalogueTargets({
				data: { kind: "parent_child", ids },
			}),
		).resolves.toEqual([]);
		expect(mocks.loadTargetChoices).toHaveBeenCalledExactlyOnceWith(
			{},
			"parent_child",
			ids,
		);
	});

	it.each([
		{ kind: "unknown", ids: [] },
		{ kind: "person", ids: "not-an-array" },
		{ kind: "person", ids: Array.from({ length: 51 }, (_, index) => index) },
		{ kind: "person", ids: [{}] },
		{ kind: "person", ids: [null] },
		{ kind: "person", ids: [""] },
		{ kind: "person", ids: ["x".repeat(201)] },
	])("rejects an invalid catalogue selection before reading %#", (data) => {
		expect(() => loadContributionCatalogueReferences({ data })).toThrow(
			/Invalid contribution catalogue/,
		);
		expect(mocks.loadReferenceChoices).not.toHaveBeenCalled();
		expect(mocks.identity).not.toHaveBeenCalled();
	});

	it("uses the same selection boundary for target ids", () => {
		expect(() =>
			loadContributionCatalogueTargets({
				data: { kind: "parent_child", ids: [false] },
			}),
		).toThrow("Invalid contribution catalogue id");
		expect(mocks.loadTargetChoices).not.toHaveBeenCalled();
	});
});

describe("canonical contribution resolution", () => {
	const id = "00000000-0000-4000-8000-000000000001";
	beforeEach(() => {
		mocks.identity.mockReset().mockResolvedValue({ id: "human" });
		mocks.query.mockReset();
	});

	it("validates and resolves a numbered issue or PR to its canonical id", async () => {
		mocks.query.mockResolvedValue([{ id, kind: "issue" }]);
		await expect(
			resolveContributionNumber({ data: { kind: "issue", number: "7" } }),
		).resolves.toEqual({ id, kind: "issue", number: 7 });
		expect(mocks.query).toHaveBeenCalledExactlyOnceWith(
			{},
			"SELECT id, kind FROM tanahpedia_contribution WHERE number = ?",
			[7],
		);

		mocks.query.mockClear().mockResolvedValue([{ kind: "pr", number: 7 }]);
		await expect(resolveContributionId({ data: id })).resolves.toEqual({
			id,
			kind: "pr",
			number: 7,
		});
		expect(mocks.query).toHaveBeenCalledExactlyOnceWith(
			{},
			"SELECT kind, number FROM tanahpedia_contribution WHERE id = ?",
			[id],
		);
	});

	it.each([
		{ kind: "comment", number: 7 },
		{ kind: "issue", number: 0 },
		{ kind: "issue", number: 1.5 },
		{ kind: "pr", number: "not-a-number" },
	])("rejects an invalid numbered-route lookup %#", (data) => {
		expect(() => resolveContributionNumber({ data })).toThrow(
			"Issue or PR not found",
		);
		expect(mocks.query).not.toHaveBeenCalled();
	});

	it("rejects missing or mismatched contribution rows", async () => {
		mocks.query.mockResolvedValue([]);
		await expect(
			resolveContributionNumber({ data: { kind: "issue", number: 7 } }),
		).rejects.toThrow("Issue or PR not found");
		await expect(resolveContributionId({ data: id })).rejects.toThrow(
			"Issue or PR not found",
		);

		mocks.query.mockResolvedValue([{ id, kind: "pr" }]);
		await expect(
			resolveContributionNumber({ data: { kind: "issue", number: 7 } }),
		).rejects.toThrow("Issue or PR not found");
	});
});

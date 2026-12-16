import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalJson } from "~/lib/canonical-json";
import * as toolArguments from "~/lib/tanahpedia/contribution-agent-tool-arguments";
import {
	CONTRIBUTION_AGENT_TOOL_ERRORS,
	ContributionAgentToolInputError,
} from "~/lib/tanahpedia/contribution-agent-tool-errors";
import type { RegisteredContributionAgent } from "~/lib/tanahpedia/contribution-agents";
import { CONTRIBUTION_API_VERSION } from "~/lib/tanahpedia/contribution-api";
import type { Contribution } from "~/lib/tanahpedia/contributions";
import { buildContributionAgentBundle } from "~/server/tanahpedia/contribution-agent-bundle.server";

const mocks = vi.hoisted(() => ({
	item: null as Contribution | null,
	agent: null as RegisteredContributionAgent | null,
	query: vi.fn(),
	initial: vi.fn(),
	tool: vi.fn(),
	revise: vi.fn(),
	create: vi.fn(),
	aws: vi.fn(),
	queue: vi.fn(),
	read: vi.fn(),
	assigned: vi.fn(),
	lockContext: vi.fn(),
	touch: vi.fn(),
	sync: vi.fn(),
	article: vi.fn(),
	mention: vi.fn(),
	perek: vi.fn(),
}));
vi.mock(
	"~/server/tanahpedia/contribution-perek-reads.server",
	async (importOriginal) => ({
		...(await importOriginal<
			typeof import("~/server/tanahpedia/contribution-perek-reads.server")
		>()),
		readAgentPerek: mocks.perek,
	}),
);
vi.mock("~/server/tanahpedia/contribution-article-links.server", () => ({
	readArticleLinkContext: mocks.article,
}));
vi.mock(
	"~/server/tanahpedia/contribution-article-mentions.server",
	async (original) => ({
		...(await original<
			typeof import("~/server/tanahpedia/contribution-article-mentions.server")
		>()),
		readArticleMentionSource: mocks.mention,
	}),
);
vi.mock("~/server/db", () => ({ txQuery: mocks.query }));
vi.mock("~/server/tanahpedia/contribution-store.server", () => ({
	withContributions: async (fn: (conn: object) => Promise<unknown>) => fn({}),
	readContribution: mocks.read,
	saveContribution: async (_conn: object, item: Contribution) => {
		item.version++;
		mocks.item = structuredClone(item);
		return item;
	},
	syncContributionGenerationQueue: mocks.sync,
}));
vi.mock("~/server/tanahpedia/contribution-agent-registry.server", () => ({
	getAssignedContributionAgent: mocks.assigned,
	getRegisteredContributionAgent: async () => structuredClone(mocks.agent),
	readContributionAgentBundle: async () => structuredClone(mocks.agent?.bundle),
	touchContributionAgent: mocks.touch,
}));
vi.mock(
	"~/server/tanahpedia/contribution-agent-context.server",
	async (original) => ({
		...(await original<
			typeof import("~/server/tanahpedia/contribution-agent-context.server")
		>()),
		readContributionAgentInitialContext: mocks.initial,
		readContributionAgentTool: mocks.tool,
		lockContributionAgentContext: mocks.lockContext,
	}),
);
vi.mock("~/server/tanahpedia/contribution-service.server", () => ({
	addEvent: (
		item: Contribution,
		actor: Contribution["author"],
		kind: "agent_response",
		body: string,
	) =>
		item.events.push({
			id: "response",
			actor,
			kind,
			body,
			at: "now",
			revision: item.revision,
		}),
	applyContributionAgentRevision: mocks.revise,
	queueAssignedContributionAgent: mocks.queue,
	assertVersion: vi.fn(),
	createContribution: vi.fn(),
}));
vi.mock("~/server/tanahpedia/contribution-changes.server", () => ({
	contributionCatalogue: vi.fn(),
}));
vi.mock(
	"~/server/tanahpedia/contribution-llm.server",
	async (importOriginal) => ({
		...(await importOriginal<
			typeof import("~/server/tanahpedia/contribution-llm.server")
		>()),
		createGeneratedContributionPrs: mocks.create,
		awsGenerate: mocks.aws,
	}),
);

import {
	claimContributionAgentWork,
	claimContributionGeneration,
	completeContributionAgentWork,
	failContributionGeneration,
	getContributionWorkerBundle,
	readContributionWorkerContext,
	runAwsContributionAgentTask,
} from "~/server/tanahpedia/contribution-worker.server";

const actualContext = await vi.importActual<
	typeof import("~/server/tanahpedia/contribution-agent-context.server")
>("~/server/tanahpedia/contribution-agent-context.server");
const actualOccurrences = await vi.importActual<
	typeof import("~/server/tanahpedia/contribution-scripture-occurrences.server")
>("~/server/tanahpedia/contribution-scripture-occurrences.server");
await actualOccurrences.readScriptureChapter(1, 0, 1);

const id = "00000000-0000-4000-8000-000000000010",
	jobId = "00000000-0000-4000-8000-000000000011",
	commentId = "00000000-0000-4000-8000-000000000012";
const human = {
	id: "editor",
	name: "Editor",
	kind: "human" as const,
	isDoradsoft: false,
};
const empty = {
	people: [],
	places: [],
	entities: [],
	targets: [],
	references: {},
};
function current() {
	if (!mocks.item) throw new Error("Missing fixture item");
	return mocks.item;
}
function agent() {
	if (!mocks.agent) throw new Error("Missing fixture agent");
	return mocks.agent;
}
function job() {
	const generation = current().generation;
	if (!generation) throw new Error("Missing fixture generation");
	return generation;
}
const output = (outcome = "unchanged", extra = {}) =>
	JSON.stringify({
		outcome,
		summary: "תגובה",
		responses: [{ commentId, status: "addressed", body: "טופל" }],
		...extra,
	});
beforeEach(() => {
	vi.resetAllMocks();
	const bundle = buildContributionAgentBundle();
	mocks.agent = {
		id: jobId,
		version: 1,
		name: "Local editor",
		provider: "local_llm",
		model: "configured-model",
		enabled: true,
		installedVersion: bundle.version,
		bundleHash: bundle.hash,
		bundle,
		createdAt: "then",
		updatedAt: "then",
		lastSeenAt: null,
		runtimeVersion: null,
	};
	mocks.item = {
		id,
		number: 10,
		kind: "pr",
		state: "open",
		title: "Existing PR",
		description: "Keep body",
		author: human,
		assignee: { kind: "local_llm", agentId: jobId },
		evidence: [
			{ citation: "בראשית א א", quote: "source", url: null, note: "" },
		],
		changes: [
			{
				kind: "metadata",
				targetId: id,
				before: { displayName: "old" },
				after: { displayName: "new" },
				labels: {},
			},
		],
		issueId: null,
		revision: 4,
		version: 6,
		events: [
			{
				id: commentId,
				kind: "comment",
				actor: human,
				body: "Please fix",
				at: "now",
				revision: 4,
			},
		],
		createdAt: "then",
		updatedAt: "now",
		closeIssue: false,
		provenance: null,
		generation: {
			id: jobId,
			status: "queued",
			requestedAt: "now",
			requestedBy: "editor",
			attempts: 0,
			apiVersion: CONTRIBUTION_API_VERSION,
			worker: null,
			model: null,
			leaseHash: null,
			leaseExpiresAt: null,
			claimedVersion: null,
			contextHash: null,
			outputHash: null,
			prIds: [],
			error: null,
			task: "pr_resolution",
			provider: "local_llm",
			agentId: jobId,
			bundleVersion: bundle.version,
			bundleHash: bundle.hash,
		},
	};
	mocks.query.mockResolvedValue([{ id }]);
	mocks.read.mockImplementation(async () => structuredClone(mocks.item));
	mocks.assigned.mockImplementation(async () => structuredClone(mocks.agent));
	mocks.queue.mockImplementation(async (_conn, item) => {
		Object.assign(item.generation, {
			id: commentId,
			status: agent().enabled && agent().model ? "queued" : "needs_input",
			attempts: 0,
			agentVersion: agent().version,
			bundleHash: agent().bundleHash,
			leaseHash: null,
			leaseExpiresAt: null,
		});
		return true;
	});
	mocks.initial.mockResolvedValue({
		data: { item: { id }, discussion: { total: 21 } },
		catalogue: empty,
		hash: "fresh-initial-context",
		relatedIds: [],
	});
	mocks.tool.mockResolvedValue({
		data: {
			items: [{ id, name: "current record" }],
			total: 1,
			nextCursor: null,
		},
		catalogue: { ...empty, entities: [{ id, name: "current record" }] },
	});
	mocks.revise.mockImplementation(async (_conn, item, draft, actor) => {
		if (draft.title === item.title) return false;
		item.title = draft.title ?? item.title;
		item.revision++;
		item.revisionAuthor = actor;
		return true;
	});
});
async function claim() {
	const value = await claimContributionGeneration({
		workerId: "workstation",
		protocolVersion: 2,
		supportedTasks: ["issue_implementation", "pr_resolution"],
	});
	if (!value) throw new Error("Missing fixture claim");
	return {
		issueId: id,
		jobId: value.id,
		token: value.token,
		version: value.version,
		apiVersion: value.apiVersion,
		protocolVersion: 2,
		model: "forged-owner-name",
	};
}

describe("assignment-driven leased contribution work", () => {
	it("offers attachment-free article proposals in the worker action schema only after a grounded read", async () => {
		current().kind = "issue";
		current().changes = [];
		current().events = [];
		current().evidence = [];
		job().task = "issue_implementation";
		const input = await claim();
		const ungrounded = await readContributionWorkerContext({
			...input,
			name: "record",
			arguments: { kind: "entity", id },
		});
		if ("error" in ungrounded) throw new Error("Expected a source receipt");
		const completion = (schema: typeof ungrounded.schema) => {
			const properties = schema.oneOf.find(
				(action) => action.properties.action.const === "complete",
			)?.properties;
			return properties && "result" in properties
				? properties.result
				: undefined;
		};
		expect(completion(ungrounded.schema)).toMatchObject({
			oneOf: [
				{ properties: { outcome: { const: "unchanged" } } },
				{ properties: { outcome: { const: "clarification" } } },
			],
		});

		const contentHash = "a".repeat(64);
		const anchor = {
			entryId: id,
			spanStart: 3,
			spanEnd: 6,
			quote: "משה",
			prefix: "",
			suffix: "",
		};
		mocks.tool.mockResolvedValue({
			data: { articleId: "27", occurrences: [anchor] },
			catalogue: {
				...empty,
				articleMentionGroundings: [
					{ articleId: "27", contentHash, links: [anchor] },
				],
			},
		});
		const grounded = await readContributionWorkerContext({
			...input,
			name: "article_mention_candidates",
			arguments: { id: "27", quote: "משה" },
		});
		if ("error" in grounded) throw new Error("Expected a source receipt");
		expect(completion(grounded.schema)).toMatchObject({
			oneOf: [
				{
					properties: {
						outcome: { const: "implemented" },
						pullRequests: {
							items: {
								properties: {
									evidenceIndexes: { minItems: 0, maxItems: 0 },
									changes: {
										maxItems: 1,
										items: {
											oneOf: [
												{ properties: { kind: { const: "article_mentions" } } },
											],
										},
									},
								},
							},
						},
					},
				},
				{ properties: { outcome: { const: "unchanged" } } },
				{ properties: { outcome: { const: "clarification" } } },
			],
		});
	});

	it("stages a newly classified suffix when revising the same draft and retains its earlier links", async () => {
		const html = "<p>משה מסר, ואחר כך קיבלנו ממשה שוב.</p>";
		const contentHash = createHash("sha256").update(html).digest("hex");
		const prior = {
			entryId: id,
			spanStart: html.indexOf("משה"),
			spanEnd: html.indexOf("משה") + 3,
			quote: "משה",
			prefix: "",
			suffix: " מסר, ואחר כך קיבלנו ממשה שוב.",
		};
		const full = {
			entryId: id,
			spanStart: html.indexOf("ממשה"),
			spanEnd: html.indexOf("ממשה") + 4,
			quote: "ממשה",
			prefix: "משה מסר, ואחר כך קיבלנו ",
			suffix: " שוב.",
		};
		const narrowed = {
			...full,
			spanStart: full.spanStart + 1,
			quote: "משה",
			prefix: `${full.prefix}מ`,
		};
		const change = { kind: "article_mentions", targetId: "27" } as const;
		current().changes = [
			{
				...change,
				before: null,
				after: { contentHash, links: [prior] },
				labels: {},
			},
		];
		mocks.mention.mockResolvedValue({
			articleId: "27",
			contentHash,
			title: "מאמר",
			perekId: 52,
		});
		mocks.tool.mockResolvedValue({
			data: { articleId: "27", occurrences: [full] },
			catalogue: {
				...empty,
				targets: [
					{ kind: "article_mentions", id: "27", current: { contentHash } },
				],
				references: { entry: [{ id, name: "משה רבנו" }] },
				articleMentionGroundings: [
					{
						articleId: "27",
						contentHash,
						links: [full],
						narrowedLinks: [{ classified: full, link: narrowed }],
					},
				],
			},
		});
		const input = await claim();
		const read = await readContributionWorkerContext({
			...input,
			name: "article_mention_candidates",
			arguments: { id: "27", quote: "ממשה" },
		});
		if ("error" in read) throw new Error("Expected a source receipt");
		await completeContributionAgentWork({
			...input,
			receipts: [read.receipt],
			content: output("revised", {
				draft: {
					changes: [
						{ ...change, after: { contentHash, links: [prior, full] } },
					],
				},
			}),
		});
		expect(mocks.revise.mock.calls[0][2].changes).toEqual([
			{ ...change, after: { contentHash, links: [prior, narrowed] } },
		]);
		expect(mocks.create).not.toHaveBeenCalled();
	});

	it("adds receipt-backed article evidence while revising the same PR and retaining its other fields", async () => {
		const input = await claim();
		const quote = "בראשית א כו";
		const chapter = {
			seferName: "בראשית",
			additionalLetter: null,
			perekInContext: 1,
			pasukCount: 31,
		};
		mocks.perek.mockResolvedValue({ id: 1, coordinates: chapter });
		const change = {
			kind: "article_links" as const,
			targetId: "27",
			before: null,
			after: {
				commands: [
					{
						relationshipKey: "coveringSources" as const,
						action: "add" as const,
						target: { pasukCoordinates: [{ perekId: 1, pasuk: 26 }] },
					},
				],
			},
			labels: {},
		};
		current().changes = [change];
		const original = structuredClone(current());
		mocks.article.mockResolvedValue({
			plainText: quote,
			state: { contentHash: "a".repeat(32), sourceHash: "b".repeat(64) },
		});
		mocks.tool.mockResolvedValue({
			data: {
				id: "27",
				cursor: 0,
				total: quote.length,
				text: quote,
				nextCursor: null,
			},
			catalogue: {
				...empty,
				articleGroundings: [
					{
						articleId: "27",
						sourceHash: "b".repeat(64),
						coordinates: [{ perekId: 1, pasuk: 26 }],
						chapters: [
							{
								id: 1,
								fingerprint: createHash("sha256")
									.update(canonicalJson(chapter))
									.digest("hex"),
							},
						],
						citations: [
							{
								perekId: 1,
								pasuk: 26,
								pasukTo: 26,
								label: quote,
								quote,
								spanStart: 0,
								spanEnd: quote.length,
							},
						],
					},
				],
			},
		});
		const read = await readContributionWorkerContext({
			...input,
			name: "article_text",
			arguments: { id: "27" },
		});
		if ("error" in read) throw new Error("Expected a source receipt");
		mocks.revise.mockImplementationOnce(async (_conn, item, draft) => {
			item.evidence = draft.evidence;
			item.revision++;
			return true;
		});
		await completeContributionAgentWork({
			...input,
			receipts: [read.receipt],
			content: output("revised", { draft: { evidenceIndexes: [0] } }),
		});
		expect(current()).toMatchObject({
			id: original.id,
			title: original.title,
			description: original.description,
			changes: original.changes,
			revision: original.revision + 1,
		});
		expect(current().evidence).toHaveLength(2);
		expect(current().evidence[0]).toEqual(original.evidence[0]);
		expect(current().evidence[1]).toMatchObject({
			citation: quote,
			quote,
			articleSource: { articleId: "27", spanStart: 0, spanEnd: quote.length },
		});
		expect(mocks.create).not.toHaveBeenCalled();
		expect(job().result).toMatchObject({
			changed: true,
			pendingCommentIds: [],
		});
	});
	it("keeps unexpected argument-validator faults fatal without returning model feedback", async () => {
		const input = await claim();
		const failure = new TypeError("Internal validation failure");
		const spy = vi
			.spyOn(toolArguments, "validateContributionAgentToolArguments")
			.mockImplementation(() => {
				throw failure;
			});
		try {
			await expect(
				readContributionWorkerContext({
					...input,
					name: "record",
					arguments: { kind: "entity", id },
				}),
			).rejects.toBe(failure);
			expect(mocks.tool).not.toHaveBeenCalled();
		} finally {
			spy.mockRestore();
		}
	});
	it.each(["invalidAction", "untypedFailure"])(
		"records a failed AWS pass without writes for %s",
		async (failure) => {
			agent().provider = "aws_llm";
			current().assignee = { kind: "aws_llm", agentId: jobId };
			job().provider = "aws_llm";
			if (failure === "invalidAction")
				mocks.aws.mockResolvedValue({
					content: JSON.stringify({ action: "approve" }),
					model: "configured-model",
				});
			else mocks.aws.mockRejectedValue("private untyped provider failure");
			expect(await runAwsContributionAgentTask()).toMatchObject({
				status: "failed",
			});
			expect(job().status).toBe("failed");
			expect(job().error).toBe(
				failure === "invalidAction"
					? "Invalid agent action"
					: "AWS agent failed",
			);
			expect(mocks.revise).not.toHaveBeenCalled();
			expect(mocks.create).not.toHaveBeenCalled();
		},
	);
	it("locks the complete contribution graph before final item, agent and domain reads for a PR revision", async () => {
		const input = await claim(),
			order: string[] = [];
		mocks.lockContext.mockImplementation(async () => {
			order.push("graph");
		});
		mocks.read.mockImplementation(async () => {
			order.push("item");
			return structuredClone(mocks.item);
		});
		mocks.assigned.mockImplementation(async (_conn, _assignee, lock) => {
			order.push(lock ? "locked-agent" : "agent");
			return structuredClone(mocks.agent);
		});
		mocks.initial.mockImplementation(async () => {
			order.push("domain");
			return {
				data: {},
				catalogue: empty,
				hash: "fresh-initial-context",
				relatedIds: [],
			};
		});
		await completeContributionAgentWork({
			...input,
			content: output("revised", { draft: { title: "Reviewed correction" } }),
		});
		const final = order.slice(order.indexOf("graph"));
		expect(final[0]).toBe("graph");
		expect(final.indexOf("item")).toBeGreaterThan(0);
		expect(final.indexOf("locked-agent")).toBeGreaterThan(
			final.indexOf("item"),
		);
		expect(final.indexOf("domain")).toBeGreaterThan(
			final.indexOf("locked-agent"),
		);
		expect(mocks.initial.mock.calls.at(-1)?.[2]).toBe(true);
		expect(mocks.lockContext).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ id, kind: "pr" }),
			[],
		);
	});
	it("locks and records the accepted agent configuration before reading domain context", async () => {
		await claim();
		const locked = mocks.assigned.mock.calls.findIndex(
			(call) => call[2] === true,
		);
		expect(locked).toBeGreaterThanOrEqual(0);
		expect(mocks.touch.mock.invocationCallOrder[0]).toBeLessThan(
			mocks.assigned.mock.invocationCallOrder[locked],
		);
		expect(mocks.assigned.mock.invocationCallOrder[locked]).toBeLessThan(
			mocks.initial.mock.invocationCallOrder[0],
		);
	});
	it.each(["version", "bundle", "disabled"])(
		"does not spend a lease when %s races the final claim configuration lock",
		async (changed) => {
			const prior = structuredClone(agent()),
				locked = structuredClone(agent());
			if (changed === "version") locked.version++;
			if (changed === "bundle") locked.bundleHash = "b".repeat(64);
			if (changed === "disabled") locked.enabled = false;
			mocks.assigned.mockResolvedValueOnce(prior).mockResolvedValueOnce(locked);
			const original = structuredClone(current());
			expect(
				await claimContributionGeneration({
					workerId: "race",
					protocolVersion: 2,
					supportedTasks: ["pr_resolution"],
				}),
			).toBeNull();
			expect(current()).toEqual(original);
			expect(mocks.initial).not.toHaveBeenCalled();
		},
	);
	it("persists valid clarification without a draft while preserving the approved proposal", async () => {
		current().events.push({
			id: "approved",
			kind: "approved",
			actor: { ...human, isDoradsoft: true },
			body: "approved",
			at: "now",
			revision: current().revision,
		});
		const input = await claim(),
			original = structuredClone(current());
		const content = JSON.stringify({
			outcome: "clarification",
			summary: "Please confirm the source identity",
			responses: [
				{
					commentId,
					status: "needs_input",
					body: "Which supplied source is intended?",
				},
			],
		});
		await completeContributionAgentWork({ ...input, content });
		expect(current().revision).toBe(original.revision);
		expect(current().changes).toEqual(original.changes);
		expect(current().events.find((event) => event.id === "approved")).toEqual(
			original.events.find((event) => event.id === "approved"),
		);
		expect(job()).toMatchObject({
			status: "needs_input",
			result: {
				outcome: "clarification",
				changed: false,
				pendingCommentIds: [commentId],
			},
		});
		expect(mocks.revise).not.toHaveBeenCalled();
		expect(mocks.create).not.toHaveBeenCalled();
	});
	it.each(["bundle", "api", "protocol"])(
		"an older server cannot read, complete or fail a running incompatible %s lease",
		async (incompatible) => {
			const input = await claim();
			if (incompatible === "bundle") {
				job().bundleHash = "b".repeat(64);
				agent().bundleHash = "b".repeat(64);
			}
			if (incompatible === "api") job().apiVersion++;
			if (incompatible === "protocol")
				Object.assign(agent().bundle, { protocolVersion: 3 });
			const original = structuredClone(current());
			await expect(
				readContributionWorkerContext({
					...input,
					name: "discussion",
					arguments: { source: "item" },
				}),
			).rejects.toThrow(/bundle|API/);
			await expect(
				completeContributionAgentWork({ ...input, content: output() }),
			).rejects.toThrow(/bundle|API/);
			expect(
				await failContributionGeneration({
					...input,
					error: "Older worker rejected the response",
				}),
			).toBe(false);
			expect(current()).toEqual(original);
			expect(mocks.tool).not.toHaveBeenCalled();
			expect(mocks.revise).not.toHaveBeenCalled();
		},
	);
	it("does not fail an otherwise-owned lease during a current configuration race", async () => {
		const input = await claim();
		agent().version++;
		const original = structuredClone(current());
		await expect(
			completeContributionAgentWork({ ...input, content: output() }),
		).rejects.toThrow("configuration");
		expect(
			await failContributionGeneration({
				...input,
				error: "Configuration changed",
			}),
		).toBe(false);
		expect(current()).toEqual(original);
	});
	it("returns an identical completed receipt across release versions without executing the newer declarations", async () => {
		const input = await claim(),
			request = { ...input, content: output() };
		expect(await completeContributionAgentWork(request)).toEqual({ prIds: [] });
		agent().installedVersion = "tanahpedia-agents-v4";
		agent().bundleHash = "b".repeat(64);
		job().bundleHash = agent().bundleHash;
		job().bundleVersion = agent().installedVersion;
		job().apiVersion++;
		mocks.initial.mockClear();
		expect(await completeContributionAgentWork(request)).toEqual({ prIds: [] });
		expect(mocks.initial).not.toHaveBeenCalled();
		expect(
			current().events.filter((event) => event.kind === "agent_response"),
		).toHaveLength(1);
	});
	it.each([
		"bundle",
		"api",
		"protocol",
		"newer-release",
		"older-release",
		"job-api",
		"job-bundle",
	])(
		"leaves incompatible %s jobs untouched before normalization or attempt exhaustion",
		async (incompatible) => {
			job().attempts = 3;
			if (incompatible === "bundle") agent().bundleHash = "b".repeat(64);
			if (incompatible === "api") agent().bundle.apiVersion++;
			if (incompatible === "protocol")
				Object.assign(agent().bundle, { protocolVersion: 3 });
			if (incompatible === "newer-release")
				agent().installedVersion = agent().installedVersion.replace(
					/\d+$/,
					(version) => String(Number(version) + 1),
				);
			if (incompatible === "older-release")
				agent().installedVersion = "tanahpedia-agents-v0";
			if (incompatible === "job-api") job().apiVersion++;
			if (incompatible === "job-bundle") job().bundleHash = "b".repeat(64);
			const original = structuredClone(current());
			mocks.query.mockResolvedValueOnce([{ id }]).mockResolvedValueOnce([]);
			expect(
				await claimContributionGeneration({
					workerId: "old-server",
					protocolVersion: 2,
					supportedTasks: ["pr_resolution"],
				}),
			).toBeNull();
			expect(current()).toEqual(original);
			expect(mocks.queue).not.toHaveBeenCalled();
			expect(mocks.initial).not.toHaveBeenCalled();
			expect(mocks.query.mock.calls[1][1]).toContain("AND c.id NOT IN (?)");
			expect(mocks.query.mock.calls[1][2]).toContain(id);
		},
	);
	it("skips an incompatible task without starving the next locally implemented assignment", async () => {
		const incompatible = structuredClone(current()),
			next = structuredClone(current());
		next.id = commentId;
		mocks.read.mockResolvedValueOnce(incompatible).mockResolvedValueOnce(next);
		mocks.assigned
			.mockResolvedValueOnce({
				...agent(),
				installedVersion: agent().installedVersion.replace(/\d+$/, (version) =>
					String(Number(version) + 1),
				),
			})
			.mockResolvedValueOnce(agent());
		mocks.query
			.mockResolvedValueOnce([{ id }])
			.mockResolvedValueOnce([{ id: commentId }]);
		const value = await claimContributionGeneration({
			workerId: "one",
			protocolVersion: 2,
			supportedTasks: ["pr_resolution"],
		});
		expect(value?.issueId).toBe(commentId);
		expect(incompatible.generation).toMatchObject({
			attempts: 0,
			status: "queued",
			leaseHash: null,
		});
		expect(mocks.queue).not.toHaveBeenCalled();
		expect(mocks.initial).toHaveBeenCalledTimes(1);
	});
	it("receipts an already-implemented issue without duplicate PR creation or a fake clarification", async () => {
		current().kind = "issue";
		job().task = "issue_implementation";
		mocks.initial.mockResolvedValue({
			data: {
				item: { id },
				related: {
					total: 1,
					items: [{ id: commentId, state: "open" }],
					nextCursor: null,
				},
			},
			catalogue: empty,
			hash: "prior-work",
			relatedIds: [commentId],
		});
		const input = await claim(),
			request = { ...input, content: output("unchanged") };
		expect(await completeContributionAgentWork(request)).toEqual({ prIds: [] });
		expect(await completeContributionAgentWork(request)).toEqual({ prIds: [] });
		expect(job()).toMatchObject({
			status: "completed",
			result: { outcome: "unchanged", changed: false },
		});
		expect(
			current().events.filter((event) => event.kind === "agent_response"),
		).toHaveLength(1);
		expect(mocks.create).not.toHaveBeenCalled();
	});
	it("leaves idle queues untouched and reports exhausted leases without making another inference attempt", async () => {
		mocks.query.mockResolvedValueOnce([]);
		expect(
			await claimContributionGeneration({
				workerId: "one",
				protocolVersion: 2,
				supportedTasks: ["pr_resolution"],
			}),
		).toBeNull();
		job().attempts = 3;
		mocks.query.mockResolvedValueOnce([{ id }]).mockResolvedValueOnce([]);
		expect(
			await claimContributionGeneration({
				workerId: "one",
				protocolVersion: 2,
				supportedTasks: ["pr_resolution"],
			}),
		).toBeNull();
		expect(job().status).toBe("failed");
		expect(mocks.initial).not.toHaveBeenCalled();
	});
	it.each([
		{ status: "failed" as const, expiry: null, claims: false },
		{ status: "running" as const, expiry: "future", claims: false },
		{
			status: "running" as const,
			expiry: "2000-01-01T00:00:00.000Z",
			claims: true,
		},
	])(
		"repairs only non-queueable $status leases while reclaiming expired ones",
		async ({ status, expiry, claims }) => {
			job().status = status;
			job().leaseExpiresAt =
				expiry === "future"
					? new Date(Date.now() + 60000).toISOString()
					: expiry;
			if (!claims)
				mocks.query.mockResolvedValueOnce([{ id }]).mockResolvedValueOnce([]);
			const value = await claimContributionGeneration({
				workerId: "one",
				protocolVersion: 2,
				supportedTasks: ["pr_resolution"],
			});
			expect(Boolean(value)).toBe(claims);
			expect(mocks.sync).toHaveBeenCalledTimes(claims ? 0 : 1);
		},
	);
	it("stops a repeated stale queue row instead of looping", async () => {
		job().status = "failed";
		expect(
			await claimContributionGeneration({
				workerId: "one",
				protocolVersion: 2,
				supportedTasks: ["pr_resolution"],
			}),
		).toBeNull();
		expect(mocks.query).toHaveBeenCalledTimes(2);
		expect(mocks.sync).toHaveBeenCalledTimes(1);
		expect(mocks.initial).not.toHaveBeenCalled();
	});
	it("stops a repeated incompatible-agent queue row instead of looping", async () => {
		mocks.assigned.mockResolvedValue({
			...agent(),
			provider: "aws_llm" as const,
		});
		expect(
			await claimContributionGeneration({
				workerId: "one",
				protocolVersion: 2,
				supportedTasks: ["pr_resolution"],
			}),
		).toBeNull();
		expect(mocks.query).toHaveBeenCalledTimes(2);
		expect(mocks.sync).toHaveBeenCalledTimes(1);
		expect(mocks.initial).not.toHaveBeenCalled();
	});
	it("bounds stale-status projection repairs at two hundred rows", async () => {
		job().status = "failed";
		let scan = 0;
		mocks.query.mockImplementation(async () => [
			{
				id: `00000000-0000-4000-8000-${String(scan++).padStart(12, "0")}`,
			},
		]);
		mocks.read.mockImplementation(async (_conn, rowId: string) => ({
			...structuredClone(current()),
			id: rowId,
		}));
		expect(
			await claimContributionGeneration({
				workerId: "one",
				protocolVersion: 2,
				supportedTasks: ["pr_resolution"],
			}),
		).toBeNull();
		expect(mocks.query).toHaveBeenCalledTimes(200);
		expect(mocks.sync).toHaveBeenCalledTimes(200);
		expect(mocks.initial).not.toHaveBeenCalled();
	});
	it("bounds incompatible-agent projection repairs at two hundred rows", async () => {
		let scan = 0;
		mocks.query.mockImplementation(async () => [
			{
				id: `00000000-0000-4000-8000-${String(scan++).padStart(12, "0")}`,
			},
		]);
		mocks.read.mockImplementation(async (_conn, rowId: string) => ({
			...structuredClone(current()),
			id: rowId,
		}));
		mocks.assigned.mockImplementation(async () => ({
			...agent(),
			provider: "aws_llm" as const,
		}));
		expect(
			await claimContributionGeneration({
				workerId: "one",
				protocolVersion: 2,
				supportedTasks: ["pr_resolution"],
			}),
		).toBeNull();
		expect(mocks.query).toHaveBeenCalledTimes(200);
		expect(mocks.sync).toHaveBeenCalledTimes(200);
		expect(mocks.initial).not.toHaveBeenCalled();
	});
	it("settles an ineligible agent instead of letting it starve later queued work", async () => {
		agent().enabled = false;
		mocks.query.mockResolvedValueOnce([{ id }]).mockResolvedValueOnce([]);
		expect(
			await claimContributionGeneration({
				workerId: "one",
				protocolVersion: 2,
				supportedTasks: ["pr_resolution"],
			}),
		).toBeNull();
		expect(job()).toMatchObject({ status: "needs_input", attempts: 0 });
		expect(mocks.queue).toHaveBeenCalledWith(
			expect.anything(),
			expect.anything(),
			expect.objectContaining({ kind: "system" }),
			"assignment",
			[],
		);
		expect(mocks.initial).not.toHaveBeenCalled();
	});
	it("normalizes a queued configuration race before leasing the refreshed request", async () => {
		job().agentVersion = 1;
		job().attempts = 3;
		job().triggerEventIds = [commentId];
		agent().version = 2;
		const input = await claim();
		expect(input.jobId).toBe(commentId);
		expect(job()).toMatchObject({
			agentVersion: 2,
			attempts: 1,
			status: "running",
			triggerEventIds: [commentId],
		});
		expect(mocks.queue).toHaveBeenCalledTimes(1);
		expect(mocks.initial).toHaveBeenCalledTimes(1);
	});
	it("continues to the next eligible item after atomically pausing a disabled assignment", async () => {
		const paused = structuredClone(current()),
			next = structuredClone(current());
		next.id = commentId;
		mocks.read.mockResolvedValueOnce(paused).mockResolvedValueOnce(next);
		mocks.assigned
			.mockResolvedValueOnce({ ...agent(), enabled: false })
			.mockResolvedValueOnce(agent());
		mocks.queue.mockImplementationOnce(async (_conn, item) => {
			item.generation.status = "needs_input";
			return true;
		});
		mocks.query
			.mockResolvedValueOnce([{ id }])
			.mockResolvedValueOnce([{ id: commentId }]);
		const claimed = await claimContributionGeneration({
			workerId: "one",
			protocolVersion: 2,
			supportedTasks: ["pr_resolution"],
		});
		expect(claimed?.issueId).toBe(commentId);
		expect(paused.generation?.status).toBe("needs_input");
		expect(paused.generation?.attempts).toBe(0);
		expect(mocks.query).toHaveBeenCalledTimes(2);
	});
	it("creates issue implementation PRs under the registry identity and atomic completion hook", async () => {
		current().kind = "issue";
		job().task = "issue_implementation";
		mocks.create.mockImplementation(async (_context, _result, hooks) => {
			await hooks.beforeCreate({});
			const item = structuredClone(current()),
				prs = [{ id }];
			await hooks.afterCreate({}, item, prs);
			item.version++;
			mocks.item = item;
			return prs;
		});
		const input = await claim();
		const result = await completeContributionAgentWork({
			...input,
			content: output("implemented", {
				pullRequests: [
					{
						title: "הצעה",
						description: "מקור",
						evidenceIndexes: [0],
						changes: [
							{
								kind: "entry",
								after: {
									title: "חדש",
									uniqueName: "חדש",
									entityType: "PERSON",
									displayName: "חדש",
								},
							},
						],
					},
				],
			}),
		});
		expect(result.prIds).toEqual([id]);
		expect(mocks.lockContext).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ id, kind: "issue" }),
			[],
		);
		expect(mocks.lockContext.mock.invocationCallOrder[0]).toBeLessThan(
			mocks.assigned.mock.invocationCallOrder[
				mocks.assigned.mock.calls.length - 1
			],
		);
		expect(mocks.assigned.mock.calls.at(-1)?.[2]).toBe(true);
		expect(mocks.initial.mock.calls.at(-1)?.[2]).toBe(true);
		expect(
			mocks.assigned.mock.invocationCallOrder[
				mocks.assigned.mock.calls.length - 1
			],
		).toBeLessThan(
			mocks.initial.mock.invocationCallOrder[
				mocks.initial.mock.calls.length - 1
			],
		);
		expect(mocks.create.mock.calls[0][2]).toMatchObject({
			actor: { id: `agent:${jobId}`, isDoradsoft: false },
			promptVersion: agent().installedVersion,
		});
		expect(job()).toMatchObject({
			status: "completed",
			prIds: [id],
			result: { outcome: "implemented", changed: true },
		});
	});
	it("AWS idle and failed runs stop without blindly retrying the inference", async () => {
		mocks.query.mockResolvedValueOnce([]);
		expect(await runAwsContributionAgentTask()).toEqual({ status: "idle" });
		agent().provider = "aws_llm";
		current().assignee = { kind: "aws_llm", agentId: jobId };
		job().provider = "aws_llm";
		mocks.aws.mockRejectedValueOnce(new Error("inference failed"));
		expect(await runAwsContributionAgentTask()).toMatchObject({
			status: "failed",
			error: "inference failed",
		});
		expect(mocks.aws).toHaveBeenCalledTimes(1);
		expect(job().status).toBe("failed");
	});
	it.each(["missingTask", "savedBundle", "installedBundle", "disabled"])(
		"rejects a %s lease change before tool execution or context disclosure",
		async (change) => {
			const input = await claim();
			if (change === "missingTask") delete job().task;
			if (change === "savedBundle") job().bundleHash = "f".repeat(64);
			if (change === "installedBundle") agent().bundleHash = "f".repeat(64);
			if (change === "disabled") agent().enabled = false;
			const before = structuredClone(current());
			mocks.initial.mockClear();
			await expect(
				readContributionWorkerContext({
					...input,
					name: "record",
					arguments: { kind: "entity", id },
				}),
			).rejects.toThrow(
				/agent task changed|does not implement|configuration or bundle changed/,
			);
			expect(mocks.initial).not.toHaveBeenCalled();
			expect(mocks.tool).not.toHaveBeenCalled();
			expect(current()).toEqual(before);
		},
	);
	it.each(["object", "oversize"])(
		"rejects an invalid %s receipt collection before replaying any tool",
		async (shape) => {
			const receipts =
				shape === "object" ? {} : Array.from({ length: 1001 }, () => ({}));
			const input = await claim();
			const before = structuredClone(current());
			await expect(
				readContributionWorkerContext({
					...input,
					name: "record",
					arguments: { kind: "entity", id },
					receipts,
				}),
			).rejects.toThrow("Invalid context receipts");
			expect(mocks.tool).not.toHaveBeenCalled();
			expect(current()).toEqual(before);
		},
	);
	it("rejects an undeclared prior receipt before evaluating its arguments", async () => {
		const input = await claim();
		await expect(
			readContributionWorkerContext({
				...input,
				name: "record",
				arguments: { kind: "entity", id },
				receipts: [
					{ name: "execute_sql", arguments: {}, hash: "a".repeat(64) },
				],
			}),
		).rejects.toThrow("Unsupported agent tool");
		expect(mocks.tool).not.toHaveBeenCalled();
	});
	it.each(["g".repeat(64), "a".repeat(63)])(
		"rejects invalid bundle hashes before registry access: %s",
		async (hash) => {
			await expect(getContributionWorkerBundle({ hash })).rejects.toThrow(
				"Invalid bundle hash",
			);
		},
	);
	it("leases a same-PR resolution using registered task/provider/bundle metadata", async () => {
		const input = await claim();
		expect(input.version).toBe(7);
		expect(current().generation).toMatchObject({
			task: "pr_resolution",
			provider: "local_llm",
			agentId: jobId,
			agentVersion: 1,
			attempts: 1,
			bundleHash: agent().bundleHash,
		});
		expect(mocks.query.mock.calls[0][2][0]).toBe("local_llm");
		expect(current().generation?.leaseHash).not.toBe(input.token);
	});
	it("returns only fixed argument feedback after a valid lease without reading or writing a target", async () => {
		const input = await claim(),
			before = structuredClone(current());
		expect(
			await readContributionWorkerContext({
				...input,
				name: "record",
				arguments: { kind: "target:article_links", id },
			}),
		).toEqual({
			error: {
				type: "invalid_tool_arguments",
				code: "invalid_article_id",
				message: CONTRIBUTION_AGENT_TOOL_ERRORS.invalid_article_id,
			},
		});
		expect(mocks.tool).not.toHaveBeenCalled();
		expect(current()).toEqual(before);
		expect(mocks.create).not.toHaveBeenCalled();
		expect(mocks.revise).not.toHaveBeenCalled();
	});
	it.each([
		[
			"scripture_occurrences",
			{ spellings: ["מצרים"], book: "שמות", limit: 100 },
		],
		["scripture_chapter", { perekId: 51, cursor: 2, limit: 25 }],
		["place_profile_words", { id, cursor: 1, limit: 50 }],
	])(
		"dispatches declared %s reads and emits an exact replay receipt",
		async (name, args) => {
			const input = await claim();
			const result = {
				data: { items: [{ text: "מִצְרָיְמָה" }], total: 1, nextCursor: null },
				catalogue: empty,
			};
			mocks.tool.mockResolvedValueOnce(result);
			const read = await readContributionWorkerContext({
				...input,
				name,
				arguments: args,
			});
			expect(mocks.tool).toHaveBeenCalledWith(
				expect.anything(),
				current(),
				name,
				args,
			);
			expect(read).toMatchObject({
				data: result.data,
				receipt: {
					name,
					arguments: args,
					hash: createHash("sha256")
						.update(canonicalJson(result))
						.digest("hex"),
				},
			});
		},
	);
	it("reuses matching immutable tool receipts and rejects a changed cached receipt", async () => {
		const input = await claim();
		const args = { perekId: 51, cursor: 0, limit: 25 };
		const first = await readContributionWorkerContext({
			...input,
			name: "scripture_chapter",
			arguments: args,
		});
		if (!first.receipt) throw new Error("Expected a scripture read receipt");
		const dependent = () =>
			readContributionWorkerContext({
				...input,
				receipts: [first.receipt],
				name: "record",
				arguments: { kind: "entity", id },
			});
		await dependent();
		await dependent();
		const names = mocks.tool.mock.calls.map((call) => call[2]);
		expect(names).toEqual([
			"scripture_chapter",
			"scripture_chapter",
			"record",
			"record",
		]);

		mocks.tool.mockClear();
		await expect(
			readContributionWorkerContext({
				...input,
				receipts: [{ ...first.receipt, hash: "0".repeat(64) }],
				name: "record",
				arguments: { kind: "entity", id },
			}),
		).rejects.toThrow("tool-read record or discussion changed");
		expect(mocks.tool).not.toHaveBeenCalled();
	});

	it("evicts only the oldest immutable read when the bounded receipt cache fills", async () => {
		const input = await claim();
		const result = {
			data: { items: [], total: 0, nextCursor: null },
			catalogue: empty,
		};
		mocks.tool.mockResolvedValue(result);
		const hash = createHash("sha256")
			.update(canonicalJson(result))
			.digest("hex");
		const receipts = Array.from({ length: 65 }, (_, index) => ({
			name: "scripture_chapter",
			arguments: { perekId: index + 1 },
			hash,
		}));
		await readContributionWorkerContext({
			...input,
			receipts,
			name: "record",
			arguments: { kind: "entity", id },
		});
		expect(mocks.tool).toHaveBeenCalledTimes(66);

		mocks.tool.mockClear();
		const reread = (receipt: (typeof receipts)[number]) =>
			readContributionWorkerContext({
				...input,
				receipts: [receipt],
				name: "record",
				arguments: { kind: "entity", id },
			});
		await reread(receipts[0]);
		expect(mocks.tool.mock.calls.map((call) => call[2])).toEqual([
			"scripture_chapter",
			"record",
		]);

		mocks.tool.mockClear();
		await reread(receipts[64]);
		expect(mocks.tool.mock.calls.map((call) => call[2])).toEqual(["record"]);
	});

	it.each(["שמואל", "מלכים", "דברי הימים"])(
		"reads both volumes of %s and accepts an exact volume through the worker",
		async (book) => {
			mocks.tool.mockImplementation(actualContext.readContributionAgentTool);
			const input = await claim(),
				name = "scripture_occurrences",
				args = { spellings: ["מצרים"], book, limit: 100 };
			const firstVolume = expect.objectContaining({
				citation: expect.stringMatching(`^${book} א `),
			});
			const secondVolume = expect.objectContaining({
				citation: expect.stringMatching(`^${book} ב `),
			});
			const both = await readContributionWorkerContext({
				...input,
				name,
				arguments: args,
			});
			expect(both).toMatchObject({
				data: { items: expect.arrayContaining([firstVolume, secondVolume]) },
				receipt: { arguments: args },
			});
			if (!both.receipt) throw new Error("Expected a scripture read receipt");
			const volume = await readContributionWorkerContext({
				...input,
				receipts: [both.receipt],
				name,
				arguments: { ...args, book: `${book} ב` },
			});
			expect(volume).toMatchObject({
				data: { items: expect.arrayContaining([secondVolume]) },
				receipt: { arguments: { book: `${book} ב` } },
			});
			expect(volume.data).not.toMatchObject({
				items: expect.arrayContaining([firstVolume]),
			});
		},
	);

	it.each([
		{ perekId: 842, expected: "עזרא", other: "נחמיה" },
		{ perekId: 852, expected: "נחמיה", other: "עזרא" },
	])(
		"reads the exact $expected filter from the Perek and excludes $other",
		async ({ perekId, expected, other }) => {
			mocks.tool.mockImplementation(actualContext.readContributionAgentTool);
			const input = await claim();
			const perek = await readContributionWorkerContext({
				...input,
				name: "scripture_chapter",
				arguments: { perekId, limit: 1 },
			});
			expect(perek.data).toMatchObject({
				book: expected,
				citation: `${expected} א`,
			});
			if (!perek.receipt) throw new Error("Expected a Perek read receipt");
			const book = (perek.data as { book: string }).book;
			const occurrences = await readContributionWorkerContext({
				...input,
				receipts: [perek.receipt],
				name: "scripture_occurrences",
				arguments: { book, spellings: ["ירושלם", "ירושלים"], limit: 100 },
			});
			expect(occurrences).toMatchObject({
				data: {
					items: expect.arrayContaining([
						expect.objectContaining({ citation: `${expected} א ב` }),
					]),
					nextCursor: null,
				},
				receipt: { arguments: { book: expected } },
			});
			expect(occurrences.data).not.toMatchObject({
				items: expect.arrayContaining([
					expect.objectContaining({
						citation: expect.stringMatching(`^${other} `),
					}),
				]),
			});
		},
	);

	it("returns compatible current-call feedback for an unknown Sefer and preserves replay and corpus failures", async () => {
		mocks.tool.mockImplementation(actualContext.readContributionAgentTool);
		const input = await claim(),
			name = "scripture_occurrences",
			args = { spellings: ["מצרים"], book: "שמואל ג" };
		expect(
			await readContributionWorkerContext({ ...input, name, arguments: args }),
		).toEqual({
			error: {
				type: "invalid_tool_arguments",
				code: "invalid_arguments",
				message: CONTRIBUTION_AGENT_TOOL_ERRORS.invalid_arguments,
			},
		});
		await expect(
			readContributionWorkerContext({
				...input,
				name,
				arguments: { ...args, book: "שמואל" },
				receipts: [{ name, arguments: args, hash: "a".repeat(64) }],
			}),
		).rejects.toBeInstanceOf(ContributionAgentToolInputError);
		const brokenCorpus = new SyntaxError("Cannot load canonical scripture");
		mocks.tool.mockRejectedValueOnce(brokenCorpus);
		await expect(
			readContributionWorkerContext({
				...input,
				name,
				arguments: { ...args, book: "שמואל" },
			}),
		).rejects.toBe(brokenCorpus);
		expect(current().generation?.status).toBe("running");
	});

	it("can retry a word-list read with a linked PR ID on the same issue lease", async () => {
		current().kind = "issue";
		current().scope = { kind: "place_profile" };
		current().changes = [];
		job().task = "issue_implementation";
		const word = {
			perekId: 51,
			pasukNumber: 1,
			segmentStart: 5,
			segmentEnd: 5,
			text: "מִצְרָ֑יְמָה",
		};
		const linked: Contribution = {
			...structuredClone(current()),
			id: commentId,
			kind: "pr",
			issueId: id,
			changes: [
				{
					kind: "place_profile",
					targetId: id,
					before: null,
					after: { entry: null, identification: null, occurrences: [word] },
					labels: {},
				},
			],
		};
		mocks.read.mockImplementation(async (_conn, requestedId) =>
			structuredClone(requestedId === linked.id ? linked : current()),
		);
		mocks.tool.mockImplementation(actualContext.readContributionAgentTool);
		const input = await claim();
		const before = structuredClone(current());
		const name = "place_profile_words";
		expect(
			await readContributionWorkerContext({ ...input, name, arguments: {} }),
		).toEqual({
			error: {
				type: "invalid_tool_arguments",
				code: "invalid_arguments",
				message: CONTRIBUTION_AGENT_TOOL_ERRORS.invalid_arguments,
			},
		});
		const args = { id: linked.id };
		expect(
			await readContributionWorkerContext({ ...input, name, arguments: args }),
		).toMatchObject({
			data: {
				proposalId: linked.id,
				items: [word],
				total: 1,
				nextCursor: null,
			},
			receipt: { name, arguments: args, hash: expect.any(String) },
		});
		await expect(
			readContributionWorkerContext({
				...input,
				name,
				arguments: args,
				receipts: [{ name, arguments: {}, hash: "a".repeat(64) }],
			}),
		).rejects.toBeInstanceOf(ContributionAgentToolInputError);
		expect(current()).toEqual(before);
	});

	it("does not turn lease, stale context or prior-receipt rejection into recoverable input feedback", async () => {
		const input = await claim(),
			request = {
				...input,
				name: "record",
				arguments: { kind: "target:article_links", id },
			};
		await expect(
			readContributionWorkerContext({ ...request, token: "a".repeat(64) }),
		).rejects.toThrow("owns");
		mocks.initial.mockResolvedValueOnce({
			data: {},
			catalogue: empty,
			hash: "stale",
		});
		await expect(readContributionWorkerContext(request)).rejects.toThrow(
			"context changed",
		);
		mocks.tool.mockRejectedValueOnce(
			new ContributionAgentToolInputError("invalid_arguments"),
		);
		await expect(
			readContributionWorkerContext({
				...request,
				receipts: [
					{
						name: "record",
						arguments: { kind: "entity", id },
						hash: "a".repeat(64),
					},
				],
			}),
		).rejects.toBeInstanceOf(ContributionAgentToolInputError);
		expect(current().generation?.status).toBe("running");
	});
	it.each([
		new Error("Proposal is not linked to this issue"),
		Object.assign(new Error("private SQL"), { code: "ER_LOCK_NOWAIT" }),
		new Error("Missing contribution reference lock contract"),
	])("leaves read execution and storage errors fatal", async (failure) => {
		const input = await claim();
		mocks.tool.mockRejectedValueOnce(failure);
		await expect(
			readContributionWorkerContext({
				...input,
				name: "record",
				arguments: { kind: "entity", id },
			}),
		).rejects.toBe(failure);
		expect(mocks.revise).not.toHaveBeenCalled();
	});
	it("retains a receipt-bearing null result for a valid missing record", async () => {
		const input = await claim();
		mocks.tool.mockResolvedValueOnce({
			data: { record: null },
			catalogue: empty,
		});
		const read = await readContributionWorkerContext({
			...input,
			name: "record",
			arguments: { kind: "entity", id },
		});
		expect(read).toMatchObject({
			data: { record: null },
			receipt: { hash: expect.any(String) },
			schema: expect.any(Object),
		});
		expect(read).not.toHaveProperty("error");
	});
	it("AWS receives the same rejected-call feedback without a new receipt or schema authority", async () => {
		agent().provider = "aws_llm";
		current().assignee = { kind: "aws_llm", agentId: jobId };
		job().provider = "aws_llm";
		mocks.aws
			.mockResolvedValueOnce({
				content: JSON.stringify({
					action: "tool",
					name: "record",
					arguments: { kind: "target:article_links", id },
				}),
				model: "configured-model",
			})
			.mockResolvedValueOnce({
				content: JSON.stringify({
					action: "complete",
					result: JSON.parse(output()),
				}),
				model: "configured-model",
			});
		expect(await runAwsContributionAgentTask()).toMatchObject({
			status: "completed",
		});
		expect(mocks.tool).not.toHaveBeenCalled();
		expect(mocks.aws.mock.calls[1][2]).toEqual(mocks.aws.mock.calls[0][2]);
		expect(JSON.parse(mocks.aws.mock.calls[1][1]).turns).toEqual([
			{
				request: {
					action: "tool",
					name: "record",
					arguments: { kind: "target:article_links", id },
				},
				response: {
					error: {
						type: "invalid_tool_arguments",
						code: "invalid_article_id",
						message: CONTRIBUTION_AGENT_TOOL_ERRORS.invalid_article_id,
					},
				},
			},
		]);
		expect(mocks.aws.mock.calls[1][3].signal).toBe(
			mocks.aws.mock.calls[0][3].signal,
		);
		expect(mocks.revise).not.toHaveBeenCalled();
	});
	it("validates dynamic read receipts and expands permitted final IDs", async () => {
		const input = await claim();
		const read = await readContributionWorkerContext({
			...input,
			name: "record",
			arguments: { kind: "entity", id },
		});
		if ("error" in read) throw new Error("Expected a successful read");
		expect(read.receipt.hash).toMatch(/^[a-f0-9]{64}$/);
		expect(JSON.stringify(read.schema)).toContain(id);
		await completeContributionAgentWork({
			...input,
			receipts: [read.receipt],
			content: output("revised", {
				draft: {
					changes: [
						{ kind: "metadata", targetId: id, after: { displayName: "new" } },
					],
				},
			}),
		});
		expect(mocks.revise).toHaveBeenCalledTimes(1);
		expect(mocks.create).not.toHaveBeenCalled();
		const lockedReads = mocks.tool.mock.calls
			.map((call, index) => ({ call, index }))
			.filter(({ call }) => call[4] === true);
		expect(lockedReads).toHaveLength(1);
		expect(lockedReads[0].call.slice(2)).toEqual([
			"record",
			{ kind: "entity", id },
			true,
		]);
		expect(mocks.lockContext.mock.invocationCallOrder[0]).toBeLessThan(
			mocks.tool.mock.invocationCallOrder[lockedReads[0].index],
		);
	});
	it("uses current API article read receipts to resolve the same PR with known nested identities", async () => {
		const input = await claim();
		expect(input.apiVersion).toBe(CONTRIBUTION_API_VERSION);
		expect(agent().installedVersion).toBe("tanahpedia-agents-v20");
		mocks.tool.mockResolvedValue({
			data: {
				kind: "target:article_links",
				id: "27",
				sourceHash: "a".repeat(64),
			},
			catalogue: {
				...empty,
				targets: [{ kind: "article_links", id: "27" }],
				references: { perek: [{ id: 99, name: "פרק" }] },
			},
		});
		const read = await readContributionWorkerContext({
			...input,
			name: "record",
			arguments: { kind: "target:article_links", id: "27" },
		});
		expect(JSON.stringify(read.schema)).toContain('"const":"article_links"');
		const changes = [
			{
				kind: "article_links",
				targetId: "27",
				after: {
					commands: [
						{
							relationshipKey: "primaryPerek",
							action: "replace",
							target: { perekId: 99 },
						},
					],
				},
			},
		];
		await completeContributionAgentWork({
			...input,
			receipts: [read.receipt],
			content: output("revised", { draft: { changes } }),
		});
		expect(mocks.revise).toHaveBeenCalledOnce();
		expect(mocks.revise.mock.calls[0][2]).toMatchObject({ changes });
		expect(mocks.create).not.toHaveBeenCalled();
	});

	it("rejects an article source hash change outside the read text page before authoring", async () => {
		const input = await claim();
		const data = {
			id: "27",
			text: "unchanged first page",
			total: 40000,
			nextCursor: 4000,
			sourceHash: "a".repeat(64),
		};
		mocks.tool.mockResolvedValue({ data, catalogue: empty });
		const read = await readContributionWorkerContext({
			...input,
			name: "article_text",
			arguments: { id: "27", cursor: 0 },
		});
		mocks.tool.mockResolvedValue({
			data: { ...data, sourceHash: "b".repeat(64) },
			catalogue: empty,
		});
		await expect(
			completeContributionAgentWork({
				...input,
				receipts: [read.receipt],
				content: output("revised", { draft: { title: "Must not apply" } }),
			}),
		).rejects.toThrow("tool-read record or discussion changed");
		expect(mocks.revise).not.toHaveBeenCalled();
		expect(mocks.create).not.toHaveBeenCalled();
	});
	it("writes one authored same-PR revision and an idempotent immutable response receipt", async () => {
		const input = await claim(),
			originalComment = structuredClone(current().events[0]);
		const body = {
			...input,
			content: output("revised", { draft: { title: "Corrected PR" } }),
		};
		expect(await completeContributionAgentWork(body)).toEqual({ prIds: [] });
		expect(await completeContributionAgentWork(body)).toEqual({ prIds: [] });
		expect(current()).toMatchObject({
			id,
			title: "Corrected PR",
			description: "Keep body",
			revision: 5,
			assignee: { kind: "local_llm" },
			revisionAuthor: {
				id: `agent:${jobId}`,
				name: "Local editor",
				kind: "local_llm",
				isDoradsoft: false,
			},
		});
		expect(current().events[0]).toEqual(originalComment);
		expect(
			current().events.filter((event) => event.kind === "agent_response"),
		).toHaveLength(1);
		expect(current().generation?.result).toMatchObject({
			changed: true,
			addressedCommentIds: [commentId],
			pendingCommentIds: [],
			revision: 5,
		});
		expect(current().generation?.model).toBe("configured-model");
		expect(mocks.revise).toHaveBeenCalledTimes(1);
	});
	it("responds without an authored edit, retaining the exact approved revision", async () => {
		current().events.push({
			id: "approved",
			kind: "approved",
			actor: { ...human, isDoradsoft: true },
			body: "approved",
			at: "now",
			revision: 4,
		});
		const input = await claim();
		await completeContributionAgentWork({ ...input, content: output() });
		expect(current().revision).toBe(4);
		expect(
			current().events.some(
				(event) => event.kind === "approved" && event.revision === 4,
			),
		).toBe(true);
		expect(current().generation?.result?.changed).toBe(false);
		expect(mocks.revise).not.toHaveBeenCalled();
	});
	it("finishes missing-evidence issues as needs_input without creating proposals", async () => {
		current().kind = "issue";
		current().evidence = [];
		current().events = [];
		const input = await claim();
		await completeContributionAgentWork({
			...input,
			content: JSON.stringify({
				outcome: "clarification",
				summary: "נדרש מקור",
				responses: [],
			}),
		});
		expect(current().generation?.status).toBe("needs_input");
		expect(mocks.create).not.toHaveBeenCalled();
	});
	it.each([
		"version",
		"bundle",
		"configuration",
		"context",
		"record",
		"assignment",
		"expiry",
	])("rejects %s drift before an authored edit", async (drift) => {
		const input = await claim();
		const read = await readContributionWorkerContext({
			...input,
			name: "record",
			arguments: { kind: "entity", id },
		});
		if (drift === "version") current().version++;
		if (drift === "bundle") agent().bundleHash = "b".repeat(64);
		if (drift === "configuration") agent().version++;
		if (drift === "context")
			mocks.initial.mockResolvedValue({
				data: {},
				catalogue: empty,
				hash: "changed",
			});
		if (drift === "record")
			mocks.tool.mockResolvedValue({
				data: { changed: true },
				catalogue: empty,
			});
		if (drift === "assignment") current().assignee = { kind: "unassigned" };
		if (drift === "expiry") job().leaseExpiresAt = "2000-01-01T00:00:00Z";
		await expect(
			completeContributionAgentWork({
				...input,
				receipts: [read.receipt],
				content: output("revised", { draft: { title: "Do not write" } }),
			}),
		).rejects.toThrow();
		expect(mocks.revise).not.toHaveBeenCalled();
		expect(current().title).toBe("Existing PR");
	});
	it("does not let a superseded failure overwrite the newly queued human comment pass", async () => {
		const input = await claim();
		job().id = id;
		job().status = "queued";
		await expect(
			completeContributionAgentWork({ ...input, content: output() }),
		).rejects.toThrow();
		expect(current().generation).toMatchObject({
			id,
			status: "queued",
			error: null,
		});
	});
	it("rejects undeclared capabilities and undeclared tools before reading data", async () => {
		await expect(
			claimContributionAgentWork(
				{ workerId: "one", protocolVersion: 2, supportedTasks: ["merge"] },
				"local_llm",
			),
		).rejects.toThrow("protocol");
		const input = await claim();
		await expect(
			readContributionWorkerContext({ ...input, name: "sql", arguments: {} }),
		).rejects.toThrow("Unsupported");
		expect(mocks.tool).not.toHaveBeenCalled();
	});
	it("AWS background work uses one original deadline across tool turns and the identical completion path", async () => {
		agent().provider = "aws_llm";
		current().assignee = { kind: "aws_llm", agentId: jobId };
		job().provider = "aws_llm";
		mocks.aws
			.mockResolvedValueOnce({
				content: JSON.stringify({
					action: "tool",
					name: "discussion",
					arguments: { source: "item", cursor: 20 },
				}),
				model: "configured-model",
			})
			.mockResolvedValueOnce({
				content: JSON.stringify({
					action: "complete",
					result: JSON.parse(output()),
				}),
				model: "configured-model",
			});
		expect(await runAwsContributionAgentTask()).toMatchObject({
			status: "completed",
			contributionId: id,
		});
		expect(mocks.aws.mock.calls[0][3].signal).toBe(
			mocks.aws.mock.calls[1][3].signal,
		);
		expect(mocks.query.mock.calls[0][2][0]).toBe("aws_llm");
		expect(current().events.at(-1)?.actor).toMatchObject({
			kind: "aws_llm",
			isDoradsoft: false,
		});
	});
});

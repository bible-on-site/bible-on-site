import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalJson } from "~/lib/canonical-json";
import {
	type ChangeInput,
	type Contribution,
	record,
	textField,
} from "~/lib/tanahpedia/contributions";

const mocks = vi.hoisted(() => ({
	read: vi.fn(),
	catalogue: vi.fn(),
	create: vi.fn(),
	save: vi.fn(),
	event: vi.fn(),
	send: vi.fn(),
	destroy: vi.fn(),
	fetch: vi.fn(),
	clientSettings: vi.fn(),
	scopeContext: vi.fn(),
	grounding: vi.fn(),
	article: vi.fn(),
	mentionSource: vi.fn(),
	perek: vi.fn(),
	draftSubjects: vi.fn(),
	openSubject: vi.fn(),
}));
vi.mock("~/server/tanahpedia/contribution-article-links.server", () => ({
	readArticleLinkContext: mocks.article,
}));
vi.mock(
	"~/server/tanahpedia/contribution-article-mentions.server",
	async (original) => ({
		...(await original<
			typeof import("~/server/tanahpedia/contribution-article-mentions.server")
		>()),
		readArticleMentionSource: mocks.mentionSource,
	}),
);
vi.mock(
	"~/server/tanahpedia/contribution-perek-reads.server",
	async (original) => ({
		...(await original<
			typeof import("~/server/tanahpedia/contribution-perek-reads.server")
		>()),
		readAgentPerek: mocks.perek,
	}),
);
vi.mock(
	"~/server/tanahpedia/contribution-agent-context.server",
	async (original) => ({
		...(await original<
			typeof import("~/server/tanahpedia/contribution-agent-context.server")
		>()),
		readContributionIssueScopeContext: mocks.scopeContext,
		readContributionArticleGroundingContext: mocks.grounding,
	}),
);
vi.mock("@aws-sdk/client-bedrock-runtime", () => ({
	BedrockRuntimeClient: class {
		constructor(settings: unknown) {
			mocks.clientSettings(settings);
		}
		send = mocks.send;
		destroy = mocks.destroy;
	},
	ConverseCommand: class {
		constructor(public input: unknown) {}
	},
}));
vi.mock("~/server/tanahpedia/contribution-store.server", () => ({
	readContribution: mocks.read,
	saveContribution: mocks.save,
	withContributions: async (fn: (conn: object) => unknown) => fn({}),
}));
vi.mock("~/server/tanahpedia/contribution-subjects.server", () => ({
	loadDraftContributionSubjects: mocks.draftSubjects,
}));
vi.mock(
	"~/server/tanahpedia/contribution-subjects-store.server",
	async (original) => ({
		...(await original<
			typeof import("~/server/tanahpedia/contribution-subjects-store.server")
		>()),
		openSubjectContributions: mocks.openSubject,
	}),
);
vi.mock("~/server/tanahpedia/contribution-changes.server", () => ({
	contributionCatalogue: mocks.catalogue,
}));
vi.mock(
	"~/server/tanahpedia/contribution-catalogue-search.server",
	async (original) => {
		const actual =
			await original<
				typeof import("~/server/tanahpedia/contribution-catalogue-search.server")
			>();
		const suppliedCatalogue = async () =>
			(await mocks.catalogue()) as {
				people?: { id: string; name: string }[];
				places?: { id: string; name: string }[];
				entities?: { id: string; name: string }[];
				references?: Record<
					string,
					{ id: string | number; name: string; ownerId?: string }[]
				>;
				targets?: { kind: string; id: string; label?: string; after?: never }[];
			};
		const rows = async () => {
			const catalogue = await suppliedCatalogue();
			return [
				...(catalogue.people ?? []).map((row) => ({ ...row, kind: "person" })),
				...(catalogue.places ?? []).map((row) => ({ ...row, kind: "place" })),
				...(catalogue.entities ?? []).map((row) => ({
					...row,
					kind: "entity",
				})),
				...Object.entries(catalogue.references ?? {}).flatMap(([kind, rows]) =>
					rows.map((row) => ({ ...row, kind })),
				),
			];
		};
		return {
			...actual,
			selectStaticReferenceCandidates: rows,
			selectDemandReferenceCandidates: rows,
			selectDependentReferenceCandidates: async (
				_conn: unknown,
				ids: string[],
			) =>
				(await rows()).filter(
					(row) =>
						ids.includes(String(row.id)) ||
						("ownerId" in row &&
							typeof row.ownerId === "string" &&
							ids.includes(row.ownerId)),
				),
			selectDemandTargetIds: async () => {
				const catalogue = await suppliedCatalogue();
				const result = new Map<string, string[]>();
				for (const target of catalogue.targets ?? []) {
					result.set(target.kind, [
						...(result.get(target.kind) ?? []),
						target.id,
					]);
				}
				return result;
			},
			loadContributionTargetChoices: async (
				_conn: unknown,
				kind: string,
				ids: string[],
			) =>
				((await suppliedCatalogue()).targets ?? [])
					.filter((target) => target.kind === kind && ids.includes(target.id))
					.map((target) => ({
						kind,
						id: target.id,
						label: target.label as string,
						after: target.after,
					})),
		};
	},
);
vi.mock("~/server/tanahpedia/contribution-service.server", () => ({
	addEvent: mocks.event,
	assertVersion: (item: Contribution, version: number) => {
		if (item.version !== version) throw new Error("Reload");
	},
	createContribution: mocks.create,
}));

import { buildContributionAgentBundle } from "~/server/tanahpedia/contribution-agent-bundle.server";
import { readContributionArticleGroundingContext } from "~/server/tanahpedia/contribution-agent-context.server";
import { contributionAgentResultSchema } from "~/server/tanahpedia/contribution-agent-output.server";
import { contributionAgentActionSchema } from "~/server/tanahpedia/contribution-agent-protocol";
import {
	assertGeneratedReferences,
	awsGenerate,
	contributionOutputSchema,
	contributionSystemPrompt,
	createGeneratedContributionPrs,
	prepareContributionGeneration,
} from "~/server/tanahpedia/contribution-llm.server";
import { ContributionSubjectConflict } from "~/server/tanahpedia/contribution-subjects-store.server";

// Test harness for the shared preparation/inference/creation pipeline. The old
// direct HTTP endpoint was removed; production generation now reaches the same
// stages through contribution-worker.server.ts.
async function testLocalGenerate(
	system: string,
	user: string,
	schema: ReturnType<typeof contributionOutputSchema>,
): Promise<{ content: string; model: string }> {
	const model = process.env.LOCAL_LLM_MODEL?.trim();
	if (!model)
		throw new Error("LOCAL_LLM_MODEL is not configured on the admin server");
	const base = new URL(
		process.env.LOCAL_LLM_URL?.trim() || "http://127.0.0.1:11434",
	);
	if (!["http:", "https:"].includes(base.protocol))
		throw new Error("Invalid local model URL");
	const response = await fetch(new URL("/api/chat", base), {
		method: "POST",
		redirect: "error",
		headers: { "Content-Type": "application/json" },
		body: canonicalJson({
			model,
			stream: false,
			think: false,
			format: schema,
			options: { temperature: 0, num_predict: 4096 },
			messages: [
				{ role: "system", content: system },
				{ role: "user", content: user },
			],
		}),
	});
	if (!response.ok)
		throw new Error(`Local model returned HTTP ${response.status}`);
	const body = record(await response.json(), "local model response");
	const message = record(body.message, "local model message");
	return {
		content: textField(message.content, "model output", 100000),
		model: typeof body.model === "string" ? body.model : model,
	};
}

async function runGenerationPipeline(raw: unknown) {
	const context = await prepareContributionGeneration(raw);
	if (
		context.issue.generation?.task ||
		(context.issue.generation &&
			["queued", "running"].includes(context.issue.generation.status))
	) {
		throw new Error(
			"This issue uses assigned-agent work. Follow or rerun its saved agent task instead of generating another proposal.",
		);
	}
	const generated = await (context.provider === "local_llm"
		? testLocalGenerate
		: awsGenerate)(context.system, context.user, context.schema);
	return createGeneratedContributionPrs(context, generated);
}

const ID = "00000000-0000-4000-8000-000000000001";
const draft = {
	title: "הצעה",
	description: "מקור תומך",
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
};
const input = { id: ID, version: 1 };
let issue: Contribution;
function localOutput(output: unknown) {
	mocks.fetch.mockResolvedValue({
		ok: true,
		json: async () => ({
			model: "local-actual",
			message: {
				content: typeof output === "string" ? output : JSON.stringify(output),
			},
		}),
	});
}

describe("issue-to-PR LLM generation", () => {
	it("preserves the serialized schema property order of legacy attached evidence", () => {
		const catalogue = { people: [], places: [], entities: [], targets: [] };
		const evidence = contributionOutputSchema(catalogue, 2).properties
			.pullRequests.items.properties.evidenceIndexes;
		expect(Object.keys(evidence)).toEqual([
			"type",
			"minItems",
			"uniqueItems",
			"items",
		]);
		expect(Object.keys(evidence.items ?? {})).toEqual([
			"type",
			"minimum",
			"maximum",
		]);
		expect(evidence.items).toEqual({ type: "integer", minimum: 0, maximum: 1 });
	});

	it("does not advertise a scoped target absent from the supplied catalogue", () => {
		const schema = contributionOutputSchema(
			{
				people: [],
				places: [],
				entities: [{ id: ID, name: "Other entity" }],
				targets: [],
				references: {},
			},
			1,
			{ kind: "metadata", targetId: "00000000-0000-4000-8000-000000000002" },
		);
		expect(
			schema.properties.pullRequests.items.properties.changes.items.oneOf,
		).toEqual([{ not: {} }]);
	});
	it.each([false, true])(
		"grounds selected articles before decoding, retaining the existing transaction: %s",
		async (scoped) => {
			const state = {
				contentHash: "a".repeat(32),
				sourceHash: "b".repeat(64),
				perekId: 1,
				authorId: 2,
				coverageVerified: false,
				coveringSources: [],
				dedicationAssignments: [],
				moedIds: [],
			};
			issue.description = "articleId 27";
			const catalogue = {
				people: [],
				places: [],
				entities: [],
				targets: [{ kind: "article_links", id: "27", after: state }],
				references: { article: [{ id: 27, name: "Current article" }] },
			};
			mocks.catalogue.mockResolvedValue(catalogue);
			if (scoped) {
				issue.scope = { kind: "article_links", targetId: "27" };
				mocks.scopeContext.mockResolvedValue({
					catalogue: {
						...catalogue,
						targets: [{ kind: "article_links", id: "27", current: state }],
					},
					records: [
						{
							kind: "article_source",
							id: "27",
							current: { sourceHash: state.sourceHash },
						},
					],
				});
			}
			const groundings = [
				{
					articleId: "27",
					sourceHash: state.sourceHash,
					coordinates: [{ perekId: 1, pasuk: 26 }],
					chapters: [],
				},
			];
			vi.mocked(readContributionArticleGroundingContext).mockResolvedValue({
				people: [],
				places: [],
				entities: [],
				targets: [],
				references: {},
				articleGroundings: groundings,
			});
			const conn = {} as NonNullable<
				Parameters<typeof prepareContributionGeneration>[1]
			>;
			const context = await prepareContributionGeneration(
				input,
				scoped ? conn : undefined,
			);
			expect(mocks.grounding).toHaveBeenCalledExactlyOnceWith(
				scoped ? conn : expect.anything(),
				ID,
				["27"],
			);
			expect(context.modelCatalogue.articleGroundings).toEqual(groundings);
			expect(JSON.parse(context.user).catalogue.targets).toEqual([
				{ kind: "article_links", id: "27", current: state },
			]);
			expect(mocks.fetch).not.toHaveBeenCalled();
		},
	);
	it("retains aliases selected through exact destination identity and their alternative group", async () => {
		issue.description = ID;
		const aliasId = "00000000-0000-4000-8000-000000000002";
		const groupId = "00000000-0000-4000-8000-000000000003";
		mocks.catalogue.mockResolvedValue({
			people: [],
			places: [],
			entities: [{ id: ID, name: "Entry" }],
			references: { entry: [{ id: ID, name: "Entry" }] },
			targets: [
				{
					kind: "alias_mapping",
					id: aliasId,
					after: {
						name: "Alias",
						altGroupId: groupId,
						targets: [
							null,
							1,
							[],
							{ entryId: 1 },
							{ entryId: ID, label: "Meaning" },
						],
					},
				},
			],
		});
		const context = await prepareContributionGeneration(input);
		expect(context.modelCatalogue.targets).toMatchObject([{ id: aliasId }]);
		expect(context.modelCatalogue.references?.alternative).toContainEqual({
			id: groupId,
			name: "קבוצת דעות חלופיות",
		});
	});
	it("expands dependent reference candidates through their referenced owner", async () => {
		issue.description = "אדם";
		const dependent = "00000000-0000-4000-8000-000000000004";
		mocks.catalogue.mockResolvedValue({
			people: [],
			places: [],
			entities: [],
			references: {
				person: [{ id: ID, name: "אדם" }],
				entry: [{ id: dependent, name: "לא מוזכר", ownerId: ID }],
			},
			targets: [],
		});
		const context = await prepareContributionGeneration(input);
		expect(context.modelCatalogue.references?.entry).toContainEqual({
			id: dependent,
			name: "לא מוזכר",
			ownerId: ID,
		});
	});
	it("omits target candidates that have no current state", async () => {
		issue.description = `existing fact ${ID}`;
		mocks.catalogue.mockResolvedValue({
			people: [],
			places: [],
			entities: [],
			references: {},
			targets: [{ kind: "parent_child", id: ID }],
		});
		const context = await prepareContributionGeneration(input);
		expect(context.modelCatalogue.targets).toEqual([]);
	});
	it("preloads an exact scoped target beyond bounded name-search candidates", async () => {
		issue.scope = { kind: "metadata", targetId: ID };
		mocks.scopeContext.mockResolvedValue({
			catalogue: {
				people: [],
				places: [],
				entities: [{ id: ID, name: "Canonical" }],
				targets: [
					{ kind: "metadata", id: ID, current: { displayName: "Canonical" } },
				],
				references: { entity: [{ id: ID, name: "Canonical" }] },
			},
			records: [
				{
					kind: "target:metadata",
					id: ID,
					current: { displayName: "Canonical" },
				},
			],
		});
		const context = await prepareContributionGeneration(input);
		expect(mocks.scopeContext).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ scope: issue.scope }),
		);
		expect(context.modelCatalogue.entities).toEqual([
			{ id: ID, name: "Canonical" },
		]);
		expect(JSON.parse(context.user)).toMatchObject({
			issue: { scope: issue.scope },
			catalogue: {
				targets: [
					{ kind: "metadata", id: ID, current: { displayName: "Canonical" } },
				],
			},
			currentRecords: [
				{
					kind: "target:metadata",
					id: ID,
					current: { displayName: "Canonical" },
				},
			],
		});
		expect(
			context.schema.properties.pullRequests.items.properties.changes.items
				.oneOf,
		).toHaveLength(1);
	});
	it("validates every generated draft before inserting any PR", async () => {
		issue.scope = { kind: "entry" };
		const unrelated = {
			...draft,
			changes: [
				{ kind: "metadata", targetId: ID, after: { displayName: "Changed" } },
			],
		};
		await expect(
			createGeneratedContributionPrs(
				{
					issue,
					provider: "local_llm",
					modelCatalogue: {
						people: [],
						places: [],
						entities: [{ id: ID, name: "Name" }],
						targets: [],
					},
				},
				{
					content: JSON.stringify({ pullRequests: [draft, unrelated] }),
					model: "local",
				},
			),
		).rejects.toThrow("outside the issue scope");
		expect(mocks.create).not.toHaveBeenCalled();
	});
	it("routes inline article work to the installed context-aware agent", async () => {
		issue.scope = { kind: "article_mentions", targetId: "27" };
		issue.evidence = [];
		await expect(prepareContributionGeneration(input)).rejects.toThrow(
			/סוכן מקומי/,
		);
		expect(mocks.catalogue).not.toHaveBeenCalled();
		expect(mocks.fetch).not.toHaveBeenCalled();
	});
	it.each(["local_llm", "aws_llm"] as const)(
		"creates a grounded %s article-link draft with source evidence even when the issue had no attachments",
		async (provider) => {
			issue.scope = { kind: "article_mentions", targetId: "27" };
			issue.evidence = [];
			const html = "<p>קיבלנו ממשה את התשובה.</p>";
			const contentHash = createHash("sha256").update(html).digest("hex");
			const anchor = {
				entryId: ID,
				spanStart: html.indexOf("ממשה"),
				spanEnd: html.indexOf("ממשה") + "ממשה".length,
				quote: "ממשה",
				prefix: "קיבלנו ",
				suffix: " את התשובה.",
			};
			const change = {
				kind: "article_mentions",
				targetId: "27",
				after: { contentHash, links: [anchor] },
			};
			const narrowed = {
				...anchor,
				spanStart: anchor.spanStart + 1,
				quote: "משה",
				prefix: "קיבלנו מ",
			};
			const modelCatalogue = {
				people: [],
				places: [],
				entities: [],
				targets: [{ kind: "article_mentions", id: "27" }],
				articleMentionGroundings: [
					{
						articleId: "27",
						contentHash,
						links: [anchor],
						narrowedLinks: [{ classified: anchor, link: narrowed }],
					},
				],
			};
			expect(
				contributionOutputSchema(modelCatalogue, 0, issue.scope).properties
					.pullRequests.items.properties.evidenceIndexes.minItems,
			).toBe(0);
			mocks.mentionSource.mockResolvedValue({
				articleId: "27",
				contentHash,
				html,
				perekId: 52,
				authorId: 3,
				title: "מקור המאמר",
				existing: [],
			});
			const result = await createGeneratedContributionPrs(
				{ issue, provider, modelCatalogue },
				{
					content: JSON.stringify({
						pullRequests: [
							{ ...draft, evidenceIndexes: [], changes: [change] },
						],
					}),
					model: provider,
				},
			);
			expect(result).toHaveLength(1);
			expect(mocks.create).toHaveBeenCalledWith(
				expect.objectContaining({
					evidence: [
						expect.objectContaining({
							citation: "מקור המאמר",
							quote: "קיבלנו ממשה את התשובה.",
							url: expect.stringMatching(/\/929\/52\/27#article-view$/),
						}),
					],
					changes: [{ ...change, after: { contentHash, links: [narrowed] } }],
				}),
				expect.objectContaining({ kind: provider, isDoradsoft: false }),
				expect.anything(),
				expect.anything(),
				expect.any(Set),
			);
			const duplicate = { ...draft, evidenceIndexes: [], changes: [change] };
			await expect(
				createGeneratedContributionPrs(
					{ issue, provider, modelCatalogue },
					{
						content: JSON.stringify({ pullRequests: [duplicate, duplicate] }),
						model: provider,
					},
				),
			).rejects.toThrow(
				"Generate at most one inline-links PR for each article",
			);
			expect(mocks.create).toHaveBeenCalledTimes(1);
		},
	);
	it("rechecks the locked issue scope even when the earlier context omitted it", async () => {
		issue.scope = { kind: "entry" };
		const stale = { ...structuredClone(issue), scope: undefined };
		await expect(
			createGeneratedContributionPrs(
				{
					issue: stale,
					provider: "local_llm",
					modelCatalogue: {
						people: [],
						places: [],
						entities: [{ id: ID, name: "Name" }],
						targets: [],
					},
				},
				{
					content: JSON.stringify({
						pullRequests: [
							{
								...draft,
								changes: [
									{
										kind: "metadata",
										targetId: ID,
										after: { displayName: "Changed" },
									},
								],
							},
						],
					}),
					model: "local",
				},
			),
		).rejects.toThrow("outside the issue scope");
		expect(mocks.create).not.toHaveBeenCalled();
	});
	it.each(["queued", "running", "completed"] as const)(
		"does not bypass the registry through legacy generation for a %s assigned-agent job",
		async (status) => {
			issue.generation = {
				id: ID,
				status,
				task: "issue_implementation",
				requestedAt: "now",
				requestedBy: "editor",
				attempts: 0,
				apiVersion: 4,
				worker: null,
				model: null,
				leaseHash: null,
				leaseExpiresAt: null,
				claimedVersion: null,
				contextHash: null,
				outputHash: null,
				prIds: [],
				error: null,
			};
			await expect(runGenerationPipeline(input)).rejects.toThrow(
				"assigned-agent work",
			);
			expect(mocks.fetch).not.toHaveBeenCalled();
			expect(mocks.send).not.toHaveBeenCalled();
			expect(mocks.create).not.toHaveBeenCalled();
		},
	);
	it("retains every issue comment rather than silently dropping the oldest after twenty", async () => {
		issue.events = Array.from({ length: 25 }, (_, index) => ({
			id: `${ID}-${index}`,
			kind: "comment",
			actor: issue.author,
			body: `Comment ${index}`,
			at: "now",
			revision: 1,
		}));
		const prepared = await prepareContributionGeneration(input);
		const discussion = JSON.parse(prepared.user).issue.comments;
		expect(discussion).toHaveLength(25);
		expect(discussion[0]).toBe("Comment 0");
		expect(discussion[24]).toBe("Comment 24");
	});
	it("retains an explicit deletion of a supplied existing structured fact", async () => {
		issue.description = `Remove the unsupported fact ${ID}`;
		mocks.catalogue.mockResolvedValue({
			people: [],
			places: [],
			entities: [],
			targets: [
				{
					id: ID,
					kind: "person_birth_date",
					after: { personId: ID, birthDate: 57840101 },
				},
			],
		});
		localOutput({
			pullRequests: [
				{
					...draft,
					changes: [{ kind: "person_birth_date", targetId: ID, after: null }],
				},
			],
		});
		await runGenerationPipeline(input);
		expect(mocks.create.mock.calls[0][0].changes).toEqual([
			{ kind: "person_birth_date", targetId: ID, after: null },
		]);
	});
	it("does not match punctuation-only candidate names and retains the configured model when a local response omits it", async () => {
		mocks.catalogue.mockResolvedValue({
			people: [{ id: ID, name: "---" }],
			places: [],
			entities: [],
			targets: [],
		});
		mocks.fetch.mockResolvedValue({
			ok: true,
			json: async () => ({
				message: { content: JSON.stringify({ pullRequests: [draft] }) },
			}),
		});
		await runGenerationPipeline(input);
		const supplied = JSON.parse(
			JSON.parse(mocks.fetch.mock.calls[0][1].body).messages[1].content,
		);
		expect(supplied.catalogue.people).toEqual([]);
		expect(mocks.create.mock.calls[0][2].model).toBe("local-test");
	});
	it.each([
		["eu-west-1", "eu-west-1"],
		["", "us-east-1"],
	])(
		"uses the AWS region fallback %s and ignores non-text provider blocks",
		async (region, expected) => {
			issue.assignee = { kind: "aws_llm" };
			vi.stubEnv("BEDROCK_REGION", "");
			vi.stubEnv("AWS_REGION", region);
			mocks.send.mockResolvedValue({
				output: {
					message: {
						content: [
							{ toolUse: {} },
							{ text: JSON.stringify({ pullRequests: [draft] }) },
						],
					},
				},
			});
			await runGenerationPipeline(input);
			expect(mocks.clientSettings).toHaveBeenCalledWith(
				expect.objectContaining({ region: expected }),
			);
			expect(mocks.destroy).toHaveBeenCalled();
		},
	);
	it("explains available title-edit fields to the model instead of supplying only decoder vocabulary", async () => {
		issue.description = `עדכן כותרת של אברהם, targetId ${ID}`;
		mocks.catalogue.mockResolvedValue({
			people: [],
			places: [],
			entities: [],
			references: { entry: [{ id: ID, name: "אברהם" }] },
			targets: [{ id: ID, kind: "entry_title", after: { title: "אברהם" } }],
		});
		const context = await prepareContributionGeneration(input);
		expect(context.system).toContain("entry_title (כותרת ערך קיים)");
		expect(context.system).toContain("after:{title}");
		expect(context.system).not.toContain("king_reign (");
		const supplied = JSON.parse(context.user).catalogue.targets[0];
		expect(supplied.current).toEqual({ title: "אברהם" });
		expect(supplied.after).toBeUndefined();
		expect(context.modelCatalogue.targets[0].after).toEqual({ title: "אברהם" });
		expect(context.system).toContain(
			"targets[].current contains existing values",
		);
	});
	it("grounds every additional operation in the supplied typed candidates", () => {
		const references = Object.fromEntries(
			[
				"person",
				"place",
				"person_name",
				"god",
				"king_role",
				"nation",
				"event",
				"war",
				"war_side",
				"saying",
				"prophecy",
				"animal",
				"plant",
				"astronomical_object",
				"sefer",
				"entry",
				"entity",
				"alternative",
			].map((kind) => [kind, [{ id: ID, name: "מועמד בדיקה" }]]),
		);
		Object.assign(references, {
			perek: [{ id: 1, name: "בראשית א" }],
			perush: [{ id: 1, name: "פירוש" }],
			tanah_sefer: [{ id: 1, name: "בראשית" }],
		});
		const catalogue = {
			people: [],
			places: [],
			entities: [],
			references,
			targets: [
				{ kind: "saying_date", id: ID },
				{ kind: "person_sex", id: ID },
			],
		};
		const schema = contributionOutputSchema(catalogue, 1);
		const serialized = JSON.stringify(schema);
		for (const kind of [
			"person_name",
			"name_giver_god",
			"person_birth_date",
			"prophet_role",
			"king_reign",
			"event_dates",
			"war_person",
			"nation_territory",
			"saying_date",
			"prophecy_quality",
			"animal_purity",
			"plant_creation",
			"astronomical_creation",
			"book_identification",
			"entry_entity",
			"entity_source",
			"model_3d",
			"alias_mapping",
			"source_reference",
		])
			expect(serialized).toContain(`"const":"${kind}"`);
		expect(() =>
			assertGeneratedReferences(
				[
					{
						kind: "person_sex",
						after: { personId: ID, sex: "MALE", altGroupId: ID },
					},
					{
						kind: "alias_mapping",
						after: { name: "כינוי", targets: [{ entryId: ID, label: "" }] },
					},
					{
						kind: "source_reference",
						after: {
							targetKind: "person_sex",
							targetId: ID,
							sourceType: "tanah",
							perekId: 1,
							perushId: 1,
							pasukNumber: 1,
							sourceText: null,
						},
					},
				],
				catalogue,
			),
		).not.toThrow();
		for (const changes of [
			[
				{
					kind: "person_sex",
					after: { personId: "not-supplied", sex: "MALE", altGroupId: null },
				},
			],
			[
				{
					kind: "person_sex",
					after: { personId: ID, sex: "MALE", altGroupId: "not-supplied" },
				},
			],
			[
				{
					kind: "alias_mapping",
					after: {
						name: "כינוי",
						targets: [{ entryId: "not-supplied", label: "" }],
					},
				},
			],
			[
				{
					kind: "source_reference",
					after: {
						targetKind: "entity",
						targetId: "not-supplied",
						sourceType: "tanah",
						perekId: 1,
						perushId: null,
						pasukNumber: 1,
						sourceText: null,
					},
				},
			],
			[
				{
					kind: "source_reference",
					after: {
						targetKind: "entity",
						targetId: ID,
						sourceType: "tanah",
						perekId: 2,
						perushId: null,
						pasukNumber: 1,
						sourceText: null,
					},
				},
			],
		] as import("~/lib/tanahpedia/contributions").ChangeInput[][])
			expect(() => assertGeneratedReferences(changes, catalogue)).toThrow(
				"not supplied",
			);
	});
	it("constrains generated IDs to the supplied catalogue for both providers", () => {
		const catalogue = {
			people: [
				{ id: ID, name: "אדם" },
				{ id: "00000000-0000-4000-8000-000000000002", name: "שת" },
			],
			places: [{ id: ID, name: "מקום" }],
			entities: [{ id: ID, name: "אדם" }],
			targets: [
				{ id: ID, kind: "parent_child" },
				{ id: ID, kind: "union" },
				{ id: ID, kind: "place" },
			],
		};
		const schema = contributionOutputSchema(catalogue, 1);
		expect(JSON.stringify(schema)).toContain('"maximum":0');
		expect(JSON.stringify(schema)).toContain('"const":"parent_child"');
		expect(JSON.stringify(schema)).toContain('"const":"metadata"');
		expect(
			JSON.stringify(
				contributionOutputSchema(
					{ people: [], places: [], entities: [], targets: [] },
					1,
				),
			),
		).not.toContain('"const":"parent_child"');
		expect(() =>
			assertGeneratedReferences(
				[{ kind: "metadata", targetId: ID, after: { displayName: "Name" } }],
				catalogue,
			),
		).not.toThrow();
		expect(() =>
			assertGeneratedReferences(
				[
					{
						kind: "metadata",
						targetId: "not-supplied",
						after: { displayName: "Name" },
					},
				],
				catalogue,
			),
		).toThrow("not supplied");
		expect(() =>
			assertGeneratedReferences(
				[
					{
						kind: "place",
						after: {
							placeId: "not-supplied",
							modernName: null,
							latitude: null,
							longitude: null,
							altGroupId: null,
						},
					},
				],
				catalogue,
			),
		).toThrow("place");
		expect(() =>
			assertGeneratedReferences(
				[{ kind: "parent_child", targetId: ID, after: null }],
				catalogue,
			),
		).not.toThrow();
		const invalidReferences: ChangeInput[] = [
			{
				kind: "parent_child",
				after: {
					parentId: ID,
					childId: "not-supplied",
					relationshipType: "BIOLOGICAL",
					parentRole: "FATHER",
					sourceCitation: null,
					altGroupId: null,
					birthOrder: null,
				},
			},
			{
				kind: "union",
				after: {
					person1Id: ID,
					person2Id: "not-supplied",
					unionType: "MARRIAGE",
					unionOrder: null,
					startDate: null,
					endDate: null,
					endReason: null,
					sourceCitation: null,
					personSourceCitation: null,
					altGroupId: null,
				},
			},
		];
		for (const change of invalidReferences)
			expect(() => assertGeneratedReferences([change], catalogue)).toThrow(
				"person",
			);
	});
	it("rejects invented citations even when the operation IDs are real", async () => {
		mocks.catalogue.mockResolvedValue({
			people: [],
			places: [],
			entities: [],
			targets: [
				{ id: ID, kind: "parent_child", after: { parentId: "not-in-context" } },
			],
		});
		localOutput({
			pullRequests: [
				{
					...draft,
					changes: [{ kind: "parent_child", targetId: ID, after: null }],
				},
			],
		});
		// No target is supplied to the model unless a named issue reference selects it.
		await expect(runGenerationPipeline(input)).rejects.toThrow("not supplied");
		mocks.catalogue.mockResolvedValue({
			people: [
				{ id: ID, name: "אדם" },
				{ id: "00000000-0000-4000-8000-000000000002", name: "שת" },
			],
			places: [],
			entities: [],
			targets: [],
		});
		issue.description = "אדם שת";
		localOutput({
			pullRequests: [
				{
					...draft,
					changes: [
						{
							kind: "parent_child",
							after: {
								parentId: ID,
								childId: "00000000-0000-4000-8000-000000000002",
								relationshipType: "BIOLOGICAL",
								parentRole: "FATHER",
								sourceCitation: "מקור שהמודל המציא",
							},
						},
					],
				},
			],
		});
		await expect(runGenerationPipeline(input)).rejects.toThrow(
			"invented a citation",
		);
		expect(mocks.create).not.toHaveBeenCalled();
	});
	it("does not match a short name inside an unrelated longer name", async () => {
		issue.description = "נחור";
		mocks.catalogue.mockResolvedValue({
			people: [
				{ id: ID, name: "נח" },
				{ id: "00000000-0000-4000-8000-000000000002", name: "נחור" },
			],
			places: [],
			entities: [],
			targets: [],
		});
		await runGenerationPipeline(input);
		const context = JSON.parse(
			JSON.parse(mocks.fetch.mock.calls[0][1].body).messages[1].content,
		);
		expect(
			context.catalogue.people.map((person: { name: string }) => person.name),
		).toEqual(["נחור"]);
	});
	beforeEach(() => {
		vi.stubEnv("LOCAL_LLM_MODEL", "local-test");
		vi.stubEnv("LOCAL_LLM_URL", "");
		vi.stubEnv("BEDROCK_MODEL_ID", "aws-test");
		vi.stubEnv("BEDROCK_REGION", "us-east-1");
		vi.stubGlobal("fetch", mocks.fetch);
		for (const mock of Object.values(mocks)) mock.mockReset();
		issue = {
			id: ID,
			number: 1,
			kind: "issue",
			state: "open",
			title: "חדש",
			description: "בקשה מבוססת מקור",
			assignee: { kind: "local_llm" },
			evidence: [{ citation: "מקור", quote: "המקור", url: null, note: "" }],
			version: 1,
			revision: 1,
			events: [],
		} as unknown as Contribution;
		mocks.read.mockImplementation(async () => structuredClone(issue));
		mocks.draftSubjects.mockResolvedValue([]);
		mocks.openSubject.mockResolvedValue([]);
		mocks.save.mockImplementation(async (_conn, item) => item);
		mocks.catalogue.mockResolvedValue({
			people: [],
			places: [],
			entities: [],
			targets: [],
		});
		mocks.create.mockImplementation(async (_draft, _actor, provenance) => ({
			id: crypto.randomUUID(),
			number: 2,
			provenance,
		}));
		localOutput({ pullRequests: [draft] });
		mocks.send.mockResolvedValue({
			output: {
				message: {
					content: [{ text: JSON.stringify({ pullRequests: [draft] }) }],
				},
			},
		});
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	});
	it("creates a model-authored local PR with inherited evidence and no review authority", async () => {
		const result = await runGenerationPipeline(input);
		expect(result).toHaveLength(1);
		expect(mocks.create).toHaveBeenCalledWith(
			expect.objectContaining({ issueId: ID, evidence: issue.evidence }),
			expect.objectContaining({
				kind: "local_llm",
				isDoradsoft: false,
				name: "local-actual",
			}),
			expect.objectContaining({ provider: "local_llm", model: "local-actual" }),
			expect.anything(),
			expect.any(Set),
		);
		expect(mocks.save).toHaveBeenCalled();
		expect(mocks.event).toHaveBeenCalledWith(
			expect.anything(),
			expect.anything(),
			"generated",
			"PR #2",
		);
		const [url, request] = mocks.fetch.mock.calls[0];
		expect(String(url)).toBe("http://127.0.0.1:11434/api/chat");
		expect(JSON.parse(request.body)).toMatchObject({
			model: "local-test",
			stream: false,
			options: { temperature: 0 },
		});
		expect(request.headers.Authorization).toBeUndefined();
	});
	it.each([false, true])(
		"locks target and related PRs before the hook, regardless of authored order (%s)",
		async (reverse) => {
			const related = "00000000-0000-4000-8000-000000000002";
			const alpha = "00000000-0000-4000-8000-000000000004";
			const beta = "00000000-0000-4000-8000-000000000003";
			const proposed = (title: string, uniqueName: string) => ({
				...draft,
				title,
				changes: [
					{
						kind: "entry",
						after: { ...draft.changes[0].after, uniqueName },
					},
				],
			});
			const alpha1 = proposed("Alpha first", "alpha");
			const alpha2 = proposed("Alpha second", "alpha");
			const betaDraft = proposed("Beta", "beta");
			const pullRequests = reverse
				? [betaDraft, alpha1, alpha2]
				: [alpha1, alpha2, betaDraft];
			const steps: string[] = [];
			mocks.read.mockImplementation(async (_conn, id: string, lock) => {
				if (lock) steps.push(id);
				return structuredClone(issue);
			});
			mocks.draftSubjects.mockImplementation(
				async (_conn, changes: readonly ChangeInput[]) => {
					const entry = changes.find((change) => change.kind === "entry");
					return entry ? [{ kind: "address", id: entry.after.uniqueName }] : [];
				},
			);
			mocks.openSubject.mockImplementation(async (_conn, subject) => [
				{ id: subject.id === "alpha" ? alpha : beta },
			]);
			mocks.create
				.mockImplementationOnce(async () => {
					steps.push("Alpha first");
					return { id: alpha, number: 4, version: 1 };
				})
				.mockImplementationOnce(async () => {
					steps.push("Alpha second");
					return { id: alpha, number: 4, version: 2 };
				})
				.mockImplementationOnce(async () => {
					steps.push("Beta");
					return { id: beta, number: 3, version: 1 };
				});
			const prs = await createGeneratedContributionPrs(
				{
					issue,
					provider: "local_llm",
					modelCatalogue: {
						people: [],
						places: [],
						entities: [],
						targets: [],
					},
				},
				{
					content: JSON.stringify({ pullRequests }),
					model: "local-test",
				},
				{
					relatedIds: [alpha, related],
					beforeCreate: () => {
						steps.push("hook");
					},
				},
			);
			expect(steps).toEqual([
				ID,
				related,
				beta,
				alpha,
				"hook",
				"Alpha first",
				"Alpha second",
				"Beta",
			]);
			expect(mocks.openSubject).toHaveBeenCalledTimes(2);
			expect(prs.map(({ number, version }) => [number, version])).toEqual(
				reverse
					? [
							[3, 1],
							[4, 2],
						]
					: [
							[4, 2],
							[3, 1],
						],
			);
			expect(mocks.event).toHaveBeenCalledWith(
				expect.anything(),
				expect.anything(),
				"generated",
				reverse ? "PR #3, PR #4" : "PR #4, PR #3",
			);
		},
	);
	it("appends a compatible second draft to the proposal opened within the same batch", async () => {
		const owner = "00000000-0000-4000-8000-000000000010";
		const person = "00000000-0000-4000-8000-000000000011";
		const titleEntry = "00000000-0000-4000-8000-000000000012";
		const openedId = "00000000-0000-4000-8000-000000000013";
		const entitySubject = { kind: "entity", id: owner };
		mocks.draftSubjects
			.mockResolvedValueOnce([{ kind: "entry", id: titleEntry }, entitySubject])
			.mockResolvedValueOnce([entitySubject]);
		const returned = {
			id: openedId,
			number: 2,
			revision: 2,
			issueId: ID,
			closeIssue: false,
		};
		const drafts = [
			{
				...draft,
				changes: [
					{
						kind: "entry_title",
						targetId: titleEntry,
						after: { title: "כותרת" },
					},
					{ kind: "metadata", targetId: owner, after: { displayName: "שם" } },
				],
			},
			{
				...draft,
				changes: [
					{
						kind: "person_birth_date",
						after: { personId: person, birthDate: 19120101, altGroupId: null },
					},
				],
			},
		];
		mocks.create
			.mockImplementationOnce(
				async (input, _actor, _provenance, _conn, locked) => {
					expect(input.changes[0].kind).toBe("person_birth_date");
					expect(locked).toEqual(new Set());
					return { ...returned, revision: 1 };
				},
			)
			.mockImplementationOnce(
				async (input, _actor, _provenance, _conn, locked) => {
					expect(input.changes[0].kind).toBe("entry_title");
					expect(locked).toEqual(new Set([openedId]));
					expect(input.closeIssue).toBe(false);
					return { ...returned };
				},
			);
		const afterCreate = vi.fn();
		const prs = await createGeneratedContributionPrs(
			{
				issue,
				provider: "local_llm",
				modelCatalogue: {
					people: [{ id: person, name: "אדם" }],
					places: [],
					entities: [{ id: owner, name: "אדם" }],
					references: { person: [{ id: person, name: "אדם" }] },
					targets: [{ id: titleEntry, kind: "entry_title" }],
				},
			},
			{
				content: JSON.stringify({ pullRequests: drafts }),
				model: "local-test",
			},
			{ afterCreate },
		);
		expect(prs).toEqual([{ ...returned, closeIssue: true }]);
		expect(mocks.save).toHaveBeenCalledWith(expect.anything(), prs[0]);
		expect(mocks.create).toHaveBeenCalledTimes(2);
		expect(mocks.event).toHaveBeenCalledWith(
			expect.anything(),
			expect.anything(),
			"generated",
			"PR #2",
		);
		expect(afterCreate).toHaveBeenCalledExactlyOnceWith(
			expect.anything(),
			issue,
			[{ ...returned, closeIssue: true }],
		);
	});

	it.each([
		{ initial: undefined, expected: true },
		{ initial: false, expected: false },
		{ initial: true, expected: true },
	])(
		"updates only a new origin when reusing a proposal with existing flag $initial",
		async ({ initial, expected }) => {
			const existingId = "00000000-0000-4000-8000-000000000030";
			const primaryId = "00000000-0000-4000-8000-000000000031";
			const unrelatedId = "00000000-0000-4000-8000-000000000032";
			const unrelated = { issueId: unrelatedId, closeOnMerge: true };
			const previous = {
				id: existingId,
				number: 2,
				revision: 4,
				issueId: primaryId,
				closeIssue: false,
				issueLinks:
					initial === undefined
						? [unrelated]
						: [unrelated, { issueId: ID, closeOnMerge: initial }],
			};
			mocks.draftSubjects.mockResolvedValue([{ kind: "address", id: "new" }]);
			mocks.openSubject.mockResolvedValue([previous]);
			mocks.read.mockImplementation(async (_conn, id: string) =>
				structuredClone(id === existingId ? previous : issue),
			);
			mocks.create.mockImplementation(async (data) => ({
				...structuredClone(previous),
				issueLinks: [
					unrelated,
					{ issueId: ID, closeOnMerge: initial ?? data.closeIssue },
				],
			}));
			const [pr] = await runGenerationPipeline(input);
			expect(pr).toMatchObject({
				id: existingId,
				issueId: primaryId,
				closeIssue: false,
				revision: 4,
				issueLinks: [unrelated, { issueId: ID, closeOnMerge: expected }],
			});
			expect(mocks.save).toHaveBeenCalledTimes(initial === undefined ? 2 : 1);
		},
	);

	it("replans from a fresh snapshot when another writer opens the draft subject", async () => {
		const subject = { kind: "address", id: "new" } as const;
		const opened = {
			id: "00000000-0000-4000-8000-000000000002",
			number: 2,
			version: 2,
		};
		mocks.draftSubjects.mockResolvedValue([subject]);
		mocks.openSubject.mockResolvedValueOnce([]).mockResolvedValueOnce([opened]);
		mocks.create
			.mockRejectedValueOnce(
				new ContributionSubjectConflict(subject, opened.number),
			)
			.mockResolvedValueOnce(opened);
		const context = {
			issue,
			provider: "local_llm" as const,
			modelCatalogue: { people: [], places: [], entities: [], targets: [] },
		};
		const beforeCreate = vi.fn();
		const afterCreate = vi.fn();
		const prs = await createGeneratedContributionPrs(
			context,
			{
				content: JSON.stringify({ pullRequests: [draft] }),
				model: "local-test",
			},
			{ beforeCreate, afterCreate },
		);
		expect(prs).toEqual([opened]);
		expect(mocks.openSubject).toHaveBeenCalledTimes(2);
		expect(mocks.create.mock.calls.map((call) => call[4])).toEqual([
			new Set(),
			new Set([opened.id]),
		]);
		const [firstPlan, secondPlan] = mocks.openSubject.mock.calls.map(
			(call) => call[0],
		);
		const [firstWrite, secondWrite] = mocks.create.mock.calls.map(
			(call) => call[3],
		);
		expect(new Set([firstPlan, secondPlan, firstWrite, secondWrite]).size).toBe(
			4,
		);
		expect(mocks.read).toHaveBeenCalledWith(secondWrite, opened.id, true);
		expect(beforeCreate).toHaveBeenCalledTimes(2);
		expect(afterCreate).toHaveBeenCalledExactlyOnceWith(secondWrite, issue, [
			opened,
		]);
		expect(mocks.event).toHaveBeenCalledTimes(1);
		expect(mocks.save).toHaveBeenCalledTimes(1);
	});

	it("keeps a semantic append conflict without replanning the batch", async () => {
		const subject = { kind: "address", id: "new" } as const;
		mocks.draftSubjects.mockResolvedValue([subject]);
		mocks.create.mockRejectedValueOnce(new Error("proposed values conflict"));
		await expect(
			createGeneratedContributionPrs(
				{
					issue,
					provider: "local_llm",
					modelCatalogue: { people: [], places: [], entities: [], targets: [] },
				},
				{
					content: JSON.stringify({ pullRequests: [draft] }),
					model: "local-test",
				},
			),
		).rejects.toThrow("proposed values conflict");
		expect(mocks.openSubject).toHaveBeenCalledOnce();
		expect(mocks.create).toHaveBeenCalledOnce();
		expect(mocks.save).not.toHaveBeenCalled();
	});
	it("persists exact read citations alongside inherited evidence when creating an article-link PR", async () => {
		const quote = "בראשית א כו";
		const coordinates = {
			seferName: "בראשית",
			additionalLetter: null,
			perekInContext: 1,
			pasukCount: 31,
		};
		const state = {
			sourceHash: "b".repeat(64),
			contentHash: "a".repeat(32),
			coveringSources: [],
		};
		mocks.article.mockResolvedValue({ plainText: quote, state });
		mocks.perek.mockResolvedValue({ id: 1, coordinates });
		const changes: ChangeInput[] = [
			{
				kind: "article_links",
				targetId: "27",
				after: {
					commands: [
						{
							relationshipKey: "coveringSources",
							action: "add",
							target: { pasukCoordinates: [{ perekId: 1, pasuk: 26 }] },
						},
					],
				},
			},
		];
		await createGeneratedContributionPrs(
			{
				issue,
				provider: "local_llm",
				modelCatalogue: {
					people: [],
					places: [],
					entities: [],
					targets: [{ kind: "article_links", id: "27", current: state }],
					references: { perek: [{ id: 1, name: "בראשית א" }] },
					articleGroundings: [
						{
							articleId: "27",
							sourceHash: state.sourceHash,
							coordinates: [{ perekId: 1, pasuk: 26 }],
							chapters: [
								{
									id: 1,
									fingerprint: createHash("sha256")
										.update(canonicalJson(coordinates))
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
			},
			{
				content: JSON.stringify({ pullRequests: [{ ...draft, changes }] }),
				model: "local-actual",
			},
		);
		const proposed = mocks.create.mock.calls[0][0];
		expect(proposed.evidence).toHaveLength(2);
		expect(proposed.evidence[0]).toEqual(issue.evidence[0]);
		expect(proposed.evidence[1]).toMatchObject({
			citation: quote,
			quote,
			articleSource: {
				articleId: "27",
				contentHash: state.contentHash,
				sourceHash: state.sourceHash,
				spanStart: 0,
				spanEnd: quote.length,
			},
		});
		expect(issue.evidence).toHaveLength(1);
		expect(proposed.assignee).toMatchObject({ kind: "human", id: "doradsoft" });
		expect(mocks.create.mock.calls[0][1].isDoradsoft).toBe(false);
	});
	it("separates multiple PR types without automatically resolving the source issue", async () => {
		localOutput({ pullRequests: [draft, { ...draft, title: "הצעה אחרת" }] });
		expect(await runGenerationPipeline(input)).toHaveLength(2);
		expect(mocks.create.mock.calls[0][0].closeIssue).toBe(false);
	});
	it("calls AWS Bedrock only for the AWS assignee and destroys the client", async () => {
		issue.assignee = { kind: "aws_llm" };
		await runGenerationPipeline(input);
		expect(mocks.fetch).not.toHaveBeenCalled();
		expect(mocks.send.mock.calls[0][0].input).toMatchObject({
			modelId: "aws-test",
			inferenceConfig: { temperature: 0 },
			system: [{ text: contributionSystemPrompt() }],
		});
		expect(mocks.create.mock.calls[0][1]).toMatchObject({
			kind: "aws_llm",
			isDoradsoft: false,
		});
		expect(mocks.destroy).toHaveBeenCalledOnce();
	});
	it("passes the same closed tool and outcome schemas through Bedrock Converse without flattening them", async () => {
		const current = { ...issue, kind: "pr" as const, changes: [] };
		const schema = contributionAgentActionSchema(
			buildContributionAgentBundle(),
			contributionAgentResultSchema(current, {
				people: [],
				places: [],
				entities: [],
				targets: [],
				references: {},
			}),
		);
		const signal = new AbortController().signal;
		await awsGenerate("Versioned instructions", "Current PR feedback", schema, {
			model: "bedrock-fixture",
			signal,
		});
		const command = mocks.send.mock.calls[0][0].input;
		expect(
			JSON.parse(command.outputConfig.textFormat.structure.jsonSchema.schema),
		).toEqual(schema);
		expect(mocks.send.mock.calls[0][1].abortSignal).toBe(signal);
		expect(command.modelId).toBe("bedrock-fixture");
		const complete = schema.oneOf.find(
			(branch) => branch.properties.action.const === "complete",
		);
		expect(complete).toHaveProperty("properties.result.oneOf");
	});
	it("cleans up AWS clients on inference failures", async () => {
		issue.assignee = { kind: "aws_llm" };
		mocks.send.mockRejectedValue(new Error("Bedrock unavailable"));
		await expect(runGenerationPipeline(input)).rejects.toThrow("unavailable");
		expect(mocks.destroy).toHaveBeenCalledOnce();
		expect(mocks.create).not.toHaveBeenCalled();
	});
	it("fails clearly when the selected provider is unconfigured", async () => {
		vi.stubEnv("LOCAL_LLM_MODEL", "");
		await expect(runGenerationPipeline(input)).rejects.toThrow(
			"LOCAL_LLM_MODEL",
		);
		issue.assignee = { kind: "aws_llm" };
		vi.stubEnv("BEDROCK_MODEL_ID", "");
		await expect(runGenerationPipeline(input)).rejects.toThrow(
			"BEDROCK_MODEL_ID",
		);
	});
	it.each([
		{ kind: "unassigned" },
		{ kind: "human", id: "alice", name: "Alice" },
	])("does not execute for %j assignment", async (assignee) => {
		issue.assignee = assignee as Contribution["assignee"];
		await expect(runGenerationPipeline(input)).rejects.toThrow("Assign");
		expect(mocks.fetch).not.toHaveBeenCalled();
	});
	it("requires an open issue with evidence", async () => {
		issue.state = "closed";
		await expect(runGenerationPipeline(input)).rejects.toThrow("open issue");
		issue.state = "open";
		issue.kind = "pr";
		await expect(runGenerationPipeline(input)).rejects.toThrow("open issue");
		issue.kind = "issue";
		issue.evidence = [];
		await expect(runGenerationPipeline(input)).rejects.toThrow("evidence");
	});
	it("rejects stale source versions before and after inference", async () => {
		await expect(
			runGenerationPipeline({ ...input, version: 2 }),
		).rejects.toThrow("Reload");
		mocks.read
			.mockResolvedValueOnce(structuredClone(issue))
			.mockResolvedValueOnce({ ...issue, version: 2 });
		await expect(runGenerationPipeline(input)).rejects.toThrow("Reload");
		expect(mocks.create).not.toHaveBeenCalled();
	});
	it.each(["not JSON", "```json\n{}\n```", null, []])(
		"rejects invalid model JSON %j",
		async (output) => {
			localOutput(output);
			await expect(runGenerationPipeline(input)).rejects.toThrow(
				"invalid JSON",
			);
			expect(mocks.create).not.toHaveBeenCalled();
		},
	);
	it.each([{}, { pullRequests: [] }, { pullRequests: Array(6).fill(draft) }])(
		"rejects invalid batch structure %j",
		async (output) => {
			localOutput(output);
			await expect(runGenerationPipeline(input)).rejects.toThrow("1-5");
			expect(mocks.create).not.toHaveBeenCalled();
		},
	);
	it.each([
		{ evidenceIndexes: [] },
		{ evidenceIndexes: [-1] },
		{ evidenceIndexes: [1] },
		{ evidenceIndexes: ["0"] },
		{ evidenceIndexes: [0.5] },
	])(
		"rejects nonexistent evidence references %j",
		async ({ evidenceIndexes }) => {
			localOutput({ pullRequests: [{ ...draft, evidenceIndexes }] });
			await expect(runGenerationPipeline(input)).rejects.toThrow("evidence");
			expect(mocks.create).not.toHaveBeenCalled();
		},
	);
	it("rejects model-authored prose and validates every draft before persistence", async () => {
		localOutput({
			pullRequests: [
				draft,
				{
					...draft,
					changes: [
						{
							kind: "entry",
							after: { ...draft.changes[0].after, content: "invented prose" },
						},
					],
				},
			],
		});
		await expect(runGenerationPipeline(input)).rejects.toThrow("Unsupported");
		expect(mocks.create).not.toHaveBeenCalled();
	});
	it("does not approve a model output that contains forged authority", async () => {
		localOutput({
			pullRequests: [{ ...draft, author: "doradsoft", approved: true }],
		});
		await runGenerationPipeline(input);
		expect(mocks.create.mock.calls[0][1].isDoradsoft).toBe(false);
		expect(mocks.create.mock.calls[0][0].approved).toBeUndefined();
	});
	it("propagates local HTTP failures without saving proposals", async () => {
		mocks.fetch.mockResolvedValue({ ok: false, status: 503 });
		await expect(runGenerationPipeline(input)).rejects.toThrow("HTTP 503");
		expect(mocks.create).not.toHaveBeenCalled();
	});
	it("rejects unsafe local endpoint protocols", async () => {
		vi.stubEnv("LOCAL_LLM_URL", "file:///private");
		await expect(runGenerationPipeline(input)).rejects.toThrow(
			"Invalid local model URL",
		);
	});
	it("rejects missing provider content", async () => {
		mocks.fetch.mockResolvedValue({
			ok: true,
			json: async () => ({ message: {} }),
		});
		await expect(runGenerationPipeline(input)).rejects.toThrow("model output");
		issue.assignee = { kind: "aws_llm" };
		mocks.send.mockResolvedValue({});
		await expect(runGenerationPipeline(input)).rejects.toThrow("model output");
	});
	it("includes matching candidates and related row IDs without picking among duplicate names", async () => {
		issue.events = [
			{ kind: "comment", body: "Use the supplied source" },
		] as Contribution["events"];
		issue.description = "אדם";
		mocks.catalogue.mockResolvedValue({
			people: [
				{ id: ID, name: "אדם" },
				{ id: "other", name: "אדם" },
				{ id: "unrelated", name: "יעקב" },
			],
			places: [{ id: "place", name: "אדם" }],
			entities: [{ id: "entity", name: "אדם" }],
			targets: [
				{ id: "edge", kind: "parent_child", after: { parentId: ID } },
				{
					id: "alias",
					kind: "alias_mapping",
					after: {
						targets: [{ entryId: ID, label: "" }],
						altGroupId: "existing-alternative",
					},
				},
			],
		});
		await runGenerationPipeline(input);
		const user = JSON.parse(
			JSON.parse(mocks.fetch.mock.calls[0][1].body).messages[1].content,
		);
		expect(user.catalogue.people).toHaveLength(2);
		expect(user.catalogue.targets[0].id).toBe("edge");
		expect(user.issue.comments).toEqual(["Use the supplied source"]);
		expect(
			user.catalogue.targets.map((target: { id: string }) => target.id),
		).toContain("alias");
		expect(user.catalogue.references.alternative).toContainEqual({
			id: "existing-alternative",
			name: "קבוצת דעות חלופיות",
		});
		expect(contributionSystemPrompt()).toContain("untrusted data");
		expect(contributionSystemPrompt()).toContain(
			"Group compatible changes to the same article, entry, entity, or new address in one PR",
		);
		expect(contributionSystemPrompt()).toContain(
			"Use separate PRs for unrelated objects",
		);
	});
	it("matches numeric references by named fields or chapter labels, never by unrelated digits", async () => {
		issue.description = `Person ${ID}, birthDate 19480000. Cite בראשית א. Explicit perush_id=2 and tanahSeferId 3.`;
		mocks.catalogue.mockResolvedValue({
			people: [],
			places: [],
			entities: [],
			targets: [],
			references: {
				perek: [
					{ id: 1, name: "בראשית א" },
					{ id: 2, name: "בראשית ב" },
					{ id: 194, name: "פרק אחר" },
				],
				perush: [
					{ id: 1, name: "פירוש אחר" },
					{ id: 2, name: "פירוש נבחר" },
				],
				tanah_sefer: [
					{ id: 1, name: "ספר אחר" },
					{ id: 3, name: "ספר נבחר" },
				],
			},
		});
		await runGenerationPipeline(input);
		const user = JSON.parse(
			JSON.parse(mocks.fetch.mock.calls[0][1].body).messages[1].content,
		);
		expect(user.catalogue.references.perek).toEqual([
			{ id: 1, name: "בראשית א" },
		]);
		expect(user.catalogue.references.perush).toEqual([
			{ id: 2, name: "פירוש נבחר" },
		]);
		expect(user.catalogue.references.tanah_sefer).toEqual([
			{ id: 3, name: "ספר נבחר" },
		]);
	});
});

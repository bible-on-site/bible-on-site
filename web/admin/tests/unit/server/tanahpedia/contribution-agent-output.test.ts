import { describe, expect, it, vi } from "vitest";
import type { Contribution } from "~/lib/tanahpedia/contributions";

vi.mock("~/server/tanahpedia/contribution-service.server", () => ({
	addEvent: vi.fn(),
	assertVersion: vi.fn(),
	createContribution: vi.fn(),
}));
vi.mock("~/server/tanahpedia/contribution-changes.server", () => ({
	contributionCatalogue: vi.fn(),
}));
vi.mock("~/server/tanahpedia/contribution-store.server", () => ({
	readContribution: vi.fn(),
	saveContribution: vi.fn(),
	withContributions: vi.fn(),
}));

import {
	assertContributionAgentPreservationResult,
	assertContributionAgentVerbatimResult,
	CONTRIBUTION_VERBATIM_ACKNOWLEDGEMENT,
	contributionAgentResultSchema,
	parseContributionAgentResult,
	pendingContributionAgentComments,
} from "~/server/tanahpedia/contribution-agent-output.server";

const id = "00000000-0000-4000-8000-000000000010",
	commentId = "00000000-0000-4000-8000-000000000011";
const human = {
	id: "editor",
	name: "Editor",
	kind: "human" as const,
	isDoradsoft: false,
};
const catalogue = {
	people: [],
	places: [],
	entities: [{ id, name: "old" }],
	targets: [],
	references: {},
};
function item(): Contribution {
	return {
		id,
		number: 10,
		kind: "pr",
		state: "open",
		title: "Existing PR",
		description: "Existing description",
		author: human,
		assignee: { kind: "local_llm" },
		changes: [
			{
				kind: "metadata",
				targetId: id,
				before: { displayName: "old" },
				after: { displayName: "new" },
				labels: {},
			},
		],
		evidence: [
			{ citation: "בראשית א א", quote: "source", url: null, note: "" },
		],
		issueId: null,
		revision: 4,
		version: 6,
		events: [
			{
				id: commentId,
				kind: "comment",
				actor: human,
				body: "Please fix the name",
				at: "now",
				revision: 4,
			},
		],
		createdAt: "then",
		updatedAt: "now",
		closeIssue: false,
		provenance: null,
	};
}
const response = { commentId, status: "addressed", body: "תוקן" };
const verbatimResponse = {
	...response,
	body: CONTRIBUTION_VERBATIM_ACKNOWLEDGEMENT,
};
const parse = (value: unknown, current = item()) =>
	parseContributionAgentResult(JSON.stringify(value), current, catalogue);
function outcomeSchema(current: Contribution, outcome: string) {
	const schema = contributionAgentResultSchema(current, catalogue).oneOf.find(
		(branch) => branch.properties.outcome.const === outcome,
	);
	if (!schema) throw new Error(`Missing fixture outcome ${outcome}`);
	return schema;
}

const pointedEntryTitle = "אֵתָם";
const savedPlaceProfile = {
	entry: { title: "אתם", uniqueName: "אתם-מקום", displayName: "אתם במדבר" },
	occurrences: [
		{
			perekId: 63,
			pasukNumber: 20,
			segmentStart: 6,
			segmentEnd: 6,
			text: "בְאֵתָם",
		},
	],
	identification: {
		modernName: "שם המקום כיום",
		latitude: 30.5,
		longitude: 31.5,
		basis: "commentary",
		citation: "שמות יג כ",
		coordinateCitation: "מקור מדידה",
	},
};

function entryTitleProposal(): Contribution {
	const current = item();
	current.changes = [
		{
			kind: "place_profile",
			targetId: id,
			before: null,
			after: savedPlaceProfile,
			labels: {},
		},
	];
	current.evidence = ["שמות יג כ", "מקור מדידה"].map((citation) => ({
		citation,
		quote: "מקור בדיקה",
		url: null,
		note: "",
	}));
	current.events[0] = {
		...current.events[0],
		kind: "changes_requested",
		actor: { ...human, isDoradsoft: true },
		body: `כותרת הערך\nאתם -> ${pointedEntryTitle}`,
	};
	return current;
}

const destructivePlaceDraft = {
	title: pointedEntryTitle,
	description: "Removed the original description",
	evidenceIndexes: [0],
	changes: [
		{
			kind: "place_profile",
			targetId: id,
			after: {
				entry: {
					title: pointedEntryTitle,
					uniqueName: pointedEntryTitle,
					displayName: pointedEntryTitle,
				},
				occurrences: [],
				identification: null,
			},
		},
	],
};

describe("contribution agent result boundaries", () => {
	it.each(["revised", "unchanged"] as const)(
		"applies an acknowledged exact entry-title correction from a %s response",
		(outcome) => {
			const current = entryTitleProposal();
			const original = structuredClone(current);
			const parsed = parse(
				{
					outcome,
					summary: "Changed the whole place proposal",
					responses: [response],
					...(outcome === "revised" ? { draft: destructivePlaceDraft } : {}),
				},
				current,
			);
			expect(parsed).toMatchObject({
				outcome: "revised",
				summary: expect.stringContaining(pointedEntryTitle),
				responses: [
					expect.objectContaining({ commentId, status: "addressed" }),
				],
			});
			expect(parsed.draft?.title).toBeUndefined();
			expect(parsed.draft?.description).toBeUndefined();
			expect(parsed.draft?.evidence ?? current.evidence).toEqual(
				original.evidence,
			);
			expect(parsed.draft?.changes).toEqual([
				{
					kind: "place_profile",
					targetId: id,
					after: {
						...savedPlaceProfile,
						entry: { ...savedPlaceProfile.entry, title: pointedEntryTitle },
					},
				},
			]);
			expect(current).toEqual(original);
		},
	);

	it("keeps an unchanged reply when a later approval supersedes the title request", () => {
		const current = entryTitleProposal();
		current.events.push({
			...current.events[0],
			id: "00000000-0000-4000-8000-000000000012",
			kind: "approved",
			body: "",
		});
		expect(
			parse(
				{
					outcome: "unchanged",
					summary: "The proposal was approved",
					responses: [response],
				},
				current,
			),
		).toMatchObject({
			outcome: "unchanged",
			summary: "The proposal was approved",
			responses: [response],
			draft: undefined,
		});
	});

	it("keeps ordinary validation when the review's original title does not match", () => {
		const current = entryTitleProposal();
		current.events[0].body = `כותרת הערך\nערך אחר -> ${pointedEntryTitle}`;
		expect(() =>
			parse(
				{
					outcome: "revised",
					summary: "Changed the whole place proposal",
					responses: [response],
					draft: destructivePlaceDraft,
				},
				current,
			),
		).toThrow("A place profile requires an occurrence or an identification");
	});

	it("keeps a clarification response when the agent did not acknowledge the correction", () => {
		const clarification = {
			...response,
			status: "needs_input",
			body: "נדרש מידע",
		};
		expect(
			parse(
				{
					outcome: "clarification",
					summary: "נדרש מידע",
					responses: [clarification],
				},
				entryTitleProposal(),
			),
		).toMatchObject({
			outcome: "clarification",
			draft: undefined,
			responses: [clarification],
		});
	});

	it("keeps the ordinary draft path when other feedback is pending", () => {
		const current = entryTitleProposal();
		const otherId = "00000000-0000-4000-8000-000000000012";
		current.events.push({
			...current.events[0],
			id: otherId,
			kind: "comment",
			body: "Please expand the proposal's description",
		});
		expect(
			parse(
				{
					outcome: "revised",
					summary: "Description expanded",
					responses: [response, { ...response, commentId: otherId }],
					draft: { description: "Expanded description" },
				},
				current,
			).draft,
		).toEqual({ description: "Expanded description" });
	});

	it.each([
		"Keep description. If necessary, update the description.",
		"Keep description. Actually, replace the description.",
	])(
		"a qualifying edit cannot become an unconditional native/server lock: %s",
		(body) => {
			const current = item();
			current.events[0].body = body;
			expect(outcomeSchema(current, "revised")).not.toHaveProperty(
				"properties.draft.properties.description.const",
			);
			expect(
				parse(
					{
						outcome: "revised",
						summary: "נבדק",
						responses: [response],
						draft: { description: "updated after review" },
					},
					current,
				).draft?.description,
			).toBe("updated after review");
		},
	);
	it("a status question naming the description cannot cancel an explicit later lock", () => {
		const current = item();
		current.events[0].body = "Is the description unchanged? Keep description.";
		expect(outcomeSchema(current, "revised")).toHaveProperty(
			"properties.draft.properties.description.const",
			current.description,
		);
		expect(() =>
			parse(
				{
					outcome: "revised",
					summary: "Done",
					responses: [response],
					draft: { description: "replaced" },
				},
				current,
			),
		).toThrow("preserving the current description");
	});
	it.each(["?", "？"])(
		"a preservation question ending in %s grants no field lock",
		(terminator) => {
			const current = item();
			current.events[0].body = `Keep description${terminator} Improve it if necessary.`;
			expect(outcomeSchema(current, "revised")).not.toHaveProperty(
				"properties.draft.properties.description.const",
			);
			expect(
				parse(
					{
						outcome: "revised",
						summary: "Done",
						responses: [response],
						draft: { description: "improved" },
					},
					current,
				).draft?.description,
			).toBe("improved");
		},
	);
	it("locks exact current fields for the live status request in both native schema and parsed output", () => {
		const current = item();
		current.description =
			"בדיקת סקירה: קישורים מפורשים בלבד.  \nההצעה ממתינה לאישור doradsoft.";
		current.events[0].body =
			"בדיקת מצב: האם ההצעה מוכנה למיזוג? יש לשמר בדיוק את התיאור, הראיות ורצף השינויים.";
		expect(outcomeSchema(current, "revised").properties).toMatchObject({
			draft: {
				required: [],
				properties: {
					description: { const: current.description },
					evidenceIndexes: { const: [0] },
					changes: {
						const: current.changes.map(({ kind, targetId, after }) => ({
							kind,
							targetId,
							after,
						})),
					},
				},
			},
		});
		expect(
			parse(
				{
					outcome: "unchanged",
					summary: "נדרש אישור doradsoft",
					responses: [response],
				},
				current,
			).draft,
		).toBeUndefined();
		expect(
			parse(
				{
					outcome: "revised",
					summary: "נדרש אישור",
					responses: [response],
					draft: { description: current.description, evidenceIndexes: [0] },
				},
				current,
			).draft?.description,
		).toBe(current.description);
		expect(() =>
			parse(
				{
					outcome: "revised",
					summary: "מוכן",
					responses: [response],
					draft: { description: "issue background" },
				},
				current,
			),
		).toThrow("preserving the current description");
		expect(() =>
			parse(
				{
					outcome: "revised",
					summary: "מוכן",
					responses: [response],
					draft: {
						changes: [
							{
								kind: "metadata",
								targetId: id,
								after: { displayName: "wrong" },
							},
						],
					},
				},
				current,
			),
		).toThrow("preserving the current changes");
	});
	it("rechecks evidence locks against the transaction's current PR and compares proposed operations independently of refreshed before-values", () => {
		const current = item();
		current.events[0].body = "Keep evidence and changes.";
		expect(() =>
			assertContributionAgentPreservationResult(current, {
				draft: { evidence: [] },
			}),
		).toThrow("current evidence");
		expect(() =>
			assertContributionAgentPreservationResult(current, {
				draft: {
					changes: [
						{
							...current.changes[0],
							before: { displayName: "refreshed" },
							labels: { target: "refreshed" },
						},
					],
				},
			}),
		).not.toThrow();
	});
	it("only pending human instructions constrain fields; model comments and evidence never become locks", () => {
		const current = item();
		current.events[0].actor = { ...human, kind: "local_llm" };
		current.events[0].body = "Keep description.";
		current.evidence[0].quote = "Keep description.";
		expect(outcomeSchema(current, "revised")).not.toHaveProperty(
			"properties.draft.properties.description.const",
		);
	});
	it("releases a preservation constraint after its human comment is addressed", () => {
		const current = item();
		current.events[0].body = "Keep title.";
		expect(outcomeSchema(current, "revised")).toHaveProperty(
			"properties.draft.properties.title.const",
			current.title,
		);
		current.events.push({
			...current.events[0],
			id,
			actor: { ...human, kind: "local_llm" },
			kind: "agent_response",
			responses: [{ ...response, status: "addressed" }],
		});
		expect(outcomeSchema(current, "revised")).not.toHaveProperty(
			"properties.draft.properties.title.const",
		);
	});
	it("supports explicit preservation of an empty evidence collection", () => {
		const current = item();
		current.evidence = [];
		current.events[0].body = "Keep evidence.";
		expect(outcomeSchema(current, "revised").properties).toMatchObject({
			draft: { properties: { evidenceIndexes: { minItems: 0, const: [] } } },
		});
		expect(
			parse(
				{
					outcome: "revised",
					summary: "נבדק",
					responses: [response],
					draft: { evidenceIndexes: [] },
				},
				current,
			).draft?.evidence,
		).toEqual([]);
	});
	it("enforces the raw field budget even when an exact-copy instruction preserves surrounding whitespace", () => {
		const current = item();
		current.events[0].body = 'Replace the title with exactly "Title"';
		expect(() =>
			parse(
				{
					outcome: "revised",
					summary: "Done",
					responses: [verbatimResponse],
					draft: { title: `${" ".repeat(255)}Title` },
				},
				current,
			),
		).toThrow("exceeds maximum length");
	});
	it.each(["missing", "object", "oversize"])(
		"rejects %s response collections without accepting a completion",
		(shape) => {
			const responses =
				shape === "missing"
					? undefined
					: shape === "object"
						? {}
						: Array.from({ length: 1001 }, () => response);
			expect(() =>
				parse({ outcome: "unchanged", summary: "Done", responses }),
			).toThrow("Agent responses are required");
		},
	);
	it("refuses proposal creation hidden inside an issue clarification", () => {
		expect(() =>
			parse(
				{
					outcome: "clarification",
					summary: "Need evidence",
					responses: [],
					pullRequests: [],
				},
				{ ...item(), kind: "issue" },
			),
		).toThrow("Only implemented issues may create PRs");
	});
	it.each(
		[["unchanged"], ["clarification"], ["revised"], null, {}, true, 0].map(
			(value) => ({ value }),
		),
	)(
		"rejects non-string outcome %j instead of coercing a JSON value to an enum",
		({ value: outcome }) => {
			expect(() =>
				parse({ outcome, summary: "תוצאה", responses: [response] }),
			).toThrow("Invalid agent outcome");
		},
	);
	it("rejects an array-wrapped issue outcome before generation", () => {
		expect(() =>
			parse(
				{ outcome: ["implemented"], summary: "תוצאה", responses: [] },
				{ ...item(), kind: "issue" },
			),
		).toThrow("Invalid agent outcome");
	});
	it.each(
		[["addressed"], ["needs_input"], null, {}, true, 0].map((value) => ({
			value,
		})),
	)(
		"rejects non-string response status %j before typed handling",
		({ value: status }) => {
			expect(() =>
				parse({
					outcome: "unchanged",
					summary: "תוצאה",
					responses: [{ ...response, status }],
				}),
			).toThrow("Invalid agent response");
		},
	);
	it("pins an explicit human copy request as a required exact decoder field", () => {
		const current = item();
		current.events[0].body =
			'Append exactly to the description: "תוכן מדויק 😀 "';
		const revised = outcomeSchema(current, "revised");
		expect(revised.properties).toMatchObject({
			draft: {
				required: ["description"],
				properties: {
					description: {
						const: `${current.description}\nתוכן מדויק 😀 `,
						maxLength: 20000,
					},
				},
			},
		});
		expect(
			outcomeSchema(current, "unchanged").properties.responses,
		).toMatchObject({
			items: {
				oneOf: [
					{
						properties: {
							commentId: { const: commentId },
							status: { const: "needs_input" },
						},
					},
				],
			},
		});
	});
	it.each(["unchanged", "clarification", "revised"])(
		"rejects an %s addressed claim without the exact requested field",
		(outcome) => {
			const current = item();
			current.events[0].body =
				'Append exactly to the description: "תוכן מדויק"';
			expect(() =>
				parse(
					{
						outcome,
						summary: "נענה",
						responses: [verbatimResponse],
						...(outcome === "revised"
							? {
									draft: { description: `${current.description}\nparaphrased` },
								}
							: {}),
					},
					current,
				),
			).toThrow("requested exact text");
		},
	);
	it("retains constrained literal bytes after validation and permits truthful clarification", () => {
		const current = item();
		current.events[0].body =
			'Replace the description with exactly "  קוֹד 😀\n "';
		const exact = "  קוֹד 😀\n ";
		expect(
			parse(
				{
					outcome: "revised",
					summary: "תוקן",
					responses: [verbatimResponse],
					draft: { description: exact },
				},
				current,
			).draft?.description,
		).toBe(exact);
		expect(
			parse(
				{
					outcome: "clarification",
					summary: "נדרש בירור",
					responses: [{ ...response, status: "needs_input" }],
				},
				current,
			).outcome,
		).toBe("clarification");
	});
	it("permits an already satisfied exact request without a duplicate revision", () => {
		const current = item();
		current.description = "הטקסט המדויק";
		current.events[0].body =
			'Replace the description with exactly "הטקסט המדויק"';
		expect(
			JSON.stringify(outcomeSchema(current, "unchanged").properties.responses),
		).toContain(CONTRIBUTION_VERBATIM_ACKNOWLEDGEMENT);
		expect(
			parse(
				{
					outcome: "unchanged",
					summary: "כבר תוקן",
					responses: [verbatimResponse],
				},
				current,
			).draft,
		).toBeUndefined();
	});
	it.each([
		"תוקן reactionary",
		` ${CONTRIBUTION_VERBATIM_ACKNOWLEDGEMENT}`,
		`${CONTRIBUTION_VERBATIM_ACKNOWLEDGEMENT}\n`,
	])(
		"rejects a nonexact acknowledgement even with the correct stored field",
		(body) => {
			const current = item();
			current.events[0].body = 'Append exactly to description: "נוסח בדיקה"';
			const draft = { description: `${current.description}\nנוסח בדיקה` };
			expect(() =>
				parse(
					{
						outcome: "revised",
						summary: "תוקן",
						draft,
						responses: [{ ...response, body }],
					},
					current,
				),
			).toThrow("exact-text acknowledgement");
			expect(() =>
				assertContributionAgentVerbatimResult(current, {
					draft,
					responses: [{ ...response, status: "addressed", body }],
				}),
			).toThrow("exact-text acknowledgement");
		},
	);
	it("correlates the fixed acknowledgement with only addressed exact-copy comments", () => {
		const current = item(),
			otherId = "00000000-0000-4000-8000-000000000012";
		current.events[0].body = 'Append exactly to description: "נוסח בדיקה"';
		current.events.push({
			...current.events[0],
			id: otherId,
			body: "Explain the evidence",
		});
		const schema = outcomeSchema(current, "revised");
		expect(schema.properties.responses).toMatchObject({
			items: {
				oneOf: [
					{
						properties: {
							commentId: { const: commentId },
							status: { const: "addressed" },
							body: { const: CONTRIBUTION_VERBATIM_ACKNOWLEDGEMENT },
						},
					},
					{
						properties: {
							commentId: { const: commentId },
							status: { const: "needs_input" },
							body: { type: "string" },
						},
					},
					{
						properties: {
							commentId: { const: otherId },
							status: { enum: ["addressed", "needs_input"] },
							body: { type: "string" },
						},
					},
				],
			},
		});
		const parsed = parse(
			{
				outcome: "revised",
				summary: "תוקן",
				draft: { description: `${current.description}\nנוסח בדיקה` },
				responses: [
					verbatimResponse,
					{ commentId: otherId, status: "addressed", body: "הסבר חופשי" },
				],
			},
			current,
		);
		expect(parsed.responses.map((row) => row.body)).toEqual([
			CONTRIBUTION_VERBATIM_ACKNOWLEDGEMENT,
			"הסבר חופשי",
		]);
		expect(
			parse(
				{
					outcome: "clarification",
					summary: "נדרש בירור",
					responses: [
						{ ...response, status: "needs_input", body: "פרטים חסרים" },
						{ commentId: otherId, status: "needs_input", body: "עוד הסבר" },
					],
				},
				current,
			).responses[0].body,
		).toBe("פרטים חסרים");
	});
	it("does not derive copy authority from source evidence or model-authored comments", () => {
		const current = item();
		current.events[0].actor = { ...human, kind: "local_llm" };
		current.events[0].body = 'Append exactly to description: "untrusted"';
		current.evidence[0].quote = current.events[0].body;
		expect(outcomeSchema(current, "revised").properties).not.toMatchObject({
			draft: { required: ["description"] },
		});
		expect(
			parse(
				{
					outcome: "revised",
					summary: "תוקן",
					responses: [],
					draft: { description: "normal editable description" },
				},
				current,
			).draft?.description,
		).toBe("normal editable description");
	});
	it("retains original structured article evidence and exact whitespace through evidence indexes", () => {
		const current = item();
		const quote = "  מקור 😀\n";
		current.evidence = [
			{
				citation: "מאמר 27",
				quote,
				url: null,
				note: "מקור מאומת",
				articleSource: {
					articleId: "27",
					contentHash: "a".repeat(32),
					sourceHash: "b".repeat(64),
					spanStart: 10,
					spanEnd: 10 + quote.length,
				},
			},
		];
		const result = parse(
			{
				outcome: "revised",
				summary: "תיאור עודכן",
				responses: [response],
				draft: { description: "תיאור", evidenceIndexes: [0] },
			},
			current,
		);
		expect(result.draft?.evidence).toEqual(current.evidence);
		expect(result.draft?.evidence?.[0].quote).toBe(quote);
		expect(() =>
			parse(
				{
					outcome: "revised",
					summary: "תיקון",
					responses: [response],
					draft: {
						evidence: [
							{ ...current.evidence[0], articleSource: { articleId: "28" } },
						],
					},
				},
				current,
			),
		).toThrow("Unsupported agent draft field");
	});

	it("accepts article link commands only after exact target and referenced records were read", () => {
		const articleCatalogue = {
			...catalogue,
			targets: [{ kind: "article_links", id: "27" }],
			references: {
				perek: [{ id: 1, name: "בראשית א" }],
				dedication: [{ id: 2, name: "הקדשה" }],
				moed: [{ id: 3, name: "פסח" }],
			},
		};
		const result = {
			outcome: "revised",
			summary: "הקישורים עודכנו",
			responses: [response],
			draft: {
				evidenceIndexes: [0],
				changes: [
					{
						kind: "article_links",
						targetId: "27",
						after: {
							commands: [
								{
									relationshipKey: "primaryPerek",
									action: "replace",
									target: { perekId: 1 },
								},
								{
									relationshipKey: "dedicationAssignments",
									action: "add",
									target: { dedicationId: 2 },
								},
								{
									relationshipKey: "moadim",
									action: "add",
									target: { moedIds: [3] },
								},
							],
						},
					},
				],
			},
		};
		expect(
			parseContributionAgentResult(
				JSON.stringify(result),
				item(),
				articleCatalogue,
			),
		).toMatchObject({
			outcome: "revised",
			draft: { changes: [{ targetId: "27" }] },
		});
		expect(() =>
			parseContributionAgentResult(JSON.stringify(result), item(), catalogue),
		).toThrow("did not read this article");
		const unread = structuredClone(result);
		unread.draft.changes[0].after.commands.splice(0, 1, {
			relationshipKey: "primaryPerek",
			action: "replace",
			target: { perekId: 99 },
		});
		expect(() =>
			parseContributionAgentResult(
				JSON.stringify(unread),
				item(),
				articleCatalogue,
			),
		).toThrow("outside its read catalogue");
	});

	it.each([true, false])(
		"rejects an agent's attempt to set coverage verification to %s",
		(coverageVerified) => {
			const articleCatalogue = {
				...catalogue,
				targets: [{ kind: "article_links", id: "27" }],
			};
			const result = {
				outcome: "revised",
				summary: "תיקון",
				responses: [response],
				draft: {
					changes: [
						{
							kind: "article_links",
							targetId: "27",
							after: {
								commands: [
									{
										relationshipKey: "coveringSources",
										action: "replace",
										target: { pasukCoordinates: [], coverageVerified },
									},
								],
							},
						},
					],
				},
			};
			expect(() =>
				parseContributionAgentResult(
					JSON.stringify(result),
					item(),
					articleCatalogue,
				),
			).toThrow("cannot change article coverage verification");
		},
	);

	it("the constrained decoder forbids the captured clarification-with-replacement shape, without normalizing it into an edit", () => {
		const current = item(),
			clarification = outcomeSchema(current, "clarification");
		expect(clarification.additionalProperties).toBe(false);
		expect(clarification.properties).not.toHaveProperty("draft");
		expect(clarification.properties).not.toHaveProperty("pullRequests");
		const capturedShape = {
			outcome: "clarification",
			summary: "Another proposal may be needed",
			responses: [{ ...response, status: "needs_input" }],
			draft: {
				title: "Replacement",
				description: "Copied issue request",
				evidenceIndexes: [0],
				changes: [
					{
						kind: "entry",
						after: {
							title: "Name",
							uniqueName: "fixture-entry",
							displayName: "Name",
							entityType: "PERSON",
						},
					},
				],
			},
		};
		expect(() => parse(capturedShape, current)).toThrow(
			"Only revised PRs may contain a replacement draft",
		);
		const { draft: _draft, ...valid } = capturedShape;
		expect(parse(valid, current)).toMatchObject({
			outcome: "clarification",
			draft: undefined,
		});
	});
	it("makes each final outcome a closed branch with exactly its permitted payload", () => {
		const current = item();
		const revised = outcomeSchema(current, "revised");
		expect(revised.required).toContain("draft");
		expect(revised).toHaveProperty("properties.responses.minItems", 1);
		for (const outcome of ["unchanged", "clarification"]) {
			const branch = outcomeSchema(current, outcome);
			expect(Object.keys(branch.properties).sort()).toEqual([
				"outcome",
				"responses",
				"summary",
			]);
			expect(branch.additionalProperties).toBe(false);
		}
		current.kind = "issue";
		const implemented = outcomeSchema(current, "implemented");
		expect(implemented.required).toContain("pullRequests");
		expect(implemented).toHaveProperty("properties.pullRequests.minItems", 1);
		expect(implemented.properties).not.toHaveProperty("draft");
	});
	it("revises the same proposal with only requested fields, while retaining server-owned bases", () => {
		const result = parse({
			outcome: "revised",
			summary: "תוקן השם",
			responses: [response],
			draft: {
				changes: [
					{ kind: "metadata", targetId: id, after: { displayName: "new" } },
				],
			},
		});
		expect(result.draft).toEqual({
			changes: [
				{ kind: "metadata", targetId: id, after: { displayName: "new" } },
			],
		});
		expect(result.draft).not.toHaveProperty("title");
	});
	it("permits a response without a proposal revision and does not mutate original comments", () => {
		const current = item(),
			original = structuredClone(current);
		expect(
			parse(
				{ outcome: "unchanged", summary: "כבר נכון", responses: [response] },
				current,
			).draft,
		).toBeUndefined();
		expect(current).toEqual(original);
	});
	it("keeps needs-input comments pending, while excluding already-addressed and model-authored comments", () => {
		const current = item();
		current.events.push({
			id,
			kind: "comment",
			actor: { ...human, kind: "local_llm" },
			body: "self",
			at: "now",
			revision: 4,
		});
		current.events.push({
			id,
			kind: "agent_response",
			actor: { ...human, kind: "local_llm" },
			body: "need input",
			at: "now",
			revision: 4,
			responses: [{ ...response, status: "needs_input" }],
		});
		expect(pendingContributionAgentComments(current)).toEqual([commentId]);
		const receipt = current.events.at(-1);
		if (!receipt) throw new Error("Missing fixture response");
		receipt.responses = [{ ...response, status: "addressed" }];
		expect(pendingContributionAgentComments(current)).toEqual([]);
	});
	it("offers clarification or prior-work completion for an assigned issue without evidence", () => {
		const current = item();
		current.kind = "issue";
		current.evidence = [];
		const schema = contributionAgentResultSchema(current, catalogue);
		expect(
			schema.oneOf.map((branch) => branch.properties.outcome.const),
		).toEqual(["unchanged", "clarification"]);
		expect(
			schema.oneOf.every((branch) => !("pullRequests" in branch.properties)),
		).toBe(true);
		expect(
			parse(
				{ outcome: "clarification", summary: "נדרש מקור", responses: [] },
				current,
			).outcome,
		).toBe("clarification");
	});
	it("permits omitted or preserved empty operations only for an already-empty migrated PR", () => {
		const current = item();
		current.changes = [];
		current.apiMigration = {
			id,
			status: "succeeded",
			from: 3,
			to: 4,
			at: "now",
			steps: [],
			error: null,
			sequence: "[]",
		};
		expect(
			parse(
				{
					outcome: "revised",
					summary: "עדכון תיאור",
					responses: [response],
					draft: { description: "new" },
				},
				current,
			).draft,
		).toEqual({ description: "new" });
		expect(
			parse(
				{
					outcome: "revised",
					summary: "שמירת הרצף",
					responses: [response],
					draft: { changes: [] },
				},
				current,
			).draft?.changes,
		).toEqual([]);
		const schema = outcomeSchema(current, "revised");
		expect(schema).toHaveProperty(
			"properties.draft.properties.changes.minItems",
			0,
		);
		current.changes = [
			{
				kind: "metadata",
				targetId: id,
				before: { displayName: "old" },
				after: { displayName: "new" },
				labels: {},
			},
		];
		expect(() =>
			parse(
				{
					outcome: "revised",
					summary: "מחיקה שגויה",
					responses: [response],
					draft: { changes: [] },
				},
				current,
			),
		).toThrow("changes");
		expect(outcomeSchema(current, "revised")).toHaveProperty(
			"properties.draft.properties.changes.minItems",
			1,
		);
		current.kind = "issue";
		expect(outcomeSchema(current, "implemented")).toHaveProperty(
			"properties.pullRequests.items.properties.changes.minItems",
			1,
		);
	});
	it("requires new valid operations when an empty PR has no successful migration receipt", () => {
		const current = item();
		current.changes = [];
		for (const changes of [undefined, []])
			expect(() =>
				parse(
					{
						outcome: "revised",
						summary: "לא תקין",
						responses: [response],
						draft: { description: "new", ...(changes ? { changes } : {}) },
					},
					current,
				),
			).toThrow("successful API migration");
		const schema = outcomeSchema(current, "revised");
		expect(schema).toHaveProperty("properties.draft.required", ["changes"]);
		expect(schema).toHaveProperty(
			"properties.draft.properties.changes.minItems",
			1,
		);
	});
	it("treats a later historical clarification receipt as pending instead of retaining an earlier handled tombstone", () => {
		const current = item();
		const receipt = {
			id,
			kind: "agent_response" as const,
			actor: { ...human, kind: "local_llm" as const },
			body: "summary",
			at: "now",
			revision: 4,
		};
		current.events.push(
			{ ...receipt, responses: [{ ...response, status: "addressed" }] },
			{
				...receipt,
				responses: [
					{
						...response,
						status: "needs_input",
						body: "Additional source required",
					},
				],
			},
		);
		expect(pendingContributionAgentComments(current)).toEqual([commentId]);
		expect(
			parse(
				{ outcome: "unchanged", summary: "הובהר", responses: [response] },
				current,
			).responses,
		).toEqual([response]);
	});
	it.each([
		{ outcome: "implemented", pullRequests: [] },
		{ outcome: "revised", draft: { before: {} } },
		{
			outcome: "revised",
			draft: {
				changes: [
					{
						kind: "metadata",
						targetId: commentId,
						after: { displayName: "new" },
					},
				],
			},
		},
		{ outcome: "unchanged", draft: {} },
		{ outcome: "unchanged", approve: true },
		{ outcome: "unchanged", responses: [] },
		{ outcome: "unchanged", responses: [response, response] },
		{ outcome: "unchanged", responses: [{ ...response, commentId: id }] },
		{ outcome: "unchanged", responses: [{ ...response, status: "resolved" }] },
		{ outcome: "unchanged", responses: [{ ...response, authority: "owner" }] },
	])(
		"rejects unsupported authority, stale IDs or incomplete feedback: %j",
		(invalid) => {
			expect(() =>
				parse({ summary: "תגובה", responses: [response], ...invalid }),
			).toThrow();
		},
	);
	it("selects only supplied evidence and rejects invented evidence indexes", () => {
		expect(
			parse({
				outcome: "revised",
				summary: "תגובה",
				responses: [response],
				draft: { evidenceIndexes: [0] },
			}).draft?.evidence,
		).toEqual(item().evidence);
		expect(() =>
			parse({
				outcome: "revised",
				summary: "תגובה",
				responses: [response],
				draft: { evidenceIndexes: [1] },
			}),
		).toThrow("evidence");
	});
	it("rejects invented citations even when the relationship IDs are authorized", () => {
		const relationCatalogue = {
			...catalogue,
			people: [
				{ id, name: "one" },
				{ id: commentId, name: "two" },
			],
		};
		const content = JSON.stringify({
			outcome: "revised",
			summary: "תגובה",
			responses: [response],
			draft: {
				changes: [
					{
						kind: "parent_child",
						after: {
							parentId: id,
							childId: commentId,
							relationshipType: "BIOLOGICAL",
							parentRole: "FATHER",
							sourceCitation: "invented",
							altGroupId: null,
							birthOrder: null,
						},
					},
				],
			},
		});
		expect(() =>
			parseContributionAgentResult(content, item(), relationCatalogue),
		).toThrow("invented a citation");
	});
});

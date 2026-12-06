import { createHash } from "node:crypto";
import type { PoolConnection } from "mysql2/promise";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CataloguePerek } from "~/lib/article-linking/catalogue";
import { CONTRIBUTION_AGENT_READ_KINDS } from "~/lib/tanahpedia/contribution-agent-read-kinds";
import { ContributionAgentToolInputError } from "~/lib/tanahpedia/contribution-agent-tool-errors";
import type { ArticleLinkState } from "~/lib/tanahpedia/contribution-article-links";
import type {
	ChangeInput,
	ChangeState,
	Contribution,
	ContributionEvent,
	ContributionRevisionSnapshot,
} from "~/lib/tanahpedia/contributions";
import { CONTRIBUTION_ISSUE_SCOPE_KINDS } from "~/lib/tanahpedia/contributions";
import {
	type AgentCatalogue,
	contributionAgentReadDispatchKinds,
	lockContributionAgentContext,
	mergeAgentCatalogues,
	readContributionAgentInitialContext,
	readContributionAgentTool,
	readContributionArticleGroundingContext,
	readContributionIssueScopeContext,
} from "~/server/tanahpedia/contribution-agent-context.server";
import {
	_resetAgentPerekCatalogueForTests,
	CONTRIBUTION_PEREK_SELECT,
} from "~/server/tanahpedia/contribution-perek-reads.server";
import {
	type ContributionReference,
	REFERENCE_SELECTS,
} from "~/server/tanahpedia/contribution-records.server";

const mocks = vi.hoisted(() => ({
	one: vi.fn(),
	query: vi.fn(),
	item: vi.fn(),
	state: vi.fn(),
	names: vi.fn(),
	source: vi.fn(),
	article: vi.fn(),
	scriptureChapter: vi.fn(),
	scriptureOccurrences: vi.fn(),
}));
vi.mock("~/server/db", () => ({
	txQueryOne: mocks.one,
	txQuery: mocks.query,
	txExecute: vi.fn(),
}));
vi.mock("~/server/tanahpedia/contribution-store.server", () => ({
	readContribution: mocks.item,
}));
vi.mock("~/server/tanahpedia/contribution-changes.server", () => ({
	readChangeState: mocks.state,
	readMetadataNames: mocks.names,
}));
vi.mock("~/server/tanahpedia/contribution-specials.server", () => ({
	readContributionSourceFact: mocks.source,
}));
vi.mock("~/server/tanahpedia/contribution-article-links.server", () => ({
	readArticleLinkContext: mocks.article,
}));
vi.mock(
	"~/server/tanahpedia/contribution-scripture-occurrences.server",
	() => ({
		searchScriptureOccurrences: mocks.scriptureOccurrences,
		readScriptureChapter: mocks.scriptureChapter,
	}),
);
vi.mock("~/server/tanahpedia/revisions", () => ({
	saveEntryTitleRevisioned: vi.fn(),
}));
vi.mock("~/server/tanahpedia/contribution-service.server", () => ({
	addEvent: vi.fn(),
	assertVersion: vi.fn(),
	createContribution: vi.fn(),
}));

const conn = {} as PoolConnection;
const id = "00000000-0000-0000-0000-000000000001";
const issueId = "00000000-0000-0000-0000-000000000002";
const personId = "00000000-0000-0000-0000-000000000003";
const entityId = "00000000-0000-0000-0000-000000000004";
const nameId = "00000000-0000-0000-0000-000000000005";
const actor = {
	id: "human",
	name: "Reviewer",
	kind: "human",
	isDoradsoft: false,
} as const;
const references = new Map<
	string,
	ContributionReference & Partial<Omit<CataloguePerek, "id">>
>();
const proposals = new Map<string, Contribution>();
let item: Contribution;
let issue: Contribution;

function event(
	index: number,
	kind: ContributionEvent["kind"] = "comment",
): ContributionEvent {
	return {
		id: `event-${String(index).padStart(3, "0")}`,
		kind,
		actor,
		body: `Complete body ${index}`,
		at: new Date(Date.UTC(2025, 0, 1, 0, 0, index)).toISOString(),
		revision: 1,
	};
}

function snapshot(revision: number): ContributionRevisionSnapshot {
	return {
		revision,
		version: revision + 1,
		apiVersion: 1,
		author: actor,
		title: `Revision ${revision}`,
		description: `Full revision ${revision}`,
		evidence: [],
		changes: [],
		issueId: null,
		closeIssue: false,
		at: new Date(Date.UTC(2025, 0, 1, 0, 0, revision)).toISOString(),
	};
}

function emptyCatalogue(): AgentCatalogue {
	return { people: [], places: [], entities: [], targets: [], references: {} };
}

it("grounds a book-filtered Scripture search in the same exact occurrence coordinates", async () => {
	const anchor = {
		perekId: 51,
		pasukNumber: 1,
		segmentStart: 5,
		segmentEnd: 5,
		text: "מִצְרָ֑יְמָה",
	};
	const match = { ...anchor, citation: "שמות א א", verseText: anchor.text };
	mocks.scriptureOccurrences.mockResolvedValueOnce({
		items: [match],
		total: 3,
		nextCursor: 2,
	});
	const args = { spellings: ["מצרימה"], book: "שמות", cursor: 1, limit: 1 };
	const result = await readContributionAgentTool(
		conn,
		item,
		"scripture_occurrences",
		args,
	);
	expect(mocks.scriptureOccurrences).toHaveBeenCalledWith(args);
	expect(result.data).toEqual({
		items: [{ ...match, ordinal: 1 }],
		total: 3,
		nextCursor: 2,
	});
	expect(result.catalogue.scriptureOccurrencePages).toEqual([
		{
			spellings: args.spellings,
			book: "שמות",
			cursor: 1,
			total: 3,
			items: [anchor],
		},
	]);
});

it("merges whole-Tanah search receipts while preserving the absence of a Sefer filter", async () => {
	const spellings = ["פתם"];
	const word = {
		perekId: 51,
		pasukNumber: 11,
		segmentStart: 12,
		segmentEnd: 12,
		text: "פִּתֹ֖ם",
	};
	const match = { ...word, citation: "שמות א יא", verseText: word.text };
	mocks.scriptureOccurrences.mockResolvedValue({
		items: [match],
		total: 1,
		nextCursor: null,
	});
	const filtered = await readContributionAgentTool(
		conn,
		item,
		"scripture_occurrences",
		{
			spellings,
			book: "שמות",
		},
	);
	const whole = await readContributionAgentTool(
		conn,
		item,
		"scripture_occurrences",
		{
			spellings,
		},
	);
	const page = { spellings, cursor: 0, total: 1, items: [word] };
	const empty = { ...emptyCatalogue(), scriptureOccurrencePages: [] };
	expect(mergeAgentCatalogues(empty).scriptureOccurrencePages).toBeUndefined();
	expect(
		mergeAgentCatalogues(empty, filtered.catalogue, whole.catalogue)
			.scriptureOccurrencePages,
	).toEqual([{ ...page, book: "שמות" }, page]);
	expect(whole.data).toEqual({
		items: [{ ...match, ordinal: 0 }],
		total: 1,
		nextCursor: null,
	});
});

it.each([
	["scripture_chapter", { perekId: "51" }, "chapter"],
	["scripture_chapter", { perekId: 51, cursor: "0" }, "chapter"],
	["scripture_chapter", { perekId: 51, limit: null }, "chapter"],
	["scripture_occurrences", { spellings: "מצרים" }, "occurrence search"],
	["scripture_occurrences", { spellings: [51] }, "occurrence search"],
	[
		"scripture_occurrences",
		{ spellings: ["מצרים"], book: 51 },
		"occurrence search",
	],
	[
		"scripture_occurrences",
		{ spellings: ["מצרים"], cursor: "0" },
		"occurrence search",
	],
	[
		"scripture_occurrences",
		{ spellings: ["מצרים"], limit: null },
		"occurrence search",
	],
])("rejects malformed replay arguments for %s", async (name, args, error) => {
	await expect(
		readContributionAgentTool(conn, item, name, args),
	).rejects.toThrow(`Invalid scripture ${error} arguments`);
	expect(mocks.scriptureChapter).not.toHaveBeenCalled();
	expect(mocks.scriptureOccurrences).not.toHaveBeenCalled();
});

function relatedFixture(count: number) {
	item.kind = "issue";
	item.issueId = null;
	const rows = Array.from(
		{ length: count },
		(_, index): Contribution => ({
			...structuredClone(item),
			id: `00000000-0000-0000-0000-${String(10000 + index).padStart(12, "0")}`,
			kind: "pr",
			issueId: id,
			number: 100 + index,
			title: `Related proposal ${index}`,
			changes: [
				{
					kind: "parent_child",
					targetId: personId,
					before: null,
					after: { parentId: personId, childId: personId },
					labels: {},
				},
			],
			evidence: [
				{
					citation: "בראשית א א",
					quote: "Full evidence",
					url: null,
					note: "Retained evidence",
				},
			],
			state: index % 2 ? "merged" : "open",
			events: [event(index)],
		}),
	);
	for (const proposal of rows) proposals.set(proposal.id, proposal);
	const one = mocks.one.getMockImplementation();
	mocks.one.mockImplementation(async (...args) =>
		args[1] ===
		"SELECT COUNT(*) AS total FROM tanahpedia_contribution WHERE kind='pr' AND (issue_id IN (?) OR id IN (SELECT pr_id FROM tanahpedia_contribution_issue_link WHERE issue_id IN (?)))"
			? { total: rows.length }
			: one?.(...args),
	);
	mocks.query.mockImplementation(async (_conn, sql) => {
		if (
			!sql.startsWith(
				"SELECT id FROM tanahpedia_contribution WHERE kind='pr' AND (issue_id IN (?) OR id IN (SELECT pr_id FROM tanahpedia_contribution_issue_link WHERE issue_id IN (?))) ORDER BY number,id",
			)
		)
			throw new Error(`Unexpected SQL: ${sql}`);
		const window = / LIMIT (\d+) OFFSET (\d+)$/.exec(sql);
		return (
			window
				? rows.slice(Number(window[2]), Number(window[2]) + Number(window[1]))
				: rows
		).map((proposal) => ({ id: proposal.id }));
	});
	return rows;
}

beforeEach(() => {
	vi.resetAllMocks();
	_resetAgentPerekCatalogueForTests();
	references.clear();
	proposals.clear();
	item = {
		id,
		number: 1,
		kind: "pr",
		state: "open",
		title: "Proposal",
		description: "Current description",
		author: actor,
		assignee: { kind: "unassigned" },
		evidence: [],
		changes: [],
		issueId,
		revision: 1,
		version: 2,
		events: [],
		createdAt: "2025-01-01T00:00:00Z",
		updatedAt: "2025-01-01T00:00:00Z",
		closeIssue: false,
		provenance: null,
	};
	issue = {
		...structuredClone(item),
		id: issueId,
		number: 2,
		kind: "issue",
		issueId: null,
		title: "Linked issue",
	};
	mocks.item.mockImplementation(async (_conn, requestedId) =>
		structuredClone(
			proposals.get(requestedId) ?? (requestedId === issueId ? issue : item),
		),
	);
	mocks.state.mockResolvedValue(null);
	mocks.names.mockResolvedValue([]);
	mocks.source.mockResolvedValue(null);
	mocks.query.mockResolvedValue([]);
	mocks.one.mockImplementation(async (_conn, sql, args) => {
		if (sql.startsWith(`${CONTRIBUTION_PEREK_SELECT} WHERE p.id=?`))
			return references.get(`perek:${args[0]}`) ?? null;
		for (const [kind, select] of Object.entries(REFERENCE_SELECTS)) {
			if (
				sql ===
				`SELECT candidate.* FROM (${select}) candidate WHERE candidate.id=?`
			)
				return references.get(`${kind}:${args[0]}`) ?? null;
		}
		throw new Error(`Unexpected SQL: ${sql}`);
	});
});

describe("complete contribution agent context", () => {
	it("returns an empty history for a legacy item without snapshots", async () => {
		delete item.revisionHistory;
		const result = await readContributionAgentTool(conn, item, "history", {});
		expect(result.data).toMatchObject({
			total: 0,
			items: [],
			nextCursor: null,
		});
	});
	it("orders simultaneous discussion events by immutable identity", async () => {
		item.events = [
			{ ...event(1), at: "2025-01-01T00:00:00Z" },
			{ ...event(0), at: "2025-01-01T00:00:00Z" },
		];
		const result = await readContributionAgentTool(conn, item, "discussion", {
			source: "item",
		});
		expect(result.data).toMatchObject({
			items: [{ id: event(0).id }, { id: event(1).id }],
		});
	});
	it("deduplicates a missing removal target without granting a creation identity", async () => {
		const change = {
			kind: "metadata",
			targetId: entityId,
			before: { displayName: "Removed" },
			after: null,
			labels: {},
		} as const;
		item.changes = [change, change];
		const result = await readContributionAgentInitialContext(conn, item);
		expect(result.catalogue.targets).toEqual([]);
		expect(mocks.state).toHaveBeenCalledTimes(1);
	});
	it("follows the entity owner of a place reference without treating it as a person or war", async () => {
		references.set(`place:${personId}`, {
			id: personId,
			name: "Place",
			ownerId: entityId,
		});
		references.set(`entity:${entityId}`, { id: entityId, name: "Entity" });
		const result = await readContributionAgentTool(conn, item, "record", {
			kind: "place",
			id: personId,
		});
		expect(result.catalogue.entities).toEqual([
			{ id: entityId, name: "Entity" },
		]);
	});
	it("omits a disappeared chapter from search results instead of returning an unreceipted identity", async () => {
		mocks.query.mockResolvedValue([
			{
				id: 1,
				seferName: "בראשית",
				additionalLetter: null,
				perekInContext: 1,
				pasukCount: 31,
			},
		]);
		const result = await readContributionAgentTool(conn, item, "search", {
			kind: "perek",
			query: "בראשית",
		});
		expect(result.data).toMatchObject({
			items: [],
			total: 1,
			nextCursor: null,
		});
		expect(result.catalogue.references.perek).toBeUndefined();
	});
	it("returns an empty bounded catalogue when its count row is absent", async () => {
		mocks.one.mockResolvedValue(null);
		const result = await readContributionAgentTool(conn, item, "search", {
			kind: "entity",
			query: "",
		});
		expect(result.data).toMatchObject({
			items: [],
			total: 0,
			nextCursor: null,
		});
	});
	it("deduplicates repeated exact targets and accepts a removal without inventing an after state", async () => {
		mocks.state.mockResolvedValue({ displayName: "Current" });
		const change = {
			kind: "metadata",
			targetId: entityId,
			before: { displayName: "Current" },
			after: null,
			labels: {},
		} as const;
		item.changes = [change, change];
		const result = await readContributionAgentInitialContext(conn, item);
		expect(result.catalogue.targets).toEqual([
			{ kind: "metadata", id: entityId, current: { displayName: "Current" } },
		]);
		expect(mocks.state).toHaveBeenCalledTimes(1);
	});
	it.each([null, [], {}, { entryId: 42 }])(
		"rejects corrupt stored alias destinations before granting reference authority: %j",
		async (destination) => {
			mocks.state.mockResolvedValue({ targets: [destination] });
			await expect(
				readContributionAgentTool(conn, item, "record", {
					kind: "target:alias_mapping",
					id,
				}),
			).rejects.toThrow("Invalid contribution alias reference");
		},
	);
	it("follows the owning war of an exact war-side reference", async () => {
		references.set(`war_side:${nameId}`, {
			id: nameId,
			name: "Side",
			ownerId: entityId,
		});
		references.set(`war:${entityId}`, { id: entityId, name: "War" });
		const result = await readContributionAgentTool(conn, item, "record", {
			kind: "war_side",
			id: nameId,
		});
		expect(result.catalogue.references.war).toEqual([
			{ id: entityId, name: "War" },
		]);
	});
	it.each([null, { latitude: 31, longitude: 35 }])(
		"reads a place-identification claim once across both sides of a source change: %j",
		async (fact) => {
			const source = {
				targetKind: "place_identification",
				targetId: personId,
				perekId: null,
				perushId: null,
			};
			mocks.source.mockResolvedValue(fact);
			item.changes = [
				{
					kind: "source_reference",
					targetId: id,
					before: source,
					after: source,
					labels: {},
				},
			];
			await readContributionAgentInitialContext(conn, item);
			expect(mocks.source).toHaveBeenCalledTimes(1);
		},
	);
	it("rejects a missing read kind before evaluating a SQL dispatch", async () => {
		await expect(
			readContributionAgentTool(conn, item, "record", { id }),
		).rejects.toThrow("Missing contribution tool kind");
		expect(mocks.one).not.toHaveBeenCalled();
	});
	it("keeps the finite declared read vocabulary equal to the exact accepted SQL dispatch sets", () => {
		expect(contributionAgentReadDispatchKinds().sort()).toEqual(
			[...CONTRIBUTION_AGENT_READ_KINDS].sort(),
		);
	});
	it.each(["search", "record"])(
		"rejects unsupported source-family %s before any SQL",
		async (name) => {
			await expect(
				readContributionAgentTool(conn, item, name, {
					kind: "source",
					...(name === "search" ? { query: "chapter" } : { id: personId }),
				}),
			).rejects.toThrow("Unsupported contribution reference kind");
			expect(mocks.one).not.toHaveBeenCalled();
			expect(mocks.query).not.toHaveBeenCalled();
		},
	);
	it("keeps the retained issue scope reader bounded and leaves unscoped/PR context alone", async () => {
		expect(await readContributionIssueScopeContext(conn, item)).toBeUndefined();
		item.kind = "issue";
		item.issueId = null;
		expect(await readContributionIssueScopeContext(conn, item)).toBeUndefined();
		item.scope = { kind: "entry" };
		const context = await readContributionIssueScopeContext(conn, item);
		expect(context?.catalogue.targets).toEqual([]);
		expect(context?.catalogue.references.alternative).toEqual([
			{ id: item.id, name: "קבוצת דעות חדשה לפנייה" },
		]);
		expect(mocks.state).not.toHaveBeenCalled();
	});
	it.each(
		CONTRIBUTION_ISSUE_SCOPE_KINDS.filter(
			(kind) =>
				kind !== "entry" &&
				kind !== "article_links" &&
				kind !== "article_mentions" &&
				kind !== "place_profile",
		),
	)(
		"preloads the exact %s scope target without name inference",
		async (kind) => {
			item.kind = "issue";
			item.issueId = null;
			item.scope = { kind, targetId: personId };
			const result = await readContributionAgentInitialContext(conn, item);
			expect(mocks.state).toHaveBeenCalledWith(conn, kind, personId, undefined);
			expect(result.data).toMatchObject({
				item: { scope: item.scope },
				currentRecords: expect.arrayContaining([
					{ kind: `target:${kind}`, id: personId, current: null },
				]),
				scopeTarget: {
					kind,
					id: personId,
					readLocator: {
						tool: "record",
						arguments: { kind: `target:${kind}`, id: personId },
					},
				},
			});
		},
	);
	it("pins the scoped target and its references in fresh context receipts", async () => {
		item.kind = "issue";
		item.issueId = null;
		item.scope = { kind: "metadata", targetId: entityId };
		references.set(`entity:${entityId}`, {
			id: entityId,
			name: "Canonical name",
		});
		mocks.state.mockResolvedValue({ entityId, displayName: "Current" });
		const first = await readContributionAgentInitialContext(conn, item);
		expect(first.catalogue.entities).toEqual([
			{ id: entityId, name: "Canonical name" },
		]);
		expect(first.catalogue.targets).toContainEqual({
			kind: "metadata",
			id: entityId,
			current: { entityId, displayName: "Current" },
		});
		mocks.state.mockResolvedValue({
			entityId,
			displayName: "Changed outside the issue",
		});
		expect(
			(await readContributionAgentInitialContext(conn, item)).hash,
		).not.toBe(first.hash);
		item.scope = { kind: "metadata", targetId: personId };
		mocks.state.mockResolvedValue(null);
		expect(
			(await readContributionAgentInitialContext(conn, item)).hash,
		).not.toBe(first.hash);
	});
	it("does not preload a linked issue's scope while resolving a human PR", async () => {
		issue.scope = { kind: "metadata", targetId: entityId };
		await readContributionAgentInitialContext(conn, item);
		expect(mocks.state).not.toHaveBeenCalled();
	});
	it("locks a prepared PR's issue before deduplicated ordered sibling primary keys without a consistent or range read", async () => {
		const order: unknown[] = [];
		mocks.item.mockImplementation(async (_conn, requestedId, lock) => {
			order.push({ operation: "read", id: requestedId, lock });
			return requestedId === issueId ? issue : { ...item, id: requestedId };
		});
		await lockContributionAgentContext(conn, item, [
			personId,
			id.toUpperCase(),
			id,
		]);
		expect(order).toEqual([
			{ operation: "read", id: issueId, lock: true },
			{ operation: "read", id, lock: true },
			{ operation: "read", id: personId, lock: true },
		]);
		expect(mocks.one).not.toHaveBeenCalled();
		expect(mocks.query).not.toHaveBeenCalled();
	});

	it("locks an issue and all its proposals when completing issue implementation", async () => {
		await lockContributionAgentContext(conn, issue, [id]);
		expect(mocks.item.mock.calls).toEqual([
			[conn, issueId, true],
			[conn, id, true],
		]);
		expect(mocks.query).not.toHaveBeenCalled();
	});

	it("locks an empty issue graph without taking a sibling index gap lock", async () => {
		await lockContributionAgentContext(conn, issue, []);
		expect(mocks.item).toHaveBeenCalledExactlyOnceWith(conn, issueId, true);
		expect(mocks.query).not.toHaveBeenCalled();
	});

	it("locks an unlinked PR alone and rejects a newly linked parent without acquiring it after the PR", async () => {
		item.issueId = null;
		await lockContributionAgentContext(conn, item, []);
		expect(mocks.item).toHaveBeenCalledExactlyOnceWith(conn, id, true);
		expect(mocks.query).not.toHaveBeenCalled();
		const prepared = structuredClone(item);
		item.issueId = issueId;
		await expect(
			lockContributionAgentContext(conn, prepared, []),
		).rejects.toThrow("context changed");
		expect(
			mocks.item.mock.calls.every((call) => call[1] === id && call[2] === true),
		).toBe(true);
		expect(mocks.query).not.toHaveBeenCalled();
	});

	it("locks shared issue scopes in merge order and accepts secondary proposal membership", async () => {
		const secondaryId = "00000000-0000-4000-8000-00000000000a";
		const backup = { ...issue, id: secondaryId };
		item.issueLinks = [
			{ issueId: secondaryId.toUpperCase(), closeOnMerge: false },
		];
		const sibling = {
			...item,
			id: personId,
			issueId: entityId,
			issueLinks: [{ issueId: secondaryId, closeOnMerge: false }],
		};
		mocks.item.mockImplementation(async (_conn, requestedId) =>
			new Map([
				[issueId, issue],
				[secondaryId, backup],
				[id, item],
				[personId, sibling],
			]).get(requestedId),
		);
		await lockContributionAgentContext(conn, item, [personId, id]);
		expect(mocks.item.mock.calls).toEqual([
			[conn, issueId, true],
			[conn, secondaryId, true],
			[conn, id, true],
			[conn, personId, true],
		]);
		expect(mocks.query).not.toHaveBeenCalled();

		mocks.item.mockClear();
		await lockContributionAgentContext(conn, backup, [id]);
		expect(mocks.item.mock.calls).toEqual([
			[conn, secondaryId, true],
			[conn, id, true],
		]);
	});

	it("rejects a new secondary relationship under the PR lock without acquiring issue locks out of order", async () => {
		const prepared = structuredClone(item);
		item.issueLinks = [{ issueId: personId, closeOnMerge: false }];
		await expect(
			lockContributionAgentContext(conn, prepared, [id]),
		).rejects.toThrow("context changed");
		expect(mocks.item.mock.calls).toEqual([
			[conn, issueId, true],
			[conn, id, true],
		]);
	});

	it("rejects a missing or moved PR from the locked issue graph", async () => {
		await expect(
			lockContributionAgentContext(conn, item, [personId]),
		).rejects.toThrow("context changed");
		expect(mocks.item).toHaveBeenCalledExactlyOnceWith(conn, issueId, true);
	});

	it("rejects a sibling that changed ownership without locking its new parent", async () => {
		mocks.item.mockImplementation(async (_conn, requestedId) =>
			requestedId === issueId ? issue : { ...item, issueId: personId },
		);
		await expect(
			lockContributionAgentContext(conn, item, [id]),
		).rejects.toThrow("context changed");
		expect(mocks.item.mock.calls).toEqual([
			[conn, issueId, true],
			[conn, id, true],
		]);
	});

	it("rejects a changed root kind before locking any sibling rows", async () => {
		issue.kind = "pr";
		await expect(
			lockContributionAgentContext(conn, item, [id]),
		).rejects.toThrow("context changed");
		expect(mocks.query).not.toHaveBeenCalled();
	});

	it("does not retry failed graph locks", async () => {
		const failure = new Error("Database lock failed");
		mocks.item.mockRejectedValue(failure);
		await expect(lockContributionAgentContext(conn, item, [id])).rejects.toBe(
			failure,
		);
		expect(mocks.item).toHaveBeenCalledTimes(1);
	});

	it.each(Object.keys(REFERENCE_SELECTS).filter((kind) => kind !== "perek"))(
		"locks the authoritative %s projection directly during final validation",
		async (kind) => {
			const row = { id: personId, name: "Current reference" };
			mocks.one.mockResolvedValue(row);
			const result = await readContributionAgentTool(
				conn,
				item,
				"record",
				{ kind, id: personId },
				true,
			);
			expect(result.data).toMatchObject({ record: row });
			const sql = mocks.one.mock.calls[0][1] as string;
			expect(sql.startsWith(`${REFERENCE_SELECTS[kind]} WHERE `)).toBe(true);
			expect(sql.endsWith("=? FOR UPDATE NOWAIT")).toBe(true);
			expect(sql).not.toContain("SELECT candidate");
			expect(mocks.one.mock.calls[0][2]).toEqual([personId]);
		},
	);

	it("locks a person name, its person and entity with current direct join projections", async () => {
		mocks.one.mockImplementation(async (_conn, sql) => {
			if (
				sql ===
				`${REFERENCE_SELECTS.person_name} WHERE n.id=? FOR UPDATE NOWAIT`
			)
				return { id: nameId, name: "Current name", ownerId: personId };
			if (sql === `${REFERENCE_SELECTS.person} WHERE r.id=? FOR UPDATE NOWAIT`)
				return { id: personId, name: "Current person", ownerId: entityId };
			if (sql === `${REFERENCE_SELECTS.entity} WHERE id=? FOR UPDATE NOWAIT`)
				return { id: entityId, name: "Current entity" };
			throw new Error(`Unexpected SQL: ${sql}`);
		});
		const result = await readContributionAgentTool(
			conn,
			item,
			"record",
			{ kind: "person_name", id: nameId },
			true,
		);
		expect(result.catalogue.people).toEqual([
			{ id: personId, name: "Current person" },
		]);
		expect(result.catalogue.entities).toEqual([
			{ id: entityId, name: "Current entity" },
		]);
		expect(mocks.one).toHaveBeenCalledTimes(3);
	});

	it("locks the physical perek label dependencies without the view's unrelated date joins", async () => {
		mocks.one.mockResolvedValue({
			id: 929,
			seferName: "דברי הימים",
			additionalLetter: "ב",
			perekInContext: 36,
			pasukCount: 23,
		});
		await readContributionAgentTool(
			conn,
			item,
			"record",
			{ kind: "perek", id: 929 },
			true,
		);
		const sql = mocks.one.mock.calls[0][1] as string;
		expect(sql).toContain("FROM tanah_perek p JOIN tanah_sefer s");
		expect(sql).toContain("LEFT JOIN tanah_additional a");
		expect(sql).toContain(
			"CASE WHEN a.id IS NOT NULL THEN p.id-a.perek_from+1 ELSE p.id-s.perek_id_from+1 END",
		);
		expect(sql.endsWith("WHERE p.id=? FOR UPDATE NOWAIT")).toBe(true);
		expect(sql).not.toContain("tanah_perek_view");
		expect(sql).not.toContain("tanah_perek_date");
	});

	it("pages canonical Hebrew chapter results and records the exact same current identities as record reads", async () => {
		const rows = [1, 2, 11].map((chapter) => ({
			id: chapter,
			seferName: "בראשית",
			additionalLetter: null,
			perekInContext: chapter,
			pasukCount: 31,
			name: `בראשית ${chapter}`,
		}));
		for (const row of rows) references.set(`perek:${row.id}`, row);
		mocks.query.mockResolvedValue(rows);
		const first = await readContributionAgentTool(conn, item, "search", {
			kind: "perek",
			query: "בראשית",
			limit: 2,
		});
		expect(first.data).toMatchObject({
			items: [
				{ id: 1, name: "בראשית א" },
				{ id: 11, name: "בראשית יא" },
			],
			total: 3,
			nextCursor: 2,
		});
		const last = await readContributionAgentTool(conn, item, "search", {
			kind: "perek",
			query: "בראשית",
			limit: 2,
			cursor: 2,
		});
		expect(last.data).toMatchObject({
			items: [{ id: 2, name: "בראשית ב" }],
			total: 3,
			nextCursor: null,
		});
		const exact = await readContributionAgentTool(conn, item, "search", {
			kind: "perek",
			query: "בראשית א",
		});
		const record = await readContributionAgentTool(conn, item, "record", {
			kind: "perek",
			id: 1,
		});
		expect(exact.data).toMatchObject({
			items: [{ id: 1, name: "בראשית א" }],
			total: 1,
			nextCursor: null,
		});
		expect((exact.data as { records: unknown[] }).records).toEqual(
			(record.data as { records: unknown[] }).records,
		);
		expect((exact.data as { records: unknown[] }).records).toContainEqual({
			kind: "perek_coordinates",
			id: 1,
			current: {
				seferName: "בראשית",
				additionalLetter: null,
				perekInContext: 1,
				pasukCount: 31,
			},
		});
		expect(
			mocks.query.mock.calls.every(
				([, sql]) => sql === `${CONTRIBUTION_PEREK_SELECT} ORDER BY p.id`,
			),
		).toBe(true);
		const empty = await readContributionAgentTool(conn, item, "search", {
			kind: "perek",
			query: "בראשית אא",
		});
		expect(empty.data).toMatchObject({
			items: [],
			total: 0,
			nextCursor: null,
			records: [],
		});
	});

	it("locks a place identification directly rather than a derived union or view", async () => {
		mocks.one.mockResolvedValue({
			id: personId,
			name: "Current identification",
		});
		await readContributionAgentTool(
			conn,
			item,
			"record",
			{ kind: "place_identification", id: personId },
			true,
		);
		expect(mocks.one).toHaveBeenCalledWith(
			conn,
			expect.stringContaining("WHERE i.id=? FOR UPDATE NOWAIT"),
			[personId],
		);
	});

	it("uses the actually locked reference projection when a search snapshot contains an older label", async () => {
		mocks.one.mockImplementation(async (_conn, sql) =>
			sql.startsWith("SELECT COUNT(*)")
				? { total: 1 }
				: { id: entityId, name: "Locked current name" },
		);
		mocks.query.mockResolvedValue([
			{ id: entityId, name: "Old consistent snapshot" },
		]);
		const result = await readContributionAgentTool(
			conn,
			item,
			"search",
			{ kind: "entity", query: "name" },
			true,
		);
		expect(result.data).toMatchObject({
			items: [{ id: entityId, name: "Locked current name" }],
			records: [{ kind: "entity", current: { name: "Locked current name" } }],
		});
		expect(JSON.stringify(result)).not.toContain("Old consistent snapshot");
	});

	it("does not authorize a search record that disappears before its current lock read", async () => {
		mocks.one.mockImplementation(async (_conn, sql) =>
			sql.startsWith("SELECT COUNT(*)") ? { total: 1 } : null,
		);
		mocks.query.mockResolvedValue([{ id: entityId, name: "Deleted record" }]);
		const result = await readContributionAgentTool(
			conn,
			item,
			"search",
			{ kind: "entity", query: "" },
			true,
		);
		expect(result.data).toMatchObject({
			items: [],
			records: [{ kind: "entity", id: entityId, current: null }],
		});
		expect(result.catalogue.entities).toEqual([]);
	});

	it("fails closed on a busy reference without falling back to an unlocked read or retrying", async () => {
		const busy = Object.assign(new Error("Reference is locked"), {
			code: "ER_LOCK_NOWAIT",
		});
		mocks.one.mockRejectedValue(busy);
		await expect(
			readContributionAgentTool(
				conn,
				item,
				"record",
				{ kind: "entity", id: entityId },
				true,
			),
		).rejects.toBe(busy);
		expect(mocks.one).toHaveBeenCalledExactlyOnceWith(
			conn,
			`${REFERENCE_SELECTS.entity} WHERE id=? FOR UPDATE NOWAIT`,
			[entityId],
		);
	});

	it("pins an alternative group's existence with one exact member key instead of locking the group range", async () => {
		mocks.one
			.mockResolvedValueOnce({ id: personId })
			.mockResolvedValueOnce({ id });
		const result = await readContributionAgentTool(
			conn,
			item,
			"record",
			{ kind: "alternative", id },
			true,
		);
		expect(result.catalogue.references.alternative).toEqual([
			{ id, name: "קבוצת דעות חלופיות" },
		]);
		expect(mocks.one.mock.calls.map((call) => [call[1], call[2]])).toEqual([
			[
				"SELECT id FROM tanahpedia_person_parent_child WHERE alt_group_id=? ORDER BY id LIMIT 1",
				[id],
			],
			[
				"SELECT alt_group_id AS id FROM tanahpedia_person_parent_child WHERE id=? AND alt_group_id=? FOR UPDATE NOWAIT",
				[personId, id],
			],
		]);
	});

	it("preserves the actual stored alternative ID when request casing differs", async () => {
		const groupId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
		mocks.one.mockResolvedValueOnce({
			id: groupId,
			name: "קבוצת דעות חלופיות",
		});
		const initial = await readContributionAgentTool(conn, item, "record", {
			kind: "alternative",
			id: groupId.toUpperCase(),
		});
		mocks.one
			.mockResolvedValueOnce({ id: personId })
			.mockResolvedValueOnce({ id: groupId });
		const final = await readContributionAgentTool(
			conn,
			item,
			"record",
			{ kind: "alternative", id: groupId.toUpperCase() },
			true,
		);
		expect(final).toEqual(initial);
		expect(final.catalogue.references.alternative).toEqual([
			{ id: groupId, name: "קבוצת דעות חלופיות" },
		]);
	});

	it("rejects a moved alternative witness instead of using its old snapshot or searching for an unlocked replacement", async () => {
		mocks.one
			.mockResolvedValueOnce({ id: personId })
			.mockResolvedValueOnce(null);
		const result = await readContributionAgentTool(
			conn,
			item,
			"record",
			{ kind: "alternative", id },
			true,
		);
		expect(result.data).toMatchObject({ record: null });
		expect(result.catalogue.references.alternative).toBeUndefined();
		expect(mocks.one).toHaveBeenCalledTimes(2);
	});

	it("does not invent absent alternative groups or take an empty locking range", async () => {
		mocks.one.mockResolvedValue(null);
		const result = await readContributionAgentTool(
			conn,
			item,
			"record",
			{ kind: "alternative", id },
			true,
		);
		expect(result.data).toMatchObject({ record: null });
		expect(result.catalogue.references.alternative).toBeUndefined();
		expect(mocks.one.mock.calls.length).toBeGreaterThan(2);
		expect(
			mocks.one.mock.calls.every((call) => !call[1].includes("FOR UPDATE")),
		).toBe(true);
	});

	it("keeps the current issue's virtual alternative group independent of physical members", async () => {
		const result = await readContributionAgentTool(
			conn,
			item,
			"record",
			{ kind: "alternative", id: issueId },
			true,
		);
		expect(result.catalogue.references.alternative).toEqual([
			{ id: issueId, name: "קבוצת דעות חדשה לפנייה" },
		]);
		expect(mocks.one).not.toHaveBeenCalled();
	});

	it("propagates final reference mode through initial exact proposal context without changing its fingerprint", async () => {
		item.changes = [
			{
				kind: "metadata",
				targetId: entityId,
				before: { displayName: "Stable" },
				after: { displayName: "Edited" },
				labels: {},
			},
		];
		mocks.state.mockResolvedValue({ displayName: "Stable" });
		references.set(`entity:${entityId}`, { id: entityId, name: "Stable" });
		const initial = await readContributionAgentInitialContext(conn, item);
		mocks.one.mockResolvedValue({ id: entityId, name: "Stable" });
		const final = await readContributionAgentInitialContext(conn, item, true);
		expect(final.hash).toBe(initial.hash);
		expect(final.data).toEqual(initial.data);
		expect(mocks.one).toHaveBeenLastCalledWith(
			conn,
			`${REFERENCE_SELECTS.entity} WHERE id=? FOR UPDATE NOWAIT`,
			[entityId],
		);
	});
	it("pages all discussion events, including reviews and authors, beyond the old last-20 window", async () => {
		item.events = Array.from({ length: 71 }, (_, index) =>
			event(index, index % 2 ? "changes_requested" : "comment"),
		).reverse();
		const first = await readContributionAgentTool(conn, item, "discussion", {
			source: "item",
			limit: 50,
		});
		const last = await readContributionAgentTool(conn, item, "discussion", {
			source: "item",
			cursor: 50,
			limit: 50,
		});
		expect(first.data).toEqual({
			items: [...item.events].reverse().slice(0, 50),
			total: 71,
			nextCursor: 50,
		});
		expect(last.data).toEqual({
			items: [...item.events].reverse().slice(50),
			total: 71,
			nextCursor: null,
		});
	});

	it("rereads the linked issue and returns complete event data on every tool call", async () => {
		issue.events = [event(0)];
		await readContributionAgentTool(conn, item, "discussion", {
			source: "issue",
		});
		issue.events.push({ ...event(1, "approved"), body: "A fresh review" });
		const fresh = await readContributionAgentTool(conn, item, "discussion", {
			source: "issue",
		});
		expect(fresh.data).toMatchObject({
			total: 2,
			items: [event(0), { body: "A fresh review", actor }],
		});
		expect(mocks.item.mock.calls.map((call) => call[1])).toEqual([
			id,
			issueId,
			id,
			issueId,
		]);
	});

	it("indexes every linked issue, exposes the full scoped report, and preserves ordinary discussion reads", async () => {
		const secondaryId = "00000000-0000-4000-8000-00000000000a";
		item.issueLinks = [{ issueId: secondaryId, closeOnMerge: false }];
		issue.events = [event(0)];
		const secondary: Contribution = {
			...issue,
			id: secondaryId,
			number: 3,
			title: "Secondary issue",
			description: `Opening report: ${"x".repeat(600)}`,
			evidence: [
				{
					citation: "Article 42",
					quote: "River",
					url: "https://example.com/article",
					note: "Exact occurrence",
					articleSource: {
						articleId: "42",
						contentHash: "a".repeat(32),
						spanStart: 20,
						spanEnd: 25,
					},
				},
			],
			scope: { kind: "article_mentions", targetId: "42" },
			events: [{ ...event(1, "created"), body: "" }, event(2)],
		};
		mocks.item.mockImplementation(async (_conn, requestedId) =>
			new Map([
				[id, item],
				[issueId, issue],
				[secondaryId, secondary],
			]).get(requestedId),
		);

		const initial = await readContributionAgentInitialContext(conn, item);
		expect(initial.data).toMatchObject({
			issue: { id: issueId },
			linkedIssues: [
				{ id: issueId, eventCount: 1 },
				{
					id: secondaryId,
					title: secondary.title,
					eventCount: 2,
					evidenceCount: 1,
					descriptionPreview: secondary.description.slice(0, 500),
					readLocator: {
						tool: "discussion",
						arguments: { source: "issue", issueId: secondaryId },
					},
				},
			],
		});
		expect(
			(
				await readContributionAgentTool(conn, item, "discussion", {
					source: "issue",
				})
			).data,
		).toEqual({ items: issue.events, total: 1, nextCursor: null });
		expect(
			(
				await readContributionAgentTool(conn, item, "discussion", {
					source: "issue",
					issueId: secondaryId.toUpperCase(),
					limit: 1,
				})
			).data,
		).toEqual({
			items: [secondary.events[0]],
			total: 2,
			nextCursor: 1,
			issueReport: {
				id: secondary.id,
				title: secondary.title,
				description: secondary.description,
				evidence: secondary.evidence,
				scope: secondary.scope,
			},
		});
		expect(
			(
				await readContributionAgentTool(conn, item, "discussion", {
					source: "issue",
					issueId: secondaryId,
					cursor: 1,
					limit: 1,
				})
			).data,
		).toEqual({ items: [secondary.events[1]], total: 2, nextCursor: null });
		secondary.events.push({ ...event(3), body: "New secondary context" });
		expect(
			(await readContributionAgentInitialContext(conn, item)).hash,
		).not.toBe(initial.hash);
		const ownIssue = await readContributionAgentTool(
			conn,
			secondary,
			"discussion",
			{
				source: "issue",
				issueId: secondaryId,
			},
		);
		expect(ownIssue.data).toMatchObject({ items: secondary.events });
	});

	it("previews only the first four secondary reports and preserves full locators for the rest", async () => {
		const secondaryIssues = Array.from({ length: 6 }, (_, index) => ({
			...issue,
			id: `00000000-0000-4000-8000-00000000001${index}`,
			title: `Linked issue ${index + 1}`,
			description: `Report ${index + 1} ${"x".repeat(550)}`,
		}));
		item.issueLinks = secondaryIssues.map(({ id: issueId }) => ({
			issueId,
			closeOnMerge: false,
		}));
		const issues = new Map(
			[item, issue, ...secondaryIssues].map((item) => [item.id, item]),
		);
		mocks.item.mockImplementation(async (_conn, requestedId) =>
			issues.get(requestedId),
		);

		const initial = await readContributionAgentInitialContext(conn, item);
		expect(initial.data).toMatchObject({
			issue: { id: issueId, description: issue.description },
			linkedIssues: [
				{ id: issueId },
				...secondaryIssues.map((issue) => ({
					id: issue.id,
					readLocator: {
						tool: "discussion",
						arguments: { source: "issue", issueId: issue.id },
					},
				})),
			],
		});
		const { linkedIssues } = initial.data as {
			linkedIssues: Array<{ descriptionPreview?: string }>;
		};
		expect(
			linkedIssues.flatMap(({ descriptionPreview }) =>
				descriptionPreview ? [descriptionPreview] : [],
			),
		).toEqual(
			secondaryIssues
				.slice(0, 4)
				.map(({ description }) => description.slice(0, 500)),
		);
		const lastIssue = secondaryIssues[5];
		const exact = await readContributionAgentTool(conn, item, "discussion", {
			source: "issue",
			issueId: lastIssue.id,
		});
		expect(exact.data).toMatchObject({
			issueReport: {
				id: lastIssue.id,
				description: lastIssue.description,
				evidence: lastIssue.evidence,
			},
		});
	});

	it("limits explicit discussion IDs to the current linked issue set", async () => {
		await expect(
			readContributionAgentTool(conn, item, "discussion", {
				source: "issue",
				issueId: personId,
			}),
		).rejects.toBeInstanceOf(ContributionAgentToolInputError);
		expect(mocks.item).toHaveBeenCalledExactlyOnceWith(conn, id);
		await expect(
			readContributionAgentTool(conn, item, "discussion", {
				source: "item",
				issueId,
			}),
		).rejects.toBeInstanceOf(ContributionAgentToolInputError);
		issue.kind = "pr";
		await expect(
			readContributionAgentTool(conn, item, "discussion", {
				source: "issue",
				issueId,
			}),
		).rejects.toThrow("Linked context item is not an issue");
	});

	it("pages every historical revision in stable order without a UI history cap", async () => {
		item.revisionHistory = Array.from({ length: 73 }, (_, index) =>
			snapshot(index),
		).reverse();
		const result = await readContributionAgentTool(conn, item, "history", {
			cursor: 50,
			limit: 50,
		});
		expect(result.data).toEqual({
			items: Array.from({ length: 23 }, (_, index) => snapshot(index + 50)),
			total: 73,
			nextCursor: null,
		});
	});

	it("returns an explicit empty page when a PR has no linked issue", async () => {
		item.issueId = null;
		expect(
			(await readContributionAgentInitialContext(conn, item)).data,
		).toMatchObject({ issue: null, linkedIssues: [] });
		expect(
			(
				await readContributionAgentTool(conn, item, "discussion", {
					source: "issue",
					cursor: 90,
				})
			).data,
		).toEqual({ items: [], total: 0, nextCursor: null });
	});

	it("indexes existing linked PRs and pages their full proposals beyond the UI's 100-item cap", async () => {
		const related = relatedFixture(131);
		const initial = await readContributionAgentInitialContext(conn, item);
		expect(initial.relatedIds).toEqual(related.map((proposal) => proposal.id));
		expect(initial.relatedIds).toHaveLength(131);
		expect(initial.data).not.toHaveProperty("relatedIds");
		expect(initial.data).toMatchObject({
			related: { total: 131, nextCursor: 10 },
		});
		const index = (initial.data as { related: { items: unknown[] } }).related
			.items;
		expect(index).toHaveLength(10);
		expect(index[0]).toMatchObject({
			id: related[0].id,
			state: "open",
			eventCount: 1,
		});
		const result = await readContributionAgentTool(conn, item, "related", {
			cursor: 100,
			limit: 25,
		});
		expect(result.data).toMatchObject({ total: 131, nextCursor: 125 });
		const items = (result.data as { items: unknown[] }).items;
		expect(items).toHaveLength(25);
		expect(items[0]).toMatchObject({
			id: related[100].id,
			title: related[100].title,
			state: related[100].state,
			changes: related[100].changes,
			evidence: related[100].evidence,
			eventCount: 1,
		});
		expect(mocks.query).toHaveBeenLastCalledWith(
			conn,
			"SELECT id FROM tanahpedia_contribution WHERE kind='pr' AND (issue_id IN (?) OR id IN (SELECT pr_id FROM tanahpedia_contribution_issue_link WHERE issue_id IN (?))) ORDER BY number,id LIMIT 25 OFFSET 100",
			[id, id],
		);
		const last = await readContributionAgentTool(conn, item, "related", {
			cursor: 125,
			limit: 25,
		});
		expect(last.data).toMatchObject({ total: 131, nextCursor: null });
	});

	it("provides every linked PR discussion event and history snapshot through exact relation-checked pages", async () => {
		const [proposal] = relatedFixture(1);
		proposal.events = Array.from({ length: 70 }, (_, index) =>
			event(index, "changes_requested"),
		).reverse();
		proposal.revisionHistory = Array.from({ length: 70 }, (_, index) =>
			snapshot(index),
		).reverse();
		const discussion = await readContributionAgentTool(conn, item, "related", {
			id: proposal.id,
			section: "discussion",
			cursor: 50,
			limit: 50,
		});
		const history = await readContributionAgentTool(conn, item, "related", {
			id: proposal.id,
			section: "history",
			cursor: 50,
			limit: 50,
		});
		expect(discussion.data).toEqual({
			total: 70,
			nextCursor: null,
			items: [...proposal.events].reverse().slice(50),
		});
		expect(history.data).toEqual({
			total: 70,
			nextCursor: null,
			items: [...proposal.revisionHistory].reverse().slice(50),
		});
		proposal.events.push(event(71));
		expect(
			(
				await readContributionAgentTool(conn, item, "related", {
					id: proposal.id,
					section: "discussion",
					cursor: 70,
				})
			).data,
		).toMatchObject({ total: 71, items: [event(71)] });
	});

	it("rejects exact discussion and history reads once a proposal is not related to the current issue", async () => {
		const [proposal] = relatedFixture(1);
		proposal.issueId = issueId;
		await expect(
			readContributionAgentTool(conn, item, "related", {
				id: proposal.id,
				section: "discussion",
			}),
		).rejects.toThrow("not linked");
		proposal.issueId = id;
		proposal.kind = "issue";
		await expect(
			readContributionAgentTool(conn, item, "related", {
				id: proposal.id,
				section: "history",
			}),
		).rejects.toThrow("not linked");
		await expect(
			readContributionAgentInitialContext(conn, item),
		).rejects.toThrow("no longer belongs");
	});

	it("pins all linked PR semantics and comments beyond the small initial index", async () => {
		const related = relatedFixture(131);
		const first = await readContributionAgentInitialContext(conn, item);
		related[130].version++;
		related[130].updatedAt = "New lease timestamp";
		expect((await readContributionAgentInitialContext(conn, item)).hash).toBe(
			first.hash,
		);
		related[130].events[0].body = "A new human concern on the last related PR";
		const changed = await readContributionAgentInitialContext(conn, item);
		expect(changed.hash).not.toBe(first.hash);
		related[130].state = "closed";
		expect(
			(await readContributionAgentInitialContext(conn, item)).hash,
		).not.toBe(changed.hash);
	});

	it("shares related proposal access with the linked issue when the current item is a PR", async () => {
		const [proposal] = relatedFixture(1);
		const parentIssueId = item.id;
		item = {
			...structuredClone(item),
			id: issueId,
			kind: "pr",
			issueId: parentIssueId,
		};
		mocks.item.mockImplementation(async (_conn, requestedId) =>
			structuredClone(proposals.get(requestedId) ?? item),
		);
		const result = await readContributionAgentTool(conn, item, "related", {
			id: proposal.id,
			section: "discussion",
		});
		expect(result.data).toMatchObject({
			total: 1,
			items: [proposal.events[0]],
		});
	});

	it("returns a complete empty related page when a PR has no linked issue", async () => {
		item.issueId = null;
		expect(
			(await readContributionAgentTool(conn, item, "related", {})).data,
		).toEqual({ items: [], total: 0, nextCursor: null });
		await expect(
			readContributionAgentTool(conn, item, "related", {
				id,
				section: "discussion",
			}),
		).rejects.toThrow("not linked");
	});

	it("returns recoverable input errors for an issue or an ordinary related PR", async () => {
		const [ordinary] = relatedFixture(1);
		for (const args of [{}, { id: item.id }, { id: ordinary.id }])
			await expect(
				readContributionAgentTool(conn, item, "place_profile_words", args),
			).rejects.toBeInstanceOf(ContributionAgentToolInputError);
	});

	it("keeps a corrupt word list in a related place PR fatal", async () => {
		const [proposal] = relatedFixture(1);
		proposal.changes = [
			{
				kind: "place_profile",
				targetId: entityId,
				before: null,
				after: null,
				labels: {},
			},
		];
		await expect(
			readContributionAgentTool(conn, item, "place_profile_words", {
				id: proposal.id,
			}),
		).rejects.toThrow("The place profile has no readable occurrences");
	});

	it("identifies held related proposals without exposing rejected values", async () => {
		const [proposal] = relatedFixture(1);
		proposal.changes = [];
		proposal.reviewDraft = {
			changes: [
				{
					kind: "place_profile",
					targetId: entityId,
					before: null,
					after: { entry: { title: "Rejected title" } },
					labels: { place: "Egypt" },
				},
			],
			replacements: [
				{ kind: "place_profile", targetId: entityId, property: "entry.title" },
			],
		};
		const { data } = await readContributionAgentTool(conn, item, "related", {});
		expect(data).toMatchObject({
			items: [
				{
					id: proposal.id,
					awaitingRequiredReplacements: true,
					changes: [
						{ kind: "place_profile", targetId: entityId, place: "Egypt" },
					],
				},
			],
		});
		expect(JSON.stringify(data)).not.toContain("Rejected title");
	});

	it("follows the occurrence locator from an issue to its specific related place PR", async () => {
		const [proposal] = relatedFixture(1);
		const first = {
			perekId: 51,
			pasukNumber: 1,
			segmentStart: 5,
			segmentEnd: 5,
			text: "מִצְרָיְמָה",
		};
		const other = { ...first, pasukNumber: 7 };
		proposal.changes = [
			{
				kind: "place_profile",
				targetId: entityId,
				before: null,
				after: {
					entry: null,
					identification: null,
					occurrences: [first, other],
				},
				labels: {},
			},
		];
		const related = await readContributionAgentTool(conn, item, "related", {});
		const readLocator = {
			tool: "place_profile_words",
			arguments: { id: proposal.id, cursor: 0, limit: 25 },
		};
		expect(related.data).toMatchObject({
			items: [
				{
					id: proposal.id,
					changes: [{ occurrenceCount: 2, occurrenceReadLocator: readLocator }],
				},
			],
		});
		const { data } = await readContributionAgentTool(
			conn,
			item,
			readLocator.tool,
			{
				...readLocator.arguments,
				limit: 1,
			},
		);
		expect(data).toEqual({
			proposalId: proposal.id,
			items: [first],
			total: 2,
			nextCursor: 1,
		});
	});

	it("reads word spans from a sibling PR on the same issue and denies another issue's PR", async () => {
		const [assigned, sibling] = relatedFixture(2);
		const own = {
			perekId: 51,
			pasukNumber: 1,
			segmentStart: 5,
			segmentEnd: 5,
			text: "מִצְרָיְמָה",
		};
		const other = { ...own, perekId: 64, pasukNumber: 2, text: "פִּי הַחִירֹת" };
		for (const [proposal, word] of [
			[assigned, own],
			[sibling, other],
		] as const)
			proposal.changes = [
				{
					kind: "place_profile",
					targetId: entityId,
					before: null,
					after: { entry: null, identification: null, occurrences: [word] },
					labels: {},
				},
			];
		expect(
			(
				await readContributionAgentTool(conn, assigned, "place_profile_words", {
					id: sibling.id,
				})
			).data,
		).toEqual({
			proposalId: sibling.id,
			items: [other],
			total: 1,
			nextCursor: null,
		});
		sibling.issueId = issueId;
		await expect(
			readContributionAgentTool(conn, assigned, "place_profile_words", {
				id: sibling.id,
			}),
		).rejects.toThrow("not linked");
		assigned.issueId = null;
		for (const args of [{}, { id: assigned.id }])
			expect(
				(
					await readContributionAgentTool(
						conn,
						assigned,
						"place_profile_words",
						args,
					)
				).data,
			).toEqual({
				proposalId: assigned.id,
				items: [own],
				total: 1,
				nextCursor: null,
			});
	});

	it("searches SQL beyond the old 4000-record catalogue and binds escaped text", async () => {
		const row = { id: entityId, name: "Far beyond the UI cap" };
		references.set(`entity:${entityId}`, row);
		const one = mocks.one.getMockImplementation();
		mocks.one.mockImplementation(async (...args) =>
			args[1].startsWith("SELECT COUNT(*)") ? { total: 4031 } : one?.(...args),
		);
		mocks.query.mockResolvedValue([row]);
		const result = await readContributionAgentTool(conn, item, "search", {
			kind: "entity",
			query: "50%_='",
			cursor: 4000,
			limit: 1,
		});
		expect(result.data).toMatchObject({
			items: [row],
			total: 4031,
			nextCursor: 4001,
		});
		expect(result.catalogue.entities).toEqual([row]);
		expect(mocks.query).toHaveBeenCalledWith(
			conn,
			expect.stringContaining(
				"ORDER BY candidate.name,candidate.id LIMIT 1 OFFSET 4000",
			),
			["%50=%=_=='%", "%50=%=_=='%"],
		);
		expect(mocks.query.mock.calls[0][1]).not.toContain("50%");
	});

	it("distinguishes place references from place identification targets", async () => {
		references.set(`place:${personId}`, {
			id: personId,
			name: "A place",
			ownerId: entityId,
		});
		references.set(`entity:${entityId}`, {
			id: entityId,
			name: "Place entity",
		});
		mocks.state.mockResolvedValue({
			placeId: personId,
			modernName: "Modern name",
			latitude: null,
			longitude: null,
			altGroupId: null,
		});
		const reference = await readContributionAgentTool(conn, item, "record", {
			kind: "place",
			id: personId,
		});
		const target = await readContributionAgentTool(conn, item, "record", {
			kind: "target:place",
			id,
		});
		expect(reference.catalogue.targets).toEqual([]);
		expect(reference.catalogue.places).toEqual([
			{ id: personId, name: "A place" },
		]);
		expect(target.catalogue.targets).toEqual([
			{
				kind: "place",
				id,
				current: {
					placeId: personId,
					modernName: "Modern name",
					latitude: null,
					longitude: null,
					altGroupId: null,
				},
			},
		]);
		expect(target.catalogue.entities).toEqual([
			{ id: entityId, name: "Place entity" },
		]);
	});

	it("searches structured targets using fixed schema labels and reads their authoritative state", async () => {
		const one = mocks.one.getMockImplementation();
		mocks.one.mockImplementation(async (...args) =>
			args[1].startsWith("SELECT COUNT(*)") ? { total: 1 } : one?.(...args),
		);
		mocks.query.mockResolvedValue([{ id: nameId, name: "Person / nickname" }]);
		mocks.state.mockResolvedValue({
			personId,
			name: "Nickname",
			nameType: "NICKNAME",
			altGroupId: null,
		});
		const result = await readContributionAgentTool(conn, item, "search", {
			kind: "target:person_name",
			query: "nickname",
			limit: 50,
		});
		expect(result.data).toMatchObject({
			items: [
				{ id: nameId, kind: "person_name", current: { name: "Nickname" } },
			],
			total: 1,
			nextCursor: null,
		});
		expect(mocks.state).toHaveBeenCalledWith(
			conn,
			"person_name",
			nameId,
			undefined,
		);
		expect(mocks.query.mock.calls[0][1]).toContain(
			"FROM tanahpedia_person_name r WHERE name_type_id IN",
		);
		expect(mocks.query.mock.calls[0][1]).toContain(
			"FROM tanahpedia_lookup_name_type WHERE id=r.name_type_id",
		);
	});

	it("ends an empty SQL page even if records disappear after its count", async () => {
		mocks.one.mockResolvedValue({ total: 4001 });
		expect(
			(
				await readContributionAgentTool(conn, item, "search", {
					kind: "entity",
					query: "",
					cursor: 4000,
				})
			).data,
		).toMatchObject({ items: [], total: 4001, nextCursor: null });
	});

	it("loads alias destinations and direct source root references exactly", async () => {
		references.set(`entry:${entityId}`, {
			id: entityId,
			name: "Exact destination",
		});
		mocks.state.mockResolvedValue({
			name: "Alias",
			targets: [{ entryId: entityId, label: "Meaning" }],
		});
		const alias = await readContributionAgentTool(conn, item, "record", {
			kind: "target:alias_mapping",
			id,
		});
		expect(alias.catalogue.references.entry).toEqual([
			{ id: entityId, name: "Exact destination" },
		]);
		references.set(`person:${personId}`, {
			id: personId,
			name: "Direct source person",
		});
		mocks.state.mockResolvedValue({
			targetKind: "person",
			targetId: personId,
			perekId: null,
			perushId: null,
		});
		const source = await readContributionAgentTool(conn, item, "record", {
			kind: "target:source_reference",
			id,
		});
		expect(source.catalogue.people).toEqual([
			{ id: personId, name: "Direct source person" },
		]);
		expect(mocks.source).not.toHaveBeenCalled();
	});

	it("loads exact existing PR targets and referenced owners outside all UI catalogues", async () => {
		item.changes = [
			{
				kind: "parent_child",
				targetId: id,
				before: { parentId: personId, childId: personId },
				after: {
					parentId: personId,
					childId: personId,
					sourceCitation: "בראשית א א",
				},
				labels: {},
			},
		];
		mocks.state.mockResolvedValue({
			parentId: personId,
			childId: personId,
			sourceCitation: "Old",
		});
		references.set(`person:${personId}`, {
			id: personId,
			name: "Exact person",
			ownerId: entityId,
		});
		references.set(`entity:${entityId}`, {
			id: entityId,
			name: "Exact entity",
		});
		const result = await readContributionAgentInitialContext(conn, item);
		expect(result.catalogue.targets).toMatchObject([
			{ id, kind: "parent_child", current: { sourceCitation: "Old" } },
		]);
		expect(result.catalogue.people).toEqual([
			{ id: personId, name: "Exact person" },
		]);
		expect(result.catalogue.entities).toEqual([
			{ id: entityId, name: "Exact entity" },
		]);
		expect(result.catalogue.references.alternative).toEqual([
			{ id: issueId, name: "קבוצת דעות חדשה לפנייה" },
		]);
		expect(mocks.query).toHaveBeenCalledExactlyOnceWith(
			conn,
			"SELECT id FROM tanahpedia_contribution WHERE kind='pr' AND (issue_id IN (?) OR id IN (SELECT pr_id FROM tanahpedia_contribution_issue_link WHERE issue_id IN (?))) ORDER BY number,id",
			[issueId, issueId],
		);
	});

	it("retains an existing proposal's creation ID while exact missing reads authorize nothing", async () => {
		item.changes = [
			{
				kind: "parent_child",
				targetId: id,
				before: null,
				after: { parentId: personId, childId: personId },
				labels: {},
			},
		];
		const initial = await readContributionAgentInitialContext(conn, item);
		const exact = await readContributionAgentTool(conn, item, "record", {
			kind: "target:parent_child",
			id,
		});
		expect(initial.catalogue.targets).toEqual([{ id, kind: "parent_child" }]);
		expect(initial.data).toMatchObject({
			currentRecords: expect.arrayContaining([
				{ kind: "target:parent_child", id, current: null },
			]),
		});
		expect(exact.catalogue.targets).toEqual([]);
	});

	it("loads source fact context and its referenced name, person, entity and numeric scripture", async () => {
		mocks.state.mockResolvedValue({
			targetKind: "person_name",
			targetId: nameId,
			perekId: 929,
			perushId: null,
		});
		mocks.source.mockResolvedValue({ personId, name: "Source name" });
		references.set(`person:${personId}`, {
			id: personId,
			name: "Person",
			ownerId: entityId,
		});
		references.set(`entity:${entityId}`, { id: entityId, name: "Entity" });
		references.set("perek:929", {
			id: 929,
			name: "דברי הימים ב לו",
			seferName: "דברי הימים",
			additionalLetter: "ב",
			perekInContext: 36,
			pasukCount: 23,
		});
		const result = await readContributionAgentTool(conn, item, "record", {
			kind: "target:source_reference",
			id,
		});
		expect(mocks.source).toHaveBeenCalledWith(conn, "person_name", nameId);
		expect(result.catalogue.targets).toMatchObject([
			{ kind: "source_reference" },
			{ kind: "person_name", id: nameId },
		]);
		expect(result.catalogue.references.perek).toEqual([
			{ id: 929, name: "דברי הימים ב לו" },
		]);
		expect(result.catalogue.people).toEqual([{ id: personId, name: "Person" }]);
	});

	it.each(["place_identification", "person_name"])(
		"authorizes source attachments from an exact %s reference without granting edits",
		async (kind) => {
			const row = { id: nameId, name: "Source fact reference" };
			if (kind === "person_name") references.set(`${kind}:${nameId}`, row);
			else mocks.one.mockResolvedValue(row);
			const result = await readContributionAgentTool(conn, item, "record", {
				kind,
				id: nameId,
			});
			const { assertGeneratedReferences, contributionOutputSchema } =
				await import("~/server/tanahpedia/contribution-llm.server");
			const source = {
				targetKind: kind,
				targetId: nameId,
				sourceType: "other" as const,
				sourceText: "Authoritative source",
				perekId: null,
				pasukNumber: null,
				perushId: null,
			};
			const change: ChangeInput = { kind: "source_reference", after: source };
			expect(() =>
				assertGeneratedReferences([change], result.catalogue),
			).not.toThrow();
			expect(() =>
				assertGeneratedReferences(
					[{ ...change, after: { ...source, targetId: personId } }],
					result.catalogue,
				),
			).toThrow("source target");
			expect(result.catalogue.targets).toEqual([]);
			expect(
				contributionOutputSchema(result.catalogue, 1).properties.pullRequests
					.items.properties.changes.items.oneOf,
			).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						properties: expect.objectContaining({
							kind: { const: "source_reference" },
							after: expect.objectContaining({
								properties: expect.objectContaining({
									targetKind: { const: kind },
									targetId: { enum: [nameId] },
								}),
							}),
						}),
					}),
				]),
			);
		},
	);

	it("includes metadata MAIN-name dependencies in freshness receipts", async () => {
		item.changes = [
			{
				kind: "metadata",
				targetId: entityId,
				before: { displayName: "Old" },
				after: { displayName: "New" },
				labels: {},
			},
		];
		mocks.state.mockResolvedValue({ displayName: "Old" });
		mocks.names.mockResolvedValue([{ id: nameId, name: "Original MAIN" }]);
		references.set(`person_name:${nameId}`, {
			id: nameId,
			name: "Original MAIN",
			ownerId: personId,
		});
		const first = await readContributionAgentInitialContext(conn, item);
		mocks.names.mockResolvedValue([{ id: nameId, name: "Changed MAIN" }]);
		const second = await readContributionAgentInitialContext(conn, item);
		expect(first.catalogue.references.person_name).toMatchObject([
			{ id: nameId, ownerId: personId },
		]);
		expect(second.hash).not.toBe(first.hash);
	});

	it.each([
		["metadata", "entity"],
		["entry", "entry"],
	])(
		"authorizes the exact %s target's own reference on a tool read",
		async (kind, family) => {
			mocks.state.mockResolvedValue({ displayName: "Exact target" });
			references.set(`${family}:${entityId}`, {
				id: entityId,
				name: "Exact target",
			});
			const result = await readContributionAgentTool(conn, item, "record", {
				kind: `target:${kind}`,
				id: entityId,
			});
			expect(result.catalogue.references[family]).toEqual([
				{ id: entityId, name: "Exact target" },
			]);
			if (family === "entity")
				expect(result.catalogue.entities).toEqual([
					{ id: entityId, name: "Exact target" },
				]);
		},
	);

	it("returns pending human comments and change requests using immutable response receipts", async () => {
		item.events = [
			event(0),
			event(1, "changes_requested"),
			event(2),
			{ ...event(3), actor: { ...actor, kind: "local_llm" } },
			{
				...event(4, "agent_response"),
				responses: [
					{ commentId: "event-000", status: "addressed", body: "Done" },
				],
			},
		];
		const result = await readContributionAgentInitialContext(conn, item);
		expect(result.data).toMatchObject({
			pendingCommentIds: ["event-001", "event-002"],
			item: { eventCount: 5 },
		});
		expect(
			JSON.stringify((result.data as { item: unknown }).item),
		).not.toContain("Complete body");
	});

	it("shows a fresh PR correction directly even when the linked issue asks for the opposite work", async () => {
		issue.description = "Create a new article about the original subject";
		item.title = "Existing implementation";
		item.description = "Replace the current proposal's title only";
		const feedback = {
			...event(1),
			body: "Do not create another article. Change this PR's title to the requested wording.",
		};
		item.events = [event(0, "created"), feedback];
		const initial = await readContributionAgentInitialContext(conn, item);
		expect(initial.data).toMatchObject({
			item: { id, description: item.description },
			issue: { id: issueId, description: issue.description },
			pendingFeedback: {
				items: [{ ...feedback, latestResponse: null }],
				total: 1,
				nextCursor: null,
				readLocator: {
					tool: "discussion",
					arguments: {
						source: "item",
						filter: "pending_feedback",
						cursor: 0,
						limit: 10,
					},
				},
			},
		});
	});

	it("pages newest pending feedback with its actual discussion read locator and complete author/body/status", async () => {
		item.events = Array.from({ length: 63 }, (_, index) => event(index));
		item.events.push({
			...event(70, "agent_response"),
			responses: [
				{
					commentId: "event-030",
					status: "addressed",
					body: "Already handled",
				},
				{
					commentId: "event-000",
					status: "needs_input",
					body: "Need source details",
				},
			],
		});
		const initial = await readContributionAgentInitialContext(conn, item);
		const feedback = (
			initial.data as {
				pendingFeedback: {
					items: unknown[];
					total: number;
					nextCursor: number;
					readLocator: { tool: string; arguments: Record<string, unknown> };
				};
			}
		).pendingFeedback;
		expect(feedback.total).toBe(62);
		expect(feedback.nextCursor).toBe(10);
		expect(feedback.items).toHaveLength(10);
		expect(feedback.items[0]).toEqual({ ...event(62), latestResponse: null });
		const first = await readContributionAgentTool(
			conn,
			item,
			feedback.readLocator.tool,
			feedback.readLocator.arguments,
		);
		expect(first.data).toEqual({
			items: feedback.items,
			total: 62,
			nextCursor: 10,
		});
		const next = await readContributionAgentTool(conn, item, "discussion", {
			...feedback.readLocator.arguments,
			cursor: feedback.nextCursor,
			limit: 50,
		});
		expect(next.data).toMatchObject({ total: 62, nextCursor: 60 });
		const last = await readContributionAgentTool(conn, item, "discussion", {
			source: "item",
			filter: "pending_feedback",
			cursor: 60,
			limit: 50,
		});
		expect(last.data).toEqual({
			total: 62,
			nextCursor: null,
			items: [
				{ ...event(1), latestResponse: null },
				{
					...event(0),
					latestResponse: {
						commentId: "event-000",
						status: "needs_input",
						body: "Need source details",
					},
				},
			],
		});
		const all = await readContributionAgentTool(conn, item, "discussion", {
			source: "item",
			filter: "all",
			cursor: 50,
			limit: 50,
		});
		expect(all.data).toMatchObject({ total: 64, nextCursor: null });
		const before = initial.hash;
		item.events[62].body = "The fresh request was edited";
		expect(
			(await readContributionAgentInitialContext(conn, item)).hash,
		).not.toBe(before);
	});

	it("filters linked issue feedback freshly without replacing the current PR's pending request", async () => {
		item.events = [{ ...event(1), body: "Current PR feedback" }];
		issue.events = [{ ...event(2), body: "Linked issue feedback" }];
		const initial = await readContributionAgentInitialContext(conn, item);
		expect(initial.data).toMatchObject({
			pendingFeedback: { items: [{ body: "Current PR feedback" }] },
		});
		const first = await readContributionAgentTool(conn, item, "discussion", {
			source: "issue",
			filter: "pending_feedback",
		});
		expect(first.data).toMatchObject({
			total: 1,
			items: [{ body: "Linked issue feedback", actor }],
		});
		issue.events[0].body = "Edited linked issue feedback";
		expect(
			(
				await readContributionAgentTool(conn, item, "discussion", {
					source: "issue",
					filter: "pending_feedback",
				})
			).data,
		).toMatchObject({ items: [{ body: "Edited linked issue feedback" }] });
	});

	it("prioritizes the last appended feedback even when timestamps tie and identifiers sort the opposite way", async () => {
		const older = { ...event(0), id: "z-older", body: "Older instruction" };
		const latest = {
			...event(0),
			id: "a-latest",
			body: "Latest appended correction",
		};
		item.events = [older, latest];
		const initial = await readContributionAgentInitialContext(conn, item);
		expect(initial.data).toMatchObject({
			pendingFeedback: {
				items: [
					{ ...latest, latestResponse: null },
					{ ...older, latestResponse: null },
				],
			},
		});
		expect(
			(
				await readContributionAgentTool(conn, item, "discussion", {
					source: "item",
					filter: "pending_feedback",
					limit: 1,
				})
			).data,
		).toMatchObject({
			items: [{ id: latest.id, body: latest.body }],
			total: 2,
			nextCursor: 1,
		});
	});

	it("exposes actual current review, API and rebase state and fingerprints changes to each", async () => {
		const reviewer = { ...actor, id: "dorad", isDoradsoft: true };
		item.revision = 3;
		item.revisionAuthor = { ...actor, kind: "local_llm" };
		item.events = [{ ...event(0, "approved"), actor: reviewer, revision: 2 }];
		item.domainConflict = "The referenced content changed";
		item.rebasePending = true;
		item.deferredContentMerge = { id: issueId, number: 41 };
		item.apiVersion = 0;
		item.apiMigration = {
			id: "migration",
			status: "failed",
			from: 0,
			to: 1,
			at: "2025-01-01T00:00:00Z",
			steps: [],
			error: "Needs manual conversion",
			sequence: "Raw failed operation",
		};
		item.apiMigrationHistory = [item.apiMigration];
		const required = await readContributionAgentInitialContext(conn, item);
		expect(required.data).toMatchObject({
			item: {
				revision: 3,
				revisionAuthor: item.revisionAuthor,
				reviewStatus: "required",
				domainConflict: item.domainConflict,
				rebasePending: true,
				deferredContentMerge: item.deferredContentMerge,
				apiVersion: 0,
				apiMigration: item.apiMigration,
				apiMigrationHistory: item.apiMigrationHistory,
				closeIssue: false,
			},
		});
		item.events.push({
			...event(1, "changes_requested"),
			actor: reviewer,
			revision: 3,
		});
		const requested = await readContributionAgentInitialContext(conn, item);
		expect(requested.data).toMatchObject({
			item: { reviewStatus: "changes_requested" },
		});
		expect(requested.hash).not.toBe(required.hash);
		item.events.push({ ...event(2, "approved"), actor: reviewer, revision: 3 });
		const approved = await readContributionAgentInitialContext(conn, item);
		expect(approved.data).toMatchObject({ item: { reviewStatus: "approved" } });
		expect(approved.hash).not.toBe(requested.hash);
		let previous = approved;
		for (const mutate of [
			() => {
				item.domainConflict = "Another conflict";
			},
			() => {
				item.rebasePending = false;
			},
			() => {
				item.deferredContentMerge = { id: issueId, number: 42 };
			},
			() => {
				item.apiMigration = {
					...item.apiMigration,
					error: "Another migration error",
				} as Contribution["apiMigration"];
			},
			() => {
				item.revision++;
			},
		]) {
			mutate();
			const fresh = await readContributionAgentInitialContext(conn, item);
			expect(fresh.hash).not.toBe(previous.hash);
			previous = fresh;
		}
		expect(previous.data).toMatchObject({ item: { reviewStatus: "required" } });
		item.revisionAuthor = reviewer;
		expect(
			(await readContributionAgentInitialContext(conn, item)).data,
		).toMatchObject({ item: { reviewStatus: "exempt" } });
	});

	it("uses only the latest immutable agent response status for pending human comments", async () => {
		item.events = [
			event(0),
			{
				...event(1, "agent_response"),
				responses: [
					{
						commentId: "event-000",
						status: "addressed",
						body: "Addressed before",
					},
				],
			},
			{
				...event(2, "agent_response"),
				responses: [
					{
						commentId: "event-000",
						status: "needs_input",
						body: "Still needs clarification",
					},
				],
			},
			{
				...event(3),
				actor: { ...actor, kind: "system" },
				responses: [
					{
						commentId: "event-000",
						status: "addressed",
						body: "Not an agent_response receipt",
					},
				],
			},
		];
		expect(
			(await readContributionAgentInitialContext(conn, item)).data,
		).toMatchObject({ pendingCommentIds: ["event-000"] });
		item.events.push({
			...event(4, "agent_response"),
			responses: [
				{ commentId: "event-000", status: "addressed", body: "Now addressed" },
			],
		});
		expect(
			(await readContributionAgentInitialContext(conn, item)).data,
		).toMatchObject({ pendingCommentIds: [] });
	});

	it("hashes old events, all history, fresh linked issue and authoritative target state", async () => {
		item.events = Array.from({ length: 80 }, (_, index) => event(index));
		item.revisionHistory = Array.from({ length: 80 }, (_, index) =>
			snapshot(index),
		);
		const oldestRevision = item.revisionHistory[0];
		item.changes = [
			{
				kind: "parent_child",
				targetId: id,
				before: { sourceCitation: "Old" },
				after: { sourceCitation: "New" },
				labels: {},
			},
		];
		mocks.state.mockResolvedValue({ sourceCitation: "Database" });
		let previous = await readContributionAgentInitialContext(conn, item);
		for (const mutate of [
			() => {
				item.events[0].body = "Old comment edited";
			},
			() => {
				oldestRevision.description = "Old history edited";
			},
			() => {
				issue.description = "Fresh issue changed";
			},
			() => {
				mocks.state.mockResolvedValue({ sourceCitation: "Database changed" });
			},
		]) {
			mutate();
			const fresh = await readContributionAgentInitialContext(conn, item);
			expect(fresh.hash).not.toBe(previous.hash);
			previous = fresh;
		}
	});

	it("ignores lease-only bookkeeping without hiding semantic snapshots", async () => {
		item.revisionHistory = [snapshot(1)];
		const eventSnapshot = snapshot(1);
		item.events = [{ ...event(0, "edited"), snapshot: eventSnapshot }];
		const first = await readContributionAgentInitialContext(conn, item);
		item.version++;
		item.updatedAt = "2025-02-01T00:00:00Z";
		item.generation = {
			id: "job",
			status: "running",
			worker: "new lease",
		} as Contribution["generation"];
		item.revisionHistory[0].version++;
		eventSnapshot.version++;
		expect((await readContributionAgentInitialContext(conn, item)).hash).toBe(
			first.hash,
		);
		eventSnapshot.description = "Semantic revision changed";
		expect(
			(await readContributionAgentInitialContext(conn, item)).hash,
		).not.toBe(first.hash);
	});

	it("exposes migration-blocked unknown operations without routing them to a SQL reader", async () => {
		const legacy = {
			kind: "legacy_raw_operation",
			targetId: id,
			before: null,
			after: { original: "Untouched input" },
			labels: {},
		};
		item.changes = [legacy] as unknown as Contribution["changes"];
		item.apiVersion = 0;
		item.apiMigration = {
			id: "migration",
			status: "failed",
			from: 0,
			to: 1,
			at: "2025-01-01T00:00:00Z",
			steps: [],
			error: "Unknown legacy operation",
			sequence: JSON.stringify([legacy]),
		};
		const result = await readContributionAgentInitialContext(conn, item);
		expect(result.data).toMatchObject({
			item: {
				changes: [legacy],
				apiVersion: 0,
				apiMigration: item.apiMigration,
			},
			currentRecords: [{ kind: "alternative", id: issueId }],
		});
		expect(mocks.state).not.toHaveBeenCalled();
		expect(mocks.one).not.toHaveBeenCalled();
		expect(result.catalogue.targets).toEqual([]);
		await expect(
			readContributionAgentTool(conn, item, "record", {
				kind: "target:legacy_raw_operation",
				id,
			}),
		).rejects.toThrow("Unsupported contribution target kind");
		const firstHash = result.hash;
		item.changes[0].after = { original: "Changed legacy input" };
		expect(
			(await readContributionAgentInitialContext(conn, item)).hash,
		).not.toBe(firstHash);
	});

	it.each([
		["arbitrary_sql", {}],
		["record", { kind: "__proto__", id }],
		["record", { kind: "target:constructor", id }],
		["record", { kind: "person", id: "" }],
		["record", { kind: "target:parent_child", id: 3 }],
		["search", { kind: "person", query: "", cursor: -1 }],
		["search", { kind: "person", query: "", limit: 51 }],
		["search", { kind: "person", query: "", cursor: 0.5 }],
		["search", { kind: "person", query: null }],
		["discussion", { source: "elsewhere" }],
		["discussion", { source: "item", filter: "unsupported" }],
		["discussion", { source: "item", filter: null }],
		["history", { sql: "DROP TABLE" }],
		["history", []],
		["related", { section: "elsewhere" }],
		["related", { id, section: "items" }],
		["related", { section: "discussion" }],
		["related", { cursor: -1 }],
	])(
		"rejects unsupported tool arguments without executing user SQL: %s %j",
		async (name, args) => {
			await expect(
				readContributionAgentTool(conn, item, name, args),
			).rejects.toThrow();
			expect(mocks.query).not.toHaveBeenCalled();
			expect(mocks.one).not.toHaveBeenCalled();
		},
	);

	it("merges by family and case-insensitive ID, retaining latest values without mutating inputs", () => {
		const first = emptyCatalogue();
		first.people = [{ id: "PERSON", name: "Old" }];
		first.references.person = [{ id: "PERSON", name: "Old" }];
		first.targets = [{ id, kind: "place", current: { modernName: "Old" } }];
		const second = emptyCatalogue();
		second.people = [{ id: "person", name: "New" }];
		second.references.person = [
			{ id: "person", name: "New", ownerId: entityId },
		];
		second.references.entity = [{ id: entityId, name: "Entity" }];
		second.targets = [
			{ id, kind: "place", current: { modernName: "New" } },
			{ id, kind: "metadata", current: { displayName: "Different kind" } },
		];
		const before = structuredClone([first, second]);
		const merged = mergeAgentCatalogues(first, second);
		expect(merged.people).toEqual(second.people);
		expect(merged.references).toEqual(second.references);
		expect(merged.targets).toEqual(second.targets);
		expect([first, second]).toEqual(before);
		expect(mergeAgentCatalogues()).toEqual(emptyCatalogue());
	});
});

describe("fresh article source context", () => {
	let article: {
		id: string;
		title: string;
		plainText: string;
		state: ArticleLinkState;
	};
	beforeEach(() => {
		article = {
			id: "27",
			title: "מאמר עדכני",
			plainText: `מאמר עדכני\n${"מקור 😀 ".repeat(6000)}`,
			state: {
				contentHash: "a".repeat(32),
				sourceHash: "b".repeat(64),
				perekId: 1,
				authorId: 2,
				coverageVerified: false,
				coveringSources: [{ perekId: 3, pasuk: 4 }],
				dedicationAssignments: [
					{ dedicationId: 4, expiresAt: "2027-01-01 00:00:00" },
				],
				moedIds: [5],
			},
		};
		for (const perek of [1, 3])
			references.set(`perek:${perek}`, {
				id: perek,
				name: `בראשית ${perek}`,
				seferName: "בראשית",
				additionalLetter: null,
				perekInContext: perek,
				pasukCount: 31,
			});
		const previous = mocks.one.getMockImplementation();
		mocks.one.mockImplementation(async (...args) => {
			const [, sql, values] = args;
			const requested = Number(values?.[0]);
			if (sql === "SELECT id,name FROM tanah_article WHERE id=? FOR SHARE")
				return requested === 27 ? { id: 27, name: article.title } : null;
			if (sql === "SELECT id,name FROM tanah_author WHERE id=? FOR SHARE")
				return requested === 2 ? { id: 2, name: "מחבר" } : null;
			if (
				sql ===
				"SELECT id,subject AS name FROM tanah_dedication WHERE id=? FOR SHARE"
			)
				return [4, 6].includes(requested)
					? { id: requested, name: "הקדשה" }
					: null;
			if (sql === "SELECT id,name FROM tanah_moed WHERE id=? FOR SHARE")
				return [5, 7].includes(requested)
					? { id: requested, name: "מועד" }
					: null;
			if (
				sql.includes("FROM tanah_perek p ") &&
				sql.endsWith("FOR UPDATE NOWAIT")
			)
				return references.get(`perek:${requested}`) ?? null;
			return previous?.(...args);
		});
		mocks.article.mockImplementation(async () => structuredClone(article));
	});

	it("normalizes a canonical string article reference to its exact numeric SQL identity", async () => {
		const result = await readContributionAgentTool(conn, item, "record", {
			kind: "article",
			id: "27",
		});
		expect(result.data).toMatchObject({
			record: { id: 27, name: article.title },
		});
		expect(mocks.article).not.toHaveBeenCalled();
	});
	it("preloads an inline-links scope and grants only exact article candidates", async () => {
		item.kind = "issue";
		item.issueId = null;
		item.scope = { kind: "article_mentions", targetId: "27" };
		const html = "<p>יצאו ממצרים יחד.</p>";
		const contentHash = createHash("sha256").update(html).digest("hex");
		const before = mocks.one.getMockImplementation();
		mocks.one.mockImplementation(async (...args) => {
			const [, sql] = args;
			if (
				sql.includes(
					"name AS title, perek_id AS perekId, author_id AS authorId, content FROM tanah_article",
				)
			)
				return {
					title: article.title,
					perekId: 52,
					authorId: 2,
					content: html,
				};
			if (sql.includes("FROM tanahpedia_entry WHERE id=?"))
				return args[2]?.[0] === personId
					? { id: personId, name: "מצרים" }
					: null;
			return before?.(...args);
		});
		mocks.query.mockImplementation(async (_conn, sql) =>
			sql.includes("WITH matches AS")
				? [
						{
							entryId: personId,
							title: "מצרים",
							uniqueName: "מצרים",
							matchedName: "מצרים",
							disambiguation: null,
							entityTypes: "PLACE",
						},
						{
							entryId: entityId,
							title: "מצרים (עם)",
							uniqueName: "מצרים-עם",
							matchedName: "מצרים",
							disambiguation: "העם",
							entityTypes: "NATION",
						},
					]
				: [],
		);
		const context = await readContributionAgentInitialContext(conn, item);
		expect(context.data).toMatchObject({
			scopeTarget: { kind: "article_mentions", id: "27" },
		});
		const [target] = context.catalogue.targets;
		expect(target).toMatchObject({
			kind: "article_mentions",
			id: "27",
			current: { contentHash },
		});
		const result = await readContributionAgentTool(
			conn,
			item,
			"article_mention_candidates",
			{ id: "27", quote: "ממצרים" },
			true,
		);
		expect(result.data).toMatchObject({
			entries: [expect.objectContaining({ entryId: personId })],
			occurrences: [expect.objectContaining({ quote: "ממצרים" })],
		});
		expect(result.data).not.toHaveProperty("narrowedLinks");
		expect(
			mergeAgentCatalogues(emptyCatalogue(), result.catalogue, result.catalogue)
				.articleMentionGroundings,
		).toEqual(result.catalogue.articleMentionGroundings);
		expect(result.catalogue.articleMentionGroundings).toEqual([
			{
				articleId: "27",
				contentHash,
				links: [
					expect.objectContaining({
						entryId: personId,
						quote: "ממצרים",
						spanStart: html.indexOf("ממצרים"),
					}),
				],
				narrowedLinks: [
					{
						classified: expect.objectContaining({
							entryId: personId,
							quote: "ממצרים",
						}),
						link: expect.objectContaining({
							entryId: personId,
							quote: "מצרים",
							spanStart: html.indexOf("מצרים"),
							prefix: "יצאו מ",
						}),
					},
				],
			},
		]);
		expect(mocks.one).toHaveBeenCalledWith(
			conn,
			expect.stringMatching(
				/content FROM tanah_article WHERE id = \? FOR SHARE$/,
			),
			["27"],
		);
	});
	it.each([
		{ quote: " " },
		{ quote: 27 },
		{ quote: "א".repeat(256) },
		{ cursor: -1 },
		{ cursor: 0.5 },
		{ cursor: "1" },
		{ limit: 0 },
		{ limit: 1.5 },
		{ limit: 26 },
		{ limit: "8" },
	])(
		"rejects invalid article mention candidate query arguments",
		async (args) => {
			await expect(
				readContributionAgentTool(conn, item, "article_mention_candidates", {
					id: "27",
					quote: "מצרים",
					...args,
				}),
			).rejects.toBeInstanceOf(ContributionAgentToolInputError);
			expect(mocks.one).not.toHaveBeenCalled();
		},
	);

	it("reports a removed article without granting a scope target or querying matches", async () => {
		item.kind = "issue";
		item.issueId = null;
		item.scope = { kind: "article_mentions", targetId: "27" };
		mocks.one.mockResolvedValue(null);
		const result = await readContributionAgentTool(
			conn,
			item,
			"article_mention_candidates",
			{ id: "27", quote: "מצרים" },
		);
		expect(result.data).toEqual({ id: "27", record: null });
		expect(result.catalogue.articleMentionGroundings).toBeUndefined();
		expect(mocks.query).not.toHaveBeenCalled();
		const scope = await readContributionIssueScopeContext(conn, item);
		expect(scope?.catalogue.targets).toEqual([]);
		expect(scope?.records).toContainEqual({
			kind: "target:article_mentions",
			id: "27",
			current: null,
		});
	});

	it("preloads valid referenced entries from saved discussion changes", async () => {
		const content = "<p>מצרים</p>";
		const contentHash = createHash("sha256").update(content).digest("hex");
		references.set(`entry:${personId}`, { id: personId, name: "מצרים" });
		const previous = mocks.one.getMockImplementation();
		mocks.one.mockImplementation(async (...args) => {
			const [, sql] = args;
			if (sql.includes("content FROM tanah_article WHERE id ="))
				return { title: article.title, perekId: 52, authorId: 2, content };
			return previous?.(...args);
		});
		item.changes = [
			{
				kind: "article_mentions",
				targetId: "27",
				before: null,
				labels: {},
				after: {
					contentHash,
					links: [
						null,
						"legacy",
						{},
						{ entryId: 27 },
						{
							entryId: personId,
							spanStart: 3,
							spanEnd: 8,
							quote: "מצרים",
						},
					],
				},
			},
		];
		const result = await readContributionAgentInitialContext(conn, item);
		expect(result.catalogue.references.entry).toEqual([
			{ id: personId, name: "מצרים" },
		]);
	});
	it("reads all proposed article relationship dependencies once alongside their current state", async () => {
		item.changes = [
			{
				kind: "article_links",
				targetId: "27",
				before: null,
				labels: {},
				after: {
					commands: [
						{ relationshipKey: "primaryPerek", target: { perekId: 1 } },
						{
							relationshipKey: "coveringSources",
							target: { pasukCoordinates: [{ perekId: 3, pasuk: 4 }] },
						},
						{
							relationshipKey: "dedicationAssignments",
							target: { dedicationId: 6 },
						},
						{ relationshipKey: "moadim", target: { moedIds: [7, 5] } },
					],
				},
			} as unknown as Contribution["changes"][number],
		];
		const result = await readContributionAgentInitialContext(conn, item);
		expect(
			result.catalogue.references.dedication?.map((row) => row.id),
		).toEqual([4, 6]);
		expect(result.catalogue.references.moed?.map((row) => row.id)).toEqual([
			5, 7,
		]);
		expect(result.catalogue.references.perek?.map((row) => row.id)).toEqual([
			1, 3,
		]);
		expect(mocks.article).toHaveBeenCalledTimes(1);
		expect(result.data).toMatchObject({ item: { changes: item.changes } });
	});
	it("grounds selected one-pass articles from literal source text and deduplicates their identities", async () => {
		article.plainText = "בראשית א כו. בראשית ג א";
		mocks.query.mockResolvedValue(
			[1, 3].map((id) => ({
				id,
				seferName: "בראשית",
				additionalLetter: null,
				perekInContext: id,
				pasukCount: 31,
			})),
		);
		const result = await readContributionArticleGroundingContext(
			conn,
			issueId,
			["27", "27"],
		);
		expect(result.articleGroundings).toMatchObject([
			{
				articleId: "27",
				sourceHash: article.state.sourceHash,
				coordinates: [
					{ perekId: 1, pasuk: 26 },
					{ perekId: 3, pasuk: 1 },
				],
				chapters: [
					{ id: 1, fingerprint: expect.any(String) },
					{ id: 3, fingerprint: expect.any(String) },
				],
			},
		]);
		expect(mocks.article).toHaveBeenCalledTimes(1);
		expect(
			await readContributionArticleGroundingContext(conn, issueId, []),
		).toEqual(emptyCatalogue());
	});
	it("fails grounding when an indexed chapter disappears before its authoritative read", async () => {
		article.plainText = "בראשית א כו";
		mocks.query.mockResolvedValue([
			{
				id: 1,
				seferName: "בראשית",
				additionalLetter: null,
				perekInContext: 1,
				pasukCount: 31,
			},
		]);
		references.delete("perek:1");
		await expect(
			readContributionAgentTool(conn, item, "article_text", { id: "27" }),
		).rejects.toThrow("citation chapter changed");
	});
	it("refuses a missing article in the one-pass generator without inventing source grounding", async () => {
		await expect(
			readContributionArticleGroundingContext(conn, issueId, ["28"]),
		).rejects.toThrow("Article not found");
		expect(mocks.article).not.toHaveBeenCalled();
	});
	it("preloads a scoped article's full link state, typed references and complete text locator", async () => {
		item.kind = "issue";
		item.issueId = null;
		item.scope = { kind: "article_links", targetId: "27" };
		const result = await readContributionAgentInitialContext(conn, item);
		expect(result.catalogue.targets).toContainEqual({
			kind: "article_links",
			id: "27",
			current: article.state,
		});
		expect(result.catalogue.references.moed).toEqual([{ id: 5, name: "מועד" }]);
		expect(result.data).toMatchObject({
			currentRecords: expect.arrayContaining([
				expect.objectContaining({
					kind: "article_source",
					id: "27",
					current: expect.objectContaining({
						plainTextLength: article.plainText.length,
						readLocator: {
							tool: "article_text",
							arguments: { id: "27", cursor: 0, limit: 4000 },
						},
					}),
				}),
			]),
		});
	});
	function attachArticleChange() {
		item.changes = [
			{
				kind: "article_links",
				targetId: "27",
				before: article.state as unknown as ChangeState,
				after: {
					commands: [
						{
							relationshipKey: "primaryPerek",
							action: "replace",
							target: { perekId: 3 },
						},
						{
							relationshipKey: "coveringSources",
							action: "remove",
							target: { pasukCoordinates: [{ perekId: 3, pasuk: 4 }] },
						},
						{
							relationshipKey: "dedicationAssignments",
							action: "add",
							target: { dedicationId: 6, expiresAt: null },
						},
						{
							relationshipKey: "moadim",
							action: "add",
							target: { moedIds: [7] },
						},
					],
				},
				labels: {},
			},
		];
	}

	it("indexes current source metadata and all link identities without silently embedding truncated prose", async () => {
		attachArticleChange();
		const initial = await readContributionAgentInitialContext(conn, item, true);
		expect(initial.catalogue.targets).toContainEqual({
			kind: "article_links",
			id: "27",
			current: article.state,
		});
		expect(initial.catalogue.references.article_author).toEqual([
			{ id: 2, name: "מחבר" },
		]);
		expect(
			initial.catalogue.references.dedication?.map((row) => row.id),
		).toEqual([4, 6]);
		expect(initial.catalogue.references.moed?.map((row) => row.id)).toEqual([
			5, 7,
		]);
		expect(initial.data).toMatchObject({
			currentRecords: expect.arrayContaining([
				{
					kind: "article_source",
					id: "27",
					current: expect.objectContaining({
						sourceHash: article.state.sourceHash,
						plainTextLength: article.plainText.length,
						readLocator: {
							tool: "article_text",
							arguments: { id: "27", cursor: 0, limit: 4000 },
						},
					}),
				},
			]),
		});
		expect(JSON.stringify(initial.data)).not.toContain(
			article.plainText.slice(0, 100),
		);
		expect(mocks.article).toHaveBeenCalledExactlyOnceWith(conn, "27", {
			current: true,
		});
	});

	it("reads the entire exact UTF-16 source in bounded pages and declares every remaining page", async () => {
		let cursor: number | null = 0;
		let full = "";
		while (cursor !== null) {
			const result = await readContributionAgentTool(
				conn,
				item,
				"article_text",
				{ id: "27", cursor, limit: 16000 },
			);
			const data = result.data as {
				text: string;
				total: number;
				nextCursor: number | null;
				records: unknown;
			};
			expect(data.text.length).toBeLessThanOrEqual(16000);
			expect(data.total).toBe(article.plainText.length);
			expect(JSON.stringify(data.records)).not.toContain(
				article.plainText.slice(0, 100),
			);
			expect(result.catalogue.targets).toEqual([]);
			full += data.text;
			cursor = data.nextCursor;
		}
		expect(full).toBe(article.plainText);
		const end = await readContributionAgentTool(conn, item, "article_text", {
			id: "27",
			cursor: full.length,
		});
		expect(end.data).toMatchObject({
			text: "",
			total: full.length,
			nextCursor: null,
			encoding: "UTF-16",
		});
	});

	it("grounds body-only citations in exact numeric coordinates and pins the supplied chapter without a second lookup", async () => {
		article.plainText = `${article.title}\n😀 פתיחה. בראשית א כו נאמר במאמר.`;
		mocks.query.mockResolvedValue([
			{
				id: 1,
				seferName: "בראשית",
				additionalLetter: null,
				perekInContext: 1,
				pasukCount: 31,
			},
		]);
		const result = await readContributionAgentTool(conn, item, "article_text", {
			id: "27",
		});
		const start = article.plainText.indexOf("בראשית");
		expect(result.data).toMatchObject({
			citations: {
				items: [
					{
						kind: "resolved",
						perekId: 1,
						pasuk: 26,
						pasukTo: 26,
						label: "בראשית א כו",
						quote: "בראשית א כו",
						spanStart: start,
						spanEnd: start + "בראשית א כו".length,
						sourceHash: article.state.sourceHash,
					},
				],
				total: 1,
				nextCursor: null,
			},
			records: expect.arrayContaining([
				{
					kind: "perek_coordinates",
					id: 1,
					current: {
						seferName: "בראשית",
						additionalLetter: null,
						perekInContext: 1,
						pasukCount: 31,
					},
				},
			]),
		});
		expect(result.catalogue.references.perek).toEqual([
			{ id: 1, name: "בראשית א" },
		]);
		expect(result.catalogue.articleGroundings).toMatchObject([
			{
				articleId: "27",
				sourceHash: article.state.sourceHash,
				citations: [
					{
						quote: "בראשית א כו",
						spanStart: start,
						spanEnd: start + "בראשית א כו".length,
					},
				],
			},
		]);
	});
	it("pages every candidate explicitly and keeps the text page unchanged while continuing citations", async () => {
		article.plainText = "בראשית א כו. בראשית א ב. בראשית א ג.";
		mocks.query.mockResolvedValue([
			{
				id: 1,
				seferName: "בראשית",
				additionalLetter: null,
				perekInContext: 1,
				pasukCount: 31,
			},
		]);
		const first = await readContributionAgentTool(conn, item, "article_text", {
			id: "27",
			citationLimit: 1,
		});
		const second = await readContributionAgentTool(conn, item, "article_text", {
			id: "27",
			citationLimit: 1,
			citationCursor: 1,
		});
		expect(first.data).toMatchObject({
			text: article.plainText,
			citations: { total: 3, nextCursor: 1, items: [{ pasuk: 26 }] },
		});
		expect(second.data).toMatchObject({
			text: article.plainText,
			citations: { total: 3, nextCursor: 2, items: [{ pasuk: 2 }] },
		});
	});
	it("pins held citation dependencies too, so a bound-only current read invalidates an older ambiguous match", async () => {
		article.plainText = "בראשית א לב.";
		mocks.query.mockResolvedValue([
			{
				id: 1,
				seferName: "בראשית",
				additionalLetter: null,
				perekInContext: 1,
				pasukCount: 31,
			},
		]);
		const first = await readContributionAgentTool(
			conn,
			item,
			"article_text",
			{ id: "27" },
			true,
		);
		expect(first.data).toMatchObject({
			citations: {
				items: [{ kind: "ambiguous", dependencyPerekIds: [1] }],
				total: 1,
			},
		});
		const row = references.get("perek:1");
		if (!row) throw new Error("Missing fixture reference");
		row.pasukCount = 35;
		const second = await readContributionAgentTool(
			conn,
			item,
			"article_text",
			{ id: "27" },
			true,
		);
		expect(second.data).toMatchObject({
			citations: { items: [{ kind: "ambiguous" }] },
			records: expect.arrayContaining([
				{
					kind: "perek_coordinates",
					id: 1,
					current: {
						seferName: "בראשית",
						additionalLetter: null,
						perekInContext: 1,
						pasukCount: 35,
					},
				},
			]),
		});
		expect(JSON.stringify(second)).not.toBe(JSON.stringify(first));
	});

	it("invalidates an initial fingerprint when prose outside the read page changes", async () => {
		attachArticleChange();
		const initial = await readContributionAgentInitialContext(conn, item);
		const first = await readContributionAgentTool(conn, item, "article_text", {
			id: "27",
			limit: 1,
		});
		article.plainText += "שינוי בסוף המאמר";
		article.state.sourceHash = "c".repeat(64);
		const second = await readContributionAgentTool(conn, item, "article_text", {
			id: "27",
			limit: 1,
		});
		expect(second.data).toMatchObject({
			text: "מ",
			sourceHash: "c".repeat(64),
		});
		expect(first.data).toMatchObject({ text: "מ", sourceHash: "b".repeat(64) });
		expect(
			(await readContributionAgentInitialContext(conn, item, true)).hash,
		).not.toBe(initial.hash);
	});

	it("uses the current source label and typed article ID after a stale search index read", async () => {
		const previous = mocks.one.getMockImplementation();
		mocks.one.mockImplementation(async (...args) =>
			args[1].startsWith(
				"SELECT COUNT(*) AS total FROM (SELECT id,name FROM tanah_article)",
			)
				? { total: 1 }
				: previous?.(...args),
		);
		mocks.query.mockResolvedValue([{ id: 27, name: "כותרת ישנה" }]);
		const result = await readContributionAgentTool(conn, item, "search", {
			kind: "target:article_links",
			query: "מאמר",
		});
		expect(result.data).toMatchObject({
			items: [{ id: 27, label: article.title, current: article.state }],
			total: 1,
			nextCursor: null,
		});
		expect(result.catalogue.targets).toContainEqual({
			id: "27",
			kind: "article_links",
			current: article.state,
		});
		const exact = await readContributionAgentTool(conn, item, "record", {
			kind: "target:article_links",
			id: 27,
		});
		expect(exact.data).toMatchObject({ record: article.state });
	});

	it("reports a missing source without inventing an article or querying its body", async () => {
		const result = await readContributionAgentTool(conn, item, "article_text", {
			id: "28",
		});
		expect(result.data).toMatchObject({ id: "28", record: null });
		expect(result.catalogue.targets).toEqual([]);
		expect(mocks.article).not.toHaveBeenCalled();
	});

	it("keeps failed raw migrations visible without interpreting their identifiers or obsolete shape", async () => {
		attachArticleChange();
		item.changes[0].targetId = "obsolete article address";
		item.apiMigration = {
			id,
			status: "failed",
			from: 4,
			to: 5,
			steps: [],
			at: "now",
			error: "Invalid old shape",
			sequence: JSON.stringify(item.changes),
		};
		const result = await readContributionAgentInitialContext(conn, item);
		expect(result.data).toMatchObject({
			item: { changes: [{ targetId: "obsolete article address" }] },
		});
		expect(result.catalogue.targets).toEqual([]);
		expect(mocks.article).not.toHaveBeenCalled();
	});

	it.each([
		{ id: "027" },
		{ id: 27 },
		{ id: "2147483648" },
		{ id: "27", cursor: -1 },
		{ id: "27", cursor: 0.5 },
		{ id: "27", limit: 0 },
		{ id: "27", limit: 16001 },
		{ id: "27", limit: 1.5 },
		{ id: "27", sql: "untrusted" },
		{ id: "27", citationCursor: -1 },
		{ id: "27", citationCursor: 0.5 },
		{ id: "27", citationCursor: Number.MAX_SAFE_INTEGER + 1 },
		{ id: "27", citationLimit: 0 },
		{ id: "27", citationLimit: 51 },
		{ id: "27", citationLimit: 1.5 },
	])(
		"rejects invalid text read arguments before canonical reads: %j",
		async (args) => {
			await expect(
				readContributionAgentTool(conn, item, "article_text", args),
			).rejects.toThrow();
			expect(mocks.article).not.toHaveBeenCalled();
		},
	);
});

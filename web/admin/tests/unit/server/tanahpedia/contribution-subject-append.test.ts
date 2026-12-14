import type { PoolConnection } from "mysql2/promise";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONTRIBUTION_API_VERSION } from "~/lib/tanahpedia/contribution-api";
import type {
	Contribution,
	Contributor,
	ReviewedChange,
} from "~/lib/tanahpedia/contributions";

const mocks = vi.hoisted(() => ({
	conn: { id: "proposal transaction" },
	find: vi.fn(),
	read: vi.fn(),
	save: vi.fn(),
	insert: vi.fn(),
	prepare: vi.fn(),
	subjects: vi.fn(),
	draftSubjects: vi.fn(),
}));
vi.mock("@tanstack/react-start/server-only", () => ({}));
vi.mock("@tanstack/react-start", () => ({
	createServerOnlyFn: (fn: unknown) => fn,
	createServerFn: () => ({
		handler: (fn: unknown) => fn,
		validator: () => ({ handler: (fn: unknown) => fn }),
	}),
}));
vi.mock("~/server/db", () => ({}));
vi.mock("~/server/tanahpedia/contribution-store.server", () => ({
	withContributions: (fn: (conn: typeof mocks.conn) => unknown) =>
		fn(mocks.conn),
	readContribution: mocks.read,
	saveContribution: mocks.save,
	insertContribution: mocks.insert,
}));
vi.mock(
	"~/server/tanahpedia/contribution-subjects-store.server",
	async (importOriginal) => ({
		...(await importOriginal<
			typeof import("~/server/tanahpedia/contribution-subjects-store.server")
		>()),
		openSubjectContributions: mocks.find,
	}),
);
vi.mock(
	"~/server/tanahpedia/contribution-subjects.server",
	async (importOriginal) => ({
		...(await importOriginal<
			typeof import("~/server/tanahpedia/contribution-subjects.server")
		>()),
		loadContributionSubjects: mocks.subjects,
		loadDraftContributionSubjects: mocks.draftSubjects,
	}),
);
vi.mock("~/server/tanahpedia/contribution-changes.server", () => ({
	prepareChanges: mocks.prepare,
}));
vi.mock(
	"~/server/tanahpedia/contribution-agent-article-mentions.server",
	() => ({
		appendAgentArticleMentionEvidence: (
			_connection: unknown,
			_changes: unknown,
			evidence: unknown,
		) => evidence,
	}),
);

import {
	appendOpenContributionWork,
	createContribution,
} from "~/server/tanahpedia/contribution-service.server";
import { ContributionSubjectConflict } from "~/server/tanahpedia/contribution-subjects-store.server";

const subject = { kind: "article", id: "42", label: "מאמר בדיקה" } as const;
const linkedEntry = "00000000-0000-4000-8000-000000000012";
const originalId = "00000000-0000-4000-8000-000000000004";
const before = {
	contentHash: "ab".repeat(32),
	perekId: 4,
	authorId: 7,
	existing: [],
};
const link = (spanStart: number, quote: string) => ({
	entryId: linkedEntry,
	spanStart,
	spanEnd: spanStart + quote.length,
	quote,
	prefix: "",
	suffix: "",
});
const input = (spanStart: number, quote: string) => ({
	kind: "article_mentions" as const,
	targetId: subject.id,
	after: { contentHash: before.contentHash, links: [link(spanStart, quote)] },
});
const evidence = [{ citation: "מקור בדיקה", quote: "", note: "", url: null }];
const original: Contributor = {
	id: "author",
	name: "Author",
	kind: "human",
	isDoradsoft: false,
};
const editor: Contributor = {
	id: "editor",
	name: "Editor",
	kind: "human",
	isDoradsoft: false,
};
const agent: Contributor = {
	id: "local:agent",
	name: "Agent",
	kind: "local_llm",
	isDoradsoft: false,
};
const summary = {
	id: originalId,
	number: 16,
	title: "Reference PR",
	version: 7,
};
const request = {
	subject: { kind: subject.kind, id: subject.id },
	changes: [input(12, "second")],
};
const originalChange = { ...input(1, "first"), before, labels: {} };
const initial = () =>
	({
		...summary,
		kind: "pr",
		state: "open",
		description: "Existing proposal",
		author: original,
		revisionAuthor: original,
		assignee: { kind: "unassigned" },
		evidence,
		changes: [originalChange],
		issueId: null,
		revision: 3,
		provenance: null,
		apiVersion: CONTRIBUTION_API_VERSION,
		closeIssue: false,
		events: [],
		createdAt: "2026-11-01T00:00:00.000Z",
		updatedAt: "2026-11-01T00:00:00.000Z",
	}) satisfies Contribution;

describe("append work to the current object PR", () => {
	beforeEach(() => {
		for (const mock of Object.values(mocks)) {
			if ("mockReset" in mock) mock.mockReset();
		}
		mocks.find.mockResolvedValue([summary]);
		mocks.read.mockResolvedValue(initial());
		mocks.subjects.mockResolvedValue([subject]);
		mocks.draftSubjects.mockResolvedValue([subject]);
		mocks.prepare.mockImplementation(async (_conn, changes) =>
			changes.map((change: ReviewedChange) => ({
				...change,
				before,
				labels: {},
			})),
		);
		mocks.save.mockImplementation(async (_conn, item) => item);
	});

	it("returns missing if no proposal exists or the indexed proposal has just closed", async () => {
		mocks.find.mockResolvedValueOnce([]);
		expect(await appendOpenContributionWork(request, editor)).toEqual({
			status: "missing",
		});
		mocks.read.mockResolvedValueOnce({ ...initial(), state: "closed" });
		expect(await appendOpenContributionWork(request, editor)).toEqual({
			status: "missing",
		});
		expect(mocks.prepare).not.toHaveBeenCalled();
		expect(mocks.save).not.toHaveBeenCalled();
	});

	it("leaves grandfathered duplicates for separate review", async () => {
		mocks.find.mockResolvedValue([summary, { ...summary, number: 17 }]);
		expect(await appendOpenContributionWork(request, editor)).toMatchObject({
			status: "conflict",
			number: summary.number,
			reason: expect.stringContaining("כמה PRs"),
		});
		expect(mocks.read).not.toHaveBeenCalled();
	});

	it.each([
		{ apiVersion: CONTRIBUTION_API_VERSION - 1 },
		{ domainConflict: "Needs recovery" },
		{ reviewDraft: { changes: [originalChange], replacements: [] } },
		{ articleLinkMerge: { id: "merge", revision: 2, startedAt: "2026-11-01" } },
	])(
		"leaves an ineligible open proposal available for repair",
		async (hold) => {
			mocks.read.mockResolvedValue({ ...initial(), ...hold });
			expect(await appendOpenContributionWork(request, editor)).toMatchObject({
				status: "conflict",
				number: summary.number,
				reason: expect.stringContaining("צריך תיקון"),
			});
			expect(mocks.prepare).not.toHaveBeenCalled();
			expect(mocks.save).not.toHaveBeenCalled();
		},
	);

	it.each([false, true])(
		"validates the subject before and after combining work (%s)",
		async (afterCombination) => {
			const unrelated = [{ ...subject, id: "73" }];
			if (afterCombination) mocks.subjects.mockResolvedValueOnce([subject]);
			mocks.subjects.mockResolvedValueOnce(unrelated);
			expect(await appendOpenContributionWork(request, editor)).toMatchObject({
				status: "conflict",
				number: summary.number,
			});
			expect(mocks.save).not.toHaveBeenCalled();
		},
	);

	it("returns the current revision for work that is already present", async () => {
		expect(
			await appendOpenContributionWork(
				{ ...request, changes: [input(1, "first")] },
				editor,
			),
		).toMatchObject({
			status: "unchanged",
			contribution: { id: originalId, revision: 3 },
		});
		expect(mocks.save).not.toHaveBeenCalled();
	});

	it("preserves sources, attribution, and the previous revision on a compatible append", async () => {
		const result = await appendOpenContributionWork(
			{ ...request, evidence, note: "A further exact occurrence" },
			editor,
		);
		expect(result).toMatchObject({
			status: "appended",
			contribution: {
				id: originalId,
				revision: 4,
				revisionAuthor: editor,
				evidence,
				changes: [{ after: { links: [link(1, "first"), link(12, "second")] } }],
				events: [
					{ kind: "edited", actor: editor, body: "A further exact occurrence" },
				],
				revisionHistory: [{ revision: 3 }],
			},
		});
		expect(mocks.read.mock.invocationCallOrder[0]).toBeLessThan(
			mocks.prepare.mock.invocationCallOrder[0],
		);
	});

	it("distinguishes storage faults from semantic conflicts", async () => {
		const dbError = Object.assign(new Error("Database unavailable"), {
			code: "ER_LOCK_DEADLOCK",
		});
		mocks.prepare.mockRejectedValueOnce(dbError);
		await expect(appendOpenContributionWork(request, editor)).rejects.toBe(
			dbError,
		);
		mocks.prepare.mockRejectedValueOnce("unexpected shape");
		expect(await appendOpenContributionWork(request, editor)).toMatchObject({
			status: "conflict",
			number: summary.number,
			reason: "לא ניתן לשלב את השינויים.",
		});
		expect(mocks.save).not.toHaveBeenCalled();
	});

	it.each(["local_llm", "aws_llm"] as const)(
		"routes compatible %s work into the already open proposal",
		async (kind) => {
			const assigned = { ...agent, kind };
			const result = await createContribution(
				{
					kind: "pr",
					title: "Agent work",
					description: "Add another occurrence",
					evidence,
					changes: request.changes,
				},
				assigned,
			);
			expect(result).toMatchObject({
				id: originalId,
				revision: 4,
				revisionAuthor: assigned,
			});
			expect(mocks.read.mock.invocationCallOrder[0]).toBeLessThan(
				mocks.prepare.mock.invocationCallOrder[0],
			);
			expect(mocks.insert).not.toHaveBeenCalled();
		},
	);

	it("preserves the current proposal when the agent tries to append conflicting work", async () => {
		await expect(
			createContribution(
				{
					kind: "pr",
					title: "Agent work",
					description: "Already linked passage",
					evidence,
					changes: [input(1, "another target")],
				},
				agent,
			),
		).rejects.toThrow();
		expect(mocks.save).not.toHaveBeenCalled();
		expect(mocks.insert).not.toHaveBeenCalled();
	});

	it("opens a new proposal when the object is free", async () => {
		mocks.find.mockResolvedValue([]);
		mocks.insert.mockImplementation(async (_conn, item) => item);
		const result = await createContribution(
			{
				kind: "pr",
				title: "New survey",
				description: "One exact reference",
				evidence,
				changes: request.changes,
			},
			agent,
		);
		expect(result).toMatchObject({ kind: "pr", revision: 1, author: agent });
		expect(mocks.insert).toHaveBeenCalledOnce();
		expect(mocks.read).not.toHaveBeenCalled();
	});

	it("reports a new destination outside a worker batch lock plan before locking it", async () => {
		await expect(
			createContribution(
				{
					kind: "pr",
					title: "Agent work",
					description: "Add another occurrence",
					evidence,
					changes: request.changes,
				},
				agent,
				null,
				mocks.conn as unknown as PoolConnection,
				new Set(),
			),
		).rejects.toBeInstanceOf(ContributionSubjectConflict);
		expect(mocks.read).not.toHaveBeenCalled();
		expect(mocks.insert).not.toHaveBeenCalled();
	});
});

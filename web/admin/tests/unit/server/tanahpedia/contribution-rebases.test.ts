import type { PoolConnection } from "mysql2/promise";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONTRIBUTION_API_VERSION } from "~/lib/tanahpedia/contribution-api";
import {
	type Contribution,
	reviewStatus,
} from "~/lib/tanahpedia/contributions";

const mocks = vi.hoisted(() => ({
	query: vi.fn(),
	conn: { query: vi.fn() },
	save: vi.fn<(conn: object, item: Contribution) => Promise<Contribution>>(),
	prepare: vi.fn(),
	articleComparison: vi.fn(),
	items: new Map<string, Contribution>(),
}));
vi.mock("~/server/db", () => ({ query: mocks.query }));
vi.mock("~/server/tanahpedia/contribution-article-mentions.server", () => ({
	readArticleMentionComparison: mocks.articleComparison,
}));
vi.mock("~/server/tanahpedia/contribution-changes.server", () => ({
	prepareChanges: mocks.prepare,
}));
vi.mock("~/server/tanahpedia/contribution-store.server", () => ({
	withContributions: async (fn: (c: object) => unknown) => fn(mocks.conn),
	readContribution: async (_c: object, id: string) =>
		structuredClone(mocks.items.get(id)),
	saveContribution: mocks.save,
}));

import {
	refreshCurrentArticleMentionBase,
	refreshDeferredContributionBase,
	refreshPendingContributionBases,
	resumePendingContributionRebases,
} from "~/server/tanahpedia/contribution-rebases.server";
import { ContributionSubjectConflict } from "~/server/tanahpedia/contribution-subjects-store.server";

const ID = "00000000-0000-4000-8000-000000000001",
	OTHER = "00000000-0000-4000-8000-000000000002";
const conn = mocks.conn as unknown as PoolConnection;
let pending: Contribution, trigger: Contribution;
function item(id: string) {
	const value = mocks.items.get(id);
	if (!value) throw new Error("Missing fixture");
	return value;
}
beforeEach(() => {
	vi.resetAllMocks();
	mocks.items.clear();
	mocks.save.mockImplementation(async (_conn, item) => {
		item.version++;
		mocks.items.set(item.id, structuredClone(item));
		return item;
	});
	const owner = {
		id: "owner",
		name: "doradsoft",
		kind: "human" as const,
		isDoradsoft: true,
	};
	pending = {
		id: ID,
		number: 1,
		kind: "pr",
		state: "open",
		title: "Pending",
		description: "Evidence unchanged",
		author: owner,
		assignee: { kind: "unassigned" },
		evidence: [{ citation: "source", quote: "quote", note: "", url: null }],
		changes: [
			{
				kind: "metadata",
				targetId: ID,
				before: { displayName: "old" },
				after: { displayName: "desired" },
				personNames: [],
				labels: {},
			},
		],
		issueId: null,
		revision: 1,
		version: 1,
		events: [],
		createdAt: "",
		updatedAt: "",
		closeIssue: false,
		provenance: null,
		apiVersion: CONTRIBUTION_API_VERSION,
	};
	trigger = {
		...structuredClone(pending),
		id: OTHER,
		number: 2,
		state: "merged",
		rebasePending: true,
		changes: [{ ...pending.changes[0], after: { displayName: "current" } }],
	};
	mocks.items.set(ID, structuredClone(pending));
	mocks.items.set(OTHER, structuredClone(trigger));
	mocks.prepare.mockResolvedValue([
		{ ...pending.changes[0], before: { displayName: "current" } },
	]);
	mocks.query.mockImplementation(async (sql: string, params: unknown[]) => {
		if (sql.includes("tanahpedia_contribution_affected_index"))
			return openProjectionRows();
		if (sql.includes("MAX(number)")) return [{ lastNumber: 2 }];
		if (sql.includes("SELECT id,number,data"))
			return params[0] === 0
				? [{ id: ID, number: 1, data: mocks.items.get(ID) }]
				: [];
		if (sql.includes("rebasePending"))
			return params[0] === 0 ? [{ id: OTHER, number: 2 }] : [];
		return [];
	});
});

function openProjectionRows() {
	return [...mocks.items.values()]
		.filter((item) => item.kind === "pr" && item.state === "open")
		.map((item) => ({ id: item.id, number: item.number }));
}

describe("article reference comparison outside a content merge", () => {
	function articleProposal() {
		const contentHash = "a".repeat(64);
		const change = {
			kind: "article_mentions" as const,
			targetId: "42",
			before: { contentHash, perekId: 12, authorId: 7, existing: [] },
			labels: { articleTitle: "המאמר", [`entryTitle:${ID}`]: "ירושלים" },
			after: {
				contentHash,
				links: [
					{
						entryId: ID,
						quote: "ירושלים",
						spanStart: 8,
						spanEnd: 15,
						prefix: "העיר ",
						suffix: ".",
					},
				],
			},
		};
		pending.changes = [change];
		mocks.items.set(ID, structuredClone(pending));
		mocks.articleComparison.mockResolvedValue(change);
		mocks.prepare.mockResolvedValue([change]);
		return change;
	}

	it("skips unrelated PRs and preserves review when the article and destination still match", async () => {
		await refreshCurrentArticleMentionBase(conn, pending);
		expect(mocks.articleComparison).not.toHaveBeenCalled();
		const original = articleProposal();
		await refreshCurrentArticleMentionBase(conn, pending);
		expect(mocks.articleComparison).toHaveBeenCalledWith(
			conn,
			"42",
			original.after,
		);
		expect(mocks.prepare).not.toHaveBeenCalled();
		expect(item(ID).revision).toBe(1);
		expect(reviewStatus(item(ID))).toBe(reviewStatus(pending));
	});

	it.each(["article body", "destination label", "recovered conflict"])(
		"refreshes the reviewed comparison after a changed %s",
		async (changed) => {
			const original = articleProposal();
			const before =
				changed === "article body"
					? { ...original.before, contentHash: "b".repeat(64) }
					: original.before;
			const labels =
				changed === "destination label"
					? { ...original.labels, [`entryTitle:${ID}`]: "ירושלים הקדומה" }
					: original.labels;
			if (changed === "recovered conflict") pending.domainConflict = "מופע חסר";
			const refreshed = {
				...original,
				before,
				labels,
				after: { ...original.after, contentHash: before.contentHash },
			};
			mocks.articleComparison.mockResolvedValue({ before, labels });
			mocks.prepare.mockResolvedValue([refreshed]);
			await refreshCurrentArticleMentionBase(conn, pending);
			const stored = item(ID);
			expect(stored.changes).toEqual([refreshed]);
			expect(stored.evidence).toEqual(pending.evidence);
			expect(stored.domainConflict).toBeUndefined();
			expect(reviewStatus(stored)).toBe("required");
			expect(stored.events[0]).toMatchObject({
				kind: "rebased",
				body: expect.stringContaining("נדרשת סקירה מחודשת"),
				snapshot: { changes: [original] },
			});
		},
	);

	it("keeps the original sequence for manual repair after a missing occurrence", async () => {
		const original = articleProposal();
		const conflict = "המופע אינו מזוהה";
		mocks.articleComparison.mockRejectedValue(new Error("היעד נמחק"));
		mocks.prepare.mockRejectedValue(new Error(conflict));
		await refreshCurrentArticleMentionBase(conn, pending);
		expect(item(ID).changes).toEqual([original]);
		expect(item(ID).domainConflict).toBe(conflict);
		expect(item(ID).events[0].body).toContain("יש לבחור מחדש את המופע במאמר");
	});

	it("propagates transient storage errors without changing the review", async () => {
		const original = articleProposal();
		const storageError = Object.assign(new Error("Lost row lock"), {
			code: "ER_LOCK_DEADLOCK",
		});
		mocks.articleComparison.mockRejectedValue(storageError);
		await expect(refreshCurrentArticleMentionBase(conn, pending)).rejects.toBe(
			storageError,
		);
		expect(mocks.prepare).not.toHaveBeenCalled();
		expect(item(ID).changes).toEqual([original]);
		expect(item(ID).revision).toBe(1);
	});

	it.each(["article_links", "article_mentions"] as const)(
		"finds a pending proposal for the same article after merging %s",
		async (kind) => {
			const original = articleProposal();
			trigger.changes = [
				{
					...original,
					kind,
					after: { contentHash: "b".repeat(64), links: [] },
				},
			];
			mocks.items.set(OTHER, structuredClone(trigger));
			await refreshPendingContributionBases(trigger);
			expect(mocks.prepare).toHaveBeenCalledOnce();
			expect(item(ID).revision).toBe(1);
		},
	);
});
describe("pending proposal base refresh", () => {
	it("reads JSON-encoded queue snapshots and handles non-Error refresh failures", async () => {
		mocks.query.mockImplementation(async (sql: string, params: unknown[]) =>
			sql.includes("tanahpedia_contribution_affected_index")
				? openProjectionRows()
				: sql.includes("MAX(number)")
					? [{ lastNumber: 2 }]
					: params[0] === 0
						? [{ id: ID, number: 1, data: JSON.stringify(pending) }]
						: [],
		);
		mocks.prepare.mockRejectedValue("non-Error failure");
		expect((await refreshPendingContributionBases(trigger)).blocked).toBe(1);
		expect(item(ID).domainConflict).toBe(
			"The target can no longer be refreshed",
		);
	});
	it.each(["closed", "retargeted"])(
		"rechecks a proposal that was %s after its queue snapshot",
		async (race) => {
			const snapshot = structuredClone(pending);
			if (race === "closed") pending.state = "closed";
			else pending.changes[0].targetId = OTHER;
			mocks.items.set(ID, pending);
			mocks.query.mockImplementation(async (sql: string, params: unknown[]) =>
				sql.includes("tanahpedia_contribution_affected_index")
					? [{ id: ID, number: snapshot.number }]
					: sql.includes("MAX(number)")
						? [{ lastNumber: 2 }]
						: params[0] === 0
							? [{ id: ID, number: 1, data: snapshot }]
							: [],
			);
			await expect(refreshPendingContributionBases(trigger)).resolves.toEqual({
				scanned: 1,
				refreshed: 0,
				blocked: 0,
			});
			expect(mocks.prepare).not.toHaveBeenCalled();
			expect(item(ID).version).toBe(1);
		},
	);
	it("does not repeat work after another runtime acknowledged the durable marker", async () => {
		delete trigger.rebasePending;
		mocks.items.set(OTHER, trigger);
		await resumePendingContributionRebases();
		expect(mocks.prepare).not.toHaveBeenCalled();
	});
	it("does not save a second acknowledgement when a concurrent runtime already cleared it", async () => {
		mocks.prepare.mockImplementation(async () => {
			delete item(OTHER).rebasePending;
			return pending.changes;
		});
		await resumePendingContributionRebases();
		expect(item(OTHER).version).toBe(trigger.version);
	});
	it("refreshes address proposals when an unrelated record changes the shared public namespace", async () => {
		pending.changes = [
			{
				kind: "alias_mapping",
				targetId: ID,
				before: null,
				after: { name: "shared", targets: [{ entryId: ID, label: "" }] },
				labels: {},
			},
		];
		mocks.items.set(ID, pending);
		trigger.changes = [
			{
				kind: "entry",
				targetId: OTHER,
				before: null,
				after: {
					title: "new",
					uniqueName: "shared",
					displayName: "new",
					entityType: "PERSON",
				},
				labels: {},
			},
		];
		mocks.prepare.mockRejectedValue(
			new Error("Alias collides with a canonical entry"),
		);
		expect((await refreshPendingContributionBases(trigger)).blocked).toBe(1);
		expect(item(ID).domainConflict).toContain("canonical entry");
	});
	it("refreshes shared targets even when proposals spell their IDs differently", async () => {
		const id = "Abcdef00-0000-4000-8000-000000000001";
		pending.changes[0].targetId = id;
		trigger.changes[0].targetId = id.toLowerCase();
		mocks.items.set(ID, pending);
		expect((await refreshPendingContributionBases(trigger)).refreshed).toBe(1);
	});
	it("revises the diff and owner-review requirement without changing its intent or evidence", async () => {
		expect(await refreshPendingContributionBases(trigger)).toEqual({
			scanned: 1,
			refreshed: 1,
			blocked: 0,
		});
		const current = item(ID);
		expect(current.changes[0].after).toEqual(pending.changes[0].after);
		expect(current.changes[0].before).toEqual({ displayName: "current" });
		expect(current.evidence).toEqual(pending.evidence);
		expect(current.events[0].snapshot?.changes).toEqual(pending.changes);
		expect(current.revision).toBe(2);
		expect(reviewStatus(current)).toBe("required");
		await refreshPendingContributionBases(trigger);
		expect(mocks.items.get(ID)?.version).toBe(current.version);
	});
	it("retains the original sequence for a missing target and avoids duplicate failure revisions", async () => {
		mocks.prepare.mockRejectedValue(new Error("Target disappeared"));
		expect((await refreshPendingContributionBases(trigger)).blocked).toBe(1);
		const blocked = item(ID);
		expect(blocked.changes).toEqual(pending.changes);
		expect(blocked.domainConflict).toBe("Target disappeared");
		await refreshPendingContributionBases(trigger);
		expect(mocks.items.get(ID)?.version).toBe(blocked.version);
		mocks.prepare.mockResolvedValue(pending.changes);
		await refreshPendingContributionBases(trigger);
		expect(mocks.items.get(ID)?.domainConflict).toBeUndefined();
	});
	it("propagates storage failure so the committed merge marker remains replayable", async () => {
		mocks.prepare.mockRejectedValue(
			Object.assign(new Error("Storage offline"), {
				code: "ER_SERVER_SHUTDOWN",
			}),
		);
		await expect(resumePendingContributionRebases()).rejects.toThrow(
			"Storage offline",
		);
		expect(mocks.items.get(OTHER)?.rebasePending).toBe(true);
		expect(mocks.items.get(ID)?.version).toBe(1);
	});
	it("keeps a collided revision unchanged, acknowledges its merge, and refreshes the following proposal", async () => {
		const followingId = "00000000-0000-4000-8000-000000000003";
		const subject = { kind: "entity", id: OTHER } as const;
		const conflict = new ContributionSubjectConflict(subject, 27);
		const following = {
			...structuredClone(pending),
			id: followingId,
			number: 3,
		};
		mocks.items.set(followingId, following);
		mocks.query.mockImplementation(async (sql: string, params: unknown[]) => {
			if (sql.includes("tanahpedia_contribution_affected_index"))
				return openProjectionRows();
			if (sql.includes("MAX(number)")) return [{ lastNumber: 3 }];
			if (sql.includes("SELECT id,number,data"))
				return params[0] === 0
					? [ID, followingId].map((id) => ({
							id,
							number: item(id).number,
							data: item(id),
						}))
					: [];
			if (sql.includes("rebasePending"))
				return params[0] === 0 ? [{ id: OTHER, number: 2 }] : [];
			return [];
		});
		mocks.save.mockImplementationOnce(async (_conn, draft) => {
			// The real save increments the candidate version before indexing.
			draft.version++;
			throw conflict;
		});

		await resumePendingContributionRebases();

		expect(item(ID)).toMatchObject({
			version: pending.version + 1,
			revision: pending.revision + 1,
			changes: pending.changes,
			evidence: pending.evidence,
			domainConflict: conflict.message,
			subjectConflict: { subject, contributionNumber: 27 },
		});
		expect(item(ID).events).toHaveLength(1);
		expect(item(ID).events[0].snapshot?.changes).toEqual(pending.changes);
		expect(item(followingId).changes[0].before).toEqual({
			displayName: "current",
		});
		expect(item(OTHER).rebasePending).toBeUndefined();
		expect(mocks.conn.query.mock.calls.map(([sql]) => sql)).toEqual([
			"SAVEPOINT contribution_rebase",
			"ROLLBACK TO SAVEPOINT contribution_rebase",
			"RELEASE SAVEPOINT contribution_rebase",
			"SAVEPOINT contribution_rebase",
			"RELEASE SAVEPOINT contribution_rebase",
		]);
	});

	it("retries a subject collision when its blocker merges and skips unrelated merges", async () => {
		const subject = { kind: "article", id: "42" } as const;
		const conflict = new ContributionSubjectConflict(subject, 27);
		mocks.items.set(ID, {
			...pending,
			domainConflict: conflict.message,
			subjectConflict: { subject, contributionNumber: 27 },
		});
		const unrelatedId = "00000000-0000-4000-8000-000000000004";
		const unrelated = {
			...trigger,
			number: 26,
			changes: [{ ...trigger.changes[0], targetId: unrelatedId }],
		};
		await refreshPendingContributionBases(unrelated);
		expect(mocks.prepare).not.toHaveBeenCalled();
		expect(item(ID).domainConflict).toBe(conflict.message);

		await refreshPendingContributionBases({ ...unrelated, number: 27 });
		expect(mocks.prepare).toHaveBeenCalledOnce();
		expect(item(ID).domainConflict).toBeUndefined();
		expect(item(ID).subjectConflict).toBeUndefined();
		expect(item(ID).changes[0].before).toEqual({ displayName: "current" });
	});

	it("leaves the durable merge queued when persisting a new comparison hits a storage error", async () => {
		const unavailable = new Error("database unavailable");
		mocks.save.mockRejectedValueOnce(unavailable);
		await expect(resumePendingContributionRebases()).rejects.toBe(unavailable);
		expect(item(ID)).toEqual(pending);
		expect(item(OTHER).rebasePending).toBe(true);
		expect(mocks.conn.query).toHaveBeenCalledExactlyOnceWith(
			"SAVEPOINT contribution_rebase",
		);
	});

	it("acknowledges the durable marker only after the pending sequence has refreshed", async () => {
		await resumePendingContributionRebases();
		expect(mocks.items.get(OTHER)?.rebasePending).toBeUndefined();
		expect(mocks.items.get(ID)?.changes[0].before).toEqual({
			displayName: "current",
		});
	});
	it("retains an incompatible raw sequence and durably defers its content comparison", async () => {
		const old = { ...pending, apiVersion: CONTRIBUTION_API_VERSION + 1 };
		mocks.items.set(ID, old);
		await refreshPendingContributionBases(trigger);
		expect(mocks.prepare).not.toHaveBeenCalled();
		const waiting = item(ID);
		expect(waiting.changes).toEqual(old.changes);
		expect(waiting.events).toEqual(old.events);
		expect(waiting.revision).toBe(old.revision);
		expect(waiting.deferredContentMerge).toEqual({
			id: trigger.id,
			number: trigger.number,
		});
		await refreshPendingContributionBases(trigger);
		expect(item(ID).version).toBe(waiting.version);
		await refreshPendingContributionBases({
			...trigger,
			id: "later-merge",
			number: 3,
		});
		expect(item(ID).version).toBe(waiting.version);
		expect(item(ID).deferredContentMerge).toEqual(waiting.deferredContentMerge);
	});
	it("durably defers an overlapping merge until a held review draft becomes executable", async () => {
		const original = {
			placeId: ID,
			modernName: "old",
			latitude: null,
			longitude: null,
			altGroupId: null,
		};
		const place: Contribution["changes"][number] = {
			kind: "place",
			targetId: ID,
			before: original,
			after: {
				...original,
				modernName: "proposed",
				latitude: 33,
				longitude: 35,
			},
			labels: {},
		};
		const live = { ...original, latitude: 34, longitude: 36 };
		trigger.changes = [{ ...place, after: live }];
		const reviewDraft = {
			changes: [place],
			replacements: [{ kind: place.kind, targetId: ID, property: "latitude" }],
		};
		mocks.items.set(ID, { ...pending, changes: [], reviewDraft });
		expect(await refreshPendingContributionBases(trigger)).toMatchObject({
			refreshed: 0,
			blocked: 0,
		});
		const held = item(ID);
		expect(held.reviewDraft).toEqual(reviewDraft);
		expect(held.revision).toBe(pending.revision);
		expect(held.deferredContentMerge).toEqual({
			id: trigger.id,
			number: trigger.number,
		});
		await refreshDeferredContributionBase(conn, held);
		await refreshPendingContributionBases(trigger);
		expect(item(ID).version).toBe(held.version);
		expect(mocks.prepare).not.toHaveBeenCalled();

		const narrowed = [
			{ ...place, after: { ...original, modernName: "proposed" } },
		];
		const refreshed = [
			{ ...place, before: live, after: { ...live, modernName: "proposed" } },
		];
		delete held.reviewDraft;
		held.changes = narrowed;
		mocks.prepare.mockResolvedValue(refreshed);
		await refreshDeferredContributionBase(conn, held);
		expect(held.deferredContentMerge).toBeUndefined();
		expect(held.changes).toEqual(refreshed);
		expect(held.events[0].snapshot?.changes).toEqual(narrowed);
		expect(held.revision).toBe(pending.revision + 1);
		expect(reviewStatus(held)).toBe("required");
		expect(mocks.prepare).toHaveBeenCalledExactlyOnceWith(
			expect.anything(),
			expect.anything(),
			{
				refresh: true,
				previous: narrowed,
			},
		);
	});
	it.each([true, false])(
		"reconciles a recovered sequence and renews review only for changed content: %s",
		async (changed) => {
			const recovered = {
				...structuredClone(pending),
				deferredContentMerge: { id: trigger.id, number: trigger.number },
			};
			if (!changed) mocks.prepare.mockResolvedValue(pending.changes);
			await refreshDeferredContributionBase(conn, recovered);
			expect(recovered.deferredContentMerge).toBeUndefined();
			expect(recovered.changes[0].after).toEqual(pending.changes[0].after);
			expect(recovered.evidence).toEqual(pending.evidence);
			expect(recovered.revision).toBe(pending.revision + (changed ? 1 : 0));
			expect(reviewStatus(recovered)).toBe(
				changed ? "required" : reviewStatus(pending),
			);
		},
	);
	it("clears a deferred marker without duplicating an existing content conflict", async () => {
		const recovered = {
			...structuredClone(pending),
			domainConflict: "Target missing",
			deferredContentMerge: { id: trigger.id, number: trigger.number },
		};
		mocks.prepare.mockRejectedValue(new Error("Target missing"));
		await refreshDeferredContributionBase(conn, recovered);
		expect(recovered.deferredContentMerge).toBeUndefined();
		expect(recovered.revision).toBe(pending.revision);
		expect(recovered.events).toEqual(pending.events);
	});
	it("retains approval when API recovery removed every operation from a deferred proposal", async () => {
		const recovered = {
			...structuredClone(pending),
			changes: [],
			deferredContentMerge: { id: trigger.id, number: trigger.number },
		};
		mocks.prepare.mockResolvedValue([]);
		await refreshDeferredContributionBase(conn, recovered);
		expect(recovered.deferredContentMerge).toBeUndefined();
		expect(recovered.changes).toEqual([]);
		expect(recovered.revision).toBe(pending.revision);
		expect(reviewStatus(recovered)).toBe(reviewStatus(pending));
	});
	it("waits for an open, compatible proposal with deferred content", async () => {
		const marker = { id: trigger.id, number: trigger.number };
		for (const fields of [
			{},
			{ state: "closed" as const, deferredContentMerge: marker },
			{ kind: "issue" as const, deferredContentMerge: marker },
			{ apiVersion: 999, deferredContentMerge: marker },
		]) {
			await refreshDeferredContributionBase(conn, {
				...structuredClone(pending),
				...fields,
			});
		}
		expect(mocks.prepare).not.toHaveBeenCalled();
	});
	it("scans but does not rewrite unrelated proposals", async () => {
		trigger.changes = [
			{
				kind: "entry",
				targetId: OTHER,
				before: null,
				after: {
					title: "new",
					uniqueName: "new",
					entityType: "PERSON",
					displayName: "new",
				},
				labels: {},
			},
		];
		await refreshPendingContributionBases(trigger);
		expect(mocks.prepare).not.toHaveBeenCalled();
		expect(mocks.items.get(ID)?.version).toBe(1);
	});
});

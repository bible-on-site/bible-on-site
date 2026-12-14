import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { retryableContributionReview } from "~/lib/tanahpedia/contribution-agent-review";
import { CONTRIBUTION_API_VERSION } from "~/lib/tanahpedia/contribution-api";
import { placeOccurrenceKey } from "~/lib/tanahpedia/contribution-place-profile";
import {
	type ChangeInput,
	type ChangeState,
	type Contribution,
	type Contributor,
	type ReviewedChange,
	reviewStatus,
} from "~/lib/tanahpedia/contributions";

vi.mock("~/server/tanahpedia/contribution-rebases.server", () => ({
	resumePendingContributionRebases: vi.fn().mockResolvedValue(undefined),
}));

const mocks = vi.hoisted(() => ({
	items: new Map<string, Contribution>(),
	lockedReads: [] as string[],
	prepare: vi.fn(),
	read: vi.fn(),
	apply: vi.fn(),
	sourceFact: vi.fn(),
	assertDistinctAliases: vi.fn(),
	revalidate: vi.fn(),
	people: vi.fn(),
	entities: vi.fn(),
	entries: vi.fn(),
	query: vi.fn(),
	afterTransaction: vi.fn(),
	agent: vi.fn(),
	notify: vi.fn(),
	evidence: vi.fn(async (_conn: unknown, item: Contribution) => item.evidence),
}));
vi.mock("~/server/tanahpedia/contribution-agent-registry.server", () => ({
	getAssignedContributionAgent: mocks.agent,
}));
vi.mock("~/server/tanahpedia/contribution-agent-runtime.server", () => ({
	notifyContributionAgentWork: mocks.notify,
}));
vi.mock("~/server/tanahpedia/contribution-article-evidence.server", () => ({
	refreshArticleLinkEvidence: mocks.evidence,
}));
vi.mock("~/server/tanahpedia/contribution-store.server", () => ({
	withContributions: async (fn: (conn: object) => Promise<unknown>) => {
		const previous = structuredClone(mocks.items);
		try {
			const result = await fn({});
			await mocks.afterTransaction();
			return result;
		} catch (error) {
			mocks.items.clear();
			for (const [id, item] of previous) mocks.items.set(id, item);
			throw error;
		}
	},
	readContribution: async (_conn: object, id: string, lock = false) => {
		if (lock) mocks.lockedReads.push(id);
		const item = mocks.items.get(id);
		if (!item) throw new Error("not found");
		return structuredClone(item);
	},
	insertContribution: async (_conn: object, item: Contribution) => {
		const saved = { ...item, number: mocks.items.size + 1 };
		mocks.items.set(item.id, structuredClone(saved));
		return saved;
	},
	saveContribution: async (_conn: object, item: Contribution) => {
		item.version += 1;
		mocks.items.set(item.id, structuredClone(item));
		return item;
	},
}));
vi.mock("~/server/tanahpedia/contribution-changes.server", () => ({
	prepareChanges: mocks.prepare,
	readChangeState: mocks.read,
	applyChange: mocks.apply,
	assertMetadataNames: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("~/server/tanahpedia/contribution-specials.server", () => ({
	assertDistinctContributionAliases: mocks.assertDistinctAliases,
	readContributionSourceFact: mocks.sourceFact,
}));
vi.mock("~/server/db", () => ({ query: mocks.query, txQuery: mocks.query }));
vi.mock("~/server/website-revalidate", () => ({
	revalidateWebsite: mocks.revalidate,
	pediaInvalidation: () => [{ path: "/pedia/[slug]", type: "page" }],
}));
vi.mock("~/server/tanahpedia/paths", () => ({
	pediaChangesForPersons: mocks.people,
	pediaChangesForEntities: mocks.entities,
	pediaChangesForEntryIds: mocks.entries,
}));

import {
	addEvent,
	applyContributionAgentRevision,
	assertVersion,
	createContribution,
	editContribution,
	mergeContribution,
	recoverContributionSequence,
	updateContribution,
} from "~/server/tanahpedia/contribution-service.server";

const ID = "00000000-0000-4000-8000-000000000001",
	OTHER = "00000000-0000-4000-8000-000000000002";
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
const evidence = [{ citation: "מקור", quote: "", url: null, note: "" }];
const change: ReviewedChange = {
	kind: "metadata",
	targetId: ID,
	before: { displayName: "old" },
	after: { displayName: "new" },
	labels: {},
	personNames: [],
};
const input = {
	kind: "pr",
	title: "Title",
	description: "Description",
	evidence,
	changes: [{ kind: "metadata", targetId: ID, after: { displayName: "new" } }],
};
async function pr(actor = alice) {
	return createContribution(input, actor);
}
it.each([null, Array(41).fill(change)])(
	"rejects invalid raw-recovery sequence bounds before loading a proposal",
	async (sequence) => {
		await expect(
			recoverContributionSequence(
				{ id: ID, version: 1, apiVersion: CONTRIBUTION_API_VERSION, sequence },
				alice,
			),
		).rejects.toThrow("Recovery requires at most 40 operations");
	},
);

it("recovers a gray PR by re-preparing its base and recording an authored revision", async () => {
	const item = await pr();
	item.apiVersion = CONTRIBUTION_API_VERSION + 1;
	mocks.items.set(item.id, structuredClone(item));
	const repaired = await recoverContributionSequence(
		{
			id: item.id,
			version: item.version,
			apiVersion: CONTRIBUTION_API_VERSION,
			sequence: [change],
		},
		alice,
	);
	expect(repaired.apiVersion).toBe(CONTRIBUTION_API_VERSION);
	expect(repaired.apiMigration).toBeUndefined();
	expect(repaired.revision).toBe(item.revision + 1);
	expect(repaired.events.at(-1)?.kind).toBe("edited");
	expect(mocks.prepare).toHaveBeenLastCalledWith({}, [
		{ kind: "metadata", targetId: ID, after: { displayName: "new" } },
	]);
});
it("rejects recovery targeting an old API or a compatible/finalized PR", async () => {
	const item = await pr();
	await expect(
		recoverContributionSequence(
			{
				id: item.id,
				version: item.version,
				apiVersion: CONTRIBUTION_API_VERSION + 1,
				sequence: [change],
			},
			alice,
		),
	).rejects.toThrow("latest API");
	await expect(
		recoverContributionSequence(
			{
				id: item.id,
				version: item.version,
				apiVersion: CONTRIBUTION_API_VERSION,
				sequence: [change],
			},
			alice,
		),
	).rejects.toThrow("incompatible open PR");
});
async function issue() {
	return createContribution(
		{ kind: "issue", title: "Issue", description: "Description" },
		alice,
	);
}
const action = (item: Contribution, name: string, extra = {}) => ({
	id: item.id,
	version: item.version,
	action: name,
	...extra,
});

describe("contribution lifecycle", () => {
	beforeEach(() => {
		mocks.items.clear();
		mocks.lockedReads.length = 0;
		for (const mock of [
			mocks.prepare,
			mocks.read,
			mocks.apply,
			mocks.sourceFact,
			mocks.assertDistinctAliases,
			mocks.revalidate,
			mocks.people,
			mocks.entities,
			mocks.entries,
			mocks.query,
			mocks.afterTransaction,
			mocks.agent,
			mocks.notify,
			mocks.evidence,
		])
			mock.mockReset();
		mocks.prepare.mockImplementation(async (_conn, inputs) =>
			inputs.length ? [structuredClone(change)] : [],
		);
		mocks.evidence.mockImplementation(async (_conn, item) => item.evidence);
		mocks.read.mockResolvedValue(change.before);
		mocks.sourceFact.mockResolvedValue(null);
		mocks.assertDistinctAliases.mockResolvedValue(undefined);
		mocks.people.mockResolvedValue([]);
		mocks.entities.mockResolvedValue([]);
		mocks.entries.mockResolvedValue([]);
		mocks.query.mockResolvedValue([]);
		mocks.agent.mockImplementation(async (_conn, assignee) => ({
			id: assignee.agentId ?? ID,
			name: "Review agent",
			version: 1,
			provider: assignee.kind,
			model: "configured:model",
			enabled: true,
			installedVersion: "agents-v1",
			bundleHash: "a".repeat(64),
		}));
	});
	afterEach(() => vi.restoreAllMocks());
	describe("reviewer dismisses a subset of a proposal", () => {
		const first = {
			perekId: 51,
			pasukNumber: 11,
			segmentStart: 1,
			segmentEnd: 1,
			text: "צֹר",
		};
		const repeated = { ...first, segmentStart: 4, segmentEnd: 4 };
		const point = {
			modernName: "צור",
			latitude: 33.27,
			longitude: 35.2,
			basis: "consensus",
			citation: "מקור",
			coordinateCitation: "מקור",
		};
		const place: ReviewedChange = {
			kind: "place_profile",
			targetId: OTHER,
			before: {
				entryAddresses: ["צור"],
				occurrences: [],
				identification: null,
			} as unknown as ChangeState,
			after: {
				entry: null,
				occurrences: [first, repeated],
				identification: point,
			} as unknown as ChangeState,
			labels: {
				place: "צור",
				[placeOccurrenceKey(first)]: "שמות א יא",
				[placeOccurrenceKey(repeated)]: "שמות א יא",
			},
		};
		const dismiss = (item: Contribution, dismissals: unknown, extra = {}) =>
			action(item, "dismiss_changes", {
				revision: item.revision,
				dismissals,
				...extra,
			});
		async function proposal(
			changes: ReviewedChange[] = [place],
			actor: Contributor = alice,
		) {
			const item = await pr(actor);
			item.changes = structuredClone(changes);
			mocks.items.set(item.id, structuredClone(item));
			return item;
		}
		it("preserves history/evidence/labels and requires new approval without any canonical reads or writes", async () => {
			let item = await proposal();
			item = await updateContribution(action(item, "approve"), owner);
			expect(reviewStatus(item)).toBe("approved");
			const before = structuredClone(item);
			for (const mock of [
				mocks.prepare,
				mocks.read,
				mocks.apply,
				mocks.evidence,
				mocks.agent,
				mocks.notify,
			])
				mock.mockClear();
			const saved = await updateContribution(
				dismiss(
					item,
					[
						{
							kind: "place_occurrence",
							changeIndex: 0,
							occurrenceKey: placeOccurrenceKey(first),
						},
					],
					{ body: "המופע הזה אינו המקום המוצע" },
				),
				owner,
			);
			expect(saved.state).toBe("open");
			expect(saved.revision).toBe(item.revision + 1);
			expect(saved.version).toBe(item.version + 1);
			expect(saved.revisionAuthor).toEqual(before.revisionAuthor);
			expect(reviewStatus(saved)).toBe("required");
			expect(saved.evidence).toEqual(before.evidence);
			expect(saved.revisionHistory?.at(-1)?.changes).toEqual(before.changes);
			expect(saved.revisionHistory?.at(-1)?.evidence).toEqual(before.evidence);
			expect(saved.changes[0].after?.occurrences).toEqual([repeated]);
			expect(saved.changes[0].labels).toEqual({
				place: "צור",
				[placeOccurrenceKey(repeated)]: "שמות א יא",
			});
			expect(saved.events.at(-1)).toMatchObject({
				kind: "changes_dismissed",
				actor: owner,
				revision: saved.revision,
				dismissal: {
					fromRevision: before.revision,
					dismissals: [
						{
							kind: "place_occurrence",
							changeIndex: 0,
							occurrenceKey: placeOccurrenceKey(first),
						},
					],
				},
				snapshot: { changes: saved.changes, evidence: before.evidence },
			});
			expect(saved.events.at(-1)?.body).toContain("המופע הזה אינו המקום המוצע");
			for (const mock of [
				mocks.prepare,
				mocks.read,
				mocks.apply,
				mocks.evidence,
				mocks.agent,
				mocks.notify,
				mocks.revalidate,
			])
				expect(mock).not.toHaveBeenCalled();
		});
		it("cancels an existing agent lease and does not enqueue another pass", async () => {
			let item = await proposal();
			item = await updateContribution(
				action(item, "assign", { assignee: { kind: "local_llm" } }),
				owner,
			);
			if (!item.generation) throw new Error("Missing fixture generation");
			item.generation.status = "running";
			item.generation.leaseHash = "a".repeat(64);
			mocks.items.set(item.id, structuredClone(item));
			mocks.agent.mockClear();
			mocks.notify.mockClear();
			const saved = await updateContribution(
				dismiss(item, [{ kind: "place_identification", changeIndex: 0 }]),
				owner,
			);
			expect(saved.changes[0].after?.identification).toBeNull();
			expect(saved.generation).toMatchObject({
				id: item.generation.id,
				status: "cancelled",
				leaseHash: item.generation.leaseHash,
			});
			expect(mocks.agent).not.toHaveBeenCalled();
			expect(mocks.notify).not.toHaveBeenCalled();
		});
		it("retains the normal owner exemption and uses truthful neutral event text", async () => {
			const item = await proposal([place], owner);
			const saved = await updateContribution(
				dismiss(item, [{ kind: "place_identification", changeIndex: 0 }]),
				owner,
			);
			expect(reviewStatus(saved)).toBe("exempt");
			expect(saved.revisionAuthor).toEqual(owner);
			expect(saved.events.at(-1)?.body).toBe(
				"חלק מהשינויים נדחו וההצעה עודכנה.",
			);
		});
		it.each([false, true])(
			"preserves an unresolved canonical conflict after dismissal (final: %s)",
			async (final) => {
				const item = await proposal();
				item.domainConflict =
					"The retained word links have no entry destination";
				mocks.items.set(item.id, structuredClone(item));
				const selections = final
					? [{ kind: "change", changeIndex: 0 }]
					: [{ kind: "place_identification", changeIndex: 0 }];
				let saved = await updateContribution(dismiss(item, selections), owner);
				expect(saved.domainConflict).toBe(item.domainConflict);
				if (final)
					saved = await updateContribution(action(saved, "reopen"), alice);
				expect(saved.domainConflict).toBe(item.domainConflict);
				await expect(
					mergeContribution({ id: saved.id, version: saved.version }, owner),
				).rejects.toThrow("Refresh");
				expect(mocks.apply).not.toHaveBeenCalled();
			},
		);
		it("merges only the remaining typed row after a fresh approval", async () => {
			let item = await proposal([
				change,
				{ ...change, targetId: OTHER, labels: { name: "נותר" } },
			]);
			item = await updateContribution(action(item, "approve"), owner);
			item = await updateContribution(
				dismiss(item, [{ kind: "change", changeIndex: 0 }]),
				owner,
			);
			await expect(
				mergeContribution({ id: item.id, version: item.version }, owner),
			).rejects.toThrow("Approval");
			expect(mocks.apply).not.toHaveBeenCalled();
			item = await updateContribution(action(item, "approve"), owner);
			await mergeContribution({ id: item.id, version: item.version }, owner);
			expect(mocks.apply).toHaveBeenCalledTimes(1);
			expect(mocks.apply.mock.calls[0][1]).toMatchObject({
				kind: "metadata",
				targetId: OTHER,
				labels: { name: "נותר" },
			});
		});
		it("merges only the remaining exact word span and no dismissed optional identification", async () => {
			let item = await proposal();
			item = await updateContribution(
				dismiss(item, [
					{
						kind: "place_occurrence",
						changeIndex: 0,
						occurrenceKey: placeOccurrenceKey(first),
					},
					{ kind: "place_identification", changeIndex: 0 },
				]),
				owner,
			);
			mocks.read.mockResolvedValue(item.changes[0].before);
			item = await updateContribution(action(item, "approve"), owner);
			await mergeContribution({ id: item.id, version: item.version }, owner);
			expect(mocks.apply).toHaveBeenCalledTimes(1);
			expect(mocks.apply.mock.calls[0][1].after).toEqual({
				entry: null,
				occurrences: [repeated],
				identification: null,
			});
		});
		it("keeps a new entry shell open for normal review when its optional place facts are dismissed", async () => {
			const entry = { title: "צור", uniqueName: "צור", displayName: "צור" };
			let item = await proposal([
				{
					...place,
					before: null,
					after: {
						entry,
						occurrences: [first],
						identification: point,
					} as unknown as ChangeState,
				},
			]);
			item = await updateContribution(
				dismiss(item, [
					{
						kind: "place_occurrence",
						changeIndex: 0,
						occurrenceKey: placeOccurrenceKey(first),
					},
					{ kind: "place_identification", changeIndex: 0 },
				]),
				owner,
			);
			expect(item.state).toBe("open");
			expect(item.changes).toEqual([
				{
					kind: "entry",
					targetId: OTHER,
					before: null,
					after: { ...entry, entityType: "PLACE" },
					labels: {},
				},
			]);
			expect(reviewStatus(item)).toBe("required");
			expect(mocks.apply).not.toHaveBeenCalled();
		});
		it("holds required property dismissals outside the executable list until a different value is supplied", async () => {
			const entry = { title: "צור", uniqueName: "צור", displayName: "צור" };
			const original: ReviewedChange = {
				...place,
				before: null,
				after: {
					entry,
					occurrences: [first],
					identification: null,
				} as unknown as ChangeState,
			};
			let item = await proposal([original], owner);
			item = await updateContribution(
				dismiss(item, [
					{ kind: "property", changeIndex: 0, property: "entry.title" },
				]),
				owner,
			);
			expect(item.state).toBe("open");
			expect(item.changes).toEqual([]);
			expect(item.reviewDraft?.changes[0].after?.occurrences).toEqual([first]);
			expect(item.revisionHistory?.at(-1)?.changes).toEqual([original]);
			expect(reviewStatus(item)).toBe("changes_requested");
			await expect(
				updateContribution(action(item, "approve"), owner),
			).rejects.toThrow("replacements");
			await expect(
				mergeContribution({ id: item.id, version: item.version }, owner),
			).rejects.toThrow("replacements");
			await expect(
				updateContribution(action(item, "run_agent"), owner),
			).rejects.toThrow("assigned");
			expect(mocks.apply).not.toHaveBeenCalled();

			mocks.prepare.mockImplementation(async (_conn, inputs) =>
				inputs.map((change: ChangeInput) => ({
					...original,
					kind: change.kind,
					targetId: change.targetId,
					after: change.after,
				})),
			);
			const submit = (title: string) => ({
				id: item.id,
				version: item.version,
				title: item.title,
				description: item.description,
				evidence: item.evidence,
				changes: [
					{
						kind: original.kind,
						targetId: original.targetId,
						after: {
							entry: { ...entry, title },
							occurrences: [first],
							identification: null,
						},
					},
				],
			});
			await expect(
				editContribution(submit(entry.title), alice),
			).rejects.toThrow("different value");
			item = await editContribution(submit("צור הקדומה"), alice);
			expect(item.reviewDraft).toBeUndefined();
			expect(item.changes[0].after?.entry).toEqual({
				...entry,
				title: "צור הקדומה",
			});
			expect(
				item.revisionHistory?.at(-1)?.reviewDraft?.replacements,
			).toHaveLength(1);
			expect(reviewStatus(item)).toBe("required");
		});
		it("dispatches held review feedback when a replacement is saved on a default-reviewed agent PR", async () => {
			const entry = { title: "צור", uniqueName: "צור", displayName: "צור" };
			const original: ReviewedChange = {
				...place,
				before: null,
				after: { entry, occurrences: [first], identification: null },
			};
			let item = await proposal([original], {
				id: `agent:${OTHER}`,
				name: "Review agent",
				kind: "local_llm",
				isDoradsoft: false,
			});
			item.assignee = { kind: "human", id: "doradsoft", name: "doradsoft" };
			item.provenance = {
				provider: "contribution_agent",
				model: "model",
				promptVersion: "v1",
			};
			mocks.items.set(item.id, structuredClone(item));
			item = await updateContribution(
				dismiss(item, [
					{ kind: "property", changeIndex: 0, property: "entry.title" },
				]),
				owner,
			);
			item = await updateContribution(
				action(item, "request_changes", { body: "Review feedback" }),
				owner,
			);
			const review = item.events.at(-1);
			expect(review?.kind).toBe("changes_requested");
			expect(item.generation).toBeUndefined();
			mocks.prepare.mockImplementation(async (_conn, inputs) =>
				inputs.map((change: ChangeInput) => ({
					...original,
					after: change.after,
				})),
			);
			item = await editContribution(
				{
					id: item.id,
					version: item.version,
					title: item.title,
					description: item.description,
					evidence: item.evidence,
					changes: [
						{
							kind: original.kind,
							targetId: original.targetId,
							after: {
								...original.after,
								entry: { ...entry, title: "צור הקדומה" },
							},
						},
					],
				},
				alice,
			);
			expect(item.reviewDraft).toBeUndefined();
			expect(item.assignee).toEqual({ kind: "local_llm", agentId: OTHER });
			expect(item.generation).toMatchObject({
				status: "queued",
				trigger: "edit",
			});
			expect(item.generation?.triggerEventIds).toContain(review?.id);
			expect(item.events.at(-1)?.agentReviewHandoff?.reviewEventId).toBe(
				review?.id,
			);
		});
		it("checks a replacement before an address claimant can turn a held title into an update", async () => {
			const entry: ReviewedChange = {
				kind: "entry",
				targetId: OTHER,
				before: null,
				labels: {},
				after: {
					title: "כותרת שנדחתה",
					uniqueName: "כתובת-פנויה",
					displayName: "צור",
					entityType: "PLACE",
				},
			};
			let item = await proposal([entry], owner);
			item = await updateContribution(
				dismiss(item, [
					{ kind: "property", changeIndex: 0, property: "title" },
				]),
				owner,
			);
			mocks.prepare.mockClear();
			mocks.prepare.mockResolvedValue([
				{
					kind: "entry_title",
					targetId: ID,
					before: { title: "ערך קיים" },
					after: { title: "כותרת שנדחתה" },
					labels: {},
				},
			]);
			await expect(
				editContribution(
					{
						id: item.id,
						version: item.version,
						title: item.title,
						description: "תיאור מעודכן בלבד",
						evidence: item.evidence,
						changes: [
							{
								kind: entry.kind,
								targetId: entry.targetId,
								after: entry.after,
							},
						],
					},
					alice,
				),
			).rejects.toThrow("different value");
			expect(mocks.prepare).not.toHaveBeenCalled();
			expect(mocks.items.get(item.id)?.reviewDraft).toEqual(item.reviewDraft);
		});

		it("uses ordinary close for final dismissal and reopening cannot grant owner authorship", async () => {
			let item = await proposal();
			item = await updateContribution(action(item, "approve"), owner);
			const old = structuredClone(item);
			item = await updateContribution(
				dismiss(item, [{ kind: "change", changeIndex: 0 }]),
				owner,
			);
			expect(item.state).toBe("closed");
			expect(item.changes).toEqual(old.changes);
			expect(item.evidence).toEqual(old.evidence);
			expect(item.events.slice(-2).map((event) => event.kind)).toEqual([
				"changes_dismissed",
				"closed",
			]);
			expect(item.revisionAuthor).toEqual(old.revisionAuthor);
			expect(mocks.apply).not.toHaveBeenCalled();
			item = await updateContribution(action(item, "reopen"), alice);
			expect(item.revisionAuthor).toEqual(old.revisionAuthor);
			expect(reviewStatus(item)).toBe("required");
			await expect(
				mergeContribution({ id: item.id, version: item.version }, owner),
			).rejects.toThrow("Approval");
		});
		it.each([
			alice,
			{ ...owner, kind: "local_llm" as const },
			{ ...owner, kind: "system" as const },
		])("rejects unauthorized reviewer $kind/$id", async (actor) => {
			const item = await proposal();
			await expect(
				updateContribution(
					dismiss(item, [{ kind: "change", changeIndex: 0 }]),
					actor,
				),
			).rejects.toThrow("Only doradsoft");
			expect(mocks.items.get(item.id)).toEqual(item);
		});
		it.each(["version", "revision"])(
			"rejects stale %s without changing history",
			async (field) => {
				const item = await proposal();
				await expect(
					updateContribution(
						dismiss(item, [{ kind: "change", changeIndex: 0 }], {
							[field]: item[field as "version" | "revision"] - 1,
						}),
						owner,
					),
				).rejects.toThrow(/changed/);
				expect(mocks.items.get(item.id)).toEqual(item);
			},
		);
		it.each(["closed", "merged", "issue", "api", "active_merge"])(
			"rejects dismissal for %s proposals",
			async (state) => {
				const item = await proposal();
				if (state === "closed" || state === "merged") item.state = state;
				if (state === "issue") item.kind = "issue";
				if (state === "api") item.apiVersion = CONTRIBUTION_API_VERSION - 1;
				if (state === "active_merge")
					item.articleLinkMerge = {
						id: OTHER,
						revision: item.revision,
						startedAt: "2026-11-27T00:00:00Z",
					};
				mocks.items.set(item.id, structuredClone(item));
				await expect(
					updateContribution(
						dismiss(item, [{ kind: "change", changeIndex: 0 }]),
						owner,
					),
				).rejects.toThrow();
				expect(mocks.items.get(item.id)).toEqual(item);
			},
		);
		it("rejects a forged replacement payload and malformed selection atomically", async () => {
			const item = await proposal();
			await expect(
				updateContribution(
					dismiss(item, [{ kind: "change", changeIndex: 0 }], { changes: [] }),
					owner,
				),
			).rejects.toThrow("Unsupported field");
			await expect(
				updateContribution(
					dismiss(item, [
						{
							kind: "place_occurrence",
							changeIndex: 0,
							occurrenceKey: "wrong",
						},
					]),
					owner,
				),
			).rejects.toThrow("no longer exists");
			expect(mocks.items.get(item.id)).toEqual(item);
		});
	});
	it("refuses a no-op edit while a merge reservation still owns the current revision", async () => {
		const item = await pr();
		item.articleLinkMerge = {
			id: OTHER,
			revision: item.revision,
			startedAt: "2026-11-17T00:00:00Z",
		};
		mocks.items.set(item.id, structuredClone(item));
		await expect(
			editContribution(
				{
					id: item.id,
					version: item.version,
					title: item.title,
					description: item.description,
					evidence: item.evidence,
					changes: input.changes,
					closeIssue: item.closeIssue,
				},
				alice,
			),
		).rejects.toThrow(/merge|מיזוג/i);
		expect(mocks.items.get(item.id)).toEqual(item);
	});
	it.each(["feedback", "recovery"])(
		"rolls back %s on a real evidence storage error",
		async (operation) => {
			const item = await pr();
			const failure = Object.assign(new Error("Evidence storage unavailable"), {
				code: "ER_LOCK_DEADLOCK",
			});
			mocks.evidence.mockRejectedValueOnce(failure);
			if (operation === "recovery")
				item.apiVersion = CONTRIBUTION_API_VERSION + 1;
			else
				item.articleLinkMerge = {
					id: OTHER,
					revision: item.revision,
					startedAt: "2026-11-17T00:00:00Z",
				};
			mocks.items.set(item.id, structuredClone(item));
			const operationPromise =
				operation === "recovery"
					? recoverContributionSequence(
							{
								id: item.id,
								version: item.version,
								apiVersion: CONTRIBUTION_API_VERSION,
								sequence: [change],
							},
							alice,
						)
					: updateContribution(
							action(item, "comment", { body: "Feedback" }),
							alice,
						);
			await expect(operationPromise).rejects.toBe(failure);
			expect(mocks.items.get(item.id)).toEqual(item);
		},
	);
	it.each([new Error("Source changed"), "untyped refresh failure"])(
		"retains human feedback when an interrupted article merge cannot refresh: %s",
		async (failure) => {
			const item = await pr();
			item.changes = [
				{
					kind: "article_links",
					targetId: "27",
					before: null,
					after: {
						commands: [
							{
								relationshipKey: "primaryPerek",
								action: "replace",
								target: { perekId: 1 },
							},
						],
					},
					labels: {},
				},
			];
			item.articleLinkMerge = {
				id: OTHER,
				revision: item.revision,
				startedAt: "2026-11-17T00:00:00Z",
			};
			mocks.items.set(item.id, structuredClone(item));
			mocks.prepare.mockRejectedValueOnce(failure);
			const result = await updateContribution(
				action(item, "comment", { body: "Please keep this feedback" }),
				alice,
			);
			expect(result.events.at(-1)?.body).toBe("Please keep this feedback");
			expect(result.domainConflict).toBe(
				failure instanceof Error
					? failure.message
					: "Could not refresh the interrupted article merge",
			);
			expect(result.revision).toBe(item.revision + 1);
		},
	);
	it.each([new Error("Evidence moved"), "untyped evidence failure"])(
		"recovers the API vocabulary while preserving evidence repair as a domain conflict: %s",
		async (failure) => {
			const item = await pr();
			item.apiVersion = CONTRIBUTION_API_VERSION + 1;
			mocks.items.set(item.id, structuredClone(item));
			mocks.evidence.mockRejectedValueOnce(failure);
			const result = await recoverContributionSequence(
				{
					id: item.id,
					version: item.version,
					apiVersion: CONTRIBUTION_API_VERSION,
					sequence: [change],
				},
				alice,
			);
			expect(result.apiVersion).toBe(CONTRIBUTION_API_VERSION);
			expect(result.domainConflict).toBe(
				failure instanceof Error
					? failure.message
					: "Structured evidence requires repair",
			);
		},
	);
	it("persists optional issue scope, preserves old-client edits, and refreshes work when scope changes", async () => {
		let item = await createContribution(
			{
				kind: "issue",
				title: "Issue",
				description: "Description",
				evidence,
				assignee: { kind: "local_llm" },
				scope: { kind: "metadata", targetId: ID },
			},
			alice,
		);
		expect(item.scope).toEqual({ kind: "metadata", targetId: ID });
		const originalJob = item.generation?.id;
		const unchanged = await editContribution(
			{
				id: item.id,
				version: item.version,
				title: item.title,
				description: item.description,
				evidence,
			},
			alice,
		);
		expect(unchanged.scope).toEqual(item.scope);
		expect(unchanged.version).toBe(item.version);
		expect(unchanged.generation?.id).toBe(originalJob);
		item = await editContribution(
			{
				id: item.id,
				version: item.version,
				title: item.title,
				description: item.description,
				evidence,
				scope: { kind: "metadata", targetId: OTHER },
			},
			alice,
		);
		expect(item.scope).toEqual({ kind: "metadata", targetId: OTHER });
		expect(item.revision).toBe(2);
		expect(item.revisionHistory?.at(-1)?.scope).toEqual({
			kind: "metadata",
			targetId: ID,
		});
		expect(item.generation).toMatchObject({
			status: "queued",
			trigger: "edit",
		});
		expect(item.generation?.id).not.toBe(originalJob);
		await expect(
			editContribution(
				{
					id: item.id,
					version: 1,
					title: item.title,
					description: item.description,
					evidence,
					scope: null,
				},
				alice,
			),
		).rejects.toThrow("Reload");
		const cleared = await editContribution(
			{
				id: item.id,
				version: item.version,
				title: item.title,
				description: item.description,
				evidence,
				scope: null,
			},
			alice,
		);
		expect(cleared.scope).toBeUndefined();
		expect(cleared.revisionHistory?.at(-1)?.scope).toEqual({
			kind: "metadata",
			targetId: OTHER,
		});
	});
	it("keeps human PRs independent of the linked issue's model scope", async () => {
		const scoped = await createContribution(
			{
				kind: "issue",
				title: "Issue",
				description: "Description",
				scope: { kind: "entry" },
			},
			alice,
		);
		expect(
			await createContribution({ ...input, issueId: scoped.id }, alice),
		).toMatchObject({ kind: "pr", changes: [change] });
		await expect(
			createContribution({ ...input, scope: { kind: "metadata" } }, alice),
		).rejects.toThrow("Only issues");
		const manual = await pr();
		await expect(
			editContribution(
				{
					...input,
					id: manual.id,
					version: manual.version,
					scope: { kind: "metadata" },
				},
				alice,
			),
		).rejects.toThrow("Only issues");
	});
	it.each(["issue", "pr"])(
		"creating an assigned %s queues its implementation task atomically",
		async (kind) => {
			let committed = false;
			mocks.afterTransaction.mockImplementation(async () => {
				committed = true;
			});
			mocks.notify.mockImplementation(() => expect(committed).toBe(true));
			const item = await createContribution(
				{ ...input, kind, assignee: { kind: "local_llm" } },
				alice,
			);
			expect(item.generation).toMatchObject({
				status: "queued",
				task: kind === "issue" ? "issue_implementation" : "pr_resolution",
				agentId: ID,
				agentVersion: 1,
				bundleVersion: "agents-v1",
				trigger: "assignment",
				attempts: 0,
			});
			expect(item.events.at(-1)?.run?.jobId).toBe(item.generation?.id);
			expect(mocks.notify).toHaveBeenCalledOnce();
			expect(mocks.apply).not.toHaveBeenCalled();
		},
	);
	it("human feedback replaces the old lease and retains pending trigger IDs without loops from model replies", async () => {
		let item = await createContribution(
			{ ...input, assignee: { kind: "local_llm" } },
			alice,
		);
		const previousId = item.generation?.id;
		item = await updateContribution(
			action(item, "comment", { body: "Fix this fact" }),
			alice,
		);
		expect(item.generation?.id).not.toBe(previousId);
		const feedback = item.events
			.filter((event) => event.kind === "comment")
			.at(-1);
		expect(item.generation?.triggerEventIds).toContain(feedback?.id);
		expect(item.revision).toBe(1);
		const request = structuredClone(item.generation);
		item = await updateContribution(
			action(item, "comment", { body: "Working on it" }),
			{ ...alice, kind: "local_llm" },
		);
		expect(item.generation).toEqual(request);
	});
	it("owner change requests enqueue feedback while approval alone does not launch another pass", async () => {
		let item = await createContribution(
			{ ...input, assignee: { kind: "aws_llm" } },
			alice,
		);
		item = await updateContribution(
			action(item, "request_changes", { body: "Please correct the date" }),
			owner,
		);
		const jobId = item.generation?.id;
		const review = item.events.at(-2);
		expect(review).toMatchObject({ kind: "changes_requested", actor: owner });
		expect(item.generation?.triggerEventIds).toContain(review?.id);
		expect(item.events.at(-1)).toMatchObject({
			kind: "generation_queued",
			run: { jobId, agentId: ID },
			agentReviewHandoff: {
				reviewEventId: review?.id,
				agentName: "Review agent",
				enqueued: true,
			},
		});
		item = await updateContribution(action(item, "approve"), owner);
		expect(item.generation?.id).toBe(jobId);
	});
	it("keeps a review handoff on jobs that replace the in-flight work", async () => {
		let item = await createContribution(
			{ ...input, assignee: { kind: "local_llm" } },
			alice,
		);
		item = await updateContribution(action(item, "request_changes"), owner);
		const first = item.events.at(-1);
		item = await updateContribution(
			action(item, "comment", { body: "More review context" }),
			owner,
		);
		expect(item.generation?.id).not.toBe(first?.run?.jobId);
		expect(item.events.at(-1)?.agentReviewHandoff).toEqual(
			first?.agentReviewHandoff,
		);
		expect(item.events.at(-1)?.run?.jobId).toBe(item.generation?.id);
	});
	describe("return review feedback to the generating agent", () => {
		async function generatedPr() {
			const item = await createContribution(
				{
					...input,
					assignee: { kind: "human", id: "doradsoft", name: "doradsoft" },
				},
				{
					id: `agent:${OTHER}`,
					name: "Review agent",
					kind: "local_llm",
					isDoradsoft: false,
				},
				{
					provider: "contribution_agent",
					promptVersion: "agents-v1",
					model: "model",
				},
			);
			expect(item.generation).toBeUndefined();
			return item;
		}

		it("assigns the default-reviewed PR back to its author on request changes", async () => {
			const item = await generatedPr();
			const reviewed = await updateContribution(
				action(item, "request_changes", { body: "Review feedback" }),
				owner,
			);
			expect(reviewed.assignee).toEqual({ kind: "local_llm", agentId: OTHER });
			expect(mocks.agent).toHaveBeenLastCalledWith({}, reviewed.assignee, true);
			expect(reviewed.generation).toMatchObject({
				agentId: OTHER,
				status: "queued",
				task: "pr_resolution",
			});
			expect(reviewed.events.at(-2)).toMatchObject({
				kind: "changes_requested",
				body: "Review feedback",
				actor: owner,
			});
			expect(reviewed.events.at(-1)?.agentReviewHandoff?.reviewEventId).toBe(
				reviewed.events.at(-2)?.id,
			);
			expect(mocks.notify).toHaveBeenCalledOnce();
		});

		it("preserves an explicit assignment to doradsoft", async () => {
			let item = await generatedPr();
			item = await updateContribution(
				action(item, "assign", { assignee: item.assignee }),
				owner,
			);
			const reviewed = await updateContribution(
				action(item, "request_changes"),
				owner,
			);
			expect(reviewed.assignee.kind).toBe("human");
			expect(reviewed.generation).toBeUndefined();
			expect(reviewed.events.at(-1)?.kind).toBe("changes_requested");
		});

		it("saves a review when its generating agent is unavailable", async () => {
			const item = await generatedPr();
			mocks.agent.mockRejectedValueOnce(
				new Error("Registered agent not found"),
			);
			const reviewed = await updateContribution(
				action(item, "request_changes"),
				owner,
			);
			expect(reviewed.assignee.kind).toBe("human");
			expect(reviewed.generation).toBeUndefined();
			expect(reviewed.events.at(-1)?.kind).toBe("changes_requested");
		});

		it("redispatches an existing unsent request once without adding a review", async () => {
			const item = await generatedPr();
			mocks.agent.mockRejectedValueOnce(
				new Error("Registered agent not found"),
			);
			const unsent = await updateContribution(
				action(item, "request_changes", { body: "Improve the description" }),
				owner,
			);
			const review = unsent.events.at(-1);
			expect(retryableContributionReview(unsent)).toEqual(review);
			const retry = action(unsent, "redispatch_review", {
				reviewEventId: review?.id,
			});
			const sent = await updateContribution(retry, owner);
			expect(sent.generation).toMatchObject({
				status: "queued",
				trigger: "manual",
				triggerEventIds: [review?.id],
			});
			expect(sent.events.slice(0, -1)).toEqual(unsent.events);
			expect(sent.events.at(-1)?.agentReviewHandoff).toMatchObject({
				reviewEventId: review?.id,
				enqueued: true,
			});
			expect(sent.revision).toBe(unsent.revision);
			expect(retryableContributionReview(sent)).toBeUndefined();
			await expect(updateContribution(retry, owner)).resolves.toEqual(sent);
			expect(mocks.notify).toHaveBeenCalledOnce();
		});

		it("rejects redispatch by other contributors or for a superseded review", async () => {
			const item = await generatedPr();
			mocks.agent.mockRejectedValueOnce(
				new Error("Registered agent not found"),
			);
			const unsent = await updateContribution(
				action(item, "request_changes"),
				owner,
			);
			const reviewEventId = unsent.events.at(-1)?.id;
			await expect(
				updateContribution(
					action(unsent, "redispatch_review", { reviewEventId }),
					alice,
				),
			).rejects.toThrow("רק doradsoft");
			const approved = await updateContribution(
				action(unsent, "approve"),
				owner,
			);
			expect(retryableContributionReview(approved)).toBeUndefined();
			await expect(
				updateContribution(
					action(approved, "redispatch_review", { reviewEventId }),
					owner,
				),
			).rejects.toThrow("אינה זמינה לשליחה");
			expect(mocks.notify).not.toHaveBeenCalled();
		});

		it("leaves an unsent review available when its originating agent is missing", async () => {
			const item = await generatedPr();
			mocks.agent.mockRejectedValueOnce(
				new Error("Registered agent not found"),
			);
			const unsent = await updateContribution(
				action(item, "request_changes"),
				owner,
			);
			const original = retryableContributionReview(unsent);
			mocks.agent.mockRejectedValueOnce(
				new Error("Registered agent not found"),
			);
			await expect(
				updateContribution(
					action(unsent, "redispatch_review", { reviewEventId: original?.id }),
					owner,
				),
			).rejects.toThrow("לשייך את ההצעה לסוכן זמין");
			expect(mocks.items.get(item.id)).toEqual(unsent);
			expect(mocks.notify).not.toHaveBeenCalled();
		});

		it("requires incompatible changes to be repaired before dispatch", async () => {
			const item = await generatedPr();
			mocks.agent.mockRejectedValueOnce(
				new Error("Registered agent not found"),
			);
			const unsent = await updateContribution(
				action(item, "request_changes"),
				owner,
			);
			const reviewEventId = retryableContributionReview(unsent)?.id;
			const incompatible = {
				...unsent,
				apiVersion: CONTRIBUTION_API_VERSION + 1,
			};
			mocks.items.set(item.id, structuredClone(incompatible));
			expect(retryableContributionReview(incompatible)).toBeUndefined();
			await expect(
				updateContribution(
					action(incompatible, "redispatch_review", { reviewEventId }),
					owner,
				),
			).rejects.toThrow("אינה זמינה לשליחה");
			expect(mocks.notify).not.toHaveBeenCalled();
		});

		it("records a blocked handoff without claiming it was sent", async () => {
			const item = await generatedPr();
			mocks.agent.mockResolvedValueOnce({
				id: OTHER,
				name: "Review agent",
				provider: "local_llm",
				model: "model",
				enabled: false,
				installedVersion: "agents-v1",
				bundleHash: "a".repeat(64),
			});
			const reviewed = await updateContribution(
				action(item, "request_changes"),
				owner,
			);
			expect(reviewed.generation?.status).toBe("needs_input");
			expect(reviewed.events.at(-1)).toMatchObject({
				kind: "generation_queued",
				body: expect.stringContaining("הסוכן מושבת"),
				agentReviewHandoff: { enqueued: false },
			});
			expect(mocks.notify).not.toHaveBeenCalled();
		});
	});
	it("explicit reassignment/rerun refreshes work, and closing/unassigning revokes it", async () => {
		let item = await createContribution(
			{ ...input, assignee: { kind: "local_llm" } },
			alice,
		);
		const first = item.generation?.id;
		item = await updateContribution(
			action(item, "assign", { assignee: item.assignee }),
			alice,
		);
		expect(item.generation?.id).not.toBe(first);
		item = await updateContribution(action(item, "run_agent"), alice);
		expect(item.generation?.trigger).toBe("manual");
		item = await updateContribution(action(item, "close"), alice);
		expect(item.generation?.status).toBe("cancelled");
		item = await updateContribution(action(item, "reopen"), alice);
		expect(item.generation).toMatchObject({
			status: "queued",
			trigger: "reopen",
		});
		item = await updateContribution(
			action(item, "assign", { assignee: { kind: "unassigned" } }),
			alice,
		);
		expect(item.generation?.status).toBe("cancelled");
		await expect(
			updateContribution(action(item, "run_agent"), alice),
		).rejects.toThrow("assigned");
	});
	it.each(["disabled", "missing model"])(
		"saves assignments needing %s configuration without pretending to execute",
		async (reason) => {
			mocks.agent.mockResolvedValue({
				id: ID,
				version: 1,
				provider: "aws_llm",
				model: reason === "missing model" ? null : "model",
				enabled: reason !== "disabled",
				installedVersion: "v1",
				bundleHash: "a".repeat(64),
			});
			const item = await createContribution(
				{
					kind: "issue",
					title: "Issue",
					description: "Implement",
					assignee: { kind: "aws_llm" },
				},
				alice,
			);
			expect(item.generation?.status).toBe("needs_input");
			expect(item.generation?.error).toBeTruthy();
			expect(mocks.notify).not.toHaveBeenCalled();
		},
	);
	it("a model-authored no-op response retains approval, while an actual revision records fresh model authorship", async () => {
		let item = await pr();
		item = await updateContribution(action(item, "approve"), owner);
		const modelActor: Contributor = {
			id: "agent:model",
			name: "Local reviewer",
			kind: "local_llm",
			isDoradsoft: false,
		};
		const prior = structuredClone(item);
		expect(
			await applyContributionAgentRevision({} as never, item, {}, modelActor),
		).toBe(false);
		expect(item).toEqual(prior);
		expect(
			await applyContributionAgentRevision(
				{} as never,
				item,
				{ description: "Corrected explanation" },
				modelActor,
			),
		).toBe(true);
		expect(item.revision).toBe(2);
		expect(item.revisionAuthor).toEqual(modelActor);
		expect(item.revisionHistory?.at(-1)?.description).toBe(prior.description);
		expect(
			item.events.find((event) => event.kind === "approved")?.snapshot
				?.revision,
		).toBe(1);
		await expect(
			applyContributionAgentRevision({} as never, item, {}, owner),
		).rejects.toThrow("model authorship");
		item.state = "closed";
		await expect(
			applyContributionAgentRevision({} as never, item, {}, modelActor),
		).rejects.toThrow("open PR");
	});
	it("description-only edits preserve a successful API migration that retired all operations", async () => {
		let item = await pr();
		item.changes = [];
		item.apiMigration = {
			id: ID,
			status: "succeeded",
			from: 3,
			to: CONTRIBUTION_API_VERSION,
			at: new Date().toISOString(),
			steps: [],
			error: null,
			sequence: JSON.stringify([change]),
		};
		mocks.items.set(item.id, structuredClone(item));
		item = await editContribution(
			{
				...input,
				id: item.id,
				version: item.version,
				changes: [],
				description: "Obsolete request explained",
			},
			alice,
		);
		expect(item.changes).toEqual([]);
		expect(item.apiMigration?.status).toBe("succeeded");
		const modelActor: Contributor = {
			id: "agent",
			name: "Agent",
			kind: "local_llm",
			isDoradsoft: false,
		};
		expect(
			await applyContributionAgentRevision(
				{} as never,
				item,
				{ description: "Further explanation" },
				modelActor,
			),
		).toBe(true);
		expect(item.changes).toEqual([]);
		expect(item.apiMigration?.status).toBe("succeeded");
		await expect(
			applyContributionAgentRevision(
				{} as never,
				item,
				{ evidence: [] },
				modelActor,
			),
		).rejects.toThrow("evidence");
	});
	it.each(["title", "description"] as const)(
		"preserves only server-constrained %s bytes through a model revision",
		async (field) => {
			const item = await pr();
			const actor: Contributor = {
				id: "agent",
				name: "Agent",
				kind: "local_llm",
				isDoradsoft: false,
			};
			const exact = "  קוֹד 😀\n ";
			expect(
				await applyContributionAgentRevision(
					{} as never,
					item,
					{ [field]: exact },
					actor,
					{ verbatimFields: [field] },
				),
			).toBe(true);
			expect(item[field]).toBe(exact);
			const previous = structuredClone(item);
			await expect(
				applyContributionAgentRevision(
					{} as never,
					item,
					{ [field]: `x${" ".repeat(field === "title" ? 255 : 20000)}` },
					actor,
					{ verbatimFields: [field] },
				),
			).rejects.toThrow("maximum length");
			expect(item).toEqual(previous);
		},
	);
	it("manual raw recovery atomically replaces failed assigned work and wakes it after commit", async () => {
		let item = await createContribution(
			{ ...input, assignee: { kind: "local_llm" } },
			alice,
		);
		item.apiVersion = CONTRIBUTION_API_VERSION + 1;
		if (!item.generation) throw new Error("Missing assigned task");
		item.generation.status = "failed";
		const previousJob = item.generation.id;
		mocks.items.set(item.id, structuredClone(item));
		mocks.notify.mockClear();
		item = await recoverContributionSequence(
			{
				id: item.id,
				version: item.version,
				apiVersion: CONTRIBUTION_API_VERSION,
				sequence: [change],
			},
			alice,
		);
		expect(item.generation).toMatchObject({
			status: "queued",
			trigger: "edit",
			task: "pr_resolution",
		});
		expect(item.generation?.id).not.toBe(previousJob);
		expect(item.generation?.triggerEventIds).toContain(
			item.events.filter((event) => event.kind === "edited").at(-1)?.id,
		);
		expect(mocks.notify).toHaveBeenCalledOnce();
	});
	it("legacy generation cannot strip versioned agent metadata from an already modern task", async () => {
		const item = await createContribution(
			{
				kind: "issue",
				title: "Issue",
				description: "Implement",
				evidence,
				assignee: { kind: "local_llm" },
			},
			alice,
		);
		if (!item.generation) throw new Error("Missing assigned task");
		item.generation.status = "completed";
		mocks.items.set(item.id, structuredClone(item));
		await expect(
			updateContribution(action(item, "queue_generation"), alice),
		).rejects.toThrow("run_agent");
		expect(mocks.items.get(item.id)?.generation).toEqual(item.generation);
	});
	it("retains immutable authored snapshots and the exact proposal attached to an approval", async () => {
		let item = await pr();
		item = await updateContribution(action(item, "approve"), owner);
		const approval = structuredClone(item.events.at(-1)?.snapshot);
		const edited = await editContribution(
			{
				...input,
				id: item.id,
				version: item.version,
				description: "Changed description",
				evidence: [{ citation: "Other source", quote: "Other quote" }],
			},
			alice,
		);
		expect(edited.revisionHistory?.[0]).toMatchObject({
			revision: 1,
			description: input.description,
			evidence,
			changes: [change],
		});
		expect(
			edited.events.find((event) => event.kind === "approved")?.snapshot,
		).toEqual(approval);
		expect(
			edited.events.find((event) => event.kind === "approved")?.snapshot
				?.evidence,
		).toEqual(evidence);
		expect(edited.description).toBe("Changed description");
	});
	it("saves assignee-only edits without invalidating a reviewed revision", async () => {
		let item = await pr();
		item = await updateContribution(action(item, "approve"), owner);
		const assigned = await editContribution(
			{
				...input,
				id: item.id,
				version: item.version,
				assignee: { kind: "local_llm" },
			},
			alice,
		);
		expect(assigned.assignee.kind).toBe("local_llm");
		expect(assigned.revision).toBe(item.revision);
		expect(assigned.events.at(-2)?.kind).toBe("assigned");
		expect(assigned.events.at(-1)?.kind).toBe("generation_queued");
		await expect(
			mergeContribution({ id: assigned.id, version: assigned.version }, alice),
		).rejects.toThrow(/agent|סוכן/i);
		const released = await updateContribution(
			action(assigned, "assign", { assignee: { kind: "unassigned" } }),
			alice,
		);
		await expect(
			mergeContribution({ id: released.id, version: released.version }, alice),
		).resolves.toMatchObject({ state: "merged" });
	});
	it("preserves pre-upgrade explicit worker requests, duplicate protection and lost-lease recovery", async () => {
		let item = await createContribution(
			{
				kind: "issue",
				title: "Issue",
				description: "Saved source",
				evidence,
				assignee: { kind: "unassigned" },
			},
			alice,
		);
		// This fixture represents a persisted assignment from before automatic work.
		item.assignee = { kind: "local_llm" };
		mocks.items.set(item.id, structuredClone(item));
		item = await updateContribution(action(item, "queue_generation"), alice);
		expect(item.generation).toMatchObject({
			status: "queued",
			attempts: 0,
			requestedBy: alice.id,
			apiVersion: CONTRIBUTION_API_VERSION,
		});
		expect(item.events.at(-1)?.kind).toBe("generation_queued");
		await expect(
			updateContribution(action(item, "queue_generation"), alice),
		).rejects.toThrow("already queued");
		if (!item.generation) throw new Error("Missing fixture generation");
		item.generation.status = "running";
		item.generation.leaseExpiresAt = new Date(Date.now() + 60000).toISOString();
		mocks.items.set(item.id, structuredClone(item));
		await expect(
			updateContribution(action(item, "queue_generation"), alice),
		).rejects.toThrow("already queued");
		item.generation.leaseExpiresAt = "2000-01-01T00:00:00Z";
		mocks.items.set(item.id, structuredClone(item));
		const retry = await updateContribution(
			action(item, "queue_generation"),
			alice,
		);
		expect(retry.generation?.id).not.toBe(item.generation.id);
		expect(retry.generation?.attempts).toBe(0);
		expect(mocks.apply).not.toHaveBeenCalled();
	});
	it.each(["no evidence", "human assignee", "model actor", "closed", "pr"])(
		"rejects unsuitable worker requests: %s",
		async (reason) => {
			const item = await createContribution(
				{
					kind: "issue",
					title: "Issue",
					description: "Description",
					evidence: reason === "no evidence" ? [] : evidence,
					assignee: { kind: "local_llm" },
				},
				alice,
			);
			if (reason === "human assignee") item.assignee = { kind: "unassigned" };
			if (reason === "closed") item.state = "closed";
			if (reason === "pr") item.kind = "pr";
			mocks.items.set(item.id, structuredClone(item));
			const generation = structuredClone(item.generation);
			await expect(
				updateContribution(
					action(item, "queue_generation"),
					reason === "model actor" ? { ...alice, kind: "local_llm" } : alice,
				),
			).rejects.toThrow();
			expect(mocks.items.get(item.id)?.generation).toEqual(generation);
		},
	);
	it("creates an issue without touching content and records assignment", async () => {
		const value = await createContribution(
			{
				kind: "issue",
				title: " Issue ",
				description: " Description ",
				assignee: { kind: "local_llm" },
			},
			alice,
		);
		expect(value).toMatchObject({
			kind: "issue",
			title: "Issue",
			assignee: { kind: "local_llm" },
			author: alice,
		});
		expect(value.events[0].kind).toBe("created");
		expect(mocks.apply).not.toHaveBeenCalled();
	});
	it("ignores forged author and approval properties from the request", async () => {
		const value = await createContribution(
			{ ...input, author: owner, approved: true },
			alice,
		);
		expect(value.author).toEqual(alice);
		expect(value.events).toHaveLength(1);
	});
	it.each([
		{ ...input, kind: "unknown" },
		{ ...input, evidence: [] },
		{ ...input, kind: "issue", issueId: ID },
	])("rejects malformed creation %j", async (value) => {
		await expect(createContribution(value, alice)).rejects.toThrow();
		expect(mocks.items.size).toBe(0);
	});
	it("only links PRs to open issues", async () => {
		const item = await issue();
		const value = await createContribution(
			{ ...input, issueId: item.id, issueVersion: item.version },
			alice,
		);
		expect(value.issueId).toBe(item.id);
		const closed = await updateContribution(action(item, "close"), alice);
		await expect(
			createContribution({ ...input, issueId: closed.id }, alice),
		).rejects.toThrow("open");
	});
	it("rejects a stale linked issue version", async () => {
		const item = await issue();
		await expect(
			createContribution(
				{ ...input, issueId: item.id, issueVersion: 99 },
				alice,
			),
		).rejects.toThrow("Reload");
	});
	it("stores comments without changing the review revision", async () => {
		const item = await pr();
		const updated = await updateContribution(
			action(item, "comment", { body: " New information " }),
			alice,
		);
		expect(updated.events.at(-1)?.body).toBe("New information");
		expect(updated.revision).toBe(1);
	});
	it("assigns all four supported categories", async () => {
		let item = await issue();
		for (const assignee of [
			{ kind: "human", id: "bob", name: "Bob" },
			{ kind: "aws_llm" },
			{ kind: "local_llm" },
			{ kind: "unassigned" },
		]) {
			item = await updateContribution(
				action(item, "assign", { assignee }),
				alice,
			);
			expect(item.assignee).toEqual(assignee);
			expect(item.events.some((event) => event.kind === "assigned")).toBe(true);
			if (assignee.kind.endsWith("llm"))
				expect(item.generation?.status).toBe("queued");
		}
	});
	it("rejects stale updates", async () => {
		const item = await issue();
		await updateContribution(
			action(item, "comment", { body: "Comment" }),
			alice,
		);
		await expect(
			updateContribution(action(item, "close"), alice),
		).rejects.toThrow("Reload");
	});
	it("closes and reopens with a fresh review revision", async () => {
		let item = await pr();
		item = await updateContribution(action(item, "close"), alice);
		await expect(
			updateContribution(
				action(item, "assign", { assignee: { kind: "unassigned" } }),
				alice,
			),
		).rejects.toThrow("open");
		await expect(
			updateContribution(action(item, "close"), alice),
		).rejects.toThrow("already");
		item = await updateContribution(action(item, "reopen"), alice);
		expect(item.revision).toBe(2);
		await expect(
			updateContribution(action(item, "reopen"), alice),
		).rejects.toThrow("closed");
	});
	it("only accepts supported lifecycle actions", async () => {
		const item = await issue();
		await expect(
			updateContribution(action(item, "delete_everything"), owner),
		).rejects.toThrow("Unsupported");
	});
	it("limits reviews to owner humans on open PRs", async () => {
		const item = await pr();
		await expect(
			updateContribution(action(item, "approve"), alice),
		).rejects.toThrow("doradsoft");
		await expect(
			updateContribution(action(item, "approve"), {
				...owner,
				kind: "local_llm",
			}),
		).rejects.toThrow("doradsoft");
		const other = await issue();
		await expect(
			updateContribution(action(other, "approve"), owner),
		).rejects.toThrow("open PRs");
	});
	it("records approval and a later request for changes", async () => {
		let item = await pr();
		item = await updateContribution(
			action(item, "approve", { body: " Approved " }),
			owner,
		);
		expect(item.events.at(-1)).toMatchObject({
			kind: "approved",
			body: "Approved",
			revision: 1,
		});
		item = await updateContribution(action(item, "request_changes"), owner);
		await expect(
			mergeContribution({ id: item.id, version: item.version }, owner),
		).rejects.toThrow("Approval");
	});
	it("edits invalidate prior approvals while no-op edits preserve them", async () => {
		let item = await pr();
		item = await updateContribution(action(item, "approve"), owner);
		const unchanged = await editContribution(
			{ ...input, id: item.id, version: item.version },
			alice,
		);
		expect(unchanged.version).toBe(item.version);
		item = await editContribution(
			{ ...input, title: "Revised", id: item.id, version: item.version },
			alice,
		);
		expect(item.revision).toBe(2);
		await expect(
			mergeContribution({ id: item.id, version: item.version }, owner),
		).rejects.toThrow("Approval");
	});
	it("rejects edits without evidence or after closure", async () => {
		const item = await pr();
		await expect(
			editContribution(
				{ ...input, evidence: [], id: item.id, version: item.version },
				alice,
			),
		).rejects.toThrow("evidence");
		const closed = await updateContribution(action(item, "close"), alice);
		await expect(
			editContribution(
				{ ...input, id: closed.id, version: closed.version },
				alice,
			),
		).rejects.toThrow("Reopen");
	});
	it("records issue edits without preparing changes", async () => {
		const item = await issue();
		const updated = await editContribution(
			{
				id: item.id,
				version: item.version,
				title: "New issue",
				description: "Updated",
				evidence,
			},
			alice,
		);
		expect(updated.title).toBe("New issue");
		expect(updated.changes).toEqual([]);
	});
	it("requires approval and rejects moved targets before calling any API operation", async () => {
		let item = await pr();
		await expect(
			mergeContribution({ id: item.id, version: item.version }, alice),
		).rejects.toThrow("Approval");
		item = await updateContribution(action(item, "approve"), owner);
		mocks.read.mockResolvedValue({ displayName: "someone else's save" });
		await expect(
			mergeContribution({ id: item.id, version: item.version }, alice),
		).rejects.toThrow("Conflict");
		expect(mocks.apply).not.toHaveBeenCalled();
	});
	it("does not conflict a pre-polygon place proposal when the upgraded row reads polygon null", async () => {
		const item = await pr(owner);
		const before = {
			placeId: ID,
			modernName: "City",
			latitude: 31.5,
			longitude: 35.2,
			altGroupId: null,
		};
		item.changes = [
			{
				...change,
				kind: "place",
				before,
				after: { ...before, modernName: "Updated city" },
				sourceTarget: {
					kind: "place_identification",
					id: OTHER,
					state: before,
				},
			},
		];
		mocks.items.set(item.id, structuredClone(item));
		mocks.read.mockResolvedValue({ ...before, polygon: null });
		mocks.sourceFact.mockResolvedValue({ ...before, polygon: null });

		const merged = await mergeContribution(
			{ id: item.id, version: item.version },
			owner,
		);

		expect(merged.state).toBe("merged");
		expect(mocks.apply).toHaveBeenCalledWith(
			expect.anything(),
			item.changes[0],
			`contribution-pr:${item.number}`,
		);
	});
	it("does not conflict a cited unchanged pin when a legacy snapshot stores decimal strings", async () => {
		const item = await pr(owner);
		const legacySnapshot = {
			placeId: OTHER,
			modernName: "City",
			latitude: "31.50000000",
			longitude: "35.20000000",
			altGroupId: null,
		};
		item.changes = [
			{
				kind: "source_reference",
				targetId: ID,
				before: null,
				after: {
					targetKind: "place_identification",
					targetId: OTHER,
					sourceType: "other",
					perekId: null,
					pasukNumber: null,
					perushId: null,
					sourceText: "source",
				},
				labels: {},
				sourceTarget: {
					kind: "place_identification",
					id: OTHER,
					state: legacySnapshot,
				},
			},
		];
		mocks.items.set(item.id, structuredClone(item));
		mocks.read.mockResolvedValue(null);
		mocks.sourceFact.mockResolvedValue({
			...legacySnapshot,
			latitude: 31.5,
			longitude: 35.2,
			polygon: null,
		});

		const merged = await mergeContribution(
			{ id: item.id, version: item.version },
			owner,
		);

		expect(merged.state).toBe("merged");
		expect(mocks.apply).toHaveBeenCalledWith(
			expect.anything(),
			item.changes[0],
			`contribution-pr:${item.number}`,
		);
	});
	it("still conflicts a cited pin when decimal-string coordinates numerically differ", async () => {
		const item = await pr(owner);
		const legacySnapshot = {
			placeId: OTHER,
			modernName: "City",
			latitude: "31.50000000",
			longitude: "35.20000001",
			altGroupId: null,
		};
		item.changes = [
			{
				kind: "source_reference",
				targetId: ID,
				before: null,
				after: {
					targetKind: "place_identification",
					targetId: OTHER,
					sourceType: "other",
					perekId: null,
					pasukNumber: null,
					perushId: null,
					sourceText: "source",
				},
				labels: {},
				sourceTarget: {
					kind: "place_identification",
					id: OTHER,
					state: legacySnapshot,
				},
			},
		];
		mocks.items.set(item.id, structuredClone(item));
		mocks.read.mockResolvedValue(null);
		mocks.sourceFact.mockResolvedValue({
			...legacySnapshot,
			latitude: 31.5,
			longitude: 35.2,
			polygon: null,
		});

		await expect(
			mergeContribution({ id: item.id, version: item.version }, owner),
		).rejects.toThrow("cited fact changed");
		expect(mocks.apply).not.toHaveBeenCalled();
	});
	it("rejects an authored edit between migration preflight and content locking", async () => {
		const item = await pr(owner);
		mocks.afterTransaction.mockImplementationOnce(() => {
			const edited = mocks.items.get(item.id);
			if (!edited) throw new Error("Missing fixture");
			edited.version++;
			edited.revision++;
			edited.revisionAuthor = alice;
			edited.description = "Concurrent authored edit";
		});
		await expect(
			mergeContribution({ id: item.id, version: item.version }, owner),
		).rejects.toThrow("Reload");
		expect(mocks.apply).not.toHaveBeenCalled();
		expect(mocks.items.get(item.id)?.description).toBe(
			"Concurrent authored edit",
		);
	});
	it("retains an automatic API upgrade when the later content transaction fails", async () => {
		const item = await pr(owner);
		item.apiVersion = 2;
		mocks.items.set(item.id, structuredClone(item));
		mocks.apply.mockRejectedValue(new Error("FK failure"));
		await expect(
			mergeContribution({ id: item.id, version: item.version }, owner),
		).rejects.toThrow("FK failure");
		const saved = mocks.items.get(item.id);
		expect(saved?.apiVersion).toBe(CONTRIBUTION_API_VERSION);
		expect(saved?.apiMigration?.status).toBe("succeeded");
		expect(saved?.revision).toBe(item.revision);
		expect(saved?.events).toEqual(item.events);
		expect(saved?.state).toBe("open");
	});
	it("applies an approved operation and invalidates only after commit", async () => {
		let item = await pr();
		item = await updateContribution(action(item, "approve"), owner);
		const merged = await mergeContribution(
			{ id: item.id, version: item.version },
			alice,
		);
		expect(merged.state).toBe("merged");
		expect(mocks.apply).toHaveBeenCalledWith(
			expect.anything(),
			change,
			`contribution-pr:${item.number}`,
		);
		expect(mocks.entities).toHaveBeenCalledWith([ID]);
		expect(mocks.revalidate).toHaveBeenCalledWith([]);
	});
	it("allows owner-authored PRs without reviews and closes linked issues", async () => {
		const linked = await issue();
		const item = await createContribution(
			{ ...input, issueId: linked.id },
			owner,
		);
		await mergeContribution({ id: item.id, version: item.version }, owner);
		expect(mocks.items.get(linked.id)?.state).toBe("closed");
		expect(mocks.lockedReads.slice(-2)).toEqual([linked.id, item.id]);
	});
	it("requires review when another editor changes an owner-authored PR", async () => {
		const original = await pr(owner);
		const edited = await editContribution(
			{
				...input,
				id: original.id,
				version: original.version,
				title: "Edited by Alice",
			},
			alice,
		);
		expect(edited.author.isDoradsoft).toBe(true);
		expect(edited.revisionAuthor).toEqual(alice);
		await expect(
			mergeContribution({ id: edited.id, version: edited.version }, alice),
		).rejects.toThrow("Approval from doradsoft");
	});
	it("preserves a committed merge and invalidates pedia if cache-target resolution fails", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const item = await pr(owner);
		mocks.entities.mockRejectedValueOnce(new Error("unavailable"));
		expect(
			(await mergeContribution({ id: item.id, version: item.version }, owner))
				.state,
		).toBe("merged");
		expect(mocks.items.get(item.id)?.state).toBe("merged");
		expect(mocks.revalidate).toHaveBeenLastCalledWith([
			{ path: "/pedia/[slug]", type: "page" },
		]);
		log.mockRestore();
	});
	it("cancels legacy queued work when its PR merges without an agent assignee", async () => {
		const item = await createContribution(
			{ ...input, assignee: { kind: "local_llm" } },
			owner,
		);
		item.assignee = { kind: "unassigned" };
		mocks.items.set(item.id, structuredClone(item));
		const merged = await mergeContribution(
			{ id: item.id, version: item.version },
			owner,
		);
		expect(merged).toMatchObject({
			state: "merged",
			generation: { id: item.generation?.id, status: "cancelled" },
		});
	});
	it("respects the choice to leave the source issue open", async () => {
		const linked = await issue();
		const item = await createContribution(
			{ ...input, issueId: linked.id, closeIssue: false },
			owner,
		);
		await mergeContribution({ id: item.id, version: item.version }, owner);
		expect(mocks.items.get(linked.id)?.state).toBe("open");
		expect(mocks.lockedReads.slice(-2)).toEqual([linked.id, item.id]);
	});
	it("keeps an already-closed source issue unchanged", async () => {
		let linked = await issue();
		const item = await createContribution(
			{ ...input, issueId: linked.id },
			owner,
		);
		linked = await updateContribution(action(linked, "close"), alice);
		await mergeContribution({ id: item.id, version: item.version }, owner);
		expect(mocks.items.get(linked.id)?.version).toBe(linked.version);
	});
	it("retains an open PR when a typed operation fails", async () => {
		const item = await pr(owner);
		mocks.apply.mockRejectedValue(new Error("FK failure"));
		await expect(
			mergeContribution({ id: item.id, version: item.version }, owner),
		).rejects.toThrow("FK failure");
		expect(mocks.items.get(item.id)?.state).toBe("open");
		expect(mocks.revalidate).not.toHaveBeenCalled();
	});
	it("resolves old and new people, places, and entry cache targets", async () => {
		const item = await pr(owner);
		item.changes = [
			{
				...change,
				kind: "place",
				before: { placeId: ID },
				after: { placeId: OTHER },
			},
			{
				...change,
				kind: "parent_child",
				targetId: OTHER,
				before: { parentId: ID, childId: OTHER },
				after: { parentId: OTHER, childId: ID },
			},
			{
				...change,
				kind: "entry",
				targetId: "00000000-0000-4000-8000-000000000003",
				before: null,
				after: { title: "New" },
			},
		];
		mocks.items.set(item.id, item);
		mocks.read.mockImplementation(
			async (_conn, kind, target) =>
				item.changes.find((c) => c.kind === kind && c.targetId === target)
					?.before,
		);
		mocks.query.mockResolvedValue([{ entity_id: OTHER }]);
		await mergeContribution({ id: item.id, version: item.version }, owner);
		expect(mocks.people).toHaveBeenCalledWith(
			expect.arrayContaining([ID, OTHER]),
		);
		expect(mocks.entities).toHaveBeenCalledWith([OTHER]);
		expect(mocks.entries).toHaveBeenCalledWith([item.changes[2].targetId]);
	});
	it("enforces event and optimistic-version bounds", async () => {
		const item = await issue();
		item.events = Array(1000).fill(item.events[0]);
		expect(() => addEvent(item, alice, "comment", "excess")).toThrow("limit");
		expect(() =>
			addEvent(item, owner, "approved", "final review"),
		).not.toThrow();
		for (const version of [NaN, 1.2, "1", undefined])
			expect(() => assertVersion(item, version)).toThrow("Reload");
	});
});

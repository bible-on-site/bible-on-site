import type { PoolConnection } from "mysql2/promise";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewedChange } from "~/lib/tanahpedia/contributions";
import {
	loadContributionSubjects,
	loadDraftContributionSubjects,
	oneContributionSubjectGroup,
} from "~/server/tanahpedia/contribution-subjects.server";

const mocks = vi.hoisted(() => ({
	query: vi.fn(),
	one: vi.fn(),
	fact: vi.fn(),
}));
vi.mock("~/server/db", () => ({ txQuery: mocks.query, txQueryOne: mocks.one }));
vi.mock(
	"~/server/tanahpedia/contribution-specials.server",
	async (original) => ({
		...(await original<
			typeof import("~/server/tanahpedia/contribution-specials.server")
		>()),
		readContributionSourceFact: mocks.fact,
		readContributionSourceFacts: async (
			conn: unknown,
			kind: string,
			ids: readonly string[],
			current: boolean,
		) =>
			new Map(
				await Promise.all(
					ids.map(
						async (id) =>
							[id, await mocks.fact(conn, kind, id, current)] as const,
					),
				),
			),
	}),
);
beforeEach(() => vi.resetAllMocks());

const conn = {} as PoolConnection;
const person = "12345678-1234-4000-8000-123456789abc";
const role = "12345678-1234-4000-8000-123456789abd";
const fact = "12345678-1234-4000-8000-123456789abe";
const entity = "12345678-1234-4000-8000-123456789abf";
const entry = "12345678-1234-4000-8000-123456789ac0";
const change = (
	kind: ReviewedChange["kind"],
	after: ReviewedChange["after"],
	before: ReviewedChange["before"] = null,
): ReviewedChange => ({ kind, targetId: fact, before, after, labels: {} });

describe("canonical contribution subject projection", () => {
	it.each([true, false])(
		"coalesces entry and entity subjects only for a verified association: %s",
		async (associated) => {
			mocks.query.mockResolvedValueOnce(associated ? [{ entryId: entry }] : []);
			const entryKey = { kind: "entry", id: entry };
			const entrySubject = { ...entryKey, label: "משה" };
			const entitySubject = {
				kind: "entity",
				id: entity,
				label: "משה בן עמרם",
			};
			const subjects = await loadContributionSubjects(conn, {
				kind: "pr",
				changes: [
					{ ...change("entry_title", { title: "משה" }), targetId: entry },
					{
						...change("metadata", { displayName: entitySubject.label }),
						targetId: entity,
					},
				],
			});
			expect(subjects).toEqual(
				associated
					? [entrySubject, { ...entitySubject, master: entryKey }]
					: [entrySubject, entitySubject],
			);
			expect(oneContributionSubjectGroup(subjects)).toEqual(
				associated ? entryKey : null,
			);
			expect(oneContributionSubjectGroup([...subjects].reverse())).toEqual(
				associated ? entryKey : null,
			);
			expect(mocks.query).toHaveBeenCalledExactlyOnceWith(
				conn,
				expect.stringContaining("tanahpedia_entry_entity"),
				[entry, entity],
			);
		},
	);
	it("returns no group for an empty projection", () => {
		expect(oneContributionSubjectGroup([])).toBeNull();
	});
	it("resolves unsaved article drafts by article ID and catalogue name", async () => {
		mocks.query.mockResolvedValue([
			{ id: 27, subjectId: 27, label: "מאמר מקור" },
		]);
		const subjects = await loadDraftContributionSubjects(conn, [
			{
				kind: "article_mentions",
				targetId: "27",
				after: { contentHash: "f".repeat(64), links: [] },
			},
		]);
		expect(subjects).toEqual([
			{ kind: "article", id: "27", label: "מאמר מקור" },
		]);
		expect(mocks.query).toHaveBeenCalledExactlyOnceWith(
			conn,
			expect.stringContaining("FROM tanah_article"),
			["27"],
		);
	});

	it("resolves a deletion's person owner before taking any SQL locks", async () => {
		mocks.fact.mockResolvedValue({ personId: person });
		mocks.query
			.mockResolvedValueOnce([{ id: fact, personId: person }])
			.mockResolvedValueOnce([{ id: person, subjectId: entity, label: "משה" }]);
		const subjects = await loadDraftContributionSubjects(conn, [
			{ kind: "person_birth_date", targetId: fact, after: null },
		]);
		expect(subjects).toEqual([{ kind: "entity", id: entity, label: "משה" }]);
		expect(mocks.query.mock.calls[0][1]).toContain(
			"FROM tanahpedia_person_birth_date",
		);
		expect(mocks.query.mock.calls[0][1]).not.toContain("FOR UPDATE");
		expect(mocks.query.mock.calls[0][2]).toEqual([fact]);
		expect(mocks.fact).not.toHaveBeenCalled();
	});

	it("resolves the existing owner of a source deletion using snapshot reads", async () => {
		mocks.one.mockResolvedValueOnce(null).mockResolvedValueOnce({
			targetTable: "tanahpedia_person_name",
			targetId: fact,
			sourceText: "מקור",
		});
		mocks.fact.mockResolvedValue({ personId: person });
		mocks.query.mockResolvedValue([
			{ id: person, subjectId: entity, label: "משה" },
		]);
		const subjects = await loadDraftContributionSubjects(conn, [
			{ kind: "source_reference", targetId: role, after: null },
		]);
		expect(subjects).toEqual([{ kind: "entity", id: entity, label: "משה" }]);
		expect(mocks.fact).toHaveBeenCalledExactlyOnceWith(
			conn,
			"person_name",
			fact,
			false,
		);
		expect(mocks.one).toHaveBeenCalledTimes(2);
		for (const [, sql] of mocks.one.mock.calls)
			expect(sql).not.toContain("FOR UPDATE");
	});

	it.each([
		[
			"entry_entity",
			{ entryId: entry, entityId: entity },
			"entry",
			entry,
			entry,
		],
		[
			"entity_source",
			{ entityId: entity, title: "משה" },
			"entity",
			entity,
			"משה",
		],
	] as const)(
		"keeps the stored owner of a legacy %s source if its catalogue row disappeared",
		async (targetKind, state, kind, id, label) => {
			mocks.fact.mockResolvedValue(state);
			mocks.query.mockResolvedValue([]);
			const result = await loadContributionSubjects(conn, {
				kind: "pr",
				changes: [change("source_reference", { targetKind, targetId: fact })],
			});
			expect(result).toEqual([{ kind, id, label }]);
			expect(mocks.fact).toHaveBeenCalledWith(conn, targetKind, fact, true);
		},
	);

	it("omits deleted or unresolvable source facts without transferring them to another owner", async () => {
		const deleted = "12345678-1234-4000-8000-123456789ac1";
		const orphaned = "12345678-1234-4000-8000-123456789ac2";
		mocks.fact
			.mockResolvedValueOnce(null)
			.mockResolvedValueOnce({ personId: null })
			.mockResolvedValueOnce({ personId: person });
		mocks.query.mockResolvedValue([]);
		const result = await loadContributionSubjects(conn, {
			kind: "pr",
			changes: [
				change("source_reference", {
					targetKind: "person_name",
					targetId: deleted,
				}),
				change("source_reference", {
					targetKind: "person_name",
					targetId: fact,
				}),
				change("source_reference", {
					targetKind: "person_name",
					targetId: orphaned,
				}),
			],
		});
		expect(result).toEqual([]);
		expect(mocks.query).toHaveBeenCalledExactlyOnceWith(
			conn,
			expect.stringContaining("FROM tanahpedia_person r"),
			[person],
		);
	});
	it("collapses nested role and person records onto the same entity with its name", async () => {
		mocks.query
			.mockResolvedValueOnce([{ id: role, subjectId: entity, label: "משה" }])
			.mockResolvedValueOnce([{ id: person, subjectId: entity, label: "משה" }]);
		const result = await loadContributionSubjects(conn, {
			kind: "pr",
			changes: [
				change("king_reign", { kingRoleId: role }),
				change("person_name", { personId: person }),
			],
		});
		expect(result).toEqual([{ kind: "entity", id: entity, label: "משה" }]);
		expect(mocks.query).toHaveBeenNthCalledWith(
			1,
			conn,
			expect.stringContaining("tanahpedia_person_role_king"),
			[role],
		);
		expect(mocks.query).toHaveBeenNthCalledWith(
			2,
			conn,
			expect.stringContaining("tanahpedia_person r"),
			[person],
		);
	});

	it("uses a retained legacy source reference to find the owner and falls back to recorded article labels", async () => {
		mocks.fact.mockResolvedValue({ personId: person });
		mocks.query.mockResolvedValue([
			{ id: person, subjectId: entity, label: "משה" },
		]);
		const result = await loadContributionSubjects(conn, {
			kind: "pr",
			changes: [
				change("source_reference", null, {
					targetKind: "person_name",
					targetId: fact,
				}),
				{
					...change("article_mentions", {}),
					targetId: "27",
					labels: { articleTitle: "המאמר" },
				},
			],
		});
		expect(mocks.fact).toHaveBeenCalledWith(conn, "person_name", fact, true);
		expect(mocks.query).toHaveBeenCalledTimes(1);
		expect(result).toEqual([
			{ kind: "entity", id: entity, label: "משה" },
			{ kind: "article", id: "27", label: "המאמר" },
		]);
	});
});

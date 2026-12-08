import type { PoolConnection } from "mysql2/promise";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryMock, articleLinkStateMock } = vi.hoisted(() => ({
	queryMock: vi.fn(),
	articleLinkStateMock: vi.fn(),
}));
vi.mock("~/server/db", () => ({
	txQuery: (_conn: PoolConnection, ...args: unknown[]) => queryMock(...args),
	txQueryOne: vi.fn(),
	txExecute: vi.fn(),
}));
vi.mock("~/server/tanahpedia/contribution-article-links.server", () => ({
	readArticleLinkState: articleLinkStateMock,
}));

import {
	loadContributionReferenceChoices,
	loadContributionTargetChoices,
	searchContributionReferenceChoices,
	searchContributionTargetChoices,
	selectDemandTargetIds,
	selectDependentReferenceCandidates,
} from "~/server/tanahpedia/contribution-catalogue-search.server";

const conn = {} as PoolConnection;
const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const missingSchemaError = () =>
	Object.assign(new Error("missing table"), { code: "ER_NO_SUCH_TABLE" });

describe("demand-driven contribution catalogue reads", () => {
	beforeEach(() => {
		queryMock.mockReset().mockResolvedValue([]);
		articleLinkStateMock.mockReset();
	});

	it("searches one reference kind with a bounded page instead of scanning sibling kinds", async () => {
		queryMock
			.mockResolvedValueOnce([{ total: 31 }])
			.mockResolvedValueOnce([{ id, name: "אדם" }]);
		const page = await searchContributionReferenceChoices(
			conn,
			"person",
			"אדם",
			25,
			25,
		);
		expect(page).toEqual({
			items: [{ id, name: "אדם" }],
			total: 31,
			nextCursor: 26,
		});
		const [countSql, pageSql] = queryMock.mock.calls.map((call) =>
			String(call[0]),
		);
		expect(countSql).toContain("COUNT(*)");
		expect(pageSql).toContain("LIMIT 25 OFFSET 25");
		expect(pageSql).toContain("tanahpedia_person");
		expect(pageSql).not.toContain("tanahpedia_place");
		expect(queryMock.mock.calls[1][1]).toEqual(["%אדם%", "%אדם%"]);
	});

	it("loads exact reference selections in one same-kind IN query", async () => {
		queryMock.mockResolvedValueOnce([
			{ id, name: "אדם" },
			{ id: other, name: "חוה" },
		]);
		await expect(
			loadContributionReferenceChoices(conn, "person", [id, other, id]),
		).resolves.toHaveLength(2);
		expect(queryMock).toHaveBeenCalledOnce();
		expect(String(queryMock.mock.calls[0][0])).toContain(
			"candidate.id IN (?,?)",
		);
		expect(queryMock.mock.calls[0][1]).toEqual([id, other]);
	});

	it("searches only the requested target kind and exact-loads just the returned page", async () => {
		queryMock.mockImplementation((sql: unknown) => {
			const text = String(sql);
			if (text.includes("COUNT(*)")) return Promise.resolve([{ total: 1 }]);
			if (text.includes("SELECT candidate.id"))
				return Promise.resolve([{ id }]);
			if (text.includes("FROM tanahpedia_person_parent_child"))
				return Promise.resolve([
					{
						id,
						parentId: id,
						childId: other,
						relationshipType: "ביולוגי",
						parentRole: "אב",
					},
				]);
			if (text.includes("FROM tanahpedia_person"))
				return Promise.resolve([
					{ id, name: "אב" },
					{ id: other, name: "בן" },
				]);
			return Promise.resolve([]);
		});
		const page = await searchContributionTargetChoices(
			conn,
			"parent_child",
			"אב",
			0,
			25,
		);
		expect(page.items).toEqual([
			expect.objectContaining({
				kind: "parent_child",
				id,
				label: "אב → בן",
			}),
		]);
		expect(String(queryMock.mock.calls[1][0])).toContain("LIMIT 25 OFFSET 0");
		expect(String(queryMock.mock.calls[1][0])).not.toContain(
			"tanahpedia_person_union",
		);
		expect(String(queryMock.mock.calls[2][0])).toContain("r.id IN (?)");
		expect(queryMock).toHaveBeenCalledTimes(4);
	});

	it("batches exact structured target states and their reference labels", async () => {
		queryMock
			.mockResolvedValueOnce([
				{ id, personId: id, birthDate: 57840101, altGroupId: null },
				{ id: other, personId: id, birthDate: 57850101, altGroupId: null },
			])
			.mockResolvedValueOnce([{ id, name: "אדם" }]);
		const rows = await loadContributionTargetChoices(
			conn,
			"person_birth_date",
			[id, other],
		);
		expect(rows.map((row) => row.label)).toEqual([
			"תאריך לידה - אדם",
			"תאריך לידה - אדם",
		]);
		expect(queryMock).toHaveBeenCalledTimes(2);
		expect(String(queryMock.mock.calls[0][0])).toContain("r.id IN (?,?)");
		expect(String(queryMock.mock.calls[1][0])).toContain("candidate.id IN (?)");
	});

	it("uses one batched selective union to find LLM target candidates", async () => {
		await selectDemandTargetIds(conn, "issue text", [id]);
		expect(queryMock).toHaveBeenCalledOnce();
		const sql = String(queryMock.mock.calls[0][0]);
		expect(sql).toContain("WITH search_needle");
		expect(sql).toContain("UNION ALL");
		expect(sql).toContain("tanahpedia_person_birth_date");
		expect(sql).toContain("tanahpedia_entry_synonym");
		expect(sql).not.toContain("LIMIT 3000");
		expect(queryMock.mock.calls[0][1]).toEqual(["issue text", id]);
	});

	it("omits only missing record schemas when a legacy database rejects part of the target union", async () => {
		queryMock.mockRejectedValueOnce(missingSchemaError()).mockResolvedValue([]);
		await expect(
			selectDemandTargetIds(conn, "issue text", []),
		).resolves.toEqual(new Map());
		expect(queryMock.mock.calls.length).toBeGreaterThan(1);
	});

	it("omits an individual target union leaf when only that schema is missing", async () => {
		queryMock.mockRejectedValue(missingSchemaError());
		await expect(
			selectDemandTargetIds(conn, "issue text", []),
		).resolves.toEqual(new Map());
		expect(queryMock.mock.calls.length).toBeGreaterThan(2);
	});

	it("propagates target union failures that are not missing schemas", async () => {
		queryMock.mockRejectedValueOnce(new Error("database failed"));
		await expect(selectDemandTargetIds(conn, "issue text", [])).rejects.toThrow(
			"database failed",
		);
		expect(queryMock).toHaveBeenCalledOnce();
	});

	it.each([
		[-1, 25],
		[0.5, 25],
		[Number.MAX_SAFE_INTEGER + 1, 25],
		[0, 0],
		[0, 51],
		[0, 1.5],
	])("rejects an invalid bounded catalogue page %#", async (cursor, limit) => {
		await expect(
			searchContributionReferenceChoices(conn, "person", "x", cursor, limit),
		).rejects.toThrow("Invalid contribution catalogue page");
		await expect(
			searchContributionTargetChoices(conn, "metadata", "x", cursor, limit),
		).rejects.toThrow("Invalid contribution catalogue page");
		expect(queryMock).not.toHaveBeenCalled();
	});

	it("rejects unsupported reference and target kinds before building SQL", async () => {
		await expect(
			searchContributionReferenceChoices(conn, "unknown", "x"),
		).rejects.toThrow("Unsupported contribution reference kind");
		await expect(
			loadContributionReferenceChoices(conn, "unknown", [id]),
		).rejects.toThrow("Unsupported contribution reference kind");
		await expect(
			searchContributionTargetChoices(conn, "unknown", "x"),
		).rejects.toThrow("Unsupported contribution target kind");
		await expect(
			loadContributionTargetChoices(conn, "unknown", [id]),
		).rejects.toThrow("Unsupported contribution target kind");
		expect(queryMock).not.toHaveBeenCalled();
	});

	it("searches the cached Perek catalogue in memory with exact paging", async () => {
		queryMock.mockResolvedValueOnce([
			{
				id: 1,
				seferName: "בראשית",
				perekInContext: 1,
				additionalLetter: null,
				pasukCount: 31,
			},
			{
				id: 2,
				seferName: "בראשית",
				perekInContext: 2,
				additionalLetter: null,
				pasukCount: 25,
			},
		]);
		await expect(
			searchContributionReferenceChoices(conn, "perek", "בראשית", 0, 1),
		).resolves.toEqual({
			items: [{ id: 1, name: "בראשית א" }],
			total: 2,
			nextCursor: 1,
		});
		expect(queryMock).toHaveBeenCalledOnce();
		expect(String(queryMock.mock.calls[0][0])).toContain("tanah_perek");
	});

	it("decodes exact Perek reference rows into their canonical display label", async () => {
		queryMock.mockResolvedValueOnce([
			{
				id: 35,
				seferName: "שמואל",
				perekInContext: 2,
				additionalLetter: "א",
				pasukCount: 36,
			},
		]);
		await expect(
			loadContributionReferenceChoices(conn, "perek", [35]),
		).resolves.toEqual([{ id: 35, pasukCount: 36, name: "שמואל א ב" }]);
		expect(String(queryMock.mock.calls[0][0])).toContain(
			"a.letter AS additionalLetter",
		);
	});

	it("accepts legacy nullable Perek display fields without emitting undefined", async () => {
		queryMock.mockResolvedValueOnce([
			{
				id: 35,
				seferName: null,
				perekInContext: 2,
				additionalLetter: null,
				pasukCount: 36,
			},
		]);
		await expect(
			loadContributionReferenceChoices(conn, "perek", [35]),
		).resolves.toEqual([{ id: 35, pasukCount: 36, name: " ב" }]);
	});

	it("returns an empty reference page only when the underlying schema is missing", async () => {
		queryMock.mockRejectedValueOnce(missingSchemaError());
		await expect(
			searchContributionReferenceChoices(conn, "person", "אדם"),
		).resolves.toEqual({ items: [], total: 0, nextCursor: null });

		queryMock.mockReset().mockRejectedValueOnce(new Error("database failed"));
		await expect(
			searchContributionReferenceChoices(conn, "person", "אדם"),
		).rejects.toThrow("database failed");
	});

	it("treats a missing aggregate row as an empty reference page", async () => {
		queryMock.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
		await expect(
			searchContributionReferenceChoices(conn, "person", "אדם"),
		).resolves.toEqual({ items: [], total: 0, nextCursor: null });
	});

	it("returns no exact references only when a legacy schema is missing", async () => {
		queryMock.mockRejectedValueOnce(missingSchemaError());
		await expect(
			loadContributionReferenceChoices(conn, "person", [id]),
		).resolves.toEqual([]);

		queryMock.mockReset().mockRejectedValueOnce(new Error("database failed"));
		await expect(
			loadContributionReferenceChoices(conn, "person", [id]),
		).rejects.toThrow("database failed");
	});

	it("includes lookup labels and kind-specific filters in structured target search SQL", async () => {
		await expect(
			searchContributionTargetChoices(conn, "person_name", "שם"),
		).resolves.toEqual({ items: [], total: 0, nextCursor: null });
		const countSql = String(queryMock.mock.calls[0][0]);
		expect(countSql).toContain("tanahpedia_lookup_name_type");
		expect(countSql).toContain("name_type_id IN");
		expect(countSql).toContain("ADDITIONAL");
	});

	it("returns an empty target page only when the underlying schema is missing", async () => {
		queryMock.mockRejectedValueOnce(missingSchemaError());
		await expect(
			searchContributionTargetChoices(conn, "parent_child", "אב"),
		).resolves.toEqual({ items: [], total: 0, nextCursor: null });

		queryMock.mockReset().mockRejectedValueOnce(new Error("database failed"));
		await expect(
			searchContributionTargetChoices(conn, "parent_child", "אב"),
		).rejects.toThrow("database failed");
	});

	it("exact-loads a simple target page and keeps the next cursor bounded by the total", async () => {
		queryMock.mockImplementation((sql: unknown) => {
			const text = String(sql);
			if (text.includes("COUNT(*)")) return Promise.resolve([{ total: 2 }]);
			if (text.includes("SELECT candidate.id"))
				return Promise.resolve([{ id }]);
			if (text.includes("candidate.id IN (?)"))
				return Promise.resolve([{ id, name: "אדם" }]);
			return Promise.resolve([]);
		});
		await expect(
			searchContributionTargetChoices(conn, "metadata", "אדם", 0, 1),
		).resolves.toEqual({
			items: [{ kind: "metadata", id, label: "אדם" }],
			total: 2,
			nextCursor: 1,
		});
		expect(queryMock).toHaveBeenCalledTimes(3);
	});

	it("exact-loads entry and article targets, adding state only for article link operations", async () => {
		const articleState = {
			contentHash: "content-hash",
			sourceHash: "source-hash",
			perekId: 1,
			authorId: 2,
			coverageVerified: false,
			coveringSources: [],
			dedicationAssignments: [],
			moedIds: [],
		};
		articleLinkStateMock.mockResolvedValue(articleState);
		queryMock.mockImplementation((sql: unknown) => {
			const text = String(sql);
			if (text.includes("FROM tanahpedia_entry"))
				return Promise.resolve([{ id, name: "ערך" }]);
			if (text.includes("FROM tanah_article"))
				return Promise.resolve([{ id: 42, name: "מאמר" }]);
			return Promise.resolve([]);
		});

		await expect(
			loadContributionTargetChoices(conn, "entry", [id]),
		).resolves.toEqual([{ kind: "entry", id, label: "ערך" }]);
		await expect(
			loadContributionTargetChoices(conn, "article_mentions", ["42"]),
		).resolves.toEqual([{ kind: "article_mentions", id: "42", label: "מאמר" }]);
		await expect(
			loadContributionTargetChoices(conn, "article_links", ["42"]),
		).resolves.toEqual([
			{ kind: "article_links", id: "42", label: "מאמר", after: articleState },
		]);
		expect(articleLinkStateMock).toHaveBeenCalledExactlyOnceWith(conn, "42", {
			current: false,
		});
	});

	it("loads alias groups with disambiguation labels in grouped queries", async () => {
		queryMock.mockImplementation((sql: unknown) => {
			const text = String(sql);
			if (text.startsWith("SELECT id,name FROM tanahpedia_entry_synonym"))
				return Promise.resolve([{ id, name: "כינוי" }]);
			if (text.includes("tanahpedia_entry_synonym_disambiguation"))
				return Promise.resolve([
					{ groupName: "כינוי", entryId: "entry-b", label: null },
					{ groupName: "כינוי", entryId: "entry-b", label: "שני" },
					{ groupName: "כינוי", entryId: "entry-b", label: "לא דורס" },
					{ groupName: "כינוי", entryId: "entry-legacy", label: "יתום" },
				]);
			if (text.includes("JSON_TABLE"))
				return Promise.resolve([
					{ id, groupName: "כינוי", entryId: "entry-b" },
					{ id: other, groupName: "כינוי", entryId: "entry-a" },
				]);
			return Promise.resolve([]);
		});
		await expect(
			loadContributionTargetChoices(conn, "alias_mapping", [id]),
		).resolves.toEqual([
			{
				kind: "alias_mapping",
				id,
				label: "כינוי",
				after: {
					name: "כינוי",
					targets: [
						{ entryId: "entry-a", label: "" },
						{ entryId: "entry-b", label: "שני" },
						{ entryId: "entry-legacy", label: "יתום" },
					],
				},
			},
		]);
		expect(queryMock).toHaveBeenCalledTimes(3);
	});

	it("returns no alias choices when the selected rows are absent", async () => {
		await expect(
			loadContributionTargetChoices(conn, "alias_mapping", [id]),
		).resolves.toEqual([]);
		expect(queryMock).toHaveBeenCalledOnce();
	});

	it("keeps an empty alias target set when grouped rows vanish between reads", async () => {
		queryMock
			.mockResolvedValueOnce([{ id, name: "כינוי" }])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([]);
		await expect(
			loadContributionTargetChoices(conn, "alias_mapping", [id]),
		).resolves.toEqual([
			{
				kind: "alias_mapping",
				id,
				label: "כינוי",
				after: { name: "כינוי", targets: [] },
			},
		]);
		expect(queryMock).toHaveBeenCalledTimes(3);
	});

	it("loads scripture and free-text source references while skipping ambiguous or unsupported rows", async () => {
		queryMock.mockImplementation((sql: unknown) => {
			const text = String(sql);
			if (text.includes("FROM tanahpedia_tanah_source"))
				return Promise.resolve([
					{
						id: "ambiguous",
						targetTable: "tanahpedia_person",
						targetId: "person-id",
						perekId: 4,
						pasukNumber: 5,
						perushId: null,
					},
					{
						id: "invalid-target",
						targetTable: "unknown_table",
						targetId: "target-id",
						perekId: 1,
						pasukNumber: 1,
						perushId: null,
					},
					{
						id: "missing-target",
						targetTable: "tanahpedia_person",
						targetId: 17,
						perekId: 1,
						pasukNumber: 1,
						perushId: null,
					},
					{
						id: "scripture",
						targetTable: "tanahpedia_person",
						targetId: "person-id",
						perekId: 1,
						pasukNumber: 2,
						perushId: 3,
					},
					{
						id: "chapter",
						targetTable: "tanahpedia_person",
						targetId: "person-id",
						perekId: 4,
						pasukNumber: null,
						perushId: null,
					},
				]);
			if (text.includes("FROM tanahpedia_non_tanah_source"))
				return Promise.resolve([
					{
						id: "ambiguous",
						targetTable: "tanahpedia_person",
						targetId: "person-id",
						sourceText: "כפול",
					},
					{
						id: "other-source",
						targetTable: "tanahpedia_entry",
						targetId: "entry-id",
						sourceText: "מקור חיצוני",
					},
				]);
			return Promise.resolve([]);
		});
		await expect(
			loadContributionTargetChoices(conn, "source_reference", [
				"ambiguous",
				"invalid-target",
				"missing-target",
				"other-source",
				"scripture",
				"chapter",
			]),
		).resolves.toEqual([
			{
				kind: "source_reference",
				id: "chapter",
				label: "4 / ",
				after: {
					targetKind: "person",
					targetId: "person-id",
					sourceType: "tanah",
					perekId: 4,
					pasukNumber: null,
					perushId: null,
					sourceText: null,
				},
			},
			{
				kind: "source_reference",
				id: "other-source",
				label: "מקור חיצוני",
				after: {
					targetKind: "entry",
					targetId: "entry-id",
					sourceType: "other",
					perekId: null,
					pasukNumber: null,
					perushId: null,
					sourceText: "מקור חיצוני",
				},
			},
			{
				kind: "source_reference",
				id: "scripture",
				label: "1 / 2",
				after: {
					targetKind: "person",
					targetId: "person-id",
					sourceType: "tanah",
					perekId: 1,
					pasukNumber: 2,
					perushId: 3,
					sourceText: null,
				},
			},
		]);
		expect(queryMock).toHaveBeenCalledTimes(2);
	});

	it("normalizes structured boolean states and omits empty reference values from label loading", async () => {
		const emptyReferenceId = "prophecy-quality-empty";
		queryMock.mockImplementation((sql: unknown) => {
			const text = String(sql);
			if (text.includes("r.id IN"))
				return Promise.resolve([
					{ id, prophecyId: "prophecy", isGood: 1, altGroupId: null },
					{ id: other, prophecyId: "prophecy", isGood: 0, altGroupId: null },
					{
						id: emptyReferenceId,
						prophecyId: "",
						isGood: null,
						altGroupId: null,
					},
				]);
			if (text.includes("candidate.id IN"))
				return Promise.resolve([{ id: "prophecy", name: "נבואה" }]);
			return Promise.resolve([]);
		});
		const rows = await loadContributionTargetChoices(conn, "prophecy_quality", [
			id,
			other,
			emptyReferenceId,
		]);
		expect(rows).toEqual([
			{
				kind: "prophecy_quality",
				id,
				label: "סיווג נבואה - נבואה",
				after: { prophecyId: "prophecy", isGood: true, altGroupId: null },
			},
			{
				kind: "prophecy_quality",
				id: other,
				label: "סיווג נבואה - נבואה",
				after: { prophecyId: "prophecy", isGood: false, altGroupId: null },
			},
			{
				kind: "prophecy_quality",
				id: emptyReferenceId,
				label: "סיווג נבואה",
				after: { prophecyId: "", isGood: false, altGroupId: null },
			},
		]);
		expect(queryMock).toHaveBeenCalledTimes(2);
	});

	it("skips null structured references and batches numeric reference identifiers", async () => {
		queryMock
			.mockResolvedValueOnce([
				{
					id,
					personId: "person-id",
					placeId: null,
					placeText: "מקום כתוב",
					altGroupId: null,
				},
			])
			.mockResolvedValueOnce([{ id: "person-id", name: "אדם" }]);
		await expect(
			loadContributionTargetChoices(conn, "person_birth_place", [id]),
		).resolves.toEqual([
			{
				kind: "person_birth_place",
				id,
				label: "מקום לידה - אדם",
				after: {
					personId: "person-id",
					placeId: null,
					placeText: "מקום כתוב",
					altGroupId: null,
				},
			},
		]);
		expect(queryMock).toHaveBeenCalledTimes(2);

		queryMock
			.mockReset()
			.mockResolvedValueOnce([
				{ id, seferId: "sefer-id", tanahSeferId: 7, altGroupId: null },
			])
			.mockResolvedValueOnce([{ id: "sefer-id", name: "ספר" }])
			.mockResolvedValueOnce([{ id: 7, name: "בראשית" }]);
		await expect(
			loadContributionTargetChoices(conn, "book_identification", [id]),
		).resolves.toEqual([
			{
				kind: "book_identification",
				id,
				label: "זיהוי ספר מקראי - ספר / בראשית",
				after: { seferId: "sefer-id", tanahSeferId: 7, altGroupId: null },
			},
		]);
		expect(queryMock).toHaveBeenCalledTimes(3);
	});

	it("omits structured targets missing from the current snapshot", async () => {
		await expect(
			loadContributionTargetChoices(conn, "prophecy_quality", [id]),
		).resolves.toEqual([]);
		expect(queryMock).toHaveBeenCalledOnce();
	});

	it("labels update-only structured targets through their owning entry or saying", async () => {
		queryMock.mockImplementation((sql: unknown) => {
			const text = String(sql);
			if (text.includes("r.id IN"))
				return Promise.resolve([{ id, title: "כותרת מאוחסנת" }]);
			if (text.includes("candidate.id IN"))
				return Promise.resolve([{ id, name: "כותרת ערך" }]);
			return Promise.resolve([]);
		});
		await expect(
			loadContributionTargetChoices(conn, "entry_title", [id]),
		).resolves.toEqual([
			{
				kind: "entry_title",
				id,
				label: "כותרת ערך קיים - כותרת ערך",
				after: { title: "כותרת מאוחסנת" },
			},
		]);

		queryMock.mockReset().mockImplementation((sql: unknown) => {
			const text = String(sql);
			if (text.includes("r.id IN"))
				return Promise.resolve([{ id, sayingDate: 57840101 }]);
			if (text.includes("candidate.id IN"))
				return Promise.resolve([{ id, name: "אמרה" }]);
			return Promise.resolve([]);
		});
		await expect(
			loadContributionTargetChoices(conn, "saying_date", [id]),
		).resolves.toEqual([
			{
				kind: "saying_date",
				id,
				label: "תאריך אמרה - אמרה",
				after: { sayingDate: 57840101 },
			},
		]);
	});

	it("omits structured targets whose table is not deployed yet", async () => {
		queryMock.mockRejectedValueOnce(missingSchemaError());
		await expect(
			loadContributionTargetChoices(conn, "prophecy_quality", [id]),
		).resolves.toEqual([]);
		expect(queryMock).toHaveBeenCalledOnce();

		queryMock.mockReset().mockRejectedValueOnce(new Error("database failed"));
		await expect(
			loadContributionTargetChoices(conn, "prophecy_quality", [id]),
		).rejects.toThrow("database failed");
	});

	it("loads union facts with both person labels", async () => {
		queryMock.mockImplementation((sql: unknown) => {
			const text = String(sql);
			if (text.includes("FROM tanahpedia_person_union r WHERE"))
				return Promise.resolve([
					{
						id,
						person1Id: id,
						person2Id: other,
						unionType: "נישואין",
						unionOrder: 1,
						startDate: null,
						endDate: null,
						endReason: null,
						sourceCitation: null,
						personSourceCitation: null,
						altGroupId: null,
					},
				]);
			if (text.includes("candidate.id IN"))
				return Promise.resolve([
					{ id, name: "אחד" },
					{ id: other, name: "שני" },
				]);
			return Promise.resolve([]);
		});
		await expect(
			loadContributionTargetChoices(conn, "union", [id]),
		).resolves.toEqual([
			expect.objectContaining({
				kind: "union",
				id,
				label: "אחד ↔ שני",
			}),
		]);
	});

	it("omits source facts missing from the current snapshot", async () => {
		await expect(
			loadContributionTargetChoices(conn, "parent_child", [id]),
		).resolves.toEqual([]);
		expect(queryMock).toHaveBeenCalledOnce();
	});

	it("keeps fact labels readable when legacy reference rows are unavailable", async () => {
		queryMock
			.mockResolvedValueOnce([
				{ id, parentId: "missing-parent", childId: "child" },
				{ id: other, parentId: "parent", childId: "missing-child" },
			])
			.mockResolvedValueOnce([
				{ id: "parent", name: "אב" },
				{ id: "child", name: "בן" },
			])
			.mockResolvedValueOnce([
				{ id, person1Id: "missing-one", person2Id: "missing-two" },
			])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([
				{
					id,
					placeId: "missing-place",
					modernName: null,
					latitude: null,
					longitude: null,
					polygon: null,
					altGroupId: null,
				},
			])
			.mockResolvedValueOnce([]);

		await expect(
			loadContributionTargetChoices(conn, "parent_child", [id, other]),
		).resolves.toEqual([
			expect.objectContaining({ label: " → בן" }),
			expect.objectContaining({ label: "אב → " }),
		]);
		await expect(
			loadContributionTargetChoices(conn, "union", [id]),
		).resolves.toEqual([expect.objectContaining({ label: " ↔ " })]);
		await expect(
			loadContributionTargetChoices(conn, "place", [id]),
		).resolves.toEqual([expect.objectContaining({ label: " - " })]);
	});

	it("loads place facts with numeric or null coordinates and their place label", async () => {
		queryMock.mockImplementation((sql: unknown) => {
			const text = String(sql);
			if (text.includes("FROM tanahpedia_place_identification r WHERE"))
				return Promise.resolve([
					{
						id,
						placeId: "place-id",
						modernName: "שם מודרני",
						latitude: "30.5",
						longitude: null,
						polygon: null,
						altGroupId: null,
					},
					{
						id: other,
						placeId: "place-id",
						modernName: "שם נוסף",
						latitude: null,
						longitude: "35.25",
						polygon: null,
						altGroupId: null,
					},
				]);
			if (text.includes("candidate.id IN"))
				return Promise.resolve([{ id: "place-id", name: "מקום קדום" }]);
			return Promise.resolve([]);
		});
		const rows = await loadContributionTargetChoices(conn, "place", [
			id,
			other,
		]);
		expect(rows).toEqual([
			{
				kind: "place",
				id,
				label: "מקום קדום - שם מודרני",
				after: {
					placeId: "place-id",
					modernName: "שם מודרני",
					latitude: 30.5,
					longitude: null,
					polygon: null,
					altGroupId: null,
				},
			},
			{
				kind: "place",
				id: other,
				label: "מקום קדום - שם נוסף",
				after: {
					placeId: "place-id",
					modernName: "שם נוסף",
					latitude: null,
					longitude: 35.25,
					polygon: null,
					altGroupId: null,
				},
			},
		]);
	});

	it("turns an undeployed source-fact schema into no exact target choices", async () => {
		queryMock.mockRejectedValueOnce(missingSchemaError());
		await expect(
			loadContributionTargetChoices(conn, "parent_child", [id]),
		).resolves.toEqual([]);
		expect(queryMock).toHaveBeenCalledOnce();
	});

	it("expands dependent reference candidates by exact owner and id", async () => {
		await expect(selectDependentReferenceCandidates(conn, [])).resolves.toEqual(
			[],
		);
		expect(queryMock).not.toHaveBeenCalled();

		queryMock.mockResolvedValueOnce([
			{ kind: "person", id, name: "אדם", ownerId: null },
			{ kind: "person_name", id: other, name: "אדם - כינוי", ownerId: id },
		]);
		await expect(
			selectDependentReferenceCandidates(conn, [id, other]),
		).resolves.toEqual([
			{ kind: "person", id, name: "אדם" },
			{ kind: "person_name", id: other, name: "אדם - כינוי", ownerId: id },
		]);
		expect(String(queryMock.mock.calls[0][0])).toContain("WITH referenced");
		expect(queryMock.mock.calls[0][1]).toEqual([id, other]);
	});

	it("groups demand target ids by kind without losing repeated kinds", async () => {
		queryMock.mockResolvedValueOnce([
			{ kind: "person_birth_date", id },
			{ kind: "person_birth_date", id: other },
			{ kind: "union", id: "union-id" },
		]);
		await expect(
			selectDemandTargetIds(conn, "issue text", [id]),
		).resolves.toEqual(
			new Map([
				["person_birth_date", [id, other]],
				["union", ["union-id"]],
			]),
		);
	});
});

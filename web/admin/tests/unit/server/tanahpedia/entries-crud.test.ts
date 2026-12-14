import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
	const conn = { marker: "tx-conn" };
	return {
		conn,
		execute: vi.fn(),
		queryOne: vi.fn(),
		query: vi.fn(),
		txExecute: vi.fn(),
		txQuery: vi.fn(),
		txQueryOne: vi.fn(),
		transaction: vi.fn(async (fn: (c: typeof conn) => unknown) => fn(conn)),
		loadEntryMock: vi.fn(),
		saveRevisionedMock: vi.fn(),
	};
});

vi.mock("@tanstack/react-start", () => ({
	createServerOnlyFn: (fn: unknown) => fn,
	createServerFn: () => ({
		validator: (validate: (data: unknown) => unknown) => ({
			handler:
				(fn: (args: { data: unknown }) => unknown) =>
				(args: { data: unknown }) =>
					fn({ data: validate(args.data) }),
		}),
		handler: (fn: unknown) => fn,
	}),
}));

vi.mock("~/server/db", () => ({
	execute: mocks.execute,
	query: mocks.query,
	queryOne: mocks.queryOne,
	transaction: mocks.transaction,
	txExecute: mocks.txExecute,
	txQuery: mocks.txQuery,
	txQueryOne: mocks.txQueryOne,
}));

vi.mock("~/server/tanahpedia/entry-loader.server", () => ({
	loadTanahpediaEntryById: mocks.loadEntryMock,
}));

vi.mock("~/server/tanahpedia/revisions", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("~/server/tanahpedia/revisions")>();
	return {
		...actual,
		saveEntryRevisioned: mocks.saveRevisionedMock,
	};
});

import {
	assignEntity,
	createEntry,
	deleteEntry,
	getEntry,
	getEntryEntities,
	getTanahpediaCategoryCounts,
	listTanahpediaEntriesForAdmin,
	removeEntity,
	updateEntry,
} from "~/server/tanahpedia/entries";
import { __resetRevalidateForTests } from "~/server/website-revalidate";

describe("tanahpedia entry server functions", () => {
	beforeEach(() => {
		for (const mock of [
			mocks.execute,
			mocks.queryOne,
			mocks.query,
			mocks.txExecute,
			mocks.txQuery,
			mocks.txQueryOne,
			mocks.transaction,
			mocks.loadEntryMock,
			mocks.saveRevisionedMock,
		])
			mock.mockReset();
		mocks.query.mockResolvedValue([]);
		mocks.txQuery.mockResolvedValue([]);
		mocks.transaction.mockImplementation(async (fn) => fn(mocks.conn));
	});

	describe("listTanahpediaEntriesForAdmin", () => {
		it("tolerates an undefined payload and lists everything", async () => {
			mocks.query.mockResolvedValue([{ id: "entry-1" }]);

			await expect(
				listTanahpediaEntriesForAdmin({ data: undefined }),
			).resolves.toEqual([{ id: "entry-1" }]);
			expect(mocks.query.mock.calls[0]?.[0]).toContain("FROM tanahpedia_entry");
		});

		it("matches a free-text query against title and unique_name", async () => {
			mocks.query.mockResolvedValue([{ id: "entry-1" }]);

			await listTanahpediaEntriesForAdmin({
				data: { q: "  משה  " },
			});

			const [sql, params] = mocks.query.mock.calls[0] ?? [];
			expect(String(sql)).toContain("WHERE title LIKE ? OR unique_name LIKE ?");
			expect(String(sql)).toContain("LIMIT 300");
			expect(params).toEqual(["%משה%", "%משה%"]);
		});

		it("falls back to the unfiltered list for an unknown category", async () => {
			mocks.query.mockResolvedValue([{ id: "entry-1" }]);

			await listTanahpediaEntriesForAdmin({
				data: { category: "not-a-category" },
			});

			const [sql, params] = mocks.query.mock.calls[0] ?? [];
			expect(String(sql)).toContain("FROM tanahpedia_entry");
			expect(String(sql)).not.toContain("JOIN");
			expect(String(sql)).toContain("LIMIT 500");
			expect(params).toBeUndefined();
		});

		it.each(["PROPHET", "KING"])(
			"joins the person role table for category %s",
			async (category) => {
				mocks.query.mockResolvedValue([{ id: "entry-1" }]);

				await listTanahpediaEntriesForAdmin({
					data: { category: category.toLowerCase() },
				});

				const [sql] = mocks.query.mock.calls[0] ?? [];
				expect(String(sql)).toContain(
					`tanahpedia_person_role_${category.toLowerCase()}`,
				);
				expect(String(sql)).toContain("INNER JOIN tanahpedia_person");
			},
		);

		it("joins the animal kind table for an animal-kind category", async () => {
			mocks.query.mockResolvedValue([{ id: "entry-1" }]);

			await listTanahpediaEntriesForAdmin({
				data: { category: "BEHEMA", q: "פסל" },
			});

			const [sql, params] = mocks.query.mock.calls[0] ?? [];
			expect(String(sql)).toContain("tanahpedia_animal_kind ak");
			expect(String(sql)).toContain("ak.kind = ?");
			expect(String(sql)).toContain("ent.title LIKE ?");
			expect(params).toEqual(["BEHEMA", "%פסל%", "%פסל%"]);
		});

		it("joins the animal purity table for a purity category", async () => {
			mocks.query.mockResolvedValue([{ id: "entry-1" }]);

			await listTanahpediaEntriesForAdmin({
				data: { category: "TAHOR" },
			});

			const [sql, params] = mocks.query.mock.calls[0] ?? [];
			expect(String(sql)).toContain("tanahpedia_animal_purity ap");
			expect(String(sql)).toContain("ap.purity = ?");
			expect(params).toEqual(["TAHOR"]);
		});

		it("filters by entity_type for a plain entity category", async () => {
			mocks.query.mockResolvedValue([{ id: "entry-1" }]);

			await listTanahpediaEntriesForAdmin({
				data: { category: "PERSON" },
			});

			const [sql, params] = mocks.query.mock.calls[0] ?? [];
			expect(String(sql)).toContain("WHERE e.entity_type = ?");
			expect(String(sql)).not.toContain("tanahpedia_person");
			expect(params).toEqual(["PERSON"]);
		});

		it("reads an empty listing while the role table is undeployed", async () => {
			mocks.query.mockRejectedValue({ code: "ER_NO_SUCH_TABLE" });

			await expect(
				listTanahpediaEntriesForAdmin({
					data: { category: "TANAH_COMMENTATOR" },
				}),
			).resolves.toEqual([]);
		});

		it("propagates a real database error from the role listing", async () => {
			mocks.query.mockRejectedValue(new Error("connection lost"));

			await expect(
				listTanahpediaEntriesForAdmin({
					data: { category: "PROPHET" },
				}),
			).rejects.toThrow("connection lost");
		});
	});

	describe("getTanahpediaCategoryCounts", () => {
		it("merges entity-type, person-role, and animal counts into one map", async () => {
			mocks.query.mockImplementation((sql: string) => {
				if (String(sql).includes("GROUP BY e.entity_type")) {
					return Promise.resolve([
						{ entityType: "PERSON", cnt: 4 },
						{ entityType: "PLACE", cnt: 2 },
					]);
				}
				if (String(sql).includes("person_role_prophet")) {
					return Promise.resolve([
						{ role: "PROPHET", cnt: 3 },
						{ role: "KING", cnt: 1 },
					]);
				}
				return Promise.resolve([
					{ cat: "BEHEMA", cnt: 5 },
					{ cat: "TAHOR", cnt: 2 },
				]);
			});

			const result = await getTanahpediaCategoryCounts();

			expect(result.counts.PERSON).toBe(4);
			expect(result.counts.PLACE).toBe(2);
			expect(result.counts.PROPHET).toBe(3);
			expect(result.counts.KING).toBe(1);
			expect(result.counts.BEHEMA).toBe(5);
			expect(result.counts.TAHOR).toBe(2);
			expect(result.counts.CHAYA).toBe(0);
			expect(result.labels).toMatchObject({ PERSON: "אישים" });
			expect(mocks.query).toHaveBeenCalledTimes(3);
		});

		it("degrades role counts to zero while the role tables are undeployed", async () => {
			mocks.query.mockImplementation((sql: string) => {
				if (String(sql).includes("person_role_prophet")) {
					return Promise.reject({ code: "ER_NO_SUCH_TABLE" });
				}
				return Promise.resolve([]);
			});

			const result = await getTanahpediaCategoryCounts();

			expect(result.counts.PROPHET).toBe(0);
			expect(result.counts.TANAH_COMMENTATOR).toBe(0);
		});

		it("propagates a real database error from the role counts", async () => {
			mocks.query.mockImplementation((sql: string) => {
				if (String(sql).includes("person_role_prophet")) {
					return Promise.reject(new Error("connection lost"));
				}
				return Promise.resolve([]);
			});

			await expect(getTanahpediaCategoryCounts()).rejects.toThrow(
				"connection lost",
			);
		});
	});

	describe("getEntry", () => {
		it("returns the entry with its current head revision id", async () => {
			mocks.loadEntryMock.mockResolvedValue({
				id: "entry-1",
				title: "כותרת",
			});
			mocks.queryOne.mockResolvedValue({ id: "rev-head" });

			await expect(getEntry({ data: "entry-1" })).resolves.toEqual({
				id: "entry-1",
				title: "כותרת",
				currentRevisionId: "rev-head",
			});
		});

		it("resolves the head topologically via base_revision_id, not timestamps", async () => {
			mocks.loadEntryMock.mockResolvedValue({ id: "entry-1" });
			mocks.queryOne.mockResolvedValue({ id: "rev-head" });

			await getEntry({ data: "entry-1" });

			// Same-second commits cannot be ordered by created_at + UUID —
			// the head is the APPLIED row no APPLIED child is based on.
			const headQuery = mocks.queryOne.mock.calls[0];
			expect(headQuery?.[0]).toContain("NOT EXISTS");
			expect(headQuery?.[0]).toContain("base_revision_id");
			expect(headQuery?.[1]).toEqual(["entry-1", "entry-1"]);
		});

		it("reports a missing head revision as null", async () => {
			mocks.loadEntryMock.mockResolvedValue({ id: "entry-1" });
			mocks.queryOne.mockResolvedValue(null);

			await expect(getEntry({ data: "entry-1" })).resolves.toMatchObject({
				currentRevisionId: null,
			});
		});

		it("throws when the entry does not exist", async () => {
			mocks.loadEntryMock.mockResolvedValue(null);

			await expect(getEntry({ data: "missing" })).rejects.toThrow(
				"Entry not found",
			);
			expect(mocks.queryOne).not.toHaveBeenCalled();
		});
	});

	describe("createEntry", () => {
		it("inserts the entry and its applied head revision in one transaction", async () => {
			mocks.txExecute.mockResolvedValue({ insertId: 1 });
			mocks.txQueryOne.mockResolvedValue({
				id: "entry-new",
				unique_name: "שם",
				title: "כותרת",
				content: "<p>גוף</p>",
				created_at: "2026-01-01",
				updated_at: "2026-01-01",
			});

			const result = await createEntry({
				data: {
					id: "entry-new",
					unique_name: "שם",
					title: "כותרת",
					content: "<p>גוף</p>",
					source: "admin",
					notes: " הערה ",
				},
			});

			expect(mocks.transaction).toHaveBeenCalledTimes(1);
			const statements = mocks.txExecute.mock.calls.map((c) => String(c[1]));
			expect(statements[0]).toContain("INSERT INTO tanahpedia_entry ");
			expect(statements[1]).toContain("INSERT INTO tanahpedia_entry_revision");
			// The initial revision is recorded APPLIED with the trimmed notes.
			expect(mocks.txExecute.mock.calls[1]?.[2]).toContain("הערה");
			expect(result.headRevisionId).toEqual(expect.any(String));
			expect(result.id).toBe("entry-new");
		});

		it("throws when the inserted row cannot be read back", async () => {
			mocks.txExecute.mockResolvedValue({ insertId: 1 });
			mocks.txQueryOne.mockResolvedValue(null);

			await expect(
				createEntry({
					data: {
						id: "entry-new",
						unique_name: "שם",
						title: "כותרת",
						content: "",
					},
				}),
			).rejects.toThrow("Entry not found");
		});

		it("translates a duplicate unique_name into a validation error", async () => {
			mocks.txExecute.mockRejectedValue({ code: "ER_DUP_ENTRY" });

			await expect(
				createEntry({
					data: {
						id: "entry-new",
						unique_name: "שם-תפוס",
						title: "כותרת",
						content: "",
					},
				}),
			).rejects.toThrow("VALIDATION: השם הייחודי כבר תפוס על ידי ערך אחר");
		});

		it("rethrows a non-mysql failure unchanged", async () => {
			const boom = new Error("connection lost");
			mocks.txExecute.mockRejectedValue(boom);

			await expect(
				createEntry({
					data: {
						id: "entry-new",
						unique_name: "שם",
						title: "כותרת",
						content: "",
					},
				}),
			).rejects.toBe(boom);
		});
	});

	describe("updateEntry", () => {
		it("saves through the revisioned writer inside a transaction", async () => {
			mocks.saveRevisionedMock.mockResolvedValue({
				entry: { id: "entry-1", title: "כותרת" },
				headRevisionId: "rev-2",
			});

			const input = {
				id: "entry-1",
				unique_name: "שם",
				title: "כותרת",
				content: "<p>גוף</p>",
				baseRevisionId: "rev-1",
				source: "admin",
			};
			await expect(updateEntry({ data: input })).resolves.toMatchObject({
				id: "entry-1",
				title: "כותרת",
				headRevisionId: "rev-2",
				oldNameAliasCreated: false,
				renamedFrom: null,
			});
			expect(mocks.saveRevisionedMock).toHaveBeenCalledWith(mocks.conn, input);
		});

		function renameResult(over: Record<string, unknown> = {}) {
			return {
				entry: {
					id: "entry-1",
					unique_name: "חדש",
					title: "כותרת",
					content: "<p>גוף</p>",
					created_at: "",
					updated_at: "",
				},
				headRevisionId: "rev-2",
				previousUniqueName: "ישן",
				...over,
			};
		}

		function synonymInserts() {
			return mocks.txExecute.mock.calls.filter((c) =>
				String(c[1]).includes("INSERT INTO tanahpedia_entry_synonym"),
			);
		}

		it("keeps the old URL as an alias in the same commit when asked", async () => {
			mocks.saveRevisionedMock.mockResolvedValue(renameResult());
			mocks.txQuery.mockResolvedValue([]); // old name is unclaimed

			const result = await updateEntry({
				data: {
					id: "entry-1",
					unique_name: "חדש",
					title: "כותרת",
					content: "<p>גוף</p>",
					keepOldNameAsAlias: true,
				},
			});

			expect(result).toMatchObject({
				renamedFrom: "ישן",
				oldNameAliasCreated: true,
			});
			const insert = synonymInserts()[0];
			expect(insert).toBeTruthy();
			// (uuid, name, entry_id) — the old name now targets this entry.
			expect(((insert?.[2] ?? []) as string[]).slice(1)).toEqual([
				"ישן",
				"entry-1",
			]);
			// The shadowed self-alias under the NEW name is dropped in the same tx.
			const drop = mocks.txExecute.mock.calls.find((c) =>
				String(c[1]).includes(
					"DELETE FROM tanahpedia_entry_synonym WHERE name = ? AND entry_id = ?",
				),
			);
			expect(drop?.[2]).toEqual(["חדש", "entry-1"]);
		});

		it("does not create the alias when keepOldNameAsAlias is off", async () => {
			mocks.saveRevisionedMock.mockResolvedValue(renameResult());

			await updateEntry({
				data: {
					id: "entry-1",
					unique_name: "חדש",
					title: "כותרת",
					content: "<p>גוף</p>",
					keepOldNameAsAlias: false,
				},
			});

			expect(synonymInserts()).toHaveLength(0);
		});

		it("refuses to silently steal an old name that is already shared", async () => {
			mocks.saveRevisionedMock.mockResolvedValue(renameResult());
			// The FOR UPDATE check finds existing synonym rows for the old name.
			mocks.txQuery.mockResolvedValue([{ id: "syn-1" }]);

			const result = await updateEntry({
				data: {
					id: "entry-1",
					unique_name: "חדש",
					title: "כותרת",
					content: "<p>גוף</p>",
					keepOldNameAsAlias: true,
				},
			});

			expect(result).toMatchObject({
				renamedFrom: "ישן",
				oldNameAliasCreated: false,
			});
			expect(synonymInserts()).toHaveLength(0);
		});

		it("runs the alias writes inside the entry save transaction", async () => {
			mocks.saveRevisionedMock.mockResolvedValue(renameResult());
			mocks.txQuery.mockResolvedValue([]);

			await updateEntry({
				data: {
					id: "entry-1",
					unique_name: "חדש",
					title: "כותרת",
					content: "<p>גוף</p>",
					keepOldNameAsAlias: true,
				},
			});

			// Every synonym write went through the dedicated tx connection —
			// never the autocommit pool.
			for (const call of mocks.txExecute.mock.calls) {
				expect(call[0]).toBe(mocks.conn);
			}
			expect(mocks.execute).not.toHaveBeenCalled();
		});
	});

	describe("deleteEntry", () => {
		it("deletes the entry row", async () => {
			mocks.txExecute.mockResolvedValue({ affectedRows: 1 });

			await expect(deleteEntry({ data: "entry-1" })).resolves.toEqual({
				success: true,
			});
			expect(mocks.txExecute).toHaveBeenCalledWith(
				mocks.conn,
				"DELETE FROM tanahpedia_entry WHERE id = ?",
				["entry-1"],
			);
		});

		it("stores a deadline on the canonical entry ID before deleting the assignment", async () => {
			const expiry = "2030-01-01 00:00:00";
			mocks.txQueryOne.mockResolvedValue({ id: "entry-1" });
			mocks.txQuery
				.mockResolvedValueOnce([{ id: 9, expiry }])
				.mockResolvedValueOnce([]);
			mocks.txExecute.mockResolvedValue({ affectedRows: 1 });
			await deleteEntry({ data: "ENTRY-1" });

			expect(mocks.txExecute.mock.calls).toEqual([
				[
					mocks.conn,
					expect.stringContaining(
						"INSERT INTO website_dedication_expiry_snapshot",
					),
					[
						expect.any(String),
						9,
						expiry,
						JSON.stringify([{ kind: "entry", entryId: "entry-1" }]),
					],
				],
				[mocks.conn, "DELETE FROM tanahpedia_entry WHERE id = ?", ["ENTRY-1"]],
			]);
		});

		it("does not reschedule an entry deadline with a delivery receipt", async () => {
			const expiry = "2020-01-01 00:00:00";
			mocks.txQueryOne.mockResolvedValue({ id: "entry-1" });
			mocks.txQuery
				.mockResolvedValueOnce([{ id: 9, expiry }])
				.mockResolvedValueOnce([{ "1": 1 }]);
			mocks.txExecute.mockResolvedValue({ affectedRows: 1 });
			await deleteEntry({ data: "ENTRY-1" });

			expect(mocks.txQuery).toHaveBeenLastCalledWith(
				mocks.conn,
				expect.stringContaining("FROM website_dedication_expiry_receipt"),
				[9, expiry, "entry:entry-1"],
			);
			expect(mocks.txExecute).toHaveBeenCalledExactlyOnceWith(
				mocks.conn,
				"DELETE FROM tanahpedia_entry WHERE id = ?",
				["ENTRY-1"],
			);
		});
	});

	describe("entry entity links", () => {
		it("lists the entities linked to an entry", async () => {
			mocks.query.mockResolvedValue([
				{ id: "link-1", entry_id: "entry-1", entity_id: "e-1" },
			]);

			await expect(getEntryEntities({ data: "entry-1" })).resolves.toEqual([
				{ id: "link-1", entry_id: "entry-1", entity_id: "e-1" },
			]);
			expect(mocks.query.mock.calls[0]?.[1]).toEqual(["entry-1"]);
		});

		it("assigns an entity to an entry", async () => {
			mocks.execute.mockResolvedValue({ insertId: 1 });

			await expect(
				assignEntity({
					data: { id: "link-1", entry_id: "entry-1", entity_id: "e-1" },
				}),
			).resolves.toEqual({ success: true });
			expect(mocks.execute).toHaveBeenCalledWith(
				expect.stringContaining("INSERT IGNORE INTO tanahpedia_entry_entity"),
				["link-1", "entry-1", "e-1"],
			);
		});

		it("removes an entity link", async () => {
			mocks.execute.mockResolvedValue({ affectedRows: 1 });

			await expect(removeEntity({ data: "link-1" })).resolves.toEqual({
				success: true,
			});
			expect(mocks.execute).toHaveBeenCalledWith(
				"DELETE FROM tanahpedia_entry_entity WHERE id = ?",
				["link-1"],
			);
		});
	});

	describe("website cache invalidation", () => {
		const ENV_KEYS = ["VITE_WEBSITE_URL", "REVALIDATE_SECRET"] as const;
		let savedEnv: Record<string, string | undefined>;
		let fetchSpy: ReturnType<typeof vi.spyOn>;

		beforeEach(() => {
			savedEnv = {};
			for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
			process.env.VITE_WEBSITE_URL = "https://site.test";
			process.env.REVALIDATE_SECRET = "s3cr3t";
			__resetRevalidateForTests();
			fetchSpy = vi
				.spyOn(globalThis, "fetch")
				.mockResolvedValue(new Response("{}", { status: 200 }));
		});

		afterEach(() => {
			for (const key of ENV_KEYS) {
				if (savedEnv[key] === undefined) delete process.env[key];
				else process.env[key] = savedEnv[key];
			}
			fetchSpy.mockRestore();
		});

		/** The typed entity changes posted to the website across all calls. */
		function sentChanges(): Record<string, unknown>[] {
			return fetchSpy.mock.calls.flatMap((call: unknown[]) => {
				const body = (call[1] as RequestInit | undefined)?.body;
				return body ? (JSON.parse(String(body)).changes ?? []) : [];
			});
		}

		/** `entriesRelations` resolves each entry name + its relation tables. */
		function mockEntryRelations(uniqueName: string) {
			mocks.query.mockImplementation((sql: unknown, params: unknown) => {
				return String(sql).includes("unique_name FROM tanahpedia_entry")
					? Promise.resolve(
							(params as string[]).map((id) => ({
								id,
								unique_name: uniqueName,
							})),
						)
					: Promise.resolve([]);
			});
		}

		it("sends the entry change after an entry create", async () => {
			mocks.txExecute.mockResolvedValue({ insertId: 1 });
			mocks.txQueryOne.mockResolvedValue({
				id: "entry-new",
				unique_name: "שם",
				title: "כותרת",
				content: "",
				created_at: "2026-01-01",
				updated_at: "2026-01-01",
			});

			await createEntry({
				data: {
					id: "entry-new",
					unique_name: "שם",
					title: "כותרת",
					content: "",
				},
			});

			expect(sentChanges()).toEqual([
				{ kind: "pedia-entry", uniqueName: "שם" },
			]);
		});

		it("sends the entry change after a changed update", async () => {
			mocks.saveRevisionedMock.mockResolvedValue({
				entry: { id: "entry-1", unique_name: "שם" },
				headRevisionId: "rev-2",
			});

			await updateEntry({
				data: {
					id: "entry-1",
					unique_name: "שם",
					title: "כותרת",
					content: "<p>גוף</p>",
				},
			});

			expect(sentChanges()).toEqual([
				{ kind: "pedia-entry", uniqueName: "שם" },
			]);
		});

		it("skips invalidation when the save was a no-op", async () => {
			mocks.saveRevisionedMock.mockResolvedValue({
				entry: { id: "entry-1" },
				headRevisionId: "rev-1",
				unchanged: true,
			});

			await updateEntry({
				data: {
					id: "entry-1",
					unique_name: "שם",
					title: "כותרת",
					content: "<p>גוף</p>",
				},
			});

			expect(fetchSpy).not.toHaveBeenCalled();
		});

		it("sends entry changes after delete and entity link changes", async () => {
			mockEntryRelations("ערך");
			mocks.execute.mockResolvedValue({ affectedRows: 1 });

			await deleteEntry({ data: "entry-1" });
			expect(sentChanges()).toEqual([
				{
					kind: "pedia-entry",
					uniqueName: "ערך",
					entityTypes: [],
					synonymNames: [],
					refPerekIds: [],
				},
			]);

			fetchSpy.mockClear();
			await assignEntity({
				data: { id: "link-1", entry_id: "entry-1", entity_id: "e-1" },
			});
			expect(sentChanges()).toEqual([
				{
					kind: "pedia-entry",
					uniqueName: "ערך",
					entityTypes: [],
					synonymNames: [],
					refPerekIds: [],
				},
			]);

			fetchSpy.mockClear();
			mocks.queryOne.mockResolvedValue({ entry_id: "entry-1" });
			await removeEntity({ data: "link-1" });
			expect(sentChanges()).toEqual([
				{
					kind: "pedia-entry",
					uniqueName: "ערך",
					entityTypes: [],
					synonymNames: [],
					refPerekIds: [],
				},
			]);
		});

		it("carries both the old and new names after a rename", async () => {
			mocks.saveRevisionedMock.mockResolvedValue({
				entry: { id: "entry-1", unique_name: "חדש" },
				headRevisionId: "rev-2",
				previousUniqueName: "ישן",
			});

			await updateEntry({
				data: {
					id: "entry-1",
					unique_name: "חדש",
					title: "כותרת",
					content: "<p>גוף</p>",
				},
			});

			expect(sentChanges()).toEqual([
				{
					kind: "pedia-entry",
					uniqueName: "חדש",
					oldUniqueName: "ישן",
				},
			]);
		});

		it("carries the removed entry's name after a delete", async () => {
			mockEntryRelations("נמחק");
			mocks.execute.mockResolvedValue({ affectedRows: 1 });

			await deleteEntry({ data: "entry-1" });

			expect(sentChanges()).toEqual([
				{
					kind: "pedia-entry",
					uniqueName: "נמחק",
					entityTypes: [],
					synonymNames: [],
					refPerekIds: [],
				},
			]);
		});

		it("also expires alias and disambiguation pages that lose a target on delete", async () => {
			mocks.query.mockImplementation((sql: unknown, params: unknown) => {
				const text = String(sql);
				if (text.includes("unique_name FROM tanahpedia_entry"))
					return Promise.resolve(
						(params as string[]).map((id) => ({ id, unique_name: "נמחק" })),
					);
				if (text.includes("tanahpedia_entry_synonym"))
					return Promise.resolve([
						{ entry_id: "entry-1", name: "כינוי-א" },
						{ entry_id: "entry-1", name: "כינוי-ב" },
					]);
				return Promise.resolve([]);
			});
			mocks.execute.mockResolvedValue({ affectedRows: 1 });

			await deleteEntry({ data: "entry-1" });

			expect(sentChanges()).toEqual([
				{
					kind: "pedia-entry",
					uniqueName: "נמחק",
					entityTypes: [],
					synonymNames: ["כינוי-א", "כינוי-ב"],
					refPerekIds: [],
				},
			]);
		});

		it("carries the linked entry's name when an entity link is removed", async () => {
			mocks.queryOne.mockResolvedValue({ entry_id: "entry-1" });
			mockEntryRelations("ערך");
			mocks.execute.mockResolvedValue({ affectedRows: 1 });

			await removeEntity({ data: "link-1" });

			expect(sentChanges()).toEqual([
				{
					kind: "pedia-entry",
					uniqueName: "ערך",
					entityTypes: [],
					synonymNames: [],
					refPerekIds: [],
				},
			]);
		});
	});
});

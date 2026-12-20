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
	};
});
vi.mock("~/server/db", () => mocks);
vi.mock("@tanstack/react-start", () => ({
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

import { ARTICLE_CONTENT_CONFLICT } from "~/lib/article-content-conflict";
import { _resetArticleSearchQueueCache } from "~/server/article-content-write.server";
import {
	createArticle,
	deleteArticle,
	getArticle,
	getArticles,
	getArticlesByPerek,
	updateArticle,
} from "~/server/articles";
import { __resetRevalidateForTests } from "~/server/website-revalidate";

const article = {
	perek_id: 1,
	author_id: 2,
	abstract: "",
	name: "מאמר",
	priority: 1,
	content: "<p>תוכן</p>",
	distributable: true,
};

describe("article reads", () => {
	beforeEach(() => {
		for (const mock of [
			mocks.execute,
			mocks.queryOne,
			mocks.query,
			mocks.txExecute,
			mocks.txQuery,
			mocks.txQueryOne,
		])
			mock.mockReset();
		mocks.transaction.mockClear();
		_resetArticleSearchQueueCache();
	});

	it("lists all articles ordered by perek and priority", async () => {
		mocks.query.mockResolvedValue([{ id: 1, name: "מאמר" }]);

		await expect(getArticles()).resolves.toEqual([{ id: 1, name: "מאמר" }]);
		expect(mocks.query).toHaveBeenCalledWith(
			expect.stringContaining("FROM tanah_article"),
		);
	});

	it("returns the articles of one perek with the author name joined", async () => {
		mocks.query.mockResolvedValue([{ id: 3, author_name: 'רש"י' }]);

		await expect(getArticlesByPerek({ data: 42 })).resolves.toEqual([
			{ id: 3, author_name: 'רש"י' },
		]);
		const [sql, params] = mocks.query.mock.calls[0] ?? [];
		expect(String(sql)).toContain("LEFT JOIN tanah_author");
		expect(params).toEqual([42]);
	});

	it("throws when the requested article does not exist", async () => {
		mocks.txQueryOne.mockResolvedValue(null);

		await expect(getArticle({ data: 999 })).rejects.toThrow(
			"Article not found",
		);
	});

	it("reads the edit fingerprint and all relationships from one article snapshot", async () => {
		mocks.txQueryOne.mockResolvedValue({ id: 7, ...article });
		mocks.txQuery
			.mockResolvedValueOnce([{ perek_id: 1, pasuk: 5 }])
			.mockResolvedValueOnce([{ hebrew_month: 11, hebrew_day: 9 }])
			.mockResolvedValueOnce([{ moed_id: 3 }]);

		await expect(getArticle({ data: 7 })).resolves.toMatchObject({
			id: 7,
			content: article.content,
			coveringSources: [{ perek_id: 1, pasuk: 5 }],
			hebrewDates: [{ hebrew_month: 11, hebrew_day: 9 }],
			moedIds: [3],
			editFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/u),
		});
		expect(mocks.transaction).toHaveBeenCalledTimes(1);
		expect(mocks.txQueryOne).toHaveBeenCalledExactlyOnceWith(
			mocks.conn,
			expect.stringContaining("FROM tanah_article WHERE id = ?"),
			[7],
		);
		expect(mocks.txQuery).toHaveBeenNthCalledWith(
			1,
			mocks.conn,
			expect.stringContaining("FROM tanah_article_covering_source"),
			[7],
		);
		expect(mocks.txQuery).toHaveBeenNthCalledWith(
			2,
			mocks.conn,
			expect.stringContaining("FROM tanah_article_hebrew_date"),
			[7],
		);
		expect(mocks.txQuery).toHaveBeenNthCalledWith(
			3,
			mocks.conn,
			expect.stringContaining("FROM tanah_article_moed"),
			[7],
		);
		expect(mocks.queryOne).not.toHaveBeenCalled();
		expect(mocks.query).not.toHaveBeenCalled();
	});
});

describe("article reads on a pre-upgrade schema", () => {
	const errBadField = Object.assign(new Error("bad field"), {
		code: "ER_BAD_FIELD_ERROR",
	});

	beforeEach(() => {
		for (const mock of [
			mocks.execute,
			mocks.queryOne,
			mocks.query,
			mocks.txExecute,
			mocks.txQuery,
			mocks.txQueryOne,
		])
			mock.mockReset();
		mocks.transaction.mockClear();
		_resetArticleSearchQueueCache();
	});

	it("degrades the article list when the coverage columns are missing", async () => {
		mocks.query
			.mockRejectedValueOnce(errBadField)
			.mockResolvedValueOnce([{ id: 1, name: "מאמר" }]);

		await expect(getArticles()).resolves.toEqual([
			{ id: 1, name: "מאמר", coverage_verified: false },
		]);
		expect(mocks.query).toHaveBeenCalledTimes(2);
		expect(String(mocks.query.mock.calls[1]?.[0])).not.toContain(
			"coverage_verified",
		);
	});

	it("degrades the perek article list when the coverage columns are missing", async () => {
		mocks.query
			.mockRejectedValueOnce(errBadField)
			.mockResolvedValueOnce([{ id: 3 }]);

		await expect(getArticlesByPerek({ data: 42 })).resolves.toEqual([
			{ id: 3 },
		]);
		expect(String(mocks.query.mock.calls[1]?.[0])).not.toContain(
			"coverage_verified",
		);
	});

	it("propagates non-schema list failures", async () => {
		mocks.query.mockRejectedValue(new Error("connection reset"));

		await expect(getArticles()).rejects.toThrow("connection reset");
		expect(mocks.query).toHaveBeenCalledTimes(1);
	});

	it("degrades article fetch when the coverage schema is missing", async () => {
		mocks.txQueryOne
			.mockRejectedValueOnce(errBadField)
			.mockResolvedValueOnce({ id: 7, name: "מאמר" });
		mocks.txQuery.mockRejectedValue(errBadField);

		const result = await getArticle({ data: 7 });

		expect(result).toMatchObject({
			id: 7,
			coverage_verified: false,
			coveringSources: undefined,
		});
		expect(mocks.txQueryOne).toHaveBeenCalledTimes(2);
	});

	it("propagates a non-schema failure when fetching one article", async () => {
		mocks.txQueryOne.mockRejectedValue(new Error("deadlock"));

		await expect(getArticle({ data: 7 })).rejects.toThrow("deadlock");
	});

	it("propagates non-schema failures in the perek article list", async () => {
		mocks.query.mockRejectedValue(new Error("deadlock"));

		await expect(getArticlesByPerek({ data: 42 })).rejects.toThrow("deadlock");
	});

	it("reports a missing article when the degraded retry returns null", async () => {
		mocks.txQueryOne
			.mockRejectedValueOnce(errBadField)
			.mockResolvedValueOnce(null);

		await expect(getArticle({ data: 999 })).rejects.toThrow(
			"Article not found",
		);
		expect(mocks.txQueryOne).toHaveBeenCalledTimes(2);
	});
});

describe("article write validation", () => {
	beforeEach(() => {
		for (const mock of [
			mocks.execute,
			mocks.queryOne,
			mocks.query,
			mocks.txExecute,
			mocks.txQuery,
			mocks.txQueryOne,
		])
			mock.mockReset();
		mocks.transaction.mockClear();
		_resetArticleSearchQueueCache();
		mocks.execute.mockResolvedValue({});
	});

	it.each([
		["name", { ...article, name: "" }],
		["perek_id", { ...article, perek_id: 0 }],
		["author_id", { ...article, author_id: 0 }],
	])("rejects a create missing %s before touching the db", async (_, data) => {
		await expect(createArticle({ data })).rejects.toThrow(
			"Name, perek_id, and author_id are required",
		);
		expect(mocks.execute).not.toHaveBeenCalled();
		expect(mocks.transaction).not.toHaveBeenCalled();
	});

	it.each([
		["name", { ...article, id: 7, name: "" }],
		["perek_id", { ...article, id: 7, perek_id: 0 }],
		["author_id", { ...article, id: 7, author_id: 0 }],
	])("rejects an update missing %s before touching the db", async (_, data) => {
		await expect(updateArticle({ data })).rejects.toThrow(
			"Name, perek_id, and author_id are required",
		);
		expect(mocks.execute).not.toHaveBeenCalled();
		expect(mocks.transaction).not.toHaveBeenCalled();
	});

	it("rolls back the create when the new row cannot be read back", async () => {
		mocks.txExecute.mockResolvedValue({ insertId: 7 });
		mocks.txQueryOne.mockResolvedValue(null);

		await expect(createArticle({ data: article })).rejects.toThrow(
			"Failed to retrieve created article",
		);
	});

	it("persists null/0 fallbacks for empty optional fields on create", async () => {
		mocks.txExecute.mockResolvedValue({ insertId: 7 });
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });

		await createArticle({
			data: {
				...article,
				abstract: "",
				priority: 0,
				distributable: false,
				content: "",
			},
		});

		const insert = mocks.txExecute.mock.calls.find(([, sql]) =>
			String(sql).includes("INSERT INTO tanah_article"),
		);
		expect(insert?.[2]).toEqual([1, 2, null, "מאמר", 1, false, null]);
	});

	it.each([
		[
			"body",
			{
				content:
					'<p><a href="https://xn--febl3a.co.il/pedia/example">תוכן</a></p>',
			},
		],
		["metadata", { perek_id: 9 }],
	])(
		"retains a concurrent %s change instead of saving the stale article",
		async (_, patch) => {
			mocks.txQueryOne.mockResolvedValueOnce({ id: 7, ...article });
			const loaded = await getArticle({ data: 7 });
			mocks.txQueryOne.mockResolvedValue({ id: 7, ...article, ...patch });
			await expect(
				updateArticle({
					data: {
						...article,
						id: 7,
						expectedEditFingerprint: loaded.editFingerprint,
					},
				}),
			).rejects.toThrow(ARTICLE_CONTENT_CONFLICT);
			expect(mocks.txQueryOne).toHaveBeenCalledWith(
				mocks.conn,
				expect.stringContaining("FOR UPDATE"),
				[7],
			);
			expect(mocks.txExecute).not.toHaveBeenCalled();
		},
	);

	it("protects a merged article reference from an older editor payload without a fingerprint", async () => {
		mocks.txQueryOne.mockResolvedValue({
			id: 7,
			...article,
			content:
				'<p><a href="https://xn--febl3a.co.il/pedia/example">תוכן</a></p>',
		});
		await expect(
			updateArticle({ data: { ...article, id: 7 } }),
		).rejects.toThrow(ARTICLE_CONTENT_CONFLICT);
		expect(mocks.txExecute).not.toHaveBeenCalled();
	});

	it("lets an older editor save a title when the linked body still matches", async () => {
		const content =
			'<p><a href="https://xn--febl3a.co.il/pedia/example">תוכן</a></p>';
		mocks.txQueryOne.mockResolvedValue({ ...article, id: 7, content });
		await updateArticle({
			data: { ...article, id: 7, name: "כותרת חדשה", content },
		});
		expect(mocks.txExecute).toHaveBeenCalledWith(
			mocks.conn,
			expect.stringContaining("UPDATE tanah_article"),
			expect.arrayContaining(["כותרת חדשה", content]),
		);
	});

	it("keeps concurrent article coverage changes under the edit guard", async () => {
		mocks.txQueryOne.mockResolvedValueOnce({ id: 7, ...article });
		const loaded = await getArticle({ data: 7 });
		mocks.txQueryOne.mockResolvedValue({ id: 7, ...article });
		mocks.txQuery.mockImplementation(async (_conn, sql) =>
			String(sql).includes("FROM tanah_article_covering_source")
				? [{ perek_id: 1, pasuk: 2 }]
				: undefined,
		);
		await expect(
			updateArticle({
				data: {
					...article,
					id: 7,
					expectedEditFingerprint: loaded.editFingerprint,
				},
			}),
		).rejects.toThrow(ARTICLE_CONTENT_CONFLICT);
		expect(mocks.txExecute).not.toHaveBeenCalled();
	});

	it("returns a fresh edit fingerprint after a matching editor save", async () => {
		const content = "<p>עריכה חדשה</p>";
		mocks.txQueryOne.mockResolvedValueOnce({ id: 7, ...article });
		const loaded = await getArticle({ data: 7 });
		mocks.txQueryOne
			.mockResolvedValueOnce({ id: 7, ...article })
			.mockResolvedValueOnce({ id: 7, ...article, content });
		const saved = await updateArticle({
			data: {
				...article,
				id: 7,
				content,
				expectedEditFingerprint: loaded.editFingerprint,
			},
		});
		expect(saved.editFingerprint).toMatch(/^[0-9a-f]{64}$/u);
		expect(saved.editFingerprint).not.toBe(loaded.editFingerprint);
		expect(mocks.txExecute).toHaveBeenCalledWith(
			mocks.conn,
			expect.stringContaining("UPDATE tanah_article"),
			expect.arrayContaining([content]),
		);
	});

	it("leaves revision incrementing to the database trigger so pre-migration saves still work", async () => {
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });

		await updateArticle({ data: { ...article, id: 7 } });

		const update = mocks.txExecute.mock.calls.find(([, sql]) =>
			String(sql).includes("UPDATE tanah_article"),
		);
		expect(String(update?.[1])).not.toContain("revision");
	});

	it("persists null/0 fallbacks for empty optional fields on update", async () => {
		mocks.txExecute.mockResolvedValue({ insertId: 0 });
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });

		await updateArticle({
			data: {
				...article,
				id: 7,
				abstract: "",
				priority: 0,
				distributable: false,
				content: "",
			},
		});

		const update = mocks.txExecute.mock.calls.find(([, sql]) =>
			String(sql).includes("UPDATE tanah_article"),
		);
		expect(update?.[2]).toEqual([1, 2, null, "מאמר", 1, false, null, 7]);
	});
});

describe("article covering sources", () => {
	const errMissingTable = Object.assign(new Error("no such table"), {
		code: "ER_NO_SUCH_TABLE",
	});

	/** SQL strings of every statement run through the (mock) transaction conn. */
	const txSql = () => mocks.txExecute.mock.calls.map(([, sql]) => String(sql));

	beforeEach(() => {
		for (const mock of [
			mocks.execute,
			mocks.queryOne,
			mocks.query,
			mocks.txExecute,
			mocks.txQuery,
			mocks.txQueryOne,
		])
			mock.mockReset();
		mocks.transaction.mockClear();
		_resetArticleSearchQueueCache();
		mocks.execute.mockResolvedValue({});
		// txQuery serves two readers: pasuk-count bounds and the read-back of
		// persisted covering rows — answer by statement shape.
		mocks.txQuery.mockImplementation((_: unknown, sql: string) => {
			if (sql.includes("pasuk_count")) {
				return Promise.resolve([{ id: 1, pasuk_count: 31 }]);
			}
			return Promise.resolve([{ perek_id: 1, pasuk: 5 }]);
		});
	});

	it("persists covering sources with the article in one transaction", async () => {
		mocks.txExecute.mockResolvedValue({ insertId: 7 });
		mocks.txQueryOne.mockResolvedValue({
			id: 7,
			name: "מאמר",
			coverage_verified: true,
		});

		const saved = await createArticle({
			data: {
				...article,
				coveringSources: [
					{ perek_id: 1, pasuk: 5 },
					{ perek_id: 1, pasuk: 7 },
				],
				coverageVerified: true,
			},
		});

		const coveringInsert = mocks.txExecute.mock.calls.find(([, sql]) =>
			String(sql).includes("INSERT INTO tanah_article_covering_source"),
		);
		expect(coveringInsert?.[2]).toEqual([7, 1, 5, 7, 1, 7]);
		const flagUpdate = txSql().find((sql) => sql.includes("coverage_verified"));
		expect(flagUpdate).toContain("UPDATE tanah_article");
		expect(saved.coveringSources).toEqual([{ perek_id: 1, pasuk: 5 }]);
	});

	it("validates coordinates before inserting the article", async () => {
		await expect(
			createArticle({
				data: {
					...article,
					coveringSources: [{ perek_id: 1, pasuk: 0 }],
				},
			}),
		).rejects.toThrow("at least 1");
		expect(
			txSql().some((sql) => sql.includes("INSERT INTO tanah_article")),
		).toBe(false);
	});

	it("rejects duplicate mappings without touching the database", async () => {
		await expect(
			updateArticle({
				data: {
					...article,
					id: 7,
					coveringSources: [
						{ perek_id: 1, pasuk: 5 },
						{ perek_id: 1, pasuk: 5 },
					],
				},
			}),
		).rejects.toThrow("Duplicate covering source");
		expect(mocks.transaction).not.toHaveBeenCalled();
	});

	it("rejects a perek that does not exist", async () => {
		mocks.txQuery.mockResolvedValue([]);
		mocks.txExecute.mockResolvedValue({});

		await expect(
			updateArticle({
				data: {
					...article,
					id: 7,
					coveringSources: [{ perek_id: 999, pasuk: 1 }],
				},
			}),
		).rejects.toThrow("perek 999 does not exist");
	});

	it("rejects a pasuk beyond the canonical perek bound", async () => {
		mocks.txExecute.mockResolvedValue({});

		await expect(
			updateArticle({
				data: {
					...article,
					id: 7,
					coveringSources: [{ perek_id: 1, pasuk: 99 }],
				},
			}),
		).rejects.toThrow("out of range");
	});

	it("rejects the write when canonical pasuk counts were never loaded", async () => {
		mocks.txQuery.mockResolvedValue([{ id: 1, pasuk_count: null }]);
		mocks.txExecute.mockResolvedValue({});

		await expect(
			updateArticle({
				data: {
					...article,
					id: 7,
					coveringSources: [{ perek_id: 1, pasuk: 5 }],
				},
			}),
		).rejects.toThrow("Canonical pasuk count is missing");
	});

	it("omitted coveringSources leaves coverage state untouched", async () => {
		mocks.txExecute.mockResolvedValue({});
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });

		await updateArticle({ data: { ...article, id: 7 } });

		expect(
			txSql().some((sql) => sql.includes("tanah_article_covering_source")),
		).toBe(false);
		expect(txSql().some((sql) => sql.includes("coverage_verified"))).toBe(
			false,
		);
	});

	it("an explicit empty list clears mappings and marks coverage unknown", async () => {
		mocks.txExecute.mockResolvedValue({});
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });

		await updateArticle({
			data: { ...article, id: 7, coveringSources: [], coverageVerified: false },
		});

		expect(
			txSql().some((sql) =>
				sql.includes("DELETE FROM tanah_article_covering_source"),
			),
		).toBe(true);
		expect(
			txSql().some((sql) =>
				sql.includes("INSERT INTO tanah_article_covering_source"),
			),
		).toBe(false);
		const flagUpdate = mocks.txExecute.mock.calls.find(([, sql]) =>
			String(sql).includes("coverage_verified"),
		);
		expect(flagUpdate?.[2]).toEqual([false, 7]);
	});

	it("rejects verified coverage with an explicitly empty mapping set", async () => {
		mocks.txExecute.mockResolvedValue({});

		await expect(
			updateArticle({
				data: {
					...article,
					id: 7,
					coveringSources: [],
					coverageVerified: true,
				},
			}),
		).rejects.toThrow(
			"Verified coverage requires at least one covering source",
		);
	});

	it("coverageVerified alone updates only the flag and requires stored rows", async () => {
		mocks.txQuery.mockImplementation((_: unknown, sql: string) => {
			if (sql.includes("COUNT(*)")) {
				return Promise.resolve([{ covering_count: 0 }]);
			}
			return Promise.resolve([]);
		});
		mocks.txExecute.mockResolvedValue({});

		await expect(
			updateArticle({ data: { ...article, id: 7, coverageVerified: true } }),
		).rejects.toThrow("no covering sources");
		expect(
			txSql().some((sql) => sql.includes("tanah_article_covering_source")),
		).toBe(false);
	});

	it("delete removes covering rows inside the same transaction", async () => {
		mocks.txExecute.mockResolvedValue({});

		await deleteArticle({ data: 7 });

		const coveringDelete = mocks.txExecute.mock.calls.findIndex(([, sql]) =>
			String(sql).includes("DELETE FROM tanah_article_covering_source"),
		);
		const articleDelete = mocks.txExecute.mock.calls.findIndex(([, sql]) =>
			String(sql).includes("DELETE FROM tanah_article WHERE"),
		);
		expect(coveringDelete).toBeGreaterThanOrEqual(0);
		expect(articleDelete).toBeGreaterThan(coveringDelete);
	});

	it("stores an assignment-only expiry before deleting its article", async () => {
		const expiry = "2030-01-01 00:00:00";
		mocks.txQueryOne.mockResolvedValue({ id: 7 });
		mocks.txQuery
			.mockResolvedValueOnce([{ id: 9, expiry }])
			.mockResolvedValueOnce([]);
		mocks.txExecute.mockResolvedValue({});
		await deleteArticle({ data: 7 });

		const writes = mocks.txExecute.mock.calls;
		const snapshotIndex = writes.findIndex(([, sql]) =>
			String(sql).includes("INSERT INTO website_dedication_expiry_snapshot"),
		);
		const deleteIndex = writes.findIndex(([, sql]) =>
			String(sql).includes("DELETE FROM tanah_article WHERE"),
		);
		expect(snapshotIndex).toBeGreaterThanOrEqual(0);
		expect(deleteIndex).toBeGreaterThan(snapshotIndex);
		expect(writes[snapshotIndex]).toEqual([
			mocks.conn,
			expect.any(String),
			[
				expect.any(String),
				9,
				expiry,
				JSON.stringify([{ kind: "article", articleId: 7 }]),
			],
		]);
	});

	it("delete tolerates a pre-upgrade schema with no covering table", async () => {
		mocks.txExecute.mockImplementation((_: unknown, sql: string) => {
			if (String(sql).includes("tanah_article_covering_source")) {
				return Promise.reject(errMissingTable);
			}
			return Promise.resolve({});
		});

		await expect(deleteArticle({ data: 7 })).resolves.toEqual({
			success: true,
		});
	});

	it("an unverified empty coverage write tolerates a pre-upgrade schema", async () => {
		// The new-article form always submits coveringSources: [] — on a
		// database without the covering-source schema "coverage unknown" is
		// already the only possible state, so the save must not fail.
		mocks.txExecute.mockImplementation((_: unknown, sql: string) => {
			if (
				String(sql).includes("tanah_article_covering_source") ||
				String(sql).includes("coverage_verified")
			) {
				return Promise.reject(errMissingTable);
			}
			return Promise.resolve({ insertId: 7 });
		});
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });
		mocks.txQuery.mockRejectedValue(errMissingTable);

		const saved = await createArticle({
			data: { ...article, coveringSources: [], coverageVerified: false },
		});
		expect(saved.id).toBe(7);

		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });
		await expect(
			updateArticle({
				data: {
					...article,
					id: 7,
					coveringSources: [],
					coverageVerified: false,
				},
			}),
		).resolves.toMatchObject({ id: 7 });
	});

	it("authored covering rows still fail when the schema is missing", async () => {
		mocks.txQuery.mockRejectedValue(
			Object.assign(new Error("unknown column"), {
				code: "ER_BAD_FIELD_ERROR",
			}),
		);
		mocks.txExecute.mockResolvedValue({});

		await expect(
			updateArticle({
				data: {
					...article,
					id: 7,
					coveringSources: [{ perek_id: 1, pasuk: 5 }],
					coverageVerified: true,
				},
			}),
		).rejects.toThrow("unknown column");
	});

	it("coverageVerified:true alone surfaces failure when the schema is missing", async () => {
		mocks.txQuery.mockRejectedValue(errMissingTable);
		mocks.txExecute.mockResolvedValue({});

		await expect(
			updateArticle({ data: { ...article, id: 7, coverageVerified: true } }),
		).rejects.toThrow("no such table");
	});

	it("coverageVerified:false alone tolerates a pre-upgrade schema", async () => {
		mocks.txExecute.mockImplementation((_: unknown, sql: string) => {
			if (String(sql).includes("coverage_verified")) {
				return Promise.reject(
					Object.assign(new Error("unknown column"), {
						code: "ER_BAD_FIELD_ERROR",
					}),
				);
			}
			return Promise.resolve({});
		});
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });

		await expect(
			updateArticle({
				data: { ...article, id: 7, coverageVerified: false },
			}),
		).resolves.toMatchObject({ id: 7 });
	});

	it("degrades the read-back column list when a save runs on a pre-upgrade schema", async () => {
		mocks.txExecute.mockImplementation((_: unknown, sql: string) => {
			if (String(sql).includes("tanah_article_covering_source")) {
				return Promise.reject(errMissingTable);
			}
			return Promise.resolve({ insertId: 7 });
		});
		mocks.txQueryOne.mockImplementation((_: unknown, sql: string) => {
			if (String(sql).includes("coverage_verified")) {
				return Promise.reject(errMissingTable);
			}
			return Promise.resolve({ id: 7, name: "מאמר" });
		});
		mocks.txQuery.mockRejectedValue(errMissingTable);

		const saved = await createArticle({
			data: { ...article, coveringSources: [], coverageVerified: false },
		});

		expect(saved).toMatchObject({ id: 7, coverage_verified: false });
		expect(mocks.txQueryOne).toHaveBeenCalledTimes(2);
	});

	it("rethrows non-schema errors from the coverage write", async () => {
		mocks.txExecute.mockImplementation((_: unknown, sql: string) => {
			if (String(sql).includes("tanah_article_covering_source")) {
				return Promise.reject(new Error("disk full"));
			}
			return Promise.resolve({});
		});

		await expect(
			updateArticle({
				data: {
					...article,
					id: 7,
					coveringSources: [],
					coverageVerified: false,
				},
			}),
		).rejects.toThrow("disk full");
	});

	it("tolerates numeric errno codes for a missing covering schema on delete", async () => {
		mocks.txExecute.mockImplementation((_: unknown, sql: string) => {
			if (String(sql).includes("tanah_article_covering_source")) {
				return Promise.reject(
					Object.assign(new Error("missing"), { errno: 1146 }),
				);
			}
			return Promise.resolve({});
		});

		await expect(deleteArticle({ data: 7 })).resolves.toEqual({
			success: true,
		});
	});

	it("does not degrade a coverage write on a non-object failure", async () => {
		mocks.txExecute.mockImplementation((_: unknown, sql: string) => {
			if (String(sql).includes("tanah_article_covering_source")) {
				return Promise.reject("aborted");
			}
			return Promise.resolve({});
		});

		await expect(deleteArticle({ data: 7 })).rejects.toBe("aborted");
	});

	it("getArticle returns the persisted covering sources", async () => {
		mocks.txQueryOne.mockResolvedValue({
			id: 7,
			name: "מאמר",
			coverage_verified: true,
		});
		mocks.txQuery.mockResolvedValueOnce([
			{ perek_id: 1, pasuk: 5 },
			{ perek_id: 2, pasuk: 3 },
		]);

		const loaded = await getArticle({ data: 7 });

		expect(loaded.coveringSources).toEqual([
			{ perek_id: 1, pasuk: 5 },
			{ perek_id: 2, pasuk: 3 },
		]);
		expect(loaded.coverage_verified).toBe(true);
	});

	it("getArticle reports coveringSources undefined when the schema is missing", async () => {
		mocks.txQueryOne.mockResolvedValue({
			id: 7,
			name: "מאמר",
			coverage_verified: false,
		});
		mocks.txQuery.mockRejectedValue(errMissingTable);

		const loaded = await getArticle({ data: 7 });

		expect(loaded.coveringSources).toBeUndefined();
	});

	it("propagates a non-schema failure from the covering-source query", async () => {
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });
		mocks.txQuery.mockRejectedValue(new Error("disk full"));

		await expect(getArticle({ data: 7 })).rejects.toThrow("disk full");
	});

	it("propagates a non-schema failure from the covering read-back", async () => {
		mocks.txExecute.mockResolvedValue({});
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });
		mocks.txQuery.mockRejectedValue(new Error("deadlock"));

		await expect(
			updateArticle({ data: { ...article, id: 7 } }),
		).rejects.toThrow("deadlock");
	});

	it("rejects non-integer covering coordinates before touching the db", async () => {
		await expect(
			updateArticle({
				data: {
					...article,
					id: 7,
					coveringSources: [{ perek_id: 1.5, pasuk: 1 }],
				},
			}),
		).rejects.toThrow("integer perek and pasuk");
		expect(mocks.transaction).not.toHaveBeenCalled();
	});

	it("rejects verified-only coverage on create when nothing is persisted", async () => {
		mocks.txExecute.mockResolvedValue({ insertId: 7 });
		mocks.txQuery.mockImplementation((_: unknown, sql: string) => {
			if (String(sql).includes("COUNT(*)")) {
				return Promise.resolve([{ covering_count: 0 }]);
			}
			return Promise.resolve([]);
		});

		await expect(
			createArticle({ data: { ...article, coverageVerified: true } }),
		).rejects.toThrow("Cannot verify coverage");
	});

	it("coverageVerified:true alone succeeds when rows are already persisted", async () => {
		mocks.txQuery.mockImplementation((_: unknown, sql: string) => {
			if (String(sql).includes("COUNT(*)")) {
				return Promise.resolve([{ covering_count: 2 }]);
			}
			return Promise.resolve([{ perek_id: 1, pasuk: 5 }]);
		});
		mocks.txExecute.mockResolvedValue({});
		mocks.txQueryOne.mockResolvedValue({
			id: 7,
			name: "מאמר",
			coverage_verified: true,
		});

		const saved = await updateArticle({
			data: { ...article, id: 7, coverageVerified: true },
		});

		expect(saved.id).toBe(7);
		const flagUpdate = mocks.txExecute.mock.calls.find(([, sql]) =>
			String(sql).includes("coverage_verified"),
		);
		expect(flagUpdate?.[2]).toEqual([true, 7]);
	});

	it("coverageVerified:true rejects when the count query returns no row", async () => {
		mocks.txQuery.mockImplementation((_: unknown, sql: string) => {
			if (String(sql).includes("COUNT(*)")) {
				return Promise.resolve([]);
			}
			return Promise.resolve([]);
		});
		mocks.txExecute.mockResolvedValue({});

		await expect(
			updateArticle({ data: { ...article, id: 7, coverageVerified: true } }),
		).rejects.toThrow("no covering sources");
	});
});

describe("website cache invalidation", () => {
	const ENV_KEYS = ["VITE_WEBSITE_URL", "REVALIDATE_SECRET"] as const;
	let savedEnv: Record<string, string | undefined>;
	let fetchSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		for (const mock of [
			mocks.execute,
			mocks.queryOne,
			mocks.query,
			mocks.txExecute,
			mocks.txQuery,
			mocks.txQueryOne,
		])
			mock.mockReset();
		mocks.transaction.mockClear();
		_resetArticleSearchQueueCache();
		mocks.execute.mockResolvedValue({});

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

	it("sends the article change after a committed create", async () => {
		mocks.txExecute.mockResolvedValue({ insertId: 7 });
		mocks.txQueryOne.mockResolvedValue({
			id: 7,
			name: "מאמר",
			perek_id: 5,
			author_id: 2,
		});

		await createArticle({ data: article });

		expect(sentChanges()).toEqual([
			{ kind: "article", id: 7, perekIds: [5], authorIds: [2] },
		]);
		const [, init] = fetchSpy.mock.calls[0];
		expect(init?.method).toBe("POST");
		expect(new Headers(init?.headers).get("content-type")).toBe(
			"application/json",
		);
	});

	it("sends the article change after a committed update", async () => {
		mocks.txExecute.mockResolvedValue({});
		mocks.txQuery.mockResolvedValue([]);
		mocks.txQueryOne
			.mockResolvedValueOnce({ perek_id: 1, author_id: 2 })
			.mockResolvedValue({ id: 7, name: "מאמר", perek_id: 1, author_id: 2 });

		await updateArticle({ data: { ...article, id: 7 } });

		expect(sentChanges()).toEqual([
			{ kind: "article", id: 7, perekIds: [1], authorIds: [2] },
		]);
	});

	it("sends the deleted article's associations after a committed delete", async () => {
		mocks.queryOne.mockResolvedValue({ perek_id: 5, author_id: 2 });
		mocks.query.mockResolvedValue([]);
		mocks.txExecute.mockResolvedValue({});

		await deleteArticle({ data: 7 });

		expect(sentChanges()).toEqual([
			{ kind: "article", id: 7, perekIds: [5], authorIds: [2] },
		]);
	});

	it("carries both the new and stale perek ids after a perek move", async () => {
		mocks.txExecute.mockResolvedValue({});
		mocks.txQuery.mockResolvedValue([]);
		mocks.txQueryOne
			.mockResolvedValueOnce({ perek_id: 5, author_id: 2 })
			.mockResolvedValue({ id: 7, name: "מאמר", perek_id: 9, author_id: 2 });

		await updateArticle({ data: { ...article, id: 7, perek_id: 9 } });

		const change = sentChanges()[0];
		expect(change).toMatchObject({ kind: "article", id: 7 });
		expect([...((change?.perekIds ?? []) as number[])].sort()).toEqual([5, 9]);
		expect(change?.authorIds).toEqual([2]);
	});

	it("carries both the new and stale author ids after an author move", async () => {
		mocks.txExecute.mockResolvedValue({});
		mocks.txQuery.mockResolvedValue([]);
		mocks.txQueryOne
			.mockResolvedValueOnce({ perek_id: 1, author_id: 3 })
			.mockResolvedValue({ id: 7, name: "מאמר", perek_id: 1, author_id: 2 });

		await updateArticle({ data: { ...article, id: 7, author_id: 2 } });

		const change = sentChanges()[0];
		expect(change?.perekIds).toEqual([1]);
		expect([...((change?.authorIds ?? []) as number[])].sort()).toEqual([2, 3]);
	});

	it("expires the moadim an article links to on create", async () => {
		mocks.txExecute.mockResolvedValue({ insertId: 7 });
		mocks.txQuery.mockImplementation((_: unknown, sql: string) => {
			const text = String(sql);
			if (text.includes("FROM tanah_moed") && text.includes("slug"))
				return Promise.resolve([{ id: 3, slug: "פסח" }]);
			if (text.includes("FROM tanah_moed")) return Promise.resolve([{ id: 3 }]);
			if (text.includes("FROM tanah_article_moed")) return Promise.resolve([]);
			return Promise.resolve([]);
		});
		mocks.txQueryOne.mockResolvedValue({
			id: 7,
			name: "מאמר",
			perek_id: 5,
			author_id: 2,
		});

		await createArticle({ data: { ...article, moedIds: [3] } });

		expect(
			mocks.txExecute.mock.calls.some(([, sql]) =>
				String(sql).includes("INSERT INTO tanah_article_moed"),
			),
		).toBe(true);
		expect(sentChanges()).toEqual([
			{ kind: "article", id: 7, perekIds: [5], authorIds: [2] },
			{ kind: "moed", id: 3, slug: "פסח" },
		]);
	});

	it("expires the old and new moadim after a link-set replace on update", async () => {
		mocks.txExecute.mockResolvedValue({});
		mocks.txQuery.mockImplementation((_: unknown, sql: string) => {
			const text = String(sql);
			if (text.includes("FROM tanah_article_moed"))
				// The article currently links to moed 2.
				return Promise.resolve([{ id: 2, slug: "ישן" }]);
			if (text.includes("slug"))
				// Slug resolution for the added moed.
				return Promise.resolve([{ id: 5, slug: "חדש" }]);
			if (text.includes("FROM tanah_moed")) return Promise.resolve([{ id: 5 }]);
			return Promise.resolve([]);
		});
		mocks.txQueryOne
			.mockResolvedValueOnce({ perek_id: 1, author_id: 2 })
			.mockResolvedValue({ id: 7, name: "מאמר", perek_id: 1, author_id: 2 });

		await updateArticle({ data: { ...article, id: 7, moedIds: [5] } });

		expect(sentChanges()).toEqual([
			{ kind: "article", id: 7, perekIds: [1], authorIds: [2] },
			{ kind: "moed", id: 2, slug: "ישן" },
			{ kind: "moed", id: 5, slug: "חדש" },
		]);
	});

	it("leaves the moed change list empty when the link set did not move", async () => {
		mocks.txExecute.mockResolvedValue({});
		mocks.txQuery.mockImplementation((_: unknown, sql: string) => {
			const text = String(sql);
			if (text.includes("FROM tanah_article_moed"))
				return Promise.resolve([{ id: 3, slug: "פסח" }]);
			if (text.includes("FROM tanah_moed")) return Promise.resolve([{ id: 3 }]);
			return Promise.resolve([]);
		});
		mocks.txQueryOne
			.mockResolvedValueOnce({ perek_id: 1, author_id: 2 })
			.mockResolvedValue({ id: 7, name: "מאמר", perek_id: 1, author_id: 2 });

		await updateArticle({ data: { ...article, id: 7, moedIds: [3] } });

		expect(sentChanges()).toEqual([
			{ kind: "article", id: 7, perekIds: [1], authorIds: [2] },
		]);
	});

	it("expires the moeds whose links cascaded with the deleted article", async () => {
		mocks.queryOne.mockResolvedValue({ perek_id: 5, author_id: 2 });
		mocks.query.mockImplementation((sql: string) => {
			const text = String(sql);
			if (text.includes("FROM tanah_article_moed"))
				return Promise.resolve([{ moed_id: 3 }]);
			if (text.includes("FROM tanah_moed"))
				return Promise.resolve([{ id: 3, slug: "פסח" }]);
			return Promise.resolve([]);
		});
		mocks.txExecute.mockResolvedValue({});

		await deleteArticle({ data: 7 });

		expect(sentChanges()).toEqual([
			{ kind: "article", id: 7, perekIds: [5], authorIds: [2] },
			{ kind: "moed", id: 3, slug: "פסח" },
		]);
	});

	it("carries the destroyed coverage spans after a coverage replace", async () => {
		mocks.txExecute.mockResolvedValue({});
		mocks.txQuery.mockResolvedValue([
			{ perek_id: 5, pasuk: 1 },
			{ perek_id: 5, pasuk: 2 },
		]);
		mocks.txQueryOne
			.mockResolvedValueOnce({ perek_id: 1, author_id: 2 })
			.mockResolvedValue({ id: 7, name: "מאמר", perek_id: 1, author_id: 2 });

		await updateArticle({ data: { ...article, id: 7 } });

		expect(sentChanges()[0]?.coveringSpans).toEqual([
			{ perekId: 5, pasukFrom: 1, pasukTo: 2 },
		]);
	});

	it("carries only the new perek when the article row was already gone", async () => {
		mocks.txExecute.mockResolvedValue({});
		mocks.txQuery.mockResolvedValue([]);
		mocks.txQueryOne
			.mockResolvedValueOnce(null)
			.mockResolvedValue({ id: 7, name: "מאמר", perek_id: 9, author_id: 2 });

		await updateArticle({ data: { ...article, id: 7, perek_id: 9 } });

		expect(sentChanges()).toEqual([
			{ kind: "article", id: 7, perekIds: [9], authorIds: [2] },
		]);
	});

	it("sends nothing when the deleted article row was already gone", async () => {
		mocks.queryOne.mockResolvedValue(null);
		mocks.query.mockResolvedValue([]);
		mocks.txExecute.mockResolvedValue({});

		await deleteArticle({ data: 7 });

		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it("still resolves the save when the website is unreachable", async () => {
		fetchSpy.mockRejectedValue(new Error("connect refused"));
		vi.spyOn(console, "error").mockImplementation(() => {});
		mocks.txExecute.mockResolvedValue({ insertId: 7 });
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });

		const saved = await createArticle({ data: article });
		expect(saved.id).toBe(7);
	});

	it("does not call the website at all when revalidation is not configured", async () => {
		delete process.env.VITE_WEBSITE_URL;
		delete process.env.REVALIDATE_SECRET;
		vi.spyOn(console, "warn").mockImplementation(() => {});
		mocks.txExecute.mockResolvedValue({ insertId: 7 });
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });

		const saved = await createArticle({ data: article });
		expect(saved.id).toBe(7);
		expect(fetchSpy).not.toHaveBeenCalled();
	});
});

describe("article Hebrew dates (#3098)", () => {
	const errMissingTable = Object.assign(new Error("no such table"), {
		code: "ER_NO_SUCH_TABLE",
	});
	const txSql = () => mocks.txExecute.mock.calls.map(([, sql]) => String(sql));

	beforeEach(() => {
		for (const mock of [
			mocks.execute,
			mocks.queryOne,
			mocks.query,
			mocks.txExecute,
			mocks.txQuery,
			mocks.txQueryOne,
		])
			mock.mockReset();
		mocks.transaction.mockClear();
		_resetArticleSearchQueueCache();
		vi.spyOn(console, "warn").mockImplementation(() => {});
		mocks.execute.mockResolvedValue({});
		// txQuery serves the conflict check, the persisted date read-back and
		// the covering rows — answer by statement shape.
		mocks.txQuery.mockImplementation((_: unknown, sql: string) => {
			if (
				String(sql).includes("tanah_article_hebrew_date") &&
				String(sql).includes("article_id <>")
			) {
				return Promise.resolve([]);
			}
			if (String(sql).includes("tanah_article_hebrew_date")) {
				return Promise.resolve([{ hebrew_month: 11, hebrew_day: 9 }]);
			}
			return Promise.resolve([]);
		});
		// The post-commit invalidation reads the prepared-bulletin list — no
		// prepared rows means nothing to delete.
		mocks.query.mockResolvedValue([]);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("persists date assignments with the new article in one transaction", async () => {
		mocks.txExecute.mockResolvedValue({ insertId: 7 });
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });

		const saved = await createArticle({
			data: { ...article, hebrewDates: [{ hebrew_month: 11, hebrew_day: 9 }] },
		});

		const dateInsert = mocks.txExecute.mock.calls.find(([, sql]) =>
			String(sql).includes("INSERT INTO tanah_article_hebrew_date"),
		);
		expect(dateInsert?.[2]).toEqual([7, 11, 9]);
		expect(saved.hebrewDates).toEqual([{ hebrew_month: 11, hebrew_day: 9 }]);
	});

	it("replaces persisted dates on update inside the save transaction", async () => {
		mocks.txExecute.mockResolvedValue({});
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });

		await updateArticle({
			data: {
				...article,
				id: 7,
				hebrewDates: [{ hebrew_month: 8, hebrew_day: 5 }],
			},
		});

		const deleteIdx = mocks.txExecute.mock.calls.findIndex(([, sql]) =>
			String(sql).includes("DELETE FROM tanah_article_hebrew_date"),
		);
		const insertIdx = mocks.txExecute.mock.calls.findIndex(([, sql]) =>
			String(sql).includes("INSERT INTO tanah_article_hebrew_date"),
		);
		expect(deleteIdx).toBeGreaterThanOrEqual(0);
		expect(insertIdx).toBeGreaterThan(deleteIdx);
		expect(mocks.txExecute.mock.calls[insertIdx]?.[2]).toEqual([7, 8, 5]);
	});

	it("omitted hebrewDates leaves persisted assignments untouched", async () => {
		mocks.txExecute.mockResolvedValue({});
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });

		await updateArticle({ data: { ...article, id: 7 } });

		expect(
			txSql().some((sql) => sql.includes("tanah_article_hebrew_date")),
		).toBe(false);
	});

	it("rejects an invalid date before touching the database", async () => {
		await expect(
			updateArticle({
				data: {
					...article,
					id: 7,
					hebrewDates: [{ hebrew_month: 15, hebrew_day: 1 }],
				},
			}),
		).rejects.toThrow(/between 1 and 14/);
		expect(mocks.transaction).not.toHaveBeenCalled();
	});

	it("rejects a date another article already holds", async () => {
		mocks.txExecute.mockResolvedValue({});
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });
		mocks.txQuery.mockImplementation((_: unknown, sql: string) => {
			if (
				String(sql).includes("tanah_article_hebrew_date") &&
				String(sql).includes("article_id <>")
			) {
				return Promise.resolve([{ article_id: 2199 }]);
			}
			return Promise.resolve([]);
		});

		await expect(
			updateArticle({
				data: {
					...article,
					id: 7,
					hebrewDates: [{ hebrew_month: 11, hebrew_day: 9 }],
				},
			}),
		).rejects.toThrow(/already assigned to article 2199/);
	});

	it("rejects a create assigning dates to a non-distributable article", async () => {
		mocks.txExecute.mockResolvedValue({ insertId: 7 });
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });

		await expect(
			createArticle({
				data: {
					...article,
					distributable: false,
					hebrewDates: [{ hebrew_month: 11, hebrew_day: 9 }],
				},
			}),
		).rejects.toThrow(/must stay distributable/);
	});

	it("rejects a create assigning dates to a body-less article", async () => {
		mocks.txExecute.mockResolvedValue({ insertId: 7 });
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });

		await expect(
			createArticle({
				data: {
					...article,
					content: "",
					hebrewDates: [{ hebrew_month: 11, hebrew_day: 9 }],
				},
			}),
		).rejects.toThrow(/non-empty body/);
	});
	it.each(["create", "update"])(
		"rejects a %s leaving recurring dates on a recording-only article",
		async (operation) => {
			mocks.txExecute.mockResolvedValue({ insertId: 7 });
			mocks.txQueryOne.mockResolvedValue({ id: 7, name: "שיעור" });
			const data = {
				...article,
				name: "שיעור",
				content:
					'<h1>שיעור</h1><h2>להאזנה</h2><audio src="lesson.opus"></audio>',
				hebrewDates: [{ hebrew_month: 11, hebrew_day: 9 }],
			};
			await expect(
				operation === "create"
					? createArticle({ data })
					: updateArticle({ data: { ...data, id: 7 } }),
			).rejects.toThrow(/written content/);
		},
	);

	it("rejects an update that un-distributes an article already owning dates", async () => {
		// hebrewDates is omitted — the persisted assignment (mocked read-back)
		// must still block an update that drops distribution eligibility.
		mocks.txExecute.mockResolvedValue({});
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });

		await expect(
			updateArticle({
				data: { ...article, id: 7, distributable: false },
			}),
		).rejects.toThrow(/must stay distributable/);
	});

	it("rejects an update that empties the body of an article already owning dates", async () => {
		mocks.txExecute.mockResolvedValue({});
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });

		await expect(
			updateArticle({
				data: { ...article, id: 7, content: "   " },
			}),
		).rejects.toThrow(/non-empty body/);
	});

	it("allows clearing dates while making the article ineligible", async () => {
		// Clearing the assignment is the documented escape: with no dates
		// left behind, an ineligible article saves fine.
		mocks.txExecute.mockResolvedValue({});
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });
		mocks.txQuery.mockImplementation((_: unknown, sql: string) => {
			if (String(sql).includes("tanah_article_hebrew_date")) {
				return Promise.resolve([]);
			}
			return Promise.resolve([]);
		});

		const saved = await updateArticle({
			data: { ...article, id: 7, distributable: false, hebrewDates: [] },
		});
		expect(saved.id).toBe(7);
	});

	it("getArticle returns the persisted date assignments", async () => {
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });
		mocks.txQuery.mockImplementation((_conn, sql: string) => {
			if (String(sql).includes("tanah_article_hebrew_date")) {
				return Promise.resolve([
					{ hebrew_month: 8, hebrew_day: 5 },
					{ hebrew_month: 11, hebrew_day: 9 },
				]);
			}
			return Promise.resolve([]);
		});

		const loaded = await getArticle({ data: 7 });

		expect(loaded.hebrewDates).toEqual([
			{ hebrew_month: 8, hebrew_day: 5 },
			{ hebrew_month: 11, hebrew_day: 9 },
		]);
	});

	it("getArticle reports hebrewDates undefined when the schema is missing", async () => {
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });
		mocks.txQuery.mockImplementation((_conn, sql: string) => {
			if (String(sql).includes("tanah_article_hebrew_date")) {
				return Promise.reject(errMissingTable);
			}
			return Promise.resolve([]);
		});

		const loaded = await getArticle({ data: 7 });

		expect(loaded.hebrewDates).toBeUndefined();
	});

	it("propagates a non-schema failure from the date read-back", async () => {
		mocks.txExecute.mockResolvedValue({});
		mocks.txQueryOne.mockResolvedValue({ id: 7, name: "מאמר" });
		mocks.txQuery.mockImplementation((_: unknown, sql: string) => {
			if (String(sql).includes("tanah_article_hebrew_date")) {
				return Promise.reject(new Error("deadlock"));
			}
			return Promise.resolve([]);
		});

		await expect(
			updateArticle({ data: { ...article, id: 7 } }),
		).rejects.toThrow("deadlock");
	});

	it("delete invalidates unsent bulletins for the article's dates", async () => {
		mocks.txExecute.mockResolvedValue({});
		// query serves covering rows, the article's dates, the moed link set
		// (#3101), then the prepared bulletins list plus that bulletin's
		// delivery statuses.
		mocks.query
			.mockResolvedValueOnce([]) // covering sources
			.mockResolvedValueOnce([{ hebrew_month: 11, hebrew_day: 9 }]) // dates
			.mockResolvedValueOnce([]) // moed ids
			.mockResolvedValueOnce([{ bulletin_date: "2024-08-13" }]) // prepared
			.mockResolvedValueOnce([{ status: "pending" }]); // deliveries

		await deleteArticle({ data: 7 });

		expect(
			mocks.execute.mock.calls.some(([sql]) =>
				String(sql).includes("DELETE FROM tanah_daily_bulletin"),
			),
		).toBe(true);
	});
});

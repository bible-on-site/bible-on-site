/**
 * Unit tests for the articles service
 */

// Mock the api-client module before importing the service
jest.mock("../../../src/lib/api-client", () => ({
	query: jest.fn(),
}));

// Mock the authors service to avoid S3 availability checks
jest.mock("../../../src/lib/authors/service", () => ({
	getAuthorImageUrl: jest.fn(
		(authorId: number) =>
			`https://test-bucket.s3.test-region.amazonaws.com/authors/high-res/${authorId}.jpg`,
	),
}));

import { query } from "../../../src/lib/api-client";
import {
	getAllArticleIdsByPerek,
	getAllArticlePerekIdPairs,
	getArticleById,
	getArticleSummariesByPerekId,
	getArticleSummariesByPerekIds,
	getArticleSummariesForRangeGroups,
	getArticleSummariesForRanges,
	getArticlesByPerekId,
	getFurtherReadingSummariesByPerekId,
	getFurtherReadingSummariesByPerekIds,
} from "../../../src/lib/articles";

const mockQuery = query as jest.MockedFunction<typeof query>;

describe("articles service", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		// Suppress console.warn during tests
		jest.spyOn(console, "warn").mockImplementation(() => {});
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe("getArticlesByPerekId", () => {
		it("returns mapped articles with author info when query succeeds", async () => {
			const mockRows = [
				{
					id: 1,
					perek_id: 42,
					author_id: 10,
					abstract: "<p>Test abstract</p>",
					content: "<p>Full content</p>",
					name: "Test Article",
					priority: 1,
					author_name: "הרב ישראל",
				},
				{
					id: 2,
					perek_id: 42,
					author_id: 20,
					abstract: null,
					content: null,
					name: "Another Article",
					priority: 2,
					author_name: "הרב יעקב",
				},
			];

			mockQuery.mockResolvedValue(mockRows);

			const result = await getArticlesByPerekId(42);

			// Second query: stored reading metrics (#2607).
			expect(mockQuery).toHaveBeenCalledTimes(2);
			expect(mockQuery).toHaveBeenNthCalledWith(
				2,
				expect.stringContaining("tanah_article_metric"),
				[1, 2],
			);
			expect(mockQuery).toHaveBeenCalledWith(
				expect.stringContaining(
					"a.id, a.perek_id, a.author_id, a.abstract, a.content, a.name, a.priority",
				),
				[42],
			);

			expect(result).toEqual([
				{
					id: 1,
					perekId: 42,
					authorId: 10,
					abstract: "<p>Test abstract</p>",
					content: "<p>Full content</p>",
					name: "Test Article",
					priority: 1,
					authorName: "הרב ישראל",
					authorImageUrl:
						"https://test-bucket.s3.test-region.amazonaws.com/authors/high-res/10.jpg",
				},
				{
					id: 2,
					perekId: 42,
					authorId: 20,
					abstract: null,
					content: null,
					name: "Another Article",
					priority: 2,
					authorName: "הרב יעקב",
					authorImageUrl:
						"https://test-bucket.s3.test-region.amazonaws.com/authors/high-res/20.jpg",
				},
			]);
		});

		it("attaches stored reading metrics only where a metric row exists (#2607)", async () => {
			const mockRows = [
				{
					id: 1,
					perek_id: 42,
					author_id: 10,
					abstract: null,
					content: "<p>full</p>",
					name: "First",
					priority: 1,
					author_name: "הרב ישראל",
				},
				{
					id: 2,
					perek_id: 42,
					author_id: 20,
					abstract: null,
					content: null,
					name: "Second",
					priority: 2,
					author_name: "הרב יעקב",
				},
			];
			mockQuery
				.mockResolvedValueOnce(mockRows)
				.mockResolvedValueOnce([
					{ article_id: 1, word_count: 300, estimated_seconds: 82 },
				]);

			const result = await getArticlesByPerekId(42);

			expect(result[0].metric).toEqual({
				wordCount: 300,
				estimatedSeconds: 82,
			});
			// Unknown stays absent — not a fabricated null/zero.
			expect(result[1]).not.toHaveProperty("metric");
		});

		it("keeps loaded articles when the optional metric read fails", async () => {
			// The metric is decoration: a non-schema metric failure degrades
			// to no badge — it must not hide or reject the loaded articles.
			mockQuery
				.mockResolvedValueOnce([
					{
						id: 1,
						perek_id: 42,
						author_id: 10,
						abstract: null,
						content: "<p>full</p>",
						name: "First",
						priority: 1,
						author_name: "הרב ישראל",
					},
				])
				.mockRejectedValueOnce(new Error("metric timeout"));

			const result = await getArticlesByPerekId(42);

			expect(result).toHaveLength(1);
			expect(result[0]).not.toHaveProperty("metric");
			expect(console.warn).toHaveBeenCalledWith(
				expect.stringContaining("Reading metric read failed"),
				"articles (1 ids)",
				"metric timeout",
			);
		});

		it("returns empty array when no articles found", async () => {
			mockQuery.mockResolvedValue([]);

			const result = await getArticlesByPerekId(999);

			expect(result).toEqual([]);
		});

		it("rejects and logs database failures without caching empty content", async () => {
			const mockError = new Error("Database connection failed");
			mockQuery.mockRejectedValue(mockError);

			await expect(getArticlesByPerekId(1)).rejects.toBe(mockError);
			expect(console.warn).toHaveBeenCalledWith(
				"Failed to fetch articles for perek 1:",
				"Database connection failed",
			);
		});

		it("propagates non-Error rejections without caching them", async () => {
			mockQuery.mockRejectedValue("string error");

			await expect(getArticlesByPerekId(1)).rejects.toBe("string error");
			expect(console.warn).toHaveBeenCalledWith(
				"Failed to fetch articles for perek 1:",
				"string error",
			);
		});

		it("queries with correct SQL structure including author JOIN", async () => {
			mockQuery.mockResolvedValue([]);

			await getArticlesByPerekId(100);

			const sqlCall = mockQuery.mock.calls[0][0];
			expect(sqlCall).toContain("FROM tanah_article a");
			expect(sqlCall).toContain("JOIN tanah_author au ON a.author_id = au.id");
			expect(sqlCall).toContain("WHERE a.perek_id = ?");
			expect(sqlCall).toContain("a.perek_id BETWEEN 1 AND 929");
			expect(sqlCall).toContain("ORDER BY a.priority ASC");
			expect(sqlCall).toContain("au.name AS author_name");
		});
	});

	describe("getArticleSummariesByPerekId", () => {
		it("returns summaries without content field", async () => {
			const mockRows = [
				{
					id: 1,
					perek_id: 42,
					author_id: 10,
					abstract: "<p>Test abstract</p>",
					name: "Test Article",
					priority: 1,
					author_name: "הרב ישראל",
				},
			];

			mockQuery.mockResolvedValue(mockRows);

			const result = await getArticleSummariesByPerekId(42);

			expect(result).toEqual([
				{
					id: 1,
					perekId: 42,
					authorId: 10,
					abstract: "<p>Test abstract</p>",
					name: "Test Article",
					priority: 1,
					authorName: "הרב ישראל",
					authorImageUrl:
						"https://test-bucket.s3.test-region.amazonaws.com/authors/high-res/10.jpg",
				},
			]);
			expect(result[0]).not.toHaveProperty("content");
		});

		it("only surfaces articles in the 929 chapter range", async () => {
			mockQuery.mockResolvedValue([]);

			await getArticleSummariesByPerekId(1);

			expect(mockQuery.mock.calls[0][0]).toContain(
				"a.perek_id BETWEEN 1 AND 929",
			);
		});

		it("does not select content column in SQL", async () => {
			mockQuery.mockResolvedValue([]);

			await getArticleSummariesByPerekId(1);

			const sqlCall = mockQuery.mock.calls[0][0];
			expect(sqlCall).not.toContain("a.content");
			expect(sqlCall).toContain("a.abstract");
			expect(sqlCall).toContain("a.name");
		});

		it("rejects database failures instead of caching an empty list", async () => {
			mockQuery.mockRejectedValue(new Error("DB error"));

			await expect(getArticleSummariesByPerekId(1)).rejects.toThrow("DB error");
			expect(console.warn).toHaveBeenCalledWith(
				"Failed to fetch article summaries for perek %d:",
				1,
				"DB error",
			);
		});

		it("propagates non-Error rejections without caching them", async () => {
			mockQuery.mockRejectedValue("string error");

			await expect(getArticleSummariesByPerekId(1)).rejects.toBe(
				"string error",
			);
		});
	});

	describe("getFurtherReadingSummariesByPerekId (#3752)", () => {
		const recommendedRow = {
			id: 7,
			perek_id: 3,
			author_id: 10,
			abstract: "<p>Secondary coverage</p>",
			name: "מאמר מפרק אחר",
			priority: 2,
			author_name: "הרב ישראל",
		};

		it("matches verified coverage of the viewed perek from other perakim only", async () => {
			mockQuery.mockResolvedValue([]);

			await getFurtherReadingSummariesByPerekId(42);

			const [sql, params] = mockQuery.mock.calls[0];
			expect(sql).toContain("a.coverage_verified = TRUE");
			expect(sql).toContain("a.perek_id BETWEEN 1 AND 929");
			expect(sql).toContain("a.perek_id <> ?");
			expect(sql).toContain("FROM tanah_article_covering_source cs");
			expect(sql).toContain("cs.article_id = a.id AND cs.perek_id = ?");
			expect(sql).toContain("ORDER BY a.priority ASC");
			expect(params).toEqual([42, 42]);
		});

		it("returns one row per article through EXISTS, decorated with metrics", async () => {
			mockQuery
				.mockResolvedValueOnce([recommendedRow])
				.mockResolvedValueOnce([
					{ article_id: 7, word_count: 300, estimated_seconds: 82 },
				]);

			const result = await getFurtherReadingSummariesByPerekId(1);

			expect(mockQuery).toHaveBeenCalledTimes(2);
			expect(result).toEqual([
				expect.objectContaining({
					id: 7,
					perekId: 3,
					name: "מאמר מפרק אחר",
					metric: { wordCount: 300, estimatedSeconds: 82 },
				}),
			]);
		});

		it("returns empty when no secondary coverage matches", async () => {
			mockQuery.mockResolvedValue([]);

			expect(await getFurtherReadingSummariesByPerekId(99)).toEqual([]);
		});

		it("returns empty when the covering-source schema is not deployed yet", async () => {
			const missingTableError = Object.assign(
				new Error("Table 'tanah.tanah_article_covering_source' doesn't exist"),
				{ code: "ER_NO_SUCH_TABLE", errno: 1146 },
			);
			mockQuery.mockRejectedValue(missingTableError);

			expect(await getFurtherReadingSummariesByPerekId(1)).toEqual([]);
			expect(console.warn).toHaveBeenCalledWith(
				expect.stringContaining("covering-source schema is not deployed"),
			);
		});

		it("rejects non-schema failures so a failed read cannot cache an empty list", async () => {
			const mockError = new Error("connection lost");
			mockQuery.mockRejectedValue(mockError);

			await expect(getFurtherReadingSummariesByPerekId(1)).rejects.toBe(
				mockError,
			);
			expect(console.warn).toHaveBeenCalledWith(
				"Failed to fetch further-reading summaries for perek %d:",
				1,
				"connection lost",
			);
		});

		it("logs and rejects non-Error rejections verbatim", async () => {
			mockQuery.mockRejectedValue("driver exploded");

			await expect(getFurtherReadingSummariesByPerekId(1)).rejects.toBe(
				"driver exploded",
			);
			expect(console.warn).toHaveBeenCalledWith(
				"Failed to fetch further-reading summaries for perek %d:",
				1,
				"driver exploded",
			);
		});
	});

	describe("getFurtherReadingSummariesByPerekIds (#3752)", () => {
		it("returns an empty map without querying for no viewed perakim", async () => {
			expect(await getFurtherReadingSummariesByPerekIds([])).toEqual(new Map());
			expect(mockQuery).not.toHaveBeenCalled();
		});

		it("groups DISTINCT cross-chapter matches by the viewed perek", async () => {
			mockQuery
				.mockResolvedValueOnce([
					{
						viewed_perek_id: 1,
						id: 7,
						perek_id: 3,
						author_id: 10,
						abstract: null,
						name: "A",
						priority: 1,
						author_name: "הרב",
					},
					{
						viewed_perek_id: 1,
						id: 9,
						perek_id: 5,
						author_id: 10,
						abstract: null,
						name: "B",
						priority: 2,
						author_name: "הרב",
					},
					{
						viewed_perek_id: 2,
						id: 7,
						perek_id: 3,
						author_id: 10,
						abstract: null,
						name: "A",
						priority: 1,
						author_name: "הרב",
					},
				])
				.mockResolvedValueOnce([]);

			const result = await getFurtherReadingSummariesByPerekIds([1, 2]);

			const [sql, params] = mockQuery.mock.calls[0];
			expect(sql).toContain("SELECT DISTINCT");
			expect(sql).toContain("cs.perek_id AS viewed_perek_id");
			expect(sql).toContain("a.coverage_verified = TRUE");
			expect(sql).toContain("a.perek_id <> cs.perek_id");
			expect(sql).toContain("cs.perek_id IN (?, ?)");
			expect(params).toEqual([1, 2]);
			// The same article legitimately appears under both viewed perakim.
			expect(result.get(1)?.map((a) => a.id)).toEqual([7, 9]);
			expect(result.get(2)?.map((a) => a.id)).toEqual([7]);
		});

		it("decorates grouped summaries with one batched metric read", async () => {
			mockQuery
				.mockResolvedValueOnce([
					{
						viewed_perek_id: 1,
						id: 7,
						perek_id: 3,
						author_id: 10,
						abstract: null,
						name: "A",
						priority: 1,
						author_name: "הרב",
					},
					{
						viewed_perek_id: 2,
						id: 9,
						perek_id: 5,
						author_id: 10,
						abstract: null,
						name: "B",
						priority: 1,
						author_name: "הרב",
					},
				])
				.mockResolvedValueOnce([
					{ article_id: 9, word_count: 5, estimated_seconds: 2 },
				]);

			const result = await getFurtherReadingSummariesByPerekIds([1, 2]);

			expect(mockQuery).toHaveBeenNthCalledWith(
				2,
				expect.stringContaining("tanah_article_metric"),
				[7, 9],
			);
			expect(result.get(1)?.[0]).not.toHaveProperty("metric");
			expect(result.get(2)?.[0].metric).toEqual({
				wordCount: 5,
				estimatedSeconds: 2,
			});
		});

		it("returns an empty map when the covering-source schema is not deployed yet", async () => {
			const missingColumnError = Object.assign(
				new Error("Unknown column 'a.coverage_verified' in 'where clause'"),
				{ code: "ER_BAD_FIELD_ERROR", errno: 1054 },
			);
			mockQuery.mockRejectedValue(missingColumnError);

			expect(await getFurtherReadingSummariesByPerekIds([1, 2])).toEqual(
				new Map(),
			);
		});

		it("rejects non-schema failures", async () => {
			const mockError = new Error("timeout");
			mockQuery.mockRejectedValue(mockError);

			await expect(getFurtherReadingSummariesByPerekIds([1])).rejects.toBe(
				mockError,
			);
			expect(console.warn).toHaveBeenCalledWith(
				"Failed to fetch further-reading summaries for %d perakim:",
				1,
				"timeout",
			);
		});

		it("logs and rejects non-Error rejections verbatim", async () => {
			mockQuery.mockRejectedValue("driver exploded");

			await expect(getFurtherReadingSummariesByPerekIds([1])).rejects.toBe(
				"driver exploded",
			);
			expect(console.warn).toHaveBeenCalledWith(
				"Failed to fetch further-reading summaries for %d perakim:",
				1,
				"driver exploded",
			);
		});
	});

	describe("getAllArticlePerekIdPairs", () => {
		it("returns mapped article-perek pairs when query succeeds", async () => {
			const mockRows = [
				{ id: 1, perek_id: 10 },
				{ id: 2, perek_id: 20 },
				{ id: 3, perek_id: 20 },
			];

			mockQuery.mockResolvedValue(mockRows);

			const result = await getAllArticlePerekIdPairs();

			expect(result).toEqual([
				{ articleId: 1, perekId: 10 },
				{ articleId: 2, perekId: 20 },
				{ articleId: 3, perekId: 20 },
			]);
		});

		it("returns empty array when no articles exist", async () => {
			mockQuery.mockResolvedValue([]);

			const result = await getAllArticlePerekIdPairs();

			expect(result).toEqual([]);
		});

		it("rejects database failures without publishing missing URLs", async () => {
			mockQuery.mockRejectedValue(new Error("Database connection failed"));

			await expect(getAllArticlePerekIdPairs()).rejects.toThrow(
				"Database connection failed",
			);
			expect(console.warn).toHaveBeenCalledWith(
				"Failed to fetch article-perek pairs:",
				"Database connection failed",
			);
		});

		it("propagates non-Error rejections without caching them", async () => {
			mockQuery.mockRejectedValue("string error");

			await expect(getAllArticlePerekIdPairs()).rejects.toBe("string error");
			expect(console.warn).toHaveBeenCalledWith(
				"Failed to fetch article-perek pairs:",
				"string error",
			);
		});

		it("queries with correct SQL ordering", async () => {
			mockQuery.mockResolvedValue([]);

			await getAllArticlePerekIdPairs();

			const sqlCall = mockQuery.mock.calls[0][0];
			expect(sqlCall).toContain("SELECT id, perek_id FROM tanah_article");
			expect(sqlCall).toContain("perek_id BETWEEN 1 AND 929");
			expect(sqlCall).toContain("ORDER BY perek_id ASC, id ASC");
		});
	});

	describe("getAllArticleIdsByPerek", () => {
		it("groups multiple articles per chapter while preserving database order", async () => {
			mockQuery.mockResolvedValue([
				{ id: 4, perek_id: 1 },
				{ id: 7, perek_id: 1 },
				{ id: 9, perek_id: 929 },
			]);

			expect(await getAllArticleIdsByPerek()).toEqual(
				new Map([
					[1, [4, 7]],
					[929, [9]],
				]),
			);
			const sql = mockQuery.mock.calls[0][0];
			expect(sql).toContain("perek_id BETWEEN 1 AND 929");
			expect(sql).not.toContain("distributable");
		});

		it("returns an empty map for an empty corpus", async () => {
			mockQuery.mockResolvedValue([]);
			expect(await getAllArticleIdsByPerek()).toEqual(new Map());
		});

		it.each([new Error("DB error"), "connection lost"])(
			"rejects database failure %s instead of publishing missing URLs",
			async (error) => {
				mockQuery.mockRejectedValue(error);
				await expect(getAllArticleIdsByPerek()).rejects.toBe(error);
			},
		);
	});

	describe("getArticleById", () => {
		it("returns mapped article when found", async () => {
			const mockRow = {
				id: 5,
				perek_id: 42,
				author_id: 10,
				abstract: "<p>Abstract</p>",
				content: "<p>Content</p>",
				name: "Test Article",
				priority: 1,
				author_name: "הרב ישראל",
			};

			mockQuery.mockResolvedValue([mockRow]);

			const result = await getArticleById(5);

			expect(result).toEqual({
				id: 5,
				perekId: 42,
				authorId: 10,
				abstract: "<p>Abstract</p>",
				content: "<p>Content</p>",
				name: "Test Article",
				priority: 1,
				authorName: "הרב ישראל",
				authorImageUrl:
					"https://test-bucket.s3.test-region.amazonaws.com/authors/high-res/10.jpg",
			});
		});

		it("returns null when article not found", async () => {
			mockQuery.mockResolvedValue([]);

			const result = await getArticleById(999);

			expect(result).toBeNull();
		});

		it("rejects and logs database errors", async () => {
			mockQuery.mockRejectedValue(new Error("DB error"));

			await expect(getArticleById(1)).rejects.toThrow("DB error");
			expect(console.warn).toHaveBeenCalledWith(
				"Failed to fetch article %s:",
				1,
				"DB error",
			);
		});

		it("propagates non-Error rejections without caching them", async () => {
			mockQuery.mockRejectedValue("string error");

			await expect(getArticleById(1)).rejects.toBe("string error");
			expect(console.warn).toHaveBeenCalledWith(
				"Failed to fetch article %s:",
				1,
				"string error",
			);
		});

		it("queries with correct SQL structure", async () => {
			mockQuery.mockResolvedValue([]);

			await getArticleById(42);

			const sqlCall = mockQuery.mock.calls[0][0];
			expect(sqlCall).toContain("FROM tanah_article a");
			expect(sqlCall).toContain("JOIN tanah_author au ON a.author_id = au.id");
			expect(sqlCall).toContain("WHERE a.id = ?");
			expect(sqlCall).toContain("a.perek_id BETWEEN 1 AND 929");
			expect(mockQuery).toHaveBeenCalledWith(expect.any(String), [42]);
		});
	});

	describe("getArticleSummariesForRanges", () => {
		// בראשית א into בראשית ב — a cross-perek unit slice.
		const crossPerekRanges = [
			{
				start: { perekId: 1, pasuk: 30 },
				end: { perekId: 2, pasuk: 4 },
			},
		];

		it("returns empty without querying for empty ranges", async () => {
			const result = await getArticleSummariesForRanges([]);
			expect(result).toEqual([]);
			expect(mockQuery).not.toHaveBeenCalled();
		});

		it("queries unverified articles by primary perek and verified ones by covering-source overlap", async () => {
			mockQuery.mockResolvedValue([]);
			await getArticleSummariesForRanges(crossPerekRanges);
			const [sql, params] = mockQuery.mock.calls[0];
			expect(sql).toContain("a.coverage_verified = FALSE");
			expect(sql).toContain("a.perek_id IN (?, ?)");
			expect(sql).toContain("a.coverage_verified = TRUE");
			expect(sql).toContain("EXISTS");
			expect(sql).toContain("FROM tanah_article_covering_source cs");
			expect(sql).toContain(
				"(cs.perek_id = ? AND cs.pasuk >= ? AND cs.pasuk <= ?)",
			);
			// בראשית א has 31 pesukim: the range clips to pasuk 30-31 there.
			// Primary-perek ids, then the covering-source slice bounds, then
			// the same bounds again for the ORDER BY rank derived table.
			expect(params).toEqual([1, 2, 1, 30, 31, 2, 1, 4, 1, 30, 31, 2, 1, 4]);
		});

		it("orders articles by first matching slice in range order, then priority", async () => {
			mockQuery.mockResolvedValue([]);
			await getArticleSummariesForRanges(crossPerekRanges);
			const sql = mockQuery.mock.calls[0][0];
			expect(sql).toContain("ORDER BY (SELECT MIN(slice_match.slice_order)");
			expect(sql).toContain("a.perek_id = slice_match.perek_id");
			expect(sql).toContain("ASC, a.priority ASC");
		});

		it("does not gate on the bulletin-only distributable flag", async () => {
			mockQuery.mockResolvedValue([]);
			await getArticleSummariesForRanges(crossPerekRanges);
			expect(mockQuery.mock.calls[0][0]).not.toContain("distributable");
		});

		it("maps rows to summaries", async () => {
			mockQuery.mockResolvedValue([
				{
					id: 7,
					perek_id: 2,
					author_id: 10,
					abstract: "<p>x</p>",
					name: "Across chapters",
					priority: 1,
					author_name: "הרב דוגמה",
				},
			]);
			const result = await getArticleSummariesForRanges(crossPerekRanges);
			expect(result).toEqual([
				expect.objectContaining({ id: 7, perekId: 2, name: "Across chapters" }),
			]);
		});

		it("rejects database failures instead of caching an empty list", async () => {
			const mockError = new Error("DB error");
			mockQuery.mockRejectedValue(mockError);
			await expect(getArticleSummariesForRanges(crossPerekRanges)).rejects.toBe(
				mockError,
			);
			expect(console.warn).toHaveBeenCalledWith(
				"Failed to fetch article summaries for ranges:",
				"DB error",
			);
		});

		it("propagates non-Error rejections without caching them", async () => {
			mockQuery.mockRejectedValue("raw error");
			await expect(getArticleSummariesForRanges(crossPerekRanges)).rejects.toBe(
				"raw error",
			);
		});

		describe("when the covering-source schema is not deployed yet", () => {
			const missingColumnError = Object.assign(
				new Error("Unknown column 'a.coverage_verified' in 'where clause'"),
				{ code: "ER_BAD_FIELD_ERROR", errno: 1054 },
			);
			const missingTableError = Object.assign(
				new Error("Table 'tanah.tanah_article_covering_source' doesn't exist"),
				{ code: "ER_NO_SUCH_TABLE", errno: 1146 },
			);

			it.each([
				["missing coverage_verified column", missingColumnError],
				["missing covering-source table", missingTableError],
			])(
				"falls back to primary-perek matching on %s",
				async (_label, schemaError) => {
					const fallbackRows = [
						{
							id: 4,
							perek_id: 1,
							author_id: 2,
							abstract: "abs",
							name: "legacy",
							priority: 1,
							author_name: "author",
						},
					];
					mockQuery
						.mockRejectedValueOnce(schemaError)
						.mockResolvedValueOnce(fallbackRows)
						.mockResolvedValueOnce([]);

					const result = await getArticleSummariesForRanges(crossPerekRanges);

					// covering query, fallback query, metrics query.
					expect(mockQuery).toHaveBeenCalledTimes(3);
					const [fallbackSql, fallbackParams] = mockQuery.mock.calls[1];
					// The pre-upgrade query references neither the new column
					// nor the covering-source table, but keeps first-slice rank.
					expect(fallbackSql).not.toContain("coverage_verified");
					expect(fallbackSql).not.toContain("tanah_article_covering_source");
					expect(fallbackSql).toContain("a.perek_id IN (?, ?)");
					expect(fallbackSql).toContain(
						"ORDER BY (SELECT MIN(slice_match.slice_order)",
					);
					expect(fallbackSql).toContain("a.perek_id = slice_match.perek_id");
					expect(fallbackParams).toEqual([1, 2, 1, 30, 31, 2, 1, 4]);
					expect(result).toEqual([
						expect.objectContaining({ id: 4, name: "legacy" }),
					]);
				},
			);

			it("recognizes the numeric MySQL error codes without a code string", async () => {
				mockQuery
					.mockRejectedValueOnce({ errno: 1146 })
					.mockResolvedValueOnce([]);

				await getArticleSummariesForRanges(crossPerekRanges);

				// Empty fallback result: the metrics query is skipped
				// (getArticleMetrics short-circuits on an empty id list).
				expect(mockQuery).toHaveBeenCalledTimes(2);
				expect(mockQuery.mock.calls[1][0]).not.toContain("coverage_verified");
			});

			it("does not swallow real database failures as schema gaps", async () => {
				const dbError = Object.assign(new Error("connection lost"), {
					code: "PROTOCOL_CONNECTION_LOST",
				});
				mockQuery.mockRejectedValue(dbError);

				await expect(
					getArticleSummariesForRanges(crossPerekRanges),
				).rejects.toBe(dbError);
				expect(mockQuery).toHaveBeenCalledTimes(1);
			});

			it("rejects when the pre-upgrade fallback query fails too", async () => {
				const dbError = new Error("timeout");
				mockQuery
					.mockRejectedValueOnce(missingTableError)
					.mockRejectedValueOnce(dbError);

				await expect(
					getArticleSummariesForRanges(crossPerekRanges),
				).rejects.toBe(dbError);
				expect(mockQuery).toHaveBeenCalledTimes(2);
			});

			it("retries the covering-source query on the next call once the schema lands", async () => {
				mockQuery
					.mockRejectedValueOnce(missingColumnError)
					.mockResolvedValueOnce([])
					// Second invocation: the retried covering query returns
					// one article, then the metrics query runs for it.
					.mockResolvedValueOnce([
						{
							id: 7,
							perek_id: 1,
							author_id: 5,
							abstract: null,
							name: "A",
							priority: 1,
							author_name: "הרב",
						},
					])
					.mockResolvedValueOnce([
						{ article_id: 7, word_count: 10, estimated_seconds: 3 },
					]);

				await getArticleSummariesForRanges(crossPerekRanges);
				const second = await getArticleSummariesForRanges(crossPerekRanges);

				// No sticky fallback: the next call attempts the verified
				// coverage query again and picks up the migrated schema.
				expect(mockQuery).toHaveBeenCalledTimes(4);
				expect(mockQuery.mock.calls[2][0]).toContain(
					"tanah_article_covering_source",
				);
				expect(second[0].metric).toEqual({
					wordCount: 10,
					estimatedSeconds: 3,
				});
			});
		});
	});
});

describe("batched article summary variants", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		jest.spyOn(console, "warn").mockImplementation(() => {});
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe("getArticleSummariesByPerekIds", () => {
		it("returns an empty map without querying for no perakim", async () => {
			const result = await getArticleSummariesByPerekIds([]);
			expect(result.size).toBe(0);
			expect(mockQuery).not.toHaveBeenCalled();
		});

		it("runs one grouped query and groups summaries by perek", async () => {
			mockQuery
				.mockResolvedValueOnce([
					{
						id: 1,
						perek_id: 5,
						author_id: 10,
						abstract: "a5",
						name: "art5",
						priority: 1,
						author_name: "rav5",
					},
					{
						id: 2,
						perek_id: 6,
						author_id: 20,
						abstract: null,
						name: "art6",
						priority: 2,
						author_name: "rav6",
					},
				])
				.mockResolvedValueOnce([
					{ article_id: 2, word_count: 30, estimated_seconds: 8 },
				]);

			const result = await getArticleSummariesByPerekIds([5, 6]);

			const [sql, params] = mockQuery.mock.calls[0];
			expect(sql).toContain("a.perek_id IN (?, ?)");
			expect(sql).toContain("ORDER BY a.perek_id ASC, a.priority ASC");
			expect(params).toEqual([5, 6]);
			expect(result.get(5)).toEqual([
				expect.objectContaining({ id: 1, perekId: 5 }),
			]);
			expect(result.get(6)).toEqual([
				expect.objectContaining({
					id: 2,
					perekId: 6,
					metric: { wordCount: 30, estimatedSeconds: 8 },
				}),
			]);
			// One articles query + one metrics query — never per perek.
			expect(mockQuery).toHaveBeenCalledTimes(2);
		});

		it("rejects database failures instead of caching an empty list", async () => {
			const mockError = new Error("DB error");
			mockQuery.mockRejectedValue(mockError);
			await expect(getArticleSummariesByPerekIds([5])).rejects.toBe(mockError);
			expect(console.warn).toHaveBeenCalledWith(
				"Failed to fetch article summaries for %d perakim:",
				1,
				"DB error",
			);

			mockQuery.mockRejectedValue("string error");
			await expect(getArticleSummariesByPerekIds([5])).rejects.toBe(
				"string error",
			);
			expect(console.warn).toHaveBeenCalledWith(
				"Failed to fetch article summaries for %d perakim:",
				1,
				"string error",
			);
		});
	});

	describe("getArticleSummariesForRangeGroups", () => {
		const groupA = [
			{
				start: { perekId: 1, pasuk: 30 },
				end: { perekId: 2, pasuk: 4 },
			},
		];
		const groupB = [
			{
				start: { perekId: 10, pasuk: 1 },
				end: { perekId: 10, pasuk: 3 },
			},
		];

		it("returns empty groups without querying when every group has no slices", async () => {
			const result = await getArticleSummariesForRangeGroups([[], []]);
			expect(result).toEqual([[], []]);
			expect(mockQuery).not.toHaveBeenCalled();
		});

		it("runs one grouped query attributing articles to their unit", async () => {
			mockQuery
				.mockResolvedValueOnce([
					{
						unit_order: 0,
						first_slice_order: 0,
						id: 7,
						perek_id: 2,
						author_id: 10,
						abstract: null,
						name: "unit0",
						priority: 1,
						author_name: "הרב",
					},
					{
						unit_order: 1,
						first_slice_order: 0,
						id: 7,
						perek_id: 2,
						author_id: 10,
						abstract: null,
						name: "unit0",
						priority: 1,
						author_name: "הרב",
					},
					{
						unit_order: 1,
						first_slice_order: 1,
						id: 8,
						perek_id: 10,
						author_id: 11,
						abstract: "b",
						name: "unit1",
						priority: 2,
						author_name: "הרב ב",
					},
				])
				.mockResolvedValueOnce([
					{ article_id: 8, word_count: 12, estimated_seconds: 4 },
				]);

			const result = await getArticleSummariesForRangeGroups([groupA, groupB]);

			const [sql, params] = mockQuery.mock.calls[0];
			expect(sql).toContain("unit_order");
			expect(sql).toContain("a.coverage_verified = TRUE");
			expect(sql).toContain("tanah_article_covering_source");
			// The disjoint verified/unverified coverage arms run as two
			// indexable UNION ALL branches grouped back together, not as one
			// OR-ed join with a correlated EXISTS probe per article×slice.
			expect(sql).toContain("UNION ALL");
			expect(sql).toContain("GROUP BY matched.unit_order");
			expect(sql).toContain("ORDER BY matched.unit_order ASC");
			// groupA slices (perek 1 pasuk 30-31, perek 2 pasuk 1-4) then
			// groupB's single slice — repeated once per UNION ALL branch.
			expect(params).toEqual([
				1, 30, 31, 2, 1, 4, 10, 1, 3, 1, 30, 31, 2, 1, 4, 10, 1, 3,
			]);
			expect(result).toHaveLength(2);
			expect(result[0]).toEqual([
				expect.objectContaining({ id: 7, name: "unit0" }),
			]);
			expect(result[1]).toEqual([
				expect.objectContaining({ id: 7 }),
				expect.objectContaining({
					id: 8,
					metric: { wordCount: 12, estimatedSeconds: 4 },
				}),
			]);
			// Grouped query + one metrics read over all articles.
			expect(mockQuery).toHaveBeenCalledTimes(2);
		});

		it("falls back to primary-perek matching when the covering schema is missing", async () => {
			mockQuery
				.mockRejectedValueOnce(
					Object.assign(new Error("no table"), {
						code: "ER_NO_SUCH_TABLE",
						errno: 1146,
					}),
				)
				.mockResolvedValueOnce([]);

			const result = await getArticleSummariesForRangeGroups([groupA]);

			expect(mockQuery).toHaveBeenCalledTimes(2);
			const fallbackSql = mockQuery.mock.calls[1][0];
			expect(fallbackSql).not.toContain("coverage_verified");
			expect(fallbackSql).not.toContain("tanah_article_covering_source");
			expect(fallbackSql).toContain("unit_order");
			expect(result).toEqual([[]]);
		});

		it("ignores rows attributed to a unit outside the requested groups", async () => {
			mockQuery
				.mockResolvedValueOnce([
					{
						unit_order: 9,
						first_slice_order: 0,
						id: 7,
						perek_id: 2,
						author_id: 10,
						abstract: null,
						name: "stray",
						priority: 1,
						author_name: "הרב",
					},
				])
				.mockResolvedValueOnce([]);

			const result = await getArticleSummariesForRangeGroups([groupA]);

			expect(result).toEqual([[]]);
		});

		it("rejects real database failures instead of caching empties", async () => {
			const mockError = new Error("DB error");
			mockQuery.mockRejectedValue(mockError);
			await expect(getArticleSummariesForRangeGroups([groupA])).rejects.toBe(
				mockError,
			);
			expect(console.warn).toHaveBeenCalledWith(
				"Failed to fetch article summaries for range groups:",
				"DB error",
			);

			mockQuery.mockRejectedValue("string error");
			await expect(getArticleSummariesForRangeGroups([groupA])).rejects.toBe(
				"string error",
			);
			expect(console.warn).toHaveBeenCalledWith(
				"Failed to fetch article summaries for range groups:",
				"string error",
			);
		});
	});
});

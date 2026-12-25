import { type APIResponse, expect, test } from "@playwright/test";

const ROOT_URL = "http://127.0.0.1:3003";

test.describe("ArticlesService", () => {
	test.describe("articleById", () => {
		test("returns an article by ID", async ({ request }) => {
			const response: APIResponse = await request.post(ROOT_URL, {
				headers: {
					"Content-Type": "application/json",
				},
				data: {
					operationName: null,
					variables: {},
					query:
						"{\n  articleById(id: 1) {\n    id\n    perekId\n    authorId\n    abstract\n    name\n    priority\n  }\n}\n",
				},
			});
			const responseBody = await response.json();
			expect(responseBody).toMatchObject({
				data: {
					articleById: {
						id: 1,
						perekId: 1,
						authorId: 1,
						abstract: "<h1>בראשית ברא - עיון בפסוק הראשון</h1>",
						name: "בראשית ברא - עיון בפסוק הראשון",
						priority: 1,
					},
				},
			});
		});

		test("returns persisted reading metrics and ordered progress units", async ({
			request,
		}) => {
			const response: APIResponse = await request.post(ROOT_URL, {
				headers: {
					"Content-Type": "application/json",
				},
				data: {
					operationName: null,
					variables: {},
					query: `{
						articleById(id: 1) {
							id
							readingMetric {
								wordCount
								estimatedSeconds
								wordsPerMinute
								calcVersion
								sourceHash
							}
							progressUnits {
								key
								wordCount
								cumulativeWords
							}
						}
					}`,
				},
			});
			const responseBody = await response.json();
			expect(responseBody.errors).toBeUndefined();
			expect(responseBody.data.articleById.readingMetric).toEqual({
				wordCount: 257,
				estimatedSeconds: 71,
				wordsPerMinute: 220,
				calcVersion: 2,
				sourceHash:
					"592b86cae657052ea916b542d013cdbdc6c539cd457bbffa5b3f504cb644d731",
			});
			expect(responseBody.data.articleById.progressUnits).toEqual([
				{ key: "0", wordCount: 1, cumulativeWords: 1 },
				{ key: "1", wordCount: 29, cumulativeWords: 30 },
				{ key: "2", wordCount: 3, cumulativeWords: 33 },
				{ key: "3", wordCount: 56, cumulativeWords: 89 },
				{ key: "4", wordCount: 2, cumulativeWords: 91 },
				{ key: "5", wordCount: 30, cumulativeWords: 121 },
				{ key: "6", wordCount: 2, cumulativeWords: 123 },
				{ key: "7", wordCount: 36, cumulativeWords: 159 },
				{ key: "8", wordCount: 4, cumulativeWords: 163 },
				{ key: "9", wordCount: 28, cumulativeWords: 191 },
				{ key: "10", wordCount: 2, cumulativeWords: 193 },
				{ key: "11", wordCount: 19, cumulativeWords: 212 },
				{ key: "12", wordCount: 1, cumulativeWords: 213 },
				{ key: "13", wordCount: 44, cumulativeWords: 257 },
			]);
		});

		test("returns error for non-existent article", async ({ request }) => {
			const response: APIResponse = await request.post(ROOT_URL, {
				headers: {
					"Content-Type": "application/json",
				},
				data: {
					operationName: null,
					variables: {},
					query: "{\n  articleById(id: 9999) {\n    id\n    name\n  }\n}\n",
				},
			});
			const responseBody = await response.json();
			expect(responseBody.errors).toBeDefined();
			expect(responseBody.errors[0].message).toBe("Article Not Found");
			expect(responseBody.errors[0].extensions).toMatchObject({
				code: "NOT_FOUND",
				statusCode: 404,
			});
		});
	});

	test.describe("articlesByPerekId", () => {
		test("returns all articles for a perek", async ({ request }) => {
			const response: APIResponse = await request.post(ROOT_URL, {
				headers: {
					"Content-Type": "application/json",
				},
				data: {
					operationName: null,
					variables: {},
					query:
						"{\n  articlesByPerekId(perekId: 1) {\n    id\n    perekId\n    authorId\n    name\n  }\n}\n",
				},
			});
			const responseBody = await response.json();
			expect(responseBody.data.articlesByPerekId).toBeDefined();
			expect(Array.isArray(responseBody.data.articlesByPerekId)).toBe(true);
			// Test data has 4 articles for perek 1
			expect(responseBody.data.articlesByPerekId.length).toBe(4);
			// All should have perekId = 1
			for (const article of responseBody.data.articlesByPerekId) {
				expect(article.perekId).toBe(1);
			}
		});

		test("returns empty array for perek with no articles", async ({
			request,
		}) => {
			const response: APIResponse = await request.post(ROOT_URL, {
				headers: {
					"Content-Type": "application/json",
				},
				data: {
					operationName: null,
					variables: {},
					query:
						"{\n  articlesByPerekId(perekId: 999) {\n    id\n    name\n  }\n}\n",
				},
			});
			const responseBody = await response.json();
			expect(responseBody.data.articlesByPerekId).toEqual([]);
		});
	});

	test.describe("articlesByAuthorId", () => {
		test("returns all articles by an author", async ({ request }) => {
			const response: APIResponse = await request.post(ROOT_URL, {
				headers: {
					"Content-Type": "application/json",
				},
				data: {
					operationName: null,
					variables: {},
					query:
						"{\n  articlesByAuthorId(authorId: 2) {\n    id\n    perekId\n    authorId\n    name\n  }\n}\n",
				},
			});
			const responseBody = await response.json();
			expect(responseBody.data.articlesByAuthorId).toBeDefined();
			expect(Array.isArray(responseBody.data.articlesByAuthorId)).toBe(true);
			// Test data has 2 articles for author 2
			expect(responseBody.data.articlesByAuthorId.length).toBe(2);
			// All should have authorId = 2
			for (const article of responseBody.data.articlesByAuthorId) {
				expect(article.authorId).toBe(2);
			}
		});

		test("returns empty array for author with no articles", async ({
			request,
		}) => {
			const response: APIResponse = await request.post(ROOT_URL, {
				headers: {
					"Content-Type": "application/json",
				},
				data: {
					operationName: null,
					variables: {},
					query:
						"{\n  articlesByAuthorId(authorId: 999) {\n    id\n    name\n  }\n}\n",
				},
			});
			const responseBody = await response.json();
			expect(responseBody.data.articlesByAuthorId).toEqual([]);
		});
	});
});

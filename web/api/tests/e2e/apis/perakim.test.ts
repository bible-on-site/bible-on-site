import { type APIResponse, expect, test } from "@playwright/test";

const ROOT_URL = "http://127.0.0.1:3003";

test.describe("PerakimService", () => {
	test.describe("perekByPerekId", () => {
		test("returns a perek by perek ID", async ({ request }) => {
			const response: APIResponse = await request.post(ROOT_URL, {
				headers: {
					"Content-Type": "application/json",
				},
				data: {
					operationName: null,
					variables: {},
					query:
						"{\n  perekByPerekId(perekId: 1) {\n    id\n    perekId\n    seferId\n    additional\n    perek\n    date\n    hebdate\n    compiledHebdate\n    tseit\n    header\n    compiledSource\n  }\n}\n",
				},
			});
			const responseBody = await response.json();
			expect(responseBody).toMatchObject({
				data: {
					perekByPerekId: {
						id: 1,
						perekId: 1,
						seferId: 1,
						additional: null,
						perek: 1,
						// Cycle 4 starts on 7 Elul 5785, exactly 31 August 2025.
						date: "2025-08-31",
						hebdate: "57851207",
						// 57851207 = Year 5785, Month 12 (Elul), Day 07
						compiledHebdate: "ז' אלול תשפ\"ה",
						header: "בריאת העולם",
						compiledSource: "בראשית א",
					},
				},
			});
			// tseit is a time field, just check it exists
			expect(responseBody.data.perekByPerekId.tseit).toBeDefined();
		});

		test("returns persisted reading metrics and ordered pasuk progress units", async ({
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
						perekByPerekId(perekId: 1) {
							perekId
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
			expect(responseBody.data.perekByPerekId.readingMetric).toEqual({
				wordCount: 361,
				estimatedSeconds: 99,
				wordsPerMinute: 220,
				calcVersion: 2,
				sourceHash:
					"bf5fe7a3b03aebc31e47831e792e1085f06360b8faeb37676b91b2b9e669bc38",
			});

			const units: {
				key: string;
				wordCount: number;
				cumulativeWords: number;
			}[] = responseBody.data.perekByPerekId.progressUnits;
			expect(units.map((unit) => unit.key)).toEqual(
				Array.from({ length: 31 }, (_, index) => String(index + 1)),
			);
			expect(units.map((unit) => unit.wordCount)).toEqual([
				7, 12, 5, 10, 11, 11, 15, 8, 11, 11, 17, 15, 4, 16, 7, 15, 7, 11, 4,
				13, 19, 12, 4, 12, 14, 16, 12, 19, 19, 14, 10,
			]);
			expect(units.map((unit) => unit.cumulativeWords)).toEqual([
				7, 19, 24, 34, 45, 56, 71, 79, 90, 101, 118, 133, 137, 153, 160, 175,
				182, 193, 197, 210, 229, 241, 245, 257, 271, 287, 299, 318, 337, 351,
				361,
			]);
		});

		test("returns a perek with additional (שמואל א)", async ({ request }) => {
			const response: APIResponse = await request.post(ROOT_URL, {
				headers: {
					"Content-Type": "application/json",
				},
				data: {
					operationName: null,
					variables: {},
					query:
						"{\n  perekByPerekId(perekId: 233) {\n    id\n    perekId\n    seferId\n    additional\n    perek\n    header\n    compiledSource\n  }\n}\n",
				},
			});
			const responseBody = await response.json();
			expect(responseBody).toMatchObject({
				data: {
					perekByPerekId: {
						perekId: 233,
						seferId: 8,
						additional: 1,
						perek: 233, // Global perek number, not chapter within sefer
						compiledSource: "שמואל א א",
					},
				},
			});
		});

		test("returns error for non-existent perek", async ({ request }) => {
			const response: APIResponse = await request.post(ROOT_URL, {
				headers: {
					"Content-Type": "application/json",
				},
				data: {
					operationName: null,
					variables: {},
					query:
						"{\n  perekByPerekId(perekId: 9999) {\n    id\n    perekId\n  }\n}\n",
				},
			});
			const responseBody = await response.json();
			expect(responseBody.errors).toBeDefined();
			expect(responseBody.errors[0].message).toBe("Perek Not Found");
			expect(responseBody.errors[0].extensions).toMatchObject({
				code: "NOT_FOUND",
				statusCode: 404,
			});
		});

		test("returns articlesCount for a perek (on-demand computed)", async ({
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
						"{\n  perekByPerekId(perekId: 1) {\n    perekId\n    articlesCount\n  }\n}\n",
				},
			});
			const responseBody = await response.json();
			expect(responseBody.data.perekByPerekId).toMatchObject({
				perekId: 1,
				articlesCount: 4, // Test data: perek 1 has 4 articles
			});
		});

		test("returns articlesCount of 0 for perek with no articles", async ({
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
						"{\n  perekByPerekId(perekId: 2) {\n    perekId\n    articlesCount\n  }\n}\n",
				},
			});
			const responseBody = await response.json();
			expect(responseBody.data.perekByPerekId.articlesCount).toBe(0);
		});
	});

	test.describe("perakim", () => {
		test("returns all perakim", async ({ request }) => {
			const response: APIResponse = await request.post(ROOT_URL, {
				headers: {
					"Content-Type": "application/json",
				},
				data: {
					operationName: null,
					variables: {},
					query: "{\n  perakim {\n    id\n    perekId\n    seferId\n  }\n}\n",
				},
			});
			const responseBody = await response.json();
			expect(responseBody.data.perakim).toBeDefined();
			expect(responseBody.data.perakim.length).toBe(929);
			// Verify first perek
			expect(responseBody.data.perakim[0]).toMatchObject({
				id: 1,
				perekId: 1,
				seferId: 1,
			});
		});
	});

	test.describe("perakimBySeferId", () => {
		test("returns all perakim for a sefer", async ({ request }) => {
			const response: APIResponse = await request.post(ROOT_URL, {
				headers: {
					"Content-Type": "application/json",
				},
				data: {
					operationName: null,
					variables: {},
					query:
						"{\n  perakimBySeferId(seferId: 1) {\n    id\n    perekId\n    seferId\n    perek\n  }\n}\n",
				},
			});
			const responseBody = await response.json();
			expect(responseBody.data.perakimBySeferId).toBeDefined();
			expect(responseBody.data.perakimBySeferId.length).toBe(50);
			// All should be from sefer 1 (בראשית)
			for (const perek of responseBody.data.perakimBySeferId) {
				expect(perek.seferId).toBe(1);
			}
		});

		test("returns perakim with additionals for שמואל", async ({ request }) => {
			const response: APIResponse = await request.post(ROOT_URL, {
				headers: {
					"Content-Type": "application/json",
				},
				data: {
					operationName: null,
					variables: {},
					query:
						"{\n  perakimBySeferId(seferId: 8) {\n    id\n    perekId\n    seferId\n    additional\n    perek\n  }\n}\n",
				},
			});
			const responseBody = await response.json();
			expect(responseBody.data.perakimBySeferId).toBeDefined();
			expect(responseBody.data.perakimBySeferId.length).toBe(55);
			// Check that we have both שמואל א (additional=1) and שמואל ב (additional=2)
			const additionals = responseBody.data.perakimBySeferId.map(
				(p: { additional: number | null }) => p.additional,
			);
			expect(additionals).toContain(1);
			expect(additionals).toContain(2);
		});

		test("returns empty array for sefer with no perakim", async ({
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
						"{\n  perakimBySeferId(seferId: 999) {\n    id\n    perekId\n  }\n}\n",
				},
			});
			const responseBody = await response.json();
			expect(responseBody.data.perakimBySeferId).toBeDefined();
			expect(responseBody.data.perakimBySeferId.length).toBe(0);
		});
	});
});

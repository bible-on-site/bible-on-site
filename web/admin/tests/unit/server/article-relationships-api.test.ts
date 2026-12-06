import { afterEach, describe, expect, it, vi } from "vitest";
import { updateArticleRelationships } from "~/server/article-relationships-api";

const KEY = "ARTICLE_API_KEY";
const URL = "ARTICLE_API_URL";

afterEach(() => {
	vi.unstubAllGlobals();
	delete process.env[KEY];
	delete process.env[URL];
});

const relationships = {
	perekId: 1,
	authorId: 2,
	coverageVerified: true,
	contentHash: "h",
	coveringSources: [{ perekId: 1, pasuk: 1 }],
};

function stubFetch(
	body: unknown,
	init: { ok?: boolean; status?: number; text?: string } = {},
) {
	const res = {
		ok: init.ok ?? true,
		status: init.status ?? 200,
		text: async () => init.text ?? "",
		json: async () => body,
	};
	const fetchMock = vi.fn().mockResolvedValue(res);
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

describe("updateArticleRelationships", () => {
	it("throws when ARTICLE_API_KEY is missing", async () => {
		await expect(
			updateArticleRelationships(7, { source: "test" }),
		).rejects.toThrow(/ARTICLE_API_KEY/);
	});

	it("surfaces transport and GraphQL failures", async () => {
		process.env[KEY] = "k";
		stubFetch({}, { ok: false, status: 502, text: "bad gateway" });
		await expect(
			updateArticleRelationships(7, { source: "test" }),
		).rejects.toThrow(/HTTP 502/);
		stubFetch({ errors: [{ message: "denied" }] });
		await expect(
			updateArticleRelationships(7, { source: "test" }),
		).rejects.toThrow(/denied/);
		stubFetch({});
		await expect(
			updateArticleRelationships(7, { source: "test" }),
		).rejects.toThrow(/no data/);
	});
	it("sends the mutation and returns relationships, previous and revalidation", async () => {
		process.env[KEY] = "k";
		const update = {
			revalidation: "APPLIED",
			relationships,
			previous: { ...relationships, coveringSources: [] },
		};
		const fetchMock = stubFetch({
			data: { updateArticleRelationships: update },
		});
		const input = {
			source: "link-proposal-1:editor",
			perekId: 18,
			expectedContentHash: "h",
		};
		const out = await updateArticleRelationships(7, input);
		expect(out).toEqual(update);
		const sent = JSON.parse(
			(fetchMock.mock.calls[0] as [string, { body: string }])[1].body,
		);
		expect(sent.query).toContain("updateArticleRelationships");
		expect(sent.variables).toEqual({ articleId: 7, input });
	});
});

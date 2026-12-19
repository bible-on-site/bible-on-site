import { type APIRequestContext, expect, test } from "@playwright/test";

const ROOT_URL = "http://127.0.0.1:3003";
const SEFARIM_QUERY = "{\n  sefarim {\n    id\n    name\n    tanachUsName\n  }\n}\n";

async function expectNegotiatedEncoding(
	request: APIRequestContext,
	acceptEncoding: string,
	expectedEncoding?: string,
) {
	const response = await request.post(ROOT_URL, {
		headers: {
			"Content-Type": "application/json",
			"Accept-Encoding": acceptEncoding,
		},
		data: {
			operationName: null,
			variables: {},
			query: SEFARIM_QUERY,
		},
	});

	expect(response.status()).toBe(200);
	if (expectedEncoding === undefined) {
		expect(response.headers()["content-encoding"]).toBeUndefined();
	} else {
		expect(response.headers()["content-encoding"]).toBe(expectedEncoding);
	}

	// Playwright automatically decompresses, so we can still read the JSON.
	const responseBody = await response.json();
	expect(responseBody.data.sefarim).toBeDefined();
	expect(responseBody.data.sefarim.length).toBeGreaterThan(0);
}

test.describe("Compression", () => {
	test("returns brotli when Accept-Encoding: br is sent", async ({ request }) => {
		await expectNegotiatedEncoding(request, "br", "br");
	});

	test("returns gzip when Accept-Encoding: gzip is sent", async ({ request }) => {
		await expectNegotiatedEncoding(request, "gzip", "gzip");
	});

	test("prefers brotli when a client offers gzip, deflate and br", async ({ request }) => {
		await expectNegotiatedEncoding(request, "gzip, deflate, br", "br");
	});

	test("returns uncompressed response when Accept-Encoding: identity is sent", async ({
		request,
	}) => {
		await expectNegotiatedEncoding(request, "identity");
	});
});

/**
 * @jest-environment node
 */

import { POST } from "@/app/api/qa/ask/route";

const validServiceBody = {
	answers: [
		{
			text: "תשובה",
			confidence: 0.85,
			source: {
				type: "perush",
				name: "רש\"י",
				author: "רש\"י",
				perekId: 5,
				perushSlug: "רש\"י",
				pasuk: 3,
				noteIdx: 1,
			},
			context: "הקשר התשובה",
		},
	],
	noAnswer: false,
};

function request(body: unknown) {
	return new Request("http://localhost/api/qa/ask", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: typeof body === "string" ? body : JSON.stringify(body),
	});
}

function mockUpstream(body: unknown, status = 200) {
	(global.fetch as jest.Mock).mockResolvedValue({
		ok: status >= 200 && status < 300,
		status,
		json: async () => body,
	});
}

function sentPayload(): Record<string, unknown> {
	const calls = (global.fetch as jest.Mock).mock.calls;
	expect(calls).toHaveLength(1);
	return JSON.parse(calls[0][1].body as string) as Record<string, unknown>;
}

describe("POST /api/qa/ask", () => {
	const originalQaServiceUrl = process.env.QA_SERVICE_URL;

	beforeEach(() => {
		process.env.QA_SERVICE_URL = "http://127.0.0.1:3004";
		global.fetch = jest.fn();
		jest.spyOn(console, "warn").mockImplementation(() => {});
	});

	afterEach(() => {
		if (originalQaServiceUrl == null) delete process.env.QA_SERVICE_URL;
		else process.env.QA_SERVICE_URL = originalQaServiceUrl;
		(console.warn as jest.Mock).mockRestore();
	});

	it("proxies a validated question and deduplicated sorted perekIds", async () => {
		process.env.QA_SERVICE_URL = "http://127.0.0.1:3004/";
		mockUpstream(validServiceBody);

		const res = await POST(
			request({ question: "  מה?  ", perekIds: [7, 5, 7] }),
		);

		expect(res.status).toBe(200);
		expect(res.headers.get("cache-control")).toBe("no-store");
		const [url] = (global.fetch as jest.Mock).mock.calls[0];
		expect(url).toBe("http://127.0.0.1:3004/ask");
		expect(sentPayload()).toEqual({ question: "מה?", perekIds: [5, 7] });
		expect(await res.json()).toEqual(validServiceBody);
	});

	it("returns explicit unavailability without contacting an unintended default service", async () => {
		delete process.env.QA_SERVICE_URL;

		const res = await POST(request({ question: "מה?" }));

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			answers: [],
			noAnswer: true,
			unavailable: true,
		});
		expect(global.fetch).not.toHaveBeenCalled();
	});

	it("omits empty and missing perekIds", async () => {
		for (const perekIds of [[], undefined]) {
			jest.clearAllMocks();
			mockUpstream({ answers: [], noAnswer: true });
			const res = await POST(request({ question: "q", perekIds }));
			expect(res.status).toBe(200);
			expect(sentPayload()).toEqual({ question: "q" });
		}
	});

	it("returns 400 for malformed JSON without calling upstream", async () => {
		const res = await POST(request("{not json"));
		expect(res.status).toBe(400);
		expect(res.headers.get("cache-control")).toBe("no-store");
		expect(await res.json()).toEqual({ answers: [], noAnswer: true });
		expect(global.fetch).not.toHaveBeenCalled();
	});

	it("rejects an oversized body before parsing or proxying it", async () => {
		const res = await POST(
			request({ question: "q", padding: "x".repeat(9 * 1024) }),
		);
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ answers: [], noAnswer: true });
		expect(global.fetch).not.toHaveBeenCalled();
	});

	it.each([
		["missing question", {}],
		["non-string question", { question: 4 }],
		["blank question", { question: "   " }],
		["non-array perekIds", { question: "q", perekIds: "5" }],
		["overlong question", { question: "א".repeat(501) }],
		["zero perek id", { question: "q", perekIds: [0] }],
		["fractional perek id", { question: "q", perekIds: [1.5] }],
		["out-of-range perek id", { question: "q", perekIds: [930] }],
		["too many perek ids", { question: "q", perekIds: Array.from({ length: 930 }, (_, i) => i + 1) }],
	])("returns 400 for %s without calling upstream", async (_name, body) => {
		const res = await POST(request(body));
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ answers: [], noAnswer: true });
		expect(global.fetch).not.toHaveBeenCalled();
	});

	it.each([
		["a JSON array", "[1,2]"],
		["a JSON string", '"just a string"'],
		["a JSON number", "42"],
		["null", "null"],
	])("returns 400 for %s body without calling upstream", async (_name, raw) => {
		const res = await POST(request(raw));
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ answers: [], noAnswer: true });
		expect(global.fetch).not.toHaveBeenCalled();
	});

	it("accepts a valid article source in the upstream response", async () => {
		const articleBody = {
			answers: [
				{
					text: "תשובה ממאמר",
					confidence: 0.7,
					source: {
						type: "article",
						name: "מאמר",
						author: "מחבר",
						perekId: 3,
						articleId: 42,
					},
					context: "הקשר",
				},
			],
			noAnswer: false,
		};
		mockUpstream(articleBody);

		const res = await POST(request({ question: "q" }));

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual(articleBody);
	});

	it.each([
		["null data", null],
		["non-object data", [1, 2]],
		["non-boolean noAnswer", { answers: [], noAnswer: "yes" }],
		["non-array answers", { answers: "nope", noAnswer: false }],
		["null answer entry", { answers: [null], noAnswer: false }],
		["source missing fields", { answers: [{ text: "t", confidence: 0.5, context: "c", source: { type: "perush" } }], noAnswer: false }],
		["non-object source", { answers: [{ text: "t", confidence: 0.5, context: "c", source: 7 }], noAnswer: false }],
		["out-of-range source perekId", { answers: [{ text: "t", confidence: 0.5, context: "c", source: { type: "perush", name: "n", author: "a", perekId: 930, perushSlug: "s", pasuk: 1, noteIdx: 0 } }], noAnswer: false }],
		["article source without articleId", { answers: [{ text: "t", confidence: 0.5, context: "c", source: { type: "article", name: "n", author: "a", perekId: 3 } }], noAnswer: false }],
		["unknown source type", { answers: [{ text: "t", confidence: 0.5, context: "c", source: { type: "unknown", name: "n", author: "a", perekId: 3 } }], noAnswer: false }],
		["perush source with negative noteIdx", { answers: [{ text: "t", confidence: 0.5, context: "c", source: { type: "perush", name: "n", author: "a", perekId: 3, perushSlug: "s", pasuk: 1, noteIdx: -1 } }], noAnswer: false }],
		["answer with out-of-range confidence", { answers: [{ text: "t", confidence: 1.5, context: "c", source: validServiceBody.answers[0].source }], noAnswer: false }],
	])("returns explicit unavailability for a malformed upstream body: %s", async (_name, body) => {
		mockUpstream(body);
		const res = await POST(request({ question: "q" }));
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			answers: [],
			noAnswer: true,
			unavailable: true,
		});
	});

	it("returns explicit unavailability for an upstream error status", async () => {
		mockUpstream({ error: "busy" }, 503);
		const res = await POST(request({ question: "q" }));
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			answers: [],
			noAnswer: true,
			unavailable: true,
		});
	});

	it("returns explicit unavailability for a malformed upstream body", async () => {
		mockUpstream({ answers: [{ text: "incomplete" }], noAnswer: false });
		const res = await POST(request({ question: "q" }));
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			answers: [],
			noAnswer: true,
			unavailable: true,
		});
	});

	it("returns explicit unavailability when the QA service is unreachable", async () => {
		(global.fetch as jest.Mock).mockRejectedValue(new Error("ECONNREFUSED"));
		const res = await POST(request({ question: "q" }));
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			answers: [],
			noAnswer: true,
			unavailable: true,
		});
	});

	it("aborts the upstream request when the QA service stalls past the timeout", async () => {
		jest.useFakeTimers();
		try {
			(global.fetch as jest.Mock).mockImplementation(
				(_url: string, init?: RequestInit) =>
					new Promise((_resolve, reject) => {
						init?.signal?.addEventListener("abort", () =>
							reject(
								new DOMException(
									"The operation was aborted.",
									"AbortError",
								),
							),
						);
					}),
			);

			const pending = POST(request({ question: "מה?" }));
			await jest.advanceTimersByTimeAsync(8000);
			const res = await pending;

			expect(res.status).toBe(200);
			expect(await res.json()).toEqual({
				answers: [],
				noAnswer: true,
				unavailable: true,
			});
		} finally {
			jest.useRealTimers();
		}
	});
});

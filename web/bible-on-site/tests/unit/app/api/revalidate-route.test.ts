/**
 * @jest-environment node
 *
 * The revalidate route is the only on-demand ingress for the site's
 * freshness contract: DB-backed content is cached indefinitely
 * (unstable_cache revalidate: false) and pages are prerendered, so an
 * an admin save queues its dependencies here. A run expires the queued
 * tags immediately so the first reload after publication sees the change.
 */
jest.mock("next/cache", () => ({
	revalidateTag: jest.fn(),
	revalidatePath: jest.fn(),
}));

const mockAfter = jest.fn((task: () => unknown) => task());
jest.mock("next/server", () => {
	const actual = jest.requireActual("next/server");
	return { ...actual, after: (task: () => unknown) => mockAfter(task) };
});

jest.mock("../../../../src/lib/seo/indexnow", () => ({
	submitIndexNow: jest.fn(),
	collectSubmissionPaths: jest.fn((paths: string[]) => paths),
}));

jest.mock("../../../../src/lib/revalidate/dependencies", () => ({
	resolveEntityChanges: jest.fn(),
}));

jest.mock("../../../../src/lib/revalidate/queue", () => ({
	enqueueRevalidation: jest.fn(),
	getRevalidationQueueStatus: jest.fn(),
	publishRevalidation: jest.fn(),
	runRevalidationQueue: jest.fn(),
}));

jest.mock("../../../../src/lib/revalidate/warmup-worker", () => ({
	wakeWebsiteWarmup: jest.fn(),
	websiteWarmupStatus: jest.fn(),
}));

// The real contract stays in place — the mock only exists so one test can
// make the parser throw a non-validation error (the route's rethrow arm).
jest.mock("../../../../src/lib/revalidate/contract", () => {
	const actual = jest.requireActual("../../../../src/lib/revalidate/contract");
	return {
		...actual,
		parseEntityChanges: jest.fn(actual.parseEntityChanges),
	};
});

import { revalidatePath, revalidateTag } from "next/cache";
import { NEXT_CACHE_SOFT_TAG_MAX_LENGTH } from "next/dist/lib/constants";
import { NextRequest } from "next/server";
import { POST } from "../../../../src/app/api/revalidate/route";
import { parseEntityChanges } from "../../../../src/lib/revalidate/contract";
import { resolveEntityChanges } from "../../../../src/lib/revalidate/dependencies";
import {
	enqueueRevalidation,
	getRevalidationQueueStatus,
	publishRevalidation,
	runRevalidationQueue,
} from "../../../../src/lib/revalidate/queue";
import {
	wakeWebsiteWarmup,
	websiteWarmupStatus,
} from "../../../../src/lib/revalidate/warmup-worker";
import {
	collectSubmissionPaths,
	submitIndexNow,
} from "../../../../src/lib/seo/indexnow";

const mockRevalidateTag = revalidateTag as jest.MockedFunction<
	typeof revalidateTag
>;
const mockRevalidatePath = revalidatePath as jest.MockedFunction<
	typeof revalidatePath
>;
const mockSubmit = submitIndexNow as jest.MockedFunction<typeof submitIndexNow>;
const mockCollect = collectSubmissionPaths as jest.MockedFunction<
	typeof collectSubmissionPaths
>;
const mockResolve = resolveEntityChanges as jest.MockedFunction<
	typeof resolveEntityChanges
>;
const mockParse = parseEntityChanges as jest.MockedFunction<
	typeof parseEntityChanges
>;

function req(url: string, headers?: Record<string, string>) {
	return new NextRequest(new URL(url, "http://localhost:3001"), {
		method: "POST",
		headers,
	});
}

function jsonReq(url: string, body: string, headers?: Record<string, string>) {
	return new NextRequest(new URL(url, "http://localhost:3001"), {
		method: "POST",
		headers: { "content-type": "application/json", ...headers },
		body,
	});
}

describe("POST /api/revalidate", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		jest.replaceProperty(process.env, "NODE_ENV", "development");
		delete process.env.WEBSITE_ISR_QUEUE_ENABLED;
	});
	afterEach(() => {
		jest.restoreAllMocks();
		delete process.env.REVALIDATE_SECRET;
		delete process.env.WEBSITE_ISR_QUEUE_ENABLED;
	});

	it.each([
		["perek:5:dedications", "sefer:1:perek-dedications"],
		["perek:717:dedications", "sefer:25:perek-dedications"],
	])(
		"preserves manual %s invalidation for the flat chapter and aggregate book",
		async (tag, aggregateTag) => {
			const res = await POST(req(`/api/revalidate?tag=${tag}`));
			expect(res.status).toBe(200);
			expect(mockRevalidateTag.mock.calls).toEqual([
				[tag, { expire: 0 }],
				[aggregateTag, { expire: 0 }],
			]);
			expect(mockRevalidatePath).not.toHaveBeenCalled();
			expect(await res.json()).toMatchObject({ revalidated: true, tag });
		},
	);

	it.each([
		"perek:930:dedications",
		"perek:0:dedications",
		"perek:0717:dedications",
		"perek:other:dedications",
	])(
		"retains unknown or noncanonical manual tag %s without inventing a book",
		async (tag) => {
			const res = await POST(req(`/api/revalidate?tag=${tag}`));
			expect(res.status).toBe(200);
			expect(mockRevalidateTag.mock.calls).toEqual([[tag, { expire: 0 }]]);
			expect(mockRevalidatePath).not.toHaveBeenCalled();
			expect(await res.json()).toMatchObject({ revalidated: true, tag });
		},
	);

	it("expires the tag immediately so the next request re-renders", async () => {
		const res = await POST(req("/api/revalidate?tag=articles"));

		expect(res.status).toBe(200);
		expect(mockRevalidateTag).toHaveBeenCalledWith("articles", {
			expire: 0,
		});
		expect(mockRevalidateTag).toHaveBeenCalledTimes(1);
		const body = await res.json();
		expect(body.revalidated).toBe(true);
		expect(body.tag).toBe("articles");
	});

	it("queues explicitly batched legacy requests with their indexing URLs", async () => {
		process.env.WEBSITE_ISR_QUEUE_ENABLED = "true";
		const res = await POST(
			req("/api/revalidate?action=enqueue&path=/929/5&tag=articles"),
		);
		expect(res.status).toBe(202);
		expect(enqueueRevalidation).toHaveBeenCalledWith(
			{
				tags: ["articles"],
				paths: ["/929/5"],
				patterns: [],
				urls: ["/929/5"],
			},
			["manual"],
		);
		expect(mockRevalidatePath).not.toHaveBeenCalled();
	});

	it("rejects an unsupported action without invalidating or enqueueing", async () => {
		const res = await POST(req("/api/revalidate?action=unknown&tag=articles"));

		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ error: "Invalid action" });
		expect(enqueueRevalidation).not.toHaveBeenCalled();
		expect(mockRevalidateTag).not.toHaveBeenCalled();
	});

	it("returns the active run without starting another", async () => {
		const running = {
			pending: 2,
			running: true,
			lastFailure: null,
			kinds: { author: 2 },
		};
		jest.mocked(getRevalidationQueueStatus).mockResolvedValueOnce(running);
		const res = await POST(req("/api/revalidate?action=run"));
		expect(await res.json()).toEqual({ ...running, enabled: false });
		expect(runRevalidationQueue).not.toHaveBeenCalled();
	});

	it("returns updated status without indexing when another operation already covered the batch", async () => {
		const empty = {
			pending: 0,
			running: false,
			lastFailure: null,
			kinds: {},
		};
		jest
			.mocked(getRevalidationQueueStatus)
			.mockResolvedValueOnce({ ...empty, pending: 1, kinds: { article: 1 } })
			.mockResolvedValueOnce(empty);
		jest.mocked(runRevalidationQueue).mockResolvedValueOnce(null);

		const res = await POST(req("/api/revalidate?action=run"));

		expect(await res.json()).toEqual({ ...empty, enabled: false });
		expect(runRevalidationQueue).toHaveBeenCalledTimes(1);
		expect(mockAfter).not.toHaveBeenCalled();
	});

	it("returns an unavailable status when the queue cannot be read", async () => {
		jest
			.mocked(getRevalidationQueueStatus)
			.mockRejectedValueOnce(new Error("db down"));
		jest.spyOn(console, "error").mockImplementation(() => {});
		const res = await POST(req("/api/revalidate?action=status"));
		expect(res.status).toBe(503);
	});

	it("reports and retries eager work even when batching is off", async () => {
		jest.mocked(getRevalidationQueueStatus).mockResolvedValueOnce({
			pending: 0,
			running: false,
			lastFailure: null,
			kinds: {},
		});
		jest.mocked(websiteWarmupStatus).mockReturnValueOnce({
			warming: 2,
			running: true,
			lastFailure: "2026-12-05T18:00:00Z",
		});
		const res = await POST(req("/api/revalidate?action=run"));
		expect(await res.json()).toMatchObject({
			enabled: false,
			pending: 0,
			warming: 2,
			running: true,
			lastFailure: "2026-12-05T18:00:00Z",
		});
		expect(wakeWebsiteWarmup).toHaveBeenCalledWith(true);
		expect(runRevalidationQueue).not.toHaveBeenCalled();
	});

	it("reports warmup progress and preserves the queued failure on a status request", async () => {
		const queued = {
			pending: 2,
			running: true,
			lastFailure: "2026-12-05T17:00:00Z",
			kinds: { article: 2 },
		};
		jest.mocked(getRevalidationQueueStatus).mockResolvedValueOnce(queued);
		jest.mocked(websiteWarmupStatus).mockReturnValueOnce({
			warming: 3,
			running: false,
			lastFailure: null,
		});

		const res = await POST(req("/api/revalidate?action=status"));

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ ...queued, enabled: false, warming: 3 });
		expect(getRevalidationQueueStatus).toHaveBeenCalledTimes(1);
		expect(runRevalidationQueue).not.toHaveBeenCalled();
		expect(wakeWebsiteWarmup).not.toHaveBeenCalled();
	});

	it("invalidates a literal path on the next visit", async () => {
		const res = await POST(req("/api/revalidate?path=/929/5"));

		expect(res.status).toBe(200);
		expect(mockRevalidatePath).toHaveBeenCalledWith("/929/5");
		expect(mockRevalidateTag).not.toHaveBeenCalled();
	});

	it("forwards the page type for dynamic route patterns", async () => {
		const res = await POST(req("/api/revalidate?path=/pedia/[slug]&type=page"));

		expect(res.status).toBe(200);
		expect(mockRevalidatePath).toHaveBeenCalledWith("/pedia/[slug]", "page");
	});

	it("defaults a dynamic route pattern to the page type", async () => {
		const res = await POST(req("/api/revalidate?path=/pedia/[slug]"));

		expect(res.status).toBe(200);
		expect(mockRevalidatePath).toHaveBeenCalledWith("/pedia/[slug]", "page");
	});

	it("applies tag and path together in a single call", async () => {
		const res = await POST(req("/api/revalidate?tag=articles&path=/929/5"));

		expect(res.status).toBe(200);
		expect(mockRevalidateTag).toHaveBeenCalledWith("articles", {
			expire: 0,
		});
		expect(mockRevalidatePath).toHaveBeenCalledWith("/929/5");
	});

	it("rejects a request without path or tag", async () => {
		const res = await POST(req("/api/revalidate"));

		expect(res.status).toBe(400);
		expect(mockRevalidateTag).not.toHaveBeenCalled();
		expect(mockRevalidatePath).not.toHaveBeenCalled();
	});

	it("rejects an invalid revalidatePath type", async () => {
		const res = await POST(
			req("/api/revalidate?path=/pedia/[slug]&type=bogus"),
		);

		expect(res.status).toBe(400);
		expect(mockRevalidatePath).not.toHaveBeenCalled();
	});

	it("rejects a path that is not site-relative", async () => {
		const res = await POST(req("/api/revalidate?path=https://evil.test/x"));

		expect(res.status).toBe(400);
		expect(mockRevalidatePath).not.toHaveBeenCalled();
	});

	it("rejects every call in production without a configured secret", async () => {
		jest.replaceProperty(process.env, "NODE_ENV", "production");
		delete process.env.REVALIDATE_SECRET;

		const res = await POST(req("/api/revalidate?tag=articles&secret=x"));

		expect(res.status).toBe(401);
		expect(mockRevalidateTag).not.toHaveBeenCalled();
	});

	it("rejects a wrong secret in production", async () => {
		jest.replaceProperty(process.env, "NODE_ENV", "production");
		process.env.REVALIDATE_SECRET = "expected";

		const res = await POST(req("/api/revalidate?tag=articles&secret=no"));

		expect(res.status).toBe(401);
		expect(mockRevalidateTag).not.toHaveBeenCalled();
	});

	it("accepts the configured secret in production", async () => {
		jest.replaceProperty(process.env, "NODE_ENV", "production");
		process.env.REVALIDATE_SECRET = "expected";

		const res = await POST(req("/api/revalidate?tag=articles&secret=expected"));

		expect(res.status).toBe(200);
		expect(mockRevalidateTag).toHaveBeenCalledWith("articles", {
			expire: 0,
		});
	});

	it("accepts the secret via the x-revalidate-secret header in production", async () => {
		jest.replaceProperty(process.env, "NODE_ENV", "production");
		process.env.REVALIDATE_SECRET = "expected";

		const res = await POST(
			req("/api/revalidate?tag=articles", {
				"x-revalidate-secret": "expected",
			}),
		);

		expect(res.status).toBe(200);
		expect(mockRevalidateTag).toHaveBeenCalledWith("articles", {
			expire: 0,
		});
	});

	it("prefers the header over a query secret in production", async () => {
		jest.replaceProperty(process.env, "NODE_ENV", "production");
		process.env.REVALIDATE_SECRET = "expected";

		const res = await POST(
			req("/api/revalidate?tag=articles&secret=stale", {
				"x-revalidate-secret": "expected",
			}),
		);

		expect(res.status).toBe(200);
	});

	it("rejects a wrong header secret in production", async () => {
		jest.replaceProperty(process.env, "NODE_ENV", "production");
		process.env.REVALIDATE_SECRET = "expected";

		const res = await POST(
			req("/api/revalidate?tag=articles", {
				"x-revalidate-secret": "no",
			}),
		);

		expect(res.status).toBe(401);
		expect(mockRevalidateTag).not.toHaveBeenCalled();
	});

	it("returns 500 when invalidation throws", async () => {
		mockRevalidateTag.mockImplementationOnce(() => {
			throw new Error("cache offline");
		});
		const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

		const res = await POST(req("/api/revalidate?tag=articles"));

		expect(res.status).toBe(500);
		expect(errorSpy).toHaveBeenCalled();
		errorSpy.mockRestore();
	});

	describe("IndexNow notification", () => {
		it("submits explicit url params plus a literal path after success", async () => {
			const res = await POST(
				req(
					"/api/revalidate?tag=articles&path=/929/5&url=/929/5/12&url=/929/authors/x",
				),
			);

			expect(res.status).toBe(200);
			expect(mockCollect).toHaveBeenCalledWith([
				"/929/5",
				"/929/5/12",
				"/929/authors/x",
			]);
			expect(mockSubmit).toHaveBeenCalledTimes(1);
		});

		it("does not forward a dynamic path pattern to IndexNow", async () => {
			const res = await POST(
				req("/api/revalidate?path=/pedia/[slug]&type=page&url=/pedia/abc"),
			);

			expect(res.status).toBe(200);
			expect(mockCollect).toHaveBeenCalledWith(["/pedia/abc"]);
		});

		it("accepts an operator call carrying only url params", async () => {
			const res = await POST(req("/api/revalidate?url=/929/1&url=/929/2"));

			expect(res.status).toBe(200);
			expect(mockRevalidateTag).not.toHaveBeenCalled();
			expect(mockRevalidatePath).not.toHaveBeenCalled();
			expect(mockCollect).toHaveBeenCalledWith(["/929/1", "/929/2"]);
		});

		it("schedules no submission when nothing invalidates", async () => {
			const res = await POST(req("/api/revalidate"));

			expect(res.status).toBe(400);
			expect(mockAfter).not.toHaveBeenCalled();
			expect(mockSubmit).not.toHaveBeenCalled();
		});

		it("rejects a url that is not site-relative", async () => {
			const res = await POST(req("/api/revalidate?url=https://evil.test/x"));

			expect(res.status).toBe(400);
			expect(mockSubmit).not.toHaveBeenCalled();
		});

		it("runs the submission through the after hook, not inline", async () => {
			mockAfter.mockClear();
			mockSubmit.mockReturnValue(Promise.resolve("submitted"));
			await POST(req("/api/revalidate?url=/929/1"));

			expect(mockAfter).toHaveBeenCalledTimes(1);
			expect(mockSubmit).toHaveBeenCalledTimes(1);
		});

		it("does not notify when invalidation throws", async () => {
			mockRevalidateTag.mockImplementationOnce(() => {
				throw new Error("cache offline");
			});
			jest.spyOn(console, "error").mockImplementation(() => {});

			const res = await POST(req("/api/revalidate?tag=articles&url=/929/5"));

			expect(res.status).toBe(500);
			expect(mockSubmit).not.toHaveBeenCalled();
		});
	});

	describe("typed entity changes", () => {
		const resolvedOut = {
			tags: ["article:12", "perek:5:articles"],
			paths: ["/929/5", "/929/5/12"],
			patterns: [{ path: "/pedia/[slug]", type: "page" as const }],
			urls: ["/929/5", "/929/5/12"],
		};

		beforeEach(() => {
			mockResolve.mockResolvedValue(resolvedOut);
		});

		it("queues the dependencies without invalidating or notifying on intake", async () => {
			process.env.WEBSITE_ISR_QUEUE_ENABLED = "true";
			const res = await POST(
				jsonReq(
					"/api/revalidate?action=enqueue",
					JSON.stringify({
						changes: [{ kind: "article", id: 12, perekIds: [5] }],
					}),
				),
			);

			expect(res.status).toBe(202);
			expect(mockResolve).toHaveBeenCalledWith([
				{ kind: "article", id: 12, perekIds: [5] },
			]);
			expect(enqueueRevalidation).toHaveBeenCalledWith(resolvedOut, [
				"article",
			]);
			expect(await res.json()).toEqual({ queued: true });
			expect(mockRevalidateTag).not.toHaveBeenCalled();
			expect(mockRevalidatePath).not.toHaveBeenCalled();
			expect(mockCollect).not.toHaveBeenCalled();
		});

		it("publishes enqueue requests immediately by default and tracks their eligibility", async () => {
			const res = await POST(
				jsonReq(
					"/api/revalidate?action=enqueue",
					JSON.stringify({
						changes: [{ kind: "article", id: 12, perekIds: [5] }],
					}),
				),
			);

			expect(res.status).toBe(200);
			expect(await res.json()).toMatchObject({
				revalidated: true,
				queued: false,
			});
			expect(enqueueRevalidation).not.toHaveBeenCalled();
			expect(publishRevalidation).toHaveBeenCalledWith(
				[
					"article:12",
					"perek:5:articles",
					"_N_T_/929/5",
					"_N_T_/929/5/12",
					"_N_T_/pedia/[slug]/page",
				],
				true,
				resolvedOut,
				1,
			);
			expect(wakeWebsiteWarmup).toHaveBeenCalledTimes(1);
			expect(mockCollect).toHaveBeenCalledWith(resolvedOut.urls);
		});

		it("immediately refreshes typed changes from an older admin or API", async () => {
			const res = await POST(
				jsonReq(
					"/api/revalidate",
					JSON.stringify({
						changes: [{ kind: "article", id: 12, perekIds: [5] }],
					}),
				),
			);
			expect(res.status).toBe(200);
			expect(await res.json()).toMatchObject({ revalidated: true });
			expect(mockRevalidateTag).toHaveBeenCalledWith("article:12", {
				expire: 0,
			});
			expect(mockRevalidatePath).toHaveBeenCalledWith("/929/5");
			expect(enqueueRevalidation).not.toHaveBeenCalled();
		});

		it("expires the union when run and records the exact Next cache keys", async () => {
			const status = jest.mocked(getRevalidationQueueStatus);
			status.mockResolvedValueOnce({
				pending: 1,
				running: false,
				lastFailure: null,
				kinds: { article: 1 },
			});
			const empty = {
				pending: 0,
				running: false,
				lastFailure: null,
				kinds: {},
			};
			status.mockResolvedValueOnce(empty);
			const longPath = `/${"a".repeat(NEXT_CACHE_SOFT_TAG_MAX_LENGTH)}`;
			const work = {
				...resolvedOut,
				paths: [...resolvedOut.paths, "/index", "/", longPath],
				patterns: [
					...resolvedOut.patterns,
					{ path: "/", type: "layout" as const },
				],
			};
			jest
				.mocked(runRevalidationQueue)
				.mockImplementationOnce(async (apply) => {
					expect(apply(work)).toEqual([
						"article:12",
						"perek:5:articles",
						"_N_T_/929/5",
						"_N_T_/929/5/12",
						"_N_T_/index",
						"_N_T_/",
						"_N_T_/pedia/[slug]/page",
						"_N_T_/layout",
					]);
					return work;
				});
			const res = await POST(req("/api/revalidate?action=run"));
			expect(await res.json()).toEqual({ ...empty, enabled: false });
			expect(mockRevalidateTag).toHaveBeenCalledWith("article:12", {
				expire: 0,
			});
			expect(mockRevalidateTag).toHaveBeenCalledWith("perek:5:articles", {
				expire: 0,
			});
			expect(mockRevalidatePath).toHaveBeenCalledWith("/929/5");
			expect(mockRevalidatePath).toHaveBeenCalledWith("/pedia/[slug]", "page");
			expect(mockCollect).toHaveBeenCalledWith(["/929/5", "/929/5/12"]);
		});

		it("combines typed changes with a legacy query tag", async () => {
			process.env.WEBSITE_ISR_QUEUE_ENABLED = "true";
			mockResolve.mockResolvedValue({
				tags: [],
				paths: ["/929/5"],
				patterns: [],
				urls: ["/929/5"],
			});
			const res = await POST(
				jsonReq(
					"/api/revalidate?action=enqueue&tag=perushim",
					JSON.stringify({
						changes: [{ kind: "article", id: 12, perekIds: [5] }],
					}),
				),
			);

			expect(res.status).toBe(202);
			expect(enqueueRevalidation).toHaveBeenCalledWith(
				{
					tags: ["perushim"],
					paths: ["/929/5"],
					patterns: [],
					urls: ["/929/5"],
				},
				["article"],
			);
		});

		it("continues to expire clock-driven dedications immediately", async () => {
			process.env.WEBSITE_ISR_QUEUE_ENABLED = "true";
			const res = await POST(
				jsonReq(
					"/api/revalidate?action=immediate",
					JSON.stringify({ changes: [{ kind: "dedication", id: 12 }] }),
				),
			);
			expect(res.status).toBe(200);
			expect(publishRevalidation).toHaveBeenCalledWith(
				expect.any(Array),
				false,
				resolvedOut,
				1,
			);
			expect(enqueueRevalidation).not.toHaveBeenCalled();
		});

		it("rejects malformed JSON before any invalidation", async () => {
			const res = await POST(jsonReq("/api/revalidate", "{oops"));

			expect(res.status).toBe(400);
			expect(mockResolve).not.toHaveBeenCalled();
			expect(mockRevalidateTag).not.toHaveBeenCalled();
		});

		it("rejects a malformed change payload before any invalidation", async () => {
			const res = await POST(
				jsonReq(
					"/api/revalidate",
					JSON.stringify({ changes: [{ kind: "bogus" }] }),
				),
			);

			expect(res.status).toBe(400);
			expect(mockResolve).not.toHaveBeenCalled();
			expect(mockRevalidateTag).not.toHaveBeenCalled();
		});

		it("rethrows an unexpected parser error instead of masking it as a 400", async () => {
			mockParse.mockImplementationOnce(() => {
				throw new TypeError("unexpected validator crash");
			});

			await expect(
				POST(
					jsonReq(
						"/api/revalidate",
						JSON.stringify({ changes: [{ kind: "bogus" }] }),
					),
				),
			).rejects.toThrow("unexpected validator crash");
			expect(mockResolve).not.toHaveBeenCalled();
			expect(mockRevalidateTag).not.toHaveBeenCalled();
		});

		it("rejects an oversized body by content-length", async () => {
			const res = await POST(
				jsonReq("/api/revalidate", "{}", {
					"content-length": String(70 * 1024),
				}),
			);

			expect(res.status).toBe(400);
			expect(mockResolve).not.toHaveBeenCalled();
		});

		it("bounds the decoded body when content-length is small", async () => {
			const res = await POST(
				jsonReq("/api/revalidate", `{"changes":${" ".repeat(70 * 1024)}`, {
					"content-length": "10",
				}),
			);

			expect(res.status).toBe(400);
			expect(mockResolve).not.toHaveBeenCalled();
		});

		it("returns 500 when dependency resolution fails", async () => {
			mockResolve.mockRejectedValueOnce(new Error("db down"));
			jest.spyOn(console, "error").mockImplementation(() => {});

			const res = await POST(
				jsonReq(
					"/api/revalidate",
					JSON.stringify({
						changes: [{ kind: "author", id: 3, name: "x" }],
					}),
				),
			);

			expect(res.status).toBe(500);
			expect(mockRevalidateTag).not.toHaveBeenCalled();
			expect(mockSubmit).not.toHaveBeenCalled();
		});

		it("rejects a typed request that resolves to nothing", async () => {
			mockResolve.mockResolvedValueOnce({
				tags: [],
				paths: [],
				patterns: [],
				urls: [],
			});
			const res = await POST(
				jsonReq(
					"/api/revalidate",
					JSON.stringify({
						changes: [{ kind: "author", id: 3, name: "x" }],
					}),
				),
			);

			expect(res.status).toBe(400);
			expect(mockRevalidateTag).not.toHaveBeenCalled();
		});
	});
});

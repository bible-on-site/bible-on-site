/** @jest-environment node */

import { readFile } from "node:fs/promises";
import { PRERENDER_REVALIDATE_HEADER } from "next/dist/lib/constants";
import { query } from "@/lib/api-client";
import {
	isIndexedWarmTarget,
	resolveWarmTargets,
} from "@/lib/revalidate/warm-targets";
import {
	registerWebsiteWarmup,
	wakeWebsiteWarmup,
	websiteWarmupStatus,
} from "@/lib/revalidate/warmup-worker";
import { recordIsrWarmTarget } from "../../../../isr-telemetry.mjs";

jest.mock("node:fs/promises", () => ({ readFile: jest.fn() }));
jest.mock("@/lib/api-client", () => ({ query: jest.fn() }));
jest.mock("@/lib/revalidate/warm-targets", () => ({
	isIndexedWarmTarget: jest.fn(),
	resolveWarmTargets: jest.fn(),
	warmPathFromCacheKey: (key: string) =>
		key.startsWith("/") ? key : undefined,
}));
jest.mock("../../../../isr-telemetry.mjs", () => ({
	recordIsrWarmTarget: jest.fn(),
}));

const checkpoint = "2026-12-05T00:00:00.000000Z";
const runtime = globalThis as typeof globalThis & {
	bibleOnSiteWarmupWorker?: unknown;
	bibleOnSiteIsWarmTarget?: (key: string) => boolean;
	bibleOnSiteObserveWarmCache?: (observation: {
		cacheKey: string;
		publicationId: string;
		written: boolean;
		kind: "APP_PAGE" | "APP_ROUTE";
	}) => void;
};

const work = {
	tags: ["article:21"],
	paths: ["/929/5/21"],
	patterns: [],
	urls: [],
};

beforeEach(() => {
	jest.useFakeTimers();
	jest.resetAllMocks();
	jest
		.mocked(query)
		.mockResolvedValueOnce([{ id: "21", work }])
		.mockResolvedValue([]);
	jest
		.mocked(readFile)
		.mockResolvedValue(
			JSON.stringify({ preview: { previewModeId: "local-fixture" } }),
		);
	jest.mocked(isIndexedWarmTarget).mockResolvedValue(true);
});

afterEach(() => {
	jest.useRealTimers();
	jest.restoreAllMocks();
	delete runtime.bibleOnSiteWarmupWorker;
	delete runtime.bibleOnSiteIsWarmTarget;
	delete runtime.bibleOnSiteObserveWarmCache;
});

test("regenerates all concrete local targets without a visitor or operator request", async () => {
	const targets = ["/929/5/21", "/929/5", "/sitemap.xml"];
	jest.mocked(resolveWarmTargets).mockResolvedValue(targets);
	const fetch = jest
		.spyOn(globalThis, "fetch")
		.mockImplementation(async (input, init) => {
			const url = new URL(String(input));
			expect(url.origin).toBe("http://127.0.0.1:3100");
			expect(init?.redirect).toBe("manual");
			expect(new Headers(init?.headers).get(PRERENDER_REVALIDATE_HEADER)).toBe(
				"local-fixture",
			);
			expect(runtime.bibleOnSiteIsWarmTarget?.(url.pathname)).toBe(true);
			runtime.bibleOnSiteObserveWarmCache?.({
				cacheKey: url.pathname,
				publicationId: "21",
				written: true,
				kind: url.pathname === "/sitemap.xml" ? "APP_ROUTE" : "APP_PAGE",
			});
			return new Response("fresh");
		});

	registerWebsiteWarmup(checkpoint, 3100);
	await jest.runOnlyPendingTimersAsync();
	await jest.runOnlyPendingTimersAsync();

	expect(fetch.mock.calls.map(([url]) => (url as URL).pathname)).toEqual(
		targets,
	);
	expect(query).toHaveBeenCalledTimes(1);
	expect(resolveWarmTargets).toHaveBeenCalledWith(work);
	expect(websiteWarmupStatus()).toEqual({
		warming: 0,
		running: false,
		lastFailure: null,
	});
	expect(recordIsrWarmTarget).toHaveBeenCalledWith(
		expect.objectContaining({
			publicationId: "21",
			path: "/sitemap.xml",
			kind: "APP_ROUTE",
			outcome: "written",
		}),
	);
});

test("retains a target until its current cache write is verified and supports an immediate retry", async () => {
	jest.mocked(resolveWarmTargets).mockResolvedValue(["/929/5/21"]);
	const fetch = jest
		.spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(new Response("old"))
		.mockImplementationOnce(async () => {
			runtime.bibleOnSiteObserveWarmCache?.({
				cacheKey: "/929/5/21",
				publicationId: "22",
				written: true,
				kind: "APP_PAGE",
			});
			return new Response("fresh");
		});

	registerWebsiteWarmup(checkpoint, 3000);
	await jest.runOnlyPendingTimersAsync();
	expect(fetch).toHaveBeenCalledTimes(1);
	expect(websiteWarmupStatus()).toMatchObject({
		warming: 1,
		running: false,
		lastFailure: expect.any(String),
	});

	wakeWebsiteWarmup(true);
	await jest.runOnlyPendingTimersAsync();
	expect(fetch).toHaveBeenCalledTimes(2);
	expect(websiteWarmupStatus()).toEqual({
		warming: 0,
		running: false,
		lastFailure: null,
	});
	expect(
		jest.mocked(recordIsrWarmTarget).mock.calls.map(([event]) => event.outcome),
	).toEqual(["planned", "failed", "written"]);
});

function successfulWarm(path: string, publicationId: string): Response {
	runtime.bibleOnSiteObserveWarmCache?.({
		cacheKey: path,
		publicationId,
		written: true,
		kind: "APP_PAGE",
	});
	return new Response("fresh");
}

test("resolves and warms another publication when one target plan fails", async () => {
	const otherWork = { ...work, paths: ["/929/6/22"] };
	jest
		.mocked(query)
		.mockReset()
		.mockResolvedValueOnce([
			{ id: "21", work },
			{ id: "22", work: otherWork },
		])
		.mockResolvedValue([]);
	jest
		.mocked(resolveWarmTargets)
		.mockRejectedValueOnce(new Error("target index temporarily unavailable"))
		.mockResolvedValueOnce(otherWork.paths)
		.mockResolvedValueOnce(work.paths);
	const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
	const fetch = jest
		.spyOn(globalThis, "fetch")
		.mockImplementationOnce(async () =>
			successfulWarm(otherWork.paths[0], "22"),
		)
		.mockImplementationOnce(async () => successfulWarm(work.paths[0], "21"));

	registerWebsiteWarmup(checkpoint, 3000);
	await jest.runOnlyPendingTimersAsync();

	expect(resolveWarmTargets).toHaveBeenNthCalledWith(1, work);
	expect(resolveWarmTargets).toHaveBeenNthCalledWith(2, otherWork);
	expect(warn).toHaveBeenCalledWith(
		"Could not resolve website regeneration targets",
	);
	expect(fetch.mock.calls.map(([url]) => (url as URL).pathname)).toEqual(
		otherWork.paths,
	);
	expect(websiteWarmupStatus()).toEqual({
		warming: 1,
		running: false,
		lastFailure: expect.any(String),
	});

	await jest.advanceTimersByTimeAsync(5_000);
	expect(resolveWarmTargets).toHaveBeenCalledTimes(2);

	wakeWebsiteWarmup(true);
	await jest.runOnlyPendingTimersAsync();

	expect(resolveWarmTargets).toHaveBeenNthCalledWith(3, work);
	expect(fetch.mock.calls.map(([url]) => (url as URL).pathname)).toEqual([
		...otherWork.paths,
		...work.paths,
	]);
	expect(websiteWarmupStatus()).toEqual({
		warming: 0,
		running: false,
		lastFailure: null,
	});
});

test("processes known targets during a ledger outage and resumes from the same cursor", async () => {
	const otherWork = { ...work, paths: ["/929/6/22"] };
	jest
		.mocked(resolveWarmTargets)
		.mockResolvedValueOnce(work.paths)
		.mockResolvedValueOnce(otherWork.paths);
	const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
	const fetch = jest
		.spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(
			new Response("website temporarily unavailable", { status: 503 }),
		)
		.mockImplementationOnce(async () => successfulWarm(work.paths[0], "21"))
		.mockImplementationOnce(async () =>
			successfulWarm(otherWork.paths[0], "22"),
		);

	registerWebsiteWarmup(checkpoint, 3000);
	await jest.runOnlyPendingTimersAsync();
	expect(websiteWarmupStatus()?.warming).toBe(1);

	jest.mocked(query).mockRejectedValueOnce(new Error("ledger unavailable"));
	wakeWebsiteWarmup(true);
	await jest.runOnlyPendingTimersAsync();
	expect(warn).toHaveBeenCalledWith(
		"Could not read pending website regeneration work",
	);
	expect(fetch.mock.calls.map(([url]) => (url as URL).pathname)).toEqual([
		...work.paths,
		...work.paths,
	]);
	expect(websiteWarmupStatus()?.warming).toBe(0);

	jest.mocked(query).mockResolvedValueOnce([{ id: "22", work: otherWork }]);
	wakeWebsiteWarmup();
	await jest.runOnlyPendingTimersAsync();
	expect(
		jest
			.mocked(query)
			.mock.calls.slice(1, 3)
			.map(([, args]) => args?.[0]),
	).toEqual(["21", "21"]);
	expect(fetch.mock.calls.map(([url]) => (url as URL).pathname)).toEqual([
		...work.paths,
		...work.paths,
		...otherWork.paths,
	]);
	expect(websiteWarmupStatus()).toEqual({
		warming: 0,
		running: false,
		lastFailure: null,
	});
});

test.each([301, 308, 404, 410])(
	"completes a retired target returning HTTP %i without requiring a cache write",
	async (status) => {
		jest.mocked(resolveWarmTargets).mockResolvedValue(work.paths);
		jest
			.spyOn(globalThis, "fetch")
			.mockResolvedValue(
				new Response(null, { status, headers: { location: "/929/5" } }),
			);

		registerWebsiteWarmup(checkpoint, 3000);
		await jest.runOnlyPendingTimersAsync();

		expect(isIndexedWarmTarget).not.toHaveBeenCalled();
		expect(recordIsrWarmTarget).toHaveBeenLastCalledWith(
			expect.objectContaining({ path: work.paths[0], outcome: "retired" }),
		);
		expect(websiteWarmupStatus()?.warming).toBe(0);
	},
);

test("completes an unindexed response with no evidence of a static cache entry", async () => {
	jest.mocked(resolveWarmTargets).mockResolvedValue(work.paths);
	jest.mocked(isIndexedWarmTarget).mockResolvedValue(false);
	jest.spyOn(globalThis, "fetch").mockResolvedValue(new Response("dynamic"));

	registerWebsiteWarmup(checkpoint, 3000);
	await jest.runOnlyPendingTimersAsync();

	expect(isIndexedWarmTarget).toHaveBeenCalledWith(work.paths[0]);
	expect(recordIsrWarmTarget).toHaveBeenLastCalledWith(
		expect.objectContaining({ path: work.paths[0], outcome: "not-cacheable" }),
	);
	expect(websiteWarmupStatus()?.warming).toBe(0);
});

test.each(["REVALIDATED", "HIT", "MISS"])(
	"keeps an unindexed response with cache status %s pending without a verified write",
	async (cacheStatus) => {
		jest.mocked(resolveWarmTargets).mockResolvedValue(work.paths);
		jest.mocked(isIndexedWarmTarget).mockResolvedValue(false);
		const response = new Response("unverified", {
			headers: { "x-nextjs-cache": cacheStatus },
		});
		jest.spyOn(globalThis, "fetch").mockResolvedValue(response);

		registerWebsiteWarmup(checkpoint, 3000);
		await jest.runOnlyPendingTimersAsync();

		expect(recordIsrWarmTarget).toHaveBeenLastCalledWith(
			expect.objectContaining({ path: work.paths[0], outcome: "failed" }),
		);
		expect(websiteWarmupStatus()).toEqual({
			warming: 1,
			running: false,
			lastFailure: expect.any(String),
		});
	},
);

test("skips wakes before startup and keeps the first worker when registered again", async () => {
	wakeWebsiteWarmup(true);
	expect(websiteWarmupStatus()).toBeUndefined();
	expect(jest.getTimerCount()).toBe(0);
	jest.mocked(resolveWarmTargets).mockResolvedValue(work.paths);
	const fetch = jest
		.spyOn(globalThis, "fetch")
		.mockImplementation(async () => successfulWarm(work.paths[0], "21"));

	registerWebsiteWarmup(checkpoint, 3000);
	registerWebsiteWarmup(checkpoint, 3001);
	await jest.runOnlyPendingTimersAsync();

	expect(query).toHaveBeenCalledTimes(1);
	expect(fetch).toHaveBeenCalledTimes(1);
	expect(String(fetch.mock.calls[0][0])).toBe("http://127.0.0.1:3000/929/5/21");
});

test.each([
	["missing preview data", "{}"],
	["empty prerender credential", '{"preview":{"previewModeId":""}}'],
	["unreadable manifest", null],
])("reads the preview manifest again after %s", async (_reason, manifest) => {
	jest.mocked(resolveWarmTargets).mockResolvedValue(work.paths);
	if (manifest === null) {
		jest.mocked(readFile).mockRejectedValueOnce(new Error("read failed"));
	} else {
		jest.mocked(readFile).mockResolvedValueOnce(manifest);
	}
	const fetch = jest
		.spyOn(globalThis, "fetch")
		.mockImplementation(async (_url, init) => {
			expect(new Headers(init?.headers).get(PRERENDER_REVALIDATE_HEADER)).toBe(
				"local-fixture",
			);
			return successfulWarm(work.paths[0], "21");
		});

	registerWebsiteWarmup(checkpoint, 3000);
	await jest.runOnlyPendingTimersAsync();
	expect(readFile).toHaveBeenCalledTimes(1);
	expect(fetch).not.toHaveBeenCalled();
	expect(websiteWarmupStatus()?.warming).toBe(1);

	wakeWebsiteWarmup(true);
	await jest.runOnlyPendingTimersAsync();
	expect(readFile).toHaveBeenCalledTimes(2);
	expect(fetch).toHaveBeenCalledTimes(1);
	expect(websiteWarmupStatus()?.warming).toBe(0);
});

test.each([
	"https://example.invalid/929/5",
	"/929/5?draft=1",
	"/929/5#summary",
])(
	"drops unsafe warm target %s before reading or sending the credential",
	async (path) => {
		jest.mocked(resolveWarmTargets).mockResolvedValue([path]);
		const fetch = jest
			.spyOn(globalThis, "fetch")
			.mockResolvedValue(new Response());

		registerWebsiteWarmup(checkpoint, 3000);
		await jest.runOnlyPendingTimersAsync();

		expect(readFile).not.toHaveBeenCalled();
		expect(fetch).not.toHaveBeenCalled();
		expect(recordIsrWarmTarget).toHaveBeenLastCalledWith(
			expect.objectContaining({ path, outcome: "failed" }),
		);
		expect(websiteWarmupStatus()?.warming).toBe(0);

		wakeWebsiteWarmup(true);
		await jest.runOnlyPendingTimersAsync();
		expect(websiteWarmupStatus()?.warming).toBe(0);
	},
);

test("drops a target after a bounded number of render verification failures", async () => {
	jest.mocked(resolveWarmTargets).mockResolvedValue(work.paths);
	const fetch = jest
		.spyOn(globalThis, "fetch")
		.mockResolvedValue(new Response("unverified"));

	registerWebsiteWarmup(checkpoint, 3000);
	await jest.runOnlyPendingTimersAsync();
	await jest.advanceTimersByTimeAsync(5 * 60_000);

	expect(fetch).toHaveBeenCalledTimes(5);
	expect(recordIsrWarmTarget).toHaveBeenLastCalledWith(
		expect.objectContaining({ path: work.paths[0], outcome: "failed" }),
	);
	expect(websiteWarmupStatus()).toEqual({
		warming: 0,
		running: false,
		lastFailure: expect.any(String),
	});

	jest.mocked(query).mockResolvedValueOnce([{ id: "21", work }]);
	fetch.mockImplementationOnce(async () => successfulWarm(work.paths[0], "21"));
	wakeWebsiteWarmup(true);
	await jest.runOnlyPendingTimersAsync();
	expect(jest.mocked(query).mock.calls.at(-1)?.[1]?.[0]).toBe("0");
	expect(fetch).toHaveBeenCalledTimes(6);
	expect(websiteWarmupStatus()).toEqual({
		warming: 0,
		running: false,
		lastFailure: null,
	});
});

test("keeps a forced ledger rewind requested during an active ledger read", async () => {
	jest.mocked(resolveWarmTargets).mockImplementation(async ({ paths }) => paths);
	const fetch = jest
		.spyOn(globalThis, "fetch")
		.mockResolvedValue(new Response("unverified"));

	registerWebsiteWarmup(checkpoint, 3000);
	await jest.runOnlyPendingTimersAsync();
	await jest.advanceTimersByTimeAsync(5 * 60_000);
	expect(fetch).toHaveBeenCalledTimes(5);

	const inFlight = Promise.withResolvers<
		{ id: string; work: typeof work }[]
	>();
	jest
		.mocked(query)
		.mockReset()
		.mockImplementationOnce(() => inFlight.promise)
		.mockImplementation(async (_sql, args) =>
			args?.[0] === "0" ? [{ id: "21", work }] : [],
		);
	wakeWebsiteWarmup();
	await jest.advanceTimersByTimeAsync(0);
	expect(query).toHaveBeenCalledTimes(1);

	wakeWebsiteWarmup(true);
	fetch.mockImplementationOnce(async () => successfulWarm(work.paths[0], "21"));
	inFlight.resolve([{ id: "22", work: { ...work, paths: [] } }]);
	await jest.runOnlyPendingTimersAsync();
	await jest.runOnlyPendingTimersAsync();

	expect(jest.mocked(query).mock.calls[1]?.[1]?.[0]).toBe("0");
	expect(fetch).toHaveBeenCalledTimes(6);
	expect(websiteWarmupStatus()).toEqual({
		warming: 0,
		running: false,
		lastFailure: null,
	});
});

test("ignores stale or unrelated cache writes and automatically retries an unpersisted render", async () => {
	const [path] = work.paths;
	jest.mocked(resolveWarmTargets).mockResolvedValue(work.paths);
	jest.mocked(isIndexedWarmTarget).mockResolvedValue(false);
	const fetch = jest
		.spyOn(globalThis, "fetch")
		.mockImplementationOnce(async () => {
			expect(runtime.bibleOnSiteIsWarmTarget?.("fetch-data")).toBe(false);
			expect(runtime.bibleOnSiteIsWarmTarget?.("/929/6")).toBe(false);
			successfulWarm("fetch-data", "21");
			successfulWarm("/929/6", "99");
			successfulWarm(path, "20");
			runtime.bibleOnSiteObserveWarmCache?.({
				cacheKey: path,
				publicationId: "21",
				written: false,
				kind: "APP_PAGE",
			});
			return new Response("not persisted");
		})
		.mockImplementationOnce(async () => successfulWarm(path, "21"));

	registerWebsiteWarmup(checkpoint, 3000);
	await jest.runOnlyPendingTimersAsync();
	expect(websiteWarmupStatus()?.warming).toBe(1);

	await jest.runOnlyPendingTimersAsync();
	expect(fetch).toHaveBeenCalledTimes(1);
	await jest.runOnlyPendingTimersAsync();
	expect(fetch).toHaveBeenCalledTimes(2);
	expect(websiteWarmupStatus()?.warming).toBe(0);
});

test("starts quietly before the ledger exists and throttles repeated database warnings", async () => {
	const absentTable = Object.assign(new Error("table not installed"), {
		code: "ER_NO_SUCH_TABLE",
	});
	jest
		.mocked(query)
		.mockReset()
		.mockRejectedValueOnce(absentTable)
		.mockRejectedValueOnce(new Error("database unavailable"))
		.mockRejectedValueOnce(new Error("database still unavailable"))
		.mockResolvedValue([{ id: "21", work }]);
	jest.mocked(resolveWarmTargets).mockResolvedValue(work.paths);
	const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
	const fetch = jest
		.spyOn(globalThis, "fetch")
		.mockImplementation(async () => successfulWarm(work.paths[0], "21"));

	registerWebsiteWarmup(checkpoint, 3000);
	await jest.runOnlyPendingTimersAsync();
	expect(warn).not.toHaveBeenCalled();
	await jest.runOnlyPendingTimersAsync();
	await jest.runOnlyPendingTimersAsync();
	expect(warn).toHaveBeenCalledTimes(1);
	await jest.runOnlyPendingTimersAsync();
	expect(fetch).toHaveBeenCalledTimes(1);
	expect(websiteWarmupStatus()?.warming).toBe(0);
});

test("immediately reads the next ledger page after a full page without concrete targets", async () => {
	const firstPage = Array.from({ length: 25 }, (_, index) => ({
		id: String(index + 1),
		work: { ...work, paths: [] },
	}));
	jest
		.mocked(query)
		.mockReset()
		.mockResolvedValueOnce(firstPage)
		.mockResolvedValueOnce([{ id: "26", work }])
		.mockResolvedValue([]);
	jest
		.mocked(resolveWarmTargets)
		.mockImplementation(async ({ paths }) => paths);
	const fetch = jest
		.spyOn(globalThis, "fetch")
		.mockImplementation(async () => successfulWarm(work.paths[0], "26"));

	registerWebsiteWarmup(checkpoint, 3000);
	await jest.advanceTimersByTimeAsync(1);

	expect(jest.mocked(query).mock.calls.map(([, args]) => args?.[0])).toEqual([
		"0",
		"25",
	]);
	expect(fetch).toHaveBeenCalledTimes(1);
	expect(websiteWarmupStatus()?.warming).toBe(0);
});

test("defers a wake during an active request and prevents simultaneous work on its path", async () => {
	jest
		.mocked(query)
		.mockReset()
		.mockResolvedValueOnce([
			{ id: "21", work },
			{ id: "22", work },
		])
		.mockResolvedValue([]);
	jest.mocked(resolveWarmTargets).mockResolvedValue(work.paths);
	const firstResponse = Promise.withResolvers<Response>();
	const fetch = jest
		.spyOn(globalThis, "fetch")
		.mockReturnValueOnce(firstResponse.promise)
		.mockImplementationOnce(async () => successfulWarm(work.paths[0], "22"));

	registerWebsiteWarmup(checkpoint, 3000);
	await jest.advanceTimersByTimeAsync(0);
	expect(websiteWarmupStatus()?.running).toBe(true);

	wakeWebsiteWarmup();
	await jest.advanceTimersByTimeAsync(1);
	expect(query).toHaveBeenCalledTimes(1);
	expect(fetch).toHaveBeenCalledTimes(1);

	firstResponse.resolve(successfulWarm(work.paths[0], "21"));
	await jest.runOnlyPendingTimersAsync();
	await jest.advanceTimersByTimeAsync(1);
	expect(query).toHaveBeenCalledTimes(2);
	expect(fetch).toHaveBeenCalledTimes(2);
	expect(websiteWarmupStatus()?.warming).toBe(0);
});

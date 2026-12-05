import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Same createServerFn passthrough as the sibling server tests: the wrapped
// status function is invoked directly instead of over RPC.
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

const { queryMock, setResponseHeader } = vi.hoisted(() => ({
	queryMock: vi.fn(),
	setResponseHeader: vi.fn(),
}));
vi.mock("@tanstack/react-start/server", () => ({ setResponseHeader }));
// The pedia senders resolve their change payload through the db layer;
// the fixture test below drives the real builder, so query stays mocked.
vi.mock("~/server/db", () => ({
	query: queryMock,
}));

import { pediaChangesForEntities } from "~/server/tanahpedia/paths";
import {
	__resetRevalidateForTests,
	articleChange,
	authorChange,
	dedicationChange,
	type EntityChange,
	getWebsiteRevalidationStatus,
	mergeCoveringSpans,
	moedChange,
	pediaEntryChange,
	pediaEntryPath,
	pediaInvalidation,
	readWebsiteRevalidationFailure,
	revalidateWebsite,
} from "~/server/website-revalidate";
import {
	getWebsiteRevalidationQueue,
	runWebsiteRevalidationQueue,
} from "~/server/website-revalidation-queue";
import { ENTITY_CHANGE_EXAMPLES } from "../../../../shared/revalidate/examples";

const ENV_KEYS = ["VITE_WEBSITE_URL", "REVALIDATE_SECRET"] as const;
/** One tick past the 300ms debounce window. */
const FLUSH_MS = 301;

describe("revalidateWebsite", () => {
	let savedEnv: Record<string, string | undefined>;
	let fetchSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(async () => {
		vi.useFakeTimers();
		savedEnv = {};
		for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
		process.env.VITE_WEBSITE_URL = "https://site.test/";
		process.env.REVALIDATE_SECRET = "s3cr3t";
		fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockResolvedValue(new Response("{}", { status: 200 }));
		// Failed deliveries ride the next flush — drain any leftovers (and
		// clear the recorded failure), then reset the spy so each test sees
		// only its own calls.
		await flush(revalidateWebsite([]));
		fetchSpy.mockClear();
	});

	afterEach(() => {
		for (const key of ENV_KEYS) {
			if (savedEnv[key] === undefined) delete process.env[key];
			else process.env[key] = savedEnv[key];
		}
		fetchSpy.mockRestore();
		vi.useRealTimers();
	});

	/** Advance past the debounce window, then await the caller's promise. */
	async function flush(pending: Promise<boolean>): Promise<boolean> {
		await vi.advanceTimersByTimeAsync(FLUSH_MS);
		return pending;
	}

	function calledUrls(): URL[] {
		return fetchSpy.mock.calls.map(
			(call: unknown[]) => new URL(String(call[0])),
		);
	}

	const queue = {
		pending: 1,
		running: false,
		lastFailure: null,
		kinds: { article: 1 },
	};

	it("reads the authenticated queue status with a no-store response", async () => {
		fetchSpy.mockResolvedValueOnce(Response.json(queue));
		await expect(getWebsiteRevalidationQueue()).resolves.toEqual({
			queue,
			deliveryFailed: false,
			unavailable: null,
		});
		expect(setResponseHeader).toHaveBeenCalledWith(
			"Cache-Control",
			"private, no-store",
		);
		expect(fetchSpy).toHaveBeenCalledExactlyOnceWith(
			"https://site.test/api/revalidate?action=status",
			{
				method: "POST",
				headers: { "x-revalidate-secret": "s3cr3t" },
				redirect: "error",
				signal: expect.any(AbortSignal),
			},
		);
	});

	it("receives a run accepted for asynchronous regeneration", async () => {
		const running = { ...queue, enabled: false, warming: 12, running: true };
		fetchSpy.mockResolvedValueOnce(Response.json(running, { status: 202 }));
		await expect(runWebsiteRevalidationQueue()).resolves.toEqual({
			queue: running,
			deliveryFailed: false,
			unavailable: null,
		});
		expect(calledUrls().map((url) => url.searchParams.get("action"))).toEqual([
			"run",
		]);
	});

	it.each(ENV_KEYS)(
		"reports an unconfigured queue without contacting the website when %s is missing",
		async (key) => {
			delete process.env[key];
			await expect(getWebsiteRevalidationQueue()).resolves.toEqual({
				queue: null,
				deliveryFailed: false,
				unavailable: "unconfigured",
			});
			expect(fetchSpy).not.toHaveBeenCalled();
		},
	);

	it("reports a rejected status request and throws for an unavailable run", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			fetchSpy
				.mockResolvedValueOnce(new Response(null, { status: 503 }))
				.mockRejectedValueOnce(new TypeError("network unavailable"));
			await expect(getWebsiteRevalidationQueue()).resolves.toEqual({
				queue: null,
				deliveryFailed: false,
				unavailable: "unreachable",
			});
			await expect(runWebsiteRevalidationQueue()).rejects.toThrow(
				"Website revalidation queue run unavailable",
			);
			expect(calledUrls().map((url) => url.searchParams.get("action"))).toEqual(
				["status", "run"],
			);
		} finally {
			log.mockRestore();
		}
	});

	it.each([true, false])(
		"retries undelivered edits before running the queue (delivery succeeds: %s)",
		async (succeeds) => {
			const log = vi.spyOn(console, "error").mockImplementation(() => {});
			try {
				fetchSpy.mockResolvedValueOnce(new Response(null, { status: 503 }));
				await expect(
					flush(revalidateWebsite([{ tag: "articles" }])),
				).resolves.toBe(false);
				expect(readWebsiteRevalidationFailure()?.requests).toMatchObject([
					{ tag: "articles" },
				]);

				fetchSpy
					.mockResolvedValueOnce(Response.json(queue))
					.mockResolvedValueOnce(
						new Response(null, { status: succeeds ? 202 : 503 }),
					)
					.mockResolvedValueOnce(Response.json(queue));
				await expect(getWebsiteRevalidationQueue()).resolves.toMatchObject({
					queue,
					deliveryFailed: true,
				});
				const running = runWebsiteRevalidationQueue();
				expect(
					calledUrls().map((url) => url.searchParams.get("action")),
				).toEqual(["enqueue", "status"]);
				await vi.advanceTimersByTimeAsync(FLUSH_MS);
				await expect(running).resolves.toEqual({
					queue,
					deliveryFailed: !succeeds,
					unavailable: null,
				});
				expect(
					calledUrls().map((url) => url.searchParams.get("action")),
				).toEqual(["enqueue", "status", "enqueue", "run"]);
			} finally {
				__resetRevalidateForTests();
				log.mockRestore();
			}
		},
	);

	it("includes a direct clock tag in its own immediate delivery", async () => {
		await expect(
			flush(revalidateWebsite([{ tag: "dedications", immediate: true }])),
		).resolves.toBe(true);
		expect(calledUrls()[0]?.searchParams.get("action")).toBe("immediate");
		expect(calledUrls()[0]?.searchParams.get("tag")).toBe("dedications");
	});

	it("POSTs the tag with the secret in a header, never the URL", async () => {
		await expect(flush(revalidateWebsite([{ tag: "articles" }]))).resolves.toBe(
			true,
		);

		expect(fetchSpy).toHaveBeenCalledTimes(1);
		const [input, init] = fetchSpy.mock.calls[0];
		const url = new URL(String(input));
		expect(url.origin).toBe("https://site.test");
		expect(url.pathname).toBe("/api/revalidate");
		expect(url.searchParams.get("action")).toBe("enqueue");
		expect(url.searchParams.get("tag")).toBe("articles");
		// The secret must not ride the URL on the cluster's plaintext hop —
		// URLs end up in access logs, headers do not.
		expect(url.search).not.toContain("secret");
		expect(new Headers(init?.headers).get("x-revalidate-secret")).toBe(
			"s3cr3t",
		);
		expect(init?.method).toBe("POST");
	});

	it("forwards path and type for dynamic route patterns", async () => {
		await flush(revalidateWebsite([{ path: "/pedia/[slug]", type: "page" }]));

		const url = calledUrls()[0];
		expect(url.searchParams.get("path")).toBe("/pedia/[slug]");
		expect(url.searchParams.get("type")).toBe("page");
	});

	it("opts into the queue with a typed JSON body and accepts an older website's immediate response", async () => {
		await expect(
			flush(
				revalidateWebsite([
					{
						changes: [
							{ kind: "article", id: 12, perekIds: [5, 7] },
							{ kind: "author", id: 3, name: "רשי" },
						],
					},
				]),
			),
		).resolves.toBe(true);

		expect(fetchSpy).toHaveBeenCalledTimes(1);
		const [input, init] = fetchSpy.mock.calls[0];
		const url = new URL(String(input));
		expect(url.searchParams.get("action")).toBe("enqueue");
		expect(url.searchParams.get("tag")).toBeNull();
		expect(new Headers(init?.headers).get("content-type")).toBe(
			"application/json",
		);
		expect(JSON.parse(String(init?.body))).toEqual({
			changes: [
				{ kind: "article", id: 12, perekIds: [5, 7] },
				{ kind: "author", id: 3, name: "רשי" },
			],
		});
	});

	it("delivers clock-driven expiries separately from queued edits", async () => {
		const edit = articleChange({ id: 12, perekIds: [5] });
		const expiry = dedicationChange({ id: 9, seferIds: [1] });
		await flush(revalidateWebsite([edit, { ...expiry, immediate: true }]));

		expect(calledUrls().map((url) => url.searchParams.get("action"))).toEqual([
			"enqueue",
			"immediate",
		]);
		expect(
			fetchSpy.mock.calls.map((call: unknown[]) =>
				JSON.parse(String((call[1] as RequestInit | undefined)?.body)),
			),
		).toEqual([{ changes: edit.changes }, { changes: expiry.changes }]);
	});

	it("acknowledges delivered clock work independently of a rejected queued edit", async () => {
		fetchSpy.mockResolvedValueOnce(new Response(null, { status: 503 }));
		const edit = revalidateWebsite([articleChange({ id: 12, perekIds: [5] })]);
		const expiry = revalidateWebsite([
			{ ...dedicationChange({ id: 9, seferIds: [1] }), immediate: true },
		]);
		await vi.advanceTimersByTimeAsync(FLUSH_MS);
		await expect(edit).resolves.toBe(false);
		await expect(expiry).resolves.toBe(true);
	});

	it("lets the durable expiry scheduler retry its own failed delivery", async () => {
		fetchSpy.mockResolvedValueOnce(new Response(null, { status: 503 }));
		await expect(
			flush(
				revalidateWebsite([
					{ ...dedicationChange({ id: 9, seferIds: [1] }), immediate: true },
				]),
			),
		).resolves.toBe(false);
		await expect(
			flush(revalidateWebsite([articleChange({ id: 12, perekIds: [5] })])),
		).resolves.toBe(true);
		expect(calledUrls().map((url) => url.searchParams.get("action"))).toEqual([
			"immediate",
			"enqueue",
		]);
	});

	it("debounces a burst of saves into one merged changes request", async () => {
		const first = revalidateWebsite([
			{ changes: [{ kind: "article", id: 1, perekIds: [1] }] },
		]);
		const second = revalidateWebsite([
			{ changes: [{ kind: "article", id: 2, perekIds: [2] }] },
		]);
		await vi.advanceTimersByTimeAsync(FLUSH_MS);
		await Promise.all([first, second]);

		expect(fetchSpy).toHaveBeenCalledTimes(1);
		const body = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
		expect(body.changes).toEqual([
			{ kind: "article", id: 1, perekIds: [1] },
			{ kind: "article", id: 2, perekIds: [2] },
		]);
	});

	it("chunks oversized change batches to the website contract limit", async () => {
		const changes = Array.from({ length: 70 }, (_, i) => ({
			kind: "article" as const,
			id: i,
			perekIds: [i],
		}));
		await flush(revalidateWebsite([{ changes }]));

		expect(fetchSpy).toHaveBeenCalledTimes(2);
		const first = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
		const second = JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body));
		expect(first.changes).toHaveLength(64);
		expect(second.changes).toHaveLength(6);
	});

	it("skips the call when the website is not configured", async () => {
		delete process.env.VITE_WEBSITE_URL;
		delete process.env.REVALIDATE_SECRET;
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

		await expect(flush(revalidateWebsite([{ tag: "articles" }]))).resolves.toBe(
			false,
		);
		expect(fetchSpy).not.toHaveBeenCalled();
		expect(warnSpy).toHaveBeenCalled();
		// Unconfigured still leaves unapplied work — the editor must see the
		// stale content, flagged as a config gap rather than a failed post.
		expect((await getWebsiteRevalidationStatus()).lastFailure).toMatchObject({
			requests: [{ tag: "articles" }],
			unconfigured: true,
		});
		warnSpy.mockRestore();
	});

	it("delivers skipped requests on the next flush once configured", async () => {
		delete process.env.VITE_WEBSITE_URL;
		delete process.env.REVALIDATE_SECRET;
		vi.spyOn(console, "warn").mockImplementation(() => {});
		await flush(revalidateWebsite([{ tag: "articles" }]));

		process.env.VITE_WEBSITE_URL = "https://site.test/";
		process.env.REVALIDATE_SECRET = "s3cr3t";
		await expect(flush(revalidateWebsite([{ tag: "authors" }]))).resolves.toBe(
			true,
		);

		// The backlog post precedes the new one.
		expect(fetchSpy).toHaveBeenCalledTimes(2);
		expect(calledUrls()[0].searchParams.get("tag")).toBe("articles");
		expect(calledUrls()[1].searchParams.get("tag")).toBe("authors");
		expect((await getWebsiteRevalidationStatus()).lastFailure).toBeNull();
	});

	it("reports failure without throwing when the site rejects", async () => {
		fetchSpy.mockResolvedValue(new Response("no", { status: 401 }));
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

		await expect(flush(revalidateWebsite([{ tag: "articles" }]))).resolves.toBe(
			false,
		);
		expect(errorSpy).toHaveBeenCalled();
		errorSpy.mockRestore();
	});

	it("reports failure without throwing when the request errors", async () => {
		fetchSpy.mockRejectedValue(new Error("connect refused"));
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

		await expect(flush(revalidateWebsite([{ tag: "articles" }]))).resolves.toBe(
			false,
		);
		expect(errorSpy).toHaveBeenCalled();
		errorSpy.mockRestore();
	});

	it("fires all requests and fails when any of them fail", async () => {
		fetchSpy
			.mockResolvedValueOnce(new Response("{}", { status: 200 }))
			.mockResolvedValueOnce(new Response("no", { status: 500 }));
		vi.spyOn(console, "error").mockImplementation(() => {});

		await expect(
			flush(revalidateWebsite([{ tag: "authors" }, { path: "/929/3" }])),
		).resolves.toBe(false);
		expect(fetchSpy).toHaveBeenCalledTimes(2);
	});

	it("forwards each changed public url as a repeated url parameter", async () => {
		await flush(
			revalidateWebsite([{ tag: "articles", urls: ["/929/5/12", "/929/7/3"] }]),
		);

		const url = calledUrls()[0];
		expect(url.searchParams.getAll("url")).toEqual(["/929/5/12", "/929/7/3"]);
	});

	it("sends no url parameter when the change reports none", async () => {
		await flush(revalidateWebsite([{ tag: "articles" }]));

		expect(calledUrls()[0].searchParams.getAll("url")).toEqual([]);
	});

	describe("failure surfacing", () => {
		it("records the unapplied subset so the editor can see stale content", async () => {
			fetchSpy
				.mockResolvedValueOnce(new Response("{}", { status: 200 }))
				.mockResolvedValueOnce(new Response("no", { status: 500 }));
			vi.spyOn(console, "error").mockImplementation(() => {});

			await flush(revalidateWebsite([{ tag: "authors" }, { path: "/929/3" }]));

			const failure = (await getWebsiteRevalidationStatus()).lastFailure;
			expect(failure?.requests).toEqual([{ path: "/929/3" }]);
			expect(Number.isNaN(Date.parse(failure?.failedAt ?? ""))).toBe(false);
		});

		it("retries undelivered requests on the next flush", async () => {
			fetchSpy.mockResolvedValueOnce(new Response("no", { status: 500 }));
			vi.spyOn(console, "error").mockImplementation(() => {});
			await flush(revalidateWebsite([{ tag: "articles" }]));
			expect((await getWebsiteRevalidationStatus()).lastFailure).not.toBeNull();

			await flush(revalidateWebsite([{ tag: "authors" }]));

			// The retried articles post precedes the new authors post.
			expect(fetchSpy).toHaveBeenCalledTimes(3);
			expect(calledUrls()[1].searchParams.get("tag")).toBe("articles");
			expect(calledUrls()[2].searchParams.get("tag")).toBe("authors");
			expect((await getWebsiteRevalidationStatus()).lastFailure).toBeNull();
		});

		it("merges retried changes with the next flush's changes", async () => {
			fetchSpy.mockResolvedValueOnce(new Response("no", { status: 500 }));
			vi.spyOn(console, "error").mockImplementation(() => {});
			await flush(
				revalidateWebsite([
					{ changes: [{ kind: "author", id: 1, name: "a" }] },
				]),
			);

			await flush(
				revalidateWebsite([
					{ changes: [{ kind: "author", id: 2, name: "b" }] },
				]),
			);

			expect(fetchSpy).toHaveBeenCalledTimes(2);
			const body = JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body));
			expect(body.changes).toEqual([
				{ kind: "author", id: 1, name: "a" },
				{ kind: "author", id: 2, name: "b" },
			]);
		});

		it("exposes the failure through the status server function", async () => {
			fetchSpy.mockResolvedValue(new Response("no", { status: 500 }));
			vi.spyOn(console, "error").mockImplementation(() => {});
			await flush(revalidateWebsite([{ tag: "articles" }]));

			const status = await getWebsiteRevalidationStatus();
			expect(status.lastFailure?.requests).toEqual([{ tag: "articles" }]);
		});
	});

	it("picks up requests enqueued while a flush is still posting", async () => {
		let enqueued = false;
		fetchSpy.mockImplementation(async () => {
			// The second enqueue lands mid-drain: no new timer arms while
			// `draining`, so the running loop must pick the work up itself.
			if (!enqueued) {
				enqueued = true;
				void revalidateWebsite([{ tag: "authors" }]);
			}
			return new Response("{}", { status: 200 });
		});
		await expect(flush(revalidateWebsite([{ tag: "articles" }]))).resolves.toBe(
			true,
		);
		expect(fetchSpy).toHaveBeenCalledTimes(2);
		expect(calledUrls()[0].searchParams.get("tag")).toBe("articles");
		expect(calledUrls()[1].searchParams.get("tag")).toBe("authors");
	});

	it("rides queued urls on the first changes chunk", async () => {
		await flush(
			revalidateWebsite([
				{
					changes: [{ kind: "article", id: 1, perekIds: [1] }],
					urls: ["/929/1/1"],
				},
			]),
		);
		const url = calledUrls()[0];
		expect(url.searchParams.getAll("url")).toEqual(["/929/1/1"]);
		const body = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
		expect(body.changes).toEqual([{ kind: "article", id: 1, perekIds: [1] }]);
	});

	it("reset clears queued work, resolves callers and disarms the timer", async () => {
		const pending = revalidateWebsite([{ tag: "articles" }]);
		__resetRevalidateForTests();
		await expect(pending).resolves.toBe(true);
		// A second reset exercises the already-idle path.
		__resetRevalidateForTests();
		await vi.advanceTimersByTimeAsync(FLUSH_MS);
		expect(fetchSpy).not.toHaveBeenCalled();
		expect((await getWebsiteRevalidationStatus()).lastFailure).toBeNull();
	});
});

describe("typed-change builders", () => {
	it("articleChange carries the old ∪ new perek/author/coverage sets", () => {
		expect(
			articleChange({
				id: 12,
				perekIds: [5, 7],
				authorIds: [3, 4],
				coveringSpans: [{ perekId: 9, pasukFrom: 2, pasukTo: 4 }],
			}),
		).toEqual({
			changes: [
				{
					kind: "article",
					id: 12,
					perekIds: [5, 7],
					authorIds: [3, 4],
					coveringSpans: [{ perekId: 9, pasukFrom: 2, pasukTo: 4 }],
				},
			],
		});
	});

	it("authorChange carries the pre-rename name for the old slug", () => {
		expect(authorChange({ id: 3, name: "רשי", oldName: "רבנו שלמה" })).toEqual({
			changes: [
				{
					kind: "author",
					id: 3,
					name: "רשי",
					oldName: "רבנו שלמה",
				},
			],
		});
		expect(authorChange({ id: 3, name: "רשי" })).toEqual({
			changes: [{ kind: "author", id: 3, name: "רשי" }],
		});
	});

	it("pediaEntryChange carries the old name and relations a delete loses", () => {
		expect(
			pediaEntryChange({
				uniqueName: "משה",
				oldUniqueName: "משה רבנו",
				entityTypes: ["PERSON"],
				synonymNames: ["משה בן עמרם"],
				refPerekIds: [12],
			}),
		).toEqual({
			changes: [
				{
					kind: "pedia-entry",
					uniqueName: "משה",
					oldUniqueName: "משה רבנו",
					entityTypes: ["PERSON"],
					synonymNames: ["משה בן עמרם"],
					refPerekIds: [12],
				},
			],
		});
	});

	it("articleChange omits absent optional fields", () => {
		expect(articleChange({ id: 1, perekIds: [2] })).toEqual({
			changes: [{ kind: "article", id: 1, perekIds: [2] }],
		});
	});

	it("moedChange omits the old slug when the name did not change", () => {
		expect(moedChange({ id: 2, slug: "sukkot" })).toEqual({
			changes: [{ kind: "moed", id: 2, slug: "sukkot" }],
		});
		expect(moedChange({ id: 2, slug: "sukkot", oldSlug: "chag" })).toEqual({
			changes: [{ kind: "moed", id: 2, slug: "sukkot", oldSlug: "chag" }],
		});
	});

	it("dedicationChange emits only the supplied assignment sets", () => {
		expect(dedicationChange({ id: 5 })).toEqual({
			changes: [{ kind: "dedication", id: 5 }],
		});
		expect(
			dedicationChange({
				id: 5,
				perekRanges: [{ low: 1, high: 2 }],
				seferIds: [3],
				helekIds: [4],
				parashaIds: [5],
				articleIds: [6],
				entryIds: ["e1"],
				masora: true,
			}),
		).toEqual({
			changes: [
				{
					kind: "dedication",
					id: 5,
					perekRanges: [{ low: 1, high: 2 }],
					seferIds: [3],
					helekIds: [4],
					parashaIds: [5],
					articleIds: [6],
					entryIds: ["e1"],
					masora: true,
				},
			],
		});
	});

	it("pediaEntryChange omits absent optional fields", () => {
		expect(pediaEntryChange({ uniqueName: "x" })).toEqual({
			changes: [{ kind: "pedia-entry", uniqueName: "x" }],
		});
	});

	it("builds pedia invalidation requests", () => {
		expect(pediaInvalidation()).toEqual([
			{ tag: "tanahpedia-entity-refs" },
			{ path: "/pedia/[slug]", type: "page" },
			{ path: "/pedia" },
			{ tag: "tanahpedia-mention-refs" },
		]);
		expect(pediaInvalidation("/pedia/x")).toEqual([
			{ tag: "tanahpedia-entity-refs" },
			{ path: "/pedia/[slug]", type: "page" },
			{ path: "/pedia", urls: ["/pedia/x"] },
			{ tag: "tanahpedia-mention-refs" },
		]);
	});

	it("mergeCoveringSpans merges contiguous verses within each perek", () => {
		expect(
			mergeCoveringSpans([
				{ perek_id: 5, pasuk: 3 },
				{ perek_id: 5, pasuk: 1 },
				{ perek_id: 5, pasuk: 2 },
				{ perek_id: 5, pasuk: 5 },
				{ perek_id: 7, pasuk: 1 },
			]),
		).toEqual([
			{ perekId: 5, pasukFrom: 1, pasukTo: 3 },
			{ perekId: 5, pasukFrom: 5, pasukTo: 5 },
			{ perekId: 7, pasukFrom: 1, pasukTo: 1 },
		]);
		expect(mergeCoveringSpans([])).toEqual([]);
	});
});

describe("public path helpers", () => {
	it("builds the pedia entry path", () => {
		expect(pediaEntryPath("משה")).toBe("/pedia/משה");
	});
});

describe("shared contract examples", () => {
	function example<K extends EntityChange["kind"]>(
		kind: K,
	): Extract<EntityChange, { kind: K }> {
		const change = ENTITY_CHANGE_EXAMPLES.find((c) => c.kind === kind);
		if (!change || change.kind !== kind) {
			throw new Error(`ENTITY_CHANGE_EXAMPLES missing kind ${kind}`);
		}
		return change as Extract<EntityChange, { kind: K }>;
	}

	it("every builder emits exactly the wire shape its example pins", () => {
		expect(articleChange(example("article"))).toEqual({
			changes: [example("article")],
		});
		expect(authorChange(example("author"))).toEqual({
			changes: [example("author")],
		});
		expect(moedChange(example("moed"))).toEqual({
			changes: [example("moed")],
		});
		expect(dedicationChange(example("dedication"))).toEqual({
			changes: [example("dedication")],
		});
		expect(pediaEntryChange(example("pedia-entry"))).toEqual({
			changes: [example("pedia-entry")],
		});
	});

	it("the pedia-entity sender emits exactly the wire shape its example pins", async () => {
		// Every other example is emitted through a local builder above;
		// pedia-entity changes are built by the DB-backed sender in
		// tanahpedia/paths.ts. Drive it with rows that spell the shared
		// example so a drift in the emitted shape cannot pass unnoticed.
		queryMock
			.mockReset()
			.mockResolvedValueOnce([{ id: "persons#abraham", entity_type: "PERSON" }])
			.mockResolvedValueOnce([
				{ entity_id: "persons#abraham", unique_name: "אברהם" },
			])
			.mockResolvedValueOnce([{ entity_id: "persons#abraham", perek_id: 11 }]);

		await expect(pediaChangesForEntities(["persons#abraham"])).resolves.toEqual(
			[{ changes: [example("pedia-entity")] }],
		);
	});
});

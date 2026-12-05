/** @jest-environment node */

import type { PoolConnection, ResultSetHeader } from "mysql2/promise";
import type { InvalidationWork } from "@/lib/revalidate/queue";

jest.mock("@/lib/api-client", () => ({
	execute: jest.fn(),
	lockedTransaction: jest.fn(),
	query: jest.fn(),
	txExecute: jest.fn(),
	txQuery: jest.fn(),
}));

let queue: typeof import("@/lib/revalidate/queue");
let db: jest.Mocked<typeof import("@/lib/api-client")>;
const connection = {} as PoolConnection;
const runLock = "bible-on-site:website-revalidation";
const insertWarmup =
	"INSERT INTO website_revalidation_warmup (publication_id, work) VALUES (?, ?)";
const empty: InvalidationWork = { tags: [], paths: [], patterns: [], urls: [] };

beforeEach(async () => {
	jest.resetModules();
	db = jest.mocked(await import("@/lib/api-client"));
	queue = await import("@/lib/revalidate/queue");
	db.txExecute.mockResolvedValue({ insertId: 1 } as ResultSetHeader);
	db.lockedTransaction.mockImplementation(async (_name, transaction) =>
		transaction(connection),
	);
});

afterEach(() => jest.restoreAllMocks());

test("retries failed schema installation and shares one initialization", async () => {
	db.execute.mockRejectedValueOnce(
		new Error("database temporarily unavailable"),
	);
	await expect(queue.ensureRevalidationQueueSchema()).rejects.toThrow(
		"database temporarily unavailable",
	);

	const installation = queue.ensureRevalidationQueueSchema();
	expect(queue.ensureRevalidationQueueSchema()).toBe(installation);
	await installation;
	await queue.ensureRevalidationQueueSchema();
	expect(db.execute).toHaveBeenCalledTimes(4);
	expect(db.execute).toHaveBeenNthCalledWith(
		2,
		expect.stringContaining(
			"CREATE TABLE IF NOT EXISTS website_revalidation_queue",
		),
	);
	expect(db.execute).toHaveBeenNthCalledWith(
		4,
		expect.stringContaining(
			"CREATE TABLE IF NOT EXISTS website_revalidation_warmup",
		),
	);
	expect(db.execute).toHaveBeenNthCalledWith(
		3,
		expect.stringContaining(
			"CREATE TABLE IF NOT EXISTS website_revalidation_publication",
		),
	);
});

test("stores a work item and reports its queued kinds and lock state", async () => {
	const work = { ...empty, tags: ["article:21"], urls: ["/929/1/21"] };
	const kinds = ["article", "author", "article"];
	await queue.enqueueRevalidation(work, kinds);
	expect(db.execute).toHaveBeenLastCalledWith(
		"INSERT INTO website_revalidation_queue (work, kinds) VALUES (?, ?)",
		[JSON.stringify(work), JSON.stringify(kinds)],
	);
	const lastFailure = "2026-12-04T06:10:24.123456Z";
	db.query.mockResolvedValueOnce([
		{ running: 1, lastFailure, kinds: { article: 2, author: 1 } },
	]);
	expect(await queue.getRevalidationQueueStatus()).toEqual({
		pending: 3,
		running: true,
		lastFailure,
		kinds: { article: 2, author: 1 },
	});
	expect(db.query).toHaveBeenCalledWith(
		expect.stringContaining("JSON_TABLE(kinds"),
		[runLock],
	);

	db.query.mockResolvedValueOnce([
		{ running: 0, lastFailure: null, kinds: null },
	]);
	expect(await queue.getRevalidationQueueStatus()).toEqual({
		pending: 0,
		running: false,
		lastFailure: null,
		kinds: {},
	});
});

test("unions work across pages and publishes before deleting exactly the selected IDs", async () => {
	const pattern = { path: "/pedia/[slug]", type: "page" } as const;
	const article = {
		tags: ["shared", "article:21"],
		paths: ["/929/1/21"],
		patterns: [pattern],
		urls: ["/929/1/21"],
	};
	const author = {
		tags: ["shared", "author:5"],
		paths: ["/929/1/21", "/929/authors/sara"],
		patterns: [pattern, { ...pattern, type: "layout" as const }],
		urls: ["/929/1/21", "/929/authors/sara"],
	};
	const first = Array.from({ length: 200 }, (_, index) => ({
		id: String(9007199254740993n + BigInt(index * 2)),
		work: article,
	}));
	const second = [{ id: "9007199254741501", work: author }];
	db.txQuery.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
	const publishedTags = [
		"shared",
		"article:21",
		"author:5",
		"_N_T_/pedia/[slug]/page",
	];
	const apply = jest.fn(() => publishedTags);
	const union = {
		tags: ["shared", "article:21", "author:5"],
		paths: author.paths,
		patterns: author.patterns,
		urls: author.urls,
	};
	expect(await queue.runRevalidationQueue(apply)).toEqual(union);
	expect(db.lockedTransaction).toHaveBeenCalledWith(
		runLock,
		expect.any(Function),
	);
	expect(apply).toHaveBeenCalledTimes(1);
	expect(apply).toHaveBeenCalledWith(union);
	expect(db.txQuery).toHaveBeenCalledTimes(2);
	expect(db.txQuery).toHaveBeenLastCalledWith(
		connection,
		expect.stringContaining("id > CAST(? AS UNSIGNED)"),
		[first[199].id, null, null, 200],
	);
	expect(db.txExecute).toHaveBeenNthCalledWith(
		1,
		connection,
		"INSERT INTO website_revalidation_publication (tags) VALUES (?)",
		[JSON.stringify(publishedTags)],
	);
	expect(db.txExecute).toHaveBeenNthCalledWith(2, connection, insertWarmup, [
		"1",
		JSON.stringify({ ...union, tags: publishedTags }),
	]);
	expect(db.txExecute).toHaveBeenNthCalledWith(
		3,
		connection,
		expect.stringContaining(
			"DELETE FROM website_revalidation_queue WHERE id IN (",
		),
		first.map(({ id }) => id),
	);
	expect(db.txExecute).toHaveBeenNthCalledWith(
		4,
		connection,
		"DELETE FROM website_revalidation_queue WHERE id IN (?)",
		[second[0].id],
	);
});

test("retains work and records the failure when applying invalidation throws", async () => {
	const error = new Error("invalidation failed");
	const log = jest.spyOn(console, "error").mockImplementation(() => {});
	db.txQuery.mockResolvedValueOnce([
		{ id: "11", work: empty },
		{ id: "12", work: empty },
	]);
	expect(
		await queue.runRevalidationQueue(() => {
			throw error;
		}),
	).toBeNull();
	expect(log).toHaveBeenCalledWith(
		"Queued website revalidation failed:",
		error,
	);
	expect(db.txExecute).toHaveBeenCalledTimes(1);
	expect(db.txExecute).toHaveBeenCalledWith(
		connection,
		expect.stringContaining(
			"UPDATE website_revalidation_queue SET failed_at = UTC_TIMESTAMP(6) WHERE id IN (?, ?)",
		),
		["11", "12"],
	);
});

test("isolates rows in a failed batch and drains unaffected rows", async () => {
	const log = jest.spyOn(console, "error").mockImplementation(() => {});
	const poisoned = { ...empty, tags: ["poisoned"] };
	const unaffected = { ...empty, tags: ["unaffected"], urls: ["/929/1/21"] };
	db.txQuery.mockResolvedValueOnce([
		{ id: "11", work: poisoned },
		{ id: "12", work: unaffected },
	]);
	const apply = jest.fn((work: InvalidationWork) => {
		if (work.tags.includes("poisoned")) throw new Error("invalidation failed");
		return work.tags;
	});

	expect(await queue.runRevalidationQueue(apply)).toEqual(unaffected);
	expect(apply).toHaveBeenCalledTimes(3);
	expect(apply).toHaveBeenNthCalledWith(1, {
		...empty,
		tags: ["poisoned", "unaffected"],
		urls: ["/929/1/21"],
	});
	expect(apply).toHaveBeenNthCalledWith(2, poisoned);
	expect(apply).toHaveBeenNthCalledWith(3, unaffected);
	expect(log).toHaveBeenCalledWith(
		"Queued website revalidation failed:",
		expect.any(Error),
	);
	expect(db.txExecute).toHaveBeenNthCalledWith(
		1,
		connection,
		"INSERT INTO website_revalidation_publication (tags) VALUES (?)",
		[JSON.stringify(["unaffected"])],
	);
	expect(db.txExecute).toHaveBeenNthCalledWith(2, connection, insertWarmup, [
		"1",
		JSON.stringify(unaffected),
	]);
	expect(db.txExecute).toHaveBeenNthCalledWith(
		3,
		connection,
		"DELETE FROM website_revalidation_queue WHERE id IN (?)",
		["12"],
	);
	expect(db.txExecute).toHaveBeenNthCalledWith(
		4,
		connection,
		expect.stringContaining(
			"UPDATE website_revalidation_queue SET failed_at = UTC_TIMESTAMP(6) WHERE id IN (?)",
		),
		["11"],
	);
});

test("drains fresh rows before retrying a row that already failed", async () => {
	jest.spyOn(console, "error").mockImplementation(() => {});
	const poisoned = { ...empty, tags: ["poisoned"] };
	const fresh = { ...empty, tags: ["fresh"], urls: ["/929/1/22"] };
	db.txQuery.mockResolvedValueOnce([
		{ id: "11", work: poisoned, failed: 1 },
		{ id: "12", work: fresh, failed: 0 },
	]);
	const apply = jest.fn((work: InvalidationWork) => {
		if (work.tags.includes("poisoned")) throw new Error("invalidation failed");
		return work.tags;
	});

	expect(await queue.runRevalidationQueue(apply)).toEqual(fresh);
	expect(apply).toHaveBeenCalledTimes(2);
	expect(apply).toHaveBeenNthCalledWith(1, fresh);
	expect(apply).toHaveBeenNthCalledWith(2, poisoned);
	expect(db.txExecute).toHaveBeenNthCalledWith(2, connection, insertWarmup, [
		"1",
		JSON.stringify(fresh),
	]);
	expect(db.txExecute).toHaveBeenNthCalledWith(
		3,
		connection,
		"DELETE FROM website_revalidation_queue WHERE id IN (?)",
		["12"],
	);
	expect(db.txExecute).toHaveBeenNthCalledWith(
		4,
		connection,
		expect.stringContaining(
			"UPDATE website_revalidation_queue SET failed_at = UTC_TIMESTAMP(6) WHERE id IN (?)",
		),
		["11"],
	);
});

test("retries a failed row and deletes it when recovery succeeds", async () => {
	const recovered = { ...empty, tags: ["recovered"], urls: ["/929/1/23"] };
	db.txQuery.mockResolvedValueOnce([{ id: "11", work: recovered, failed: 1 }]);
	const apply = jest.fn(() => ["recovered"]);

	expect(await queue.runRevalidationQueue(apply)).toEqual(recovered);
	expect(apply).toHaveBeenCalledTimes(1);
	expect(apply).toHaveBeenCalledWith(recovered);
	expect(db.txQuery).toHaveBeenCalledWith(
		connection,
		expect.stringContaining("failed_at IS NOT NULL AS failed"),
		["0", null, null, 200],
	);
	expect(db.txExecute).toHaveBeenCalledTimes(3);
	expect(db.txExecute).toHaveBeenNthCalledWith(
		1,
		connection,
		"INSERT INTO website_revalidation_publication (tags) VALUES (?)",
		[JSON.stringify(["recovered"])],
	);
	expect(db.txExecute).toHaveBeenNthCalledWith(2, connection, insertWarmup, [
		"1",
		JSON.stringify(recovered),
	]);
	expect(db.txExecute).toHaveBeenNthCalledWith(
		3,
		connection,
		"DELETE FROM website_revalidation_queue WHERE id IN (?)",
		["11"],
	);
});

test("leaves an empty queue untouched and drains URL-only work without publishing tags", async () => {
	const apply = jest.fn(() => []);
	db.txQuery.mockResolvedValueOnce([]);
	expect(await queue.runRevalidationQueue(apply)).toBeNull();
	expect(apply).not.toHaveBeenCalled();
	expect(db.txExecute).not.toHaveBeenCalled();

	const work = { ...empty, urls: ["/929/1/21"] };
	await queue.publishRevalidation([], false, work);
	expect(db.txExecute).not.toHaveBeenCalled();

	db.txQuery.mockResolvedValueOnce([{ id: "11", work }]);
	expect(await queue.runRevalidationQueue(apply)).toEqual(work);
	expect(db.txExecute).toHaveBeenCalledTimes(1);
	expect(db.txExecute).toHaveBeenCalledWith(
		connection,
		"DELETE FROM website_revalidation_queue WHERE id IN (?)",
		["11"],
	);
});

test.each<{ scope: string; work: InvalidationWork }>([
	{ scope: "literal path", work: { ...empty, paths: ["/929/1/21"] } },
	{
		scope: "route pattern",
		work: { ...empty, patterns: [{ path: "/pedia/[slug]", type: "page" }] },
	},
])(
	"persists a $scope warm plan without effective tags for immediate and queued work",
	async ({ work }) => {
		await queue.publishRevalidation([], false, work);
		expect(db.txExecute).toHaveBeenCalledTimes(2);
		expect(db.txExecute).toHaveBeenNthCalledWith(
			1,
			connection,
			"INSERT INTO website_revalidation_publication (tags) VALUES (?)",
			["[]"],
		);
		expect(db.txExecute).toHaveBeenNthCalledWith(2, connection, insertWarmup, [
			"1",
			JSON.stringify(work),
		]);

		db.txExecute.mockClear();
		db.txQuery.mockResolvedValueOnce([{ id: "11", work }]);
		await expect(queue.runRevalidationQueue(() => [])).resolves.toEqual(work);
		expect(db.txExecute).toHaveBeenCalledTimes(3);
		expect(db.txExecute).toHaveBeenNthCalledWith(2, connection, insertWarmup, [
			"1",
			JSON.stringify(work),
		]);
		expect(db.txExecute).toHaveBeenNthCalledWith(
			3,
			connection,
			"DELETE FROM website_revalidation_queue WHERE id IN (?)",
			["11"],
		);
	},
);

test("records immediate invalidations in the publication ledger when tags exist", async () => {
	await queue.publishRevalidation([]);
	expect(db.txExecute).not.toHaveBeenCalled();

	await queue.publishRevalidation(["active-dedications"]);
	expect(db.txExecute).toHaveBeenCalledTimes(1);
	expect(db.lockedTransaction).toHaveBeenCalledWith(
		runLock,
		expect.any(Function),
	);
	expect(db.txExecute).toHaveBeenCalledWith(
		connection,
		"INSERT INTO website_revalidation_publication (tags) VALUES (?)",
		['["active-dedications"]'],
	);
});

test("logs a persisted immediate edit only after commit and omits rolled-back publications", async () => {
	jest.replaceProperty(process.env, "NODE_ENV", "production");
	const log = jest.spyOn(console, "log").mockImplementation(() => {});
	db.lockedTransaction.mockImplementationOnce(async (_name, transaction) => {
		const result = await transaction(connection);
		expect(log).not.toHaveBeenCalled();
		return result;
	});
	await queue.publishRevalidation(["article:12", "article:12"], true);
	expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
		event: "website.isr.v1",
		type: "invalidation",
		mode: "immediate",
		queueEligible: true,
		publicationId: "1",
		tagCount: 1,
	});

	log.mockClear();
	db.lockedTransaction.mockImplementationOnce(async (_name, transaction) => {
		await transaction(connection);
		throw new Error("commit failed");
	});
	await expect(queue.publishRevalidation(["article:12"], true)).rejects.toThrow(
		"commit failed",
	);
	expect(log).not.toHaveBeenCalled();
});

test("persists an immediate warm plan before logging and omits telemetry when plan insertion fails", async () => {
	jest.replaceProperty(process.env, "NODE_ENV", "production");
	const log = jest.spyOn(console, "log").mockImplementation(() => {});
	const work = {
		...empty,
		tags: ["article:12"],
		paths: ["/929/1/12"],
		urls: ["/929/1/12"],
	};
	const tags = [...work.tags, "_N_T_/929/1/12"];
	db.txExecute.mockResolvedValueOnce({ insertId: 42 } as ResultSetHeader);
	db.lockedTransaction.mockImplementationOnce(async (_name, transaction) => {
		const result = await transaction(connection);
		expect(log).not.toHaveBeenCalled();
		return result;
	});

	await queue.publishRevalidation(tags, true, work, 2);
	expect(db.txExecute).toHaveBeenNthCalledWith(
		1,
		connection,
		"INSERT INTO website_revalidation_publication (tags) VALUES (?)",
		[JSON.stringify(tags)],
	);
	expect(db.txExecute).toHaveBeenNthCalledWith(2, connection, insertWarmup, [
		"42",
		JSON.stringify({ ...work, tags }),
	]);
	expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
		event: "website.isr.v2",
		type: "invalidation",
		publicationId: "42",
		mode: "immediate",
		queueEligible: true,
		strategy: "eager",
		sourceEditCount: 2,
		tagCount: 2,
	});

	log.mockClear();
	db.txExecute
		.mockResolvedValueOnce({ insertId: 43 } as ResultSetHeader)
		.mockRejectedValueOnce(new Error("warm plan insertion failed"));
	await expect(queue.publishRevalidation(tags, true, work, 2)).rejects.toThrow(
		"warm plan insertion failed",
	);
	expect(db.txExecute).toHaveBeenNthCalledWith(4, connection, insertWarmup, [
		"43",
		JSON.stringify({ ...work, tags }),
	]);
	expect(log).not.toHaveBeenCalled();
});

test("identifies a queued publication separately from immediate edits", async () => {
	jest.replaceProperty(process.env, "NODE_ENV", "production");
	const log = jest.spyOn(console, "log").mockImplementation(() => {});
	const work = { ...empty, tags: ["article:12"] };
	db.txQuery.mockResolvedValueOnce([{ id: "11", work }]);
	await expect(queue.runRevalidationQueue(() => work.tags)).resolves.toEqual(
		work,
	);
	expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
		event: "website.isr.v2",
		type: "invalidation",
		mode: "queued",
		queueEligible: true,
		strategy: "eager",
		sourceEditCount: 1,
		publicationId: "1",
		tagCount: 1,
	});
});

test("acknowledges exact queue rows older than the checkpoint and retains newer publications", async () => {
	const checkpoint = "2026-12-04 06:10:24.123456";
	const work = { ...empty, urls: ["/pedia/שרה"] };
	db.txQuery.mockResolvedValueOnce([
		{ id: "7", work },
		{ id: "11", work },
	]);

	expect(await queue.acknowledgeRevalidationThrough(checkpoint)).toEqual(
		work.urls,
	);
	expect(db.txQuery).toHaveBeenCalledWith(
		connection,
		expect.stringContaining("enqueued_at < ?"),
		["0", checkpoint, checkpoint, 200],
	);
	expect(db.txExecute).toHaveBeenCalledTimes(2);
	expect(db.txExecute).toHaveBeenNthCalledWith(
		1,
		connection,
		"DELETE FROM website_revalidation_queue WHERE id IN (?, ?)",
		["7", "11"],
	);
	expect(db.txExecute).toHaveBeenNthCalledWith(
		2,
		connection,
		"DELETE FROM website_revalidation_publication WHERE published_at < ?",
		[checkpoint],
	);
});

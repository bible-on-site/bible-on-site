/** @jest-environment node */

import { query } from "@/lib/api-client";
import { registerCachePublications } from "@/lib/revalidate/cache-publications";

jest.mock("@/lib/api-client", () => ({ query: jest.fn() }));

type Refresh = (
	apply: (tags: string[], at: number, id: string) => void,
	strict?: boolean,
) => Promise<void> | undefined;
const runtime = globalThis as typeof globalThis & {
	bibleOnSiteRefreshCachePublications?: Refresh;
};
const mockQuery = jest.mocked(query);
const checkpoint = "2026-12-04T06:12:00.123456Z";
const sqlCheckpoint = "2026-12-04 06:12:00.123456";

function register() {
	registerCachePublications(checkpoint);
	const refresh = runtime.bibleOnSiteRefreshCachePublications;
	if (!refresh) throw new Error("Missing ISR publication reader");
	return refresh;
}

beforeEach(() => {
	jest.useFakeTimers();
	mockQuery.mockReset();
});

afterEach(() => {
	delete runtime.bibleOnSiteRefreshCachePublications;
	jest.restoreAllMocks();
	jest.useRealTimers();
});

test("uses the exact snapshot boundary, coalesces reads, and keeps the bigint cursor", async () => {
	const id = "9007199254740993";
	mockQuery
		.mockResolvedValueOnce([{ id, tags: ["articles"], publishedAt: "1001" }])
		.mockResolvedValueOnce([]);
	const refresh = register();
	expect(register()).toBe(refresh);

	const apply = jest.fn();
	const first = refresh(apply);
	expect(refresh(apply)).toBe(first);
	await first;
	expect(mockQuery).toHaveBeenCalledTimes(1);
	expect(mockQuery).toHaveBeenCalledWith(
		expect.stringContaining("published_at >= ?"),
		["0", sqlCheckpoint, 200],
	);
	expect(apply).toHaveBeenCalledWith(["articles"], 1001, id);

	expect(refresh(apply)).toBeUndefined();
	jest.advanceTimersByTime(10_000);
	await refresh(apply);
	expect(mockQuery).toHaveBeenLastCalledWith(expect.any(String), [
		id,
		sqlCheckpoint,
		200,
	]);
});

test("continues through full pages without retaining or replaying them", async () => {
	const page = Array.from({ length: 200 }, (_, index) => ({
		id: String(index + 1),
		tags: ["articles"],
		publishedAt: 1000 + index,
	}));
	mockQuery
		.mockResolvedValueOnce(page)
		.mockResolvedValueOnce([{ ...page[0], id: "201" }]);
	const apply = jest.fn();
	await register()(apply);
	expect(mockQuery).toHaveBeenLastCalledWith(expect.any(String), [
		"200",
		sqlCheckpoint,
		200,
	]);
	expect(apply).toHaveBeenCalledTimes(201);
});

test("serves through a failed database read and polls again on the next interval", async () => {
	const error = new Error("Database disconnected");
	const log = jest.spyOn(console, "error").mockImplementation(() => {});
	mockQuery.mockRejectedValueOnce(error).mockResolvedValueOnce([]);
	const refresh = register();
	await expect(refresh(jest.fn())).resolves.toBeUndefined();
	expect(log).toHaveBeenCalledWith(
		"Could not restore website ISR publications",
		error,
	);
	jest.advanceTimersByTime(10_000);
	await refresh(jest.fn());
	expect(mockQuery).toHaveBeenCalledTimes(2);
	expect(mockQuery).toHaveBeenLastCalledWith(expect.any(String), [
		"0",
		sqlCheckpoint,
		200,
	]);
});

test("treats a new database with no queue table as having no publications", async () => {
	const log = jest.spyOn(console, "error").mockImplementation(() => {});
	mockQuery.mockRejectedValueOnce({ code: "ER_NO_SUCH_TABLE" });
	await expect(register()(jest.fn())).resolves.toBeUndefined();
	expect(log).not.toHaveBeenCalled();
});

test("bounds waiting on a slow database while the shared refresh finishes", async () => {
	let completeRead: (rows: unknown[]) => void = () => {};
	mockQuery.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				completeRead = (rows) => resolve(rows);
			}),
	);
	const apply = jest.fn();
	const refresh = register();
	const pending = refresh(apply);
	jest.advanceTimersByTime(500);
	await expect(pending).resolves.toBeUndefined();
	expect(refresh(apply)).toBe(pending);
	expect(mockQuery).toHaveBeenCalledTimes(1);

	completeRead([{ id: "1", tags: ["articles"], publishedAt: 1 }]);
	await Promise.resolve();
	expect(apply).toHaveBeenCalledWith(["articles"], 1, "1");
});

test("strict lookups share only a read that begins after they arrive", async () => {
	let completeRead: (rows: unknown[]) => void = () => {};
	mockQuery
		.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					completeRead = resolve;
				}),
		)
		.mockResolvedValueOnce([{ id: "2", tags: ["articles"], publishedAt: 2 }]);
	const apply = jest.fn();
	const refresh = register();
	const first = refresh(apply, true);
	const sameBatch = refresh(apply, true);
	await jest.advanceTimersByTimeAsync(1);
	expect(mockQuery).toHaveBeenCalledTimes(1);

	const later = refresh(apply, true);
	await jest.advanceTimersByTimeAsync(1);
	expect(mockQuery).toHaveBeenCalledTimes(1);
	completeRead([{ id: "1", tags: ["articles"], publishedAt: 1 }]);
	await Promise.all([first, sameBatch, later]);
	expect(mockQuery).toHaveBeenCalledTimes(2);
	expect(mockQuery).toHaveBeenLastCalledWith(expect.any(String), [
		"1",
		sqlCheckpoint,
		200,
	]);
	expect(apply.mock.calls).toEqual([
		[["articles"], 1, "1"],
		[["articles"], 2, "2"],
	]);
});

test("strict lookups fail on errors and timeouts and can recover", async () => {
	const error = new Error("Database disconnected");
	let completeRead: (rows: unknown[]) => void = () => {};
	mockQuery
		.mockRejectedValueOnce(error)
		.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					completeRead = resolve;
				}),
		)
		.mockResolvedValueOnce([]);
	const apply = jest.fn();
	const refresh = register();
	const failure = expect(refresh(apply, true)).rejects.toThrow(error);
	await jest.advanceTimersByTimeAsync(1);
	await failure;

	const timeout = expect(refresh(apply, true)).rejects.toThrow(
		"Timed out reading website ISR publications",
	);
	await jest.advanceTimersByTimeAsync(500);
	await timeout;
	completeRead([]);

	const recovered = expect(refresh(apply, true)).resolves.toBeUndefined();
	await jest.advanceTimersByTimeAsync(1);
	await recovered;
	expect(mockQuery).toHaveBeenCalledTimes(3);
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Contribution } from "~/lib/tanahpedia/contributions";
import { contributionAffectedness } from "~/server/tanahpedia/contribution-affectedness.server";

const mocks = vi.hoisted(() => ({
	execute: vi.fn(),
	query: vi.fn(),
	txQuery: vi.fn(),
	one: vi.fn(),
	txExecute: vi.fn(),
	productionRuntime: vi.fn(),
	conn: { transaction: "test" },
}));
vi.mock("~/server/db", () => ({
	execute: mocks.execute,
	query: mocks.query,
	txQuery: mocks.txQuery,
	txQueryOne: mocks.one,
	txExecute: mocks.txExecute,
	transaction: (fn: (conn: unknown) => unknown) => fn(mocks.conn),
}));
vi.mock("~/server/environment.server", () => ({
	productionRuntime: mocks.productionRuntime,
}));
let store: typeof import("~/server/tanahpedia/contribution-store.server");
const item = {
	id: "id",
	number: 3,
	kind: "issue",
	state: "open",
	title: "Title",
	version: 1,
	issueId: null,
	updatedAt: "old",
} as Contribution;
const row = {
	id: "id",
	number: "3",
	kind: "issue",
	state: "open",
	title: "Title",
	version: 1,
	data: JSON.stringify(item),
};
type GenerationJob = NonNullable<Contribution["generation"]>;
const generationJob = (
	overrides: Partial<GenerationJob> = {},
): GenerationJob => ({
	id: "job",
	status: "queued",
	requestedAt: "",
	requestedBy: "",
	attempts: 0,
	apiVersion: 1,
	worker: null,
	model: null,
	leaseHash: null,
	leaseExpiresAt: null,
	claimedVersion: null,
	contextHash: null,
	outputHash: null,
	prIds: [],
	error: null,
	...overrides,
});
const queuedPr = (
	assignee: Contribution["assignee"],
	generation: GenerationJob,
): Contribution => ({
	...item,
	kind: "pr",
	state: "open",
	evidence: [],
	changes: [],
	events: [],
	assignee,
	generation,
});

describe("durable contribution storage", () => {
	beforeEach(async () => {
		vi.resetModules();
		for (const mock of [mocks.execute, mocks.query, mocks.one, mocks.txExecute])
			mock.mockReset();
		mocks.execute.mockResolvedValue({});
		mocks.query.mockResolvedValue([]);
		mocks.txQuery.mockReset().mockResolvedValue([]);
		mocks.txExecute.mockResolvedValue({ affectedRows: 1 });
		mocks.productionRuntime.mockReset().mockReturnValue(false);
		store = await import("~/server/tanahpedia/contribution-store.server");
	});
	it("ensures the additive schema once per process even for concurrent callers", async () => {
		await Promise.all([
			store.ensureContributionSchema(),
			store.ensureContributionSchema(),
		]);
		expect(mocks.execute).toHaveBeenCalledTimes(10);
		expect(mocks.execute.mock.calls.map(([sql]) => sql)).toEqual([
			store.CONTRIBUTION_SCHEMA,
			store.CONTRIBUTION_ISSUE_LINK_SCHEMA,
			store.CONTRIBUTION_AGENT_SCHEMA,
			store.CONTRIBUTION_AGENT_BUNDLE_SCHEMA,
			store.ARTICLE_LINK_IMPORT_SCHEMA,
			store.ARTICLE_LINK_IMPORT_LOCK_SCHEMA,
			expect.stringContaining(
				"CREATE TABLE IF NOT EXISTS tanahpedia_contribution_subject_index",
			),
			expect.stringContaining(
				"CREATE TABLE IF NOT EXISTS tanahpedia_contribution_subject_lock",
			),
			store.CONTRIBUTION_GENERATION_QUEUE_SCHEMA,
			store.CONTRIBUTION_AFFECTED_INDEX_SCHEMA,
		]);
		expect(store.CONTRIBUTION_SCHEMA).not.toContain("DROP");
	});
	it("retries schema initialization after an actual failure", async () => {
		mocks.execute.mockRejectedValueOnce(new Error("DB unavailable"));
		await expect(store.ensureContributionSchema()).rejects.toThrow(
			"unavailable",
		);
		await store.ensureContributionSchema();
		expect(mocks.execute).toHaveBeenCalledTimes(11);
	});
	it("holds production queue operations until the cutover finishes", async () => {
		mocks.productionRuntime.mockReturnValue(true);
		let active = false;
		mocks.query.mockImplementation(async (sql: string) =>
			sql.includes("SELECT 1 AS active") && active ? [{ active: 1 }] : [],
		);
		const work = vi.fn().mockResolvedValue("ready");
		await expect(store.withContributions(work)).rejects.toBeInstanceOf(
			store.ContributionQueueActivationPending,
		);
		expect(work).not.toHaveBeenCalled();

		await expect(store.activateContributionQueue()).resolves.toEqual({
			active: true,
		});
		expect(mocks.query.mock.calls.map(([sql]) => sql)).toEqual([
			expect.stringContaining("SELECT 1 AS active"),
			expect.stringContaining("s.source_version <> c.version"),
		]);
		expect(mocks.txExecute).toHaveBeenCalledExactlyOnceWith(
			mocks.conn,
			expect.stringContaining("queue-v2"),
		);
		expect(mocks.txQuery).toHaveBeenCalledExactlyOnceWith(
			mocks.conn,
			expect.stringContaining("ORDER BY number LIMIT 50 FOR UPDATE"),
			[0],
		);
		active = true;
		await expect(store.withContributions(work)).resolves.toBe("ready");

		const queryCount = mocks.query.mock.calls.length;
		await store.ensureContributionSchema();
		expect(mocks.query).toHaveBeenCalledTimes(queryCount);
	});

	it("skips rebuilding live job and affected rows when another activation won", async () => {
		mocks.productionRuntime.mockReturnValue(true);
		mocks.txExecute.mockResolvedValueOnce({ affectedRows: 0 });
		await expect(store.activateContributionQueue()).resolves.toEqual({
			active: true,
		});
		expect(mocks.txQuery).not.toHaveBeenCalled();
		expect(mocks.txExecute).toHaveBeenCalledExactlyOnceWith(
			mocks.conn,
			expect.stringContaining(
				"INSERT IGNORE INTO tanahpedia_contribution_subject_lock",
			),
		);
	});

	it("does not mark an incomplete projection active", async () => {
		mocks.productionRuntime.mockReturnValue(true);
		mocks.query.mockRejectedValueOnce(new Error("reconciliation failed"));
		await expect(store.activateContributionQueue()).rejects.toThrow(
			"reconciliation failed",
		);
		expect(mocks.execute).toHaveBeenCalledTimes(10);
		await expect(store.ensureContributionSchema()).rejects.toBeInstanceOf(
			store.ContributionQueueActivationPending,
		);
		await expect(store.activateContributionQueue()).resolves.toEqual({
			active: true,
		});
	});
	it("reads JSON stored as a string and uses authoritative scalar columns", async () => {
		mocks.one.mockResolvedValue(row);
		expect(
			await store.readContribution(mocks.conn as never, "id"),
		).toMatchObject({ number: 3, version: 1, title: "Title" });
		expect(mocks.one.mock.calls[0][1]).not.toContain("FOR UPDATE");
	});
	it("locks a requested contribution and decodes native JSON objects", async () => {
		mocks.one.mockResolvedValue({ ...row, data: { ...item, title: "forged" } });
		expect(
			await store.readContribution(mocks.conn as never, "id", true),
		).toMatchObject({ title: "Title" });
		expect(mocks.one.mock.calls[0][1]).toContain("FOR UPDATE");
	});
	it("reports a missing item", async () => {
		mocks.one.mockResolvedValue(null);
		await expect(
			store.readContribution(mocks.conn as never, "missing"),
		).rejects.toThrow("not found");
	});
	it("inserts serialized history and reads the generated discussion number", async () => {
		mocks.one.mockResolvedValue(row);
		await expect(
			store.insertContribution(mocks.conn as never, item),
		).resolves.toMatchObject({ number: 3 });
		expect(mocks.txExecute.mock.calls[0][2]).toEqual([
			"id",
			"issue",
			"open",
			"Title",
			null,
			1,
			JSON.stringify(item),
		]);
	});
	it("increments the version with a compare-and-set update", async () => {
		mocks.txExecute.mockResolvedValue({ affectedRows: 1 });
		const saved = await store.saveContribution(mocks.conn as never, {
			...item,
		});
		expect(saved.version).toBe(2);
		expect(saved.updatedAt).not.toBe("old");
		expect(mocks.txExecute.mock.calls[0][2].slice(-2)).toEqual(["id", 1]);
	});
	it("rejects a lost compare-and-set update", async () => {
		mocks.txExecute.mockResolvedValue({ affectedRows: 0 });
		await expect(
			store.saveContribution(mocks.conn as never, { ...item }),
		).rejects.toThrow("Reload");
	});
	it("indexes issue links with a bound, repeatable relationship write", async () => {
		await store.indexContributionIssueLink(mocks.conn as never, "pr", "issue");
		expect(mocks.txExecute).toHaveBeenCalledExactlyOnceWith(
			mocks.conn,
			expect.stringContaining("ON DUPLICATE KEY UPDATE pr_id = pr_id"),
			["pr", "issue"],
		);
	});

	it("lists newest discussions after schema initialization", async () => {
		mocks.query
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ open: 2, closed: 0, all: 2 }])
			.mockResolvedValueOnce([{ issues: 2, prs: 0 }])
			.mockResolvedValueOnce([row, { ...row, id: "other", data: { ...item } }]);
		expect((await store.listContributions()).items).toHaveLength(2);
		expect(mocks.query.mock.calls[3][0]).toContain("ORDER BY number DESC");
	});
	it("runs a contribution operation inside a dedicated transaction", async () => {
		const work = vi.fn().mockResolvedValue("result");
		expect(await store.withContributions(work)).toBe("result");
		expect(work).toHaveBeenCalledWith(mocks.conn);
	});
	it("projects article collisions in the article namespace and other collisions by raw subject id", () => {
		const collision = (kind: "article" | "entity") =>
			({
				...item,
				changes: [],
				domainConflict: "conflict",
				subjectConflict: {
					subject: { kind, id: "42" },
					contributionNumber: 7,
				},
			}) as Contribution;

		expect(contributionAffectedness(collision("article")).references).toEqual(
			new Set(["article:42"]),
		);
		expect(contributionAffectedness(collision("entity")).references).toEqual(
			new Set(["42"]),
		);
	});

	it("queues only supported generation providers and resolves agent identity precedence", async () => {
		await store.syncContributionGenerationQueue(
			mocks.conn as never,
			queuedPr({ kind: "aws_llm", agentId: "assignee-agent" }, generationJob()),
		);
		await store.syncContributionGenerationQueue(
			mocks.conn as never,
			queuedPr({ kind: "human", id: "human", name: "עורך" }, generationJob()),
		);
		await store.syncContributionGenerationQueue(
			mocks.conn as never,
			queuedPr(
				{ kind: "unassigned" },
				generationJob({ provider: "local_llm" }),
			),
		);
		const legacyGeneration = generationJob({
			provider: "aws_llm",
			agentId: "job-agent",
		});
		delete (legacyGeneration as Partial<GenerationJob>).apiVersion;
		await store.syncContributionGenerationQueue(
			mocks.conn as never,
			queuedPr(
				{ kind: "aws_llm", agentId: "assignee-agent" },
				legacyGeneration,
			),
		);

		const inserts = mocks.txExecute.mock.calls.filter(([, sql]) =>
			String(sql).includes(
				"INSERT INTO tanahpedia_contribution_generation_queue",
			),
		);
		expect(
			inserts.map(([, , params]) => [params[3], params[10], params[9]]),
		).toEqual([
			["aws_llm", "assignee-agent", 1],
			["local_llm", null, 1],
			["aws_llm", "job-agent", null],
		]);
		expect(
			mocks.txExecute.mock.calls.filter(([, sql]) =>
				String(sql).includes(
					"DELETE FROM tanahpedia_contribution_generation_queue",
				),
			),
		).toHaveLength(4);
	});

	it("rebuilds generation and affected projections row by row", async () => {
		const projected = {
			...item,
			kind: "pr",
			state: "open",
			evidence: [],
			changes: [],
			events: [],
			assignee: { kind: "local_llm", agentId: "agent" },
			generation: {
				id: "job",
				status: "queued",
				requestedAt: "",
				requestedBy: "",
				attempts: 0,
				apiVersion: 1,
				worker: null,
				model: null,
				leaseHash: null,
				leaseExpiresAt: null,
				claimedVersion: null,
				contextHash: null,
				outputHash: null,
				prIds: [],
				error: null,
				provider: "local_llm",
				task: "pr_resolution",
			},
		} as Contribution;
		mocks.txQuery
			.mockResolvedValueOnce([{ ...row, kind: "pr", data: projected }])
			.mockResolvedValueOnce([{ ...row, number: "9" }]);
		await store.activateContributionQueue();
		expect(mocks.txQuery.mock.calls.map(([, , params]) => params)).toEqual([
			[0],
			[3],
			[9],
		]);
		const statements = mocks.txExecute.mock.calls.map(([, sql]) => String(sql));
		expect(
			statements.filter((sql) =>
				sql.includes("DELETE FROM tanahpedia_contribution_generation_queue"),
			),
		).toHaveLength(2);
		expect(
			statements.some((sql) =>
				sql.includes("INSERT INTO tanahpedia_contribution_generation_queue"),
			),
		).toBe(true);
		expect(
			statements.some((sql) =>
				sql.includes("INSERT INTO tanahpedia_contribution_affected_index"),
			),
		).toBe(true);
	});
	it("applies bound filters before the page limit and keeps counts independent of the cursor", async () => {
		mocks.query
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ open: "501", closed: "3", all: "504" }])
			.mockResolvedValueOnce([{ issues: "600", prs: "20" }])
			.mockResolvedValueOnce(
				Array.from({ length: 101 }, (_, index) => ({
					...row,
					number: String(500 + index),
				})),
			);
		const page = await store.listContributions({
			kind: "issue",
			state: "closed",
			assignee: "local_llm",
			q: "literal_%'",
			before: 700,
			relatedTo: "00000000-0000-4000-8000-000000000001",
		});
		expect(page.items).toHaveLength(100);
		expect(page.items.map(({ number }) => number)).toEqual(
			Array.from({ length: 100 }, (_, index) => 600 - index),
		);
		expect(page.nextCursor).toBe(501);
		expect(page.counts).toEqual({
			issues: 600,
			prs: 20,
			open: 501,
			closed: 3,
			all: 504,
		});
		expect(mocks.query.mock.calls[3][0]).toContain("state <> 'open'");
		expect(mocks.query.mock.calls[3][0]).toContain("number < ?");
		expect(mocks.query.mock.calls[3][0]).toMatch(
			/SELECT number FROM tanahpedia_contribution[\s\S]*ORDER BY number DESC LIMIT 101\s*\) AS page\s+JOIN/,
		);
		expect(mocks.query.mock.calls[1][0]).not.toContain("literal_%'");
		expect(mocks.query.mock.calls[1][1]).toContain("literal_%'");
		expect(mocks.query.mock.calls[2][0]).not.toContain("number < ?");
		expect(mocks.query.mock.calls[3][0]).toContain("JSON_EXTRACT(data");
		expect(mocks.query.mock.calls[0][0]).not.toContain("AS body");
		expect(mocks.query.mock.calls[3][0]).toContain("AS body");
	});
});

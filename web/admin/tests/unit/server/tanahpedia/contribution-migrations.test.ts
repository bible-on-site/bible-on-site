import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	CONTRIBUTION_API_VERSION,
	migrationBlocked,
	validateApiSequence,
} from "~/lib/tanahpedia/contribution-api";
import {
	assertMergeAllowed,
	type Contribution,
	type ReviewedChange,
	reviewStatus,
} from "~/lib/tanahpedia/contributions";
import { drainAdminBackgroundWork } from "~/server/admin-shutdown.server";
import { importLegacyArticleLinkProposals } from "~/server/tanahpedia/contribution-article-import.server";

vi.mock("~/server/tanahpedia/contribution-rebase-runtime.server", () => ({
	ensureContributionRebasesStarted: vi.fn(),
}));
vi.mock("~/server/tanahpedia/contribution-agent-registry.server", () => ({
	refreshRegisteredContributionAgents: vi
		.fn()
		.mockResolvedValue({ updated: 0 }),
}));
vi.mock("~/server/tanahpedia/contribution-agent-runtime.server", () => ({
	reconcileContributionAgentAssignments: vi
		.fn()
		.mockResolvedValue({ queued: 0 }),
	ensureContributionAgentRuntimeStarted: vi.fn(),
}));

vi.mock("~/server/tanahpedia/contribution-article-import.server", () => ({
	importLegacyArticleLinkProposals: vi
		.fn()
		.mockResolvedValue({ articles: 0, prIds: [] }),
}));

const mocks = vi.hoisted(() => ({
	query: vi.fn(),
	activationPending: class extends Error {},
	ensure: vi.fn(),
	read: vi.fn(),
	save: vi.fn(),
	refreshDeferred: vi.fn(),
}));
vi.mock("~/server/db", () => ({ query: mocks.query }));
vi.mock("~/server/tanahpedia/contribution-rebases.server", () => ({
	refreshDeferredContributionBase: mocks.refreshDeferred,
}));
vi.mock("~/server/tanahpedia/contribution-store.server", () => ({
	ContributionQueueActivationPending: mocks.activationPending,
	ensureContributionSchema: mocks.ensure,
	readContribution: mocks.read,
	saveContribution: mocks.save,
	withContributions: async (fn: (conn: object) => Promise<unknown>) => fn({}),
}));

import {
	ensureContributionMigrationsStarted,
	migrateContributionSequence,
	migrateOpenContributionPrs,
	readCurrentContribution,
} from "~/server/tanahpedia/contribution-migrations.server";

const id = "00000000-0000-4000-8000-000000000001";
const author = {
	id: "alice",
	name: "Alice",
	kind: "human" as const,
	isDoradsoft: false,
};
const owner = { ...author, id: "owner", name: "doradsoft", isDoradsoft: true };
const changes: ReviewedChange[] = [
	{
		kind: "metadata",
		targetId: id,
		before: { displayName: "old" },
		after: { displayName: "new" },
		labels: {},
		personNames: [],
	},
];
function pr(): Contribution {
	return {
		id,
		number: 1,
		kind: "pr",
		apiVersion: CONTRIBUTION_API_VERSION,
		state: "open",
		title: "Test",
		description: "Test",
		author,
		assignee: { kind: "unassigned" },
		evidence: [{ citation: "בראשית א א", quote: "", url: null, note: "" }],
		changes: structuredClone(changes),
		issueId: null,
		revision: 4,
		version: 7,
		events: [
			{
				id: "review",
				kind: "approved",
				actor: owner,
				body: "approved",
				at: "2026-11-14T00:00:00.000Z",
				revision: 4,
			},
		],
		createdAt: "2026-11-14T00:00:00.000Z",
		updatedAt: "2026-11-14T00:00:00.000Z",
		closeIssue: false,
		provenance: null,
	};
}
beforeEach(() => vi.clearAllMocks());
describe("pending PR API migration", () => {
	it.each([3, CONTRIBUTION_API_VERSION])(
		"reconciles separately deferred content after making API %s current",
		async (version) => {
			const item = pr();
			item.apiVersion = version;
			item.deferredContentMerge = { id: "merged-content", number: 2 };
			mocks.read.mockResolvedValue(item);
			mocks.refreshDeferred.mockImplementationOnce(async (_conn, value) => {
				expect(value.apiVersion).toBe(CONTRIBUTION_API_VERSION);
				delete value.deferredContentMerge;
			});
			await readCurrentContribution({} as never, id);
			expect(mocks.refreshDeferred).toHaveBeenCalledWith({}, item);
			expect(item.deferredContentMerge).toBeUndefined();
		},
	);
	it("upgrades a late legacy PR on read, retaining approval and making repeated reads idempotent", async () => {
		const item = pr();
		item.apiVersion = 3;
		const original = structuredClone(item);
		mocks.read.mockResolvedValue(item);
		mocks.save.mockImplementationOnce(async (_conn, saved) => {
			saved.version++;
		});
		const result = await readCurrentContribution({} as never, id);
		expect(result.apiVersion).toBe(CONTRIBUTION_API_VERSION);
		expect(result.events).toEqual(original.events);
		expect(result.revision).toBe(original.revision);
		expect(result.version).toBe(original.version + 1);
		expect(reviewStatus(result)).toBe("approved");
		expect(result.apiMigration?.sequence).toBe(
			JSON.stringify(original.changes),
		);
		await readCurrentContribution({} as never, id);
		expect(mocks.save).toHaveBeenCalledOnce();
		expect(mocks.read).toHaveBeenCalledWith({}, id, true);
	});
	it("persists a failed late migration for raw repair without changing approval or the original sequence", async () => {
		const item = pr();
		item.apiVersion = 999;
		item.deferredContentMerge = { id: "merged-content", number: 2 };
		const original = structuredClone(item);
		mocks.read.mockResolvedValue(item);
		const result = await readCurrentContribution({} as never, id);
		expect(migrationBlocked(result)).toBe(true);
		expect(result.changes).toEqual(original.changes);
		expect(result.events).toEqual(original.events);
		expect(result.revision).toBe(original.revision);
		expect(result.state).toBe("open");
		expect(result.deferredContentMerge).toEqual(original.deferredContentMerge);
		expect(mocks.refreshDeferred).not.toHaveBeenCalled();
		expect(mocks.save).toHaveBeenCalledOnce();
	});
	it("checks the caller's version before touching a legacy sequence", async () => {
		const item = pr();
		item.apiVersion = 3;
		mocks.read.mockResolvedValue(item);
		await expect(
			readCurrentContribution({} as never, id, () => {
				throw new Error("Reload");
			}),
		).rejects.toThrow("Reload");
		expect(item.apiVersion).toBe(3);
		expect(mocks.save).not.toHaveBeenCalled();
	});
	it("leaves current and finalized discussions unchanged", async () => {
		for (const fields of [
			{},
			{ kind: "issue" as const, apiVersion: 1 },
			{ state: "closed" as const, apiVersion: 1 },
		]) {
			const item = { ...pr(), ...fields };
			mocks.read.mockResolvedValue(item);
			expect(await readCurrentContribution({} as never, id)).toBe(item);
		}
		expect(mocks.save).not.toHaveBeenCalled();
	});
	it("propagates a database failure from an asynchronous adapter without marking the PR incompatible", async () => {
		const item = pr();
		item.apiVersion = 1;
		await expect(
			migrateContributionSequence(item, {
				version: CONTRIBUTION_API_VERSION,
				adapters: [
					{
						from: 1,
						to: CONTRIBUTION_API_VERSION,
						id: "lookup",
						convert: async () => {
							throw Object.assign(new Error("Storage unavailable"), {
								code: "ER_SERVER_SHUTDOWN",
							});
						},
					},
				],
			}),
		).rejects.toThrow("Storage unavailable");
		expect(item.apiMigration).toBeUndefined();
		expect(item.apiVersion).toBe(1);
	});
	it("composes adapters while preserving approval, revision, base state and raw original", async () => {
		const item = pr();
		item.apiVersion = CONTRIBUTION_API_VERSION + 2;
		const original = structuredClone(item);
		expect(
			await migrateContributionSequence(item, {
				version: CONTRIBUTION_API_VERSION,
				adapters: [
					{
						from: CONTRIBUTION_API_VERSION + 2,
						to: CONTRIBUTION_API_VERSION + 1,
						id: "first",
						convert: (p) => p,
					},
					{
						from: CONTRIBUTION_API_VERSION + 1,
						to: CONTRIBUTION_API_VERSION,
						id: "second",
						convert: (p) => p,
					},
				],
			}),
		).toBe("migrated");
		expect(item.apiVersion).toBe(CONTRIBUTION_API_VERSION);
		expect(item.revision).toBe(4);
		expect(item.events).toEqual(original.events);
		expect(reviewStatus(item)).toBe("approved");
		expect(() => assertMergeAllowed(item)).not.toThrow();
		expect(item.apiMigration?.steps.map((s) => s.id)).toEqual([
			"first",
			"second",
		]);
		expect(JSON.parse(item.apiMigration?.sequence ?? "null")).toEqual(
			original.changes,
		);
	});
	it("permits an adapter to drop retired fields and operations without invalidating approval", async () => {
		const item = pr();
		item.apiVersion = CONTRIBUTION_API_VERSION + 1;
		item.domainConflict = "The removed operation had a missing target";
		expect(
			await migrateContributionSequence(item, {
				version: CONTRIBUTION_API_VERSION,
				adapters: [
					{
						from: CONTRIBUTION_API_VERSION + 1,
						to: CONTRIBUTION_API_VERSION,
						id: "remove-operation",
						convert: () => [],
					},
				],
			}),
		).toBe("migrated");
		expect(item.changes).toEqual([]);
		expect(() => assertMergeAllowed(item)).not.toThrow();
		expect(reviewStatus(item)).toBe("approved");
	});
	it("keeps the entire plain sequence and approval on conversion failure", async () => {
		const item = pr(),
			original = structuredClone(item);
		item.apiVersion = CONTRIBUTION_API_VERSION + 1;
		expect(await migrateContributionSequence(item)).toBe("failed");
		expect(migrationBlocked(item)).toBe(true);
		expect(item.changes).toEqual(original.changes);
		expect(item.events).toEqual(original.events);
		expect(item.revision).toBe(4);
		expect(item.apiMigration?.error).toContain("No supported conversion");
		expect(() => assertMergeAllowed(item)).toThrow("Couldn't migrate");
		expect(await migrateContributionSequence(item)).toBe("unchanged");
		expect(item.apiMigrationHistory).toHaveLength(1);
	});
	it("marks invalid adapter output gray and can recover on a later successful deployment", async () => {
		const item = pr();
		item.apiVersion = CONTRIBUTION_API_VERSION + 1;
		await migrateContributionSequence(item, {
			version: CONTRIBUTION_API_VERSION,
			adapters: [
				{
					from: CONTRIBUTION_API_VERSION + 1,
					to: CONTRIBUTION_API_VERSION,
					id: "bad",
					convert: () => [{ kind: "removed" }],
				},
			],
		});
		expect(migrationBlocked(item)).toBe(true);
		expect(item.apiVersion).toBe(CONTRIBUTION_API_VERSION + 1);
		expect(
			await migrateContributionSequence(item, {
				version: CONTRIBUTION_API_VERSION,
				adapters: [
					{
						from: CONTRIBUTION_API_VERSION + 1,
						to: CONTRIBUTION_API_VERSION,
						id: "fixed",
						convert: (p) => p,
					},
				],
			}),
		).toBe("migrated");
		expect(migrationBlocked(item)).toBe(false);
		expect(item.apiMigrationHistory).toHaveLength(2);
		expect(reviewStatus(item)).toBe("approved");
	});
	it("handles thrown non-Error adapters without discarding original input", async () => {
		const item = pr();
		item.apiVersion = CONTRIBUTION_API_VERSION + 1;
		await migrateContributionSequence(item, {
			version: CONTRIBUTION_API_VERSION,
			adapters: [
				{
					from: CONTRIBUTION_API_VERSION + 1,
					to: CONTRIBUTION_API_VERSION,
					id: "broken",
					convert: () => {
						throw null;
					},
				},
			],
		});
		expect(item.apiMigration?.status).toBe("failed");
		expect(item.changes).toEqual(changes);
	});
	it("skips issues and finalized PRs and leaves valid current PRs untouched", async () => {
		for (const item of [
			{ ...pr(), kind: "issue" as const },
			{ ...pr(), state: "closed" as const },
			{ ...pr(), state: "merged" as const },
			pr(),
		]) {
			expect(await migrateContributionSequence(item)).toBe("unchanged");
			expect(item.apiMigration).toBeUndefined();
		}
	});
	it("validates converted bases, targets, labels and both sides rather than silently dropping fields", async () => {
		expect(validateApiSequence(changes)).toEqual(changes);
		expect(validateApiSequence([])).toEqual([]);
		for (const sequence of [
			null,
			Array(41).fill(changes[0]),
			[...changes, ...changes],
			[{ ...changes[0], before: undefined }],
			[{ ...changes[0], after: { displayName: "new", retired: 1 } }],
			[{ ...changes[0], before: { displayName: "old", retired: 1 } }],
			[{ ...changes[0], labels: { bad: 7 } }],
			[
				{
					...changes[0],
					kind: "entry",
					before: { title: "old" },
					after: {
						title: "T",
						uniqueName: "T",
						entityType: "PERSON",
						displayName: "T",
					},
				},
			],
		])
			expect(() => validateApiSequence(sequence)).toThrow();
	});
	it("retains validated main-name preconditions across API conversion", async () => {
		const names = [
			{ id: "00000000-0000-4000-8000-000000000003", name: "Main name" },
		];
		expect(
			validateApiSequence([{ ...changes[0], personNames: names }])[0]
				.personNames,
		).toEqual(names);
		for (const personNames of [
			null,
			{},
			[...names, ...names],
			[{ ...names[0], id: "bad" }],
			[{ ...names[0], name: 4 }],
			Array(101).fill(names[0]),
		])
			expect(() =>
				validateApiSequence([{ ...changes[0], personNames }]),
			).toThrow();
	});
	it("scans beyond 500 UI rows, locks each open PR and persists only changes", async () => {
		const rows = Array.from({ length: 501 }, (_, i) => ({
			id: String(i + 1),
			number: i + 1,
		}));
		mocks.query.mockImplementation(async (sql: string, params?: number[]) =>
			sql.includes("MAX(number)")
				? [{ lastNumber: 501 }]
				: rows.filter((r) => r.number > (params?.[0] ?? 0)).slice(0, 100),
		);
		mocks.read.mockImplementation(async (_conn: object, rowId: string) => ({
			...pr(),
			id: rowId,
			apiVersion: CONTRIBUTION_API_VERSION + 1,
		}));
		const result = await migrateOpenContributionPrs({
			version: CONTRIBUTION_API_VERSION,
			adapters: [
				{
					from: CONTRIBUTION_API_VERSION + 1,
					to: CONTRIBUTION_API_VERSION,
					id: "upgrade",
					convert: (p) => p,
				},
			],
		});
		expect(result).toMatchObject({ scanned: 501, migrated: 501, failed: 0 });
		expect(mocks.save).toHaveBeenCalledTimes(501);
		expect(mocks.read).toHaveBeenCalledWith({}, "501", true);
	});
	it("continues conversion failures but propagates storage errors for CD retry", async () => {
		mocks.query
			.mockResolvedValueOnce([{ lastNumber: 2 }])
			.mockResolvedValueOnce([
				{ id: "1", number: 1 },
				{ id: "2", number: 2 },
			]);
		mocks.read
			.mockResolvedValueOnce({
				...pr(),
				apiVersion: CONTRIBUTION_API_VERSION + 1,
			})
			.mockResolvedValueOnce(pr());
		expect(await migrateOpenContributionPrs()).toMatchObject({
			scanned: 2,
			failed: 1,
			unchanged: 1,
		});
		mocks.query
			.mockResolvedValueOnce([{ lastNumber: 1 }])
			.mockRejectedValueOnce(new Error("database unavailable"));
		await expect(migrateOpenContributionPrs()).rejects.toThrow(
			"database unavailable",
		);
	});
	it("defers startup while the production queue awaits activation", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		mocks.ensure.mockRejectedValueOnce(new mocks.activationPending());
		ensureContributionMigrationsStarted();
		await vi.waitFor(() => expect(mocks.ensure).toHaveBeenCalled());
		expect(mocks.query).not.toHaveBeenCalled();
		expect(log).not.toHaveBeenCalled();
		log.mockRestore();
	});
	it("startup runs once and reports infrastructure failure without an unhandled rejection", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		mocks.ensure.mockRejectedValueOnce(new Error("unavailable"));
		ensureContributionMigrationsStarted();
		await vi.waitFor(() => expect(log).toHaveBeenCalled());
		mocks.ensure.mockResolvedValue(undefined);
		mocks.query.mockResolvedValue([{ lastNumber: 0 }]);
		ensureContributionMigrationsStarted();
		await vi.waitFor(() => expect(mocks.query).toHaveBeenCalled());
		const calls = mocks.ensure.mock.calls.length;
		ensureContributionMigrationsStarted();
		expect(mocks.ensure).toHaveBeenCalledTimes(calls);
		log.mockRestore();
	});
	it("resumes a pending startup pass after activation without another request", async () => {
		vi.resetModules();
		const startup = await import(
			"~/server/tanahpedia/contribution-migrations.server"
		);
		mocks.query.mockResolvedValue([{ lastNumber: 0 }]);
		mocks.ensure.mockImplementationOnce(async () => {
			startup.resumeContributionMigrationsAfterActivation();
			throw new mocks.activationPending();
		});
		vi.stubEnv("NODE_ENV", "production");
		try {
			startup.ensureContributionMigrationsStarted();
			await vi.waitFor(() => expect(mocks.query).toHaveBeenCalledOnce());
			expect(mocks.ensure).toHaveBeenCalledTimes(2);
		} finally {
			vi.unstubAllEnvs();
		}
	});
	it("waits for the active startup phase and defers the next phase on shutdown", async () => {
		vi.resetModules();
		const startup = await import(
			"~/server/tanahpedia/contribution-migrations.server"
		);
		let release: () => void = () => {};
		vi.mocked(importLegacyArticleLinkProposals).mockReturnValueOnce(
			new Promise((resolve) => {
				release = () => resolve({ articles: 0, prIds: [] });
			}),
		);
		startup.ensureContributionMigrationsStarted();
		await vi.waitFor(() =>
			expect(importLegacyArticleLinkProposals).toHaveBeenCalledOnce(),
		);
		let settled = false;
		const draining = drainAdminBackgroundWork().then(() => {
			settled = true;
		});
		try {
			await Promise.resolve();
			expect(settled).toBe(false);
		} finally {
			release();
			await draining;
			Reflect.deleteProperty(globalThis, Symbol.for("tanah.admin.shutdown"));
		}
		expect(mocks.ensure).not.toHaveBeenCalled();
	});

	it("does not import legacy proposals once admin shutdown starts", async () => {
		vi.resetModules();
		const startup = await import(
			"~/server/tanahpedia/contribution-migrations.server"
		);
		startup.ensureContributionMigrationsStarted();
		try {
			await drainAdminBackgroundWork();
			expect(importLegacyArticleLinkProposals).not.toHaveBeenCalled();
		} finally {
			Reflect.deleteProperty(globalThis, Symbol.for("tanah.admin.shutdown"));
		}
	});

	it.each([
		{ phase: "registry import", refreshes: 0, reconciliations: 0 },
		{ phase: "registry refresh", refreshes: 1, reconciliations: 0 },
		{ phase: "agent import", refreshes: 1, reconciliations: 0 },
		{ phase: "assignment reconciliation", refreshes: 1, reconciliations: 1 },
	])(
		"defers later agent startup work when shutdown begins during $phase",
		async ({ phase, refreshes, reconciliations }) => {
			vi.resetModules();
			mocks.ensure.mockResolvedValue(undefined);
			mocks.query.mockResolvedValue([{ lastNumber: 0 }]);
			let waiting = false;
			let release: () => void = () => {};
			const hold = new Promise<void>((resolve) => {
				release = resolve;
			});
			async function pauseAt(stage: string): Promise<void> {
				if (stage !== phase) return;
				waiting = true;
				await hold;
			}
			const refresh = vi.fn(() => pauseAt("registry refresh"));
			const reconcile = vi.fn(() => pauseAt("assignment reconciliation"));
			const start = vi.fn();
			vi.doMock(
				"~/server/tanahpedia/contribution-agent-registry.server",
				async () => {
					await pauseAt("registry import");
					return { refreshRegisteredContributionAgents: refresh };
				},
			);
			vi.doMock(
				"~/server/tanahpedia/contribution-agent-runtime.server",
				async () => {
					await pauseAt("agent import");
					return {
						reconcileContributionAgentAssignments: reconcile,
						ensureContributionAgentRuntimeStarted: start,
					};
				},
			);
			try {
				const startup = await import(
					"~/server/tanahpedia/contribution-migrations.server"
				);
				startup.ensureContributionMigrationsStarted();
				await vi.waitFor(() => expect(waiting).toBe(true));
				const draining = drainAdminBackgroundWork();
				release();
				await draining;
				expect(refresh).toHaveBeenCalledTimes(refreshes);
				expect(reconcile).toHaveBeenCalledTimes(reconciliations);
				expect(start).not.toHaveBeenCalled();
			} finally {
				release();
				Reflect.deleteProperty(globalThis, Symbol.for("tanah.admin.shutdown"));
				vi.doUnmock("~/server/tanahpedia/contribution-agent-registry.server");
				vi.doUnmock("~/server/tanahpedia/contribution-agent-runtime.server");
			}
		},
	);
});

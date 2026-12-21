import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
	htmlToPlainText,
	READING_METRICS_CALC_VERSION,
	READING_WORDS_PER_MINUTE,
} from "../../../../shared/reading-metrics/index";
import {
	type Executor,
	executePerushGroupPlan,
	type PerushNoteMetricSource,
	perushNoteMetricStorageKey,
	planPerushGroupMetrics,
	pruneOrphanedPerushMetrics,
	revalidateWebsite,
	revalidationTargets,
	type StoredPerushNoteMetric,
	sha256,
} from "../../../scripts/backfill-reading-metrics-lib.mts";

function independentSha256(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

function note(
	pasuk: number,
	noteIdx: number,
	noteContent: string,
): PerushNoteMetricSource {
	return {
		perushId: 10,
		perekId: 20,
		pasuk,
		noteIdx,
		noteContent,
	};
}

const FIRST_HTML = "<p>אחת שתים</p>";
const SECOND_HTML = "<p>שלוש ארבע חמש</p><p>שש</p>";

function sampleNotes(): PerushNoteMetricSource[] {
	return [note(1, 0, FIRST_HTML), note(2, 0, SECOND_HTML)];
}

function storedRowsFromPlan(
	plan: ReturnType<typeof planPerushGroupMetrics>,
): Map<string, StoredPerushNoteMetric> {
	return new Map(
		plan.noteRows.map((row) => [
			perushNoteMetricStorageKey(row.pasuk, row.noteIdx),
			{
				wordCount: row.wordCount,
				cumulativeWords: row.cumulativeWords,
				calcVersion: READING_METRICS_CALC_VERSION,
				sourceHash: row.sourceHash,
			},
		]),
	);
}

describe("planPerushGroupMetrics", () => {
	it("computes note rows and the aggregate in canonical order", () => {
		const plan = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);

		expect(plan.noteRows).toHaveLength(2);
		expect(plan.noteRows.map((row) => row.write)).toEqual([true, true]);
		expect(plan.noteRows[0]).toMatchObject({
			perushId: 10,
			perekId: 20,
			pasuk: 1,
			noteIdx: 0,
			wordCount: 2,
			cumulativeWords: 2,
		});
		expect(plan.noteRows[1]).toMatchObject({
			pasuk: 2,
			noteIdx: 0,
			wordCount: 4,
			cumulativeWords: 6,
		});
		expect(plan.noteRows[0]?.sourceHash).toBe(
			independentSha256(htmlToPlainText(FIRST_HTML)),
		);
		expect(plan.noteRows[1]?.sourceHash).toBe(
			independentSha256(htmlToPlainText(SECOND_HTML)),
		);

		const expectedTotalHash = independentSha256(
			plan.noteRows.map((row) => row.sourceHash).join("\n"),
		);
		expect(plan.total).toEqual({
			wordCount: 6,
			estimatedSeconds: 2,
			wordsPerMinute: READING_WORDS_PER_MINUTE,
			calcVersion: READING_METRICS_CALC_VERSION,
			sourceHash: expectedTotalHash,
			write: true,
		});
	});

	it("is idempotent when stored note rows and the aggregate are current", () => {
		const initial = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		const replay = planPerushGroupMetrics(
			sampleNotes(),
			storedRowsFromPlan(initial),
			{
				calcVersion: READING_METRICS_CALC_VERSION,
				sourceHash: initial.total.sourceHash,
			},
		);

		expect(replay.noteRows.map((row) => row.write)).toEqual([false, false]);
		expect(replay.total.write).toBe(false);
	});

	it("recomputes only the changed note while invalidating the aggregate hash", () => {
		const initial = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		const changedNotes = [
			note(1, 0, FIRST_HTML),
			note(2, 0, "<p>שלוש ארבע שונה</p><p>שש</p>"),
		];
		const replay = planPerushGroupMetrics(
			changedNotes,
			storedRowsFromPlan(initial),
			{
				calcVersion: READING_METRICS_CALC_VERSION,
				sourceHash: initial.total.sourceHash,
			},
		);

		expect(replay.noteRows.map((row) => row.write)).toEqual([false, true]);
		expect(replay.total.write).toBe(true);
		expect(replay.total.sourceHash).not.toBe(initial.total.sourceHash);
	});

	it("rewrites an unchanged later note when an insertion shifts its cumulative position", () => {
		const later = note(1, 1, SECOND_HTML);
		const initial = planPerushGroupMetrics([later], new Map(), undefined);
		const withEarlierNote = [note(1, 0, "<p>אחת שתים שלוש</p>"), later];
		const replay = planPerushGroupMetrics(
			withEarlierNote,
			storedRowsFromPlan(initial),
			{
				calcVersion: READING_METRICS_CALC_VERSION,
				sourceHash: initial.total.sourceHash,
			},
		);

		expect(replay.noteRows[1]).toMatchObject({
			pasuk: 1,
			noteIdx: 1,
			wordCount: 4,
			cumulativeWords: 7,
			sourceHash: initial.noteRows[0]?.sourceHash,
			write: true,
		});
		expect(replay.noteRows.map((row) => row.write)).toEqual([true, true]);
		expect(replay.total.write).toBe(true);
	});

	it("recomputes rows from an older counting-policy version", () => {
		const initial = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		const oldVersionNotes = new Map(
			[...storedRowsFromPlan(initial)].map(([key, row]) => [
				key,
				{ ...row, calcVersion: READING_METRICS_CALC_VERSION - 1 },
			]),
		);
		const replay = planPerushGroupMetrics(sampleNotes(), oldVersionNotes, {
			calcVersion: READING_METRICS_CALC_VERSION - 1,
			sourceHash: initial.total.sourceHash,
		});

		expect(replay.noteRows.map((row) => row.write)).toEqual([true, true]);
		expect(replay.total.write).toBe(true);
	});

	it("force-rewrites rows even when every stored value is current", () => {
		const initial = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		const replay = planPerushGroupMetrics(
			sampleNotes(),
			storedRowsFromPlan(initial),
			{
				calcVersion: READING_METRICS_CALC_VERSION,
				sourceHash: initial.total.sourceHash,
			},
			true,
		);

		expect(replay.noteRows.map((row) => row.write)).toEqual([true, true]);
		expect(replay.total.write).toBe(true);
	});

	it("rejects mixed, unordered or empty groups instead of writing ambiguous metrics", () => {
		expect(() => planPerushGroupMetrics([], new Map(), undefined)).toThrow(
			"empty",
		);
		expect(() =>
			planPerushGroupMetrics(
				[note(1, 0, FIRST_HTML), { ...note(2, 0, SECOND_HTML), perekId: 21 }],
				new Map(),
				undefined,
			),
		).toThrow("mixes work/chapter");
		expect(() =>
			planPerushGroupMetrics(
				[note(2, 0, SECOND_HTML), note(1, 0, FIRST_HTML)],
				new Map(),
				undefined,
			),
		).toThrow("canonical order");
	});
});

describe("sha256", () => {
	it("matches the persisted sha256 hex contract", () => {
		expect(sha256("אבג\nד")).toBe(independentSha256("אבג\nד"));
	});
});

describe("executePerushGroupPlan", () => {
	function recordingExecutor() {
		const calls: { sql: string; params?: unknown[] }[] = [];
		const db: Executor = {
			execute: (sql, params) => {
				calls.push({ sql, params });
				return Promise.resolve([{ affectedRows: 1 }, undefined]);
			},
		};
		return { calls, db };
	}

	it("writes every planned note row then the aggregate through the given executor", async () => {
		const plan = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		const { calls, db } = recordingExecutor();

		const result = await executePerushGroupPlan(db, plan);

		expect(result).toEqual({ notesWritten: 2, totalWritten: true });
		expect(calls).toHaveLength(3);
		expect(calls[0]?.sql).toContain("INSERT INTO tanah_note_metric");
		expect(calls[0]?.sql).toContain("ON DUPLICATE KEY UPDATE");
		expect(calls[0]?.params).toEqual([
			10,
			20,
			1,
			0,
			2,
			2,
			READING_METRICS_CALC_VERSION,
			independentSha256(htmlToPlainText(FIRST_HTML)),
		]);
		expect(calls[1]?.params).toEqual([
			10,
			20,
			2,
			0,
			4,
			6,
			READING_METRICS_CALC_VERSION,
			independentSha256(htmlToPlainText(SECOND_HTML)),
		]);
		expect(calls[2]?.sql).toContain("INSERT INTO tanah_perush_metric");
		expect(calls[2]?.params).toEqual([
			10,
			20,
			6,
			2,
			READING_WORDS_PER_MINUTE,
			READING_METRICS_CALC_VERSION,
			plan.total.sourceHash,
		]);
	});

	it("skips unchanged note rows and an unchanged aggregate", async () => {
		const initial = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		const replay = planPerushGroupMetrics(
			sampleNotes(),
			storedRowsFromPlan(initial),
			{
				calcVersion: READING_METRICS_CALC_VERSION,
				sourceHash: initial.total.sourceHash,
			},
		);
		const { calls, db } = recordingExecutor();

		const result = await executePerushGroupPlan(db, replay);

		expect(result).toEqual({ notesWritten: 0, totalWritten: false });
		expect(calls).toHaveLength(0);
	});

	it("writes only the drifted note while still refreshing a drifted aggregate", async () => {
		const initial = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		const changedNotes = [
			note(1, 0, FIRST_HTML),
			note(2, 0, "<p>שלוש ארבע שונה</p><p>שש</p>"),
		];
		const replay = planPerushGroupMetrics(
			changedNotes,
			storedRowsFromPlan(initial),
			{
				calcVersion: READING_METRICS_CALC_VERSION,
				sourceHash: initial.total.sourceHash,
			},
		);
		const { calls, db } = recordingExecutor();

		const result = await executePerushGroupPlan(db, replay);

		expect(result).toEqual({ notesWritten: 1, totalWritten: true });
		expect(calls).toHaveLength(2);
		expect(calls[0]?.sql).toContain("INSERT INTO tanah_note_metric");
		expect(calls[0]?.params?.[2]).toBe(2);
		expect(calls[1]?.sql).toContain("INSERT INTO tanah_perush_metric");
	});

	it("propagates a mid-group failure instead of silently continuing", async () => {
		const plan = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		let call = 0;
		const db: Executor = {
			execute: () => {
				call += 1;
				return call === 2
					? Promise.reject(new Error("deadlock"))
					: Promise.resolve([{ affectedRows: 1 }, undefined]);
			},
		};

		await expect(executePerushGroupPlan(db, plan)).rejects.toThrow("deadlock");
	});
});

describe("pruneOrphanedPerushMetrics", () => {
	it("deletes orphaned note rows and orphaned group totals and returns their count", async () => {
		const calls: { sql: string; params?: unknown[] }[] = [];
		const db: Executor = {
			execute: (sql, params) => {
				calls.push({ sql, params });
				return Promise.resolve([
					{ affectedRows: calls.length === 1 ? 2 : 3 },
					undefined,
				]);
			},
		};

		await expect(pruneOrphanedPerushMetrics(db)).resolves.toBe(5);
		expect(calls).toHaveLength(2);
		expect(calls[0]?.sql).toContain("DELETE m FROM tanah_note_metric");
		expect(calls[0]?.sql).toContain("LEFT JOIN note");
		expect(calls[1]?.sql).toContain("DELETE m FROM tanah_perush_metric");
		expect(calls[1]?.sql).toContain(
			"SELECT DISTINCT perush_id, perek_id FROM note",
		);
	});
});

describe("revalidationTargets", () => {
	it("maps changed kinds to the website invalidation contract and ignores unknown kinds", () => {
		expect(
			revalidationTargets(new Set(["perek", "perush", "entry", "other"])),
		).toEqual([
			{ tag: "reading-metrics" },
			{ tag: "perushim" },
			{ path: "/pedia/[slug]", type: "page" },
		]);
		expect(revalidationTargets([])).toEqual([]);
	});
});

describe("revalidateWebsite", () => {
	it("posts tag and path invalidations with the shared secret", async () => {
		const fetchImpl = vi.fn((_url: string, _init: RequestInit) =>
			Promise.resolve({ ok: true, status: 200 }),
		);
		const warn = vi.fn();

		await revalidateWebsite(new Set(["perush", "entry"]), {
			baseUrl: "https://www.example.com/",
			secret: "secret-value",
			fetchImpl,
			warn,
		});

		expect(fetchImpl).toHaveBeenCalledTimes(2);
		expect(fetchImpl.mock.calls[0]?.[0]).toBe(
			"https://www.example.com/api/revalidate?tag=perushim",
		);
		expect(fetchImpl.mock.calls[1]?.[0]).toBe(
			"https://www.example.com/api/revalidate?path=%2Fpedia%2F%5Bslug%5D&type=page",
		);
		for (const call of fetchImpl.mock.calls) {
			expect(call[1].method).toBe("POST");
			expect(call[1].headers).toEqual({
				"x-revalidate-secret": "secret-value",
			});
			expect(call[1].signal).toBeInstanceOf(AbortSignal);
		}
		expect(warn).not.toHaveBeenCalled();
	});

	it("warns without fetching when website invalidation is not configured", async () => {
		const fetchImpl = vi.fn();
		const warn = vi.fn();

		await revalidateWebsite(new Set(["perush"]), {
			baseUrl: "",
			secret: undefined,
			fetchImpl,
			warn,
		});

		expect(fetchImpl).not.toHaveBeenCalled();
		expect(warn).toHaveBeenCalledOnce();
		expect(warn.mock.calls[0]?.[0]).toContain("revalidation skipped");
		expect(warn.mock.calls[0]?.[2]).toEqual([{ tag: "perushim" }]);
	});

	it("warns and continues after non-OK and rejected invalidation requests", async () => {
		const fetchImpl = vi
			.fn()
			.mockResolvedValueOnce({ ok: false, status: 503 })
			.mockRejectedValueOnce(new Error("offline"));
		const warn = vi.fn();

		await revalidateWebsite(new Set(["perek", "article"]), {
			baseUrl: "https://www.example.com",
			secret: "secret-value",
			fetchImpl,
			warn,
		});

		expect(fetchImpl).toHaveBeenCalledTimes(2);
		expect(warn).toHaveBeenCalledTimes(2);
		expect(warn.mock.calls[0]?.[0]).toContain("HTTP 503");
		expect(warn.mock.calls[1]?.[0]).toContain("request failed");
	});

	it("does nothing when no kind changed", async () => {
		const fetchImpl = vi.fn();
		const warn = vi.fn();

		await revalidateWebsite(new Set(), {
			baseUrl: "https://www.example.com",
			secret: "secret-value",
			fetchImpl,
			warn,
		});

		expect(fetchImpl).not.toHaveBeenCalled();
		expect(warn).not.toHaveBeenCalled();
	});
});

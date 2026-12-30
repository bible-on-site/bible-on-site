import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
	htmlToPlainText,
	READING_METRICS_CALC_VERSION,
	READING_WORDS_PER_MINUTE,
} from "../../../../shared/reading-metrics/index";
import {
	classifyAggregateMetricRow,
	countOrphanedMetricKeys,
	countOrphanedPerushMetrics,
	diffPerushGroupMetrics,
	type Executor,
	emptyMetricReadinessCounts,
	estimateStoredMetricSeconds,
	executePerushGroupPlan,
	formatMetricReadinessCounts,
	mergeMetricReadinessCounts,
	metricRowRateDrifted,
	type PerushNoteMetricSource,
	perushNoteMetricStorageKey,
	planPerushGroupMetrics,
	pruneOrphanedPerushMetrics,
	recordMetricRowReadiness,
	refreshMetricRowRate,
	revalidateWebsite,
	revalidationTargets,
	type StoredPerushNoteMetric,
	type StoredPerushTotalMetric,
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

function storedTotalFromPlan(
	plan: ReturnType<typeof planPerushGroupMetrics>,
	overrides: Partial<StoredPerushTotalMetric> = {},
): StoredPerushTotalMetric {
	return {
		wordCount: plan.total.wordCount,
		wordsPerMinute: READING_WORDS_PER_MINUTE,
		calcVersion: READING_METRICS_CALC_VERSION,
		sourceHash: plan.total.sourceHash,
		...overrides,
	};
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
			rateOnly: false,
		});
	});

	it("is idempotent when stored note rows and the aggregate are current", () => {
		const initial = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		const replay = planPerushGroupMetrics(
			sampleNotes(),
			storedRowsFromPlan(initial),
			storedTotalFromPlan(initial),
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
			storedTotalFromPlan(initial),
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
			storedTotalFromPlan(initial),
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
		const replay = planPerushGroupMetrics(
			sampleNotes(),
			oldVersionNotes,
			storedTotalFromPlan(initial, {
				calcVersion: READING_METRICS_CALC_VERSION - 1,
			}),
		);

		expect(replay.noteRows.map((row) => row.write)).toEqual([true, true]);
		expect(replay.total.write).toBe(true);
	});

	it("force-rewrites rows even when every stored value is current", () => {
		const initial = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		const replay = planPerushGroupMetrics(
			sampleNotes(),
			storedRowsFromPlan(initial),
			storedTotalFromPlan(initial),
			true,
		);

		expect(replay.noteRows.map((row) => row.write)).toEqual([true, true]);
		expect(replay.total.write).toBe(true);
	});

	it("repairs a fresh aggregate whose reading rate drifted without rewriting note rows", () => {
		const initial = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		const replay = planPerushGroupMetrics(
			sampleNotes(),
			storedRowsFromPlan(initial),
			storedTotalFromPlan(initial, {
				wordsPerMinute: READING_WORDS_PER_MINUTE - 1,
			}),
		);

		expect(replay.noteRows.map((row) => row.write)).toEqual([false, false]);
		expect(replay.total).toEqual({
			...initial.total,
			write: true,
			rateOnly: true,
		});
	});

	it("is idempotent after a rate-drift repair", () => {
		const initial = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		const repaired = planPerushGroupMetrics(
			sampleNotes(),
			storedRowsFromPlan(initial),
			storedTotalFromPlan(initial, {
				wordsPerMinute: READING_WORDS_PER_MINUTE - 1,
			}),
		);
		const replay = planPerushGroupMetrics(
			sampleNotes(),
			storedRowsFromPlan(initial),
			storedTotalFromPlan(repaired),
		);

		expect(replay.noteRows.map((row) => row.write)).toEqual([false, false]);
		expect(replay.total.write).toBe(false);
	});

	it("recounts stale content instead of applying a rate-only repair", () => {
		const initial = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		const changedNotes = [
			note(1, 0, FIRST_HTML),
			note(2, 0, "<p>שלוש ארבע שונה</p><p>שש</p>"),
		];
		const replay = planPerushGroupMetrics(
			changedNotes,
			storedRowsFromPlan(initial),
			storedTotalFromPlan(initial, {
				wordCount: null,
				wordsPerMinute: READING_WORDS_PER_MINUTE - 1,
			}),
		);

		expect(replay.total.wordCount).toBe(6);
		expect(replay.total.estimatedSeconds).toBe(2);
	});

	it("preserves null and zero stored aggregate counts during a rate repair", () => {
		const initial = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		for (const wordCount of [null, 0]) {
			const replay = planPerushGroupMetrics(
				sampleNotes(),
				storedRowsFromPlan(initial),
				storedTotalFromPlan(initial, {
					wordCount,
					wordsPerMinute: READING_WORDS_PER_MINUTE - 1,
				}),
			);

			expect(replay.total.wordCount).toBe(wordCount);
			expect(replay.total.estimatedSeconds).toBe(wordCount);
		}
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

describe("diffPerushGroupMetrics", () => {
	it("classifies every row as missing before the first backfill", () => {
		const diff = diffPerushGroupMetrics(sampleNotes(), new Map(), undefined);

		expect(diff.noteStates).toEqual(["missing", "missing"]);
		expect(diff.totalState).toBe("missing");
		expect(diff.plan.noteRows.map((row) => row.write)).toEqual([true, true]);
		expect(diff.plan.total.write).toBe(true);
	});

	it("classifies current rows as fresh even when force drives a write plan", () => {
		const initial = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		const diff = diffPerushGroupMetrics(
			sampleNotes(),
			storedRowsFromPlan(initial),
			storedTotalFromPlan(initial),
			true,
		);

		expect(diff.noteStates).toEqual(["fresh", "fresh"]);
		expect(diff.totalState).toBe("fresh");
		expect(diff.plan.noteRows.map((row) => row.write)).toEqual([true, true]);
		expect(diff.plan.total.write).toBe(true);
	});

	it("classifies only changed note rows as stale and invalidates the total", () => {
		const initial = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		const changedNotes = [
			note(1, 0, FIRST_HTML),
			note(2, 0, "<p>שלוש ארבע שונה</p><p>שש</p>"),
		];
		const diff = diffPerushGroupMetrics(
			changedNotes,
			storedRowsFromPlan(initial),
			storedTotalFromPlan(initial),
		);

		expect(diff.noteStates).toEqual(["fresh", "stale"]);
		expect(diff.totalState).toBe("stale");
	});

	it("classifies an unchanged note as stale when its cumulative position moved", () => {
		const later = note(1, 1, SECOND_HTML);
		const initial = planPerushGroupMetrics([later], new Map(), undefined);
		const withEarlierNote = [note(1, 0, "<p>אחת שתים שלוש</p>"), later];
		const diff = diffPerushGroupMetrics(
			withEarlierNote,
			storedRowsFromPlan(initial),
			storedTotalFromPlan(initial),
		);

		expect(diff.noteStates).toEqual(["missing", "stale"]);
		expect(diff.totalState).toBe("stale");
	});

	it("classifies rate-only aggregate drift as stale while notes remain fresh", () => {
		const initial = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		const diff = diffPerushGroupMetrics(
			sampleNotes(),
			storedRowsFromPlan(initial),
			storedTotalFromPlan(initial, {
				wordsPerMinute: READING_WORDS_PER_MINUTE - 1,
			}),
		);

		expect(diff.noteStates).toEqual(["fresh", "fresh"]);
		expect(diff.totalState).toBe("stale");
		expect(diff.plan.total.rateOnly).toBe(true);
	});
});

describe("sha256", () => {
	it("matches the persisted sha256 hex contract", () => {
		expect(sha256("אבג\nד")).toBe(independentSha256("אבג\nד"));
	});
});

describe("metric readiness reporting", () => {
	const freshRow = {
		word_count: 10,
		words_per_minute: READING_WORDS_PER_MINUTE,
		calc_version: READING_METRICS_CALC_VERSION,
		source_hash: "hash",
	};

	it("classifies aggregate rows with the write-path freshness contract", () => {
		expect(classifyAggregateMetricRow(undefined, "hash")).toEqual({
			state: "missing",
			contentFresh: false,
			rateDrifted: false,
		});
		expect(classifyAggregateMetricRow(freshRow, "hash")).toEqual({
			state: "fresh",
			contentFresh: true,
			rateDrifted: false,
		});
		expect(classifyAggregateMetricRow(freshRow, "other-hash")).toEqual({
			state: "stale",
			contentFresh: false,
			rateDrifted: false,
		});
		expect(
			classifyAggregateMetricRow(
				{ ...freshRow, calc_version: READING_METRICS_CALC_VERSION - 1 },
				"hash",
			),
		).toEqual({
			state: "stale",
			contentFresh: false,
			rateDrifted: false,
		});
	});

	it("classifies a current hash with an old reading rate as stale rate drift", () => {
		expect(
			classifyAggregateMetricRow(
				{ ...freshRow, words_per_minute: READING_WORDS_PER_MINUTE - 1 },
				"hash",
			),
		).toEqual({
			state: "stale",
			contentFresh: true,
			rateDrifted: true,
		});
	});

	it("accumulates, merges and formats missing, stale, fresh and orphaned counts", () => {
		const counts = emptyMetricReadinessCounts();
		recordMetricRowReadiness(counts, "missing");
		recordMetricRowReadiness(counts, "stale");
		recordMetricRowReadiness(counts, "fresh");
		mergeMetricReadinessCounts(counts, {
			missing: 1,
			stale: 0,
			fresh: 2,
			orphaned: 3,
		});

		expect(counts).toEqual({ missing: 2, stale: 1, fresh: 3, orphaned: 3 });
		expect(formatMetricReadinessCounts(counts)).toBe(
			"2 missing, 1 stale, 3 fresh, 3 orphaned",
		);
	});

	it("counts stored keys absent from the current source key set as orphaned", () => {
		expect(
			countOrphanedMetricKeys(
				["1", "2", "orphaned-a", "orphaned-b"],
				new Set(["1", "2"]),
			),
		).toBe(2);
	});
});

describe("reading-rate drift repair", () => {
	const row = {
		word_count: 221,
		words_per_minute: READING_WORDS_PER_MINUTE - 1,
		calc_version: READING_METRICS_CALC_VERSION,
		source_hash: "hash",
	};

	it("detects drift only on rows whose hash and counting policy are fresh", () => {
		expect(metricRowRateDrifted(row, "hash")).toBe(true);
		expect(
			metricRowRateDrifted(
				{ ...row, words_per_minute: READING_WORDS_PER_MINUTE },
				"hash",
			),
		).toBe(false);
		expect(metricRowRateDrifted(row, "other-hash")).toBe(false);
		expect(
			metricRowRateDrifted(
				{ ...row, calc_version: READING_METRICS_CALC_VERSION - 1 },
				"hash",
			),
		).toBe(false);
	});

	it("derives seconds from stored counts, preserving null and zero", () => {
		expect(estimateStoredMetricSeconds(221)).toBe(61);
		expect(estimateStoredMetricSeconds(0)).toBe(0);
		expect(estimateStoredMetricSeconds(null)).toBeNull();
	});

	it("updates only the aggregate rate fields", async () => {
		const calls: { sql: string; params?: unknown[] }[] = [];
		const db: Executor = {
			execute: (sql, params) => {
				calls.push({ sql, params });
				return Promise.resolve([{ affectedRows: 1 }, undefined]);
			},
		};

		await refreshMetricRowRate(db, "article", 7, row);

		expect(calls).toHaveLength(1);
		expect(calls[0]?.sql).toContain("UPDATE tanah_article_metric");
		expect(calls[0]?.sql).not.toContain("word_count =");
		expect(calls[0]?.sql).not.toContain("metric_block");
		expect(calls[0]?.params).toEqual([
			61,
			READING_WORDS_PER_MINUTE,
			7,
			READING_METRICS_CALC_VERSION,
			"hash",
			READING_WORDS_PER_MINUTE - 1,
		]);
	});

	it.each([
		["perek", "tanah_perek_metric", "perek_id"],
		["entry", "tanahpedia_entry_metric", "entry_id"],
	] as const)(
		"uses the fixed %s aggregate table contract",
		async (kind, table, keyColumn) => {
			const calls: { sql: string; params?: unknown[] }[] = [];
			const db: Executor = {
				execute: (sql, params) => {
					calls.push({ sql, params });
					return Promise.resolve([{ affectedRows: 1 }, undefined]);
				},
			};

			await refreshMetricRowRate(db, kind, "key", row);

			expect(calls[0]?.sql).toContain(`UPDATE ${table}`);
			expect(calls[0]?.sql).toContain(`WHERE ${keyColumn} = ?`);
		},
	);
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
			storedTotalFromPlan(initial),
		);
		const { calls, db } = recordingExecutor();

		const result = await executePerushGroupPlan(db, replay);

		expect(result).toEqual({ notesWritten: 0, totalWritten: false });
		expect(calls).toHaveLength(0);
	});

	it("writes only the aggregate when the reading rate alone drifted", async () => {
		const initial = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		const replay = planPerushGroupMetrics(
			sampleNotes(),
			storedRowsFromPlan(initial),
			storedTotalFromPlan(initial, {
				wordsPerMinute: READING_WORDS_PER_MINUTE - 1,
			}),
		);
		const { calls, db } = recordingExecutor();

		const result = await executePerushGroupPlan(db, replay);

		expect(result).toEqual({ notesWritten: 0, totalWritten: true });
		expect(calls).toHaveLength(1);
		expect(calls[0]?.sql).toContain("UPDATE tanah_perush_metric");
		expect(calls[0]?.sql).toContain("AND words_per_minute <> ?");
		expect(calls[0]?.sql).not.toContain("tanah_note_metric");
		expect(calls[0]?.params).toEqual([
			2,
			READING_WORDS_PER_MINUTE,
			10,
			20,
			READING_METRICS_CALC_VERSION,
			initial.total.sourceHash,
			READING_WORDS_PER_MINUTE,
		]);
	});

	it("treats a concurrently replaced aggregate as already handled", async () => {
		const initial = planPerushGroupMetrics(sampleNotes(), new Map(), undefined);
		const replay = planPerushGroupMetrics(
			sampleNotes(),
			storedRowsFromPlan(initial),
			storedTotalFromPlan(initial, {
				wordsPerMinute: READING_WORDS_PER_MINUTE - 1,
			}),
		);
		const db: Executor = {
			execute: () => Promise.resolve([{ affectedRows: 0 }, undefined]),
		};

		const result = await executePerushGroupPlan(db, replay);

		expect(result).toEqual({ notesWritten: 0, totalWritten: false });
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
			storedTotalFromPlan(initial),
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

describe("countOrphanedPerushMetrics", () => {
	it("counts notes and totals through the prune anti-joins without deleting", async () => {
		const calls: { sql: string; params?: unknown[] }[] = [];
		const db: Executor = {
			execute: (sql, params) => {
				calls.push({ sql, params });
				return Promise.resolve([
					[{ orphaned_count: calls.length === 1 ? 2 : "3" }],
					undefined,
				]);
			},
		};

		await expect(countOrphanedPerushMetrics(db)).resolves.toEqual({
			notes: 2,
			totals: 3,
		});
		expect(calls).toHaveLength(2);
		expect(calls[0]?.sql).toContain("SELECT COUNT(*) AS orphaned_count FROM");
		expect(calls[0]?.sql).toContain("FROM tanah_note_metric");
		expect(calls[0]?.sql).toContain("LEFT JOIN note");
		expect(calls[0]?.sql).not.toContain("DELETE");
		expect(calls[1]?.sql).toContain("FROM tanah_perush_metric");
		expect(calls[1]?.sql).toContain(
			"SELECT DISTINCT perush_id, perek_id FROM note",
		);
		expect(calls[1]?.sql).not.toContain("DELETE");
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
			revalidationTargets(
				new Set(["perek", "article", "perush", "entry", "other"]),
			),
		).toEqual([
			{ tag: "reading-metrics" },
			{ tag: "articles" },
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

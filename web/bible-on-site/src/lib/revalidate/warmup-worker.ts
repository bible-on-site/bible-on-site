import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PRERENDER_REVALIDATE_HEADER } from "next/dist/lib/constants";
import { query } from "@/lib/api-client";
import { recordIsrWarmTarget } from "../../../isr-telemetry.mjs";
import type { InvalidationWork } from "./queue";
import {
	isIndexedWarmTarget,
	resolveWarmTargets,
	warmPathFromCacheKey,
} from "./warm-targets";

const POLL_MS = 5_000;
const RETRY_LIMIT_MS = 60_000;
const REQUEST_DEADLINE_MS = 20_000;
const MAX_FAILURE_ATTEMPTS = 5;
const CONCURRENCY = 2;
const PAGE_SIZE = 25;

type WarmOutcome = "written" | "retired";
type WarmKind = "APP_PAGE" | "PAGES" | "APP_ROUTE";

interface CacheObservation {
	cacheKey: string;
	publicationId: string;
	written: boolean;
	kind: WarmKind;
}

interface Target {
	attempts: number;
	retryAt: number;
}

interface Job {
	id: string;
	work: InvalidationWork;
	targets?: Map<string, Target>;
	resolveRetryAt?: number;
}

interface WarmupWorker {
	wake(retry: boolean): void;
	status(): { warming: number; running: boolean; lastFailure: string | null };
}

const runtime = globalThis as typeof globalThis & {
	bibleOnSiteWarmupWorker?: WarmupWorker;
	bibleOnSiteIsWarmTarget?: (key: string) => boolean;
	bibleOnSiteObserveWarmCache?: (observation: CacheObservation) => void;
};

export function wakeWebsiteWarmup(retry = false): void {
	runtime.bibleOnSiteWarmupWorker?.wake(retry);
}

export function websiteWarmupStatus() {
	return runtime.bibleOnSiteWarmupWorker?.status();
}

export function registerWebsiteWarmup(checkpoint: string, port: number): void {
	if (runtime.bibleOnSiteWarmupWorker) return;
	const snapshot = checkpoint.replace("T", " ").slice(0, -1);
	const origin = new URL(`http://127.0.0.1:${port}`);
	const jobs = new Map<string, Job>();
	const activeTargets = new Map<
		string,
		{ publicationId: bigint; outcome?: WarmOutcome; kind?: WarmKind }
	>();
	let cursor = "0";
	let timer: ReturnType<typeof setTimeout> | undefined;
	let running = false;
	let woken = false;
	let collectingUrgent = false;
	let nextReadAt = 0;
	let previewId: Promise<string> | undefined;
	let lastFailure: string | null = null;
	let lastReadWarning = 0;
	let terminalWarmupFailure = false;
	let rewindWarmupLedger = false;

	runtime.bibleOnSiteIsWarmTarget = (key) => {
		const path = warmPathFromCacheKey(key);
		return path !== undefined && activeTargets.has(path);
	};
	runtime.bibleOnSiteObserveWarmCache = ({
		cacheKey,
		publicationId,
		written,
		kind,
	}) => {
		const path = warmPathFromCacheKey(cacheKey);
		const target = path === undefined ? undefined : activeTargets.get(path);
		if (!target || BigInt(publicationId) < target.publicationId) return;
		if (written) target.outcome = "written";
		target.kind = kind;
	};

	function readPreviewId() {
		previewId ??= readFile(
			join(process.cwd(), ".next", "prerender-manifest.json"),
			"utf8",
		)
			.then((text) => {
				const id: unknown = JSON.parse(text).preview?.previewModeId;
				if (typeof id !== "string" || id.length === 0)
					throw new Error("Missing Next prerender credential");
				return id;
			})
			.catch((error: unknown) => {
				previewId = undefined;
				throw error;
			});
		return previewId;
	}

	async function collect(): Promise<boolean> {
		const rows = await query<Pick<Job, "id" | "work">>(
			`SELECT CAST(w.publication_id AS CHAR) AS id, w.work
			FROM website_revalidation_warmup w
			JOIN website_revalidation_publication p ON p.id = w.publication_id
			WHERE w.publication_id > CAST(? AS UNSIGNED) AND p.published_at >= ?
			ORDER BY w.publication_id LIMIT ?`,
			[cursor, snapshot, PAGE_SIZE],
		);
		for (const row of rows) {
			jobs.set(row.id, row);
			cursor = row.id;
		}
		return rows.length === PAGE_SIZE;
	}

	async function warm(job: Job, path: string, target: Target): Promise<void> {
		const started = performance.now();
		const state: {
			publicationId: bigint;
			outcome?: WarmOutcome;
			kind?: WarmKind;
		} = {
			publicationId: BigInt(job.id),
		};
		if (target.attempts === 0) {
			recordIsrWarmTarget({ publicationId: job.id, path, outcome: "planned" });
		}
		let outcome: WarmOutcome | "failed" | "not-cacheable" = "failed";
		let impossibleTarget = false;
		try {
			const url = new URL(path, origin);
			impossibleTarget =
				url.origin !== origin.origin ||
				Boolean(url.search) ||
				Boolean(url.hash);
			if (impossibleTarget) {
				throw new Error("Invalid local regeneration target");
			}
			activeTargets.set(path, state);
			const response = await fetch(url, {
				cache: "no-store",
				redirect: "manual",
				signal: AbortSignal.timeout(REQUEST_DEADLINE_MS),
				headers: { [PRERENDER_REVALIDATE_HEADER]: await readPreviewId() },
			});
			// Consume the response without keeping a second copy of its HTML.
			const reader = response.body?.getReader();
			if (reader) {
				while (!(await reader.read()).done) {
					// Next may be completing the cache write while sending the response.
				}
			}
			if (
				response.status === 404 ||
				response.status === 410 ||
				response.status === 308 ||
				response.status === 301
			) {
				outcome = "retired";
			} else if (response.ok && state.outcome) {
				outcome = state.outcome;
			} else if (
				response.ok &&
				!state.kind &&
				!response.headers.has("x-nextjs-cache") &&
				!(await isIndexedWarmTarget(path))
			) {
				outcome = "not-cacheable";
			}
		} catch {
			// Failure handling decides whether the target remains scheduled. Do not
			// include public route names or the underlying request URL in diagnostics.
		} finally {
			activeTargets.delete(path);
		}
		recordIsrWarmTarget({
			publicationId: job.id,
			path,
			outcome,
			elapsedMs: performance.now() - started,
			kind: state.kind,
		});
		if (outcome === "failed") {
			target.attempts++;
			if (impossibleTarget || target.attempts >= MAX_FAILURE_ATTEMPTS) {
				job.targets?.delete(path);
				if (!impossibleTarget) terminalWarmupFailure = true;
			} else {
				target.retryAt =
					Date.now() +
					Math.min(
						POLL_MS * 2 ** Math.min(4, target.attempts - 1),
						RETRY_LIMIT_MS,
					);
			}
			lastFailure = new Date().toISOString();
		} else {
			job.targets?.delete(path);
		}
	}

	function schedule(delay: number) {
		if (timer) clearTimeout(timer);
		timer = setTimeout(() => {
			timer = undefined;
			void run();
		}, delay);
		timer.unref();
	}

	async function run() {
		let pending = false;
		running = true;
		collectingUrgent = woken;
		woken = false;
		if (collectingUrgent || performance.now() >= nextReadAt) {
			if (rewindWarmupLedger) {
				cursor = "0";
				rewindWarmupLedger = false;
			}
			try {
				pending = await collect();
			} catch (error) {
				const notInstalled =
					error &&
					typeof error === "object" &&
					"code" in error &&
					error.code === "ER_NO_SUCH_TABLE";
				if (!notInstalled && Date.now() - lastReadWarning >= RETRY_LIMIT_MS) {
					lastReadWarning = Date.now();
					console.warn("Could not read pending website regeneration work");
				}
			}
			nextReadAt = pending ? 0 : performance.now() + POLL_MS;
		}
		collectingUrgent = false;
		const batch: Promise<void>[] = [];
		const now = Date.now();
		for (const job of jobs.values()) {
			if (!job.targets) {
				if ((job.resolveRetryAt ?? 0) > now) continue;
				try {
					const paths = await resolveWarmTargets(job.work);
					job.targets = new Map(
						paths.map((path) => [path, { attempts: 0, retryAt: 0 }]),
					);
				} catch {
					job.resolveRetryAt = Date.now() + RETRY_LIMIT_MS;
					lastFailure = new Date().toISOString();
					console.warn("Could not resolve website regeneration targets");
					continue;
				}
			}
			for (const [path, target] of job.targets) {
				if (target.retryAt > now || activeTargets.has(path)) continue;
				batch.push(warm(job, path, target));
				if (batch.length === CONCURRENCY) break;
			}
			if (job.targets.size === 0) jobs.delete(job.id);
			if (batch.length === CONCURRENCY) break;
		}
		await Promise.all(batch);
		for (const job of jobs.values()) {
			if (job.targets?.size === 0) jobs.delete(job.id);
		}
		if (jobs.size === 0 && !terminalWarmupFailure) lastFailure = null;
		running = false;
		schedule(woken || pending || batch.length > 0 ? 0 : POLL_MS);
	}

	runtime.bibleOnSiteWarmupWorker = {
		wake(retry) {
			if (retry) {
				if (terminalWarmupFailure) {
					rewindWarmupLedger = true;
					terminalWarmupFailure = false;
				}
				for (const job of jobs.values()) {
					job.resolveRetryAt = 0;
					for (const target of job.targets?.values() ?? []) target.retryAt = 0;
				}
			}
			woken = true;
			if (!running) schedule(0);
		},
		status() {
			const warming = [...jobs.values()].reduce(
				(count, job) => count + (job.targets?.size ?? 1),
				0,
			);
			return {
				warming: Math.max(warming, Number(woken || collectingUrgent)),
				running: activeTargets.size > 0,
				lastFailure,
			};
		},
	};
	schedule(0);
}

import { expect, type Page, test as playwrightTest } from "@playwright/test";
import {
	isCI,
	shouldMeasureCov,
} from "../../../shared/tests-util/environment.mjs";
import type {
	TurnInput,
	TurnLongAnimationFrame,
	TurnSamples,
} from "./turn-metrics";
import {
	buildTurnVisibilityDiagnostics,
	collectTurnVisibilityProbeEvidence,
	installTurnVisibilityProbe,
	turnVisibilityTrackedEvents,
	type TurnVisibilityBrowserEvidence,
	type TurnVisibilityPageSnapshot,
	type TurnVisibilitySnapshot,
} from "./turn-visibility-diagnostics";

export const flipBookMountTimeoutMs = isCI || shouldMeasureCov ? 60_000 : 20_000;

declare global {
	interface Window {
		__seferTurns?: {
			inputs: TurnInput[];
			frames: number[];
			repeatedFrameTimestamps: number[];
			startedAt: number;
			stoppedAt: number | undefined;
			longAnimationFramesSupported: boolean;
			longAnimationFrames: PerformanceEntry[];
			observer: PerformanceObserver | undefined;
			recordLongFrames: (entries: PerformanceEntry[]) => void;
			raf: number;
			listener: (event: Event) => void;
			moveListener: (event: PointerEvent) => void;
			eventType: string;
			startedVisibility: DocumentVisibilityState;
			startedFocused: boolean;
			visibilityChanges: { at: number; state: DocumentVisibilityState }[];
			visibilityListener: () => void;
		};
	}
}

/** Capture trusted input timestamps before the app's handler and the first
 * subsequent render opportunity with motion. This is not an INP measurement.
 */
export async function startTurnProbe(page: Page, gesture: "drag" | "toolbar") {
	await page.evaluate((inputGesture) => {
		if (window.__seferTurns) throw new Error("Turn probe already running");
		performance.mark("sefer-qualification:begin");
		let dragPointer: number | undefined;
		const probe = {
			inputs: [] as TurnInput[],
			frames: [] as number[],
			repeatedFrameTimestamps: [] as number[],
			startedAt: performance.now(),
			stoppedAt: undefined as number | undefined,
			startedVisibility: document.visibilityState,
			startedFocused: document.hasFocus(),
			visibilityChanges: [] as { at: number; state: DocumentVisibilityState }[],
			visibilityListener: () => {
				probe.visibilityChanges.push({
					at: performance.now(),
					state: document.visibilityState,
				});
			},
			longAnimationFramesSupported:
				PerformanceObserver.supportedEntryTypes.includes(
					"long-animation-frame",
				),
			longAnimationFrames: [] as PerformanceEntry[],
			observer: undefined as PerformanceObserver | undefined,
			recordLongFrames: (entries: PerformanceEntry[]): void => {
				for (const entry of entries) {
					if (
						entry.startTime + entry.duration > probe.startedAt &&
						entry.startTime < (probe.stoppedAt ?? Infinity)
					) {
						// Keep browser records intact while timing. Serializing script
						// attribution here adds observer work after an already slow frame.
						probe.longAnimationFrames.push(entry);
					}
				}
			},
			raf: 0,
			eventType: inputGesture === "drag" ? "pointerdown" : "click",
			moveListener: (event: PointerEvent) => {
				if (
					!event.isTrusted ||
					event.pointerId !== dragPointer ||
					!(event.buttons & 1)
				)
					return;
				const input = probe.inputs.at(-1);
				if (!input || input.settled !== null) return;
				input.firstMove = {
					at: event.timeStamp,
					receivedAt: performance.now(),
				};
				dragPointer = undefined;
			},
			listener: (event: Event) => {
				const selector =
					inputGesture === "drag"
						? ".he-book .page"
						: "button.flipbook-toolbar-next";
				if (
					!(event.target instanceof Element) ||
					!event.target.closest(selector)
				)
					return;
				if (inputGesture === "drag" && event instanceof PointerEvent) {
					dragPointer = event.pointerId;
				}
				probe.inputs.push({
					at: event.timeStamp,
					receivedAt: performance.now(),
					trusted: event.isTrusted,
					chapter: Number(location.pathname.split("/").at(-1)),
					firstMotion: null,
					responseFrame: null,
					settled: null,
					frameStart: probe.frames.length,
					frameEnd: null,
				});
			},
		};
		window.__seferTurns = probe;
		// Browser-produced records explain a slow CI frame without tracing,
		// polling layout, or adding synchronous work to each animation frame.
		if (probe.longAnimationFramesSupported) {
			probe.observer = new PerformanceObserver((entries) =>
				probe.recordLongFrames(entries.getEntries()),
			);
			probe.observer.observe({ type: "long-animation-frame", buffered: true });
		}
		document.addEventListener(probe.eventType, probe.listener, true);
		if (inputGesture === "drag") {
			document.addEventListener("pointermove", probe.moveListener, {
				capture: true,
				passive: true,
			});
		}
		// Observe background scheduling without polling or filtering slow frames.
		document.addEventListener("visibilitychange", probe.visibilityListener);
		let previous: number | null = null;
		const tick = (now: number) => {
			if (window.__seferTurns !== probe) return;
			if (previous !== null) {
				// Multiple callbacks can describe the same render opportunity.
				// Keep that evidence separately; the next distinct timestamp still
				// measures the full gap, including any blocked time.
				if (now === previous) probe.repeatedFrameTimestamps.push(now);
				else if (probe.inputs.length > 0) probe.frames.push(now - previous);
			}
			previous = now;
			const input = probe.inputs.at(-1);
			if (
				input &&
				input.firstMotion === null &&
				document.querySelector(".he-book .page--flipping")
			) {
				// rAF's supplied timestamp is the scheduled frame start, which can
				// precede an input handled in that frame. Record observation times
				// on the same performance clock as native event timestamps instead.
				input.firstMotion = performance.now();
				requestAnimationFrame(() => {
					input.responseFrame = performance.now();
				});
			}
			probe.raf = requestAnimationFrame(tick);
		};
		probe.raf = requestAnimationFrame(tick);
	}, gesture);
}

export async function stopTurnProbe(page: Page): Promise<TurnSamples> {
	return page.evaluate(async () => {
		const probe = window.__seferTurns;
		if (!probe) throw new Error("Turn probe missing");
		probe.stoppedAt = performance.now();
		performance.mark("sefer-qualification:end");
		const stoppedVisibility = document.visibilityState;
		const stoppedFocused = document.hasFocus();
		window.__seferTurns = undefined;
		cancelAnimationFrame(probe.raf);
		document.removeEventListener(probe.eventType, probe.listener, true);
		document.removeEventListener("pointermove", probe.moveListener, true);
		document.removeEventListener("visibilitychange", probe.visibilityListener);
		if (probe.observer) {
			// A blocked animation callback is reported after its rendering phase.
			// Stop frame/input sampling first, then collect that pending record.
			// Later entries are excluded by stoppedAt; no timing window grows.
			await new Promise<void>((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
			);
			probe.recordLongFrames(probe.observer.takeRecords());
			probe.observer.disconnect();
		}
		return {
			inputs: probe.inputs,
			frames: probe.frames,
			visibility: {
				started: probe.startedVisibility,
				stopped: stoppedVisibility,
				startedFocused: probe.startedFocused,
				stoppedFocused,
				changes: probe.visibilityChanges,
			},
			repeatedFrameTimestamps: probe.repeatedFrameTimestamps,
			longAnimationFramesSupported: probe.longAnimationFramesSupported,
			longAnimationFrames: probe.longAnimationFrames.map(
				(entry) => entry.toJSON() as TurnLongAnimationFrame,
			),
		};
	});
}

export async function markTurnSettled(page: Page) {
	await page.evaluate(() => {
		const input = window.__seferTurns?.inputs.at(-1);
		if (!input) throw new Error("Completed turn has no trusted input");
		input.settled = performance.now();
		input.frameEnd = window.__seferTurns?.frames.length ?? null;
	});
}

export async function waitForTurnCommit(page: Page, target: number) {
	await page.waitForFunction(
		(chapter) => {
			if (
				Number(location.pathname.split("/").at(-1)) !== chapter ||
				document.querySelector(".he-book .page--flipping") ||
				typeof window.__seferTurns?.inputs.at(-1)?.responseFrame !== "number"
			)
				return false;
			const current = Array.from(
				document.querySelectorAll(".he-book .page.current-page"),
			);
			return (
				current.length === 2 &&
				current.every((page) => {
					const content = page.querySelector(".flipbook-page-content");
					return content?.textContent?.trim();
				})
			);
		},
		target,
		{ timeout: 5_000, polling: "raf" },
	);
}

interface TurnVisibilityCheckOptions {
	detailed?: boolean;
	diagnosticCapture?: boolean;
}

/** Runs in the page; opacity/visibility hiding must not qualify as readable text. */
export function turnContentIsVisible(options: TurnVisibilityCheckOptions = {}) {
	const detailed = options.detailed === true;
	const diagnosticCapture = options.diagnosticCapture === true;
	if (diagnosticCapture) {
		// A failed post-deadline evaluation must not masquerade as a fresh final
		// state through the last polling snapshot.
		window.__seferTurnVisibilityLastSnapshot = undefined;
	}
	if (window.__seferTurns) {
		throw new Error("Check visible content outside the turn timing window");
	}
	const current = Array.from(
		document.querySelectorAll<HTMLElement>(".he-book .page.current-page"),
	);
	const pages = current.map((page) => {
		const content = page.querySelector<HTMLElement>(".flipbook-page-content");
		const textLength = content?.textContent?.trim().length ?? 0;
		const visible =
			content?.checkVisibility({
				checkOpacity: true,
				checkVisibilityCSS: true,
			}) === true;
		const snapshot: TurnVisibilityPageSnapshot = {
			pageIndex: page.dataset.pageIndex,
			className: page.className,
			hasContent: Boolean(content),
			textLength,
			visible,
		};
		if (detailed && content) {
			const style = getComputedStyle(content);
			const rect = content.getBoundingClientRect();
			snapshot.style = {
				display: style.display,
				visibility: style.visibility,
				opacity: style.opacity,
			};
			snapshot.rect = {
				x: rect.x,
				y: rect.y,
				width: rect.width,
				height: rect.height,
			};
		}
		return snapshot;
	});
	const snapshot: TurnVisibilitySnapshot = {
		at: performance.now(),
		readyState: document.readyState,
		visibilityState: document.visibilityState,
		url: `${location.pathname}${location.search}`,
		bookPresent: Boolean(document.querySelector(".he-book")),
		currentPages: current.length,
		flippingPages: document.querySelectorAll(".he-book .page--flipping").length,
		contentVisible:
			current.length === 2 &&
			pages.every(
				(page) => page.hasContent && page.textLength > 0 && page.visible,
			),
		pages,
	};
	window.__seferTurnVisibilityLastSnapshot = snapshot;
	if (!diagnosticCapture) {
		window.__seferTurnVisibilityProbe?.recordPredicate(snapshot);
	}
	return snapshot.contentVisible;
}

const visibleTurnContentTimeoutMs = 5_000;
const diagnosticCaptureBudgetMs = 2_000;

type DiagnosticSettlement<T> =
	| { status: "settled"; value: T }
	| { status: "rejected"; error: string }
	| { status: "budget-exceeded" };

function diagnosticError(error: unknown) {
	return error instanceof Error
		? (error.stack ?? error.message)
		: String(error);
}

/** Diagnostic capture is bounded so evidence collection cannot outlast the test itself. */
async function settleDiagnostic<T>(
	promise: Promise<T>,
	budgetMs: number,
): Promise<DiagnosticSettlement<T>> {
	const settled = promise.then(
		(value): DiagnosticSettlement<T> => ({ status: "settled", value }),
		(error): DiagnosticSettlement<T> => ({
			status: "rejected",
			error: diagnosticError(error),
		}),
	);
	let timer: NodeJS.Timeout | undefined;
	const expired = new Promise<DiagnosticSettlement<T>>((resolve) => {
		timer = setTimeout(() => resolve({ status: "budget-exceeded" }), budgetMs);
	});
	try {
		return await Promise.race([settled, expired]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}

async function captureTurnVisibilityFailureEvidence(page: Page) {
	let finalEvaluationError: string | undefined;
	try {
		await page.evaluate(turnContentIsVisible, {
			detailed: true,
			diagnosticCapture: true,
		});
	} catch (error) {
		finalEvaluationError = diagnosticError(error);
	}
	const evidence: TurnVisibilityBrowserEvidence = await page.evaluate(
		collectTurnVisibilityProbeEvidence,
		true,
	);
	return { evidence, finalEvaluationError };
}

/** Rendering assertions stay outside the cadence probe's critical path. */
export async function waitForVisibleTurnContent(page: Page) {
	const waitStartedAt = performance.now();
	let installation: {
		state: "pending" | "installed" | "failed";
		elapsedMs?: number;
		error?: string;
	} = { state: "pending" };
	const installationCompletion = page.evaluate(installTurnVisibilityProbe).then(
		() => {
			installation = {
				state: "installed",
				elapsedMs: performance.now() - waitStartedAt,
			};
		},
		(error) => {
			installation = {
				state: "failed",
				elapsedMs: performance.now() - waitStartedAt,
				error: diagnosticError(error),
			};
		},
	);
	let waitFailed = false;
	let waitError: unknown;
	let waitEndedAt = waitStartedAt;
	try {
		await page.waitForFunction(
			turnContentIsVisible,
			{},
			{
				timeout: visibleTurnContentTimeoutMs,
				polling: "raf",
			},
		);
		waitEndedAt = performance.now();
	} catch (error) {
		waitFailed = true;
		waitError = error;
		waitEndedAt = performance.now();
	}

	if (!waitFailed) {
		// The probe is diagnostic-only. Cleanup is bounded and reported, but never
		// turns a passing product assertion into a failure.
		const installationSettled = await settleDiagnostic(
			installationCompletion,
			1_000,
		);
		if (installationSettled.status !== "settled") {
			console.warn(
				"Turn visibility probe installation did not settle",
				installationSettled,
			);
		}
		const cleanup = await settleDiagnostic(
			page.evaluate(collectTurnVisibilityProbeEvidence, false),
			1_000,
		);
		if (cleanup.status !== "settled") {
			console.warn("Turn visibility probe cleanup did not settle", cleanup);
		}
		return;
	}

	const capture = await settleDiagnostic(
		captureTurnVisibilityFailureEvidence(page),
		diagnosticCaptureBudgetMs,
	);
	const browserEvidence =
		capture.status === "settled" ? capture.value.evidence : undefined;
	const captureOutcome = {
		status:
			capture.status === "settled"
				? ("captured" as const)
				: capture.status === "rejected"
					? ("rejected" as const)
					: ("budget-exceeded" as const),
		error: capture.status === "rejected" ? capture.error : undefined,
		finalEvaluationError:
			capture.status === "settled"
				? capture.value.finalEvaluationError
				: undefined,
	};
	try {
		const diagnostics = buildTurnVisibilityDiagnostics({
			deadlineMs: visibleTurnContentTimeoutMs,
			waitStartedAt,
			waitEndedAt,
			installation,
			capture: captureOutcome,
			browserEvidence,
			trackedEvents: turnVisibilityTrackedEvents(page),
		});
		const testInfo = playwrightTest.info();
		await testInfo.attach("turn-visibility-diagnostics", {
			body: JSON.stringify(
				{
					...diagnostics,
					test: {
						titlePath: testInfo.titlePath,
						project: testInfo.project.name,
						workerIndex: testInfo.workerIndex,
						retry: testInfo.retry,
					},
				},
				null,
				2,
			),
			contentType: "application/json",
		});
		if (waitError instanceof Error) {
			waitError.message = `${waitError.message}\nTurn visibility assessment: ${diagnostics.assessment.kind} (${diagnostics.assessment.summary.join("; ")}). See the turn-visibility-diagnostics attachment.`;
		}
	} catch (error) {
		// Evidence is diagnostic-only. A reporting failure must not replace the
		// product timeout that triggered it.
		console.warn("Failed to report turn visibility diagnostics", error);
	}
	throw waitError;
}

/**
 * The initial turn runway deliberately rejects navigation input until its
 * first leaves are prepared. The toolbar exposes that state publicly by
 * disabling its navigation controls.
 */
export async function waitForFlipBookNavigationInputReady(page: Page) {
	await expect(page.locator(".flipbook-toolbar-indicator")).toBeEnabled({
		timeout: flipBookMountTimeoutMs,
	});
}

/** Initial-entry synchronization for tests that inject turn input. */
export async function waitForInitialTurnInputReady(page: Page) {
	await waitForFlipBookNavigationInputReady(page);
	await waitForVisibleTurnContent(page);
}

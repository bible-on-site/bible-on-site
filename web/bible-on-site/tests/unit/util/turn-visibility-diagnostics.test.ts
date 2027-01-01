/** @jest-environment node */
import type { Page, Request } from "@playwright/test";
import {
	assessTurnVisibilityEvidence,
	buildTurnVisibilityDiagnostics,
	summarizeTurnVisibilityRaf,
	summarizeTurnVisibilityTimingEntries,
	trackTurnVisibilityPageEvidence,
	turnVisibilityTrackedEvents,
	type TurnVisibilityBrowserEvidence,
	type TurnVisibilitySnapshot,
} from "../../util/turn-visibility-diagnostics";

describe("summarizeTurnVisibilityRaf", () => {
	it("measures leading, intermittent, trailing, and callback scheduling gaps", () => {
		expect(
			summarizeTurnVisibilityRaf(
				[
					{ frameAt: 100, callbackAt: 120 },
					{ frameAt: 200, callbackAt: 225 },
					{ frameAt: 500, callbackAt: 540 },
				],
				0,
				700,
			),
		).toEqual({
			count: 3,
			firstCallbackDelayMs: 120,
			lastCallbackElapsedMs: 540,
			longestGapMs: 315,
			trailingSilenceMs: 160,
			maxFrameCallbackDelayMs: 40,
		});
	});

	it("treats a window without callbacks as silence", () => {
		expect(summarizeTurnVisibilityRaf([], 100, 700)).toEqual({
			count: 0,
			longestGapMs: 600,
			trailingSilenceMs: 600,
		});
	});
});

describe("summarizeTurnVisibilityTimingEntries", () => {
	it("totals blocking time and keeps the longest entries in order", () => {
		expect(
			summarizeTurnVisibilityTimingEntries(
				[
					{
						name: "long-animation-frame",
						startTime: 150,
						duration: 80,
						blockingDuration: 30,
					},
					{
						name: "long-animation-frame",
						startTime: 100,
						duration: 120,
						blockingDuration: 70,
					},
				],
				100,
			),
		).toEqual({
			count: 2,
			totalDurationMs: 200,
			totalBlockingDurationMs: 100,
			longest: [
				{
					name: "long-animation-frame",
					startTime: 100,
					duration: 120,
					blockingDuration: 70,
					startElapsedMs: 0,
				},
				{
					name: "long-animation-frame",
					startTime: 150,
					duration: 80,
					blockingDuration: 30,
					startElapsedMs: 50,
				},
			],
		});
	});
});

describe("assessTurnVisibilityEvidence", () => {
	const activePolling = {
		probePresent: true,
		deadlineMs: 5_000,
		waitClockStartedAt: 1_000,
		predicateCount: 49,
		predicateLastAt: 5_900,
		longestPollGapMs: 100,
		longestRafGapMs: 100,
	};

	it("classifies continuous polling with hidden content as late content", () => {
		expect(
			assessTurnVisibilityEvidence({
				...activePolling,
				finalVisible: false,
			}).kind,
		).toBe("late-content-likely");
	});

	it("classifies content that appears after the deadline separately", () => {
		expect(
			assessTurnVisibilityEvidence({
				...activePolling,
				finalVisible: true,
			}).kind,
		).toBe("content-ready-after-deadline");
	});

	it("does not let one post-deadline frame erase a multi-second scheduling gap", () => {
		expect(
			assessTurnVisibilityEvidence({
				...activePolling,
				predicateCount: 2,
				predicateLastAt: 6_050,
				longestPollGapMs: 2_000,
				longestRafGapMs: 100,
				finalVisible: false,
			}).kind,
		).toBe("mixed-scheduling-and-content-evidence");
	});

	it("classifies late-visible content with discontinuous polling as scheduling starvation", () => {
		expect(
			assessTurnVisibilityEvidence({
				...activePolling,
				predicateLastAt: 3_000,
				longestPollGapMs: 2_000,
				finalVisible: true,
			}).kind,
		).toBe("scheduling-starvation-likely");
	});

	it("reports insufficient evidence when the browser probe or final state is missing", () => {
		expect(
			assessTurnVisibilityEvidence({
				...activePolling,
				probePresent: false,
				finalVisible: false,
			}).kind,
		).toBe("insufficient-browser-evidence");
		expect(
			assessTurnVisibilityEvidence({
				...activePolling,
				finalVisible: undefined,
			}).kind,
		).toBe("insufficient-browser-evidence");
	});
});

function snapshot(contentVisible: boolean): TurnVisibilitySnapshot {
	return {
		at: 6_100,
		readyState: "complete",
		visibilityState: "visible",
		url: "/929/1",
		bookPresent: true,
		currentPages: 2,
		flippingPages: 0,
		contentVisible,
		pages: [
			{
				pageIndex: "1",
				className: "page current-page",
				hasContent: true,
				textLength: contentVisible ? 100 : 0,
				visible: contentVisible,
			},
			{
				pageIndex: "2",
				className: "page current-page",
				hasContent: true,
				textLength: contentVisible ? 100 : 0,
				visible: contentVisible,
			},
		],
	};
}

function browserEvidence(args: {
	predicateAts: number[];
	rafCallbackAts: number[];
	finalVisible: boolean;
}): TurnVisibilityBrowserEvidence {
	return {
		probePresent: true,
		endedAt: 6_100,
		probe: {
			startedAt: 1_001,
			rafCallbackCount: args.rafCallbackAts.length,
			rafSamples: args.rafCallbackAts.map((callbackAt) => ({
				frameAt: callbackAt - 5,
				callbackAt,
			})),
			predicateCount: args.predicateAts.length,
			predicateAts: args.predicateAts,
			predicateFirstAt: args.predicateAts[0],
			predicateLastAt: args.predicateAts.at(-1),
			predicateLastResult: false,
			predicateTransitions: [],
			predicateTransitionOverflow: 0,
			visibilityChanges: [],
			longTasksSupported: true,
			longAnimationFramesSupported: true,
			longTasks: [],
			longAnimationFrames: [],
			longTasksOverflow: 0,
			longAnimationFramesOverflow: 0,
		},
		finalSnapshot: snapshot(args.finalVisible),
		resourceEntryCount: 0,
		resources: [],
	};
}

describe("trackTurnVisibilityPageEvidence", () => {
	type Listener = (...args: unknown[]) => void;

	function mockPage() {
		const listeners = new Map<string, Listener[]>();
		const page = {
			on(event: string, listener: Listener) {
				const eventListeners = listeners.get(event) ?? [];
				eventListeners.push(listener);
				listeners.set(event, eventListeners);
			},
		} as unknown as Page;
		return {
			page,
			listeners,
			emit(event: string, ...args: unknown[]) {
				for (const listener of listeners.get(event) ?? []) listener(...args);
			},
		};
	}

	function request(url: string, errorText?: string) {
		return {
			method: () => "GET",
			url: () => url,
			resourceType: () => "fetch",
			headers: () => ({}),
			failure: () => (errorText ? { errorText } : null),
		} as unknown as Request;
	}

	it("passively records console, page-error, and request lifecycle evidence once", () => {
		const { page, listeners, emit } = mockPage();
		trackTurnVisibilityPageEvidence(page);
		trackTurnVisibilityPageEvidence(page);
		expect(listeners.get("request")).toHaveLength(1);

		emit("console", {
			type: () => "error",
			text: () => "reader failed",
			location: () => ({
				url: "http://localhost/929/1",
				lineNumber: 1,
				columnNumber: 2,
			}),
		});
		emit("console", {
			type: () => "debug",
			text: () => "noise",
			location: () => ({ url: "", lineNumber: 0, columnNumber: 0 }),
		});
		emit("pageerror", new Error("hydration failed"));

		const finished = request("http://localhost/generated/sefarim/929.json");
		emit("request", finished);
		emit("response", { status: () => 200, request: () => finished });
		emit("requestfinished", finished);
		const failed = request(
			"http://localhost/_next/static/chunks/sefer.js",
			"net::ERR_FAILED",
		);
		emit("request", failed);
		emit("requestfailed", failed);
		const pending = request("http://localhost/generated/sefarim/930.json");
		emit("request", pending);

		const events = turnVisibilityTrackedEvents(page);
		expect(events.consoleMessages).toHaveLength(1);
		expect(events.consoleMessages[0]).toEqual(
			expect.objectContaining({ type: "error", text: "reader failed" }),
		);
		expect(events.pageErrors).toHaveLength(1);
		expect(events.pageErrors[0].message).toBe("hydration failed");
		expect(events.completedRequests).toHaveLength(2);
		expect(events.completedRequests[0]).toEqual(
			expect.objectContaining({
				url: "http://localhost/generated/sefarim/929.json",
				status: 200,
			}),
		);
		expect(events.completedRequests[0].finishedAt).toEqual(expect.any(Number));
		expect(events.completedRequests[1].failure).toBe("net::ERR_FAILED");
		expect([...events.openRequests.values()]).toEqual([
			expect.objectContaining({
				url: "http://localhost/generated/sefarim/930.json",
			}),
		]);
	});
});

describe("buildTurnVisibilityDiagnostics", () => {
	it("assesses polling inside the unchanged deadline rather than post-timeout callbacks", () => {
		const inDeadlineAts = Array.from(
			{ length: 49 },
			(_, index) => 1_100 + index * 100,
		);
		const diagnostics = buildTurnVisibilityDiagnostics({
			deadlineMs: 5_000,
			waitStartedAt: 10_000,
			waitEndedAt: 15_005,
			installation: { state: "installed", elapsedMs: 2 },
			capture: { status: "captured" },
			browserEvidence: browserEvidence({
				predicateAts: [...inDeadlineAts, 6_040],
				rafCallbackAts: [...inDeadlineAts, 6_040],
				finalVisible: false,
			}),
		});

		expect(diagnostics.assessment.kind).toBe("late-content-likely");
		expect(diagnostics.raf?.count).toBe(49);
		expect(diagnostics.raf?.callbackCount).toBe(50);
		expect(diagnostics.predicate?.countInDeadlineWindow).toBe(49);
		expect(diagnostics.predicate?.count).toBe(50);
		expect(diagnostics.predicate?.lastInDeadlineWindowElapsedMs).toBe(4_900);
	});

	it("keeps overlapping network requests and post-deadline first-attempt evidence", () => {
		const pendingRequest = {} as Request;
		const diagnostics = buildTurnVisibilityDiagnostics({
			deadlineMs: 5_000,
			waitStartedAt: 10_000,
			waitEndedAt: 15_000,
			installation: { state: "installed", elapsedMs: 2 },
			capture: { status: "captured" },
			trackedEvents: {
				consoleMessages: [
					{ at: 11_000, type: "error", text: "reader failed" },
					{ at: 16_000, type: "error", text: "after the failed attempt" },
				],
				pageErrors: [{ at: 12_000, message: "hydration failed" }],
				openRequests: new Map([
					[
						pendingRequest,
						{
							method: "GET",
							url: "http://localhost/generated/sefarim/929.json",
							resourceType: "fetch",
							startedAt: 9_500,
						},
					],
				]),
				completedRequests: [
					{
						method: "GET",
						url: "http://localhost/generated/sefarim/928.json",
						resourceType: "fetch",
						startedAt: 8_000,
						finishedAt: 9_000,
						status: 200,
					},
					{
						method: "GET",
						url: "http://localhost/_next/static/chunks/sefer.js",
						resourceType: "script",
						startedAt: 9_800,
						finishedAt: 12_000,
						status: 200,
					},
					{
						method: "POST",
						url: "http://localhost/929/1",
						resourceType: "fetch",
						nextAction: "summary-action-id",
						startedAt: 15_100,
						finishedAt: 15_400,
						status: 200,
					},
				],
			},
		});

		expect(diagnostics.consoleMessages).toEqual([
			{
				at: 11_000,
				type: "error",
				text: "reader failed",
				elapsedMs: 1_000,
			},
			{
				at: 16_000,
				type: "error",
				text: "after the failed attempt",
				elapsedMs: 6_000,
			},
		]);
		expect(diagnostics.pageErrors).toEqual([
			{ at: 12_000, message: "hydration failed", elapsedMs: 2_000 },
		]);
		expect(
			diagnostics.activation.requestsAroundWait.map((request) => ({
				url: request.url,
				nextAction: request.nextAction,
				startedElapsedMs: request.startedElapsedMs,
				finishedElapsedMs: request.finishedElapsedMs,
				pendingAtDeadline: request.pendingAtDeadline,
				incompleteAtCapture: request.incompleteAtCapture,
			})),
		).toEqual([
			{
				url: "http://localhost/generated/sefarim/929.json",
				startedElapsedMs: -500,
				finishedElapsedMs: undefined,
				pendingAtDeadline: true,
				incompleteAtCapture: true,
			},
			{
				url: "http://localhost/_next/static/chunks/sefer.js",
				startedElapsedMs: -200,
				finishedElapsedMs: 2_000,
				pendingAtDeadline: false,
				incompleteAtCapture: false,
			},
			{
				url: "http://localhost/929/1",
				nextAction: "summary-action-id",
				startedElapsedMs: 5_100,
				finishedElapsedMs: 5_400,
				pendingAtDeadline: false,
				incompleteAtCapture: false,
			},
		]);
	});
});

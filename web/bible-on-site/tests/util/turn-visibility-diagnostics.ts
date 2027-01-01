import type { Page, Request } from "@playwright/test";

export interface TurnVisibilityPageSnapshot {
	pageIndex?: string;
	className: string;
	hasContent: boolean;
	textLength: number;
	visible: boolean;
	style?: {
		display: string;
		visibility: string;
		opacity: string;
	};
	rect?: {
		x: number;
		y: number;
		width: number;
		height: number;
	};
}

export interface TurnVisibilitySnapshot {
	at: number;
	readyState: string;
	visibilityState: string;
	url: string;
	bookPresent: boolean;
	currentPages: number;
	flippingPages: number;
	contentVisible: boolean;
	pages: TurnVisibilityPageSnapshot[];
}

export interface TurnVisibilityPredicateTransition {
	at: number;
	result: boolean;
	state: string;
	snapshot: TurnVisibilitySnapshot;
}

export interface TurnVisibilityRafSample {
	/** rAF's scheduled frame timestamp. */
	frameAt: number;
	/** When the callback actually ran on the same clock. */
	callbackAt: number;
}

export interface TurnVisibilityLongEntry {
	name: string;
	startTime: number;
	duration: number;
	blockingDuration?: number;
	renderStart?: number;
	styleAndLayoutStart?: number;
	scripts?: {
		invoker?: string;
		invokerType?: string;
		sourceURL?: string;
		sourceFunctionName?: string;
		duration?: number;
		forcedStyleAndLayoutDuration?: number;
	}[];
}

export interface TurnVisibilityNavigationEvidence {
	type: string;
	startTime: number;
	fetchStart: number;
	responseStart: number;
	responseEnd: number;
	domInteractive: number;
	domContentLoadedEventEnd: number;
	domComplete: number;
	loadEventStart: number;
	loadEventEnd: number;
	duration: number;
	transferSize: number;
	encodedBodySize: number;
	decodedBodySize: number;
}

export interface TurnVisibilityResourceEvidence {
	name: string;
	initiatorType: string;
	startTime: number;
	responseStart: number;
	responseEnd: number;
	duration: number;
	transferSize: number;
	encodedBodySize: number;
	decodedBodySize: number;
	nextHopProtocol: string;
	renderBlockingStatus?: string;
	responseStatus?: number;
}

export interface TurnVisibilityProbeEvidence {
	startedAt: number;
	rafCallbackCount: number;
	rafSamples: TurnVisibilityRafSample[];
	predicateCount: number;
	predicateAts: number[];
	predicateFirstAt?: number;
	predicateLastAt?: number;
	predicateLastResult?: boolean;
	predicateTransitions: TurnVisibilityPredicateTransition[];
	predicateTransitionOverflow: number;
	lastPredicateSnapshot?: TurnVisibilitySnapshot;
	visibilityChanges: { at: number; state: string }[];
	longTasksSupported: boolean;
	longAnimationFramesSupported: boolean;
	longTasks: TurnVisibilityLongEntry[];
	longAnimationFrames: TurnVisibilityLongEntry[];
	longTasksOverflow: number;
	longAnimationFramesOverflow: number;
}

export interface TurnVisibilityBrowserEvidence {
	probePresent: boolean;
	endedAt: number;
	probe?: TurnVisibilityProbeEvidence;
	finalSnapshot?: TurnVisibilitySnapshot;
	navigation?: TurnVisibilityNavigationEvidence;
	resourceEntryCount: number;
	resources: TurnVisibilityResourceEvidence[];
}

interface TurnVisibilityBrowserProbe {
	startedAt: number;
	raf: number;
	rafCallbackCount: number;
	rafSamples: TurnVisibilityRafSample[];
	predicateCount: number;
	predicateAts: number[];
	predicateFirstAt?: number;
	predicateLastAt?: number;
	predicateLastResult?: boolean;
	predicateTransitions: TurnVisibilityPredicateTransition[];
	predicateTransitionOverflow: number;
	lastPredicateSnapshot?: TurnVisibilitySnapshot;
	lastPredicateSignature?: string;
	visibilityChanges: { at: number; state: string }[];
	visibilityListener: () => void;
	longTasksSupported: boolean;
	longAnimationFramesSupported: boolean;
	longTasks: PerformanceEntry[];
	longAnimationFrames: PerformanceEntry[];
	longTasksOverflow: number;
	longAnimationFramesOverflow: number;
	observers: {
		type: "longtask" | "long-animation-frame";
		observer: PerformanceObserver;
	}[];
	recordPredicate: (snapshot: TurnVisibilitySnapshot) => void;
}

declare global {
	interface Window {
		__seferTurnVisibilityProbe?: TurnVisibilityBrowserProbe;
		__seferTurnVisibilityLastSnapshot?: TurnVisibilitySnapshot;
	}
}

const MAX_TRACKED_MESSAGES = 50;
const MAX_COMPLETED_REQUESTS = 100;

/**
 * Install a passive frame/visibility probe in the page. The probe is active
 * only for the duration of one visible-content wait; it records facts and
 * never changes the visibility invariant or its deadline.
 */
export function installTurnVisibilityProbe() {
	// These caps must live inside the evaluated function: Playwright serializes
	// the function body without module-scope constants.
	const maxRafSamples = 1_000;
	const maxPredicateSamples = 1_000;
	const maxPredicateTransitions = 20;
	const maxLongEntries = 100;
	const previous = window.__seferTurnVisibilityProbe;
	if (previous) {
		cancelAnimationFrame(previous.raf);
		document.removeEventListener(
			"visibilitychange",
			previous.visibilityListener,
		);
		for (const { observer } of previous.observers) observer.disconnect();
	}
	const probe: TurnVisibilityBrowserProbe = {
		startedAt: performance.now(),
		raf: 0,
		rafCallbackCount: 0,
		rafSamples: [],
		predicateCount: 0,
		predicateAts: [],
		predicateTransitions: [],
		predicateTransitionOverflow: 0,
		visibilityChanges: [],
		visibilityListener: () => {
			probe.visibilityChanges.push({
				at: performance.now(),
				state: document.visibilityState,
			});
		},
		longTasksSupported: false,
		longAnimationFramesSupported: false,
		longTasks: [],
		longAnimationFrames: [],
		longTasksOverflow: 0,
		longAnimationFramesOverflow: 0,
		observers: [],
		recordPredicate: (snapshot) => {
			const previousResult = probe.predicateLastResult;
			probe.predicateCount += 1;
			if (probe.predicateAts.length < maxPredicateSamples) {
				probe.predicateAts.push(snapshot.at);
			}
			probe.predicateFirstAt ??= snapshot.at;
			probe.predicateLastAt = snapshot.at;
			probe.predicateLastResult = snapshot.contentVisible;
			probe.lastPredicateSnapshot = snapshot;
			const state = [
				snapshot.readyState,
				snapshot.visibilityState,
				snapshot.currentPages,
				snapshot.flippingPages,
				...snapshot.pages.map(
					(page) =>
						`${page.pageIndex ?? "?"}:${page.hasContent ? "c" : "x"}${page.textLength}:${page.visible ? "v" : "h"}`,
				),
			].join("|");
			if (
				probe.predicateCount === 1 ||
				state !== probe.lastPredicateSignature ||
				snapshot.contentVisible !== previousResult
			) {
				if (probe.predicateTransitions.length < maxPredicateTransitions) {
					probe.predicateTransitions.push({
						at: snapshot.at,
						result: snapshot.contentVisible,
						state,
						snapshot,
					});
				} else {
					probe.predicateTransitionOverflow += 1;
				}
			}
			probe.lastPredicateSignature = state;
		},
	};
	window.__seferTurnVisibilityProbe = probe;
	window.__seferTurnVisibilityLastSnapshot = undefined;

	const supportedEntryTypes =
		typeof PerformanceObserver === "function"
			? PerformanceObserver.supportedEntryTypes
			: [];
	for (const type of ["longtask", "long-animation-frame"] as const) {
		const supported = supportedEntryTypes.includes(type);
		if (type === "longtask") probe.longTasksSupported = supported;
		else probe.longAnimationFramesSupported = supported;
		if (!supported) continue;
		const observer = new PerformanceObserver((entries) => {
			const target =
				type === "longtask" ? probe.longTasks : probe.longAnimationFrames;
			for (const entry of entries.getEntries()) {
				if (target.length < maxLongEntries) target.push(entry);
				else if (type === "longtask") probe.longTasksOverflow += 1;
				else probe.longAnimationFramesOverflow += 1;
			}
		});
		observer.observe({ type, buffered: true });
		probe.observers.push({ type, observer });
	}
	document.addEventListener("visibilitychange", probe.visibilityListener);
	const tick = (frameAt: number) => {
		if (window.__seferTurnVisibilityProbe !== probe) return;
		probe.rafCallbackCount += 1;
		if (probe.rafSamples.length < maxRafSamples) {
			probe.rafSamples.push({ frameAt, callbackAt: performance.now() });
		}
		probe.raf = requestAnimationFrame(tick);
	};
	probe.raf = requestAnimationFrame(tick);
}

/**
 * Collect and dismantle the passive probe. This runs in the page and must be
 * self-contained because Playwright serializes evaluated functions.
 */
export function collectTurnVisibilityProbeEvidence(
	includeEvidence: boolean,
): TurnVisibilityBrowserEvidence {
	// Keep every helper and cap inside this serialized function body.
	const maxLongEntries = 100;
	const maxResourceEntries = 80;
	const probe = window.__seferTurnVisibilityProbe;
	const endedAt = performance.now();
	if (probe) {
		cancelAnimationFrame(probe.raf);
		document.removeEventListener("visibilitychange", probe.visibilityListener);
		for (const { type, observer } of probe.observers) {
			const target =
				type === "longtask" ? probe.longTasks : probe.longAnimationFrames;
			for (const entry of observer.takeRecords()) {
				if (target.length < maxLongEntries) target.push(entry);
				else if (type === "longtask") probe.longTasksOverflow += 1;
				else probe.longAnimationFramesOverflow += 1;
			}
			observer.disconnect();
		}
		window.__seferTurnVisibilityProbe = undefined;
	}
	if (!includeEvidence) {
		return {
			probePresent: Boolean(probe),
			endedAt,
			resourceEntryCount: 0,
			resources: [],
		};
	}

	const serializeLongEntry = (entry: PerformanceEntry) => {
		const serialized = entry.toJSON() as TurnVisibilityLongEntry;
		if (!serialized.scripts || serialized.scripts.length <= 8)
			return serialized;
		return {
			...serialized,
			scripts: [...serialized.scripts]
				.sort((left, right) => (right.duration ?? 0) - (left.duration ?? 0))
				.slice(0, 8),
		};
	};

	const navigationEntry = performance.getEntriesByType("navigation")[0] as
		| PerformanceNavigationTiming
		| undefined;
	const navigation = navigationEntry?.toJSON() as
		| TurnVisibilityNavigationEvidence
		| undefined;
	const resourceEntries = performance.getEntriesByType(
		"resource",
	) as PerformanceResourceTiming[];
	const resources = resourceEntries
		.sort((left, right) => right.responseEnd - left.responseEnd)
		.slice(0, maxResourceEntries)
		.map((entry) => entry.toJSON() as TurnVisibilityResourceEvidence);

	return {
		probePresent: Boolean(probe),
		endedAt,
		probe: probe
			? {
					startedAt: probe.startedAt,
					rafCallbackCount: probe.rafCallbackCount,
					rafSamples: probe.rafSamples,
					predicateCount: probe.predicateCount,
					predicateAts: probe.predicateAts,
					predicateFirstAt: probe.predicateFirstAt,
					predicateLastAt: probe.predicateLastAt,
					predicateLastResult: probe.predicateLastResult,
					predicateTransitions: probe.predicateTransitions,
					predicateTransitionOverflow: probe.predicateTransitionOverflow,
					lastPredicateSnapshot: probe.lastPredicateSnapshot,
					visibilityChanges: probe.visibilityChanges,
					longTasksSupported: probe.longTasksSupported,
					longAnimationFramesSupported: probe.longAnimationFramesSupported,
					longTasks: probe.longTasks.map(serializeLongEntry),
					longAnimationFrames:
						probe.longAnimationFrames.map(serializeLongEntry),
					longTasksOverflow: probe.longTasksOverflow,
					longAnimationFramesOverflow: probe.longAnimationFramesOverflow,
				}
			: undefined,
		finalSnapshot: window.__seferTurnVisibilityLastSnapshot,
		navigation,
		resourceEntryCount: resourceEntries.length,
		resources,
	};
}

interface TurnVisibilityConsoleMessage {
	at: number;
	type: string;
	text: string;
	location?: { url: string; lineNumber: number; columnNumber: number };
}

interface TurnVisibilityPageError {
	at: number;
	message: string;
	stack?: string;
}

interface TurnVisibilityRequestRecord {
	method: string;
	url: string;
	resourceType: string;
	nextAction?: string;
	startedAt: number;
	finishedAt?: number;
	status?: number;
	failure?: string;
}

interface TurnVisibilityTrackedEvents {
	consoleMessages: TurnVisibilityConsoleMessage[];
	pageErrors: TurnVisibilityPageError[];
	openRequests: Map<Request, TurnVisibilityRequestRecord>;
	completedRequests: TurnVisibilityRequestRecord[];
}

const trackedPages = new WeakMap<Page, TurnVisibilityTrackedEvents>();

function pushRecent<T>(items: T[], item: T, limit: number) {
	items.push(item);
	if (items.length > limit) items.shift();
}

/**
 * Network and console evidence must exist before the five-second wait starts:
 * the scripture JSON and lazy chunks are commonly already in flight by then.
 * The shared Playwright context fixture installs these passive listeners when
 * each page is created; the wait itself only reads the bounded records.
 */
export function trackTurnVisibilityPageEvidence(page: Page) {
	if (trackedPages.has(page)) return;
	const events: TurnVisibilityTrackedEvents = {
		consoleMessages: [],
		pageErrors: [],
		openRequests: new Map(),
		completedRequests: [],
	};
	trackedPages.set(page, events);
	page.on("console", (message) => {
		if (!["error", "warning"].includes(message.type())) return;
		pushRecent(
			events.consoleMessages,
			{
				at: performance.now(),
				type: message.type(),
				text: message.text(),
				location: message.location(),
			},
			MAX_TRACKED_MESSAGES,
		);
	});
	page.on("pageerror", (error) => {
		pushRecent(
			events.pageErrors,
			{
				at: performance.now(),
				message: error.message,
				stack: error.stack,
			},
			MAX_TRACKED_MESSAGES,
		);
	});
	page.on("request", (request) => {
		events.openRequests.set(request, {
			method: request.method(),
			url: request.url(),
			resourceType: request.resourceType(),
			nextAction: request.headers()["next-action"],
			startedAt: performance.now(),
		});
	});
	page.on("response", (response) => {
		const record = events.openRequests.get(response.request());
		if (record) record.status = response.status();
	});
	const completeRequest = (request: Request, failure?: string) => {
		const record = events.openRequests.get(request);
		if (!record) return;
		events.openRequests.delete(request);
		record.finishedAt = performance.now();
		if (failure) record.failure = failure;
		pushRecent(events.completedRequests, record, MAX_COMPLETED_REQUESTS);
	};
	page.on("requestfinished", (request) => completeRequest(request));
	page.on("requestfailed", (request) =>
		completeRequest(request, request.failure()?.errorText ?? "unknown"),
	);
}

export function turnVisibilityTrackedEvents(page: Page) {
	trackTurnVisibilityPageEvidence(page);
	const events = trackedPages.get(page);
	if (!events) throw new Error("Turn visibility event tracking missing");
	return events;
}

function roundMs(value: number) {
	return Math.round(value * 100) / 100 + 0;
}

function elapsedMs(value: number | undefined, relativeTo: number | undefined) {
	if (value === undefined || relativeTo === undefined) return undefined;
	return roundMs(value - relativeTo);
}

export function summarizeTurnVisibilityRaf(
	samples: TurnVisibilityRafSample[],
	startedAt: number,
	endedAt: number,
) {
	if (samples.length === 0) {
		return {
			count: 0,
			longestGapMs: roundMs(Math.max(0, endedAt - startedAt)),
			trailingSilenceMs: roundMs(Math.max(0, endedAt - startedAt)),
		};
	}
	const first = samples[0].callbackAt;
	const last = samples.at(-1)?.callbackAt ?? first;
	let longestGap = Math.max(0, first - startedAt);
	for (let index = 1; index < samples.length; index++) {
		longestGap = Math.max(
			longestGap,
			samples[index].callbackAt - samples[index - 1].callbackAt,
		);
	}
	const trailingSilence = Math.max(0, endedAt - last);
	longestGap = Math.max(longestGap, trailingSilence);
	return {
		count: samples.length,
		firstCallbackDelayMs: roundMs(first - startedAt),
		lastCallbackElapsedMs: roundMs(last - startedAt),
		longestGapMs: roundMs(longestGap),
		trailingSilenceMs: roundMs(trailingSilence),
		maxFrameCallbackDelayMs: roundMs(
			Math.max(...samples.map((sample) => sample.callbackAt - sample.frameAt)),
		),
	};
}

export function summarizeTurnVisibilityTimingEntries(
	entries: TurnVisibilityLongEntry[],
	relativeTo: number,
) {
	const totalDuration = entries.reduce(
		(total, entry) => total + entry.duration,
		0,
	);
	const totalBlocking = entries.reduce(
		(total, entry) => total + (entry.blockingDuration ?? 0),
		0,
	);
	return {
		count: entries.length,
		totalDurationMs: roundMs(totalDuration),
		totalBlockingDurationMs: roundMs(totalBlocking),
		longest: [...entries]
			.sort((left, right) => right.duration - left.duration)
			.slice(0, 5)
			.map((entry) => ({
				...entry,
				startElapsedMs: roundMs(entry.startTime - relativeTo),
			})),
	};
}

const ACTIVE_POLLING_WINDOW_MS = 500;

export function assessTurnVisibilityEvidence(args: {
	probePresent: boolean;
	deadlineMs: number;
	waitClockStartedAt?: number;
	predicateCount?: number;
	predicateLastAt?: number;
	longestPollGapMs?: number;
	longestRafGapMs?: number;
	finalVisible?: boolean;
}) {
	const facts = [
		`predicatePolls=${args.predicateCount ?? "unknown"}`,
		`contentVisibleAfterDeadline=${
			args.finalVisible === undefined ? "unknown" : args.finalVisible
		}`,
	];
	if (!args.probePresent || args.waitClockStartedAt === undefined) {
		return {
			kind: "insufficient-browser-evidence",
			summary: [...facts, "the passive browser probe did not install"],
		};
	}
	if (args.finalVisible === undefined) {
		return {
			kind: "insufficient-browser-evidence",
			summary: [...facts, "the post-deadline content state is unavailable"],
		};
	}
	const lastPollElapsedMs =
		args.predicateLastAt === undefined
			? undefined
			: args.predicateLastAt - args.waitClockStartedAt;
	facts.push(
		`lastPollElapsedMs=${
			lastPollElapsedMs === undefined ? "none" : roundMs(lastPollElapsedMs)
		}`,
		`longestPollGapMs=${
			args.longestPollGapMs === undefined
				? "unknown"
				: roundMs(args.longestPollGapMs)
		}`,
		`longestRafGapMs=${
			args.longestRafGapMs === undefined
				? "unknown"
				: roundMs(args.longestRafGapMs)
		}`,
	);
	// This is a classification hint only: it never changes the wait. Polling
	// must both reach the deadline and remain continuous inside it; one frame
	// that happens to land after five seconds does not disprove a multi-second
	// scheduling gap. The predicate timestamps are decisive; the independent
	// rAF probe is corroborating scheduler evidence.
	const pollingReachedDeadline =
		lastPollElapsedMs !== undefined &&
		args.deadlineMs - lastPollElapsedMs <= ACTIVE_POLLING_WINDOW_MS &&
		args.longestPollGapMs !== undefined &&
		args.longestPollGapMs <= ACTIVE_POLLING_WINDOW_MS;
	if (args.finalVisible && !pollingReachedDeadline) {
		return {
			kind: "scheduling-starvation-likely",
			summary: [
				...facts,
				"content was visible after the deadline, but polling stopped well before it",
			],
		};
	}
	if (!args.finalVisible && pollingReachedDeadline) {
		return {
			kind: "late-content-likely",
			summary: [
				...facts,
				"raf polling remained active through the deadline while content stayed hidden/incomplete",
			],
		};
	}
	if (args.finalVisible) {
		return {
			kind: "content-ready-after-deadline",
			summary: [
				...facts,
				"content became visible only after the deadline or too late to be polled",
			],
		};
	}
	return {
		kind: "mixed-scheduling-and-content-evidence",
		summary: [
			...facts,
			"content was still not visible and polling did not cover the whole deadline",
		],
	};
}

export function buildTurnVisibilityDiagnostics(args: {
	deadlineMs: number;
	waitStartedAt: number;
	waitEndedAt: number;
	installation: {
		state: "pending" | "installed" | "failed";
		elapsedMs?: number;
		error?: string;
	};
	capture: {
		status: "captured" | "rejected" | "budget-exceeded";
		error?: string;
		finalEvaluationError?: string;
	};
	browserEvidence?: TurnVisibilityBrowserEvidence;
	trackedEvents?: TurnVisibilityTrackedEvents;
}) {
	const waitElapsedMs = roundMs(args.waitEndedAt - args.waitStartedAt);
	const probe = args.browserEvidence?.probe;
	// The browser probe and Node listener share real time but not an epoch.
	// Half the installation round trip is the standard clock-sync estimate for
	// the outbound delay; exact alignment is impossible, and the classification
	// therefore uses a conservative half-second continuity window rather than
	// individual milliseconds.
	const installElapsedMs = args.installation.elapsedMs ?? 0;
	const estimatedInstallOutboundMs = installElapsedMs / 2;
	const waitBrowserStartedAt =
		probe === undefined
			? undefined
			: probe.startedAt - estimatedInstallOutboundMs;
	const waitBrowserDeadlineAt =
		waitBrowserStartedAt === undefined
			? undefined
			: waitBrowserStartedAt + args.deadlineMs;
	const diagnosticWindowEndAt =
		waitBrowserDeadlineAt === undefined
			? undefined
			: Math.min(
					args.browserEvidence?.endedAt ?? waitBrowserDeadlineAt,
					waitBrowserDeadlineAt,
				);
	const rafWindowSamples =
		probe && diagnosticWindowEndAt !== undefined
			? probe.rafSamples.filter(
					(sample) => sample.callbackAt <= diagnosticWindowEndAt,
				)
			: [];
	const predicateAtsInWindow =
		probe && diagnosticWindowEndAt !== undefined
			? probe.predicateAts.filter((at) => at <= diagnosticWindowEndAt)
			: [];
	const raf =
		probe &&
		waitBrowserStartedAt !== undefined &&
		diagnosticWindowEndAt !== undefined
			? summarizeTurnVisibilityRaf(
					rafWindowSamples,
					waitBrowserStartedAt,
					diagnosticWindowEndAt,
				)
			: undefined;
	const predicateRhythm =
		probe &&
		waitBrowserStartedAt !== undefined &&
		diagnosticWindowEndAt !== undefined
			? summarizeTurnVisibilityRaf(
					predicateAtsInWindow.map((at) => ({
						frameAt: at,
						callbackAt: at,
					})),
					waitBrowserStartedAt,
					diagnosticWindowEndAt,
				)
			: undefined;
	const finalVisible = args.browserEvidence?.finalSnapshot?.contentVisible;
	const assessment = assessTurnVisibilityEvidence({
		probePresent:
			args.browserEvidence?.probePresent === true && probe !== undefined,
		deadlineMs: args.deadlineMs,
		waitClockStartedAt: waitBrowserStartedAt,
		predicateCount: predicateAtsInWindow.length,
		predicateLastAt: predicateAtsInWindow.at(-1),
		longestPollGapMs: predicateRhythm?.longestGapMs,
		longestRafGapMs: raf?.longestGapMs,
		finalVisible,
	});
	const overlappingRequests = args.trackedEvents
		? [
				...args.trackedEvents.completedRequests,
				...args.trackedEvents.openRequests.values(),
			]
				.filter(
					(request) =>
						(request.finishedAt ?? Number.POSITIVE_INFINITY) >=
						args.waitStartedAt,
				)
				.sort((left, right) => left.startedAt - right.startedAt)
				.map((request) => ({
					method: request.method,
					url: request.url,
					resourceType: request.resourceType,
					nextAction: request.nextAction,
					status: request.status,
					failure: request.failure,
					startedElapsedMs: elapsedMs(request.startedAt, args.waitStartedAt),
					finishedElapsedMs: elapsedMs(request.finishedAt, args.waitStartedAt),
					pendingAtDeadline:
						request.startedAt <= args.waitEndedAt &&
						(request.finishedAt === undefined ||
							request.finishedAt > args.waitEndedAt),
					incompleteAtCapture: request.finishedAt === undefined,
				}))
		: [];
	return {
		schemaVersion: 1,
		deadlineMs: args.deadlineMs,
		waitElapsedMs,
		assessment,
		capture: {
			...args.capture,
			installation: args.installation,
		},
		raf: raf
			? {
					...raf,
					callbackCount: probe?.rafCallbackCount ?? raf.count,
					truncatedSamples:
						(probe?.rafCallbackCount ?? 0) - (probe?.rafSamples.length ?? 0),
					samples: probe?.rafSamples ?? [],
				}
			: undefined,
		predicate: probe
			? {
					count: probe.predicateCount,
					countInDeadlineWindow: predicateAtsInWindow.length,
					ats: probe.predicateAts,
					firstElapsedMs: elapsedMs(
						probe.predicateFirstAt,
						waitBrowserStartedAt,
					),
					lastElapsedMs: elapsedMs(probe.predicateLastAt, waitBrowserStartedAt),
					lastInDeadlineWindowElapsedMs: elapsedMs(
						predicateAtsInWindow.at(-1),
						waitBrowserStartedAt,
					),
					lastResult: probe.predicateLastResult,
					deadlineWindow: predicateRhythm,
					transitions: probe.predicateTransitions,
					transitionOverflow: probe.predicateTransitionOverflow,
					lastSnapshot: probe.lastPredicateSnapshot,
				}
			: undefined,
		finalSnapshot: args.browserEvidence?.finalSnapshot,
		activation: {
			navigation: args.browserEvidence?.navigation
				? {
						...args.browserEvidence.navigation,
						responseEndElapsedMs: elapsedMs(
							args.browserEvidence.navigation.responseEnd,
							waitBrowserStartedAt,
						),
						domContentLoadedElapsedMs: elapsedMs(
							args.browserEvidence.navigation.domContentLoadedEventEnd,
							waitBrowserStartedAt,
						),
						loadEventEndElapsedMs: elapsedMs(
							args.browserEvidence.navigation.loadEventEnd,
							waitBrowserStartedAt,
						),
					}
				: undefined,
			resourceEntryCount: args.browserEvidence?.resourceEntryCount ?? 0,
			latestResources: (args.browserEvidence?.resources ?? []).map(
				(resource) => ({
					...resource,
					startElapsedMs: elapsedMs(resource.startTime, waitBrowserStartedAt),
					responseEndElapsedMs: elapsedMs(
						resource.responseEnd,
						waitBrowserStartedAt,
					),
				}),
			),
			requestsAroundWait: overlappingRequests,
		},
		browserClock: {
			installElapsedMs: roundMs(installElapsedMs),
			estimatedInstallOutboundMs: roundMs(estimatedInstallOutboundMs),
			waitStartedAt: waitBrowserStartedAt,
			deadlineAt: waitBrowserDeadlineAt,
			evidenceEndedAt: args.browserEvidence?.endedAt,
		},
		longTasks: probe
			? {
					supported: probe.longTasksSupported,
					overflow: probe.longTasksOverflow,
					...summarizeTurnVisibilityTimingEntries(
						probe.longTasks,
						waitBrowserStartedAt ?? probe.startedAt,
					),
				}
			: undefined,
		longAnimationFrames: probe
			? {
					supported: probe.longAnimationFramesSupported,
					overflow: probe.longAnimationFramesOverflow,
					...summarizeTurnVisibilityTimingEntries(
						probe.longAnimationFrames,
						waitBrowserStartedAt ?? probe.startedAt,
					),
				}
			: undefined,
		visibilityChanges: probe?.visibilityChanges ?? [],
		consoleMessages: (args.trackedEvents?.consoleMessages ?? []).map(
			(message) => ({
				...message,
				elapsedMs: elapsedMs(message.at, args.waitStartedAt),
			}),
		),
		pageErrors: (args.trackedEvents?.pageErrors ?? []).map((error) => ({
			...error,
			elapsedMs: elapsedMs(error.at, args.waitStartedAt),
		})),
	};
}

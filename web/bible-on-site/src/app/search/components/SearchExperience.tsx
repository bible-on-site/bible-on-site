"use client";

import {
	type FormEvent,
	type KeyboardEvent,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { ReadingTime } from "@/app/components/ReadingTime";
import { Skeleton } from "@/app/components/Skeleton";
import { PasukPreviewLink } from "@/app/pedia/components/PasukPreviewLink";
import {
	isSearchQueryOverlong,
	parseSearchTypes,
	SEARCH_LIMIT_DEFAULT,
	SEARCH_QUERY_MAX_CHARS,
	SEARCH_RESULT_TYPES,
	SEARCH_TYPE_LABELS,
	SEARCH_TYPE_ORDER,
	type SearchResponse,
	type SearchResultType,
} from "@/lib/search/types";
import styles from "./search-experience.module.css";

const DEBOUNCE_MS = 300;
const RESULT_SKELETON_KEYS = ["a", "b", "c", "d", "e"];
const CLIENT_CACHE_MAX = 30;

/** Canonical params key: dedupes equivalent states (all-types = no type). */
function paramsKey(query: string, types: readonly SearchResultType[]): string {
	const sorted = [...types].sort();
	return `${sorted.join(",")} ${query.trim()}`;
}

function canonicalHref(
	query: string,
	types: readonly SearchResultType[],
): string {
	const params = new URLSearchParams();
	const trimmed = query.trim();
	if (trimmed) params.set("q", trimmed);
	if (types.length !== SEARCH_RESULT_TYPES.length) {
		params.set("type", [...types].sort().join(","));
	}
	const suffix = params.toString();
	return `/search${suffix ? `?${suffix}` : ""}`;
}

function apiHref(query: string, types: readonly SearchResultType[]): string {
	const params = new URLSearchParams();
	params.set("q", query.trim());
	params.set("limit", String(SEARCH_LIMIT_DEFAULT));
	if (types.length !== SEARCH_RESULT_TYPES.length) {
		params.set("type", [...types].sort().join(","));
	}
	return `/api/search?${params.toString()}`;
}

interface SearchExperienceProps {
	initialQuery: string;
	initialTypes: SearchResultType[];
	initialResults: SearchResponse | null;
	/** The SSR search itself failed (e.g. infrastructure) — show the error state. */
	initialError?: boolean;
}

type Status = "idle" | "loading" | "success" | "error" | "invalid";

function initialStatus(
	query: string,
	results: SearchResponse | null,
	searchFailed: boolean,
): Status {
	if (isSearchQueryOverlong(query)) return "invalid";
	if (results) return "success";
	if (searchFailed) return "error";
	return "idle";
}

function paramsTypeSelection(params: URLSearchParams): SearchResultType[] {
	// A blank `type=` is the absent/default filter, not an empty set.
	const typeValues = params
		.getAll("type")
		.filter((value) => value.trim().length > 0);
	return parseSearchTypes(typeValues.length ? typeValues : null);
}

function browserUrlState(
	fallbackQuery: string,
	fallbackTypes: readonly SearchResultType[],
): { query: string; types: SearchResultType[] } {
	if (typeof window === "undefined") {
		return { query: fallbackQuery, types: [...fallbackTypes] };
	}
	const params = new URLSearchParams(window.location.search);
	return {
		query: (params.get("q") ?? "").trim(),
		types: paramsTypeSelection(params),
	};
}

export function SearchExperience({
	initialQuery,
	initialTypes,
	initialResults,
	initialError = false,
}: SearchExperienceProps) {
	/**
	 * Query+filter state carried by the URL. settle() and the popstate
	 * listener below are the ordinary writers. The first state is read from
	 * window.location rather than trusting the RSC payload because restoring
	 * a natively pushed entry can remount this component with the older tree
	 * Next copied into that entry, while the browser URL is already correct.
	 */
	const [boot] = useState(() => {
		const urlState = browserUrlState(initialQuery, initialTypes);
		const payloadMatchesUrl =
			paramsKey(urlState.query, urlState.types) ===
			paramsKey(initialQuery, initialTypes);
		const results = payloadMatchesUrl ? initialResults : null;
		return {
			urlState,
			results,
			status: initialStatus(
				urlState.query,
				results,
				payloadMatchesUrl && initialError,
			),
			resolvedFor: results ? paramsKey(urlState.query, urlState.types) : null,
		};
	});
	const [urlState, setUrlState] = useState<{
		query: string;
		types: SearchResultType[];
	}>(boot.urlState);
	const urlQuery = urlState.query;
	const urlTypes = urlState.types;
	const urlKey = paramsKey(urlQuery, urlTypes);

	const [input, setInput] = useState(boot.urlState.query);
	const [results, setResults] = useState<SearchResponse | null>(boot.results);
	const [status, setStatus] = useState<Status>(boot.status);
	/**
	 * Bump to force the URL→results effect to refetch the *unchanged*
	 * settled state — the retry path for a failed fetch, since settle()
	 * no-ops when the canonical URL is already current. Each tick is
	 * consumed once by the effect below.
	 */
	const [retryTick, setRetryTick] = useState(0);
	const consumedRetryTick = useRef(0);

	/**
	 * Key of the state the current `results` correspond to — the SSR payload
	 * or the latest completed fetch. Guards both refetching what is on screen
	 * and letting an older response overwrite a newer one (obsolete responses
	 * are dropped, mirroring the native app's version guard).
	 */
	const resolvedFor = useRef(boot.resolvedFor);
	const clientCache = useRef(new Map<string, SearchResponse>());
	/**
	 * Key of the last history entry this component pushed itself. Lets the
	 * URL→input sync distinguish its own pushes (do not touch the text the
	 * user is typing) from external Back/Forward navigations (adopt the URL).
	 */
	const lastPushedKey = useRef<string | null>(null);
	const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
		undefined,
	);
	const urlTypesRef = useRef(urlTypes);
	urlTypesRef.current = urlTypes;

	/**
	 * Commit a query+filter state as its own history entry (native pushState:
	 * no RSC round-trip). Each *settled* query gets one entry — keystrokes
	 * are debounced so history is not spammed — so Back/Forward walks
	 * meaningful search states and always finds the matching results
	 * (client cache or refetch).
	 */
	const settle = useCallback(
		(query: string, types: readonly SearchResultType[]) => {
			const trimmed = query.trim();
			const href = canonicalHref(trimmed, types);
			const currentParams = new URLSearchParams(window.location.search);
			const currentKey = paramsKey(
				(currentParams.get("q") ?? "").trim(),
				paramsTypeSelection(currentParams),
			);
			const nextKey = paramsKey(trimmed, types);
			if (currentKey === nextKey) return;
			lastPushedKey.current = nextKey;
			// Pass the documented empty custom state; Next copies router
			// internals into the entry itself.
			window.history.pushState(null, "", href);
			setUrlState({ query: trimmed, types: [...types] });
		},
		[],
	);

	// External navigations (Back/Forward, or a preserved tree restored by
	// the router) adopt the URL wholesale. lastPushedKey is cleared so the
	// URL→input effect below restores the text for these entries.
	useEffect(() => {
		const onPopState = () => {
			const params = new URLSearchParams(window.location.search);
			lastPushedKey.current = null;
			setUrlState({
				query: (params.get("q") ?? "").trim(),
				types: paramsTypeSelection(params),
			});
		};
		window.addEventListener("popstate", onPopState);
		return () => window.removeEventListener("popstate", onPopState);
	}, []);

	// Adopt a fresh SSR payload after a real server re-render (hard nav or
	// router.refresh); native-history states never change these props.
	const initialKey = paramsKey(initialQuery, initialTypes);
	const [lastInitialKey, setLastInitialKey] = useState(initialKey);
	if (initialKey !== lastInitialKey) {
		setLastInitialKey(initialKey);
		resolvedFor.current = initialKey;
		setResults(initialResults);
		setStatus(initialStatus(initialQuery, initialResults, initialError));
		setInput(initialQuery);
		setUrlState({ query: initialQuery, types: initialTypes });
	}

	// URL → input: adopt the query only for external navigations (Back,
	// Forward, a shared link). Pushes this component made itself already
	// carry the current input.
	useEffect(() => {
		if (urlKey !== lastPushedKey.current) {
			setInput(urlQuery);
		}
	}, [urlKey, urlQuery]);

	// Input → URL: debounce keystrokes into a settled history entry. The
	// urlTypesRef read keeps this effect dependent on keystrokes only;
	// filter toggles settle immediately in their own handler.
	useEffect(() => {
		settleTimer.current = setTimeout(
			() => settle(input, urlTypesRef.current),
			DEBOUNCE_MS,
		);
		return () => clearTimeout(settleTimer.current);
	}, [input, settle]);

	// URL → results: resolve the current state from the client cache or a
	// cancellable fetch. Runs once per settled/committed entry — plus once
	// per explicit retry of a failed query.
	useEffect(() => {
		const isRetry = retryTick !== consumedRetryTick.current;
		consumedRetryTick.current = retryTick;
		if (urlKey === resolvedFor.current && !isRetry) return;
		if (isSearchQueryOverlong(urlQuery)) {
			resolvedFor.current = urlKey;
			setResults(null);
			setStatus("invalid");
			return;
		}
		if (!urlQuery) {
			resolvedFor.current = urlKey;
			setResults(null);
			setStatus("idle");
			return;
		}
		const cached = clientCache.current.get(urlKey);
		if (cached) {
			clientCache.current.delete(urlKey);
			clientCache.current.set(urlKey, cached);
			resolvedFor.current = urlKey;
			setResults(cached);
			setStatus("success");
			return;
		}
		setStatus("loading");
		const controller = new AbortController();
		void (async () => {
			try {
				// nosemgrep -- fixed same-origin /api/search path; user input only enters URL-encoded param values, no host/path control
				const response = await fetch(apiHref(urlQuery, urlTypes), {
					signal: controller.signal,
				});
				if (!response.ok) {
					throw new Error(`search failed: ${response.status}`);
				}
				const data = (await response.json()) as SearchResponse;
				clientCache.current.set(urlKey, data);
				while (clientCache.current.size > CLIENT_CACHE_MAX) {
					const oldest = clientCache.current.keys().next().value;
					/* istanbul ignore next -- size > MAX guarantees a first key; guard is defensive */
					if (oldest === undefined) break;
					clientCache.current.delete(oldest);
				}
				resolvedFor.current = urlKey;
				setResults(data);
				setStatus("success");
			} catch (error) {
				if (controller.signal.aborted) return;
				console.warn(
					"[search] fetch failed:",
					error instanceof Error ? error.message : error,
				);
				setStatus("error");
			}
		})();
		return () => controller.abort();
	}, [urlKey, urlQuery, urlTypes, retryTick]);

	const onSubmit = (event: FormEvent) => {
		event.preventDefault();
		clearTimeout(settleTimer.current);
		// Resubmitting the failed query: the URL already holds it, so
		// settle() below no-ops — bump the retry trigger instead so the
		// URL→results effect refetches. Failed keys are never cached and
		// resolvedFor was not advanced, so the fetch actually reruns.
		if (status === "error" && paramsKey(input, urlTypes) === urlKey) {
			setRetryTick((tick) => tick + 1);
		}
		settle(input, urlTypes);
	};

	const onTypeToggle = (type: SearchResultType, checked: boolean) => {
		const next = checked
			? [...new Set([...urlTypes, type])]
			: urlTypes.filter((value) => value !== type);
		// Zero selected types has no URL encoding (`type=` parses back as
		// all types); the last checkbox is disabled in the UI and the
		// empty commit is refused here as well.
		if (next.length === 0) return;
		clearTimeout(settleTimer.current);
		settle(input, next);
	};

	const inputRef = useRef<HTMLInputElement>(null);
	const resultsRef = useRef<HTMLDivElement>(null);

	// The SSR input stays enabled so the native GET form works without
	// JavaScript. Text typed before hydration lives only in the DOM, so
	// adopt it here rather than disabling the field — a disabled input
	// also drops `q` from unhydrated form submissions.
	useEffect(() => {
		const typed = inputRef.current?.value;
		/* istanbul ignore next -- the input mounts in the same commit, so this effect always finds its ref */
		if (typed === undefined) return;
		setInput((current) => (typed === current ? current : typed));
	}, []);

	const resultLinks = () =>
		Array.from(
			/* istanbul ignore next -- the container div is always mounted before key handlers can run */
			resultsRef.current?.querySelectorAll<HTMLAnchorElement>(
				"a[data-result-link]",
			) ?? [],
		);

	const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key === "ArrowDown") {
			const first = resultLinks()[0];
			if (first) {
				event.preventDefault();
				first.focus();
			}
		} else if (event.key === "Escape" && input) {
			event.preventDefault();
			clearTimeout(settleTimer.current);
			setInput("");
			settle("", urlTypes);
		}
	};

	const onResultKeyDown = (event: KeyboardEvent<HTMLAnchorElement>) => {
		const links = resultLinks();
		const index = links.indexOf(event.currentTarget);
		if (event.key === "ArrowDown") {
			event.preventDefault();
			links[(index + 1) % links.length]?.focus();
		} else if (event.key === "ArrowUp") {
			event.preventDefault();
			if (index <= 0) {
				inputRef.current?.focus();
			} else {
				links[index - 1]?.focus();
			}
		} else if (event.key === "Escape") {
			event.preventDefault();
			inputRef.current?.focus();
		}
	};

	const totalCount = results
		? Object.values(results.counts).reduce((sum, count) => sum + count, 0)
		: 0;

	const statusMessage =
		status === "loading"
			? "מחפש..."
			: status === "invalid"
				? `מונח החיפוש ארוך מדי. קצרו אותו ל-${SEARCH_QUERY_MAX_CHARS} תווים או פחות`
				: status === "error"
					? "שגיאה בחיפוש. נסו שוב"
					: results && urlQuery
						? totalCount > 0
							? `נמצאו ${totalCount} תוצאות`
							: "לא נמצאו תוצאות"
						: "";

	return (
		<div className={styles.experience}>
			<search>
				<form
					action="/search"
					method="get"
					onSubmit={onSubmit}
					className={styles.searchForm}
				>
					<div className={styles.inputRow}>
						<input
							ref={inputRef}
							type="search"
							name="q"
							value={input}
							onChange={(event) => setInput(event.target.value)}
							onKeyDown={onInputKeyDown}
							placeholder="חפשו פרק, פסוק, פירוש, רב, מאמר או ערך..."
							aria-label="מונח חיפוש"
							autoComplete="off"
							className={styles.searchInput}
						/>
						<button type="submit" className={styles.searchButton}>
							חיפוש
						</button>
					</div>
					<fieldset className={styles.filters}>
						<legend className={styles.filtersLegend}>מה לחפש</legend>
						{SEARCH_RESULT_TYPES.map((type) => {
							// The URL has no encoding for "zero types" (type= parses
							// as all types), so the last checked filter stays
							// disabled rather than snapping every filter back on.
							const lastSelected =
								urlTypes.length === 1 && urlTypes[0] === type;
							return (
								<label
									key={type}
									className={styles.filterChip}
									title={lastSelected ? "נדרש לבחור לפחות סוג אחד" : undefined}
								>
									<input
										type="checkbox"
										name="type"
										value={type}
										checked={urlTypes.includes(type)}
										disabled={lastSelected}
										onChange={(event) =>
											onTypeToggle(type, event.target.checked)
										}
									/>
									<span>{SEARCH_TYPE_LABELS[type]}</span>
								</label>
							);
						})}
					</fieldset>
				</form>
			</search>

			{/* Polite live region announces state changes to screen readers. */}
			<div role="status" aria-live="polite" className={styles.statusLine}>
				{statusMessage}
			</div>
			{results?.availability.map((message) => (
				<div key={message} role="status" className={styles.availabilityLine}>
					{message}
				</div>
			))}

			<div ref={resultsRef}>
				{results && totalCount > 0 ? (
					<SearchResults response={results} onResultKeyDown={onResultKeyDown} />
				) : results && urlQuery && status !== "loading" ? (
					<p className={styles.emptyState}>
						לא נמצאו תוצאות עבור &quot;{urlQuery}&quot;
					</p>
				) : !urlQuery ? (
					<p className={styles.emptyState}>
						הקלידו מונח חיפוש כדי למצוא פרקים, פסוקים, פירושים, רבנים, מאמרים
						וערכי תנכפדיה.
					</p>
				) : status === "loading" ? (
					<ul className={styles.resultList} aria-hidden="true">
						{RESULT_SKELETON_KEYS.map((key) => (
							<li key={key} className={styles.resultLink}>
								<Skeleton width="35%" height="1em" />
								<Skeleton width="85%" className={styles.skeletonSnippet} />
							</li>
						))}
					</ul>
				) : null}
			</div>
		</div>
	);
}

function SearchResults({
	response,
	onResultKeyDown,
}: {
	response: SearchResponse;
	onResultKeyDown: (event: KeyboardEvent<HTMLAnchorElement>) => void;
}) {
	return (
		<div>
			{SEARCH_TYPE_ORDER.map((type) => {
				const items = response.results.filter((item) => item.type === type);
				if (items.length === 0) return null;
				return (
					<section key={type} aria-labelledby={`search-group-${type}`}>
						<h2 id={`search-group-${type}`} className={styles.groupTitle}>
							{SEARCH_TYPE_LABELS[type]}
							<span className={styles.groupCount}>{items.length}</span>
						</h2>
						<ul className={styles.resultList}>
							{items.map((item) => (
								<li key={`${item.type}:${item.href}:${item.title}`}>
									<PasukPreviewLink
										href={item.href}
										data-result-link=""
										className={styles.resultLink}
										onKeyDown={onResultKeyDown}
									>
										<span className={styles.resultTitle}>{item.title}</span>
										{/* nosemgrep -- snippetHtml is escaped server-side with only <mark> tags emitted (see lib/search/snippet.ts) */}
										{item.snippetHtml ? (
											<span
												className={styles.resultSnippet}
												// biome-ignore lint/security/noDangerouslySetInnerHtml: snippet is built server-side with every input byte escaped; only <mark> tags are emitted
												dangerouslySetInnerHTML={{
													__html: item.snippetHtml,
												}}
											/>
										) : null}
										<ReadingTime
											estimatedSeconds={item.metric?.estimatedSeconds}
											className={styles.resultReadingTime}
										/>
									</PasukPreviewLink>
								</li>
							))}
						</ul>
					</section>
				);
			})}
		</div>
	);
}

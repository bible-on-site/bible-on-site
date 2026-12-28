"use client";

import { toLetters } from "gematry";
import parse from "html-react-parser";
import DOMPurify from "isomorphic-dompurify";
import Image from "next/image";
import Link from "next/link";
import {
	type CSSProperties,
	memo,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { ReadingProgress } from "@/app/components/ReadingProgress";
import { ReadingTime } from "@/app/components/ReadingTime";
import { Skeleton, SkeletonLabel } from "@/app/components/Skeleton";
import type { Article, ArticleSummary } from "@/lib/articles";
import { normalizeAbstractHtml } from "@/lib/authors/articles-grid";
import { demoteHeadings } from "@/lib/html-headings";
import type { PerushNote, PerushSummary } from "@/lib/perushim";
import { selectionScopedNoteMetric } from "@/lib/perushim/ranged-metrics";
import type {
	ReadingMetric,
	ReadingProgressUnit,
} from "@/lib/reading-metrics/types";
import {
	resolveSeferPerushSelection,
	SEFER_PERUSH_SELECTION_EVENT,
	setSeferPerushSelection,
} from "@/lib/sefer-perush-selection";
import { getArticleForBook, getArticleProgressUnitsForBook } from "../actions";
import { ArticleFullView } from "./ArticleFullView";
import {
	getNoteProgressUnitsForPerekBatch,
	getPerushNotesForPerekBatch,
} from "./perush-reads";
import { ShareButton } from "./ShareButton";
import {
	articleDocumentTitle,
	perushDocumentTitle,
	type SeferPerekTitle,
} from "./sefer-document-title";
import styles from "./sefer-panel.module.css";
import {
	scrollToPerushNote,
	scrollToSeferPasuk,
	setSeferOpenPerush,
} from "./sefer-pasuk-navigation";
import {
	clearSeferPasukSelection,
	setSeferPasukSelectionMode,
	useSeferPasukSelection,
	useSeferPasukSelectionMode,
} from "./sefer-pasuk-selection";
import { writeSeferContentHistory } from "./useSeferContentNavigation";

type PanelTab = "perushim" | "articles";

/** Stable empty list — the effect reset must reuse one reference or a
 * new `[]` identity re-triggers the render loop (#2731). */
const NO_LINES: string[] = [];
const COMMENTARY_SKELETON_KEYS = ["a", "b", "c"];

interface SeferPanelProps {
	/** Only the displayed chapter may start commentary reads. */
	isActive?: boolean;
	articles?: ArticleSummary[];
	/** לקריאה נוספת (#3752): verified secondary coverage — articles primarily
	 * attached to other perakim, rendered below this perek's own list. */
	furtherArticles?: ArticleSummary[];
	perushim?: PerushSummary[];
	perekId?: number;
	/** Sefer name scoping the perush-selection override (#2544). */
	seferName?: string;
	hebrewDateStr: string;
	/** Article ID or perush name selected by the current book route. */
	initialSlug?: string;
	/** Article ID or perush name selected by QA citation navigation. */
	expandSlug?: string;
	/** Change token that re-triggers expansion when the slug repeats. */
	expandToken?: number;
	/** Exact cited note pasuk, when the expansion came from a perush citation. */
	expandNotePasuk?: number;
	/** Exact cited note index within the pasuk. */
	expandNoteIdx?: number;
	/** Consumes the parent's one-shot expansion target after applying it. */
	onExpandConsumed?: (token: number) => void;
	onNavigate?: (slug?: string, further?: boolean) => void;
	/** Title parts of this page's perek, for the perush document title. */
	perekTitleParts?: SeferPerekTitle;
	/** Reports the shown article/perush document title (null when none). */
	onContentTitle?: (title: string | null) => void;
	/** Selected pesukim on the scripture page; empty/null = whole perek.
	 *  When omitted, the panel subscribes to the book's pasuk-selection
	 *  store (sefer-pasuk-selection). */
	selectedPesukim?: ReadonlySet<number> | null;
	/** Active cover color, repeated onto the body-level fullscreen portal
	 * because that portal cannot inherit --cover-color from the book leaf. */
	coverColor?: string;
}

const NO_ARTICLES: ArticleSummary[] = [];
const NO_PERUSHIM: PerushSummary[] = [];

const FOCUSABLE_SELECTOR =
	'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';
const ARTICLE_READING_TARGET_SELECTOR = [
	FOCUSABLE_SELECTOR,
	'[data-article-body] p',
	'[data-article-body] h2',
	'[data-article-body] h3',
	'[data-article-body] h4',
	'[data-article-body] li',
	'[data-article-body] blockquote',
].join(',');

function verticallyOverlaps(rect: DOMRect, bounds: DOMRect): boolean {
	return rect.bottom > bounds.top && rect.top < bounds.bottom;
}

/** Return focus to a visible part of the embedded article after fullscreen.
 * The command twin is preferred; deep in the article it is above the leaf,
 * so focus the first visible reading block programmatically instead. `Tab`
 * then continues forward from the restored passage instead of jumping back
 * to the article header. */
function focusEmbeddedArticleExitTarget(
	fullscreenButton: HTMLElement | null,
	scrollport: HTMLElement | null,
): void {
	if (!fullscreenButton) return;
	if (!scrollport) {
		fullscreenButton.focus({ preventScroll: true });
		return;
	}
	const bounds = scrollport.getBoundingClientRect();
	if (verticallyOverlaps(fullscreenButton.getBoundingClientRect(), bounds)) {
		fullscreenButton.focus({ preventScroll: true });
		return;
	}
	const article = fullscreenButton.closest("[data-article-view]");
	for (const candidate of article?.querySelectorAll(
		ARTICLE_READING_TARGET_SELECTOR,
	) ?? []) {
		if (
			candidate instanceof HTMLElement &&
			verticallyOverlaps(candidate.getBoundingClientRect(), bounds)
		) {
			if (!candidate.matches(FOCUSABLE_SELECTOR)) candidate.tabIndex = -1;
			candidate.focus({ preventScroll: true });
			return;
		}
	}
	if (!scrollport.hasAttribute("tabindex")) scrollport.tabIndex = -1;
	scrollport.focus({ preventScroll: true });
}

const PANEL_TAB_STORAGE_KEY = "seferPanelTab";

function readStoredTab(): PanelTab | null {
	/* istanbul ignore next: SSR */
	if (typeof window === "undefined") return null;
	try {
		const raw = sessionStorage.getItem(PANEL_TAB_STORAGE_KEY);
		return raw === "articles" || raw === "perushim" ? raw : null;
	} catch {
		return null;
	}
}

function writeStoredTab(tab: PanelTab): void {
	try {
		sessionStorage.setItem(PANEL_TAB_STORAGE_KEY, tab);
	} catch {
		/* convenience only */
	}
}

function subscribeSelection(listener: () => void): () => void {
	window.addEventListener(SEFER_PERUSH_SELECTION_EVENT, listener);
	window.addEventListener("storage", listener);
	return () => {
		window.removeEventListener(SEFER_PERUSH_SELECTION_EVENT, listener);
		window.removeEventListener("storage", listener);
	};
}

interface PerushNotes {
	[perushId: number]: PerushNote[];
}

interface PasukGroup {
	pasuk: number;
	perushim: { perush: PerushSummary; notes: PerushNote[] }[];
}

const CommentaryNoteContent = memo(function CommentaryNoteContent({
	perushId,
	note,
}: {
	perushId: number;
	note: PerushNote;
}) {
	const html = useMemo(
		() => DOMPurify.sanitize(demoteHeadings(note.noteContent)),
		[note.noteContent],
	);
	return (
		<div
			className={styles.noteContent}
			data-reading-unit={`${perushId}:${note.pasuk}:${note.noteIdx}`}
		>
			{parse(html)}
		</div>
	);
});

/**
 * The Sefer blank page (#2544): a tabbed panel replacing the commentary and
 * article carousels — פרשנים on one side of the date, מאמרים on the other.
 * פרשנים holds a multi-select tag list (Tanach-wide default with per-sefer
 * override) above the commentary grouped by pasuk; מאמרים holds a masonry
 * grid that keeps its place while an article opens over it.
 */
export const SeferPanel = memo(function SeferPanel({
	isActive = true,
	articles = NO_ARTICLES,
	furtherArticles = NO_ARTICLES,
	perushim = NO_PERUSHIM,
	perekId = 0,
	seferName = "",
	hebrewDateStr,
	initialSlug,
	expandSlug,
	expandToken,
	expandNotePasuk,
	expandNoteIdx,
	onExpandConsumed,
	onNavigate,
	perekTitleParts,
	onContentTitle,
	selectedPesukim,
	coverColor,
}: SeferPanelProps) {
	// Eligible perushim: commentary on at least one pasuk of this perek.
	const eligible = useMemo(
		() => perushim.filter((perush) => perush.noteCount >= 1),
		[perushim],
	);

	/* ─── Pasuk selection on the facing scripture page (#2544 item 3) ─── */
	const storePesukim = useSeferPasukSelection(perekId);
	const pasukSelectionMode = useSeferPasukSelectionMode(perekId);
	const pasukSource =
		selectedPesukim !== undefined ? selectedPesukim : storePesukim;
	// No explicit pasuk selection = the whole perek (issue #2544).
	const activePesukim = useMemo(
		() => (pasukSource && pasukSource.size > 0 ? pasukSource : null),
		[pasukSource],
	);

	const [slug, setSlug] = useState(initialSlug);
	useEffect(() => setSlug(initialSlug), [initialSlug]);

	const deepPerush = slug
		? eligible.find((perush) => perush.name === slug)
		: undefined;
	// A recommendation card (#3752) opens embedded exactly like a primary one,
	// so the slug lookup spans both lists.
	const deepArticleSummary =
		slug && !deepPerush
			? (articles.find((item) => String(item.id) === slug) ??
				furtherArticles.find((item) => String(item.id) === slug))
			: undefined;

	/* ─── QA perush citation deep target ─── */
	const [pendingQaNote, setPendingQaNote] = useState<{
		perushSlug: string;
		pasuk: number;
		noteIdx: number;
	} | null>(null);
	/* ─── Active tab ─── */
	const [activeTab, setActiveTab] = useState<PanelTab>(
		() =>
			(deepPerush ? "perushim" : deepArticleSummary ? "articles" : null) ??
			readStoredTab() ??
			"perushim",
	);
	useEffect(() => writeStoredTab(activeTab), [activeTab]);
	// A deep link forces its own tab.
	useEffect(() => {
		if (deepPerush) setActiveTab("perushim");
		else if (deepArticleSummary) setActiveTab("articles");
	}, [deepPerush, deepArticleSummary]);

	const tabFor = useCallback((tab: PanelTab) => () => setActiveTab(tab), []);
	// RTL tab order: ArrowRight moves to the visually-right tab (perushim).
	const onTabListKeyDown = useCallback(
		(event: React.KeyboardEvent) => {
			const order: PanelTab[] = ["perushim", "articles"];
			const index = order.indexOf(activeTab);
			let next: number | null = null;
			if (event.key === "ArrowRight") next = Math.max(index - 1, 0);
			else if (event.key === "ArrowLeft")
				next = Math.min(index + 1, order.length - 1);
			else if (event.key === "Home") next = 0;
			else if (event.key === "End") next = order.length - 1;
			if (next == null || next === index) return;
			event.preventDefault();
			const tab = order[next];
			setActiveTab(tab);
			document.getElementById(`sefer-tab-${tab}-${perekId}`)?.focus();
		},
		[activeTab, perekId],
	);

	/* ─── Article full view (unchanged contract) ─── */
	const [selectedArticle, setSelectedArticle] = useState<Article | null>(null);
	const [articleDedicationLines, setArticleDedicationLines] =
		useState(NO_LINES);
	const [articleLoading, setArticleLoading] = useState(false);
	const [articleFullscreen, setArticleFullscreen] = useState(false);
	const [articleProgressUnits, setArticleProgressUnits] = useState<
		ReadingProgressUnit[]
	>([]);

	useEffect(() => {
		let cancelled = false;
		setSelectedArticle(null);
		setArticleProgressUnits([]);
		setArticleDedicationLines(NO_LINES);
		setArticleLoading(false);
		setArticleFullscreen(false);
		if (deepArticleSummary) {
			setArticleLoading(true);
			getArticleForBook(deepArticleSummary.id)
				.then((full) => {
					if (!cancelled) {
						setSelectedArticle(full?.article ?? null);
						setArticleDedicationLines(full?.dedicationLines ?? NO_LINES);
						if (!full) setSlug(undefined);
					}
				})
				.catch((error) => {
					console.error("Failed to load book article", {
						perekId,
						articleId: deepArticleSummary.id,
						error,
					});
					if (!cancelled) setSlug(undefined);
				})
				.finally(() => {
					if (!cancelled) setArticleLoading(false);
				});
			getArticleProgressUnitsForBook(deepArticleSummary.id)
				.then((progressUnits) => {
					if (!cancelled) setArticleProgressUnits(progressUnits);
				})
				.catch((error) => {
					console.warn("Failed to load article reading progress", {
						articleId: deepArticleSummary.id,
						error,
					});
				});
		}
		return () => {
			cancelled = true;
		};
	}, [deepArticleSummary, perekId]);

	/* ─── Article fullscreen modal + return-to-grid focus (#2786) ─── */
	const rootRef = useRef<HTMLElement>(null);
	const headerRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const panel = rootRef.current;
		const header = headerRef.current;
		if (!isActive || !panel || !header) return;

		const scriptureHeader = panel
			.closest(".he-book")
			?.querySelector<HTMLElement>(
				`[data-sefer-perek="${perekId}"] [data-sefer-scripture-header]`,
			);
		if (!scriptureHeader) return;

		// The chapter header can grow to fit a dedication or recitation status.
		// Use layout heights so page-turn transforms cannot change the inset.
		const alignPicker = () => {
			const offset = Math.max(
				0,
				scriptureHeader.offsetHeight - header.offsetHeight,
			);
			panel.style.setProperty("--sefer-picker-offset", `${offset}px`);
		};
		// ResizeObserver emits the initial measurement asynchronously. Running
		// the same read synchronously in a layout effect forces the whole fresh
		// chapter tree through layout before the first visible spread can paint
		// (#3972); the passive observer keeps the visual correction off that
		// critical path.
		const observer = new ResizeObserver(alignPicker);
		observer.observe(scriptureHeader, { box: "border-box" });
		observer.observe(header, { box: "border-box" });
		return () => observer.disconnect();
	}, [isActive, perekId]);
	// Set by an explicit חזרה למאמרים click — the article card that should
	// receive focus once the overlay unmounts.
	const pendingArticleFocus = useRef<number | null>(null);
	const wasArticleFullscreen = useRef(false);
	// The dialog body's reading position, snapshotted before React detaches
	// the portal — by the time the modal effect's exit path runs the dialog
	// is already unmounted and its scrollTop reads 0.
	const closingScrollTop = useRef<number | null>(null);

	// Every fullscreen-exit path (exit command, Escape) goes through here so
	// the reading position is captured while the dialog still lives.
	const closeArticleFullscreen = useCallback(() => {
		const body = document
			.querySelector<HTMLElement>("[data-article-dialog]")
			?.querySelector<HTMLElement>("[data-article-scroll-owner]");
		closingScrollTop.current = body ? body.scrollTop : null;
		setArticleFullscreen(false);
	}, []);

	// A resize into the flat one-pane fallback keeps the companion article
	// embedded, but cannot leave its body-level modal above that flat reader.
	useEffect(() => {
		if (!isActive && articleFullscreen) closeArticleFullscreen();
	}, [isActive, articleFullscreen, closeArticleFullscreen]);

	// Escape exits the article fullscreen (browser fullscreen stays the
	// book's own concern — this overlay is the article's, #2544 item 7).
	useEffect(() => {
		if (!articleFullscreen) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") closeArticleFullscreen();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [articleFullscreen, closeArticleFullscreen]);

	// Escape raised inside the dialog stops at this topmost surface; the
	// document listener above stays the fallback for focus outside it.
	const onArticleDialogKeyDown = (
		event: React.KeyboardEvent<HTMLDivElement>,
	) => {
		if (event.key === "Escape") {
			event.stopPropagation();
			closeArticleFullscreen();
		}
	};

	// The article fullscreen is a modal dialog: aria-modal alone does not
	// keep Tab inside, so every body sibling of the portal goes inert (the
	// panel's own inert covers the embedded twin). Focus enters on the exit
	// control and returns to the embedded twin on exit. The reading position
	// follows the reader: mirrored into the fullscreen body on open and
	// written back to the embedded body on exit.
	useEffect(() => {
		const wasFullscreen = wasArticleFullscreen.current;
		wasArticleFullscreen.current = articleFullscreen;
		if (articleFullscreen === wasFullscreen) return;
		if (articleFullscreen) {
			const dialog = document.querySelector<HTMLElement>(
				"[data-article-dialog]",
			);
			/* istanbul ignore if -- the portal mounts in the same commit */
			if (!dialog) return;
			const inerted: Element[] = [];
			for (const sibling of document.body.children) {
				if (sibling === dialog || sibling.hasAttribute("inert")) continue;
				sibling.setAttribute("inert", "");
				inerted.push(sibling);
			}
			(
				dialog.querySelector<HTMLElement>(
					"[data-article-action='fullscreen']",
				) ?? dialog
			).focus();
			const embeddedBody = rootRef.current
				?.querySelector<HTMLElement>("[data-article-view]")
				?.closest<HTMLElement>(".flipbook-page-scrollport");
			const fullscreenBody = dialog.querySelector<HTMLElement>(
				"[data-article-scroll-owner]",
			);
			if (embeddedBody && fullscreenBody) {
				fullscreenBody.scrollTop = embeddedBody.scrollTop;
			}
			const previousOverflow = document.body.style.overflow;
			document.body.style.overflow = "hidden";
			return () => {
				for (const el of inerted) el.removeAttribute("inert");
				document.body.style.overflow = previousOverflow;
			};
		}
		const embeddedBody = rootRef.current
			?.querySelector<HTMLElement>("[data-article-view]")
			?.closest<HTMLElement>(".flipbook-page-scrollport");
		if (embeddedBody && closingScrollTop.current != null) {
			embeddedBody.scrollTop = closingScrollTop.current;
		}
		closingScrollTop.current = null;
		if (pendingArticleFocus.current == null) {
			focusEmbeddedArticleExitTarget(
				rootRef.current?.querySelector<HTMLElement>(
					"[data-article-action='fullscreen']",
				) ?? null,
				embeddedBody ?? null,
			);
		}
	}, [articleFullscreen]);

	// After an explicit return to the grid, hand focus to the article's card —
	// the masonry never unmounted, so its DOM order and scroll are intact.
	// preventScroll keeps that restored scroll position: the card may sit
	// just outside the viewport and a scroll-into-view would move the grid.
	useEffect(() => {
		if (selectedArticle || pendingArticleFocus.current == null) return;
		const card = document.getElementById(
			`article-${pendingArticleFocus.current}`,
		);
		pendingArticleFocus.current = null;
		card?.focus({ preventScroll: true });
	}, [selectedArticle]);

	/* ─── Perush selection (global default / sefer override) ─── */
	// Read directly (the panel lives in the client-only flipbook) and re-read
	// on the module's change event — resolveSeferPerushSelection returns a
	// fresh object each call, so useSyncExternalStore would loop on it.
	const [selection, setSelection] = useState(() =>
		resolveSeferPerushSelection(seferName),
	);
	useEffect(() => {
		const read = () => setSelection(resolveSeferPerushSelection(seferName));
		read();
		return subscribeSelection(read);
	}, [seferName]);

	const effectiveIds = useMemo(
		() => (deepPerush ? [deepPerush.id] : selection.ids),
		[deepPerush, selection.ids],
	);
	const selectedIds = useMemo(() => new Set(effectiveIds), [effectiveIds]);
	// Only eligible perushim render as selected; stored ids unavailable on
	// this perek stay stored and simply have no tag here.
	const renderedSelection = useMemo(
		() =>
			new Set(effectiveIds.filter((id) => eligible.some((p) => p.id === id))),
		[effectiveIds, eligible],
	);

	const togglePerush = useCallback(
		(perushId: number) => {
			const next = new Set(selection.ids);
			if (next.has(perushId)) next.delete(perushId);
			else next.add(perushId);
			setSeferPerushSelection(seferName, [...next]);
		},
		[selection.ids, seferName],
	);

	/* ─── Commentary notes (batched per perek) ─── */
	const [notesByPerush, setNotesByPerush] = useState<PerushNotes>({});
	const [noteUnitsByPerush, setNoteUnitsByPerush] = useState<
		Record<number, ReadingProgressUnit[]>
	>({});
	const [failedIds, setFailedIds] = useState<ReadonlySet<number>>(new Set());
	const requestedIds = useRef(new Set<number>());
	const notesGeneration = useRef({ perekId });
	useEffect(() => {
		notesGeneration.current = { perekId };
		requestedIds.current = new Set();
		setNotesByPerush({});
		setNoteUnitsByPerush({});
		setFailedIds(new Set());
		return () => {
			notesGeneration.current = { perekId };
		};
	}, [perekId]);

	const wantedIds = useMemo(
		() =>
			eligible
				.filter((perush) => selectedIds.has(perush.id))
				.map((perush) => perush.id)
				.sort((a, b) => a - b)
				.join(","),
		[eligible, selectedIds],
	);
	useEffect(() => {
		// Neighboring buffered pages share the selection, but their reads must
		// not queue ahead of the chapter the reader is actually viewing.
		if (!isActive) return;
		const missing = wantedIds
			.split(",")
			.filter(Boolean)
			.map(Number)
			.filter(
				(id) =>
					notesByPerush[id] == null &&
					!failedIds.has(id) &&
					!requestedIds.current.has(id),
			);
		if (missing.length === 0) return;
		for (const id of missing) requestedIds.current.add(id);
		// Selection changes must not discard an outstanding batch. Each result
		// still belongs to this chapter, even if another batch finishes first.
		const generation = notesGeneration.current;
		getPerushNotesForPerekBatch(perekId, missing)
			.then((batch) => {
				if (generation !== notesGeneration.current) return;
				setNotesByPerush((prev) => {
					const next = { ...prev };
					for (const id of missing) next[id] = batch[id] ?? [];
					return next;
				});
			})
			.catch((error) => {
				if (generation !== notesGeneration.current) return;
				console.error("Failed to load book commentary", {
					perekId,
					perushIds: missing,
					error,
				});
				setFailedIds((prev) => new Set([...prev, ...missing]));
				for (const id of missing) requestedIds.current.delete(id);
			});
		getNoteProgressUnitsForPerekBatch(perekId, missing)
			.then((batch) => {
				if (generation !== notesGeneration.current) return;
				setNoteUnitsByPerush((prev) => {
					const next = { ...prev };
					for (const id of missing) next[id] = batch[id] ?? [];
					return next;
				});
			})
			.catch((error) => {
				if (generation !== notesGeneration.current) return;
				console.warn("Failed to load commentary reading progress", {
					perekId,
					perushIds: missing,
					error,
				});
			});
	}, [isActive, wantedIds, notesByPerush, failedIds, perekId]);

	const retryPerush = useCallback((perushId: number) => {
		setFailedIds((prev) => {
			const next = new Set(prev);
			next.delete(perushId);
			return next;
		});
	}, []);

	/* ─── Grouped commentary by pasuk, canonical order ─── */
	const displayPerushim = useMemo(
		() =>
			deepPerush
				? [deepPerush]
				: eligible.filter((perush) => renderedSelection.has(perush.id)),
		[deepPerush, eligible, renderedSelection],
	);

	const groups: PasukGroup[] = useMemo(() => {
		const byPasuk = new Map<number, PasukGroup["perushim"]>();
		for (const perush of displayPerushim) {
			for (const note of notesByPerush[perush.id] ?? []) {
				if (activePesukim && !activePesukim.has(note.pasuk)) continue;
				const entries = byPasuk.get(note.pasuk) ?? [];
				let entry = entries.find((item) => item.perush.id === perush.id);
				if (!entry) {
					entry = { perush, notes: [] };
					entries.push(entry);
				}
				entry.notes.push(note);
				byPasuk.set(note.pasuk, entries);
			}
		}
		return [...byPasuk.entries()]
			.sort(([a], [b]) => a - b)
			.map(([pasuk, perushim]) => ({ pasuk, perushim }));
	}, [displayPerushim, notesByPerush, activePesukim]);

	/**
	 * Stored note units for the commentary pane's reading progress (#2607),
	 * keyed `perushId:pasuk:noteIdx` to match the `data-reading-unit`
	 * attributes below. Only notes actually rendered contribute — a pasuk
	 * selection or a still-loading perush must not inflate progress.
	 */
	const commentaryProgressUnits = useMemo(() => {
		const rendered = new Set<string>();
		for (const group of groups) {
			for (const { perush, notes } of group.perushim) {
				for (const note of notes) {
					rendered.add(`${perush.id}:${note.pasuk}:${note.noteIdx}`);
				}
			}
		}
		return displayPerushim.flatMap((perush) =>
			(noteUnitsByPerush[perush.id] ?? [])
				.map((unit) => ({ ...unit, key: `${perush.id}:${unit.key}` }))
				.filter((unit) => rendered.has(unit.key ?? "")),
		);
	}, [groups, displayPerushim, noteUnitsByPerush]);

	/**
	 * The displayed estimate scope follows the pasuk selection (#2607 —
	 * "aggregate stored note counts when selections change"): with no
	 * selection the stored perush×perek metric applies; under a selection
	 * the *rendered* notes' stored counts aggregate instead — `undefined`
	 * (unknown, no badge) while those units are still loading or partial.
	 */
	const scopedMetricsByPerush = useMemo(() => {
		const metrics = new Map<number, ReadingMetric | null | undefined>();
		for (const perush of displayPerushim) {
			metrics.set(
				perush.id,
				activePesukim
					? selectionScopedNoteMetric(
							noteUnitsByPerush[perush.id],
							notesByPerush[perush.id]?.filter((note) =>
								activePesukim.has(note.pasuk),
							),
						)
					: perush.metric,
			);
		}
		return metrics;
	}, [displayPerushim, activePesukim, noteUnitsByPerush, notesByPerush]);
	const scopedMetricFor = (perush: PerushSummary) =>
		scopedMetricsByPerush.get(perush.id);

	const loadingNotes = wantedIds
		.split(",")
		.filter(Boolean)
		.some(
			(id) => notesByPerush[Number(id)] == null && !failedIds.has(Number(id)),
		);
	const hasFailures = displayPerushim.some((p) => failedIds.has(p.id));

	// A QA citation names an exact note, which may still be loading when the
	// perush opens. Wait for the note batch, override a pasuk filter that would
	// hide the explicit target, then scroll once the note is rendered.
	useEffect(() => {
		if (
			!pendingQaNote ||
			!deepPerush ||
			deepPerush.name !== pendingQaNote.perushSlug
		) {
			return;
		}
		const notes = notesByPerush[deepPerush.id];
		if (!notes) return;
		if (
			!notes.some(
				(note) =>
					note.pasuk === pendingQaNote.pasuk &&
					note.noteIdx === pendingQaNote.noteIdx,
			)
		) {
			setPendingQaNote(null);
			return;
		}
		if (activePesukim && !activePesukim.has(pendingQaNote.pasuk)) {
			clearSeferPasukSelection(perekId);
			return;
		}
		if (
			scrollToPerushNote(
				perekId,
				deepPerush.id,
				pendingQaNote.pasuk,
				pendingQaNote.noteIdx,
			)
		) {
			setPendingQaNote(null);
		}
	}, [pendingQaNote, deepPerush, notesByPerush, activePesukim, perekId]);

	/* ─── Publish commentary pesukim for pasuk-letter navigation ─── */
	const groupsPesukim = groups.map((group) => group.pasuk).join(",");
	useEffect(() => {
		if (!perekId) return;
		const pesukim =
			activeTab === "perushim" && groupsPesukim
				? new Set(groupsPesukim.split(",").map(Number))
				: null;
		setSeferOpenPerush(
			perekId,
			pesukim ? { name: deepPerush?.name ?? "פרשנים", pesukim } : null,
		);
		return () => setSeferOpenPerush(perekId, null);
	}, [perekId, activeTab, groupsPesukim, deepPerush]);

	/* ─── Document title (issue #2176 contract, unchanged) ─── */
	useEffect(() => {
		if (!onContentTitle) return;
		const title = selectedArticle
			? articleDocumentTitle(selectedArticle)
			: deepPerush && perekTitleParts
				? perushDocumentTitle(deepPerush, perekTitleParts)
				: null;
		onContentTitle(title);
		return () => onContentTitle(null);
	}, [selectedArticle, deepPerush, onContentTitle, perekTitleParts]);

	const navigate = useCallback(
		(nextSlug?: string, further = false) => {
			// A לקריאה נוספת selection keeps the *browsed* chapter in the URL and
			// carries the article id in `?further=` — the canonical
			// /929/{perek}/{slug} path would 404 on reload because the article
			// belongs to another perek (#3752).
			if (onNavigate) onNavigate(nextSlug, further);
			else if (perekId)
				writeSeferContentHistory(perekId, nextSlug, false, further);
			setSlug(nextSlug);
		},
		[onNavigate, perekId],
	);

	// The parent owns the QA navigation event because the cited chapter panel
	// can be outside the flipbook's mounted window. Apply each target once,
	// keep the exact note identity locally while its batch loads, then consume
	// the one-shot parent state so a later panel remount cannot replay it.
	const lastExpandTokenRef = useRef<number | null>(null);
	useEffect(() => {
		if (
			expandSlug == null ||
			expandToken == null ||
			expandToken === lastExpandTokenRef.current
		) {
			return;
		}
		lastExpandTokenRef.current = expandToken;
		const exactNote =
			typeof expandNotePasuk === "number" &&
			Number.isSafeInteger(expandNotePasuk) &&
			expandNotePasuk > 0 &&
			typeof expandNoteIdx === "number" &&
			Number.isSafeInteger(expandNoteIdx) &&
			expandNoteIdx >= 0
				? {
						perushSlug: expandSlug,
						pasuk: expandNotePasuk,
						noteIdx: expandNoteIdx,
					}
				: null;
		setPendingQaNote(exactNote);
		navigate(expandSlug);
		onExpandConsumed?.(expandToken);
	}, [
		expandSlug,
		expandToken,
		expandNotePasuk,
		expandNoteIdx,
		navigate,
		onExpandConsumed,
	]);

	// חזרה למאמרים always lands on the articles grid — from the embedded view
	// and from article fullscreen alike (#2786). The card it came from gets
	// focus once the overlay clears.
	const returnToArticles = useCallback(() => {
		pendingArticleFocus.current = selectedArticle?.id ?? null;
		setArticleFullscreen(false);
		navigate();
	}, [selectedArticle?.id, navigate]);

	const tabId = (tab: PanelTab) => `sefer-tab-${tab}-${perekId}`;
	const panelId = (tab: PanelTab) => `sefer-panel-${tab}-${perekId}`;

	// One card body for both article lists — each card routes through its own
	// primary perek (`article.perekId`), which for a further-reading card is a
	// different chapter than the panel's (#3752).
	const articleCard = (article: ArticleSummary, further = false) => (
		<Link
			key={article.id}
			id={`article-${article.id}`}
			href={`/929/${article.perekId}/${article.id}`}
			prefetch={false}
			className={styles.articleCard}
			onClick={(event) => {
				if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
					return;
				}
				event.preventDefault();
				navigate(String(article.id), further);
			}}
		>
			<div className={styles.articleCardAuthor}>
				<Image
					src={article.authorImageUrl}
					alt=""
					aria-hidden="true"
					width={28}
					height={28}
					className={styles.articleCardImg}
				/>
				<span className={styles.articleCardAuthorName}>
					{article.authorName}
				</span>
			</div>
			<div className={styles.articleCardTitle}>{article.name}</div>
			{/* Codacy anchors the XSS finding at this
			 * conditional expression, so the nosemgrep
			 * suppression must sit here rather than beside
			 * the attribute. */}
			{/* nosemgrep -- DOMPurify-sanitized abstract */}
			{article.abstract && (
				<div
					className={styles.articleCardAbstract}
					// nosemgrep -- DOMPurify-sanitized abstract
					// biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized with DOMPurify
					dangerouslySetInnerHTML={{
						__html: DOMPurify.sanitize(normalizeAbstractHtml(article.abstract)),
					}}
				/>
			)}
			<ReadingTime
				estimatedSeconds={article.metric?.estimatedSeconds}
				className={styles.articleCardMetric}
			/>
		</Link>
	);

	return (
		<section
			ref={rootRef}
			className={`${styles.panelRoot} ${
				selectedArticle ? styles.panelArticleOpen : "flipbook-page-bounded"
			}`}
			aria-label="פירושים ומאמרים"
			inert={articleFullscreen}
		>
			{/* tablist header: פירושים - date - מאמרים (RTL order) */}
			<div
				className={styles.panelHeader}
				ref={headerRef}
				role="tablist"
				aria-label="בחירת תצוגה"
				onKeyDown={onTabListKeyDown}
			>
				<button
					type="button"
					role="tab"
					id={tabId("perushim")}
					aria-selected={activeTab === "perushim"}
					aria-controls={panelId("perushim")}
					tabIndex={activeTab === "perushim" ? 0 : -1}
					className={styles.panelTab}
					onClick={tabFor("perushim")}
				>
					פירושים
				</button>
				<div className={styles.panelDate} role="presentation">
					{hebrewDateStr}
				</div>
				<button
					type="button"
					role="tab"
					id={tabId("articles")}
					aria-selected={activeTab === "articles"}
					aria-controls={panelId("articles")}
					tabIndex={activeTab === "articles" ? 0 : -1}
					className={styles.panelTab}
					onClick={tabFor("articles")}
				>
					מאמרים
				</button>
			</div>

			<div className={styles.panelStage}>
				{/* ─── פירושים ─── */}
				<div
					role="tabpanel"
					id={panelId("perushim")}
					aria-labelledby={tabId("perushim")}
					data-tab="perushim"
					data-active={activeTab === "perushim"}
					className={styles.panel}
					data-sefer-perush-perek={perekId || undefined}
					data-sefer-perush={
						deepPerush?.name ??
						displayPerushim.map((perush) => perush.name).join(",")
					}
					inert={activeTab !== "perushim"}
				>
					{deepPerush ? (
						<div className={styles.deepHeader}>
							<button
								type="button"
								className={styles.deepBack}
								onClick={() => navigate()}
							>
								→ חזרה לפרשנים
							</button>
							<div className={styles.deepTitle}>
								<h2 className={styles.deepName}>{deepPerush.name}</h2>
								<span className={styles.deepParshan}>
									{deepPerush.parshanName}
								</span>
								{/* The estimate's scope stays explicit when a pasuk
								 * selection narrows this view's notes (#2607). */}
								{activePesukim && (
									<span className={styles.deepScope}>
										{`מסוננים: ${activePesukim.size} פסוקים`}
									</span>
								)}
								<ReadingTime
									estimatedSeconds={
										scopedMetricFor(deepPerush)?.estimatedSeconds
									}
									className={styles.deepMetric}
								/>
							</div>
							{perekId > 0 && (
								<ShareButton
									canonicalPath={`/929/${perekId}/${encodeURIComponent(deepPerush.name)}`}
									title={`${deepPerush.name} - ${deepPerush.parshanName}`}
								/>
							)}
						</div>
					) : (
						<div className={styles.tagArea} data-flipbook-no-flip>
							<ul
								className={`${styles.tagList} sefer-leaf-scroller`}
								aria-label="בחירת פרשנים"
							>
								{eligible.map((perush) => (
									<li
										key={perush.id}
										className={styles.perushTagItem}
										data-selected={
											renderedSelection.has(perush.id) || undefined
										}
									>
										<button
											type="button"
											className={styles.perushTag}
											aria-pressed={renderedSelection.has(perush.id)}
											aria-label={`בחירת ${perush.name}`}
											title={perush.parshanName}
											onClick={() => togglePerush(perush.id)}
										>
											<span>{perush.name}</span>
										</button>
									</li>
								))}
							</ul>
							{perekId > 0 && (
								<div className={styles.scopeRow}>
									<span>
										{activePesukim
											? `מסוננים: ${activePesukim.size} פסוקים`
											: pasukSelectionMode
												? "סמנו פסוקים על גבי הפרק"
												: "כל פסוקי הפרק"}
									</span>
									{displayPerushim.length === 1 && (
										<ReadingTime
											estimatedSeconds={
												scopedMetricFor(displayPerushim[0])?.estimatedSeconds
											}
											className={styles.scopeMetric}
										/>
									)}
									{activePesukim && (
										<button
											type="button"
											className={styles.scopeToggle}
											onClick={() => clearSeferPasukSelection(perekId)}
										>
											ניקוי בחירה
										</button>
									)}
									<button
										type="button"
										className={styles.scopeToggle}
										aria-pressed={pasukSelectionMode}
										onClick={() =>
											setSeferPasukSelectionMode(perekId, !pasukSelectionMode)
										}
									>
										{pasukSelectionMode ? "סיום בחירה" : "בחירת פסוקים"}
									</button>
								</div>
							)}
						</div>
					)}

					<div
						className={`${styles.commentaryScroll} sefer-leaf-scroller`}
						data-flipbook-no-flip
						data-sefer-commentary-scroll
					>
						<ReadingProgress
							units={commentaryProgressUnits}
							scroller={`.${styles.commentaryScroll}`}
							content={`.${styles.commentaryScroll}`}
							unitSelector='[data-reading-unit="{key}"]'
						/>
						{eligible.length === 0 ? (
							<p className={styles.emptyState}>אין פרשנות לפרק זה</p>
						) : displayPerushim.length === 0 && !deepPerush ? (
							<p className={styles.emptyState}>
								לא נבחרו פרשנים. בחרו פרשן מהרשימה כדי לראות פירוש.
							</p>
						) : loadingNotes ? (
							<div aria-busy="true">
								<SkeletonLabel>מתחבר לפירוש...</SkeletonLabel>
								{COMMENTARY_SKELETON_KEYS.map((key) => (
									<div key={key} className={styles.commentaryGroup}>
										<Skeleton
											width="4.5em"
											height="0.85rem"
											className={styles.skeletonPasuk}
										/>
										<div className={styles.noteContent}>
											<Skeleton className={styles.skeletonLine} />
											<Skeleton className={styles.skeletonLine} />
											<Skeleton width="60%" className={styles.skeletonLine} />
										</div>
									</div>
								))}
							</div>
						) : groups.length === 0 && !hasFailures ? (
							<p className={styles.emptyState}>
								{activePesukim
									? "אין פרשנות מן הפרשנים שנבחרו לפסוקים שנבחרו"
									: "אין פרשנות זמינה כעת"}
							</p>
						) : (
							groups.map((group) => (
								<div
									key={group.pasuk}
									className={styles.commentaryGroup}
									data-perush-pasuk={group.pasuk}
								>
									{perekId > 0 ? (
										<button
											type="button"
											className={styles.commentaryPasuk}
											data-flipbook-no-flip
											title={`מעבר לפסוק ${toLetters(group.pasuk)} בפרק`}
											aria-label={`מעבר לפסוק ${toLetters(group.pasuk)} בפרק`}
											onClick={() => scrollToSeferPasuk(perekId, group.pasuk)}
										>
											פסוק {toLetters(group.pasuk)}
										</button>
									) : (
										<div className={styles.commentaryPasuk}>
											פסוק {toLetters(group.pasuk)}
										</div>
									)}
									{group.perushim.map(({ perush, notes }) => (
										<div key={perush.id} className={styles.commentaryPerush}>
											{displayPerushim.length > 1 && (
												<div className={styles.commentaryPerushName}>
													{perush.name}
													<ReadingTime
														estimatedSeconds={
															scopedMetricFor(perush)?.estimatedSeconds
														}
														className={styles.commentaryPerushMetric}
													/>
												</div>
											)}
											{notes.map((note) => (
												<CommentaryNoteContent
													key={`${note.pasuk}-${note.noteIdx}`}
													perushId={perush.id}
													note={note}
												/>
											))}
										</div>
									))}
								</div>
							))
						)}
						{displayPerushim
							.filter((perush) => failedIds.has(perush.id))
							.map((perush) => (
								<p key={perush.id} className={styles.noteError}>
									טעינת הפירוש {perush.name} נכשלה.
									<button
										type="button"
										className={styles.noteRetry}
										onClick={() => retryPerush(perush.id)}
									>
										נסו שוב
									</button>
								</p>
							))}
					</div>
				</div>

				{/* ─── מאמרים ─── */}
				<div
					role="tabpanel"
					id={panelId("articles")}
					aria-labelledby={tabId("articles")}
					data-tab="articles"
					data-active={activeTab === "articles"}
					className={styles.panel}
					inert={activeTab !== "articles"}
				>
					<div
						className={`${styles.articlesScroll} sefer-leaf-scroller`}
						aria-busy={articleLoading}
						data-flipbook-no-flip
					>
						{articles.length === 0 ? (
							<p className={styles.emptyState}>אין מאמרים לפרק זה</p>
						) : (
							<div className={styles.articlesMasonry}>
								{articles.map((article) => articleCard(article))}
							</div>
						)}
						{/* לקריאה נוספת (#3752): verified secondary coverage —
						    articles from other perakim discussing a source in
						    this one. Renders below the primary list and keeps
						    showing even when that list is empty. */}
						{furtherArticles.length > 0 && (
							<section
								className={styles.furtherReadingGroup}
								aria-labelledby={`sefer-further-reading-${perekId}`}
							>
								<h3
									id={`sefer-further-reading-${perekId}`}
									className={styles.furtherReadingTitle}
								>
									לקריאה נוספת
								</h3>
								<div className={styles.articlesMasonry}>
									{furtherArticles.map((article) => articleCard(article, true))}
								</div>
							</section>
						)}
					</div>

					{selectedArticle && (
						<div className={styles.panelArticleOverlay} data-flipbook-no-flip>
							<ArticleFullView
								article={selectedArticle}
								dedicationLines={articleDedicationLines}
								onBack={returnToArticles}
								fullPage
								fullscreen={articleFullscreen}
								onToggleFullscreen={() => setArticleFullscreen((prev) => !prev)}
								progressUnits={articleProgressUnits}
							/>
						</div>
					)}
				</div>
			</div>

			{articleFullscreen &&
				selectedArticle &&
				createPortal(
					<div
						className={styles.articleFullscreen}
						style={{ "--cover-color": coverColor } as CSSProperties}
						role="dialog"
						aria-modal="true"
						aria-label={selectedArticle.name}
						data-article-dialog
						tabIndex={-1}
						onKeyDown={onArticleDialogKeyDown}
					>
						<div
							className={`${styles.articleFullscreenBody} sefer-leaf-scroller`}
							data-article-scroll-owner
						>
							<ArticleFullView
								article={selectedArticle}
								dedicationLines={articleDedicationLines}
								onBack={returnToArticles}
								fullPage
								fullscreen
								onToggleFullscreen={closeArticleFullscreen}
								progressUnits={articleProgressUnits}
							/>
						</div>
					</div>,
					document.body,
				)}
		</section>
	);
});

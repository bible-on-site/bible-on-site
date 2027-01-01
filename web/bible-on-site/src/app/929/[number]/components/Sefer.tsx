"use client";
import { toLetters } from "gematry";
import type {
	BookmarkProvider,
	FlipBookHandle,
	HistoryMapper,
	PageSemantics,
} from "html-flip-book-react";
import { FlipBook, TocPage } from "html-flip-book-react";
import {
	ActionButton,
	BookmarkToggleButton,
	BookshelfIcon,
	DownloadDropdown,
	FirstPageButton,
	FullscreenButton,
	LastPageButton,
	MouseModeButton,
	NextButton,
	PageIndicator,
	PrevButton,
	TocButton,
	Toolbar,
} from "html-flip-book-react/toolbar";
import { usePathname, useRouter } from "next/navigation";
import React, {
	lazy,
	memo,
	Suspense,
	startTransition,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import {
	downloadPageRanges,
	downloadSefer,
	getPerekSummariesBatch,
	type PerekSummaries,
} from "@/app/929/[number]/actions";
import { ReadingProgress } from "@/app/components/ReadingProgress";
import { ReadingTime } from "@/app/components/ReadingTime";
import { FullscreenReaderSettingsButton } from "@/app/components/reading/FullscreenReaderSettingsButton";
import { SeferCoverContent } from "@/app/components/reading/SeferCoverContent";
import type { Perek, SefarimItem } from "@/data/db/tanah-view-types";
import { getActiveLearningCycle } from "@/data/learning-calendar-policy";
import { getPerekDateInCycle } from "@/data/learning-schedule";
import type { PerekObj } from "@/data/perek-dto";
import { getSeferColor } from "@/data/sefer-colors";
import { SEFER_COVER_EDITION, SEFER_COVER_SUBTITLE } from "@/data/sefer-cover";
import type { ArticleSummary } from "@/lib/articles";
import { DEFAULT_DIVINE_NAME_MASKING } from "@/lib/divine-name-masking";
import {
	divineNameMaskingSettingsEqual,
	getDivineNameMaskingServerSnapshot,
	getDivineNameMaskingSettings,
	getDivineNameMaskingSnapshot,
	subscribeDivineNameMasking,
} from "@/lib/divine-name-settings";
import type { PerushSummary } from "@/lib/perushim";
import type {
	ReadingMetric,
	ReadingProgressUnit,
} from "@/lib/reading-metrics/types";
import {
	getSeferBookmarkServerSnapshot,
	getSeferBookmarkSnapshot,
	SEFER_BOOKMARK_PRESENTATION,
	saveSeferBookmarkSettings,
	subscribeSeferBookmarks,
} from "@/lib/sefer-bookmark-settings";
import type { PerekIllustration } from "@/lib/seo/perek-illustrations";
import { setTaamimContext } from "@/lib/taamim";
import { buildEntityRefLookup } from "@/lib/tanahpedia/entity-ref-lookup";
import type { PerekEntityReference } from "@/lib/tanahpedia/service";
import { getCurrentDate } from "@/util/date";
import { constructTsetAwareHDate } from "@/util/hebdates-util";
import { DownloadMaskingHint } from "./DownloadMaskingHint";
import { Ptuah } from "./Ptuha";
import { renderPasukWithEntityRefs } from "./pasuk-renderer";
import {
	QA_NAVIGATE_SEFER_EVENT,
	QA_WIDGET_TOGGLE_EVENT,
	type QaSeferNavigationDetail,
} from "./qa-navigation";
import RecitationPlayer, {
	RecitationHeader,
	RecitationLink,
	RecitationWordControl,
	stopRecitation,
	useRecitationEnabled,
} from "./RecitationPlayer";
import recitationStyles from "./recitation-player.module.css";
import { SeferIllustrationGallery } from "./SeferIllustrationGallery";
import { SeferPanel } from "./SeferPanel";
import { SeferPasukNumber } from "./SeferPasukNumber";
import { SeferPasukSelectionBar } from "./SeferPasukSelectionBar";
import { Stuma } from "./Stuma";
import styles from "./sefer.module.css";
import { createSeferBookmarkContent } from "./sefer-bookmark-content";
import {
	buildSeferStaticScriptureHtml,
	FLAT_PEREK_TEXT_ATTR,
	seferStaticTanahpediaHref,
} from "./sefer-static-scripture-html";
import { buildSeferChapterBookmarks } from "./sefer-bookmarks";
import {
	articleDocumentTitle,
	buildSeferDocumentTitleResolver,
	buildSeferPerekTitles,
	perekDocumentTitle,
	perushDocumentTitle,
	releaseSeferDocumentTitle,
	setSeferDocumentTitle,
} from "./sefer-document-title";
import {
	type BookPage,
	bookPageRoute,
	buildHistoryMapper,
	buildPageSemantics,
	CONTENT_OFFSET,
	computeInitialTurnedLeaves,
	downloadErrorMessage,
	runDownload,
	toHebrewChapterNumber,
} from "./sefer-page-utils";
import { useSeferOpenPerush } from "./sefer-pasuk-navigation";
import { useSeferPasukSelectionMode } from "./sefer-pasuk-selection";
import { SeferScrollSync } from "./sefer-scroll-sync";
import { TanahpediaLink } from "./TanahpediaLink";
import { useDailyArticleOverride } from "./use-daily-article-override";
import { useSeferContentNavigation } from "./useSeferContentNavigation";
import "html-flip-book-react/styles.css";
import "./sefer.css";

const LazyBookshelfModal = lazy(() =>
	import("@/app/components/Bookshelf").then((module) => ({
		default: module.BookshelfModal,
	})),
);

// Memoized so a per-navigation rebuild of panelPages re-renders only the
// panel whose props actually changed (isActive / initialSlug), not every
// mounted panel in the book.
const MemoSeferPanel = React.memo(SeferPanel);

const SeferPanelPage = memo(function SeferPanelPage({
	cycle,
	todayLabel,
	...panelProps
}: Omit<React.ComponentProps<typeof SeferPanel>, "hebrewDateStr"> & {
	cycle: ReturnType<typeof getActiveLearningCycle>;
	todayLabel: string;
}) {
	const hebrewDateStr = useMemo(
		() =>
			!panelProps.perekId
				? todayLabel
				: getPerekDateInCycle(panelProps.perekId, cycle).toTraditionalHebrewString(),
		[panelProps.perekId, cycle, todayLabel],
	);
	return <MemoSeferPanel {...panelProps} hebrewDateStr={hebrewDateStr} />;
});

// A page element is cheap to create. Its verse tree is built only when the
// FlipBook mounts that page inside its buffer, including pages revealed later.
const EMPTY_ENTITY_REF_LOOKUP = buildEntityRefLookup([]);
const EMPTY_ILLUSTRATIONS: PerekIllustration[] = [];
const EMPTY_PASUK_UNITS: ReadingProgressUnit[] = [];
const EMPTY_DEDICATIONS: string[] = [];

const SeferScriptureText = memo(function SeferScriptureText({
	perek,
	pagePerekId,
	perekLookup,
}: {
	perek: Perek;
	pagePerekId: number;
	perekLookup: ReturnType<typeof buildEntityRefLookup>;
}) {
	const recitationEnabled = useRecitationEnabled();
	const openPerush = useSeferOpenPerush(pagePerekId);
	const selectionMode = useSeferPasukSelectionMode(pagePerekId);
	const router = useRouter();
	const interactivePasukNum =
		recitationEnabled || selectionMode || openPerush != null;
	const onStaticArticleClick = useCallback(
		(event: React.MouseEvent<HTMLElement>) => {
			if (
				event.defaultPrevented ||
				event.button !== 0 ||
				event.metaKey ||
				event.altKey ||
				event.ctrlKey ||
				event.shiftKey
			)
				return;
			const href = seferStaticTanahpediaHref(event.target);
			if (!href) return;
			event.preventDefault();
			router.push(href);
		},
		[router],
	);
	const divineNameMasking = useSyncExternalStore(
		subscribeDivineNameMasking,
		getDivineNameMaskingSnapshot,
		getDivineNameMaskingServerSnapshot,
	);
	// A masking round trip can leave the not-yet-committed flat source in the
	// old spelling while this render clones it; after one nondefault value,
	// keep the canonical React renderer for this mounted reader.
	const [maskingBecameNonDefault, setMaskingBecameNonDefault] = useState(
		() =>
			!divineNameMaskingSettingsEqual(
				divineNameMasking,
				DEFAULT_DIVINE_NAME_MASKING,
			),
	);
	useEffect(() => {
		if (
			!divineNameMaskingSettingsEqual(
				divineNameMasking,
				DEFAULT_DIVINE_NAME_MASKING,
			)
		)
			setMaskingBecameNonDefault(true);
	}, [divineNameMasking]);
	const staticHtml = useMemo(() => {
		if (
			interactivePasukNum ||
			maskingBecameNonDefault ||
			typeof document === "undefined" ||
			!divineNameMaskingSettingsEqual(
				divineNameMasking,
				DEFAULT_DIVINE_NAME_MASKING,
			)
		)
			return null;
		const source = document.querySelector<HTMLElement>(
			`[${FLAT_PEREK_TEXT_ATTR}="${pagePerekId}"]`,
		);
		if (!source) return null;
		return buildSeferStaticScriptureHtml(source, {
			verse: recitationStyles.verse,
			pasuk: recitationStyles.pasuk,
			pasukNum: styles.pasukNum,
			qri: styles.qri,
			tanahpediaLink: styles.tanahpediaLink,
		});
	}, [
		divineNameMasking,
		interactivePasukNum,
		maskingBecameNonDefault,
		pagePerekId,
	]);
	if (!interactivePasukNum && staticHtml) {
		return (
			// biome-ignore lint/a11y/useKeyWithClickEvents: delegated link clicks; Enter on a link fires click too
			<article
				className={styles.perekText}
				data-tanahpedia-pesukim-scope=""
				onClick={onStaticArticleClick}
				// biome-ignore lint/security/noDangerouslySetInnerHtml: cloned from the same route's React-server-rendered pesukim, not author-supplied HTML
				dangerouslySetInnerHTML={{ __html: staticHtml }}
			/>
		);
	}
	return (
		<article className={styles.perekText} data-tanahpedia-pesukim-scope="">
			{perek.pesukim.map((pasuk, pasukIdx) => {
				const pasukKey = pasukIdx + 1;
				const pasukNumElement = interactivePasukNum ? (
					<SeferPasukNumber perekId={pagePerekId} pasuk={pasukKey} />
				) : (
					<span className={recitationStyles.pasuk}>
						<span className={styles.pasukNum}>{toLetters(pasukKey)}</span>
					</span>
				);

				const pasukElement = renderPasukWithEntityRefs(
					pasuk.segments,
					pasukIdx,
					perekLookup,
					Ptuah,
					Stuma,
					styles.qri,
					(entryUniqueName, children, key) => (
						<RecitationLink
							key={key}
							link={
								<TanahpediaLink
									key={key}
									entryUniqueName={entryUniqueName}
									className={styles.tanahpediaLink}
								>
									{children}
								</TanahpediaLink>
							}
						>
							{children}
						</RecitationLink>
					),
					recitationEnabled
						? (pasuk, segment, text) => (
								<RecitationWordControl
									pasuk={pasuk}
									segment={segment}
									plainWhenInactive
								>
									{text}
								</RecitationWordControl>
							)
						: undefined,
					pagePerekId,
				);
				return (
					<span
						key={pasukKey}
						className={recitationStyles.verse}
						data-sefer-pasuk={pasukKey}
					>
						{pasukNumElement} {pasukElement}{" "}
					</span>
				);
			})}
		</article>
	);
});

const SeferScripturePage = memo(function SeferScripturePage({
	perek,
	perekIdx,
	pagePerekId,
	seferName,
	estimatedSeconds,
	dedications,
	pasukUnits,
	illustrations,
	perekLookup,
}: {
	perek: Perek;
	perekIdx: number;
	pagePerekId: number | undefined;
	seferName: string;
	estimatedSeconds: number | null | undefined;
	dedications: string[];
	pasukUnits: ReadingProgressUnit[];
	illustrations: PerekIllustration[];
	perekLookup: ReturnType<typeof buildEntityRefLookup>;
}) {
	const numericPerekId = pagePerekId ?? 0;
	return (
		<RecitationPlayer
			perekId={numericPerekId}
			pesukim={perek.pesukim}
			hasRecording={Boolean(perek.recitation)}
		>
			<section
				className={`${styles.pageContentPage} flipbook-page-bounded`}
				data-sefer-perek={pagePerekId}
			>
				<div
					className={styles.pageHeaderRight}
					data-sefer-scripture-header
				>
					<div className={styles.pageHeaderRow}>
						<span className={styles.pageHeaderSefer}>{seferName}</span>
						<span className={styles.pageHeaderPerek}>
							{toHebrewChapterNumber(perekIdx + 1)}
						</span>
						<ReadingTime
							estimatedSeconds={estimatedSeconds}
							className={styles.pageHeaderMetric}
						/>
					</div>
					{dedications.map((line, index) => (
						// The perek's dedication sits at its reading heading —
						// sefer/helek scopes live on the cover and shelf (#2731).
						// biome-ignore lint/suspicious/noArrayIndexKey: content is the identity
						<p key={index} className={styles.perekDedication}>
							{line}
						</p>
					))}
					<RecitationHeader title={perek.header} />
				</div>
				<div
					className={`${styles.perekTextScrollWrapper} sefer-leaf-scroller`}
					data-sefer-scripture-scroll
				>
					<ReadingProgress
						units={pasukUnits}
						scroller={`.${styles.perekTextScrollWrapper}`}
						content={`.${styles.perekText}`}
						unitSelector='[data-sefer-pasuk="{key}"]'
					/>
					<SeferIllustrationGallery
						key={`illustrations-${pagePerekId ?? perekIdx}`}
						illustrations={illustrations}
					/>
					<SeferScriptureText
						perek={perek}
						pagePerekId={numericPerekId}
						perekLookup={perekLookup}
					/>
				</div>
				<SeferPasukSelectionBar perekId={numericPerekId} />
			</section>
		</RecitationPlayer>
	);
});

const Sefer = (props: {
	perekObj: PerekObj;
	sefer: SefarimItem;
	articles: ArticleSummary[];
	/** לקריאה נוספת (#3752) for the current perek — verified secondary
	 * coverage; other perakim's arrives through the batch summary fetch. */
	furtherArticles?: ArticleSummary[];
	perushim: PerushSummary[];
	perekIds?: number[];
	entityRefsByPerek?: Record<number, PerekEntityReference[]>;
	imagesByPerek?: Record<number, PerekIllustration[]>;
	/** Sefer-scoped dedication lines for the front cover (#2731). */
	seferDedications?: string[];
	/** Perek-scoped dedication lines by canonical perek id (#2731). */
	perekDedications?: Record<number, string[]>;
	initialSlug?: string;
	/** The initial slug names a לקריאה נוספת recommendation, not a primary
	 * article/perush — keeps its `?book&further=` URL shape on rewrite
	 * (#3752). */
	initialFurther?: boolean;
	initialBookPage?: BookPage | null;
	/** Stored per-pasuk units for the current perek's progress bar (#2607). */
	perekPasukUnits?: ReadingProgressUnit[];
	/** Stored perek metric for the current perek's page badge (#2607). */
	perekMetric?: ReadingMetric | null;
	/** Whether the configured QA widget is available to receive toggle events. */
	qaEnabled?: boolean;
	/** Whether the reader is shown. A host may keep it mounted but hidden (the
	 * perek overlay during close animation); while hidden the flat page title
	 * is restored. Defaults to true for hosts that always show the reader. */
	isVisible?: boolean;
}) => {
	const {
		perekObj,
		articles,
		furtherArticles,
		perushim,
		perekIds,
		entityRefsByPerek,
		imagesByPerek,
		initialSlug,
		initialFurther,
		initialBookPage,
		perekPasukUnits,
		perekMetric,
		qaEnabled = false,
		isVisible = true,
	} = props;
	const sefer = props.sefer;
	const flipBookRef = useRef<FlipBookHandle>(null);
	const bookWrapperRef = useRef<HTMLDivElement>(null);
	const seferColor = getSeferColor(perekObj.sefer);
	const [isBookshelfOpen, setIsBookshelfOpen] = useState(false);
	const contentNavigation = useSeferContentNavigation(
		perekObj.perekId,
		initialSlug,
		initialFurther,
	);
	// Memoized so the contentPages memo below keeps its identity across
	// per-flip re-renders (additionals flatMap would otherwise rebuild it).
	const perakim = useMemo(
		() =>
			"perakim" in sefer
				? sefer.perakim
				: sefer.additionals.flatMap((additional) => additional.perakim),
		[sefer],
	);
	// A turn changes only the active panels. Keep each chapter's navigation
	// stable so covered panels can reuse their rendered commentary trees.
	const navigateFromPage = useMemo(
		() =>
			perekIds?.map(
				(perekId) => (slug?: string, further?: boolean) =>
					contentNavigation.navigate(perekId, slug, further),
			),
		[perekIds, contentNavigation.navigate],
	);

	const openBookshelf = useCallback(() => setIsBookshelfOpen(true), []);
	const closeBookshelf = useCallback(() => setIsBookshelfOpen(false), []);
	useEffect(() => {
		if (!isVisible) closeBookshelf();
	}, [isVisible, closeBookshelf]);
	const toggleQaWidget = useCallback(() => {
		document.dispatchEvent(new Event(QA_WIDGET_TOGGLE_EVENT));
	}, []);

	// QA citations are owned by the parent because the cited chapter panel may
	// not be mounted yet. The matching panel consumes this target when it
	// appears, writes the content route, and retains the exact note target
	// while its commentary batch loads.
	const [qaExpandTarget, setQaExpandTarget] = useState<{
		perekId: number;
		slug: string;
		pasuk?: number;
		noteIdx?: number;
		token: number;
	} | null>(null);
	const qaExpandTokenRef = useRef(0);
	const consumeQaExpandTarget = useCallback((token: number) => {
		setQaExpandTarget((target) => (target?.token === token ? null : target));
	}, []);

	useEffect(() => {
		const onQaNavigate = (event: Event) => {
			const detail = (event as CustomEvent<QaSeferNavigationDetail>).detail;
			if (!detail || !perekIds) return;
			const perekIdx = perekIds.indexOf(detail.perekId);
			if (perekIdx < 0) return;
			let slug: string;
			if (detail.type === "article") {
				if (detail.articleId == null) return;
				slug = String(detail.articleId);
			} else {
				if (!detail.perushSlug) return;
				slug = detail.perushSlug;
			}
			const pasuk =
				typeof detail.pasuk === "number" &&
				Number.isSafeInteger(detail.pasuk) &&
				detail.pasuk > 0
					? detail.pasuk
					: undefined;
			const noteIdx =
				typeof detail.noteIdx === "number" &&
				Number.isSafeInteger(detail.noteIdx) &&
				detail.noteIdx >= 0
					? detail.noteIdx
					: undefined;

			// restorePage suppresses the intermediate chapter URL. The consuming
			// panel writes the single article/perush history entry below.
			flipBookRef.current?.restorePage(perekIdx * 2 + CONTENT_OFFSET);
			setQaExpandTarget({
				perekId: detail.perekId,
				slug,
				pasuk,
				noteIdx,
				token: ++qaExpandTokenRef.current,
			});
		};
		document.addEventListener(QA_NAVIGATE_SEFER_EVENT, onQaNavigate);
		return () =>
			document.removeEventListener(QA_NAVIGATE_SEFER_EVENT, onQaNavigate);
	}, [perekIds]);

	const entityRefLookupsByPerekIdx = useMemo(() => {
		if (!entityRefsByPerek || !perekIds) return {};
		const result: Record<number, ReturnType<typeof buildEntityRefLookup>> = {};
		for (let i = 0; i < perekIds.length; i++) {
			const refs = entityRefsByPerek[perekIds[i]];
			if (refs && refs.length > 0) {
				result[i] = buildEntityRefLookup(refs);
			}
		}
		return result;
	}, [entityRefsByPerek, perekIds]);

	const perekHeaders = useMemo(() => perakim.map((p) => p.header), [perakim]);
	const hePageSemantics: PageSemantics = useMemo(
		() => buildPageSemantics(perakim.length, perekHeaders),
		[perakim.length, perekHeaders],
	);

	const historyMapper: HistoryMapper | undefined = useMemo(
		() => buildHistoryMapper(perekIds, hePageSemantics, perekObj.sefer),
		[perekIds, hePageSemantics, perekObj.sefer],
	);

	// Chapter tabs (issue #2543): one native bookmark per canonical perek.
	// Settings come through the external store so תצוגה -> סימניות changes
	// apply live without reloading the reader or losing position.
	const bookmarkSettings = useSyncExternalStore(
		subscribeSeferBookmarks,
		getSeferBookmarkSnapshot,
		getSeferBookmarkServerSnapshot,
	);
	const chapterBookmarks = useMemo(
		() => buildSeferChapterBookmarks(sefer, perekIds),
		[sefer, perekIds],
	);
	// Toolbar show/hide (issue #2543): the toggle shares the one persisted
	// visibility state with תצוגה -> סימניות and the flipbook's
	// enableBookmarks flag — the save broadcasts to both. Merge over the
	// live snapshot so the attachment choice is preserved; only the
	// page-turn layer flips, position is untouched.
	const toggleBookmarks = useCallback(
		(enabled: boolean) =>
			saveSeferBookmarkSettings({
				...getSeferBookmarkSnapshot(),
				enabled,
			}),
		[],
	);
	const bookmarkProvider = useMemo<BookmarkProvider>(
		() => ({
			// All chapters stay reachable — issue #2974 retired the
			// upcoming-only filter.
			getBookmarks: () => chapterBookmarks,
			// The native provider refreshes every turn. Reuse immutable children
			// so unchanged tab text does not reconcile throughout the portal tree.
			...createSeferBookmarkContent(seferColor),
			...SEFER_BOOKMARK_PRESENTATION,
			attachment: bookmarkSettings.attachment,
			className: "sefer-bookmarks",
		}),
		[chapterBookmarks, bookmarkSettings.attachment, seferColor],
	);

	// Document-title sync (issue #2176): the library's onPageFlipped marks when
	// the active page/spread is committed (initial render, flips, TOC and
	// programmatic jumps, Back/Forward restores) — the resolver supplies what
	// the tab should say, agreeing with the history mapping for the same page.
	const seferPerekTitles = useMemo(() => buildSeferPerekTitles(sefer), [sefer]);
	const backCoverPageIndex = CONTENT_OFFSET + perakim.length * 2;
	const documentTitleResolver = useMemo(
		() =>
			buildSeferDocumentTitleResolver(
				perekObj.sefer,
				seferPerekTitles,
				backCoverPageIndex,
			),
		[perekObj.sefer, seferPerekTitles, backCoverPageIndex],
	);
	const [bookPageTitle, setBookPageTitle] = useState<string | null>(null);
	const [inBookContentTitle, setInBookContentTitle] = useState<string | null>(
		null,
	);

	// Single writer: while an article or perush is shown inside the book, its
	// title wins over the committed page's title, matching the standalone page.
	// While the reader is kept mounted but hidden, hand the title back to the
	// flat perek page; on unmount, release() restores it only if the reader
	// still owns it, so a stale book cannot clobber another page's title.
	const flatPageTitle = perekDocumentTitle(perekObj.source);
	// On a standalone article/perush route the reader closes back onto that
	// page — its own title, not the perek's, must be the release fallback.
	const pathname = usePathname();
	const standaloneTitle = useMemo(() => {
		const slug = /^\/929\/\d+\/([^/]+)$/.exec(pathname ?? "")?.[1];
		if (!slug) return null;
		const decoded = decodeURIComponent(slug);
		const article = articles.find((a) => String(a.id) === decoded);
		if (article) return articleDocumentTitle(article);
		const perush = perushim.find((p) => p.name === decoded);
		return perush
			? perushDocumentTitle(perush, {
					source: perekObj.source,
					seferName: sefer.name,
					perekHeb: perekObj.perekHeb,
				})
			: null;
	}, [pathname, articles, perushim, perekObj, sefer.name]);
	const releaseTitle = standaloneTitle ?? flatPageTitle;
	useEffect(() => {
		if (!isVisible) {
			releaseSeferDocumentTitle(releaseTitle);
			return;
		}
		const title = inBookContentTitle ?? bookPageTitle;
		if (title != null) setSeferDocumentTitle(title);
	}, [inBookContentTitle, bookPageTitle, isVisible, releaseTitle]);
	useEffect(
		() => () => releaseSeferDocumentTitle(releaseTitle),
		[releaseTitle],
	);

	const { onPageFlipped: onContentPageFlipped } = contentNavigation;
	const [activePerekId, setActivePerekId] = useState<number | undefined>(() =>
		initialBookPage ? undefined : perekObj.perekId,
	);
	useEffect(() => {
		if (!isVisible) {
			setTaamimContext(null);
			return;
		}
		setTaamimContext({
			applicable: activePerekId === 70 || activePerekId === 158,
			source: "sefer",
		});
		return () => setTaamimContext(null);
	}, [activePerekId, isVisible]);
	const handlePageFlipped = useCallback(() => {
		onContentPageFlipped();
		// Fired once the new page is committed, just before the history write;
		// the settled index comes from the book so rapid turns cannot go stale.
		const pageIndex = flipBookRef.current?.getCurrentPageIndex();
		if (pageIndex == null) return;
		setActivePerekId(perekIds?.[Math.floor((pageIndex - CONTENT_OFFSET) / 2)]);
		setBookPageTitle(documentTitleResolver(pageIndex));
	}, [onContentPageFlipped, documentTitleResolver, perekIds]);

	// Publish the settled chapter so the QA widget's "this perek" scope follows
	// page turns; the portal-mounted widget cannot receive it as a prop.
	useEffect(() => {
		if (activePerekId != null) {
			document.documentElement.dataset.qaActivePerek = String(activePerekId);
		}
		return () => {
			delete document.documentElement.dataset.qaActivePerek;
		};
	}, [activePerekId]);

	const initialTurnedLeaves = useMemo(
		() =>
			initialBookPage === "front"
				? []
				: initialBookPage === "toc"
					? [0]
					: initialBookPage === "back"
						? Array.from({ length: perakim.length + 2 }, (_, i) => i)
						: computeInitialTurnedLeaves(perekIds, perekObj.perekId),
		[initialBookPage, perakim.length, perekIds, perekObj.perekId],
	);

	// Next can navigate to another book URL while retaining this Sefer instance.
	// The flipbook itself handles its own Back/Forward entries; for a router
	// navigation, move to the requested spread without pushing a duplicate entry.
	const requestedPage = historyMapper?.routeToPage(
		initialBookPage
			? bookPageRoute(perekObj.sefer, initialBookPage)
			: `/929/${perekObj.perekId}?book`,
	);
	useEffect(() => {
		const book = flipBookRef.current;
		if (
			book &&
			requestedPage != null &&
			requestedPage !== book.getCurrentPageIndex()
		) {
			book.restorePage(requestedPage);
		}
		// Fresh data references for the same route must not undo a user's flip.
	}, [requestedPage]);

	// While the reader is shown, mark the document so the scroll lock in
	// sefer.css confines scrolling to the book's inner panes (issue #2178).
	// The perek overlay keeps this component mounted after the book closes,
	// so the attribute must track visibility — not mere mount — to release
	// the page's scrolling when the reader is hidden or unmounted.
	useEffect(() => {
		if (!isVisible) {
			delete document.documentElement.dataset.seferView;
			delete document.documentElement.dataset.seferScrollSyncCapable;
			return;
		}
		document.documentElement.dataset.seferView = "";
		// Parasha and Masora share the scroll-lock marker through UnitSeferBook;
		// only the canonical-perek Sefer mounts the commentary sync engine.
		document.documentElement.dataset.seferScrollSyncCapable = "";
		return () => {
			delete document.documentElement.dataset.seferView;
			delete document.documentElement.dataset.seferScrollSyncCapable;
		};
	}, [isVisible]);

	const frontCover = useMemo(
		() => (
			<section
				key="front-cover"
				className={`${styles.page} ${styles.cover} flipbook-page-bounded`}
				aria-label="עטיפה קדמית"
				style={{ "--cover-color": seferColor } as React.CSSProperties}
			>
				<SeferCoverContent
					seferName={perekObj.sefer}
					subtitle={SEFER_COVER_SUBTITLE}
					edition={SEFER_COVER_EDITION}
					dedications={props.seferDedications}
				/>
			</section>
		),
		[seferColor, perekObj.sefer, props.seferDedications],
	);
	const backCover = useMemo(
		() => (
			<section
				key="back-cover"
				className={`${styles.page} ${styles.cover} flipbook-page-bounded`}
				aria-label="עטיפה אחורית"
				style={{ "--cover-color": seferColor } as React.CSSProperties}
			>
				<div className={styles.coverInner} />
			</section>
		),
		[seferColor],
	);

	// Each spread's header date is its own perek's scheduled study day in the
	// active learning cycle (#3612) — the cycle holding today, or the upcoming
	// one during an inter-cycle gap — never a shared "today". Formatted lazily
	// per mounted panel so unmounted chapters pay nothing up front.
	const activeCycleInfo = useMemo(() => {
		const today = constructTsetAwareHDate(getCurrentDate());
		return {
			todayLabel: today.toTraditionalHebrewString(),
			cycle: getActiveLearningCycle(today),
		};
	}, []);

	// Index of the current perek within the sefer, used to map SSG-provided data
	const currentPerekIdx = useMemo(
		() => perekIds?.indexOf(perekObj.perekId) ?? -1,
		[perekIds, perekObj.perekId],
	);

	// One-time batch fetch of article/perushim summaries for all perakim
	// except the current one (which has SSG data). Keyed by perekId string.
	const [batchSummaries, setBatchSummaries] = useState<
		Record<string, PerekSummaries>
	>({});
	const summaryPerekIds =
		perekIds?.filter((id) => id !== perekObj.perekId).join(",") ?? "";
	const summaryRequest = useRef<{
		ids: string;
		sefer: string;
		result: ReturnType<typeof getPerekSummariesBatch>;
	} | null>(null);
	useEffect(() => {
		if (!summaryPerekIds) {
			summaryRequest.current = null;
			return;
		}
		const idsToFetch = summaryPerekIds.split(",").map(Number);
		// Server Actions share a serial client queue. Reuse this book read
		// across effect replay and equivalent array props so a settings change
		// cannot enqueue another whole-book read ahead of selected commentary.
		if (
			summaryRequest.current?.ids !== summaryPerekIds ||
			summaryRequest.current.sefer !== perekObj.sefer
		) {
			summaryRequest.current = {
				ids: summaryPerekIds,
				sefer: perekObj.sefer,
				result: getPerekSummariesBatch(idsToFetch),
			};
		}
		let current = true;
		summaryRequest.current.result
			.then((summaries) => {
				if (current) {
					startTransition(() => setBatchSummaries(summaries));
				}
			})
			.catch((error) => {
				if (!current) return;
				console.error("Failed to load book summaries", {
					sefer: perekObj.sefer,
					perekIds: idsToFetch,
					error,
				});
			});
		return () => {
			current = false;
		};
	}, [summaryPerekIds, perekObj.sefer]);

	// Keep scripture independent of async summaries and commentary selection.
	// Those updates must not rebuild or reconcile every word in the book.
	// Page chrome follows reading metrics while the memoized verse tree stays put.
	const scripturePages = useMemo(
		() =>
			perakim.map((perek, perekIdx) => {
				const pagePerekId = perekIds?.[perekIdx];
				const perekKeyBase = pagePerekId ?? `idx-${perekIdx + 1}`;
				const perekKey = `perek-${perekKeyBase}`;
				const batchSummary =
					perekIdx === currentPerekIdx
						? undefined
						: batchSummaries[String(pagePerekId ?? 0)];
				return (
					<SeferScripturePage
						key={perekKey}
						perek={perek}
						perekIdx={perekIdx}
						pagePerekId={pagePerekId}
						seferName={perekObj.sefer}
						estimatedSeconds={
							(perekIdx === currentPerekIdx
								? perekMetric
								: batchSummary?.perekMetric
							)?.estimatedSeconds
						}
						dedications={
							props.perekDedications?.[pagePerekId ?? 0] ?? EMPTY_DEDICATIONS
						}
						pasukUnits={
							perekIdx === currentPerekIdx
								? (perekPasukUnits ?? EMPTY_PASUK_UNITS)
								: (batchSummary?.pasukUnits ?? EMPTY_PASUK_UNITS)
						}
						illustrations={
							imagesByPerek?.[pagePerekId ?? -1] ?? EMPTY_ILLUSTRATIONS
						}
						perekLookup={
							entityRefLookupsByPerekIdx[perekIdx] ?? EMPTY_ENTITY_REF_LOOKUP
						}
					/>
				);
			}),
		[
			perakim,
			perekIds,
			imagesByPerek,
			entityRefLookupsByPerekIdx,
			perekObj.sefer,
			props.perekDedications,
			batchSummaries,
			currentPerekIdx,
			perekMetric,
			perekPasukUnits,
		],
	);

	// Daily Hebrew-date override (#3098): the panel whose perek is today's
	// resolved daily perek swaps its whole article list for the assignment.
	const dailyOverride = useDailyArticleOverride();

	const panelPages = useMemo(
		() =>
			perakim.map((_perek, perekIdx) => {
				const pagePerekId = perekIds?.[perekIdx];
				const perekKeyBase = pagePerekId ?? `idx-${perekIdx + 1}`;
				const blankKey = `blank-${perekKeyBase}`;
				const isQaTarget =
					qaExpandTarget != null && qaExpandTarget.perekId === pagePerekId;
				return (
					<SeferPanelPage
						key={blankKey}
						cycle={activeCycleInfo.cycle}
						todayLabel={activeCycleInfo.todayLabel}
						isActive={
							isVisible &&
							pagePerekId != null &&
							pagePerekId === activePerekId
						}
						articles={
							perekIds?.[perekIdx] === dailyOverride?.perekId &&
							dailyOverride != null
								? dailyOverride.articles
								: perekIdx === currentPerekIdx
									? articles
									: batchSummaries[String(perekIds?.[perekIdx] ?? 0)]
											?.articles
						}
						// Secondary-coverage recommendations ride a separate prop:
						// the daily override replaces the primary list only (#3098),
						// לקריאה נוספת always reflects coverage (#3752).
						furtherArticles={
							perekIdx === currentPerekIdx
								? furtherArticles
								: batchSummaries[String(perekIds?.[perekIdx] ?? 0)]
										?.furtherReading
						}
						perushim={
							perekIdx === currentPerekIdx
								? perushim
								: batchSummaries[String(perekIds?.[perekIdx] ?? 0)]?.perushim
						}
						perekId={perekIds?.[perekIdx] ?? 0}
						seferName={perekObj.sefer}
						coverColor={seferColor}
						initialSlug={
							contentNavigation.content &&
							pagePerekId === contentNavigation.content.perekId
								? contentNavigation.content.slug
								: undefined
						}
						onNavigate={navigateFromPage?.[perekIdx]}
						expandSlug={isQaTarget ? qaExpandTarget.slug : undefined}
						expandToken={isQaTarget ? qaExpandTarget.token : undefined}
						expandNotePasuk={isQaTarget ? qaExpandTarget.pasuk : undefined}
						expandNoteIdx={isQaTarget ? qaExpandTarget.noteIdx : undefined}
						onExpandConsumed={consumeQaExpandTarget}
						perekTitleParts={seferPerekTitles[perekIdx]}
						onContentTitle={
							contentNavigation.content != null &&
							contentNavigation.content.perekId === pagePerekId
								? setInBookContentTitle
								: undefined
						}
					/>
				);
			}),
		[
			perakim,
			perekIds,
			perekObj.sefer,
			seferColor,
			currentPerekIdx,
			activePerekId,
			isVisible,
			articles,
			furtherArticles,
			perushim,
			batchSummaries,
			dailyOverride,
			activeCycleInfo,
			seferPerekTitles,
			contentNavigation.content,
			navigateFromPage,
			qaExpandTarget,
			consumeQaExpandTarget,
		],
	);

	const contentPages = useMemo(
		() => scripturePages.flatMap((page, index) => [page, panelPages[index]]),
		[scripturePages, panelPages],
	);

	// Total pages: cover + cover-interior + TOC + (perakim * 2) + backCover
	const totalPages = 3 + perakim.length * 2 + 1;

	const tocPage = useMemo(
		() => (
			<TocPage
				key="toc"
				className="flipbook-page-bounded"
				onNavigate={(pageIndex) => flipBookRef.current?.jumpToPage(pageIndex)}
				totalPages={totalPages}
				pageSemantics={hePageSemantics}
				getHref={(entry) =>
					historyMapper?.pageToRoute(entry.pageIndex, {
						semanticName: entry.semanticName,
						title: entry.title,
					})
				}
				heading="תוכן העניינים"
				direction="rtl"
				filter={(entry) =>
					entry.pageIndex >= CONTENT_OFFSET && entry.title.length > 0
				}
			/>
		),
		[historyMapper, hePageSemantics, totalPages],
	);

	const pages = useMemo(
		() => [
			frontCover,
			<div key="cover-interior" className="flipbook-page-bounded" />,
			tocPage,
			...contentPages,
			backCover,
		],
		[frontCover, tocPage, contentPages, backCover],
	);

	return (
		<>
			<div
				className={styles.bookWrapper}
				dir="rtl"
				ref={bookWrapperRef}
				style={{ "--cover-color": seferColor } as React.CSSProperties}
			>
				<SeferScrollSync
					rootRef={bookWrapperRef}
					perekId={activePerekId}
					isVisible={isVisible}
				/>
				<div className={styles.bookArea}>
					<FlipBook
						handlers={{
							onPageFlipping: stopRecitation,
							onPageFlipped: handlePageFlipped,
						}}
						ref={flipBookRef}
						className="he-book"
						mouseModeStorageKey="sefer-mouse-book-mode"
						pages={pages}
						pageSemantics={hePageSemantics}
						direction="rtl"
						leavesBuffer={0}
						keepPageContentLayout
						preparedTurnRunwayLeaves={6}
						of={toHebrewChapterNumber(perakim.length)}
						tocPageIndex={2}
						coverConfig={{
							hardCovers: true,
							noShadow: true,
							coverIndices: "auto",
						}}
						pageShadow
						historyMapper={historyMapper}
						initialTurnedLeaves={initialTurnedLeaves}
						enableBookmarks={bookmarkSettings.enabled}
						bookmarkProvider={
							bookmarkSettings.enabled ? bookmarkProvider : undefined
						}
						downloadConfig={{
							entireBookFilename: perekObj.sefer,
							rangeFilename: perekObj.sefer,
							downloadContext: { seferName: perekObj.sefer },
							// The library's error surface keeps the menu open with a
							// retry path; onDownloadError supplies the app's Hebrew
							// text for it (#2778).
							onDownloadError: downloadErrorMessage,
							// Masking is read at click time so a just-changed setting applies.
							onDownloadSefer: () =>
								runDownload(() =>
									downloadSefer({
										seferName: perekObj.sefer,
										perekIds:
											perekIds && perekIds.length > 0
												? perekIds
												: [perekObj.perekId],
										divineNameMasking: getDivineNameMaskingSettings(),
									}),
								),
							onDownloadPageRange: (pages, semanticPages, context) =>
								runDownload(() =>
									downloadPageRanges(pages, semanticPages, {
										...context,
										divineNameMasking: getDivineNameMaskingSettings(),
									}),
								),
						}}
					/>
				</div>
				<Toolbar
					flipBookRef={flipBookRef}
					direction="rtl"
					pageSemantics={hePageSemantics}
					fullscreenTargetRef={bookWrapperRef}
				>
					<div className="flipbook-toolbar-start">
						<FullscreenButton />
						<TocButton />
						<BookmarkToggleButton
							enabled={bookmarkSettings.enabled}
							onChange={toggleBookmarks}
							ariaLabel={
								bookmarkSettings.enabled ? "הסתרת סימניות" : "הצגת סימניות"
							}
						/>
						<MouseModeButton />
						<ActionButton onClick={openBookshelf} ariaLabel={'ספרי התנ"ך'}>
							<BookshelfIcon size={18} />
						</ActionButton>
						{qaEnabled ? (
							<ActionButton
								onClick={toggleQaWidget}
								ariaLabel="שאלה על הפרק"
								className={styles.qaToolbarButton}
							>
								?
							</ActionButton>
						) : null}
					</div>
					<div className="flipbook-toolbar-nav-cluster">
						<FirstPageButton />
						<PrevButton />
						<PageIndicator ariaLabel="עבור לפרק (מספר עברי)" />
						<NextButton />
						<LastPageButton />
					</div>
					<div className="flipbook-toolbar-end">
						<FullscreenReaderSettingsButton targetRef={bookWrapperRef} />
						<DownloadDropdown ariaLabel="הורדה">
							<DownloadMaskingHint />
						</DownloadDropdown>
					</div>
				</Toolbar>
			</div>
			{isBookshelfOpen ? (
				<Suspense fallback={null}>
					<LazyBookshelfModal isOpen={isBookshelfOpen} onClose={closeBookshelf} />
				</Suspense>
			) : null}
		</>
	);
};

export default Sefer;

"use client";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
	startTransition,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { getSeferPresentationData } from "@/app/929/[number]/actions";
import { SeferLoadingIndicator } from "@/app/components/reading/SeferLoadingIndicator";
import type { PerekObj } from "@/data/perek-dto";
import { TABLET_MIN_WIDTH, useIsWideEnough } from "@/hooks/useIsWideEnough";
import {
	useSeferBookInitialUrlSync,
	useSeferBookToggleState,
	useSeferNarrowFallback,
} from "@/hooks/useSeferBookToggle";
import type { ArticleSummary } from "@/lib/articles";
import { isPasukCitationHash } from "@/lib/pasuk-anchor";
import {
	getStoredPerekViewMode,
	pathnameWithBookQuery,
	setStoredPerekViewMode,
} from "@/lib/perek-view-preference";
import type { PerushSummary } from "@/lib/perushim";
import type {
	ReadingMetric,
	ReadingProgressUnit,
} from "@/lib/reading-metrics/types";
import type { PerekIllustration } from "@/lib/seo/perek-illustrations";
import type { PerekEntityReference } from "@/lib/tanahpedia/service";
import ReadModeToggler from "./ReadModeToggler";
import styles from "./sefer-composite.module.css";
import { warmSeferBookResources } from "./sefer-book-warmup";
import {
	bookPageFromPath,
	bookPageFromQuery,
	seferBookExitPath,
} from "./sefer-page-utils";
import type { SeferPresentationData } from "./sefer-presentation-data";

// Lazy-load the heavy Sefer (FlipBook) component so its JS bundle is not
// included in the initial page load.  When the user toggles book-view the
// chunk is fetched asynchronously, which keeps the interaction-to-next-paint
// well below 200 ms because the browser only needs to paint the light
// overlay — not mount the entire FlipBook tree — in the same frame.
const Sefer = dynamic(() => import("./LoadedSefer"), {
	ssr: false,
	loading: () => <SeferLoadingIndicator />,
});

// An initial ?book navigation declares book mode in the URL before React
// hydrates, but the reader's resources otherwise load strictly after the
// hydration/effect chain — a serial waterfall that left the reader blank
// past the visible-content deadline on a loaded host (#3972). Bundle
// evaluation is the earliest moment the URL is readable, so the warm starts
// here and overlaps hydration.
/* istanbul ignore if — browser bundle bootstrap: module scope never evaluates in a real browser under jest */
if (typeof window !== "undefined" && process.env.NODE_ENV !== "test") {
	warmSeferBookResources();
}

const ClientWrapper = (props: {
	perekObj: PerekObj;
	articles: ArticleSummary[];
	/** לקריאה נוספת (#3752) for the current perek — verified secondary coverage. */
	furtherArticles?: ArticleSummary[];
	perushim: PerushSummary[];
	perekIds?: number[];
	entityRefsByPerek?: Record<number, PerekEntityReference[]>;
	imagesByPerek?: Record<number, PerekIllustration[]>;
	/** Stored per-pasuk units for the current perek's progress bar (#2607). */
	perekPasukUnits?: ReadingProgressUnit[];
	/** Stored perek metric for the current perek's page badge (#2607). */
	perekMetric?: ReadingMetric | null;
	/** Sefer-scoped dedication lines for the book cover (#2731). */
	seferDedications?: string[];
	/** Perek-scoped dedication lines by canonical perek id (#2731). */
	perekDedications?: Record<number, string[]>;
	/** When set, the book view will auto-expand this article/perush on the current perek page */
	initialSlug?: string;
	/** Whether the QA service is configured and its widget is mounted. */
	qaEnabled?: boolean;
}) => {
	const isWideEnough = useIsWideEnough(TABLET_MIN_WIDTH);
	const router = useRouter();
	const pathname = usePathname();
	const searchParams = useSearchParams();
	const appliedStoredPreference = useRef(false);

	// A better design is to control the toggling state from outside this
	// component, but in that case the entire page rendering method is changed
	// from SSG to dynamic, affecting performance and SEO / AIO. So in that
	// tradeoff, this component handles the toggling state internally.
	const toggled = searchParams.get("book") != null;
	const toggleState = useSeferBookToggleState();
	const {
		everToggled,
		currentlyToggled,
		display,
		handleToggle,
		markUserToggle,
		hasHandledUserToggle,
	} = toggleState;
	const [bookPresentation, setBookPresentation] = useState<{
		sefer: string;
		data: SeferPresentationData;
	} | null>(null);

	// Apply the deep-link URL state before the stored preference below so the
	// preference can open the reader in the same effect that writes ?book; the
	// native history write does not synchronously update useSearchParams.
	useSeferBookInitialUrlSync(toggled, toggleState);

	// The book's sefer-wide references, illustrations and dedications are
	// intentionally absent from the prerendered payload. Load them only after
	// the reader is opened; a failed open retried after closing and reopening.
	useEffect(() => {
		if (!everToggled || !currentlyToggled) return;
		if (bookPresentation?.sefer === props.perekObj.sefer) return;
		let active = true;
		getSeferPresentationData(props.perekObj.perekId)
			.then((data) => {
				if (active) {
					startTransition(() => {
						setBookPresentation({ sefer: props.perekObj.sefer, data });
					});
				}
			})
			.catch((error) => {
				if (active) {
					console.error("Failed to load book presentation data", error);
				}
			});
		return () => {
			active = false;
		};
	}, [
		bookPresentation?.sefer,
		currentlyToggled,
		everToggled,
		props.perekObj.perekId,
		props.perekObj.sefer,
	]);

	// Apply saved book preference once (tablet+): add ?book if user chose sefer view.
	useEffect(() => {
		if (isWideEnough !== true || appliedStoredPreference.current) return;
		appliedStoredPreference.current = true;
		// A verse citation takes the reader to its visible anchor in the text view.
		if (isPasukCitationHash(window.location.hash)) return;
		const stored = getStoredPerekViewMode();
		if (stored === "book" && searchParams.get("book") == null) {
			const next = pathnameWithBookQuery(
				pathname,
				searchParams.toString(),
				true,
			);
			window.history.replaceState(null, "", next);
			handleToggle(true);
		}
	}, [handleToggle, isWideEnough, pathname, searchParams]);

	const onToggleFromUser = useCallback(
		(wantBook: boolean) => {
			markUserToggle();
			setStoredPerekViewMode(wantBook ? "book" : "seo");
			// While the book is open the flipbook owns the URL — on exit
			// read the live location so flipping to another perek returns
			// to that perek's flat page, and an open content selection
			// keeps its flat-page meaning via the shared params.
			const togglePath = wantBook
				? pathname
				: seferBookExitPath(
						window.location.pathname,
						props.perekObj.sefer,
						props.perekObj.perekId,
					);
			const search = wantBook
				? searchParams.toString()
				: window.location.search;
			const next = pathnameWithBookQuery(togglePath, search, wantBook);
			// Opening changes only reader presentation. A server navigation can
			// suspend this transition behind unrelated prefetches and prevent the
			// lazy book from mounting. Closing still loads the facing flat page.
			if (wantBook) window.history.replaceState(null, "", next);
			else router.replace(next, { scroll: false });
			handleToggle(wantBook, wantBook);
		},
		[
			handleToggle,
			markUserToggle,
			pathname,
			props.perekObj.perekId,
			props.perekObj.sefer,
			router,
			searchParams,
		],
	);

	// When the book view is active, mark the document so a global CSS rule
	// can hide the heavy SEO content underneath the overlay.  This removes
	// the SEO DOM from the rendering pipeline, eliminating the layout
	// recalculation cost that was causing flip animation lag.
	useEffect(() => {
		// `toggled` counts as open even before the activation effect applies
		// it: the warm bootstrap already hid the flat chapter at module
		// evaluation for a book deep link, and un-hiding it for the span of
		// the activation cascade would make the browser lay out a chapter
		// that is thrown away unread — the exact blocking work the bootstrap
		// elimination removes (#3972). A user close rewrites the URL, so
		// `toggled` cannot outlive the close.
		// Before the hook reports, measure synchronously — the same value it
		// will compute — so a narrow phone never hides its flat chapter.
		const widthAllows =
			isWideEnough ?? window.innerWidth >= TABLET_MIN_WIDTH;
		// `toggled` covers the deep-link activation cascade only. Once the
		// user has toggled, the URL lags the intent: closing navigates away
		// from `?book` asynchronously, and keying the scroll lock on the stale
		// param would keep the document locked until the navigation lands.
		const pendingDeepLink = toggled && !hasHandledUserToggle();
		const bookOpen = (currentlyToggled || pendingDeepLink) && widthAllows;
		// Ownership handoff from the parse-time bootstrap: once this effect
		// runs the application is alive, so the bootstrap's error fallback
		// must stop un-hiding the flat chapter.
		document.documentElement.dataset.bookViewOwned = "";
		if (bookOpen) {
			document.documentElement.dataset.bookView = "";
		} else {
			delete document.documentElement.dataset.bookView;
		}
		// html[data-book-view] already display:nones .seo-content; mirror the
		// same state in the hidden attribute so the document never holds two
		// un-hidden <main> elements (HTML allows one without `hidden`).
		for (const el of document.querySelectorAll<HTMLElement>(
			"main.seo-content",
		)) {
			el.hidden = bookOpen;
		}
		return () => {
			delete document.documentElement.dataset.bookView;
		};
	}, [currentlyToggled, toggled, isWideEnough, hasHandledUserToggle]);

	const presentation =
		bookPresentation?.sefer === props.perekObj.sefer
			? bookPresentation.data
			: null;
	const entityRefsByPerek = useMemo(
		() => ({
			...props.entityRefsByPerek,
			...presentation?.entityRefsByPerek,
		}),
		[presentation, props.entityRefsByPerek],
	);
	const imagesByPerek = useMemo(
		() => ({
			...props.imagesByPerek,
			...presentation?.imagesByPerek,
		}),
		[presentation, props.imagesByPerek],
	);

	const narrowFallback = useSeferNarrowFallback(isWideEnough, everToggled);

	// A narrow phone or split window gets the flat one-pane chapter. Once the
	// book has been presented on a wide layout, keep it mounted invisibly so a
	// rotation or resize does not discard reader position, article state or audio.
	if (isWideEnough === false && !narrowFallback) {
		return null;
	}
	const bookVisible = currentlyToggled && isWideEnough === true;
	const initialBookPage =
		bookPageFromPath(pathname, props.perekObj.sefer) ??
		bookPageFromQuery(searchParams.get("bookPage")) ??
		(searchParams.get("toc") != null ? "toc" : null);

	// A לקריאה נוספת deep link (#3752) keeps the browsed chapter in the path
	// and carries the article id in `?further=` — reload restores it like the
	// canonical `/929/{perek}/{slug}?book` form.
	const furtherSlug = searchParams.get("further");
	const initialSlug = props.initialSlug ?? furtherSlug ?? undefined;
	const initialFurther = props.initialSlug == null && furtherSlug != null;

	return (
		<>
			<ReadModeToggler
				toggled={toggled || currentlyToggled}
				onToggle={onToggleFromUser}
			/>
			<main
				hidden={display === "none" || narrowFallback}
				style={{ display }}
				aria-hidden={narrowFallback || undefined}
				data-narrow-fallback={narrowFallback || undefined}
				className={`${styles.seferOverlay} ${
					currentlyToggled ? styles.visible : styles.hidden
				}${narrowFallback ? ` ${styles.narrowFallback}` : ""}`}
			>
				{everToggled ? (
					<Sefer
						key={props.perekObj.sefer}
						perekObj={props.perekObj}
						articles={props.articles}
						furtherArticles={props.furtherArticles}
						perushim={props.perushim}
						perekIds={props.perekIds}
						entityRefsByPerek={entityRefsByPerek}
						imagesByPerek={imagesByPerek}
						seferDedications={
							presentation?.seferDedications ?? props.seferDedications
						}
						perekDedications={
							presentation?.perekDedications ?? props.perekDedications
						}
						initialSlug={initialSlug}
						initialFurther={initialFurther}
						initialBookPage={initialBookPage}
						perekPasukUnits={props.perekPasukUnits}
						perekMetric={props.perekMetric}
						qaEnabled={props.qaEnabled}
						isVisible={bookVisible}
					/>
				) : currentlyToggled ? (
					<SeferLoadingIndicator />
				) : null}
			</main>
		</>
	);
};

export default ClientWrapper;

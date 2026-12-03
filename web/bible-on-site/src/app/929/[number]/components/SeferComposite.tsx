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
}) => {
	const isWideEnough = useIsWideEnough(TABLET_MIN_WIDTH);
	const router = useRouter();
	const pathname = usePathname();
	const searchParams = useSearchParams();
	const appliedStoredPreference = useRef(false);
	const handledUserToggle = useRef(false);

	// A better design is to control the toggling state from outside this
	// component, but in that case the entire page rendering method is changed
	// from SSG to dynamic, affecting performance and SEO / AIO. So in that
	// tradeoff, this component handles the toggling state internally.
	const toggled = searchParams.get("book") != null;
	// This component never server-renders: the statically generated page
	// bails out to the suspense fallback wherever searchParams are read, so
	// the first client render is a fresh mount rather than a hydration
	// diff. Initializing the open state straight from the URL is therefore
	// safe — and it mounts the reader in the first render pass instead of
	// one effect cascade after hydration, which is what left the reader
	// blank past the visible-content deadline on a loaded host (#3972).
	// The width gate mirrors the reader warm's: this composite renders
	// nothing below tablet width, so mounting the reader there would only
	// download the desktop reader chunks for nothing.
	const openAtMount = toggled && window.innerWidth >= TABLET_MIN_WIDTH;
	const [everToggled, setEverToggled] = useState(openAtMount);
	const [currentlyToggled, setCurrentlyToggled] = useState(openAtMount);
	const [display, setDisplay] = useState(openAtMount ? "initial" : "none");
	const [bookPresentation, setBookPresentation] = useState<{
		sefer: string;
		data: SeferPresentationData;
	} | null>(null);
	const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => {
			if (hideTimerRef.current !== null) {
				clearTimeout(hideTimerRef.current);
				hideTimerRef.current = null;
			}
		};
	}, []);

	const handleToggle = useCallback(
		(wantBook: boolean, immediately = false) => {
			if (hideTimerRef.current !== null) {
				clearTimeout(hideTimerRef.current);
				hideTimerRef.current = null;
			}
			if (wantBook) {
				// Show the overlay immediately so the toggle animation is responsive.
				setDisplay("initial");
				setCurrentlyToggled(true);
				// Defer the expensive <Sefer> mount to a transition so the browser
				// can paint the toggle visual feedback first, keeping INP < 200 ms.
				if (!everToggled) {
					startTransition(() => {
						setEverToggled(true);
					});
				}
			} else {
				if (immediately) {
					setDisplay("none");
				} else {
					hideTimerRef.current = setTimeout(() => {
						hideTimerRef.current = null;
						setDisplay("none");
					}, 300);
				}
				window.dispatchEvent(new Event("recitation-stop"));
				setCurrentlyToggled(false);
			}
		},
		[everToggled],
	);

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
		}
	}, [isWideEnough, pathname, searchParams]);

	const onToggleFromUser = useCallback(
		(wantBook: boolean) => {
			handledUserToggle.current = true;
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
			pathname,
			props.perekObj.perekId,
			props.perekObj.sefer,
			router,
			searchParams,
		],
	);

	useEffect(() => {
		// Hydration can replay a click before this initial URL effect runs.
		// The stale URL must not close a book the user has already opened.
		if (everToggled || handledUserToggle.current) return;
		const IMMEDIATELY = true;
		handleToggle(toggled, IMMEDIATELY);
	}, [toggled, handleToggle, everToggled]);

	// When the book view is active, mark the document so a global CSS rule
	// can hide the heavy SEO content underneath the overlay.  This removes
	// the SEO DOM from the rendering pipeline, eliminating the layout
	// recalculation cost that was causing flip animation lag.
	useEffect(() => {
		const bookOpen = currentlyToggled && isWideEnough === true;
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
	}, [currentlyToggled, isWideEnough]);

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

	// Don't render anything on mobile - sefer view is tablet+ only
	// Return null during SSR/initial render to avoid hydration mismatch,
	// then check viewport after hydration
	if (isWideEnough === false) {
		return null;
	}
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
			<ReadModeToggler toggled={toggled} onToggle={onToggleFromUser} />
			<main
				hidden={display === "none"}
				style={{ display }}
				className={`${styles.seferOverlay} ${
					currentlyToggled ? styles.visible : styles.hidden
				}`}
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
						isVisible={currentlyToggled}
					/>
				) : currentlyToggled ? (
					<SeferLoadingIndicator />
				) : null}
			</main>
		</>
	);
};

export default ClientWrapper;

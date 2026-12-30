"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
	startTransition,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { TABLET_MIN_WIDTH } from "@/hooks/useIsWideEnough";
import { isPasukCitationHash } from "@/lib/pasuk-anchor";
import type { PerekViewMode } from "@/lib/perek-view-preference";

/**
 * Reader-independent flat-view ↔ sefer-book animation state: owns the
 * user-toggle guard, open/close timers, deferred first mount and recitation
 * stop. URL synchronization stays in a separate hook below so readers with
 * additional effects (notably /929's presentation loading) keep their
 * established passive-effect ordering.
 */
export function useSeferBookToggleState() {
	const handledUserToggle = useRef(false);
	const [everToggled, setEverToggled] = useState(false);
	const [currentlyToggled, setCurrentlyToggled] = useState(false);
	const [display, setDisplay] = useState("none");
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
				// Defer the expensive reader mount to a transition so the browser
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

	const markUserToggle = useCallback(() => {
		handledUserToggle.current = true;
	}, []);
	const hasHandledUserToggle = useCallback(
		() => handledUserToggle.current,
		[],
	);

	return {
		everToggled,
		currentlyToggled,
		display,
		handleToggle,
		handledUserToggle,
		markUserToggle,
		hasHandledUserToggle,
	};
}

/**
 * Tracks whether an already mounted reader must survive a temporary narrow
 * layout. Phones and split windows still render the flat one-pane view, but
 * hiding the mounted book instead of unmounting it preserves its spread,
 * companion panel, scroll positions and audio state for the return trip.
 */
export function useSeferNarrowFallback(
	isWideEnough: boolean | undefined,
	bookMounted: boolean,
) {
	const [preserveMountedBook, setPreserveMountedBook] = useState(false);
	if (
		!preserveMountedBook &&
		bookMounted &&
		(isWideEnough ?? globalThis.innerWidth >= TABLET_MIN_WIDTH)
	) {
		setPreserveMountedBook(true);
	}
	return isWideEnough === false && preserveMountedBook;
}

/** Apply the initial `?book` URL state once unless the user already toggled. */
export function useSeferBookInitialUrlSync(
	toggled: boolean,
	toggleState: ReturnType<typeof useSeferBookToggleState>,
) {
	const { everToggled, handledUserToggle, handleToggle } = toggleState;
	useEffect(() => {
		// Hydration can replay a click before this initial URL effect runs.
		// The stale URL must not close a book the user has already opened.
		if (everToggled || handledUserToggle.current) return;
		const IMMEDIATELY = true;
		handleToggle(toggled, IMMEDIATELY);
	}, [toggled, handleToggle, everToggled, handledUserToggle]);
}

/**
 * Flat-view ↔ sefer-book toggle state machine shared by the readers:
 * persists the user's preference, applies the stored preference once
 * on wide-enough screens, owns the open/close animation timers, the
 * `data-book-view` document flag and the URL `?book` param.
 * The only per-division part is the storage pair and the path helpers,
 * passed in via `prefs`.
 */
export function useSeferBookToggle(
	isWideEnough: boolean | undefined,
	currentUnitId: number,
	prefs: {
		getStored: () => PerekViewMode | null;
		setStored: (mode: PerekViewMode) => void;
		withBookQuery: (
			pathname: string,
			currentSearch: string,
			wantBook: boolean,
		) => string;
		exitPath: (pathname: string, fallbackUnitId: number) => string;
	},
) {
	const router = useRouter();
	const pathname = usePathname();
	const searchParams = useSearchParams();
	const appliedStoredPreference = useRef(false);
	// The caller passes a fresh prefs literal each render; keep the
	// latest in a ref so the effects below keep their original
	// dependencies instead of re-running on every render.
	const prefsRef = useRef(prefs);
	prefsRef.current = prefs;

	const toggled = searchParams.get("book") != null;
	const toggleState = useSeferBookToggleState();
	const {
		everToggled,
		currentlyToggled,
		display,
		handleToggle,
		markUserToggle,
	} = toggleState;

	// Apply saved book preference once (tablet+): add ?book if user chose sefer view.
	useEffect(() => {
		if (isWideEnough !== true || appliedStoredPreference.current) return;
		appliedStoredPreference.current = true;
		if (isPasukCitationHash(window.location.hash)) return;
		const stored = prefsRef.current.getStored();
		if (stored === "book" && searchParams.get("book") == null) {
			const next = prefsRef.current.withBookQuery(
				pathname,
				searchParams.toString(),
				true,
			);
			router.replace(next, { scroll: false });
		}
	}, [isWideEnough, pathname, router, searchParams]);

	const onToggleFromUser = useCallback(
		(wantBook: boolean) => {
			markUserToggle();
			prefsRef.current.setStored(wantBook ? "book" : "seo");
			// While the book is open the flipbook owns the URL — on exit
			// read the live location so flipping to another unit returns
			// to that unit's flat page, and an open content selection
			// keeps its flat-page meaning via the shared params.
			const togglePath = wantBook
				? pathname
				: prefsRef.current.exitPath(
						window.location.pathname,
						currentUnitId,
					);
			const search = wantBook
				? searchParams.toString()
				: window.location.search;
			const next = prefsRef.current.withBookQuery(
				togglePath,
				search,
				wantBook,
			);
			router.replace(next, { scroll: false });
			handleToggle(wantBook, wantBook);
		},
		[
			handleToggle,
			markUserToggle,
			pathname,
			currentUnitId,
			router,
			searchParams,
		],
	);

	useSeferBookInitialUrlSync(toggled, toggleState);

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

	return { toggled, everToggled, currentlyToggled, display, onToggleFromUser };
}

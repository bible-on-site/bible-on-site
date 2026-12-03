import catalog from "@/data/db/client-catalog.generated.json";
import { loadSefer } from "@/data/load-sefer";
import { TABLET_MIN_WIDTH } from "@/hooks/useIsWideEnough";
import { isPasukCitationHash } from "@/lib/pasuk-anchor";
import { getStoredPerekViewMode } from "@/lib/perek-view-preference";

/**
 * An initial `/929/<n>?book` navigation renders the flat chapter first and
 * then blanks the reader surface until a strictly serial chain completes:
 * hydration, the toggle effect, the lazy reader chunk, the sefer JSON, the
 * flipbook engine chunk, and only then first paint (#3972). Every one of
 * those resources is already knowable when the bundle first evaluates —
 * the URL declares book mode before React even hydrates — so they can load
 * in parallel with hydration instead of after it.
 *
 * The warm is speculative: failures surface again through the real load in
 * `LoadedSefer`, which owns the error UI.
 */
export function warmSeferBookResources(): void {
	/* istanbul ignore next: SSR — the warm is a browser-only bootstrap */
	if (typeof window === "undefined") return;
	if (window.innerWidth < TABLET_MIN_WIDTH) return;
	if (!new URLSearchParams(window.location.search).has("book")) {
		// A verse citation stays in the text view even with a stored book
		// preference — the same gate the composite's effect applies.
		if (isPasukCitationHash(window.location.hash)) return;
		if (getStoredPerekViewMode() !== "book") return;
	}
	void import("./LoadedSefer");
	void import("html-flip-book-react");
	const perekIdMatch = window.location.pathname.match(/\/929\/(\d+)(?:\/|$)/);
	if (!perekIdMatch) return;
	const perekId = Number.parseInt(perekIdMatch[1], 10);
	const file = catalog.books.find(
		(book) => perekId >= book.perekFrom && perekId <= book.perekTo,
	)?.file;
	// Speculative warm: a rejection is swallowed here because the real load
	// re-fetches and owns the failure surface.
	if (file) loadSefer(file).catch(() => undefined);
}

/**
 * Shared source-verified עשרת הדברות cantillation variants.
 *
 * The checked-in mapping in web/shared is keyed by canonical pasuk/segment
 * coordinates. Choosing טעם תחתון or טעם עליון is therefore display-only:
 * canonical segment identity, entity references, links, selection and
 * recitation timing all continue to use the unchanged corpus coordinates.
 */
import mapping from "../../../shared/taamim/aseret-hadibrot.json";
import type { ScriptureCoordinate, ScriptureRange } from "./reading/contract";
import type { TaamimMode } from "./reader-settings";

type VariantSegment = {
	coordinate: string;
	tachton: string;
	elyon: string;
};

type TaamimPassage = {
	key: string;
	perekId: number;
	reference: string;
	startPasuk: number;
	endPasuk: number;
	segments: VariantSegment[];
};

const passages = mapping.passages as TaamimPassage[];
const passageByPerekId = new Map(passages.map((p) => [p.perekId, p]));
const segmentValues = new Map<string, VariantSegment>();
for (const passage of passages) {
	for (const segment of passage.segments) {
		segmentValues.set(
			`${passage.perekId}:${segment.coordinate}`,
			segment,
		);
	}
}

export const TAAMIM_PASSAGES = passages;

export function getTaamimPassage(perekId: number): TaamimPassage | null {
	return passageByPerekId.get(perekId) ?? null;
}

/** The coordinate is a 1-based segment index, matching tanah-view data. */
export function isTaamimSegment(
	perekId: number,
	pasuk: number,
	segmentIndex: number,
): boolean {
	return segmentValues.has(`${perekId}:${pasuk}:${segmentIndex}`);
}

/** Display text for a canonical segment in the selected mode. */
export function taamimSegmentValue(
	perekId: number,
	pasuk: number,
	segmentIndex: number,
	canonicalValue: string,
	mode: TaamimMode,
): string {
	if (mode === "meshulav") return canonicalValue;
	return (
		segmentValues.get(`${perekId}:${pasuk}:${segmentIndex}`)?.[mode] ??
		canonicalValue
	);
}

const comparePosition = (
	a: Pick<ScriptureCoordinate, "perekId" | "pasuk">,
	b: Pick<ScriptureCoordinate, "perekId" | "pasuk">,
) => a.perekId - b.perekId || a.pasuk - b.pasuk;

/**
 * True when an inclusive canonical reading range overlaps any part of an
 * עשרת הדברות passage. Segment clipping does not change the result: the
 * passages occupy whole canonical pesukim, so even a clipped boundary pasuk
 * is contextually part of the passage.
 */
export function rangeOverlapsTaamimPassage(range: ScriptureRange): boolean {
	return passages.some((passage) => {
		const start = { perekId: passage.perekId, pasuk: passage.startPasuk };
		const end = { perekId: passage.perekId, pasuk: passage.endPasuk };
		return (
			comparePosition(range.start, end) <= 0 &&
			comparePosition(range.end, start) >= 0
		);
	});
}

export function rangesOverlapTaamimPassage(ranges: ScriptureRange[]): boolean {
	return ranges.some(rangeOverlapsTaamimPassage);
}

/**
 * Context reported by active readers. Flat readers can compute this from
 * their unit ranges; sefer readers update it when the active spread turns.
 * Null means no active reader has supplied a spread-specific answer yet.
 */
export type TaamimContextState = {
	applicable: boolean;
	source: "flat" | "sefer";
} | null;

const contextListeners = new Set<() => void>();
let contextState: TaamimContextState = null;

export function setTaamimContext(state: TaamimContextState): void {
	if (
		contextState?.applicable === state?.applicable &&
		contextState?.source === state?.source
	)
		return;
	contextState = state;
	for (const listener of contextListeners) listener();
}

export function getTaamimContextSnapshot(): TaamimContextState {
	return contextState;
}

export function subscribeTaamimContext(onChange: () => void): () => void {
	contextListeners.add(onChange);
	return () => contextListeners.delete(onChange);
}


/** Per-mode segment values for rendering all variants behind the pre-paint root attribute. */
export function taamimSegmentVariants(
	perekId: number,
	pasuk: number,
	segmentIndex: number,
	canonicalValue: string,
): Record<TaamimMode, string> {
	const segment = segmentValues.get(`${perekId}:${pasuk}:${segmentIndex}`);
	return {
		meshulav: canonicalValue,
		tachton: segment?.tachton ?? canonicalValue,
		elyon: segment?.elyon ?? canonicalValue,
	};
}

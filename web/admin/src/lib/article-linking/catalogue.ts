/**
 * The constrained target catalogue (#3103): the bounded, searchable set of
 * valid relationship targets the pipeline grounds proposals in — perakim
 * (with their canonical labels and pasuk bounds), authors and dedications.
 * Built once per generation run from the authorized DB reads; the model
 * never receives raw tables or unbounded database access.
 */
import { toHebrewLetters } from "~/utils/hebrew";

export interface CataloguePerek {
	id: number;
	/** Canonical sefer name (e.g. "בראשית", "שמואל"). */
	seferName: string;
	/** Additional letter for split sefarim (שמואל א/ב, עזרא ע/נ), else null. */
	additionalLetter: string | null;
	/** 1-based perek number inside its sefer/additional context. */
	perekInContext: number;
	/** Canonical pasuk bound; null = corpus counts never loaded. */
	pasukCount: number | null;
}

export interface CatalogueAuthor {
	id: number;
	name: string;
}

export interface CatalogueDedication {
	id: number;
	subject: string;
}

export interface TargetCatalogue {
	perakim: CataloguePerek[];
	authors: CatalogueAuthor[];
	dedications: CatalogueDedication[];
}

interface CatalogueIndex {
	perakimBySefer: Map<string, CataloguePerek[]>;
	perakimByRef: Map<string, CataloguePerek[]>;
	perekById: Map<number, CataloguePerek>;
	additionalLettersBySefer: Map<string, Set<string>>;
	hasAdditionalRowsBySefer: Map<string, boolean>;
	citationNames: Set<string>;
}

const catalogueIndexes = new WeakMap<TargetCatalogue, CatalogueIndex>();

const refKey = (
	seferName: string,
	additionalLetter: string | null,
	perekInContext: number,
) => JSON.stringify([seferName, additionalLetter, perekInContext]);

/** Catalogues are fixed after loading, so their normalized indexes are built once. */
function catalogueIndex(catalogue: TargetCatalogue): CatalogueIndex {
	const cached = catalogueIndexes.get(catalogue);
	if (cached) return cached;
	const index: CatalogueIndex = {
		perakimBySefer: new Map(),
		perakimByRef: new Map(),
		perekById: new Map(),
		additionalLettersBySefer: new Map(),
		hasAdditionalRowsBySefer: new Map(),
		citationNames: new Set(),
	};
	for (const perek of catalogue.perakim) {
		const seferName = normalizeHebrewName(perek.seferName);
		const inSefer = index.perakimBySefer.get(seferName) ?? [];
		inSefer.push(perek);
		index.perakimBySefer.set(seferName, inSefer);
		const byRef =
			index.perakimByRef.get(
				refKey(seferName, perek.additionalLetter, perek.perekInContext),
			) ?? [];
		byRef.push(perek);
		index.perakimByRef.set(
			refKey(seferName, perek.additionalLetter, perek.perekInContext),
			byRef,
		);
		if (!index.perekById.has(perek.id)) index.perekById.set(perek.id, perek);
		if (perek.additionalLetter !== null) {
			index.hasAdditionalRowsBySefer.set(seferName, true);
			if (perek.additionalLetter) {
				const letters =
					index.additionalLettersBySefer.get(seferName) ?? new Set();
				letters.add(perek.additionalLetter);
				index.additionalLettersBySefer.set(seferName, letters);
			}
		}
		index.citationNames.add(seferName);
	}
	for (const alias of Object.keys(SEFER_ALIASES)) {
		index.citationNames.add(normalizeHebrewName(alias));
	}
	catalogueIndexes.set(catalogue, index);
	return index;
}

/** Canonical + alias sefer names recognized by the citation scanner. */
export function catalogueCitationNames(
	catalogue: TargetCatalogue,
): ReadonlySet<string> {
	return catalogueIndex(catalogue).citationNames;
}

/** Existing additional letters for one sefer (שמואל→{א,ב}, עזרא→{ע,נ}). */
export function catalogueAdditionalLetters(
	catalogue: TargetCatalogue,
	seferName: string,
): ReadonlySet<string> {
	return (
		catalogueIndex(catalogue).additionalLettersBySefer.get(
			normalizeHebrewName(seferName),
		) ?? new Set()
	);
}

/** All rows for one normalized canonical sefer name, in catalogue order. */
export function cataloguePerakimForSefer(
	catalogue: TargetCatalogue,
	seferName: string,
): readonly CataloguePerek[] {
	return (
		catalogueIndex(catalogue).perakimBySefer.get(
			normalizeHebrewName(seferName),
		) ?? []
	);
}

/** First row with this canonical perek id, matching Array.find semantics. */
export function cataloguePerekById(
	catalogue: TargetCatalogue,
	id: number,
): CataloguePerek | undefined {
	return catalogueIndex(catalogue).perekById.get(id);
}

/**
 * A scripture reference as the model/heuristic names it — the sefer name and
 * Hebrew numbers, resolved to canonical ids server-side. `additional` is the
 * sefer's letter (שמואל א/ב, עזרא ע/נ); `perek`/`pasuk` are parsed numbers.
 */
export interface PerekRef {
	sefer: string;
	additional: string | null;
	perek: number;
	pasuk: number | null;
}

export type PerekResolution =
	| { kind: "resolved"; perek: CataloguePerek }
	| { kind: "not-found" }
	| { kind: "ambiguous"; candidates: CataloguePerek[] };

/** Normalizes name matching the same way the API target search does. */
export function normalizeHebrewName(value: string): string {
	return value
		.replace(/["'׳״]/g, "")
		.split(/\s+/)
		.filter(Boolean)
		.join(" ")
		.trim();
}

/**
 * Well-known citation aliases: names articles use that are not the canonical
 * sefer name. Each maps to {sefer, additional}; when `additional` is null the
 * citation must still carry its own letter or resolve unambiguously.
 */
export const SEFER_ALIASES: Record<
	string,
	{ sefer: string; additional: string | null }
> = {
	תהלים: { sefer: "תהילים", additional: null },
	מזמור: { sefer: "תהילים", additional: null },
	נחמיה: { sefer: "עזרא", additional: "נ" },
	עזרא: { sefer: "עזרא", additional: "ע" },
	"שה״ש": { sefer: "שיר השירים", additional: null },
	שהש: { sefer: "שיר השירים", additional: null },
	"דה״ה": { sefer: "דברי הימים", additional: null },
	דהה: { sefer: "דברי הימים", additional: null },
};

/** Resolves a cited sefer+additional+perek to a canonical perek row. */
export function resolvePerekRef(
	catalogue: TargetCatalogue,
	ref: PerekRef,
): PerekResolution {
	const alias = SEFER_ALIASES[normalizeHebrewName(ref.sefer)];
	const seferName = normalizeHebrewName(alias?.sefer ?? ref.sefer);
	// An explicit letter in the citation wins; else the alias's implied one.
	const additional =
		ref.additional ?? (alias?.sefer === seferName ? alias.additional : null);

	const index = catalogueIndex(catalogue);
	const inSefer = index.perakimBySefer.get(seferName) ?? [];
	if (inSefer.length === 0) return { kind: "not-found" };

	const hasAdditionals = index.hasAdditionalRowsBySefer.get(seferName) === true;
	if (additional === null && hasAdditionals) {
		// "שמואל ה" without א/ב never resolves — two equally-valid targets.
		return { kind: "ambiguous", candidates: inSefer };
	}
	const candidates =
		index.perakimByRef.get(refKey(seferName, additional, ref.perek)) ?? [];
	if (candidates.length === 0) return { kind: "not-found" };
	if (candidates.length > 1) return { kind: "ambiguous", candidates };
	return { kind: "resolved", perek: candidates[0] };
}

/** The catalogue picker label, e.g. "בראשית א" or "שמואל ב ה". */
export function cataloguePerekLabel(perek: CataloguePerek): string {
	const inner = toHebrewLetters(perek.perekInContext);
	const label = perek.additionalLetter
		? `${perek.additionalLetter} ${inner}`
		: inner;
	return `${perek.seferName} ${label}`;
}

/** The review-facing pasuk label, e.g. "בראשית א ג". */
export function cataloguePasukLabel(
	perek: CataloguePerek,
	pasuk: number,
): string {
	return `${cataloguePerekLabel(perek)} ${toHebrewLetters(pasuk)}`;
}

/** Validates a pasuk against the canonical bound when it is known. */
export function pasukWithinBounds(
	perek: CataloguePerek,
	pasuk: number,
): boolean {
	return (
		Number.isInteger(pasuk) &&
		pasuk >= 1 &&
		(perek.pasukCount === null || pasuk <= perek.pasukCount)
	);
}

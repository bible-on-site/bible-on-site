/**
 * Deterministic scripture-citation extraction (#3103 heuristic draft path).
 *
 * Articles cite pesukim in bounded forms — "בראשית יח, ב", "שמואל ב ה, ז-ח",
 * "בראשית פרק יח פסוק ב" — that resolve to canonical {perekId, pasuk}
 * coordinates through the shared catalogue. Each extraction keeps the exact
 * matched surface as its evidence quote; ambiguous citations are surfaced
 * (never resolved by guessing).
 */

import { toHebrewLetters } from "~/utils/hebrew";
import {
	catalogueAdditionalLetters,
	catalogueCitationNames,
	cataloguePasukLabel,
	cataloguePerakimForSefer,
	cataloguePerekLabel,
	resolvePerekRef,
	SEFER_ALIASES,
	type TargetCatalogue,
} from "./catalogue";
import { parseHebrewNumber } from "./hebrew-numerals";
import type { ProposalEvidence } from "./types";

/** A citation resolved to concrete canonical coordinates. */
export interface ResolvedCitation {
	perekId: number;
	/** First pasuk of the cited (possibly ranged) reference. */
	pasuk: number;
	/** Last pasuk; equals `pasuk` for single-verse citations. */
	pasukTo: number;
	label: string;
	quote: string;
	spanStart: number;
	spanEnd: number;
}

/** A citation-looking span the extractor refused to resolve. */
export interface AmbiguousCitation {
	quote: string;
	spanStart: number;
	spanEnd: number;
	reason: string;
	/** Known chapter rows whose identity or bounds determine this held result. */
	dependencyPerekIds: number[];
}

export interface CitationExtraction {
	resolved: ResolvedCitation[];
	ambiguous: AmbiguousCitation[];
}

/** Cap on a single citation's pasuk range — wider claims need human review. */
export const MAX_CITATION_RANGE = 30;

interface SeferNameNode {
	children: Map<string, SeferNameNode>;
	terminal: boolean;
}

/** Reversed trie over the normalized sefer names, built once per extraction. */
function seferNameTrie(names: ReadonlySet<string>): SeferNameNode {
	const root: SeferNameNode = { children: new Map(), terminal: false };
	for (const name of names) {
		let node = root;
		for (let i = name.length - 1; i >= 0; i -= 1) {
			let child = node.children.get(name[i]);
			if (!child) {
				child = { children: new Map(), terminal: false };
				node.children.set(name[i], child);
			}
			node = child;
		}
		node.terminal = true;
	}
	return root;
}

/** normalizeHebrewName plus the raw offset of every normalized letter. */
function normalizeSlot(slot: string): { text: string; rawStarts: number[] } {
	let text = "";
	const rawStarts: number[] = [];
	let pendingSpace = false;
	for (let i = 0; i < slot.length; i += 1) {
		const ch = slot[i];
		if (ch === '"' || ch === "'" || ch === "׳" || ch === "״") continue;
		if (/\s/.test(ch)) {
			if (text.length > 0) pendingSpace = true;
			continue;
		}
		if (pendingSpace) {
			text += " ";
			rawStarts.push(-1);
			pendingSpace = false;
		}
		text += ch;
		rawStarts.push(i);
	}
	return { text, rawStarts };
}

/**
 * Resolves a captured sefer slot to the surface form of a known sefer name.
 * The reversed trie tests the same letter-granular suffixes as the former
 * scan — prefixed surfaces ("בבראשית") and leading noise words still resolve
 * left-to-right — without normalizing every suffix separately.
 */
function seferSuffix(
	slot: string,
	trie: SeferNameNode,
): { sefer: string; offset: number } | null {
	const normalized = normalizeSlot(slot);
	let node = trie;
	let best = -1;
	for (let i = normalized.text.length - 1; i >= 0; i -= 1) {
		const child = node.children.get(normalized.text[i]);
		if (!child) break;
		node = child;
		if (node.terminal) best = i;
	}
	if (best < 0) return null;
	const offset = normalized.rawStarts[best];
	return { sefer: slot.slice(offset), offset };
}

type RawSpan = {
	sefer: string;
	/** Numeric tokens after any additional slot: perek, pasuk[, pasukTo]. */
	numbers: number[];
	quote: string;
	spanStart: number;
	spanEnd: number;
} & (
	| {
			/** Pattern C's first numeral is always present; it is the perek for plain sefarim. */
			leadToken: string;
			bareForm: true;
	  }
	| {
			/** The raw token right after the sefer (Pattern A) or before פרק (Pattern B). */
			leadToken: string | null;
			bareForm: false;
	  }
);

/**
 * Finds raw citation-shaped spans by scanning atoms in code — deliberately
 * NOT a regex exec loop over user text. Linear-time scanning is immune to
 * the ReDoS shapes static analyzers flag (nested quantifiers, overlapping
 * character classes), and keeps every semantic rule visible:
 *
 * Form A (comma): `<sefer> [<num>] <num> , <num> (-<num>)?` — an explicit
 * comma between the perek slot and the pasuk slot keeps "בראשית ברא" from
 * matching.
 * Form B (keywords): `<sefer> [<num>] פרק <num> [,] פסוק(ים) <num> (-<num>)?`.
 * Form C (bare): `<sefer> <num> <num> [<num>] (-<num>)?` — the repo's
 * space-separated convention ("יהושע כג א"); the first numeral doubles as
 * the additional letter for split sefarim or the perek for plain ones.
 *
 * The sefer slot is up to 3 word atoms resolved by `seferSuffix` (the
 * longest canonical name, "דברי הימים", is two); numeral atoms keep the
 * exact HEBREW_NUMBER_PATTERN shape — ≤3 letters, optionally a quote mark
 * plus ≤3 more letters — enforced structurally in `isNumeralAtom`.
 */
interface Atom {
	text: string;
	start: number;
	end: number;
}

const ATOM_RUN = /[א-ת"'׳״]+|\S/g;
const WORD_ATOM = /^[א-ת"'׳״]+$/;
const MARK = /["'׳״]/g;

function tokenize(plainText: string): Atom[] {
	const atoms: Atom[] = [];
	ATOM_RUN.lastIndex = 0;
	for (let m = ATOM_RUN.exec(plainText); m; m = ATOM_RUN.exec(plainText)) {
		atoms.push({ text: m[0], start: m.index, end: m.index + m[0].length });
	}
	return atoms;
}

function isWord(atom: Atom | undefined): boolean {
	return atom !== undefined && WORD_ATOM.test(atom.text);
}

/** The inlined numeral shape + a successful Hebrew-number parse. */
function numeral(atom: Atom | undefined): number | null {
	if (atom === undefined || !WORD_ATOM.test(atom.text)) return null;
	const letters = atom.text.replace(MARK, "");
	if (letters.length === 0) return null;
	const hasMark = letters.length !== atom.text.length;
	if (!hasMark && letters.length > 3) return null;
	if (hasMark) {
		const first = atom.text.search(/["'׳״]/);
		const after = letters.length - first;
		if (first < 1 || first > 3 || after < 1 || after > 3) return null;
	}
	return parseHebrewNumber(atom.text);
}

type NumeralCache = Record<string, number>;

const isDash = (atom: Atom | undefined) =>
	atom !== undefined && (atom.text === "-" || atom.text === "–");

function cachedNumeral(
	atom: Atom | undefined,
	cache: NumeralCache,
): number | null {
	if (atom === undefined) return null;
	if (Object.hasOwn(cache, atom.text)) {
		const cached = cache[atom.text];
		return cached < 0 ? null : cached;
	}
	const value = numeral(atom);
	cache[atom.text] = value ?? -1;
	return value;
}

/** Consumes `-<num>` after `atoms[i]`; returns the end atom index + value. */
function rangeTail(
	atoms: Atom[],
	i: number,
	cache: NumeralCache,
): { endIndex: number; pasukTo: number } | null {
	const value = isDash(atoms[i]) ? cachedNumeral(atoms[i + 1], cache) : null;
	return value === null ? null : { endIndex: i + 1, pasukTo: value };
}

/**
 * The ≤3 word atoms immediately before `numStart`, returned with the
 * resolved sefer. Mirrors the former lazy regex slot: noise words fall out
 * through `seferSuffix`, which tries every letter-granular start.
 */
function slotBefore(
	atoms: Atom[],
	numStart: number,
	trie: SeferNameNode,
	lastLetters: ReadonlySet<string>,
	plainText: string,
	slotCache: Map<string, { sefer: string; offset: number } | null>,
): { sefer: string; spanStart: number } | null {
	const finalText = atoms[numStart - 1]?.text ?? "";
	let finalIndex = finalText.length - 1;
	while (
		finalIndex >= 0 &&
		(finalText[finalIndex] === '"' ||
			finalText[finalIndex] === "'" ||
			finalText[finalIndex] === "׳" ||
			finalText[finalIndex] === "״")
	)
		finalIndex -= 1;
	if (finalIndex < 0 || !lastLetters.has(finalText[finalIndex])) return null;
	let first = numStart - 1;
	if (!isWord(atoms[first])) return null;
	while (numStart - first < 3 && isWord(atoms[first - 1])) {
		first -= 1;
	}
	const slotStart = atoms[first].start;
	const slotText = plainText.slice(slotStart, atoms[numStart - 1].end);
	let hit: { sefer: string; offset: number } | null | undefined;
	if (slotCache.has(slotText)) hit = slotCache.get(slotText) ?? null;
	else {
		hit = seferSuffix(slotText, trie);
		slotCache.set(slotText, hit);
	}
	if (!hit) return null;
	return { sefer: hit.sefer, spanStart: slotStart + hit.offset };
}

function pushSpan(
	spans: RawSpan[],
	slot: { sefer: string; spanStart: number },
	fields: { numbers: number[] } & (
		| { leadToken: string; bareForm: true }
		| { leadToken: string | null; bareForm: false }
	),
	endAtom: Atom,
	plainText: string,
): void {
	const quote = plainText.slice(slot.spanStart, endAtom.end).trim();
	const span = {
		sefer: slot.sefer,
		numbers: fields.numbers,
		quote,
		spanStart: slot.spanStart,
		spanEnd: slot.spanStart + quote.length,
	};
	if (fields.bareForm)
		spans.push({
			...span,
			leadToken: fields.leadToken,
			bareForm: true,
		});
	else
		spans.push({
			...span,
			leadToken: fields.leadToken,
			bareForm: false,
		});
}

function findSpans(
	plainText: string,
	trie: SeferNameNode,
	lastLetters: ReadonlySet<string>,
	numbers: NumeralCache,
): RawSpan[] {
	const atoms = tokenize(plainText);
	const slotCache = new Map<string, { sefer: string; offset: number } | null>();
	const spans: RawSpan[] = [];

	// Form A — `<sefer> [<num>] <num> , <num> (-<num>)?`, anchored on commas.
	for (let i = 0; i < atoms.length; i += 1) {
		if (atoms[i].text !== ",") continue;
		const perek = cachedNumeral(atoms[i - 1], numbers);
		const pasuk = cachedNumeral(atoms[i + 1], numbers);
		if (perek === null || pasuk === null) continue;
		const lead = cachedNumeral(atoms[i - 2], numbers);
		const numStart = lead === null ? i - 1 : i - 2;
		const slot = slotBefore(
			atoms,
			numStart,
			trie,
			lastLetters,
			plainText,
			slotCache,
		);
		if (!slot) continue;
		const tail = rangeTail(atoms, i + 2, numbers);
		pushSpan(
			spans,
			slot,
			{
				leadToken: lead === null ? null : atoms[i - 2].text,
				numbers: tail ? [perek, pasuk, tail.pasukTo] : [perek, pasuk],
				bareForm: false,
			},
			tail ? atoms[tail.endIndex] : atoms[i + 1],
			plainText,
		);
	}

	// Form B — `<sefer> [<num>] פרק <num> [,] פסוק(ים) <num> (-<num>)?`.
	for (let i = 0; i < atoms.length; i += 1) {
		const word = atoms[i].text;
		if (word !== "פסוק" && word !== "פסוקים") continue;
		const pasuk = cachedNumeral(atoms[i + 1], numbers);
		if (pasuk === null) continue;
		let perekIndex = i - 1;
		if (atoms[perekIndex]?.text === ",") perekIndex -= 1;
		const perek = cachedNumeral(atoms[perekIndex], numbers);
		if (perek === null || atoms[perekIndex - 1]?.text !== "פרק") continue;
		const lead = cachedNumeral(atoms[perekIndex - 2], numbers);
		// The sefer slot ends just before the additional lead or before פרק.
		const numStart = lead === null ? perekIndex - 1 : perekIndex - 2;
		const slot = slotBefore(
			atoms,
			numStart,
			trie,
			lastLetters,
			plainText,
			slotCache,
		);
		if (!slot) continue;
		const tail = rangeTail(atoms, i + 2, numbers);
		pushSpan(
			spans,
			slot,
			{
				leadToken: lead === null ? null : atoms[perekIndex - 2].text,
				numbers: tail ? [perek, pasuk, tail.pasukTo] : [perek, pasuk],
				bareForm: false,
			},
			tail ? atoms[tail.endIndex] : atoms[i + 1],
			plainText,
		);
	}

	// Form C — `<sefer> <num> <num> [<num>] (-<num>)?`, bare space-separated.
	for (let i = 0; i + 1 < atoms.length; i += 1) {
		const lead = cachedNumeral(atoms[i], numbers);
		const second = cachedNumeral(atoms[i + 1], numbers);
		if (lead === null || second === null) continue;
		const slot = slotBefore(atoms, i, trie, lastLetters, plainText, slotCache);
		if (!slot) continue;
		const third = cachedNumeral(atoms[i + 2], numbers);
		const afterThird = third === null ? i + 2 : i + 3;
		const tail = rangeTail(atoms, afterThird, numbers);
		pushSpan(
			spans,
			slot,
			{
				leadToken: atoms[i].text,
				numbers: [
					second,
					...(third === null ? [] : [third]),
					...(tail ? [tail.pasukTo] : []),
				],
				bareForm: true,
			},
			tail
				? atoms[tail.endIndex]
				: third === null
					? atoms[i + 1]
					: atoms[i + 2],
			plainText,
		);
	}
	return spans;
}

function ambiguous(
	span: RawSpan,
	reason: string,
	dependencyPerekIds: number[] = [],
): AmbiguousCitation {
	return {
		quote: span.quote,
		spanStart: span.spanStart,
		spanEnd: span.spanEnd,
		reason,
		dependencyPerekIds,
	};
}

/** Resolves one raw span into canonical coordinates — or a held ambiguity. */
function interpret(
	span: RawSpan,
	catalogue: TargetCatalogue,
): ResolvedCitation | AmbiguousCitation | null {
	const alias = SEFER_ALIASES[span.sefer];
	const canonicalSefer = alias?.sefer ?? span.sefer;
	const letters = catalogueAdditionalLetters(catalogue, canonicalSefer);

	let additional = alias?.additional ?? null;
	let numbers = span.numbers;
	if (letters.size > 0 && additional === null) {
		// The lead token sits before the numbers list in all three patterns.
		const lead = span.leadToken?.replace(/["'׳״]/g, "") ?? null;
		if (lead !== null && letters.has(lead)) {
			// "שמואל ב ה, ז" / "שמואל ב ה ז": the lead token is the additional letter.
			additional = lead;
		} else {
			// "שמואל ה, ז" (missing letter) and "שמואל א, ג" (א could be the
			// additional or the perek) are both unresolvable without guessing.
			return ambiguous(
				span,
				`"${span.quote}" — ${span.sefer} has additionals and the citation does not pin one unambiguously`,
				cataloguePerakimForSefer(catalogue, canonicalSefer)
					.filter(
						(p) =>
							p.perekInContext ===
							(span.bareForm
								? parseHebrewNumber(span.leadToken)
								: span.numbers[0]),
					)
					.map((p) => p.id),
			);
		}
	} else if (span.bareForm) {
		// Bare form on a plain (or alias-pinned) sefer: the first token is the
		// perek itself — prepend it back onto the numbers list.
		const leadNum = parseHebrewNumber(span.leadToken);
		/* istanbul ignore next -- bareForm spans are only emitted for a lead
		   token that already parsed as a numeral */
		if (leadNum !== null) numbers = [leadNum, ...numbers];
	}

	if (numbers.length < 2 || numbers.length > 3) return null;
	const [perek, pasuk, pasukTo = pasuk] = numbers;
	const resolution = resolvePerekRef(catalogue, {
		sefer: canonicalSefer,
		additional,
		perek,
		pasuk,
	});
	const dependencies =
		resolution.kind === "resolved"
			? [resolution.perek.id]
			: resolution.kind === "ambiguous"
				? resolution.candidates
						.filter((p) => p.perekInContext === perek)
						.map((p) => p.id)
				: [];
	if (pasukTo < pasuk || pasukTo - pasuk >= MAX_CITATION_RANGE) {
		return ambiguous(
			span,
			`implausible pasuk range in "${span.quote}"`,
			dependencies,
		);
	}
	if (resolution.kind === "not-found") return null;
	if (resolution.kind === "ambiguous") {
		return ambiguous(
			span,
			`"${span.quote}" matches ${resolution.candidates.length} perakim`,
			dependencies,
		);
	}
	const resolvedPerek = resolution.perek;
	if (resolvedPerek.pasukCount !== null && pasukTo > resolvedPerek.pasukCount) {
		return ambiguous(
			span,
			`pasuk ${pasukTo} out of range for ${cataloguePerekLabel(resolvedPerek)} (1-${resolvedPerek.pasukCount})`,
			[resolvedPerek.id],
		);
	}
	return {
		perekId: resolvedPerek.id,
		pasuk,
		pasukTo,
		label:
			pasukTo === pasuk
				? cataloguePasukLabel(resolvedPerek, pasuk)
				: `${cataloguePasukLabel(resolvedPerek, pasuk)}-${toHebrewLetters(pasukTo)}`,
		quote: span.quote,
		spanStart: span.spanStart,
		spanEnd: span.spanEnd,
	};
}

/**
 * Extracts every pasuk-level citation from the article's plain-text view.
 * Deterministic: same input ⇒ same output — the offline draft path's
 * evidence anchor.
 */
export function extractCitations(
	plainText: string,
	catalogue: TargetCatalogue,
): CitationExtraction {
	const names = catalogueCitationNames(catalogue);
	const trie = seferNameTrie(names);
	const lastLetters = new Set([...names].map((name) => name.at(-1) ?? ""));
	const resolved: ResolvedCitation[] = [];
	const ambiguous: AmbiguousCitation[] = [];
	for (const span of findSpans(
		plainText,
		trie,
		lastLetters,
		Object.create(null),
	)) {
		const outcome = interpret(span, catalogue);
		if (!outcome) continue;
		if ("reason" in outcome) ambiguous.push(outcome);
		else resolved.push(outcome);
	}
	return { resolved, ambiguous };
}

/** Evidence record for a resolved citation. */
export function citationEvidence(citation: ResolvedCitation): ProposalEvidence {
	return {
		quote: citation.quote,
		spanStart: citation.spanStart,
		spanEnd: citation.spanEnd,
	};
}

import { canonicalJson } from "../canonical-json";
import {
	projectArticleLinks,
	validateArticleLinkChange,
	validateArticleLinkState,
} from "./contribution-article-links";
import { validateArticleMentionChange } from "./contribution-article-mentions";
import { contributionIdentifierKey } from "./contribution-identifiers";
import {
	placeOccurrenceKey,
	validatePlaceProfile,
} from "./contribution-place-profile";
import {
	type ChangeInput,
	type ChangeState,
	type ReviewedChange,
	sameState,
	validateChanges,
} from "./contributions";
import { normalizePediaName } from "./pedia-names";

function input(change: ReviewedChange) {
	const { kind, targetId, after } = change;
	return { kind, targetId, after };
}

function conflictingChange(): never {
	throw new Error("העבודה החדשה מתנגשת עם שינוי שממתין בהצעה הפתוחה.");
}

function creationAddress(change: ReviewedChange) {
	if (change.kind === "alias_mapping") {
		const name = change.after?.name ?? change.before?.name;
		if (typeof name === "string") return normalizePediaName(name).toLowerCase();
	}
	if (change.kind === "entry" && typeof change.after?.uniqueName === "string")
		return normalizePediaName(change.after.uniqueName).toLowerCase();
	if (change.kind === "place_profile") {
		const entry = change.after?.entry;
		if (
			entry &&
			typeof entry === "object" &&
			!Array.isArray(entry) &&
			typeof entry.uniqueName === "string"
		)
			return normalizePediaName(entry.uniqueName).toLowerCase();
	}
}

function matchingOperation(a: ReviewedChange, b: ReviewedChange): boolean {
	if (a.kind !== b.kind) return false;
	if (
		contributionIdentifierKey(a.targetId) ===
		contributionIdentifierKey(b.targetId)
	)
		return true;
	const address = creationAddress(a);
	if (address !== undefined && address === creationAddress(b)) return true;
	return a.before === null && b.before === null && sameState(a.after, b.after);
}

function articleMentionAfter(
	existing: ReviewedChange,
	incoming: ReviewedChange,
) {
	const left = validateArticleMentionChange(input(existing)).after;
	const right = validateArticleMentionChange(input(incoming)).after;
	if (left.contentHash !== right.contentHash) conflictingChange();
	const links = [...left.links];
	for (const link of right.links) {
		const overlap = links.find(
			(a) => a.spanStart < link.spanEnd && link.spanStart < a.spanEnd,
		);
		if (!overlap) {
			links.push(link);
			continue;
		}
		if (
			overlap.spanStart !== link.spanStart ||
			overlap.spanEnd !== link.spanEnd ||
			contributionIdentifierKey(overlap.entryId) !==
				contributionIdentifierKey(link.entryId)
		)
			conflictingChange();
	}
	return {
		contentHash: left.contentHash,
		links: links.sort((a, b) => a.spanStart - b.spanStart),
	};
}

function articleLinkAfter(existing: ReviewedChange, incoming: ReviewedChange) {
	if (!sameState(existing.before, incoming.before)) conflictingChange();
	const base = validateArticleLinkState(existing.before);
	const left = validateArticleLinkChange(input(existing)).after;
	const right = validateArticleLinkChange(input(incoming)).after;
	const current = projectArticleLinks(base, left);
	const both = projectArticleLinks(current, right);
	if (
		!sameState(
			both,
			projectArticleLinks(projectArticleLinks(base, right), left),
		)
	)
		conflictingChange();
	if (sameState(current, both)) return left;
	const seen = new Set(left.commands.map(canonicalJson));
	const combined = {
		commands: [
			...left.commands,
			...right.commands.filter((command) => !seen.has(canonicalJson(command))),
		],
	};
	// A repeat can restore a value changed by an intervening command.
	if (!sameState(projectArticleLinks(base, combined), both))
		conflictingChange();
	return combined;
}

function placeProfileAfter(existing: ReviewedChange, incoming: ReviewedChange) {
	const left = validatePlaceProfile(input(existing)).after;
	const right = validatePlaceProfile(input(incoming)).after;
	if (
		!sameState(left.entry, right.entry) ||
		(left.identification &&
			right.identification &&
			!sameState(left.identification, right.identification))
	)
		conflictingChange();
	const occurrences = [...left.occurrences];
	for (const occurrence of right.occurrences) {
		const position = placeOccurrenceKey(occurrence);
		const duplicate = occurrences.find(
			(other) => placeOccurrenceKey(other) === position,
		);
		if (duplicate) {
			if (duplicate.text !== occurrence.text) conflictingChange();
			continue;
		}
		const overlap = occurrences.find(
			(other) =>
				other.perekId === occurrence.perekId &&
				other.pasukNumber === occurrence.pasukNumber &&
				other.segmentStart <= occurrence.segmentEnd &&
				occurrence.segmentStart <= other.segmentEnd,
		);
		if (overlap) conflictingChange();
		occurrences.push(occurrence);
	}
	return {
		entry: left.entry,
		occurrences,
		identification: left.identification ?? right.identification,
	};
}

function preferredValue<T>(base: T, left: T, right: T): T {
	if (sameState(right, base) || sameState(left, right)) return left;
	if (sameState(left, base)) return right;
	return conflictingChange();
}

function aliasTargets(
	value: ChangeState[string] | undefined,
): Map<string, ChangeState[string]> {
	const byEntry = new Map<string, ChangeState[string]>();
	if (Array.isArray(value))
		for (const target of value)
			if (
				target &&
				typeof target === "object" &&
				!Array.isArray(target) &&
				typeof target.entryId === "string"
			)
				byEntry.set(contributionIdentifierKey(target.entryId), target);
	return byEntry;
}

function aliasAfter(existing: ReviewedChange, incoming: ReviewedChange) {
	const name = existing.after?.name;
	if (typeof name !== "string" || name !== incoming.after?.name)
		conflictingChange();
	const before = aliasTargets(existing.before?.targets);
	const left = aliasTargets(existing.after?.targets);
	const right = aliasTargets(incoming.after?.targets);
	const entries = new Set([...left.keys(), ...right.keys()]);
	const targets = [...entries].flatMap((entry) => {
		const chosen = preferredValue(
			before.get(entry),
			left.get(entry),
			right.get(entry),
		);
		return chosen === undefined ? [] : [chosen];
	});
	return { name, targets };
}

function mergedAfter(
	existing: ReviewedChange,
	incoming: ReviewedChange,
): ChangeState | null {
	if (sameState(existing.after, incoming.after)) return existing.after;
	if (!existing.after || !incoming.after) return conflictingChange();
	if (existing.kind === "article_mentions")
		return articleMentionAfter(existing, incoming) as unknown as ChangeState;
	if (existing.kind === "article_links")
		return articleLinkAfter(existing, incoming) as unknown as ChangeState;
	if (existing.kind === "place_profile")
		return placeProfileAfter(existing, incoming) as unknown as ChangeState;
	if (!sameState(existing.before, incoming.before)) return conflictingChange();
	if (existing.kind === "alias_mapping") return aliasAfter(existing, incoming);
	if (!existing.before) return conflictingChange();
	const keys = new Set([
		...Object.keys(existing.before),
		...Object.keys(existing.after),
		...Object.keys(incoming.after),
	]);
	const after: ChangeState = {};
	for (const key of keys) {
		const value = preferredValue(
			existing.before[key],
			existing.after[key],
			incoming.after[key],
		);
		if (value !== undefined) after[key] = value;
	}
	return after;
}

/** Combine independently reviewed work for the same master object. The caller
 * owns state/base refresh, authorization, subject locking and approval. */
export function appendContributionChanges(
	existing: readonly ReviewedChange[],
	incoming: readonly ReviewedChange[],
): { changes: ChangeInput[]; changed: boolean } {
	const combined = [...existing];
	let changed = false;
	for (const change of incoming) {
		const index = combined.findIndex((other) =>
			matchingOperation(other, change),
		);
		if (index === -1) {
			combined.push(change);
			changed = true;
			continue;
		}
		const previous = combined[index];
		const after = mergedAfter(previous, change);
		if (sameState(previous.after, after)) continue;
		combined[index] = { ...previous, after };
		changed = true;
	}
	return {
		changes: combined.length ? validateChanges(combined.map(input)) : [],
		changed,
	};
}

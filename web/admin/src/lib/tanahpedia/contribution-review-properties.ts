import type { ContributionDismissal } from "./contribution-dismissals";
import { contributionIdentifierKey } from "./contribution-identifiers";
import type {
	PlaceProfileBase,
	PlaceProfileChange,
} from "./contribution-place-profile";
import {
	type ChangeState,
	type ChangeValue,
	type ReviewedChange,
	sameState,
	validateChange,
} from "./contributions";

export type PropertyDismissal = Extract<
	ContributionDismissal,
	{ kind: "property" }
>;
export type MemberDismissal = Extract<
	ContributionDismissal,
	{ kind: "set_member" }
>;
export type RequiredReplacement = Pick<ReviewedChange, "kind" | "targetId"> & {
	property: string;
};

const placeEntryProperties = new Set([
	"entry.title",
	"entry.uniqueName",
	"entry.displayName",
]);
const placePointProperties = new Set([
	"identification.modernName",
	"identification.coordinates",
	"identification.basis",
	"identification.citation",
	"identification.coordinateCitation",
]);

export function reviewedPropertyValue(
	state: ChangeState | null,
	property: string,
): ChangeValue | undefined {
	if (!state) return undefined;
	const [section, key] = property.split(".");
	if (!key) return Object.hasOwn(state, section) ? state[section] : undefined;
	const sectionValue = Object.hasOwn(state, section) ? state[section] : null;
	if (
		!sectionValue ||
		typeof sectionValue !== "object" ||
		Array.isArray(sectionValue)
	)
		return undefined;
	if (section === "identification" && key === "coordinates")
		return [sectionValue.latitude, sectionValue.longitude];
	return Object.hasOwn(sectionValue, key) ? sectionValue[key] : undefined;
}

export function matchesReplacement(
	change: Pick<ReviewedChange, "kind" | "targetId">,
	replacement: RequiredReplacement,
) {
	return (
		change.kind === replacement.kind &&
		contributionIdentifierKey(change.targetId) ===
			contributionIdentifierKey(replacement.targetId)
	);
}

export function proposedProperty(
	change: ReviewedChange,
	property: string,
): boolean {
	if (change.kind === "place_profile") {
		const after = change.after as unknown as PlaceProfileChange;
		const before = change.before as unknown as PlaceProfileBase | null;
		if (placeEntryProperties.has(property)) return Boolean(after.entry);
		if (!placePointProperties.has(property) || !after.identification)
			return false;
		if (!before?.identification) return true;
		const value = reviewedPropertyValue(change.after, property);
		return (
			(property === "identification.citation" ||
				property === "identification.coordinateCitation") &&
			typeof value === "string" &&
			!before.identification.citations.includes(value)
		);
	}
	return (
		change.after !== null &&
		Object.hasOwn(change.after, property) &&
		!sameState(
			change.before?.[property] ?? null,
			change.after[property] ?? null,
		)
	);
}

export function aliasTargetKey(value: ChangeValue): string {
	if (
		typeof value !== "object" ||
		value === null ||
		Array.isArray(value) ||
		typeof value.entryId !== "string"
	)
		throw new Error("Invalid reviewed alias target");
	return contributionIdentifierKey(value.entryId);
}

export function aliasTargets(
	state: ChangeState | null,
): Map<string, ChangeValue> {
	const targets = state?.targets;
	return new Map(
		Array.isArray(targets)
			? targets.map((target) => [aliasTargetKey(target), target])
			: [],
	);
}

export function proposedAliasMember(change: ReviewedChange, key: string) {
	const before = aliasTargets(change.before);
	const after = aliasTargets(change.after);
	return !sameState(before.get(key) ?? null, after.get(key) ?? null);
}

function checkedAfter(
	change: ReviewedChange,
	after: ChangeState,
	verseCounts?: ReadonlyMap<number, number | null>,
): ChangeState | null {
	try {
		if (
			change.kind === "source_reference" &&
			(after.targetId !== change.after?.targetId ||
				after.targetKind !== change.after?.targetKind)
		)
			return null;
		const checked = validateChange({
			kind: change.kind,
			targetId: change.targetId,
			after,
		}).after as ChangeState;
		if (
			(change.kind === "source_reference" || change.kind === "entity_source") &&
			typeof checked.perekId === "number" &&
			typeof checked.pasukNumber === "number" &&
			![change.before, change.after].some(
				(state) =>
					state?.perekId === checked.perekId &&
					state.pasukNumber === checked.pasukNumber,
			) &&
			checked.pasukNumber > (verseCounts?.get(checked.perekId) ?? 0)
		)
			return null;
		return checked;
	} catch {
		return null;
	}
}

export function dismissReviewedProperties(
	change: ReviewedChange,
	properties: ReadonlySet<string>,
	members: ReadonlyMap<string, ReadonlySet<string>>,
	verseCounts?: ReadonlyMap<number, number | null>,
): { after: ChangeState | null; required: string[] } {
	if (!change.after)
		throw new Error("A deleted record can only be dismissed as a whole");
	const pending: ChangeState = { ...change.after };
	for (const [property, keys] of members) {
		if (change.kind !== "alias_mapping" || property !== "targets")
			throw new Error("This collection does not support individual members");
		const before = aliasTargets(change.before);
		const after = aliasTargets(change.after);
		for (const key of keys) {
			if (sameState(before.get(key) ?? null, after.get(key) ?? null))
				throw new Error("The proposed alias target no longer differs");
			const original = before.get(key);
			if (original) after.set(key, original);
			else after.delete(key);
		}
		pending.targets = [...after.values()];
		if (!after.size && !change.before) return { after: null, required: [] };
	}
	const check = (after: ChangeState) =>
		checkedAfter(change, after, verseCounts);
	const afterMembers = members.size ? check(pending) : pending;
	if (!afterMembers) throw new Error("Keep at least one valid alias target");
	const restore = (property: string) => change.before?.[property] ?? null;
	const restored = { ...afterMembers };
	for (const property of properties) restored[property] = restore(property);
	const all = check(restored);
	if (all) return { after: all, required: [] };

	const required: string[] = [];
	const coordinates =
		change.kind === "place" &&
		properties.has("latitude") &&
		properties.has("longitude")
			? check({
					...afterMembers,
					latitude: restore("latitude"),
					longitude: restore("longitude"),
				})
			: null;
	let after = coordinates ?? afterMembers;
	for (const property of properties) {
		if (coordinates && (property === "latitude" || property === "longitude"))
			continue;
		const candidate = check({
			...after,
			[property]: restore(property),
		});
		if (candidate) after = candidate;
		else required.push(property);
	}
	return { after, required };
}

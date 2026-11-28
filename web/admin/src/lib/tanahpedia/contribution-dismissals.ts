import {
	MAX_PLACE_OCCURRENCES,
	placeIdentificationCitations,
	placeOccurrenceKey,
	placeProfileHasEffect,
	validatePlaceProfile,
	validatePlaceProfileBase,
} from "./contribution-place-profile";
import {
	type ChangeState,
	type ReviewedChange,
	record,
	rejectUnknown,
} from "./contributions";

export type ContributionDismissal =
	| { kind: "change"; changeIndex: number }
	| {
			kind: "place_occurrence";
			changeIndex: number;
			occurrenceKey: string;
	  }
	| { kind: "place_identification"; changeIndex: number };

export function validateContributionDismissals(
	value: unknown,
): ContributionDismissal[] {
	if (
		!Array.isArray(value) ||
		value.length === 0 ||
		value.length > MAX_PLACE_OCCURRENCES + 40
	)
		throw new Error("Select proposed changes to dismiss");
	return value.map((raw) => {
		const input = record(raw, "dismissal");
		if (
			!Number.isSafeInteger(input.changeIndex) ||
			Number(input.changeIndex) < 0
		)
			throw new Error("Invalid dismissed change index");
		const changeIndex = Number(input.changeIndex);
		if (input.kind === "place_occurrence") {
			rejectUnknown(input, ["kind", "changeIndex", "occurrenceKey"]);
			if (
				typeof input.occurrenceKey !== "string" ||
				!input.occurrenceKey.length ||
				input.occurrenceKey.length > 100
			)
				throw new Error("Invalid dismissed word occurrence");
			return {
				kind: input.kind,
				changeIndex,
				occurrenceKey: input.occurrenceKey,
			};
		}
		rejectUnknown(input, ["kind", "changeIndex"]);
		if (input.kind !== "change" && input.kind !== "place_identification")
			throw new Error("Unsupported dismissal kind");
		return { kind: input.kind, changeIndex };
	});
}

/** Narrow a stored reviewed sequence; never recapture or alter canonical facts. */
export function applyContributionDismissals(
	changes: readonly ReviewedChange[],
	value: unknown,
): { changes: ReviewedChange[]; dismissals: ContributionDismissal[] } {
	const dismissals = validateContributionDismissals(value);
	const selected = new Map<
		number,
		{ whole: boolean; occurrences: Set<string>; identification: boolean }
	>();
	for (const dismissal of dismissals) {
		const change = changes[dismissal.changeIndex];
		if (!change) throw new Error("The dismissed change no longer exists");
		const group = selected.get(dismissal.changeIndex) ?? {
			whole: false,
			occurrences: new Set<string>(),
			identification: false,
		};
		if (
			group.whole ||
			(dismissal.kind === "change" &&
				(group.occurrences.size > 0 || group.identification))
		)
			throw new Error("Dismissal selections overlap");
		if (dismissal.kind === "change") group.whole = true;
		else {
			if (change.kind !== "place_profile")
				throw new Error("Only a place profile supports partial fact dismissal");
			if (dismissal.kind === "place_identification") {
				if (group.identification)
					throw new Error("A place identification was selected twice");
				group.identification = true;
			} else {
				if (group.occurrences.has(dismissal.occurrenceKey))
					throw new Error("A word occurrence was selected twice");
				group.occurrences.add(dismissal.occurrenceKey);
			}
		}
		selected.set(dismissal.changeIndex, group);
	}
	const remaining = changes.flatMap((change, index): ReviewedChange[] => {
		const group = selected.get(index);
		if (!group) return [change];
		if (group.whole) return [];
		const { after } = validatePlaceProfile({
			targetId: change.targetId,
			after: change.after,
		});
		const before =
			change.before === null ? null : validatePlaceProfileBase(change.before);
		if (group.identification && !after.identification)
			throw new Error("The proposed identification no longer exists");
		if (
			group.identification &&
			after.identification &&
			placeIdentificationCitations(after.identification).every((citation) =>
				before?.identification?.citations.includes(citation),
			)
		)
			throw new Error("Only proposed identification facts can be dismissed");
		const keys = new Set(after.occurrences.map(placeOccurrenceKey));
		const canonicalKeys = new Set(before?.occurrences.map(placeOccurrenceKey));
		for (const key of group.occurrences) {
			if (!keys.has(key))
				throw new Error("The proposed word occurrence no longer exists");
			if (canonicalKeys.has(key))
				throw new Error("Only proposed word occurrences can be dismissed");
		}
		const next = {
			...after,
			occurrences: after.occurrences.filter(
				(occurrence) => !group.occurrences.has(placeOccurrenceKey(occurrence)),
			),
			identification: group.identification ? null : after.identification,
		};
		if (!next.occurrences.length && !next.identification && next.entry) {
			if (change.before !== null)
				throw new Error("Invalid proposed place entry base");
			return [
				{
					kind: "entry",
					targetId: change.targetId,
					before: null,
					after: { ...next.entry, entityType: "PLACE" },
					labels: {},
				},
			];
		}
		const remainingKeys = new Set(next.occurrences.map(placeOccurrenceKey));
		const base = before && {
			...before,
			entryAddresses: next.occurrences.length ? before.entryAddresses : [],
			occurrences: before.occurrences.filter((occurrence) =>
				remainingKeys.has(placeOccurrenceKey(occurrence)),
			),
			identification: next.identification ? before.identification : null,
		};
		if (!placeProfileHasEffect(base, next)) return [];
		return [
			{
				...change,
				before: base as unknown as ChangeState | null,
				after: next as unknown as ChangeState,
				labels: Object.fromEntries(
					Object.entries(change.labels).filter(
						([key]) => !group.occurrences.has(key),
					),
				),
			},
		];
	});
	return { changes: remaining, dismissals };
}

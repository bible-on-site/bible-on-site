import { applyArticleLinkDismissals } from "./contribution-article-dismissals";
import {
	articleMentionPositionKey,
	validateArticleMentionBase,
	validateArticleMentionChange,
	validateArticleMentionSpan,
} from "./contribution-article-mentions";
import {
	MAX_PLACE_OCCURRENCES,
	placeIdentificationCitations,
	placeOccurrenceKey,
	placeProfileHasEffect,
	validatePlaceProfile,
	validatePlaceProfileBase,
} from "./contribution-place-profile";
import {
	dismissReviewedProperties,
	matchesReplacement,
	proposedProperty,
	type RequiredReplacement,
	reviewedPropertyValue,
} from "./contribution-review-properties";
import {
	type ChangeState,
	contributionHasEffect,
	type ReviewedChange,
	record,
	rejectUnknown,
} from "./contributions";

export type ContributionDismissal =
	| { kind: "change"; changeIndex: number }
	| { kind: "place_occurrence"; changeIndex: number; occurrenceKey: string }
	| { kind: "place_identification"; changeIndex: number }
	| {
			kind: "article_mention";
			changeIndex: number;
			spanStart: number;
			spanEnd: number;
	  }
	| { kind: "property"; changeIndex: number; property: string }
	| {
			kind: "set_member";
			changeIndex: number;
			property: string;
			memberKey: string;
	  };

export type GranularDismissal = Extract<
	ContributionDismissal,
	{ kind: "property" | "set_member" }
>;

function dismissalKey(value: unknown, field: string): string {
	if (typeof value !== "string" || !value.length || value.length > 100)
		throw new Error(`Invalid dismissed ${field}`);
	return value;
}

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
		if (input.kind === "article_mention") {
			rejectUnknown(input, ["kind", "changeIndex", "spanStart", "spanEnd"]);
			return {
				kind: input.kind,
				changeIndex,
				...validateArticleMentionSpan(input.spanStart, input.spanEnd),
			};
		}
		if (input.kind === "place_occurrence") {
			rejectUnknown(input, ["kind", "changeIndex", "occurrenceKey"]);
			return {
				kind: input.kind,
				changeIndex,
				occurrenceKey: dismissalKey(input.occurrenceKey, "word occurrence"),
			};
		}
		if (input.kind === "property" || input.kind === "set_member") {
			rejectUnknown(
				input,
				input.kind === "property"
					? ["kind", "changeIndex", "property"]
					: ["kind", "changeIndex", "property", "memberKey"],
			);
			const property = dismissalKey(input.property, "property");
			if (!/^[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)?$/.test(property))
				throw new Error("Invalid dismissed property");
			return input.kind === "property"
				? { kind: input.kind, changeIndex, property }
				: {
						kind: input.kind,
						changeIndex,
						property,
						memberKey: dismissalKey(input.memberKey, "collection member"),
					};
		}
		rejectUnknown(input, ["kind", "changeIndex"]);
		if (input.kind !== "change" && input.kind !== "place_identification")
			throw new Error("Unsupported dismissal kind");
		return { kind: input.kind, changeIndex };
	});
}

function selectionGroup() {
	return {
		whole: false,
		occurrences: new Set<string>(),
		articleReferences: new Set<string>(),
		identification: false,
		properties: new Set<string>(),
		members: new Map<string, Set<string>>(),
		granular: [] as GranularDismissal[],
	};
}

type SelectionGroup = ReturnType<typeof selectionGroup>;

function select(
	group: SelectionGroup,
	dismissal: ContributionDismissal,
	change: ReviewedChange,
) {
	if (
		group.whole ||
		(dismissal.kind === "change" &&
			(group.occurrences.size ||
				group.articleReferences.size ||
				group.identification ||
				group.granular.length))
	)
		throw new Error("Dismissal selections overlap");
	if (dismissal.kind === "change") group.whole = true;
	else if (dismissal.kind === "article_mention") {
		if (change.kind !== "article_mentions")
			throw new Error(
				"Only an article reference proposal supports this selection",
			);
		const key = articleMentionPositionKey(dismissal);
		if (group.articleReferences.has(key))
			throw new Error("An article reference was selected twice");
		group.articleReferences.add(key);
	} else if (dismissal.kind === "property" || dismissal.kind === "set_member") {
		const { property } = dismissal;
		if (
			group.properties.has(property) ||
			(dismissal.kind === "property" && group.members.has(property)) ||
			(group.identification && property.startsWith("identification."))
		)
			throw new Error("Dismissal selections overlap");
		if (dismissal.kind === "property") group.properties.add(property);
		else {
			const keys = group.members.get(property) ?? new Set<string>();
			if (keys.has(dismissal.memberKey))
				throw new Error("A collection member was selected twice");
			keys.add(dismissal.memberKey);
			group.members.set(property, keys);
		}
		group.granular.push(dismissal);
	} else {
		if (change.kind !== "place_profile")
			throw new Error("Only a place profile supports partial fact dismissal");
		if (dismissal.kind === "place_identification") {
			if (group.identification)
				throw new Error("A place identification was selected twice");
			if (
				[...group.properties].some((key) => key.startsWith("identification."))
			)
				throw new Error("Dismissal selections overlap");
			group.identification = true;
		} else {
			if (group.occurrences.has(dismissal.occurrenceKey))
				throw new Error("A word occurrence was selected twice");
			group.occurrences.add(dismissal.occurrenceKey);
		}
	}
}

function dismissPlaceFacts(
	change: ReviewedChange,
	group: SelectionGroup,
): ReviewedChange | null {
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
		return {
			kind: "entry",
			targetId: change.targetId,
			before: null,
			after: { ...next.entry, entityType: "PLACE" },
			labels: {},
		};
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
	if (!placeProfileHasEffect(base, next)) return null;
	return {
		...change,
		before: base as unknown as ChangeState | null,
		after: next as unknown as ChangeState,
		labels: Object.fromEntries(
			Object.entries(change.labels).filter(
				([key]) => !group.occurrences.has(key),
			),
		),
	};
}

function replacement(
	change: ReviewedChange,
	property: string,
): RequiredReplacement {
	return { kind: change.kind, targetId: change.targetId, property };
}

/** Narrow a stored reviewed sequence without recapturing or altering canonical facts. */
export function applyContributionDismissals(
	changes: readonly ReviewedChange[],
	value: unknown,
	pending: readonly RequiredReplacement[] = [],
	verseCounts?: ReadonlyMap<number, number | null>,
): {
	changes: ReviewedChange[];
	dismissals: ContributionDismissal[];
	replacements: RequiredReplacement[];
} {
	const dismissals = validateContributionDismissals(value);
	const selected = new Map<number, SelectionGroup>();
	for (const dismissal of dismissals) {
		const change = changes[dismissal.changeIndex];
		if (!change) throw new Error("The dismissed change no longer exists");
		const group = selected.get(dismissal.changeIndex) ?? selectionGroup();
		select(group, dismissal, change);
		selected.set(dismissal.changeIndex, group);
	}

	const replacements: RequiredReplacement[] = [];
	const remaining = changes.flatMap((change, index): ReviewedChange[] => {
		const group = selected.get(index);
		const kept = pending.filter((entry) => matchesReplacement(change, entry));
		if (!group) {
			replacements.push(...kept);
			return [change];
		}
		if (group.whole) return [];
		if (change.kind === "article_links") {
			const next = applyArticleLinkDismissals(change, group.granular);
			return next ? [next] : [];
		}
		if (change.kind === "article_mentions") {
			if (group.granular.length)
				throw new Error("Select each proposed article reference by its span");
			const { after } = validateArticleMentionChange({
				targetId: change.targetId,
				after: change.after,
			});
			const links = after.links.filter(
				(link) => !group.articleReferences.has(articleMentionPositionKey(link)),
			);
			if (after.links.length - links.length !== group.articleReferences.size)
				throw new Error("The dismissed article reference no longer exists");
			if (!links.length) return [];
			const before = validateArticleMentionBase(change.before);
			const labels = { ...change.labels };
			const retainedEntries = new Set(links.map(({ entryId }) => entryId));
			for (const { entryId } of after.links) {
				if (retainedEntries.has(entryId)) continue;
				delete labels[`entryTitle:${entryId}`];
				delete labels[`entryUniqueName:${entryId}`];
			}
			const next = {
				...change,
				labels,
				before: {
					...before,
					existing: before.existing.filter((entry) =>
						links.some(
							(link) =>
								link.spanStart < entry.spanEnd &&
								entry.spanStart < link.spanEnd,
						),
					),
				} as unknown as ChangeState,
				after: { ...after, links } as unknown as ChangeState,
			};
			return contributionHasEffect(next) ? [next] : [];
		}
		for (const property of group.properties) {
			if (
				!proposedProperty(change, property) ||
				kept.some((entry) => entry.property === property)
			)
				throw new Error(
					"Only current proposed property values can be dismissed",
				);
		}
		if (change.kind === "place_profile") {
			if (group.members.size)
				throw new Error("Use exact word occurrence keys for place links");
			const next = dismissPlaceFacts(change, group);
			if (!next) return [];
			const propertyFor = (key: string) =>
				next.kind === "entry" && key.startsWith("entry.") ? key.slice(6) : key;
			for (const key of [
				...kept.map((entry) => entry.property),
				...group.properties,
			]) {
				const property = propertyFor(key);
				if (reviewedPropertyValue(next.after, property) !== undefined)
					replacements.push(replacement(next, property));
			}
			return [next];
		}
		if (
			change.kind === "metadata" &&
			group.properties.has("displayName") &&
			!group.members.size
		)
			return [];
		const result = dismissReviewedProperties(
			change,
			new Set([...kept.map((entry) => entry.property), ...group.properties]),
			group.members,
			verseCounts,
		);
		if (!result.after) return [];
		const next = { ...change, after: result.after };
		if (!contributionHasEffect(next)) return [];
		replacements.push(
			...result.required.map((property) => replacement(next, property)),
		);
		return [next];
	});
	return { changes: remaining, dismissals, replacements };
}

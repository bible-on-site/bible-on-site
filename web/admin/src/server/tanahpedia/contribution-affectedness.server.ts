import { migrationBlocked } from "~/lib/tanahpedia/contribution-api";
import {
	contributionIdentifierKey,
	isContributionRecordId,
} from "~/lib/tanahpedia/contribution-identifiers";
import {
	type Contribution,
	reviewedContributionChanges,
} from "~/lib/tanahpedia/contributions";

export function contributionAffectedIdentifiers(
	value: unknown,
	result = new Set<string>(),
): Set<string> {
	if (isContributionRecordId(value))
		result.add(contributionIdentifierKey(value));
	else if (Array.isArray(value))
		for (const child of value) contributionAffectedIdentifiers(child, result);
	else if (value && typeof value === "object") {
		const candidate = value as Record<string, unknown>;
		if (
			(candidate.kind === "article_links" ||
				candidate.kind === "article_mentions") &&
			typeof candidate.targetId === "string"
		)
			result.add(`article:${candidate.targetId}`);
		for (const child of Object.values(candidate))
			contributionAffectedIdentifiers(child, result);
	}
	return result;
}

export function contributionChangesAddressSpace(
	changes: Contribution["changes"],
): boolean {
	return changes.some(
		(change) =>
			change.kind === "entry" ||
			change.kind === "alias_mapping" ||
			(change.kind === "place_profile" && change.after?.entry != null),
	);
}

/** Narrow durable facts needed to preselect rebase candidates. The locked
 * contribution is still reread and the exact affectedness predicate rerun. */
export function contributionAffectedness(item: Contribution) {
	const changes = reviewedContributionChanges(item);
	const collision = item.domainConflict ? item.subjectConflict : undefined;
	const collisionKey =
		collision?.subject.kind === "article"
			? `article:${collision.subject.id}`
			: collision?.subject.id;
	const references = contributionAffectedIdentifiers(changes);
	if (collisionKey) references.add(collisionKey);
	return {
		references,
		migrationBlocked: migrationBlocked(item),
		addressSensitive: contributionChangesAddressSpace(changes),
		forcedRefresh: Boolean(
			(item.domainConflict && !collision) || item.deferredContentMerge,
		),
		collisionNumber: collision?.contributionNumber ?? null,
	};
}

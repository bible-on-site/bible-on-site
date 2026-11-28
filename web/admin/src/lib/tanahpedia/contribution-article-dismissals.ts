import type { PasukCoordinate } from "~/lib/article-linking/types";
import { canonicalJson } from "~/lib/canonical-json";
import {
	type ArticleDedicationAssignment,
	type ArticleLinkCommand,
	type ArticleLinkState,
	projectArticleLinks,
	validateArticleLinkChange,
	validateArticleLinkState,
} from "./contribution-article-links";
import type { ReviewedChange } from "./contributions";

const SET_PROPERTIES = [
	"coveringSources",
	"dedicationAssignments",
	"moedIds",
] as const;
const ARTICLE_PROPERTIES = [
	"perekId",
	"coverageVerified",
	...SET_PROPERTIES,
] as const;

type SetProperty = (typeof SET_PROPERTIES)[number];
type ArticleProperty = (typeof ARTICLE_PROPERTIES)[number];
type ArticleMember = PasukCoordinate | ArticleDedicationAssignment | number;
type ArticleLinkDismissal =
	| { kind: "property"; property: string }
	| { kind: "set_member"; property: string; memberKey: string };

const equal = (left: unknown, right: unknown) =>
	canonicalJson(left) === canonicalJson(right);

export function articleLinkMemberKey(member: ArticleMember): string {
	if (typeof member === "number") return String(member);
	if ("dedicationId" in member) return String(member.dedicationId);
	return `${member.perekId}:${member.pasuk}`;
}

function membersByKey<T extends ArticleMember>(members: readonly T[]) {
	return new Map(
		members.map((member) => [articleLinkMemberKey(member), member]),
	);
}

function setProperty(property: ArticleProperty): property is SetProperty {
	return SET_PROPERTIES.some((candidate) => candidate === property);
}

export function changedArticleLinkMembers(
	property: ArticleProperty,
	before: ArticleLinkState,
	after: ArticleLinkState,
): Set<string> {
	if (!setProperty(property)) return new Set();
	const old = membersByKey<ArticleMember>(before[property]);
	const next = membersByKey<ArticleMember>(after[property]);
	return new Set(
		[...new Set([...old.keys(), ...next.keys()])].filter(
			(key) => !equal(old.get(key), next.get(key)),
		),
	);
}

function restoreMembers<T extends ArticleMember>(
	before: readonly T[],
	after: T[],
	dismissed?: ReadonlySet<string>,
): T[] {
	if (!dismissed?.size) return after;
	const retained = after.filter(
		(value) => !dismissed.has(articleLinkMemberKey(value)),
	);
	const restored = before.filter((value) =>
		dismissed.has(articleLinkMemberKey(value)),
	);
	return [...retained, ...restored];
}

function membershipDelta<T extends ArticleMember>(
	before: readonly T[],
	after: readonly T[],
) {
	const previous = membersByKey(before);
	const next = membersByKey(after);
	return {
		add: after.filter((member) => !previous.has(articleLinkMemberKey(member))),
		remove: before.filter((member) => !next.has(articleLinkMemberKey(member))),
	};
}

function coverageCommands(
	before: ArticleLinkState,
	after: ArticleLinkState,
): ArticleLinkCommand[] {
	type CoverageCommand = Extract<
		ArticleLinkCommand,
		{ relationshipKey: "coveringSources" }
	>;
	const { add, remove } = membershipDelta(
		before.coveringSources,
		after.coveringSources,
	);
	const commands: CoverageCommand[] = [];
	// Add first so replacing the final linked Pasuk does not transiently clear
	// verification while there will still be coverage in the reviewed result.
	if (add.length)
		commands.push({
			relationshipKey: "coveringSources",
			action: "add",
			target: { pasukCoordinates: add },
		});
	if (remove.length)
		commands.push({
			relationshipKey: "coveringSources",
			action: "remove",
			target: { pasukCoordinates: remove },
		});
	if (
		projectArticleLinks(before, { commands }).coverageVerified !==
		after.coverageVerified
	) {
		const last = commands.at(-1);
		if (last) last.target.coverageVerified = after.coverageVerified;
		else
			commands.push({
				relationshipKey: "coveringSources",
				action: "add",
				target: {
					pasukCoordinates: [],
					coverageVerified: after.coverageVerified,
				},
			});
	}
	return commands;
}

/** Narrow the reviewed net effects while retaining earlier state for merge checks. */
export function applyArticleLinkDismissals(
	change: ReviewedChange,
	selections: readonly ArticleLinkDismissal[],
): ReviewedChange | null {
	const before = validateArticleLinkState(change.before);
	const input = validateArticleLinkChange({
		kind: change.kind,
		targetId: change.targetId,
		after: change.after,
	});
	const after = projectArticleLinks(before, input.after);
	const properties = new Set<ArticleProperty>();
	const members = new Map<SetProperty, Set<string>>();
	const changed = new Map(
		SET_PROPERTIES.map((property) => [
			property,
			changedArticleLinkMembers(property, before, after),
		]),
	);
	for (const selection of selections) {
		const property = ARTICLE_PROPERTIES.find(
			(field) => field === selection.property,
		);
		if (!property)
			throw new Error("Unsupported article-link dismissal property");
		if (properties.has(property))
			throw new Error("Article-link dismissal selections overlap");
		if (selection.kind === "property") {
			if (setProperty(property) && members.has(property))
				throw new Error("Article-link dismissal selections overlap");
			if (equal(before[property], after[property]))
				throw new Error("The selected article link did not change");
			properties.add(property);
			continue;
		}
		if (
			!setProperty(property) ||
			!changed.get(property)?.has(selection.memberKey)
		)
			throw new Error("The selected article link member did not change");
		const selected = members.get(property) ?? new Set<string>();
		if (selected.has(selection.memberKey))
			throw new Error("Article link member was selected twice");
		selected.add(selection.memberKey);
		members.set(property, selected);
	}

	const next: ArticleLinkState = {
		...after,
		coveringSources: restoreMembers(
			before.coveringSources,
			after.coveringSources,
			members.get("coveringSources"),
		),
		dedicationAssignments: restoreMembers(
			before.dedicationAssignments,
			after.dedicationAssignments,
			members.get("dedicationAssignments"),
		),
		moedIds: restoreMembers(
			before.moedIds,
			after.moedIds,
			members.get("moedIds"),
		),
	};
	for (const property of properties)
		Object.assign(next, { [property]: before[property] });
	if (next.coverageVerified && !next.coveringSources.length)
		throw new Error(
			"אימות הכיסוי מחייב לפחות פסוק מקושר. יש להשאיר קישור או לקבל את ביטול האימות.",
		);
	const desired = validateArticleLinkState(next);
	if (equal(before, desired)) return null;

	const coverageNarrowed =
		properties.has("coverageVerified") ||
		properties.has("coveringSources") ||
		members.has("coveringSources");
	const moadimNarrowed = properties.has("moedIds") || members.has("moedIds");
	const commands = input.after.commands.filter((command) => {
		if (command.relationshipKey === "primaryPerek")
			return !properties.has("perekId");
		if (command.relationshipKey === "coveringSources") return !coverageNarrowed;
		if (command.relationshipKey === "moadim") return !moadimNarrowed;
		return (
			!properties.has("dedicationAssignments") &&
			!members
				.get("dedicationAssignments")
				?.has(articleLinkMemberKey(command.target))
		);
	});
	if (coverageNarrowed) commands.push(...coverageCommands(before, desired));
	if (moadimNarrowed) {
		const { add, remove } = membershipDelta(before.moedIds, desired.moedIds);
		if (add.length)
			commands.push({
				relationshipKey: "moadim",
				action: "add",
				target: { moedIds: add },
			});
		if (remove.length)
			commands.push({
				relationshipKey: "moadim",
				action: "remove",
				target: { moedIds: remove },
			});
	}
	const narrowed = validateArticleLinkChange({
		...input,
		after: { commands },
	}).after;
	if (!equal(projectArticleLinks(before, narrowed), desired))
		throw new Error(
			"The remaining article links cannot reproduce the reviewed changes",
		);
	return { ...change, after: narrowed as unknown as ReviewedChange["after"] };
}

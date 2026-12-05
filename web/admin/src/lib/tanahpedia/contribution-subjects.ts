import { CONTRIBUTION_AGENT_ROOT_REFERENCE_KINDS } from "./contribution-agent-read-kinds";
import { contributionArticleId } from "./contribution-article-links";
import {
	contributionIdentifierKey,
	isContributionRecordId,
} from "./contribution-identifiers";
import {
	type ContributionRecordKind,
	isContributionRecordKind,
} from "./contribution-records";
import { isContributionSourceFact } from "./contribution-specials";
import type {
	ChangeState,
	Contribution,
	ReviewedChange,
} from "./contributions";
import { normalizePediaName } from "./pedia-names";

export const CONTRIBUTION_SUBJECT_KINDS = [
	"article",
	"entry",
	"entity",
	"address",
] as const;
export type ContributionSubjectKind =
	(typeof CONTRIBUTION_SUBJECT_KINDS)[number];
export interface ContributionSubjectKey {
	kind: ContributionSubjectKind;
	id: string;
}
export interface ContributionSubject extends ContributionSubjectKey {
	label: string;
}

export type ContributionSubjectReferenceKind =
	| (typeof CONTRIBUTION_AGENT_ROOT_REFERENCE_KINDS)[number]
	| "person_name"
	| "king_role"
	| "war_side";

export type ContributionSubjectReference =
	| (ContributionSubjectKey & { label?: string })
	| { kind: ContributionSubjectReferenceKind; id: string; label?: string }
	| { kind: "fact"; factKind: string; id: string; label?: string };

type SubjectContribution = Pick<
	Contribution,
	"kind" | "changes" | "reviewDraft"
> &
	Partial<Pick<Contribution, "state" | "legacyArticleLinks">>;

export function parseContributionSubjectKey(
	value: unknown,
): ContributionSubjectKey | undefined {
	if (typeof value !== "object" || !value || Array.isArray(value)) return;
	const { kind, id } = value as Partial<ContributionSubjectKey>;
	if (typeof id !== "string") return;
	switch (kind) {
		case "article":
			try {
				return { kind, id: contributionArticleId(id) };
			} catch {
				return;
			}
		case "address": {
			const name = normalizePediaName(id).toLowerCase();
			if (name && name.length <= 255 && !/[/%?#\\]/u.test(name))
				return { kind, id: name };
			return;
		}
		case "entry":
		case "entity":
			if (isContributionRecordId(id))
				return { kind, id: contributionIdentifierKey(id) };
	}
}

export function validateContributionSubjectKey(
	value: unknown,
): ContributionSubjectKey {
	const subject = parseContributionSubjectKey(value);
	if (
		!subject ||
		Object.keys(value as object).some((key) => key !== "kind" && key !== "id")
	)
		throw new Error("Invalid contribution subject");
	return subject;
}

const entityReferences = new Set<string>([
	...CONTRIBUTION_AGENT_ROOT_REFERENCE_KINDS,
	"person_name",
	"king_role",
	"war_side",
]);

type Owner = readonly [
	ContributionSubjectReferenceKind | "entry" | "entity",
	string?,
];

/** The owner is the object whose record or facts are edited. Other fields
 * can identify places, speakers, sources and other related references. */
const recordOwners: Record<ContributionRecordKind, Owner> = {
	entry_title: ["entry"],
	person_name: ["person", "personId"],
	name_giver_person: ["person_name", "personNameId"],
	name_giver_god: ["person_name", "personNameId"],
	person_sex: ["person", "personId"],
	person_birth_date: ["person", "personId"],
	person_death_date: ["person", "personId"],
	person_death_cause: ["person", "personId"],
	person_birth_place: ["person", "personId"],
	person_death_place: ["person", "personId"],
	person_activity_place: ["person", "personId"],
	prophet_role: ["person", "personId"],
	king_role: ["person", "personId"],
	commentator_role: ["person", "personId"],
	king_reign: ["king_role", "kingRoleId"],
	event_place: ["event", "eventId"],
	event_dates: ["event", "eventId"],
	war_side: ["war", "warId"],
	war_person: ["war_side", "warSideId"],
	war_nation: ["war_side", "warSideId"],
	nation_origin: ["nation", "nationId"],
	nation_territory: ["nation", "nationId"],
	saying_date: ["saying"],
	saying_place: ["saying", "sayingId"],
	saying_speaker_person: ["saying", "sayingId"],
	saying_speaker_nation: ["saying", "sayingId"],
	saying_speaker_god: ["saying", "sayingId"],
	saying_audience_person: ["saying", "sayingId"],
	saying_audience_nation: ["saying", "sayingId"],
	prophecy_quality: ["prophecy", "prophecyId"],
	prophecy_prophet: ["prophecy", "prophecyId"],
	prophecy_person: ["prophecy", "prophecyId"],
	prophecy_nation: ["prophecy", "prophecyId"],
	animal_kind: ["animal", "animalId"],
	animal_purity: ["animal", "animalId"],
	plant_creation: ["plant", "plantId"],
	astronomical_creation: ["astronomical_object", "astronomicalObjectId"],
	book_identification: ["sefer", "seferId"],
	entry_entity: ["entry", "entryId"],
	entity_source: ["entity", "entityId"],
	model_3d: ["entity", "entityId"],
};

function text(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function entityReference(
	kind: string,
	id: unknown,
	label?: string,
): ContributionSubjectReference | undefined {
	if (!isContributionRecordId(id)) return;
	if (kind === "entry" || kind === "entity" || entityReferences.has(kind)) {
		return {
			kind: kind as "entry" | "entity" | ContributionSubjectReferenceKind,
			id: contributionIdentifierKey(id),
			label,
		};
	}
}

function ownerReference(
	kind: string,
	id: string,
	state: ChangeState,
	labels: ReviewedChange["labels"],
): ContributionSubjectReference | undefined {
	if (kind === "union") {
		const person = [state.person1Id, state.person2Id]
			.filter(isContributionRecordId)
			.sort((a, b) =>
				contributionIdentifierKey(a).localeCompare(
					contributionIdentifierKey(b),
				),
			)[0];
		return entityReference("person", person, person && labels[person]);
	}
	const owner: Owner | undefined = isContributionRecordKind(kind)
		? recordOwners[kind]
		: kind === "parent_child"
			? ["person", "childId"]
			: kind === "place" || kind === "place_identification"
				? ["place", "placeId"]
				: undefined;
	if (!owner) return;
	const [type, property] = owner;
	const ownerId = property ? state[property] : id;
	const label =
		typeof ownerId === "string"
			? ((property && labels[`${property}:${ownerId}`]) ?? labels[ownerId])
			: undefined;
	return entityReference(type, ownerId, label ?? text(state.title));
}

export function contributionSourceFactOwner(
	kind: string,
	id: string,
	state: ChangeState,
) {
	return ownerReference(kind, id, state, {});
}

function addressReference(
	value: unknown,
	label?: string,
): ContributionSubjectReference | undefined {
	const key = parseContributionSubjectKey({ kind: "address", id: value });
	return key
		? { ...key, label: label ?? normalizePediaName(String(value)) }
		: undefined;
}

function sourceReference(
	change: ReviewedChange,
	state: ChangeState,
	labels: ReviewedChange["labels"],
) {
	const { targetKind: kind, targetId: id } = state;
	if (typeof kind !== "string" || !isContributionRecordId(id)) return;
	const label = labels[`targetId:${id}`] ?? labels[id];
	if (isContributionSourceFact(kind)) {
		const fact = change.sourceTarget;
		if (
			fact?.kind === kind &&
			contributionIdentifierKey(fact.id) === contributionIdentifierKey(id)
		) {
			const owner = ownerReference(kind, id, fact.state, labels);
			if (owner) return owner;
		}
		return {
			kind: "fact",
			factKind: kind,
			id: contributionIdentifierKey(id),
		} as const;
	}
	return entityReference(kind, id, label);
}

function changeSubjects(
	change: ReviewedChange,
	merged: boolean,
): ContributionSubjectReference[] {
	const { kind, targetId, before, after } = change;
	const labels = change.labels ?? {};
	const states = [after, before].filter((state): state is ChangeState =>
		Boolean(state),
	);
	const refs: (ContributionSubjectReference | undefined)[] = [];
	switch (kind) {
		case "article_links":
		case "article_mentions": {
			const key = parseContributionSubjectKey({
				kind: "article",
				id: targetId,
			});
			if (key)
				refs.push({
					...key,
					label: labels.articleTitle ?? labels[`article:${targetId}`],
				});
			break;
		}
		case "entry": {
			const title = text(after?.title);
			refs.push(addressReference(after?.uniqueName, title));
			if (merged) refs.push(entityReference("entry", targetId, title));
			break;
		}
		case "metadata":
			refs.push(
				entityReference(
					"entity",
					targetId,
					text(before?.displayName) ?? text(after?.displayName),
				),
			);
			break;
		case "alias_mapping":
			for (const state of states) refs.push(addressReference(state.name));
			break;
		case "place_profile": {
			const entry = after?.entry;
			if (entry && typeof entry === "object" && !Array.isArray(entry)) {
				const title = text(entry.title) ?? text(entry.displayName);
				refs.push(addressReference(entry.uniqueName, title));
				if (merged) refs.push(entityReference("entry", targetId, title));
			} else refs.push(entityReference("place", targetId, labels.place));
			break;
		}
		case "source_reference":
			for (const state of states)
				refs.push(sourceReference(change, state, labels));
			break;
		default:
			for (const state of states)
				refs.push(ownerReference(kind, targetId, state, labels));
	}
	return refs.filter((ref) => ref !== undefined);
}

/** Subject references owned by one structured change, before cross-change deduplication. */
export function contributionChangeSubjects(
	change: ReviewedChange,
	merged = false,
): ContributionSubjectReference[] {
	return changeSubjects(change, merged);
}

export function contributionSubjectReferenceKey(
	reference: ContributionSubjectReference,
): string {
	return reference.kind === "fact"
		? `fact:${reference.factKind}:${reference.id}`
		: `${reference.kind}:${reference.id.toLowerCase()}`;
}

export function contributionSubjectReferences(
	item: SubjectContribution,
): ContributionSubjectReference[] {
	if (item.kind !== "pr") return [];
	const changes = item.reviewDraft?.changes ?? item.changes;
	const refs = Array.isArray(changes)
		? changes.flatMap((change) =>
				change && typeof change.kind === "string"
					? changeSubjects(change, item.state === "merged")
					: [],
			)
		: [];
	if (item.legacyArticleLinks) {
		const key = parseContributionSubjectKey({
			kind: "article",
			id: String(item.legacyArticleLinks.articleId),
		});
		if (key && !refs.some((ref) => ref.kind === key.kind && ref.id === key.id))
			refs.push(key);
	}
	const subjects = new Map<string, ContributionSubjectReference>();
	for (const ref of refs) {
		const key = contributionSubjectReferenceKey(ref);
		const earlier = subjects.get(key);
		if (!earlier || (!earlier.label && ref.label)) subjects.set(key, ref);
	}
	return [...subjects.values()];
}

const objectLabels: Record<ContributionSubjectKind, string> = {
	article: "מאמר",
	entry: "ערך",
	entity: "ישות",
	address: "כתובת",
};

/** The native row ID of each article, entry or entity stays stable; pending
 * entry creations and alias operations share the public address namespace. */
export function contributionSubjects(
	item: SubjectContribution,
	resolve?: (
		ref: ContributionSubjectReference,
	) => ContributionSubject | undefined,
): ContributionSubject[] {
	const subjects = new Map<string, ContributionSubject>();
	for (const ref of contributionSubjectReferences(item)) {
		const resolved = resolve?.(ref);
		const key = resolved ?? parseContributionSubjectKey(ref);
		if (!key) continue;
		const label =
			text(resolved?.label) ??
			text(ref.label) ??
			`${objectLabels[key.kind]} ${key.id}`;
		const identity = contributionSubjectReferenceKey(key);
		if (!subjects.has(identity)) subjects.set(identity, { ...key, label });
	}
	return [...subjects.values()];
}

import type { PoolConnection } from "mysql2/promise";
import { CONTRIBUTION_AGENT_ROOT_REFERENCE_KINDS } from "~/lib/tanahpedia/contribution-agent-read-kinds";
import { contributionIdentifierKey } from "~/lib/tanahpedia/contribution-identifiers";
import {
	type ContributionSubject,
	type ContributionSubjectKey,
	type ContributionSubjectReference,
	contributionSourceFactOwner,
	contributionSubjectReferenceKey,
	contributionSubjectReferences,
	contributionSubjects,
} from "~/lib/tanahpedia/contribution-subjects";
import type {
	ChangeInput,
	ChangeState,
	ReviewedChange,
} from "~/lib/tanahpedia/contributions";
import { txQuery } from "../db";
import { readChangeState } from "./contribution-changes.server";
import { readContributionSourceFacts } from "./contribution-specials.server";

interface SubjectRow {
	id: string | number;
	subjectId: string | number;
	label: string;
}

export interface ProjectedContributionSubject extends ContributionSubject {
	master?: ContributionSubjectKey;
}

export function oneContributionSubjectGroup(
	subjects: readonly ProjectedContributionSubject[],
): ContributionSubjectKey | null {
	const first = subjects[0];
	if (!first) return null;
	const master = first.master ?? first;
	const key = contributionSubjectReferenceKey(master);
	return subjects.every(
		(subject) =>
			contributionSubjectReferenceKey(subject.master ?? subject) === key,
	)
		? { kind: master.kind, id: master.id }
		: null;
}

const selectors: Record<string, string> = {
	...Object.fromEntries(
		CONTRIBUTION_AGENT_ROOT_REFERENCE_KINDS.map((kind) => [
			kind,
			`SELECT r.id, e.id AS subjectId, e.name AS label
			 FROM tanahpedia_${kind} r JOIN tanahpedia_entity e ON e.id = r.entity_id`,
		]),
	),
	article: "SELECT id, id AS subjectId, name AS label FROM tanah_article",
	entry: "SELECT id, id AS subjectId, title AS label FROM tanahpedia_entry",
	entity: "SELECT id, id AS subjectId, name AS label FROM tanahpedia_entity",
	person_name: `SELECT n.id, e.id AS subjectId, e.name AS label
		FROM tanahpedia_person_name n JOIN tanahpedia_person p ON p.id = n.person_id
		JOIN tanahpedia_entity e ON e.id = p.entity_id`,
	king_role: `SELECT r.id, e.id AS subjectId, e.name AS label
		FROM tanahpedia_person_role_king r JOIN tanahpedia_person p ON p.id = r.person_id
		JOIN tanahpedia_entity e ON e.id = p.entity_id`,
	war_side: `SELECT s.id, e.id AS subjectId, e.name AS label
		FROM tanahpedia_war_side s JOIN tanahpedia_war w ON w.id = s.war_id
		JOIN tanahpedia_entity e ON e.id = w.entity_id`,
};

export async function loadContributionSubjects(
	conn: PoolConnection,
	item: Parameters<typeof contributionSubjects>[0],
	current = true,
): Promise<ProjectedContributionSubject[]> {
	const refs = contributionSubjectReferences(item);
	const factOwners = new Map<string, ContributionSubjectReference>();
	const factInputs = new Map<string, Set<string>>();
	for (const ref of refs) {
		if (ref.kind !== "fact") continue;
		const ids = factInputs.get(ref.factKind) ?? new Set<string>();
		ids.add(ref.id);
		factInputs.set(ref.factKind, ids);
	}
	const factStates = new Map<string, Map<string, ChangeState>>();
	for (const [factKind, ids] of factInputs)
		factStates.set(
			factKind,
			await readContributionSourceFacts(conn, factKind, [...ids], current),
		);
	for (const ref of refs) {
		if (ref.kind !== "fact") continue;
		const state = factStates.get(ref.factKind)?.get(ref.id);
		if (!state) continue;
		const owner = contributionSourceFactOwner(ref.factKind, ref.id, state);
		if (owner) factOwners.set(contributionSubjectReferenceKey(ref), owner);
	}

	const inputs = new Map<string, Set<string>>();
	for (const ref of [...refs, ...factOwners.values()]) {
		if (!Object.hasOwn(selectors, ref.kind)) continue;
		if (
			(ref.kind === "article" ||
				ref.kind === "entry" ||
				ref.kind === "entity") &&
			ref.label
		)
			continue;
		const ids = inputs.get(ref.kind) ?? new Set<string>();
		ids.add(ref.id);
		inputs.set(ref.kind, ids);
	}

	const resolved = new Map<string, ContributionSubject>();
	for (const [kind, ids] of inputs) {
		const rows = await txQuery<SubjectRow>(
			conn,
			`SELECT candidate.* FROM (${selectors[kind]}) candidate
			 WHERE candidate.id IN (${[...ids].map(() => "?").join(",")})`,
			[...ids],
		);
		for (const row of rows) {
			const id = contributionIdentifierKey(String(row.id));
			resolved.set(`${kind}:${id}`, {
				kind: kind === "article" || kind === "entry" ? kind : "entity",
				id: contributionIdentifierKey(String(row.subjectId)),
				label: row.label,
			});
		}
	}
	const subjects = contributionSubjects(item, (ref) => {
		const key = contributionSubjectReferenceKey(ref);
		const owner = factOwners.get(key);
		if (owner) {
			const value = resolved.get(contributionSubjectReferenceKey(owner));
			if (value) return value;
			if (owner.kind === "entry" || owner.kind === "entity")
				return { ...owner, label: owner.label ?? owner.id };
		}
		return resolved.get(key);
	});
	if (subjects.length !== 2) return subjects;
	const entry = subjects.find((subject) => subject.kind === "entry");
	const entity = subjects.find((subject) => subject.kind === "entity");
	if (!entry || !entity) return subjects;
	const associations = await txQuery<{ entryId: string }>(
		conn,
		"SELECT entry_id AS entryId FROM tanahpedia_entry_entity WHERE entry_id = ? AND entity_id = ? LIMIT 1",
		[entry.id, entity.id],
	);
	if (associations.length === 0) return subjects;
	// Keep both exact keys in the queue while counting the verified association
	// as one logical object.
	const master: ContributionSubjectKey = { kind: "entry", id: entry.id };
	return subjects.map((subject) =>
		subject === entity ? { ...subject, master } : subject,
	);
}

/** Find the draft's master before taking locks on the rows it proposes to edit. */
export async function loadDraftContributionSubjects(
	conn: PoolConnection,
	changes: readonly ChangeInput[],
) {
	const proposed: ReviewedChange[] = [];
	for (const change of changes) {
		const before =
			change.targetId && change.after === null
				? await readChangeState(conn, change.kind, change.targetId, null, false)
				: null;
		proposed.push({ ...change, before, labels: {} } as ReviewedChange);
	}
	return loadContributionSubjects(
		conn,
		{ kind: "pr", changes: proposed },
		false,
	);
}

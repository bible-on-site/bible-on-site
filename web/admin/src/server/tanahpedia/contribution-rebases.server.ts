import { randomUUID } from "node:crypto";
import type { PoolConnection } from "mysql2/promise";
import {
	CONTRIBUTION_API_VERSION,
	migrationBlocked,
} from "~/lib/tanahpedia/contribution-api";
import { validateArticleMentionChange } from "~/lib/tanahpedia/contribution-article-mentions";
import {
	contributionIdentifierKey,
	isContributionRecordId,
} from "~/lib/tanahpedia/contribution-identifiers";
import {
	type Contribution,
	type Contributor,
	contributionSnapshot,
	reviewedContributionChanges,
	sameState,
	validateChanges,
} from "~/lib/tanahpedia/contributions";
import { query } from "../db";
import { refreshArticleLinkEvidence } from "./contribution-article-evidence.server";
import { readArticleMentionComparison } from "./contribution-article-mentions.server";
import { prepareChanges } from "./contribution-changes.server";
import {
	readContribution,
	saveContribution,
	withContributions,
} from "./contribution-store.server";
import { ContributionSubjectConflict } from "./contribution-subjects-store.server";

const system: Contributor = {
	id: "system:contribution-rebase",
	name: "המערכת",
	kind: "system",
	isDoradsoft: false,
};
function identifiers(value: unknown, result = new Set<string>()): Set<string> {
	if (isContributionRecordId(value))
		result.add(contributionIdentifierKey(value));
	else if (Array.isArray(value))
		for (const child of value) identifiers(child, result);
	else if (value && typeof value === "object") {
		const candidate = value as Record<string, unknown>;
		if (
			(candidate.kind === "article_links" ||
				candidate.kind === "article_mentions") &&
			typeof candidate.targetId === "string"
		)
			result.add(`article:${candidate.targetId}`);
		for (const child of Object.values(value)) identifiers(child, result);
	}
	return result;
}
function changesAddressSpace(changes: Contribution["changes"]): boolean {
	return changes.some(
		(c) =>
			c.kind === "entry" ||
			c.kind === "alias_mapping" ||
			(c.kind === "place_profile" && c.after?.entry != null),
	);
}
function affected(
	item: Contribution,
	changed: Set<string>,
	addressesChanged: boolean,
	mergedNumber: number,
): boolean {
	const changes = reviewedContributionChanges(item);
	const collision = item.domainConflict ? item.subjectConflict : undefined;
	const collisionKey =
		collision?.subject.kind === "article"
			? `article:${collision.subject.id}`
			: collision?.subject.id;
	return (
		Boolean((item.domainConflict && !collision) || item.deferredContentMerge) ||
		collision?.contributionNumber === mergedNumber ||
		(collisionKey !== undefined && changed.has(collisionKey)) ||
		(addressesChanged && changesAddressSpace(changes)) ||
		[...identifiers(changes)].some((id) => changed.has(id))
	);
}
function changedSequence(
	item: Contribution,
	trigger: Pick<Contribution, "number"> | null,
	error?: string,
): void {
	const snapshot = contributionSnapshot(item);
	item.revision++;
	// A refreshed before-state changes the reviewed diff, including for PRs
	// originally authored by the owner. Only a fresh owner action clears it.
	item.revisionAuthor = system;
	item.events.push({
		id: randomUUID(),
		kind: "rebased",
		actor: system,
		revision: item.revision,
		at: new Date().toISOString(),
		snapshot,
		body: trigger
			? error
				? `לא ניתן לרענן את ההשוואה אחרי PR #${trigger.number}: ${error}`
				: `בסיס ההשוואה רוענן אחרי PR #${trigger.number}. הערכים המוצעים נשמרו; נדרשת סקירה מחודשת של doradsoft.`
			: error
				? `יש לבחור מחדש את המופע במאמר. ${error}`
				: "המופעים במאמר אותרו מחדש. נדרשת סקירה מחודשת של doradsoft.",
	});
}
async function holdContributionBase(
	conn: PoolConnection,
	item: Contribution,
	trigger: Pick<Contribution, "number"> | null,
	deferred: boolean,
	message: string,
	subjectConflict?: Contribution["subjectConflict"],
): Promise<"blocked" | "unchanged"> {
	if (
		item.domainConflict === message &&
		sameState(item.subjectConflict, subjectConflict)
	) {
		if (deferred) await saveContribution(conn, item);
		return "unchanged";
	}

	changedSequence(item, trigger, message);
	item.domainConflict = message;
	if (subjectConflict) item.subjectConflict = subjectConflict;
	else delete item.subjectConflict;
	await saveContribution(conn, item);
	return "blocked";
}
async function refreshContributionBase(
	conn: PoolConnection,
	item: Contribution,
	trigger: Pick<Contribution, "number"> | null,
): Promise<"refreshed" | "blocked" | "unchanged"> {
	const deferred = Boolean(item.deferredContentMerge);
	delete item.deferredContentMerge;
	let next: Contribution["changes"];
	let evidence: Contribution["evidence"];
	try {
		const inputs = item.changes.length
			? validateChanges(
					item.changes.map((c) => ({
						kind: c.kind,
						targetId: c.targetId,
						after: c.after,
					})),
				)
			: [];
		next = await prepareChanges(conn, inputs, {
			refresh: true,
			previous: item.changes,
		});
		evidence = await refreshArticleLinkEvidence(conn, {
			changes: next,
			evidence: item.evidence,
		});
	} catch (error) {
		// A storage failure rolls back this transaction and retains its marker.
		if (error && typeof error === "object" && "code" in error) throw error;
		const message =
			error instanceof Error
				? error.message
				: "The target can no longer be refreshed";
		return holdContributionBase(conn, item, trigger, deferred, message);
	}
	if (
		sameState(next, item.changes) &&
		sameState(evidence, item.evidence) &&
		!item.domainConflict
	) {
		if (deferred) await saveContribution(conn, item);
		return "unchanged";
	}
	const updated = { ...item, events: [...item.events] };
	changedSequence(updated, trigger);
	updated.changes = next;
	updated.evidence = evidence;
	delete updated.domainConflict;
	delete updated.subjectConflict;
	updated.apiVersion = CONTRIBUTION_API_VERSION;

	// The normal save writes the revision and can release its old claim
	// before discovering that another PR owns the new subject.
	await conn.query("SAVEPOINT contribution_rebase");
	let collision: ContributionSubjectConflict | undefined;
	try {
		await saveContribution(conn, updated);
	} catch (error) {
		if (!(error instanceof ContributionSubjectConflict)) throw error;
		await conn.query("ROLLBACK TO SAVEPOINT contribution_rebase");
		collision = error;
	}
	await conn.query("RELEASE SAVEPOINT contribution_rebase");

	if (collision) {
		return holdContributionBase(
			conn,
			item,
			trigger,
			deferred,
			collision.message,
			{
				subject: collision.subject,
				contributionNumber: collision.contributionNumber,
			},
		);
	}
	delete item.domainConflict;
	delete item.subjectConflict;
	Object.assign(item, updated);
	return "refreshed";
}

/** An article can be edited outside the proposal system. Look up its hash
 * and reviewed slots before opening or merging an article reference PR. */
export async function refreshCurrentArticleMentionBase(
	conn: PoolConnection,
	item: Contribution,
) {
	const [change] = item.changes;
	if (change?.kind !== "article_mentions") return;
	try {
		const input = validateArticleMentionChange({
			targetId: change.targetId,
			after: change.after,
		});
		const { before, labels } = await readArticleMentionComparison(
			conn,
			input.targetId,
			input.after,
		);
		if (
			!item.domainConflict &&
			sameState(before, change.before) &&
			sameState(labels, change.labels)
		)
			return;
	} catch (error) {
		if (error && typeof error === "object" && "code" in error) throw error;
	}
	await refreshContributionBase(conn, item, null);
}

/** API conversion itself retains approval. Reconcile a separately recorded
 * content merge only after the held or migrated sequence is executable. */
export async function refreshDeferredContributionBase(
	conn: PoolConnection,
	item: Contribution,
): Promise<void> {
	if (
		item.kind !== "pr" ||
		item.state !== "open" ||
		item.reviewDraft ||
		migrationBlocked(item) ||
		!item.deferredContentMerge
	)
		return;
	await refreshContributionBase(conn, item, item.deferredContentMerge);
}

export async function refreshPendingContributionBases(trigger: Contribution) {
	const changed = identifiers(trigger.changes);
	const addressesChanged = changesAddressSpace(trigger.changes);
	const renamed = trigger.changes
		.filter((c) => c.kind === "metadata")
		.map((c) => c.targetId);
	if (renamed.length) {
		const rows = await query<{ id: string }>(
			`SELECT entities.id FROM (
				SELECT id,entity_id FROM tanahpedia_person UNION ALL
				SELECT id,entity_id FROM tanahpedia_place UNION ALL
				SELECT id,entity_id FROM tanahpedia_nation UNION ALL
				SELECT id,entity_id FROM tanahpedia_event UNION ALL
				SELECT id,entity_id FROM tanahpedia_war UNION ALL
				SELECT id,entity_id FROM tanahpedia_animal UNION ALL
				SELECT id,entity_id FROM tanahpedia_object UNION ALL
				SELECT id,entity_id FROM tanahpedia_temple_tool UNION ALL
				SELECT id,entity_id FROM tanahpedia_plant UNION ALL
				SELECT id,entity_id FROM tanahpedia_astronomical_object UNION ALL
				SELECT id,entity_id FROM tanahpedia_sefer UNION ALL
				SELECT id,entity_id FROM tanahpedia_saying UNION ALL
				SELECT id,entity_id FROM tanahpedia_prophecy
			) entities
			JOIN JSON_TABLE(?, '$[*]' COLUMNS(entity_id VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci PATH '$')) renamed_entities
			  ON renamed_entities.entity_id=entities.entity_id`,
			[JSON.stringify(renamed)],
		);
		for (const row of rows) changed.add(contributionIdentifierKey(row.id));
	}
	const rows = await query<{ id: string; number: number }>(
		`SELECT DISTINCT c.id,c.number FROM tanahpedia_contribution_affected_index a
		JOIN tanahpedia_contribution c ON c.number=a.number
		WHERE a.is_open=TRUE AND c.kind='pr' AND c.state='open'
		AND (
			a.forced_refresh=TRUE OR a.migration_blocked=TRUE OR a.collision_number=?
			OR (?=1 AND a.address_sensitive=TRUE)
			OR EXISTS (
				SELECT 1 FROM JSON_TABLE(?, '$[*]' COLUMNS(reference_key VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci PATH '$')) changed_refs
				WHERE changed_refs.reference_key=a.reference_key
			)
		) ORDER BY c.number`,
		[trigger.number, addressesChanged ? 1 : 0, JSON.stringify([...changed])],
	);
	const result = { scanned: 0, refreshed: 0, blocked: 0 };
	for (const row of rows) {
		result.scanned++;
		const outcome = await withContributions(async (conn) => {
			const item = await readContribution(conn, row.id, true);
			if (item.kind !== "pr" || item.state !== "open") return "unchanged";
			const incompatible = migrationBlocked(item);
			if (
				!incompatible &&
				!affected(item, changed, addressesChanged, trigger.number)
			)
				return "unchanged";
			if (incompatible || item.articleLinkMerge || item.reviewDraft) {
				if (!item.deferredContentMerge) {
					item.deferredContentMerge = {
						id: trigger.id,
						number: trigger.number,
					};
					await saveContribution(conn, item);
				}
				return "unchanged";
			}
			return refreshContributionBase(conn, item, trigger);
		});
		if (outcome !== "unchanged") result[outcome]++;
	}
	return result;
}
/** The pending bit commits with the content merge. Replaying after interruption
 * is idempotent: equal bases do not create another revision or event. */
export async function resumePendingContributionRebases() {
	let cursor = 0;
	for (;;) {
		const rows = await query<{ id: string; number: number }>(
			"SELECT id,number FROM tanahpedia_contribution WHERE kind='pr' AND state='merged' AND JSON_EXTRACT(data,'$.rebasePending')=true AND number>? ORDER BY number LIMIT 100",
			[cursor],
		);
		if (!rows.length) return;
		for (const row of rows) {
			const trigger = await withContributions((conn) =>
				readContribution(conn, row.id),
			);
			if (trigger.rebasePending) {
				await refreshPendingContributionBases(trigger);
				await withContributions(async (conn) => {
					const current = await readContribution(conn, row.id, true);
					if (current.rebasePending) {
						delete current.rebasePending;
						await saveContribution(conn, current);
					}
				});
			}
		}
		cursor = Number(rows[rows.length - 1].number);
	}
}

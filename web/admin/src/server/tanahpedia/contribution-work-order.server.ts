import type { PoolConnection } from "mysql2/promise";
import {
	type ContributionSubjectKey,
	contributionSubjectReferenceKey,
} from "~/lib/tanahpedia/contribution-subjects";
import type { ChangeInput } from "~/lib/tanahpedia/contributions";

import { loadDraftContributionSubjects } from "./contribution-subjects.server";
import { openSubjectContributions } from "./contribution-subjects-store.server";

/** Resolve the batch in a separate snapshot from the transaction that locks
 * related PRs and rechecks the worker's context. */
export async function orderContributionWorkBatch(
	conn: PoolConnection,
	drafts: readonly { changes: readonly ChangeInput[] }[],
	relatedIds: readonly string[] = [],
): Promise<{ orderedIndexes: number[]; proposalIds: string[] }> {
	const subjects = new Map<string, ContributionSubjectKey>();
	const order: { index: number; key: string }[] = [];
	for (const [index, draft] of drafts.entries()) {
		const keys = [];
		for (const subject of await loadDraftContributionSubjects(
			conn,
			draft.changes,
		)) {
			const key = contributionSubjectReferenceKey(subject);
			subjects.set(key, subject);
			keys.push(key);
		}
		order.push({ index, key: keys.sort().join("\u0000") });
	}

	const ids = new Set(relatedIds.map((id) => id.toLowerCase()));
	for (const subject of subjects.values()) {
		for (const pr of await openSubjectContributions(conn, subject))
			ids.add(pr.id.toLowerCase());
	}
	return {
		orderedIndexes: order
			.sort((a, b) => a.key.localeCompare(b.key) || a.index - b.index)
			.map(({ index }) => index),
		proposalIds: [...ids].sort(),
	};
}

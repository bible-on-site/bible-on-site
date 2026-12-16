import { randomUUID } from "node:crypto";
import { canonicalJson } from "~/lib/canonical-json";
import { CONTRIBUTION_API_VERSION } from "~/lib/tanahpedia/contribution-api";
import {
	type Contribution,
	type Contributor,
	validateChanges,
} from "~/lib/tanahpedia/contributions";

/** Seed a valid proposal created before the one-open-object policy. */
export async function insertLegacyOpenContribution(
	changes: unknown[],
	actor: Contributor,
	evidence: Contribution["evidence"],
	options: { index?: boolean; title?: string; description?: string } = {},
) {
	const { prepareChanges } = await import(
		"~/server/tanahpedia/contribution-changes.server"
	);
	const { addEvent } = await import(
		"~/server/tanahpedia/contribution-service.server"
	);
	const { readContribution, withContributions } = await import(
		"~/server/tanahpedia/contribution-store.server"
	);
	const { txExecute } = await import("~/server/db");
	return withContributions(async (tx) => {
		const now = new Date().toISOString();
		const item: Contribution = {
			id: randomUUID(),
			number: 0,
			kind: "pr",
			state: "open",
			title: options.title ?? "הצעה קיימת מהגרסה הקודמת",
			description: options.description ?? "נשמרה לפני תור העבודה לפי מושא",
			author: actor,
			revisionAuthor: actor,
			assignee: { kind: "unassigned" },
			evidence,
			changes: await prepareChanges(tx, validateChanges(changes)),
			issueId: null,
			revision: 1,
			version: 1,
			events: [],
			createdAt: now,
			updatedAt: now,
			closeIssue: true,
			provenance: null,
			apiVersion: CONTRIBUTION_API_VERSION,
		};
		addEvent(item, actor, "created", "");
		await txExecute(
			tx,
			"INSERT INTO tanahpedia_contribution (id, kind, state, title, version, data) VALUES (?, ?, ?, ?, ?, ?)",
			[
				item.id,
				item.kind,
				item.state,
				item.title,
				item.version,
				canonicalJson(item),
			],
		);
		const stored = await readContribution(tx, item.id);
		if (options.index) {
			const { indexContributionSubjects } = await import(
				"~/server/tanahpedia/contribution-subjects-store.server"
			);
			const { syncContributionAffectedIndex } = await import(
				"~/server/tanahpedia/contribution-store.server"
			);
			await indexContributionSubjects(tx, stored, { historical: true });
			await syncContributionAffectedIndex(tx, stored, { created: true });
		}
		return stored;
	});
}

export async function backfillContributionSubjects() {
	const { prepareContributionSubjectIndex } = await import(
		"~/server/tanahpedia/contribution-subjects-store.server"
	);
	await prepareContributionSubjectIndex(({ data, ...columns }) => ({
		...(typeof data === "string" ? (JSON.parse(data) as Contribution) : data),
		...columns,
		number: Number(columns.number),
	}));
}

/** Client imports receive RPC stubs; persistence and providers stay server-only. */
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import {
	CONTRIBUTION_API_VERSION,
	contributionApiVersion,
	migrationBlocked,
} from "~/lib/tanahpedia/contribution-api";
import { contributionArticleId } from "~/lib/tanahpedia/contribution-article-links";
import { MAX_ARTICLE_MENTION_QUOTE } from "~/lib/tanahpedia/contribution-article-mentions";
import type { PlaceProfileChange } from "~/lib/tanahpedia/contribution-place-profile";
import {
	CONTRIBUTION_SUBJECT_KINDS,
	type ContributionSubjectKind,
	validateContributionSubjectKey,
} from "~/lib/tanahpedia/contribution-subjects";
import {
	type Contribution,
	type ContributionDetail,
	contributionCommentaryLocation,
	record,
	reviewedContributionChanges,
	uuidField,
	validateChanges,
	validateContributionList,
} from "~/lib/tanahpedia/contributions";
import { verifyServiceAccessToken } from "../auth";
import { txQuery } from "../db";
import {
	readContributionAgentActivity,
	readContributionAgentRunStatus,
} from "./contribution-agent-activity.server";
import {
	installRegisteredContributionAgent,
	listContributionAgents,
	updateRegisteredContributionAgent,
} from "./contribution-agent-registry.server";
import {
	notifyContributionAgentWork,
	reconcileContributionAgentAssignments,
} from "./contribution-agent-runtime.server";
import {
	readArticleLinkPreview,
	searchArticleLinkTargets,
} from "./contribution-article-links.server";
import {
	findArticleMentionOccurrences,
	readArticleMentionSource,
} from "./contribution-article-mentions.server";
import {
	CONTRIBUTION_CATALOGUE_REFERENCE_KINDS,
	CONTRIBUTION_CATALOGUE_TARGET_KINDS,
	loadContributionReferenceChoices,
	loadContributionTargetChoices,
	searchContributionReferenceChoices,
	searchContributionTargetChoices,
} from "./contribution-catalogue-search.server";
import { contributionCatalogue } from "./contribution-changes.server";
import { contributionIdentity } from "./contribution-identity.server";
import {
	readCurrentContribution,
	resumeContributionMigrationsAfterActivation,
} from "./contribution-migrations.server";
import { readScriptureOccurrenceContexts } from "./contribution-scripture-occurrences.server";
import {
	appendOpenContributionWork,
	createContribution,
	editContribution,
	mergeContribution,
	recoverContributionSequence,
	updateContribution,
} from "./contribution-service.server";
import {
	activateContributionQueue,
	ensureContributionSchema,
	listContributions,
	withContributions,
} from "./contribution-store.server";

import {
	openSubjectContributions,
	searchContributionSubjects,
} from "./contribution-subjects-store.server";

export const getContributionSession = createServerFn({ method: "GET" }).handler(
	contributionIdentity,
);
export const getContributionAgents = createServerFn({ method: "GET" }).handler(
	async () => {
		await contributionIdentity();
		return listContributionAgents();
	},
);
export const getContributionAgentActivity = createServerFn({
	method: "GET",
}).handler(async () => {
	await contributionIdentity();
	return withContributions((conn) => readContributionAgentActivity(conn));
});
export const installContributionAgent = createServerFn({ method: "POST" })
	.validator((data: unknown) => data)
	.handler(async ({ data }) => {
		await contributionIdentity();
		return installRegisteredContributionAgent(data);
	});
export const updateContributionAgent = createServerFn({ method: "POST" })
	.validator((data: unknown) => data)
	.handler(async ({ data }) => {
		await contributionIdentity();
		const agent = await updateRegisteredContributionAgent(data);
		if (agent.version === record(data).version) return agent;
		try {
			await reconcileContributionAgentAssignments(agent.id);
		} catch {
			throw new Error(
				"Agent configuration was saved, but pending work could not refresh. Reload and rerun the assigned agent.",
			);
		}
		notifyContributionAgentWork();
		return agent;
	});
export const getContributions = createServerFn({ method: "GET" })
	.validator(validateContributionList)
	.handler(async ({ data }) => {
		await contributionIdentity();
		return listContributions(data);
	});
export const findContributionSubjects = createServerFn({ method: "GET" })
	.validator((raw: unknown) => {
		const input = record(raw);
		if (typeof input.q !== "string" || input.q.length > 255)
			throw new Error("Invalid subject query");
		if (
			input.kind !== undefined &&
			!CONTRIBUTION_SUBJECT_KINDS.includes(
				input.kind as ContributionSubjectKind,
			)
		)
			throw new Error("Invalid subject kind");
		return {
			q: input.q.trim(),
			kind: input.kind as ContributionSubjectKind | undefined,
			selected:
				input.selected === undefined
					? undefined
					: validateContributionSubjectKey(input.selected),
		};
	})
	.handler(async ({ data }) => {
		await contributionIdentity();
		await ensureContributionSchema();
		return searchContributionSubjects(data);
	});

/** Production cutover after the operator verifies the old admin has stopped. */
export const activateContributionSubjectIndex = createServerFn({
	method: "POST",
})
	.validator((raw: unknown) => {
		const input = record(raw);
		if (
			input.confirm !== "old-admin-drained" ||
			Object.keys(input).length !== 1
		)
			throw new Error("Confirm that the previous admin tasks have stopped");
		return input;
	})
	.handler(async () => {
		const token =
			getRequestHeader("authorization")?.match(/^Bearer +([^,\s]+)$/i)?.[1];
		if (!token || !(await verifyServiceAccessToken(token)))
			throw new Error("Admin service authorization required");
		const receipt = await activateContributionQueue();
		resumeContributionMigrationsAfterActivation();
		return receipt;
	});

export const getOpenContributionForSubject = createServerFn({ method: "GET" })
	.validator(validateContributionSubjectKey)
	.handler(async ({ data }) => {
		await contributionIdentity();
		const [current, additional] = await withContributions((conn) =>
			openSubjectContributions(conn, data),
		);
		return current ? { ...current, additionalOpen: Boolean(additional) } : null;
	});

export const appendContributionForSubject = createServerFn({ method: "POST" })
	.validator((data: unknown) => data)
	.handler(async ({ data }) =>
		appendOpenContributionWork(data, await contributionIdentity()),
	);

function hasVisualMigrationRepair(item: Contribution): boolean {
	if (
		item.kind !== "pr" ||
		item.state !== "open" ||
		item.reviewDraft ||
		item.apiMigration?.status !== "failed" ||
		contributionApiVersion(item) !== CONTRIBUTION_API_VERSION ||
		item.apiMigration.from !== CONTRIBUTION_API_VERSION ||
		item.apiMigration.to !== CONTRIBUTION_API_VERSION
	)
		return false;
	try {
		if (
			!item.changes.every(
				(change) =>
					typeof change?.targetId === "string" && change.targetId !== "",
			)
		)
			return false;
		validateChanges(
			item.changes.map(({ kind, targetId, after }) => ({
				kind,
				targetId,
				after,
			})),
		);
		return true;
	} catch {
		// Keep the raw repair path when the current editor cannot load the inputs.
		return false;
	}
}

export const resolveContributionNumber = createServerFn({ method: "GET" })
	.validator((value: unknown) => {
		const input = record(value);
		if (input.kind !== "issue" && input.kind !== "pr")
			throw new Error("Issue or PR not found");
		const number = Number(input.number);
		if (!Number.isSafeInteger(number) || number < 1)
			throw new Error("Issue or PR not found");
		return { kind: input.kind, number };
	})
	.handler(async ({ data }) => {
		await contributionIdentity();
		return withContributions(async (conn) => {
			const rows = await txQuery<{ id: string; kind: string }>(
				conn,
				"SELECT id, kind FROM tanahpedia_contribution WHERE number = ?",
				[data.number],
			);
			const row = rows[0];
			if (row?.kind !== data.kind) throw new Error("Issue or PR not found");
			return { id: row.id, kind: data.kind, number: data.number };
		});
	});

export const resolveContributionId = createServerFn({ method: "GET" })
	.validator((id: unknown) => uuidField(id, "id"))
	.handler(async ({ data }) => {
		await contributionIdentity();
		return withContributions(async (conn) => {
			const rows = await txQuery<{ kind: "issue" | "pr"; number: number }>(
				conn,
				"SELECT kind, number FROM tanahpedia_contribution WHERE id = ?",
				[data],
			);
			const row = rows[0];
			if (!row) throw new Error("Issue or PR not found");
			return { id: data, kind: row.kind, number: Number(row.number) };
		});
	});

export const getContribution = createServerFn({ method: "GET" })
	.validator((id: unknown) => uuidField(id, "id"))
	.handler(async ({ data }) => {
		await contributionIdentity();
		const item: ContributionDetail = await withContributions(async (conn) => {
			const stored = await readCurrentContribution(conn, data);
			let detail: ContributionDetail = hasVisualMigrationRepair(stored)
				? { ...stored, canEditMigrationSequence: true }
				: stored;
			if (stored.generation) {
				detail = {
					...detail,
					agentRunStatus: await readContributionAgentRunStatus(conn, {
						...stored,
						generation: stored.generation,
					}),
				};
			}
			const articleIds = new Set<string>();
			const commentaryLocations = new Map<
				string,
				NonNullable<ReturnType<typeof contributionCommentaryLocation>>
			>();
			const snapshots = [
				stored,
				...(stored.revisionHistory ?? []),
				...stored.events.flatMap((event) => event.snapshot ?? []),
			];
			for (const snapshot of snapshots) {
				for (const source of snapshot.evidence) {
					if (source.articleSource)
						articleIds.add(source.articleSource.articleId);
				}
			}
			if (!migrationBlocked(stored)) {
				for (const change of reviewedContributionChanges(stored)) {
					if (
						change.kind === "article_links" ||
						change.kind === "article_mentions"
					)
						articleIds.add(String(change.targetId));
					if (change.kind !== "source_reference") continue;
					for (const state of [change.before, change.after]) {
						const location = contributionCommentaryLocation(state);
						if (location) commentaryLocations.set(location.key, location);
					}
				}
			}
			if (stored.legacyArticleLinks)
				articleIds.add(String(stored.legacyArticleLinks.articleId));
			if (articleIds.size) {
				const articles = await txQuery<{ id: number; perekId: number }>(
					conn,
					"SELECT id,perek_id AS perekId FROM tanah_article WHERE id IN (SELECT id FROM JSON_TABLE(?, '$[*]' COLUMNS (id INT PATH '$')) ids)",
					[JSON.stringify([...articleIds])],
				);
				detail = {
					...detail,
					articlePerekIds: Object.fromEntries(
						articles.map(({ id, perekId }) => [String(id), Number(perekId)]),
					),
				};
			}
			if (commentaryLocations.size) {
				try {
					const commentaries = await txQuery<{ key: string; name: string }>(
						conn,
						`SELECT requested.location_key AS \`key\`, p.name
					 FROM JSON_TABLE(?, '$[*]' COLUMNS (
					   location_key VARCHAR(32) PATH '$.key',
					   perek_id INT PATH '$.perekId',
					   perush_id INT PATH '$.perushId',
					   pasuk INT PATH '$.pasuk'
					 )) requested
					 JOIN perush p ON p.id = requested.perush_id
					 WHERE EXISTS (
					   SELECT 1 FROM note n
					   WHERE n.perush_id = requested.perush_id AND n.perek_id = requested.perek_id
					     AND (requested.pasuk IS NULL OR n.pasuk = requested.pasuk)
					 )`,
						[JSON.stringify([...commentaryLocations.values()])],
					);
					detail = {
						...detail,
						commentarySourceNames: Object.fromEntries(
							commentaries.map(({ key, name }) => [key, name]),
						),
					};
				} catch (error) {
					console.error("Could not check published commentary sources", error);
				}
			}
			return detail;
		});
		const changes = item.reviewDraft?.changes ?? item.changes;
		if (item.kind !== "pr" || migrationBlocked(item) || changes.length !== 1)
			return item;
		const [place] = changes;
		if (place.kind !== "place_profile") return item;
		const after = place.after as PlaceProfileChange | null;
		if (!after?.occurrences?.length) return item;
		try {
			const occurrenceContexts = await readScriptureOccurrenceContexts(
				after.occurrences,
			);
			const withContext = [{ ...place, occurrenceContexts }];
			return item.reviewDraft
				? {
						...item,
						reviewDraft: { ...item.reviewDraft, changes: withContext },
					}
				: { ...item, changes: withContext };
		} catch (error) {
			console.error("Could not read canonical verse context", error);
			return item;
		}
	});
export const getContributionCatalogue = createServerFn({
	method: "GET",
}).handler(async () => {
	await contributionIdentity();
	return withContributions(contributionCatalogue);
});

function validateCataloguePage(raw: unknown, kinds: readonly string[]) {
	const input = record(raw, "contribution catalogue search");
	if (typeof input.kind !== "string" || !kinds.includes(input.kind))
		throw new Error("Invalid contribution catalogue kind");
	if (typeof input.q !== "string" || input.q.length > 255)
		throw new Error("Invalid contribution catalogue query");
	const cursorInput = input.cursor ?? 0;
	const limitInput = input.limit ?? 25;
	if (
		typeof cursorInput !== "number" ||
		!Number.isSafeInteger(cursorInput) ||
		cursorInput < 0 ||
		typeof limitInput !== "number" ||
		!Number.isInteger(limitInput) ||
		limitInput < 1 ||
		limitInput > 50
	)
		throw new Error("Invalid contribution catalogue page");
	const cursor = cursorInput;
	const limit = limitInput;
	return {
		kind: input.kind,
		q: input.q.trim(),
		cursor,
		limit,
	};
}
function validateCatalogueIds(raw: unknown, kinds: readonly string[]) {
	const input = record(raw, "contribution catalogue selection");
	if (typeof input.kind !== "string" || !kinds.includes(input.kind))
		throw new Error("Invalid contribution catalogue kind");
	if (!Array.isArray(input.ids) || input.ids.length > 50)
		throw new Error("Invalid contribution catalogue ids");
	const ids = input.ids.map((id) => {
		if (typeof id !== "string" && typeof id !== "number")
			throw new Error("Invalid contribution catalogue id");
		if (typeof id === "string" && (id.length > 200 || !id))
			throw new Error("Invalid contribution catalogue id");
		return id;
	});
	return { kind: input.kind, ids };
}

export const searchContributionCatalogueReferences = createServerFn({
	method: "GET",
})
	.validator((raw: unknown) =>
		validateCataloguePage(raw, CONTRIBUTION_CATALOGUE_REFERENCE_KINDS),
	)
	.handler(async ({ data }) => {
		await contributionIdentity();
		return withContributions((conn) =>
			searchContributionReferenceChoices(
				conn,
				data.kind,
				data.q,
				data.cursor,
				data.limit,
			),
		);
	});
export const loadContributionCatalogueReferences = createServerFn({
	method: "GET",
})
	.validator((raw: unknown) =>
		validateCatalogueIds(raw, CONTRIBUTION_CATALOGUE_REFERENCE_KINDS),
	)
	.handler(async ({ data }) => {
		await contributionIdentity();
		return withContributions((conn) =>
			loadContributionReferenceChoices(conn, data.kind, data.ids),
		);
	});
export const searchContributionCatalogueTargets = createServerFn({
	method: "GET",
})
	.validator((raw: unknown) =>
		validateCataloguePage(raw, CONTRIBUTION_CATALOGUE_TARGET_KINDS),
	)
	.handler(async ({ data }) => {
		await contributionIdentity();
		return withContributions((conn) =>
			searchContributionTargetChoices(
				conn,
				data.kind,
				data.q,
				data.cursor,
				data.limit,
			),
		);
	});
export const loadContributionCatalogueTargets = createServerFn({
	method: "GET",
})
	.validator((raw: unknown) =>
		validateCatalogueIds(raw, CONTRIBUTION_CATALOGUE_TARGET_KINDS),
	)
	.handler(async ({ data }) => {
		await contributionIdentity();
		return withContributions((conn) =>
			loadContributionTargetChoices(conn, data.kind, data.ids as string[]),
		);
	});
const ARTICLE_MENTION_PAGE_SIZE = 100;

export const getContributionArticleMentionOccurrences = createServerFn({
	method: "GET",
})
	.validator((value: unknown) => {
		const input = record(value, "article reference search");
		const articleId = contributionArticleId(input.articleId);
		const { quote, page = 0, contentHash } = input;
		if (typeof quote !== "string" || quote.length > MAX_ARTICLE_MENTION_QUOTE)
			throw new Error(
				`Enter up to ${MAX_ARTICLE_MENTION_QUOTE} characters from the article`,
			);
		if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 0)
			throw new Error("Invalid article occurrence page");
		if (
			contentHash !== undefined &&
			(typeof contentHash !== "string" || !/^[0-9a-f]{64}$/.test(contentHash))
		)
			throw new Error("Invalid article occurrence search revision");
		return { articleId, quote, page, contentHash };
	})
	.handler(async ({ data }) => {
		await contributionIdentity();
		return withContributions(async (conn) => {
			const { articleId, title, perekId, contentHash, html } =
				await readArticleMentionSource(conn, data.articleId);
			const occurrences = data.quote.trim()
				? findArticleMentionOccurrences(html, data.quote, {
						includePrefixed: true,
					})
				: [];
			const pageSize = ARTICLE_MENTION_PAGE_SIZE;
			const total = occurrences.length;
			const lastPage = Math.max(0, Math.ceil(total / pageSize) - 1);
			// A continuation describes positions in one revision of the article.
			const page =
				data.contentHash === contentHash ? Math.min(data.page, lastPage) : 0;
			const start = page * pageSize;
			return {
				articleId,
				title,
				perekId,
				contentHash,
				page,
				pageSize,
				total,
				occurrences: occurrences.slice(start, start + pageSize),
			};
		});
	});

export const getContributionArticleLinkPreview = createServerFn({
	method: "GET",
})
	.validator(contributionArticleId)
	.handler(async ({ data }) => {
		await contributionIdentity();
		return withContributions((conn) => readArticleLinkPreview(conn, data));
	});
/** Bounded title search behind the shared composer's article picker. */
export const searchContributionArticles = createServerFn({ method: "GET" })
	.validator((raw: unknown) => {
		const data =
			typeof raw === "string"
				? raw
				: raw && typeof raw === "object" && !Array.isArray(raw)
					? (raw as Record<string, unknown>).q
					: undefined;
		return typeof data === "string" ? data.trim().slice(0, 120) : "";
	})
	.handler(async ({ data }) => {
		await contributionIdentity();
		if (!data) return [];
		return withContributions((conn) => searchArticleLinkTargets(conn, data));
	});
export const createContributionItem = createServerFn({ method: "POST" })
	.validator((data: unknown) => data)
	.handler(async ({ data }) =>
		createContribution(data, await contributionIdentity()),
	);
export const editContributionItem = createServerFn({ method: "POST" })
	.validator((data: unknown) => data)
	.handler(async ({ data }) =>
		editContribution(data, await contributionIdentity()),
	);
export const updateContributionItem = createServerFn({ method: "POST" })
	.validator((data: unknown) => data)
	.handler(async ({ data }) =>
		updateContribution(data, await contributionIdentity()),
	);
export const mergeContributionItem = createServerFn({ method: "POST" })
	.validator((data: unknown) => data)
	.handler(async ({ data }) =>
		mergeContribution(data, await contributionIdentity()),
	);
export const recoverContributionItem = createServerFn({ method: "POST" })
	.validator((data: unknown) => data)
	.handler(async ({ data }) =>
		recoverContributionSequence(data, await contributionIdentity()),
	);

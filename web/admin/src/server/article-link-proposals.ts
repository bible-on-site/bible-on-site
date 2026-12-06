/**
 * Server-function surface for the article-linking pipeline (#3103).
 * This module intentionally exports ONLY createServerFn wrappers (plus
 * type-only exports) so the client bundle receives RPC stubs and never
 * pulls in the server-only pipeline imports — all implementation lives in
 * ./article-link-pipeline.
 */
import { createServerFn } from "@tanstack/react-start";
import type { ArticleGenerationOutcome } from "~/lib/article-linking/types";
import { record } from "~/lib/tanahpedia/contributions";
import type { GenerateLinkProposalsInput } from "./article-link-pipeline";
import {
	runLinkGeneration,
	validateGenerateInput,
} from "./article-link-pipeline";
import {
	articleLinkContributionIds,
	ensureArticleLinkPromotionSchema,
	legacyArticleLinkContribution,
	promoteLegacyArticleLinkProposals,
} from "./tanahpedia/contribution-article-import.server";
import { contributionIdentity } from "./tanahpedia/contribution-identity.server";
import { withContributions } from "./tanahpedia/contribution-store.server";

export type { GenerateLinkProposalsInput };

/**
 * Draft generation for a bounded article set. Generation never touches live
 * relationship tables; it writes draft/checkpoint rows and promotes those
 * drafts into ordinary contribution PRs in the same transaction.
 */
export const generateLinkProposals = createServerFn({ method: "POST" })
	.validator(validateGenerateInput)
	.handler(
		async ({
			data,
		}): Promise<{
			runId: string;
			outcomes: ArticleGenerationOutcome[];
			prIds: string[];
		}> => {
			await contributionIdentity();
			return runLinkGeneration(data);
		},
	);

/** Old queue URLs resolve to the same reviewed PR, never a parallel workflow. */
export const getArticleLinkContribution = createServerFn({ method: "GET" })
	.validator((raw: unknown) => {
		const data = record(raw, "legacy article link locator");
		if (
			data.id !== undefined &&
			(typeof data.id !== "string" ||
				!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
					data.id,
				))
		)
			throw new Error("Invalid legacy proposal ID");
		if (
			data.articleId !== undefined &&
			(!Number.isSafeInteger(data.articleId) ||
				Number(data.articleId) < 1 ||
				Number(data.articleId) > 2147483647)
		)
			throw new Error("Invalid article ID");
		return {
			id: data.id as string | undefined,
			articleId: data.articleId as number | undefined,
		};
	})
	.handler(async ({ data }) => {
		await contributionIdentity();
		if (!data.id && !data.articleId) return null;
		await ensureArticleLinkPromotionSchema();
		if (data.id)
			return (await legacyArticleLinkContribution(data.id))?.id ?? null;
		await withContributions((conn) =>
			promoteLegacyArticleLinkProposals(conn, data.articleId as number),
		);
		return (
			(await articleLinkContributionIds([data.articleId as number]))[0] ?? null
		);
	});

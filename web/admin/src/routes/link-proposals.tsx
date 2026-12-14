import { createFileRoute, redirect } from "@tanstack/react-router";
import { getArticleLinkContribution } from "~/server/article-link-proposals";
import { resolveContributionId } from "~/server/tanahpedia/contributions";

export const Route = createFileRoute("/link-proposals")({
	validateSearch: (
		search: Record<string, unknown>,
	): { articleId: number | undefined; id?: string } => ({
		articleId:
			Number.isSafeInteger(Number(search.articleId)) &&
			Number(search.articleId) > 0
				? Number(search.articleId)
				: undefined,
		id: typeof search.id === "string" ? search.id : undefined,
	}),
	beforeLoad: async ({ search }) => {
		const id = await getArticleLinkContribution({ data: search });
		if (!id) {
			throw redirect({
				to: "/",
				search: { tab: "prs" },
				replace: true,
			});
		}
		const resolution = await resolveContributionId({ data: id });
		if (resolution.kind !== "pr") throw redirect({ to: "/", replace: true });
		throw redirect({
			to: "/pr/$number",
			params: { number: String(resolution.number) },
			replace: true,
		});
	},
});

import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import {
	contributionQueueSearch,
	validateContributionSearch,
} from "~/components/tanahpedia/ContributionWorkspace";
import { resolveContributionId } from "~/server/tanahpedia/contributions";

export const Route = createFileRoute("/issues")({
	validateSearch: validateContributionSearch,
	beforeLoad: async ({ search, location }) => {
		if (search.id && search.id !== "new") {
			let resolution: { kind: "issue" | "pr"; number: number };
			try {
				resolution = await resolveContributionId({ data: search.id });
			} catch (error) {
				if (
					error instanceof Error &&
					error.message === "Issue or PR not found"
				)
					throw notFound();
				throw error;
			}
			if (resolution.kind !== "issue") throw notFound();
			throw redirect({
				to: "/issue/$number",
				params: { number: String(resolution.number) },
				search: {
					...contributionQueueSearch(search),
					...(search.view ? { view: search.view } : {}),
				},
				hash: location.hash,
				replace: true,
			});
		}
		throw redirect({
			to: "/",
			search: { ...search, tab: "issues" },
			replace: true,
		});
	},
});

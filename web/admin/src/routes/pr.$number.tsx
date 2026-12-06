import { createFileRoute, notFound } from "@tanstack/react-router";
import {
	ContributionWorkspace,
	validateContributionSearch,
} from "~/components/tanahpedia/ContributionWorkspace";
import { resolveContributionNumber } from "~/server/tanahpedia/contributions";

export const Route = createFileRoute("/pr/$number")({
	validateSearch: validateContributionSearch,
	loader: async ({ params }) => {
		if (!/^[1-9][0-9]*$/.test(params.number)) throw notFound();
		try {
			return await resolveContributionNumber({
				data: { kind: "pr", number: Number(params.number) },
			});
		} catch (error) {
			if (error instanceof Error && error.message === "Issue or PR not found")
				throw notFound();
			throw error;
		}
	},
	component: NumberedPullRequestPage,
});

function NumberedPullRequestPage() {
	const resolution = Route.useLoaderData();
	return (
		<ContributionWorkspace
			key={resolution.id}
			kind="pr"
			detailIdOverride={resolution.id}
		/>
	);
}

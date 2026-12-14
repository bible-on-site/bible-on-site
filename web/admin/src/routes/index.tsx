import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import {
	ContributionWorkspace,
	contributionQueueSearch,
	validateContributionHomeSearch,
} from "~/components/tanahpedia/ContributionWorkspace";
import { resolveContributionId } from "~/server/tanahpedia/contributions";

export const Route = createFileRoute("/")({
	validateSearch: validateContributionHomeSearch,
	beforeLoad: async ({ search, location }) => {
		if (!search.id || search.id === "new") return;
		let resolution: { kind: "issue" | "pr"; number: number };
		try {
			resolution = await resolveContributionId({ data: search.id });
		} catch (error) {
			if (error instanceof Error && error.message === "Issue or PR not found")
				throw notFound();
			throw error;
		}
		const queue = contributionQueueSearch(search);
		if (resolution.kind === "issue") {
			delete queue.issueId;
			delete queue.subject;
		}
		throw redirect({
			to: resolution.kind === "pr" ? "/pr/$number" : "/issue/$number",
			params: { number: String(resolution.number) },
			search: {
				...queue,
				...(search.view ? { view: search.view } : {}),
			},
			hash: location.hash,
			replace: true,
		});
	},
	component: HomePage,
});

function HomePage() {
	const search = Route.useSearch();
	const kind = search.tab === "prs" ? "pr" : "issue";
	return <ContributionWorkspace key={kind} kind={kind} />;
}

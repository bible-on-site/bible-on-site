import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
	ContributionArticleMentionDiff,
	ContributionArticleMentionFields,
	type FindArticleMentionOccurrences,
} from "~/components/tanahpedia/ContributionArticleMentions";
import {
	ContributionDiff,
	type RenderContributionDismissal,
} from "~/components/tanahpedia/ContributionDiff";
import type {
	ArticleMentionChange,
	ArticleMentionLink,
} from "~/lib/tanahpedia/contribution-article-mentions";
import type {
	ChangeState,
	ReviewedChange,
} from "~/lib/tanahpedia/contributions";
import { WEBSITE_BASE } from "~/lib/website-base";

const MOSES = "00000000-0000-4000-8000-000000000001";
const AARON = "00000000-0000-4000-8000-000000000002";
const hash = "a".repeat(64);
const nextHash = "b".repeat(64);
const mention = {
	spanStart: 10,
	spanEnd: 13,
	quote: "משה",
	prefix: "המנהיג ",
	suffix: " דיבר",
};
const repeated = {
	spanStart: 55,
	spanEnd: 58,
	quote: "משה",
	prefix: "בעל המאמר כתב על ",
	suffix: " ואחיו",
};
const another = {
	spanStart: 72,
	spanEnd: 77,
	quote: "אהרן",
	prefix: "וכהן גדול היה ",
	suffix: " באותם ימים",
};
const labels = {
	articleTitle: "מנהיגים במקרא",
	[`entryTitle:${MOSES}`]: "משה רבנו",
	[`entryTitle:${AARON}`]: "אהרן הכהן",
	[`entryUniqueName:${MOSES}`]: "משה",
	[`entryUniqueName:${AARON}`]: "אהרן",
};
const target = { articleId: "42", perekId: 10, title: labels.articleTitle };
const linkedMoses: ArticleMentionLink = { ...mention, entryId: MOSES };
const linkedAaron: ArticleMentionLink = { ...another, entryId: AARON };

type FieldsProps = ComponentProps<typeof ContributionArticleMentionFields>;

function Controlled({
	initialArticleId,
	initialDraft,
	onChange,
	...props
}: Omit<FieldsProps, "articleId" | "draft"> & {
	initialArticleId?: string;
	initialDraft?: ArticleMentionChange;
}) {
	const [articleId, setArticleId] = useState(initialArticleId ?? "");
	const [draft, setDraft] = useState(
		initialDraft ?? { contentHash: "", links: [] },
	);
	return (
		<ContributionArticleMentionFields
			{...props}
			articleId={articleId}
			draft={draft}
			onChange={(next, id) => {
				onChange(next, id);
				setDraft(next);
				setArticleId(id);
			}}
		/>
	);
}

function setup(
	options: {
		articleId?: string;
		draft?: ArticleMentionChange;
		find?: FindArticleMentionOccurrences;
		conflict?: string;
		includeLabels?: boolean;
		lookupUnavailable?: boolean;
		search?: (
			query: string,
		) => Promise<
			{ id: string; title: string; authorName: string; perekLabel: string }[]
		>;
	} = {},
) {
	const select = vi.fn();
	const find =
		options.find ??
		vi
			.fn<FindArticleMentionOccurrences>()
			.mockImplementation(async (_id, quote) => {
				const occurrences =
					quote === "משה"
						? [mention, repeated]
						: quote === "אהרן"
							? [another]
							: [];
				return {
					...target,
					contentHash: nextHash,
					page: 0,
					pageSize: 100,
					total: occurrences.length,
					occurrences,
				};
			});
	const searchEntries = vi.fn().mockResolvedValue([
		{ id: MOSES, title: "משה רבנו", uniqueName: "משה" },
		{ id: AARON, title: "אהרן הכהן", uniqueName: "אהרן" },
	]);
	render(
		<Controlled
			initialArticleId={options.articleId}
			initialDraft={options.draft}
			labels={
				options.draft && options.includeLabels !== false ? labels : undefined
			}
			conflict={options.conflict}
			findOccurrences={options.lookupUnavailable ? undefined : find}
			searchArticles={options.search}
			searchEntries={searchEntries}
			onChange={select}
		/>,
	);
	return { select, find };
}

describe("article reference review", () => {
	it("shows exact context and public destinations and permits dismissal of only the pending occurrence", () => {
		const testChange: ReviewedChange = {
			kind: "article_mentions",
			targetId: "42",
			before: {
				contentHash: hash,
				perekId: 10,
				existing: [
					{
						entryId: AARON,
						spanStart: another.spanStart,
						spanEnd: another.spanEnd,
					},
				],
			},
			after: {
				contentHash: hash,
				links: [linkedMoses, linkedAaron],
			} as unknown as ChangeState,
			labels,
		};
		const dismiss = vi.fn<RenderContributionDismissal>(() => <>הסר</>);
		render(
			<ContributionDiff changes={[testChange]} renderDismissal={dismiss} />,
		);
		const review = within(
			screen.getByRole("region", { name: "השוואת קישורים בגוף המאמר" }),
		);
		expect(review.getByRole("link", { name: "מנהיגים במקרא" })).toHaveAttribute(
			"href",
			`${WEBSITE_BASE}/929/10/42#article-view`,
		);
		expect(review.getByRole("link", { name: "משה רבנו" })).toHaveAttribute(
			"href",
			`${WEBSITE_BASE}/pedia/${encodeURIComponent("משה")}`,
		);
		expect(review.getByText(/1 להוספה · 1 כבר קיימים/)).toBeVisible();
		const [pending, existing] = review.getAllByRole("listitem");
		expect(pending).toHaveTextContent("המנהיג משה דיבר");
		expect(pending.querySelector("mark")).toHaveClass("added");
		expect(existing).toHaveTextContent("וכהן גדול היה אהרן באותם ימים");
		expect(existing.querySelector("mark")).not.toHaveClass("added");
		expect(dismiss).toHaveBeenCalledWith(
			{
				kind: "article_mention",
				changeIndex: 0,
				spanStart: 10,
				spanEnd: 13,
			},
			"הסרת הקישור משה (מופע 1)",
		);
		expect(
			dismiss.mock.calls.filter(
				([selection]) => selection.kind === "article_mention",
			),
		).toHaveLength(1);
	});

	it("handles a missing destination slug with the stored entry title", () => {
		render(
			<ContributionDiff
				changes={[
					{
						kind: "article_mentions",
						targetId: "42",
						before: { contentHash: hash, perekId: 10, existing: [] },
						after: {
							contentHash: hash,
							links: [linkedMoses],
						} as unknown as ChangeState,
						labels: { [`entryTitle:${MOSES}`]: "משה רבנו" },
					},
				]}
			/>,
		);
		expect(screen.getByText("מאמר 42")).toBeVisible();
		expect(screen.getByText("משה רבנו")).toBeVisible();
		expect(
			screen.queryByRole("link", { name: "משה רבנו" }),
		).not.toBeInTheDocument();
	});
	it("shows saved context when the article and entry metadata are unavailable", () => {
		const change: ReviewedChange = {
			kind: "article_mentions",
			targetId: "42",
			before: null,
			after: {
				contentHash: hash,
				links: [linkedMoses],
			} as unknown as ChangeState,
			labels: {},
		};
		render(<ContributionArticleMentionDiff change={change} changeIndex={0} />);
		const review = within(
			screen.getByRole("region", { name: "השוואת קישורים בגוף המאמר" }),
		);
		expect(review.getByText("מאמר 42")).toBeVisible();
		expect(review.queryByRole("link")).not.toBeInTheDocument();
		expect(review.getByText(MOSES)).toBeVisible();
		expect(review.getByRole("listitem")).toHaveTextContent("המנהיג משה דיבר");
	});
});

describe("article reference composer", () => {
	it("selects an article, one repeated occurrence in context, and the destination entry", async () => {
		const search = vi.fn().mockResolvedValue([
			{
				id: "42",
				title: labels.articleTitle,
				authorName: "המחבר",
				perekLabel: "שמות א",
			},
		]);
		const { select, find } = setup({ search });
		fireEvent.change(screen.getByLabelText("חיפוש מאמר לפי שם"), {
			target: { value: " מנהיגים " },
		});
		fireEvent.keyDown(screen.getByLabelText("חיפוש מאמר לפי שם"), {
			key: "Enter",
		});
		fireEvent.click(
			await screen.findByRole("button", {
				name: /מנהיגים במקרא · המחבר · שמות א/,
			}),
		);
		expect(search).toHaveBeenCalledWith("מנהיגים");
		expect(
			await screen.findByRole("link", { name: labels.articleTitle }),
		).toHaveAttribute("href", "/articles/42");
		expect(find).toHaveBeenCalledWith("42", "", undefined);
		fireEvent.change(screen.getByLabelText("ביטוי מדויק מגוף המאמר"), {
			target: { value: "משה" },
		});
		fireEvent.click(screen.getByRole("button", { name: "חיפוש מופעים" }));
		fireEvent.click(
			await screen.findByRole("radio", { name: "מופע 2 של משה" }),
		);
		expect(
			screen.getByRole("button", { name: "הוספת קישור להצעה" }),
		).toBeDisabled();
		fireEvent.click(await screen.findByRole("button", { name: /משה רבנו/ }));
		fireEvent.click(screen.getByRole("button", { name: "הוספת קישור להצעה" }));
		expect(select).toHaveBeenLastCalledWith(
			{
				contentHash: nextHash,
				links: [{ ...repeated, entryId: MOSES, selectedContentHash: nextHash }],
			},
			"42",
		);
		expect(
			screen.getByRole("list", { name: "קישורים שהוכנו להצעה" }),
		).toHaveTextContent("בעל המאמר כתב על משה ואחיו");
		expect(
			screen.getByRole("link", { name: labels.articleTitle }),
		).toBeVisible();

		fireEvent.change(screen.getByLabelText("ביטוי מדויק מגוף המאמר"), {
			target: { value: "משה" },
		});
		fireEvent.click(screen.getByRole("button", { name: "חיפוש מופעים" }));
		fireEvent.click(
			await screen.findByRole("radio", { name: "מופע 2 של משה" }),
		);
		fireEvent.click(await screen.findByRole("button", { name: /משה רבנו/ }));
		fireEvent.click(screen.getByRole("button", { name: "הוספת קישור להצעה" }));
		expect(screen.getByRole("alert")).toHaveTextContent(
			"המופע הזה כבר כלול בהצעה.",
		);
	});

	it("repairs a single stale anchor in the same PR, retains other links, and allows removal", async () => {
		const { select } = setup({
			articleId: "42",
			draft: { contentHash: hash, links: [linkedMoses, linkedAaron] },
			conflict: "בחר מחדש את משה",
		});
		expect(screen.getByRole("status")).toHaveTextContent("בחר מחדש את משה");
		fireEvent.click(
			screen.getByRole("button", { name: "בחירה מחדש של משה (קישור 1)" }),
		);
		fireEvent.click(
			await screen.findByRole("radio", { name: "מופע 2 של משה" }),
		);
		expect(screen.getByText(/יעד שנבחר/)).toHaveTextContent("משה רבנו");
		fireEvent.click(screen.getByRole("button", { name: "עדכון המופע בהצעה" }));
		expect(select).toHaveBeenLastCalledWith(
			{
				contentHash: nextHash,
				links: [
					{ ...repeated, entryId: MOSES, selectedContentHash: nextHash },
					linkedAaron,
				],
			},
			"42",
		);
		fireEvent.click(
			screen.getByRole("button", { name: "בחירה מחדש של אהרן (קישור 2)" }),
		);
		await screen.findByRole("radio", { name: "מופע 1 של אהרן" });
		fireEvent.click(screen.getByRole("button", { name: "ביטול בחירה מחדש" }));
		expect(
			screen.queryByLabelText("ביטוי לבחירה מחדש"),
		).not.toBeInTheDocument();
		fireEvent.click(
			screen.getByRole("button", { name: "הסרת אהרן (קישור 2)" }),
		);
		expect(select).toHaveBeenLastCalledWith(
			{
				contentHash: nextHash,
				links: [{ ...repeated, entryId: MOSES, selectedContentHash: nextHash }],
			},
			"42",
		);
	});

	it("browses later matches, clears selected anchors and restarts when the article changes", async () => {
		const firstPage = {
			...target,
			contentHash: hash,
			page: 0,
			pageSize: 1,
			total: 3,
			occurrences: [mention],
		};
		const secondPage = { ...firstPage, page: 1, occurrences: [repeated] };
		const changedPage = {
			...firstPage,
			contentHash: nextHash,
			total: 1,
			occurrences: [repeated],
		};
		const find = vi
			.fn<FindArticleMentionOccurrences>()
			.mockResolvedValueOnce(firstPage)
			.mockResolvedValueOnce(secondPage)
			.mockResolvedValueOnce(firstPage)
			.mockResolvedValueOnce(secondPage)
			.mockResolvedValueOnce(changedPage)
			.mockResolvedValueOnce(changedPage);
		const { select } = setup({ articleId: "42", find });
		const searchField = screen.getByLabelText("ביטוי מדויק מגוף המאמר");
		fireEvent.change(searchField, { target: { value: "משה" } });
		fireEvent.click(screen.getByRole("button", { name: "חיפוש מופעים" }));
		const pager = within(
			await screen.findByRole("navigation", { name: "עמודי מופעים" }),
		);
		const back = pager.getByRole("button", { name: "הקודם" });
		const next = pager.getByRole("button", { name: "הבא" });
		expect(back).toBeDisabled();
		expect(pager.getByText("1 מתוך 3")).toBeVisible();
		fireEvent.click(screen.getByRole("radio", { name: "מופע 1 של משה" }));
		fireEvent.click(next);
		const second = await screen.findByRole("radio", { name: "מופע 2 של משה" });
		expect(second).not.toBeChecked();
		expect(screen.queryByLabelText("חפש ערך בתנכפדיה")).not.toBeInTheDocument();
		expect(pager.getByText("2 מתוך 3")).toBeVisible();
		expect(find).toHaveBeenLastCalledWith("42", "משה", {
			page: 1,
			contentHash: hash,
		});
		fireEvent.click(back);
		expect(
			await screen.findByRole("radio", { name: "מופע 1 של משה" }),
		).toBeVisible();
		expect(find).toHaveBeenLastCalledWith("42", "משה", {
			page: 0,
			contentHash: hash,
		});
		fireEvent.click(next);
		await screen.findByRole("radio", { name: "מופע 2 של משה" });
		fireEvent.click(next);
		expect(await screen.findByText(/גוף המאמר השתנה/)).toBeVisible();
		expect(
			screen.getByRole("radio", { name: "מופע 1 של משה" }),
		).not.toBeChecked();
		expect(find).toHaveBeenLastCalledWith("42", "משה", {
			page: 2,
			contentHash: hash,
		});

		fireEvent.change(searchField, { target: { value: "מש" } });
		fireEvent.change(searchField, { target: { value: "משה" } });
		expect(screen.queryByRole("radio")).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "חיפוש מופעים" }));
		fireEvent.click(
			await screen.findByRole("radio", { name: "מופע 1 של משה" }),
		);
		fireEvent.click(await screen.findByRole("button", { name: /משה רבנו/ }));
		fireEvent.click(screen.getByRole("button", { name: "הוספת קישור להצעה" }));
		expect(find).toHaveBeenLastCalledWith("42", "משה", undefined);
		expect(select).toHaveBeenLastCalledWith(
			{
				contentHash: nextHash,
				links: [{ ...repeated, entryId: MOSES, selectedContentHash: nextHash }],
			},
			"42",
		);
	});

	it("ignores stale lookup results when the editor switches articles", async () => {
		const search = vi
			.fn()
			.mockResolvedValueOnce([{ id: "42", title: labels.articleTitle }])
			.mockRejectedValueOnce(new Error("חיפוש ישן"));
		const find = vi
			.fn<FindArticleMentionOccurrences>()
			.mockResolvedValueOnce({
				...target,
				contentHash: hash,
				page: 0,
				pageSize: 100,
				total: 1,
				occurrences: [mention],
			})
			.mockRejectedValueOnce(new Error("בקשה ישנה"))
			.mockRejectedValueOnce("בעיה זמנית");
		setup({ search, find });
		const articleSearch = screen.getByLabelText("חיפוש מאמר לפי שם");
		const articleId = screen.getByLabelText("מספר מאמר");
		fireEvent.keyDown(articleSearch, { key: "Enter" });
		fireEvent.change(articleSearch, { target: { value: "מנהיגים" } });
		fireEvent.keyDown(articleSearch, { key: "ArrowDown" });
		expect(search).not.toHaveBeenCalled();
		const searchButton = screen.getByRole("button", { name: "חיפוש מאמר" });

		await act(async () => {
			fireEvent.click(searchButton);
			fireEvent.change(articleId, { target: { value: "41" } });
		});
		expect(screen.queryByText(labels.articleTitle)).not.toBeInTheDocument();
		await act(async () => {
			fireEvent.click(searchButton);
			fireEvent.change(articleId, { target: { value: "42" } });
		});
		expect(screen.queryByRole("alert")).not.toBeInTheDocument();
		expect(search).toHaveBeenCalledTimes(2);

		const quote = screen.getByLabelText("ביטוי מדויק מגוף המאמר");
		fireEvent.keyDown(quote, { key: "Enter" });
		fireEvent.change(quote, { target: { value: " משה " } });
		fireEvent.keyDown(quote, { key: "ArrowDown" });
		expect(find).not.toHaveBeenCalled();

		await act(async () => {
			fireEvent.keyDown(quote, { key: "Enter" });
			fireEvent.change(articleId, { target: { value: "43" } });
		});
		expect(find).toHaveBeenLastCalledWith("42", "משה", undefined);
		expect(screen.queryByRole("radio")).not.toBeInTheDocument();
		expect(screen.queryByText(labels.articleTitle)).not.toBeInTheDocument();

		fireEvent.change(quote, { target: { value: "משה" } });
		await act(async () => {
			fireEvent.keyDown(quote, { key: "Enter" });
			fireEvent.change(articleId, { target: { value: "44" } });
		});
		expect(screen.queryByRole("alert")).not.toBeInTheDocument();
		fireEvent.change(quote, { target: { value: "משה" } });
		fireEvent.keyDown(quote, { key: "Enter" });
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"קריאת המאמר נכשלה.",
		);
		expect(find).toHaveBeenLastCalledWith("44", "משה", undefined);
	});

	it("keeps an unlabeled draft removable while the occurrence lookup is unavailable", () => {
		const { select, find } = setup({
			articleId: "42",
			draft: { contentHash: hash, links: [linkedMoses] },
			includeLabels: false,
			lookupUnavailable: true,
		});
		expect(screen.getByRole("link", { name: "מאמר 42" })).toHaveAttribute(
			"href",
			"/articles/42",
		);
		expect(screen.getByText(MOSES)).toBeVisible();
		fireEvent.click(
			screen.getByRole("button", { name: "בחירה מחדש של משה (קישור 1)" }),
		);
		expect(find).not.toHaveBeenCalled();
		expect(screen.queryByText("טוען…")).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "הסרת משה (קישור 1)" }));
		expect(select).toHaveBeenLastCalledWith(
			{ contentHash: hash, links: [] },
			"42",
		);
	});

	it("explains unavailable and failed lookups in place", async () => {
		const find = vi
			.fn<FindArticleMentionOccurrences>()
			.mockResolvedValueOnce({
				...target,
				contentHash: nextHash,
				page: 0,
				pageSize: 100,
				total: 0,
				occurrences: [],
			})
			.mockRejectedValueOnce(new Error("המאמר אינו זמין"));
		const search = vi
			.fn()
			.mockResolvedValueOnce([])
			.mockRejectedValueOnce(new Error());
		setup({ search, find });
		fireEvent.change(screen.getByLabelText("חיפוש מאמר לפי שם"), {
			target: { value: "מנהיגים" },
		});
		fireEvent.click(screen.getByRole("button", { name: "חיפוש מאמר" }));
		expect(await screen.findByText("לא נמצאו מאמרים מתאימים.")).toBeVisible();
		fireEvent.click(screen.getByRole("button", { name: "חיפוש מאמר" }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"חיפוש המאמרים נכשל",
		);
		fireEvent.change(screen.getByLabelText("מספר מאמר"), {
			target: { value: "42" },
		});
		fireEvent.change(screen.getByLabelText("ביטוי מדויק מגוף המאמר"), {
			target: { value: "בספק" },
		});
		fireEvent.click(screen.getByRole("button", { name: "חיפוש מופעים" }));
		expect(await screen.findByText(/לא נמצא מופע זמין לקישור/)).toBeVisible();
		fireEvent.click(screen.getByRole("button", { name: "חיפוש מופעים" }));
		await waitFor(() =>
			expect(screen.getByRole("alert")).toHaveTextContent("המאמר אינו זמין"),
		);
		expect(
			screen.queryByText(/לא נמצא מופע זמין לקישור/),
		).not.toBeInTheDocument();
	});
});

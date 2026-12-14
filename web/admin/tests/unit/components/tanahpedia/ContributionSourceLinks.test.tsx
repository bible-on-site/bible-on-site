// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
	ContributionEvidenceList,
	ContributionScriptureLink,
	ContributionSourceText,
} from "~/components/tanahpedia/ContributionSourceLinks";
import type { Evidence, ReviewedChange } from "~/lib/tanahpedia/contributions";
import { WEBSITE_BASE } from "~/lib/website-base";

const scripture = "בראשית יב י";
const place: ReviewedChange = {
	kind: "place_profile",
	targetId: "place-id",
	before: null,
	after: null,
	labels: {
		"12:10:0:0": scripture,
		"12:10:4:4": scripture,
	},
};
const article: ReviewedChange = {
	kind: "article_links",
	targetId: "42",
	before: { perekId: 12 },
	after: null,
	labels: {},
};
const evidence = (params: Partial<Evidence> = {}): Evidence => ({
	citation: scripture,
	quote: "",
	url: null,
	note: "",
	...params,
});

describe("published contribution source links", () => {
	it("positions named commentary links on the requested note or chapter", () => {
		const name = 'רש"י';
		const chapter = `${WEBSITE_BASE}/929/12/${encodeURIComponent(name)}`;
		render(
			<>
				<ContributionScriptureLink
					perekId={12}
					pasukNumber={10}
					perushName={name}
				>
					הערה לפסוק
				</ContributionScriptureLink>
				<ContributionScriptureLink perekId={12} perushName={name}>
					פירוש לפרק
				</ContributionScriptureLink>
			</>,
		);
		expect(screen.getByRole("link", { name: "הערה לפסוק" })).toHaveAttribute(
			"href",
			`${chapter}?pasuk=10`,
		);
		expect(screen.getByRole("link", { name: "פירוש לפרק" })).toHaveAttribute(
			"href",
			chapter,
		);
	});

	it("opens the exact pasuk, including when several word spans share it", () => {
		render(
			<>
				<ContributionScriptureLink perekId={12} pasukNumber={10}>
					{scripture}
				</ContributionScriptureLink>
				<ContributionSourceText citation={"בראשית י\"ב, י'"} change={place} />
			</>,
		);
		for (const link of screen.getAllByRole("link", { name: scripture })) {
			expect(link).toHaveAttribute("href", `${WEBSITE_BASE}/929/12#pasuk-10`);
			expect(link).toHaveAttribute("target", "_blank");
			expect(link).toHaveAttribute("rel", "noopener noreferrer");
		}
	});

	it("links a known chapter and keeps invalid coordinates as text", () => {
		const { container } = render(
			<>
				<ContributionScriptureLink perekId={12}>
					Chapter
				</ContributionScriptureLink>
				<ContributionScriptureLink perekId={0} pasukNumber={1}>
					Invalid chapter
				</ContributionScriptureLink>
				<ContributionScriptureLink perekId={12} pasukNumber={0.5}>
					Invalid verse
				</ContributionScriptureLink>
			</>,
		);
		expect(screen.getByRole("link", { name: "Chapter" })).toHaveAttribute(
			"href",
			`${WEBSITE_BASE}/929/12`,
		);
		expect(screen.queryAllByRole("link")).toHaveLength(1);
		expect(container).toHaveTextContent("Invalid chapter");
		expect(container).toHaveTextContent("Invalid verse");
	});

	it("links a citation to its provided safe URL and preserves unresolved text", () => {
		const { container } = render(
			<>
				<ContributionSourceText
					citation={scripture}
					evidence={[
						evidence({ url: "javascript:alert(1)" }),
						evidence({
							citation: "Different",
							url: "https://example.com/other",
						}),
						evidence({ url: "https://example.com/citations#place" }),
					]}
					change={place}
				/>
				<ContributionSourceText
					citation="מקור עמום"
					evidence={[
						evidence({
							citation: "מקור עמום",
							url: "https://example.com/first",
						}),
						evidence({
							citation: "מקור עמום",
							url: "https://example.com/second",
						}),
					]}
				/>
				<ContributionSourceText citation="https://example.com/archive" />
				<ContributionSourceText
					citation="מראה מקום לא מזוהה"
					change={{ ...place, labels: { "invalid-key": "מראה מקום לא מזוהה" } }}
				/>
				<ContributionSourceText
					citation="ספר מקורות"
					change={{
						...place,
						labels: {
							"12:10:0:0": "ספר מקורות",
							"12:11:0:0": "ספר מקורות",
							"0:10:0:0": "ספר מקורות",
						},
					}}
				/>
			</>,
		);
		expect(screen.getByRole("link", { name: scripture })).toHaveAttribute(
			"href",
			"https://example.com/citations#place",
		);
		expect(
			screen.getByRole("link", { name: "https://example.com/archive" }),
		).toHaveAttribute("href", "https://example.com/archive");
		expect(container).toHaveTextContent("מראה מקום לא מזוהה");
		expect(container).toHaveTextContent("ספר מקורות");
		expect(screen.getAllByRole("link")).toHaveLength(2);
	});

	it("opens the cited article without falsely locating an ambiguous quotation", () => {
		const articleSource = {
			articleId: article.targetId,
			contentHash: "1".repeat(32),
			spanStart: 10,
			spanEnd: 16,
		};
		const shortQuote = "מן הטקסט";
		const longQuote = "מ".repeat(201);
		render(
			<ContributionEvidenceList
				item={{
					changes: [place, article],
					articlePerekIds: { "42": 12 },
					evidence: [
						evidence(),
						evidence({
							citation: "External reference",
							url: "http://example.com/a#section",
						}),
						evidence({
							citation: "Structured article citation",
							quote: shortQuote,
							note: "Review note",
							articleSource,
						}),
						evidence({
							citation: "Long quote",
							quote: longQuote,
							articleSource,
						}),
						evidence({ citation: "Unsafe URL", url: "javascript:alert(1)" }),
						evidence({
							citation: "Missing article",
							articleSource: { ...articleSource, articleId: "99" },
						}),
						evidence({
							citation: "Invalid article",
							articleSource: { ...articleSource, articleId: "bad-id" },
						}),
					],
				}}
			/>,
		);
		const cards = screen.getAllByRole("article").map((card) => within(card));
		expect(cards[0].getByRole("link")).toHaveAttribute(
			"href",
			`${WEBSITE_BASE}/929/12#pasuk-10`,
		);
		expect(cards[1].getByRole("link")).toHaveAttribute(
			"href",
			"http://example.com/a#section",
		);
		expect(cards[2].getByRole("link")).toHaveAttribute(
			"href",
			`${WEBSITE_BASE}/929/12/42#article-view`,
		);
		expect(cards[2].getByText(shortQuote)).toBeInTheDocument();
		expect(cards[2].getByText("Review note")).toBeInTheDocument();
		expect(cards[3].getByRole("link")).toHaveAttribute(
			"href",
			`${WEBSITE_BASE}/929/12/42#article-view`,
		);
		for (const card of cards.slice(4)) {
			expect(card.queryByRole("link")).not.toBeInTheDocument();
		}
	});

	it("keeps the instructions for proposals without evidence", () => {
		render(<ContributionEvidenceList item={{ evidence: [], changes: [] }} />);
		expect(screen.getByText(/טרם נוספו מקורות/)).toBeInTheDocument();
	});
});

it("uses the current published chapter even when a saved revision references older chapters", () => {
	const moved: ReviewedChange = {
		...article,
		after: {
			commands: [
				{
					relationshipKey: "primaryPerek",
					action: "replace",
					target: { perekId: 13 },
				},
			],
		},
	};
	const source = evidence({
		citation: "Structured citation",
		quote: "מקור",
		articleSource: {
			articleId: article.targetId,
			contentHash: "1".repeat(32),
			sourceHash: "2".repeat(64),
			spanStart: 0,
			spanEnd: 4,
		},
	});
	render(
		<ContributionEvidenceList
			item={{
				articlePerekIds: { "42": 17 },
				changes: [moved],
				evidence: [source],
			}}
		/>,
	);
	expect(screen.getByRole("link", { name: "פתיחת המקור" })).toHaveAttribute(
		"href",
		`${WEBSITE_BASE}/929/17/42#article-view`,
	);
});

it.each([false, true])(
	"preserves historical evidence destinations despite malformed sequences (current sequence malformed: %s)",
	(malformedCurrent) => {
		const current = { ...place, labels: { "12:11:0:0": "בראשית יב יא" } };
		const history = [
			{ changes: null },
			{ changes: [null, { ...place, labels: null }, place] },
		] as unknown as Parameters<
			typeof ContributionEvidenceList
		>[0]["item"]["revisionHistory"];
		render(
			<ContributionEvidenceList
				item={{
					changes: malformedCurrent
						? (null as unknown as ReviewedChange[])
						: [current],
					revisionHistory: history,
					evidence: [evidence()],
				}}
			/>,
		);
		expect(screen.getByRole("link", { name: "פתיחת המקור" })).toHaveAttribute(
			"href",
			`${WEBSITE_BASE}/929/12#pasuk-10`,
		);
	},
);

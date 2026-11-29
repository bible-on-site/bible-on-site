import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { RenderContributionDismissal } from "~/components/tanahpedia/ContributionDiff";
import {
	ContributionPlaceProfileDiff,
	ContributionPlaceProfileFields,
	type PlaceProfileDraft,
	placeProfileDraft,
	placeProfileDraftValue,
} from "~/components/tanahpedia/ContributionPlaceProfile";
import type { PlaceProfileChange } from "~/lib/tanahpedia/contribution-place-profile";
import type { ReviewedChange } from "~/lib/tanahpedia/contributions";

const savedPlace = "saved-place";
const catalogue = [
	{ id: "uncatalogued-entry", name: "מקום ללא ערך", hasEntry: 0 },
];

function Editor({
	draft,
	savedTarget,
	onChange,
}: {
	draft: PlaceProfileDraft;
	savedTarget: string;
	onChange: (value: PlaceProfileChange, targetId: string) => void;
}) {
	const [value, setValue] = useState(draft);
	const [targetId, setTargetId] = useState(savedTarget);
	return (
		<ContributionPlaceProfileFields
			value={value}
			targetId={targetId}
			places={catalogue}
			onChange={(nextValue, nextTargetId) => {
				setValue(nextValue);
				setTargetId(nextTargetId);
				onChange(placeProfileDraftValue(nextValue), nextTargetId);
			}}
		/>
	);
}

function renderEditor(draft: PlaceProfileDraft, savedTarget = "") {
	const onChange =
		vi.fn<(value: PlaceProfileChange, targetId: string) => void>();
	render(
		<Editor draft={draft} savedTarget={savedTarget} onChange={onChange} />,
	);
	return onChange;
}

describe("place profile editor", () => {
	it("keeps the saved destination available and lets the editor enter a different new place", () => {
		const onChange = renderEditor(
			placeProfileDraft(
				{ entry: null, occurrences: [], identification: null },
				{ place: "פיתום" },
			),
			savedPlace,
		);
		const selector = screen.getByLabelText("מקום קיים");
		expect(selector).toHaveValue(savedPlace);
		expect(
			within(selector).getByRole("option", { name: "פיתום", selected: true }),
		).toBeInTheDocument();
		expect(
			within(selector).getByRole("option", {
				name: "מקום ללא ערך (ללא ערך לקישור)",
			}),
		).toBeInTheDocument();

		fireEvent.change(screen.getByLabelText("יעד ההצעה"), {
			target: { value: "new" },
		});
		for (const [label, value] of [
			["כותרת הערך", "פתם"],
			["כתובת הערך", "פתם-מצרים"],
			["שם המקום", "פיתום"],
		]) {
			fireEvent.change(screen.getByLabelText(label), { target: { value } });
		}
		expect(onChange).toHaveBeenLastCalledWith(
			{
				entry: { title: "פתם", uniqueName: "פתם-מצרים", displayName: "פיתום" },
				identification: null,
				occurrences: [],
			},
			"",
		);
	});

	it("uses distinct citation fields for a proposed point and can remove the point", () => {
		const onChange = renderEditor(placeProfileDraft());
		const enable = screen.getByLabelText("הצעת זיהוי עם נקודה במפה");
		fireEvent.click(enable);
		const basis = screen.getByLabelText("בסיס הזיהוי");
		expect(basis).toHaveValue("consensus");
		fireEvent.change(basis, { target: { value: "commentary" } });
		for (const [label, value] of [
			["שם האתר המזוהה", "טאניס"],
			["קו רוחב", "30.9"],
			["קו אורך", "31.8"],
			["מקור לזיהוי", "תרגום ירושלמי שמות א יא"],
			["מקור לקואורדינטות", "מפת מדידה"],
		]) {
			fireEvent.change(screen.getByLabelText(label), { target: { value } });
		}
		expect(onChange).toHaveBeenLastCalledWith(
			expect.objectContaining({
				identification: {
					modernName: "טאניס",
					latitude: 30.9,
					longitude: 31.8,
					basis: "commentary",
					citation: "תרגום ירושלמי שמות א יא",
					coordinateCitation: "מפת מדידה",
				},
			}),
			"",
		);
		fireEvent.change(basis, { target: { value: "consensus" } });
		expect(onChange).toHaveBeenLastCalledWith(
			expect.objectContaining({
				identification: expect.objectContaining({ basis: "consensus" }),
			}),
			"",
		);
		fireEvent.click(enable);
		expect(
			screen.queryByLabelText("מקור לקואורדינטות"),
		).not.toBeInTheDocument();
		expect(onChange).toHaveBeenLastCalledWith(
			expect.objectContaining({ identification: null }),
			"",
		);
	});

	it("opens a word added on the next page and preserves earlier occurrences when editing it", () => {
		const occurrences = Array.from({ length: 40 }, (_, index) => ({
			perekId: 51,
			pasukNumber: 11,
			segmentStart: index,
			segmentEnd: index,
			text: `מופע ${index + 1}`,
		}));
		const onChange = renderEditor(
			placeProfileDraft({ entry: null, identification: null, occurrences }),
			savedPlace,
		);
		fireEvent.click(screen.getByRole("button", { name: "+ הוספת מופע" }));
		expect(screen.getByText("2 מתוך 2")).toBeVisible();
		expect(screen.queryByText(/^40\. מופע 40/)).not.toBeInTheDocument();
		for (const [label, value] of [
			["מזהה פרק", "51"],
			["מספר פסוק", "11"],
			["קטע ראשון", "40"],
			["קטע אחרון", "40"],
			["מילה או צירוף מהמקרא", "פִּתֹ֖ם"],
		]) {
			fireEvent.change(screen.getByLabelText(label), { target: { value } });
		}
		expect(onChange).toHaveBeenLastCalledWith(
			{
				entry: null,
				identification: null,
				occurrences: [
					...occurrences,
					{
						perekId: 51,
						pasukNumber: 11,
						segmentStart: 40,
						segmentEnd: 40,
						text: "פִּתֹ֖ם",
					},
				],
			},
			savedPlace,
		);
		fireEvent.click(screen.getByRole("button", { name: "הסרת מופע 41" }));
		expect(screen.getByText(/^40\. מופע 40/)).toBeVisible();
		expect(
			screen.queryByRole("navigation", { name: "עמודי מופעים" }),
		).not.toBeInTheDocument();
	});
});

describe("place profile comparison", () => {
	it("shows the full verse and highlights precisely one repeated occurrence", () => {
		render(
			<ContributionPlaceProfileDiff
				change={{
					kind: "place_profile",
					targetId: savedPlace,
					before: null,
					after: {
						entry: null,
						identification: null,
						occurrences: [
							{
								perekId: 51,
								pasukNumber: 1,
								segmentStart: 2,
								segmentEnd: 2,
								text: "מִצְרַיִם",
							},
						],
					},
					labels: { "51:1:2:2": "שמות א א" },
					occurrenceContexts: {
						"51:1:2:2": { before: "מִצְרַיִם אֶת־", after: " בָּאָה׃" },
					},
				}}
			/>,
		);
		const row = screen.getByRole("row", { name: /שמות א א/ });
		const verse = within(row).getByRole("cell");
		expect(verse).toHaveAttribute("dir", "rtl");
		expect(verse.textContent).toBe("מִצְרַיִם אֶת־מִצְרַיִם בָּאָה׃");
		expect(verse.querySelectorAll("mark")).toHaveLength(1);
		expect(verse.querySelector("mark")).toHaveTextContent("מִצְרַיִם");
		expect(verse.querySelector("mark")?.previousSibling?.textContent).toBe(
			"מִצְרַיִם אֶת־",
		);
	});

	it.each([
		{ existingCitations: null, status: "זיהוי מוצע", addedSources: [] },
		{
			existingCitations: ["מפת מדידה"],
			status: "זיהוי שכבר קיים",
			addedSources: ["תרגום ירושלמי שמות א יא · מקור להוספה"],
		},
	])(
		"shows $status without counting the map citation as a new source",
		({ existingCitations, status, addedSources }) => {
			render(
				<ContributionPlaceProfileDiff
					change={{
						kind: "place_profile",
						targetId: savedPlace,
						before: {
							entryAddresses: ["פיתום"],
							occurrences: [],
							identification: existingCitations
								? { id: "stored-point", citations: existingCitations }
								: null,
						},
						after: {
							entry: null,
							occurrences: [],
							identification: {
								modernName: "טאניס",
								latitude: 30.9,
								longitude: 31.8,
								basis: "commentary",
								citation: "תרגום ירושלמי שמות א יא",
								coordinateCitation: "מפת מדידה",
							},
						},
						labels: {},
					}}
				/>,
			);
			expect(screen.getByText(savedPlace)).toBeVisible();
			const point = within(
				screen.getByRole("region", { name: "זיהוי וקואורדינטות" }),
			);
			expect(point.getByRole("heading", { name: status })).toBeVisible();
			expect(point.getByText("מפת מדידה")).toBeVisible();
			expect(
				point
					.queryAllByText(/מקור להוספה/)
					.map((marker) => marker.parentElement?.textContent),
			).toEqual(addedSources);
		},
	);

	it("renders no comparison when the reviewed sequence has no after snapshot", () => {
		const { container } = render(
			<ContributionPlaceProfileDiff
				change={{
					kind: "place_profile",
					targetId: savedPlace,
					before: null,
					after: null,
					labels: {},
				}}
			/>,
		);
		expect(container).toBeEmptyDOMElement();
	});
});

const span = {
	perekId: 64,
	pasukNumber: 2,
	segmentStart: 14,
	segmentEnd: 15,
	text: "בַּ֣עַל צְפֹ֔ן",
};
const point = {
	modernName: "אתר לבדיקה",
	basis: "commentary",
	citation: "מקור זיהוי",
	latitude: 30.1,
	longitude: 32.2,
	coordinateCitation: "מקור מדידה",
};
const newPlace: ReviewedChange = {
	kind: "place_profile",
	targetId: "place",
	before: null,
	after: {
		entry: {
			title: "כותרת חדשה",
			uniqueName: "כתובת-חדשה",
			displayName: "שם מוצע",
		},
		occurrences: [span],
		identification: point,
	},
	labels: { "64:2:14:15": "שמות יד ב" },
};

describe("place profile review properties", () => {
	it("labels the entry as a place and marks every new value separately", () => {
		render(<ContributionPlaceProfileDiff change={newPlace} />);
		const entry = within(screen.getByRole("region", { name: "ערך חדש" }));
		expect(entry.getByRole("heading", { name: "ערך מקום חדש" })).toBeVisible();
		for (const [label, value] of [
			["סוג הערך", "מקום"],
			["כותרת הערך", "כותרת חדשה"],
			["כתובת הערך", "כתובת-חדשה"],
			["שם המקום", "שם מוצע"],
		]) {
			const group = entry.getByText(label, { selector: "dt" }).parentElement;
			if (!group) throw Error("Expected a property group");
			expect(within(group).getByText(value).closest("ins")).toHaveClass(
				"added",
			);
		}

		const sources = within(
			screen.getByRole("region", { name: "קישורי מילים במקרא" }),
		);
		expect(
			sources.getAllByRole("columnheader").map((cell) => cell.textContent),
		).toEqual(["מקור", "פסוק"]);
		expect(sources.getByRole("link", { name: "שמות יד ב" })).toHaveAttribute(
			"href",
			expect.stringContaining("/929/64#pasuk-2"),
		);
	});

	it("offers independent dismissal for each new property and a book citation", () => {
		const renderDismissal = vi.fn<RenderContributionDismissal>();
		const { rerender } = render(
			<ContributionPlaceProfileDiff
				change={newPlace}
				changeIndex={2}
				renderDismissal={renderDismissal}
			/>,
		);
		for (const property of [
			"entry.title",
			"entry.uniqueName",
			"entry.displayName",
			"identification.modernName",
			"identification.basis",
			"identification.coordinates",
			"identification.citation",
			"identification.coordinateCitation",
		]) {
			expect(renderDismissal).toHaveBeenCalledWith(
				{ kind: "property", changeIndex: 2, property },
				expect.any(String),
			);
		}
		expect(renderDismissal).toHaveBeenCalledWith(
			{ kind: "place_occurrence", changeIndex: 2, occurrenceKey: "64:2:14:15" },
			expect.any(String),
		);
		renderDismissal.mockClear();
		rerender(
			<ContributionPlaceProfileDiff
				change={newPlace}
				changeIndex={2}
				renderDismissal={renderDismissal}
				replacementProperties={new Set(["entry.title"])}
			/>,
		);
		expect(screen.getByText("נדרש ערך חלופי")).toBeVisible();
		expect(screen.queryByText("כותרת חדשה")).not.toBeInTheDocument();
		expect(renderDismissal).not.toHaveBeenCalledWith(
			{ kind: "property", changeIndex: 2, property: "entry.title" },
			expect.any(String),
		);
	});

	it("marks and links a new evidence value without marking existing facts", () => {
		const change: ReviewedChange = {
			...newPlace,
			before: {
				entryAddresses: ["כתובת-יעד"],
				occurrences: [],
				identification: { id: "point", citations: ["מקור זיהוי"] },
			},
			after: { entry: null, occurrences: [], identification: point },
		};
		const renderDismissal = vi.fn<RenderContributionDismissal>();
		render(
			<ContributionPlaceProfileDiff
				change={change}
				evidence={[
					{
						citation: "מקור מדידה",
						url: "https://example.org/measurement",
						quote: "",
						note: "",
					},
				]}
				renderDismissal={renderDismissal}
			/>,
		);
		const identification = within(
			screen.getByRole("region", { name: "זיהוי וקואורדינטות" }),
		);
		expect(identification.getByText("30.1, 32.2").closest("ins")).toBeNull();
		expect(identification.getByText("מקור זיהוי").closest("ins")).toBeNull();
		const source = identification.getByRole("link", { name: "מקור מדידה" });
		expect(source).toHaveAttribute("href", "https://example.org/measurement");
		expect(source.closest("ins")).toHaveClass("added");
		expect(renderDismissal).toHaveBeenCalledWith(
			{
				kind: "property",
				changeIndex: 0,
				property: "identification.coordinateCitation",
			},
			expect.any(String),
		);
		expect(renderDismissal).not.toHaveBeenCalledWith(
			{ kind: "property", changeIndex: 0, property: "identification.citation" },
			expect.any(String),
		);
	});
});

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
	type ContributionCatalogue,
	ContributionComposer,
} from "~/components/tanahpedia/ContributionComposer";
import { ContributionDiff } from "~/components/tanahpedia/ContributionDiff";
import { ContributionRecordFields } from "~/components/tanahpedia/ContributionRecordFields";
import { CONTRIBUTION_RECORDS } from "~/lib/tanahpedia/contribution-records";
import { WEBSITE_BASE } from "~/lib/website-base";

const ID = "00000000-0000-4000-8000-000000000001",
	OTHER = "00000000-0000-4000-8000-000000000002";
const polygon = {
	type: "Polygon",
	coordinates: [
		[
			[35.2, 31.7],
			[35.3, 31.7],
			[35.3, 31.8],
			[35.2, 31.8],
			[35.2, 31.7],
		],
	],
};
const catalogue: ContributionCatalogue = {
	people: [{ id: ID, name: "אברהם" }],
	places: [{ id: ID, name: "ירושלים" }],
	entities: [],
	references: {
		person: [{ id: ID, name: "אברהם" }],
		prophecy: [{ id: OTHER, name: "נבואת בדיקה" }],
		event: [{ id: ID, name: "אירוע בדיקה" }],
		entry: [
			{ id: ID, name: "אברהם" },
			{ id: OTHER, name: "יצחק" },
		],
		entity: [{ id: ID, name: "אברהם" }],
		perek: [{ id: 1, name: "בראשית א" }],
		perush: [{ id: 1, name: "פירוש" }],
	},
	targets: [
		{
			kind: "parent_child",
			id: OTHER,
			label: "אברהם → יצחק",
			after: { parentId: ID, childId: OTHER },
		},
	],
};
function SourceReferenceHarness({
	changed,
}: {
	changed: (fields: Record<string, string>) => void;
}) {
	const [fields, setFields] = useState<Record<string, string>>({
		targetKind: "parent_child",
		targetId: "",
		sourceType: "other",
		perekId: "",
		pasukNumber: "",
		perushId: "",
		sourceText: "מקור בדיקה",
	});
	return (
		<ContributionRecordFields
			kind="source_reference"
			fields={fields}
			catalogue={catalogue}
			onChange={(next) => {
				changed(next);
				setFields(next);
			}}
		/>
	);
}
function change(label: string, value: string) {
	fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
function setup(kind: string) {
	const submit = vi.fn().mockResolvedValue(undefined);
	render(
		<ContributionComposer
			kind="pr"
			catalogue={catalogue}
			busy={false}
			onSubmit={submit}
			onCancel={() => {}}
		/>,
	);
	change("כותרת", "שינוי לבדיקה");
	change("תיאור", "מקור והסבר לבדיקה");
	change("סוג שינוי", kind);
	return submit;
}
async function submitted(submit: ReturnType<typeof vi.fn>) {
	fireEvent.submit(screen.getByRole("form"));
	await waitFor(() => expect(submit).toHaveBeenCalled());
	return submit.mock.calls[0][0].changes[0];
}
describe("category forms and domain diffs", () => {
	it("offers every approved record type in category groups", () => {
		setup("person_birth_date");
		const select = screen.getByLabelText("סוג שינוי");
		for (const kind of Object.keys(CONTRIBUTION_RECORDS))
			expect(select.querySelector(`option[value="${kind}"]`)).not.toBeNull();
		expect(select.querySelectorAll("optgroup").length).toBeGreaterThan(10);
	});
	it("submits a Hebrew date using named year, month and day controls", async () => {
		const submit = setup("person_birth_date");
		change("איש", ID);
		change("שנה - תאריך לידה", "5784");
		change("חודש - תאריך לידה", "1");
		change("יום - תאריך לידה", "2");
		expect(await submitted(submit)).toMatchObject({
			kind: "person_birth_date",
			after: { personId: ID, birthDate: 57840102, altGroupId: null },
		});
	});
	it("retains the not-yet death sentinel", async () => {
		const submit = setup("person_death_date");
		change("איש", ID);
		fireEvent.click(screen.getByLabelText("טרם נפטר"));
		expect(await submitted(submit)).toMatchObject({ after: { deathDate: -1 } });
	});
	it("submits adverse prophecy as a boolean rather than a truthy string", async () => {
		const submit = setup("prophecy_quality");
		change("נבואה", OTHER);
		change("נבואת טובה", "false");
		expect(await submitted(submit)).toMatchObject({
			after: { prophecyId: OTHER, isGood: false },
		});
	});
	it("submits a place boundary as parsed GeoJSON instead of textarea text", async () => {
		const submit = setup("place");
		change("מקום", ID);
		change("גבול שטח", JSON.stringify(polygon));
		expect(await submitted(submit)).toMatchObject({
			kind: "place",
			after: { placeId: ID, polygon },
		});
	});
	it("submits a blank place boundary as an explicit removal value", async () => {
		const submit = setup("place");
		change("מקום", ID);
		expect(await submitted(submit)).toMatchObject({
			kind: "place",
			after: { placeId: ID, polygon: null },
		});
	});
	it("edits disambiguation targets without exposing an operation JSON editor", async () => {
		const submit = setup("alias_mapping");
		change("כינוי", "שם משותף");
		fireEvent.click(screen.getByRole("button", { name: "הוספת יעד לכינוי" }));
		change("ערך יעד 1", ID);
		change("תווית יעד 1", "האב");
		fireEvent.click(screen.getByRole("button", { name: "הוספת יעד לכינוי" }));
		change("ערך יעד 2", OTHER);
		change("תווית יעד 2", "הבן");
		expect(await submitted(submit)).toMatchObject({
			after: {
				name: "שם משותף",
				targets: [
					{ entryId: ID, label: "האב" },
					{ entryId: OTHER, label: "הבן" },
				],
			},
		});
	});
	it("submits a structured fact target through its catalogue target selector", async () => {
		const submit = setup("source_reference");
		change("סוג הטענה", "parent_child");
		change("הטענה או היישות", OTHER);
		change("פרק", "1");
		change("פסוק", "2");
		expect(await submitted(submit)).toMatchObject({
			kind: "source_reference",
			after: { targetKind: "parent_child", targetId: OTHER },
		});
	});
	it("renders an empty reference picker when its catalogue list is absent", () => {
		render(
			<ContributionRecordFields
				kind="person_birth_date"
				fields={{}}
				catalogue={{ people: [], places: [], entities: [], targets: [] }}
				onChange={() => {}}
			/>,
		);
		expect(screen.getByLabelText("איש")).toHaveValue("");
		expect(screen.getByRole("option", { name: "בחירה" })).toBeInTheDocument();
	});
	it("clears a structured fact target through its catalogue target selector", () => {
		const changed = vi.fn();
		render(<SourceReferenceHarness changed={changed} />);
		fireEvent.change(screen.getByLabelText("הטענה או היישות"), {
			target: { value: OTHER },
		});
		expect(changed).toHaveBeenLastCalledWith(
			expect.objectContaining({ targetId: OTHER }),
		);
		fireEvent.change(screen.getByLabelText("הטענה או היישות"), {
			target: { value: "" },
		});
		expect(changed).toHaveBeenLastCalledWith(
			expect.objectContaining({ targetId: "" }),
		);
		expect(screen.getByLabelText("הטענה או היישות")).toHaveValue("");
	});
	it("clears incompatible citation fields when switching to a bibliographic source", async () => {
		const submit = setup("source_reference");
		change("הטענה או היישות", ID);
		change("פרק", "1");
		change("פסוק", "2");
		change("פירוש", "1");
		change("סוג מקור", "other");
		change("הפניה ביבליוגרפית", "מקור בדיקה");
		expect(await submitted(submit)).toMatchObject({
			kind: "source_reference",
			after: {
				targetKind: "entity",
				targetId: ID,
				sourceType: "other",
				sourceText: "מקור בדיקה",
				perekId: null,
				pasukNumber: null,
				perushId: null,
			},
		});
	});
	it("shows category labels, Hebrew dates, booleans and alias destinations in a readable diff", () => {
		render(
			<ContributionDiff
				changes={[
					{
						kind: "person_birth_date",
						targetId: ID,
						before: null,
						after: { personId: OTHER, birthDate: 57840102 },
						labels: { [`personId:${OTHER}`]: "יצחק" },
					},
					{
						kind: "prophecy_quality",
						targetId: OTHER,
						before: { isGood: true },
						after: { isGood: false },
						labels: {},
					},
					{
						kind: "alias_mapping",
						targetId: "alias",
						before: null,
						after: {
							name: "שם",
							targets: [
								{ entryId: ID, label: "האב" },
								{ entryId: OTHER, label: "הבן" },
							],
						},
						labels: { [ID]: "אברהם", [OTHER]: "יצחק" },
					},
					{
						kind: "source_reference",
						targetId: "source",
						before: null,
						after: {
							targetKind: "person_birth_date",
							targetId: ID,
							sourceType: "tanah",
							perekId: 1,
							perushId: 1,
							pasukNumber: 2,
						},
						labels: {
							[`targetId:${ID}`]: "תאריך לידה",
							"perekId:1": "בראשית א",
							"perushId:1": "פירוש",
						},
					},
				]}
			/>,
		);
		expect(screen.getByText("2 תשרי 5784")).toBeInTheDocument();
		expect(screen.getByText("פורענות")).toBeInTheDocument();
		expect(screen.getByText("אברהם (האב)")).toBeInTheDocument();
		expect(screen.getByText("יצחק (הבן)")).toBeInTheDocument();
		expect(screen.getByText("בראשית א")).toBeInTheDocument();
		expect(
			screen.getByRole("cell", { name: "פירוש פתיחת הפסוק" }),
		).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "פתיחת הפסוק" })).toHaveAttribute(
			"href",
			`${WEBSITE_BASE}/929/1#pasuk-2`,
		);
		expect(screen.queryByText("[object Object]")).not.toBeInTheDocument();
	});
});

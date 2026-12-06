import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
	CatalogueReferenceSelect,
	CatalogueTargetSelect,
	type LoadCatalogueReferences,
	type SearchCatalogueReferences,
} from "~/components/tanahpedia/ContributionCataloguePicker";

function ReferenceHarness({
	searchReferences,
	loadReferences,
	onChange,
}: {
	searchReferences: SearchCatalogueReferences;
	loadReferences: LoadCatalogueReferences;
	onChange: (value: string) => void;
}) {
	const [value, setValue] = useState("chosen");
	return (
		<CatalogueReferenceSelect
			label="איש"
			kind="person"
			value={value}
			searchReferences={searchReferences}
			loadReferences={loadReferences}
			onChange={(next) => {
				onChange(next);
				setValue(next);
			}}
		/>
	);
}

describe("contribution catalogue pickers", () => {
	it("searches references on demand, exact-loads the current value, and keeps the selection visible", async () => {
		const searchReferences = vi.fn(async (_kind: string, q: string) => ({
			items: q.includes("יצ") ? [{ id: "remote", name: "יצחק" }] : [],
			total: q.includes("יצ") ? 1 : 0,
			nextCursor: null,
		}));
		const loadReferences = vi.fn(async () => [{ id: "chosen", name: "אברהם" }]);
		const chosen = vi.fn();
		render(
			<ReferenceHarness
				searchReferences={searchReferences}
				loadReferences={loadReferences}
				onChange={chosen}
			/>,
		);
		await waitFor(() =>
			expect(loadReferences).toHaveBeenCalledWith("person", ["chosen"]),
		);
		await waitFor(() =>
			expect(searchReferences).toHaveBeenCalledWith("person", "", 0),
		);
		await waitFor(() =>
			expect(screen.getByLabelText("איש")).toHaveDisplayValue("אברהם"),
		);

		fireEvent.change(screen.getByLabelText("איש - חיפוש"), {
			target: { value: "יצ" },
		});
		await waitFor(() =>
			expect(searchReferences).toHaveBeenCalledWith("person", "יצ", 0),
		);
		fireEvent.change(screen.getByLabelText("איש"), {
			target: { value: "remote" },
		});
		expect(chosen).toHaveBeenCalledWith("remote");

		fireEvent.change(screen.getByLabelText("איש - חיפוש"), {
			target: { value: "אין התאמה" },
		});
		await waitFor(() =>
			expect(searchReferences).toHaveBeenCalledWith("person", "אין התאמה", 0),
		);
		expect(screen.getByLabelText("איש")).toHaveDisplayValue("יצחק");
	});

	it("pages target search results and exact-loads a target outside the first page", async () => {
		const searchTargets = vi.fn(
			async (_kind: string, _q: string, cursor = 0) => ({
				items:
					cursor === 0
						? [{ kind: "parent_child", id: "first", label: "ראשון" }]
						: [{ kind: "parent_child", id: "second", label: "שני" }],
				total: 2,
				nextCursor: cursor === 0 ? 1 : null,
			}),
		);
		const loadTargets = vi.fn(async () => [
			{
				kind: "parent_child",
				id: "selected",
				label: "אברהם → יצחק",
				after: { parentId: "א", childId: "י" },
			},
		]);
		render(
			<CatalogueTargetSelect
				label="קשר קיים"
				kind="parent_child"
				value="selected"
				emptyLabel="חדש"
				searchTargets={searchTargets}
				loadTargets={loadTargets}
				onSelect={() => {}}
			/>,
		);
		await waitFor(() =>
			expect(loadTargets).toHaveBeenCalledWith("parent_child", ["selected"]),
		);
		await waitFor(() =>
			expect(searchTargets).toHaveBeenCalledWith("parent_child", "", 0),
		);
		await waitFor(() =>
			expect(screen.getByLabelText("קשר קיים")).toHaveDisplayValue(
				"אברהם → יצחק",
			),
		);
		fireEvent.click(
			screen.getByRole("button", { name: "טעינת אפשרויות נוספות" }),
		);
		await waitFor(() =>
			expect(searchTargets).toHaveBeenCalledWith("parent_child", "", 1),
		);
		expect(screen.getByRole("option", { name: "שני" })).toBeInTheDocument();
	});
});

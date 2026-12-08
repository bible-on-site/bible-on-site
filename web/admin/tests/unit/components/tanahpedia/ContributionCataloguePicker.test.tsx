import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
	type CatalogueChoicePage,
	CatalogueReferenceSelect,
	CatalogueTargetSelect,
	type LoadCatalogueReferences,
	type SearchCatalogueReferences,
} from "~/components/tanahpedia/ContributionCataloguePicker";

function deferred<T>() {
	let resolve: (value: T) => void = () => {};
	let reject: (reason?: unknown) => void = () => {};
	const promise = new Promise<T>((resolvePromise, rejectPromise) => {
		resolve = resolvePromise;
		reject = rejectPromise;
	});
	return { promise, resolve, reject };
}
function page<T extends { id: string | number }>(
	items: T[],
	nextCursor: number | null = null,
): CatalogueChoicePage<T> {
	return { items, total: items.length, nextCursor };
}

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

function TargetHarness({
	searchTargets,
	onSelect,
}: {
	searchTargets: (
		kind: string,
		q: string,
		cursor?: number,
	) => Promise<{
		items: { kind: string; id: string; label: string }[];
		total: number;
		nextCursor: number | null;
	}>;
	onSelect: (
		target: { kind: string; id: string; label: string } | null,
	) => void;
}) {
	const [value, setValue] = useState("found");
	return (
		<CatalogueTargetSelect
			label="קשר קיים"
			kind="parent_child"
			value={value}
			emptyLabel="חדש"
			searchTargets={searchTargets}
			onSelect={(target) => {
				onSelect(target);
				setValue(target?.id ?? "");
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

	it("clears a pending reference search when the catalogue kind changes", async () => {
		const searchReferences = vi.fn(async () => ({
			items: [],
			total: 0,
			nextCursor: null,
		}));
		const picker = (kind: string) => (
			<CatalogueReferenceSelect
				label="איש"
				kind={kind}
				value=""
				searchReferences={searchReferences}
				onChange={() => {}}
			/>
		);
		const { rerender } = render(picker(""));
		fireEvent.change(screen.getByLabelText("איש - חיפוש"), {
			target: { value: "אב" },
		});
		await waitFor(() =>
			expect(searchReferences).toHaveBeenCalledWith("", "אב", 0),
		);
		rerender(picker("person"));
		expect(screen.getByLabelText("איש - חיפוש")).toHaveValue("");
	});

	it("ignores a stale reference search result after the query changes", async () => {
		const stale = deferred<CatalogueChoicePage<{ id: string; name: string }>>();
		const searchReferences = vi.fn((_kind: string, query: string) => {
			if (query === "ישן") return stale.promise;
			return Promise.resolve(
				query === "חדש"
					? page([{ id: "fresh", name: "תוצאה חדשה" }])
					: page([]),
			);
		});
		render(
			<CatalogueReferenceSelect
				label="איש"
				kind="person"
				value=""
				searchReferences={searchReferences}
				onChange={() => {}}
			/>,
		);
		const input = screen.getByLabelText("איש - חיפוש");
		fireEvent.change(input, { target: { value: "ישן" } });
		await waitFor(() =>
			expect(searchReferences).toHaveBeenCalledWith("person", "ישן", 0),
		);
		fireEvent.change(input, { target: { value: "חדש" } });
		await waitFor(() =>
			expect(searchReferences).toHaveBeenCalledWith("person", "חדש", 0),
		);
		expect(
			await screen.findByRole("option", { name: "תוצאה חדשה" }),
		).toBeInTheDocument();
		await act(async () => {
			stale.resolve(page([{ id: "stale", name: "תוצאה מיושנת" }]));
		});
		expect(
			screen.queryByRole("option", { name: "תוצאה מיושנת" }),
		).not.toBeInTheDocument();
		expect(
			screen.getByRole("option", { name: "תוצאה חדשה" }),
		).toBeInTheDocument();
	});

	it("ignores a stale reference search failure after the query changes", async () => {
		const stale = deferred<CatalogueChoicePage<{ id: string; name: string }>>();
		const searchReferences = vi.fn((_kind: string, query: string) => {
			if (query === "ישן") return stale.promise;
			return Promise.resolve(
				query === "חדש"
					? page([{ id: "fresh", name: "תוצאה חדשה" }])
					: page([]),
			);
		});
		render(
			<CatalogueReferenceSelect
				label="איש"
				kind="person"
				value=""
				searchReferences={searchReferences}
				onChange={() => {}}
			/>,
		);
		const input = screen.getByLabelText("איש - חיפוש");
		fireEvent.change(input, { target: { value: "ישן" } });
		await waitFor(() =>
			expect(searchReferences).toHaveBeenCalledWith("person", "ישן", 0),
		);
		fireEvent.change(input, { target: { value: "חדש" } });
		await waitFor(() =>
			expect(searchReferences).toHaveBeenCalledWith("person", "חדש", 0),
		);
		expect(
			await screen.findByRole("option", { name: "תוצאה חדשה" }),
		).toBeInTheDocument();
		await act(async () => {
			stale.reject(new Error("כשל מיושן"));
		});
		expect(screen.queryByRole("alert")).not.toBeInTheDocument();
		expect(
			screen.getByRole("option", { name: "תוצאה חדשה" }),
		).toBeInTheDocument();
	});

	it("ignores a stale additional reference page after the query changes", async () => {
		const nextPage =
			deferred<CatalogueChoicePage<{ id: string; name: string }>>();
		const searchReferences = vi.fn(
			(_kind: string, query: string, cursor = 0) => {
				if (cursor === 1) return nextPage.promise;
				return Promise.resolve(
					query === "חדש"
						? page([{ id: "fresh", name: "תוצאה חדשה" }])
						: page([{ id: "first", name: "ראשון" }], 1),
				);
			},
		);
		render(
			<CatalogueReferenceSelect
				label="איש"
				kind="person"
				value=""
				searchReferences={searchReferences}
				onChange={() => {}}
			/>,
		);
		fireEvent.click(
			await screen.findByRole("button", { name: "טעינת אפשרויות נוספות" }),
		);
		await waitFor(() =>
			expect(searchReferences).toHaveBeenCalledWith("person", "", 1),
		);
		fireEvent.change(screen.getByLabelText("איש - חיפוש"), {
			target: { value: "חדש" },
		});
		await waitFor(() =>
			expect(searchReferences).toHaveBeenCalledWith("person", "חדש", 0),
		);
		expect(
			await screen.findByRole("option", { name: "תוצאה חדשה" }),
		).toBeInTheDocument();
		await act(async () => {
			nextPage.resolve(page([{ id: "second", name: "עמוד מיושן" }]));
		});
		expect(
			screen.queryByRole("option", { name: "עמוד מיושן" }),
		).not.toBeInTheDocument();
	});

	it("ignores a stale additional-page failure after the query changes", async () => {
		const nextPage =
			deferred<CatalogueChoicePage<{ id: string; name: string }>>();
		const searchReferences = vi.fn(
			(_kind: string, query: string, cursor = 0) => {
				if (cursor === 1) return nextPage.promise;
				return Promise.resolve(
					query === "חדש"
						? page([{ id: "fresh", name: "תוצאה חדשה" }])
						: page([{ id: "first", name: "ראשון" }], 1),
				);
			},
		);
		render(
			<CatalogueReferenceSelect
				label="איש"
				kind="person"
				value=""
				searchReferences={searchReferences}
				onChange={() => {}}
			/>,
		);
		fireEvent.click(
			await screen.findByRole("button", { name: "טעינת אפשרויות נוספות" }),
		);
		await waitFor(() =>
			expect(searchReferences).toHaveBeenCalledWith("person", "", 1),
		);
		fireEvent.change(screen.getByLabelText("איש - חיפוש"), {
			target: { value: "חדש" },
		});
		await waitFor(() =>
			expect(searchReferences).toHaveBeenCalledWith("person", "חדש", 0),
		);
		expect(
			await screen.findByRole("option", { name: "תוצאה חדשה" }),
		).toBeInTheDocument();
		await act(async () => {
			nextPage.reject(new Error("כשל מיושן"));
		});
		expect(screen.queryByRole("alert")).not.toBeInTheDocument();
	});

	it.each([
		[new Error("החיפוש נכשל"), "החיפוש נכשל"],
		["database unavailable", "חיפוש הערכים נכשל"],
	] as const)(
		"surfaces reference search failures %#",
		async (failure, message) => {
			const searchReferences = vi.fn(async () => {
				throw failure;
			});
			const loadReferences = vi.fn(async () => []);
			render(
				<CatalogueReferenceSelect
					label="איש"
					kind="person"
					value="chosen"
					searchReferences={searchReferences}
					loadReferences={loadReferences}
					onChange={() => {}}
				/>,
			);
			await waitFor(() =>
				expect(screen.getByRole("alert")).toHaveTextContent(message),
			);
			expect(loadReferences).toHaveBeenCalledWith("person", ["chosen"]);
		},
	);

	it.each([
		[new Error("הטעינה נכשלה"), "הטעינה נכשלה"],
		["database unavailable", "טעינת הערך נכשלה"],
	] as const)(
		"surfaces reference exact-load failures %#",
		async (failure, message) => {
			const searchReferences = vi.fn(async () => ({
				items: [],
				total: 0,
				nextCursor: null,
			}));
			const loadReferences = vi.fn(async () => {
				throw failure;
			});
			render(
				<CatalogueReferenceSelect
					label="איש"
					kind="person"
					value="chosen"
					searchReferences={searchReferences}
					loadReferences={loadReferences}
					onChange={() => {}}
				/>,
			);
			await waitFor(() =>
				expect(screen.getByRole("alert")).toHaveTextContent(message),
			);
			expect(loadReferences).toHaveBeenCalledWith("person", ["chosen"]);
		},
	);

	it.each([
		[new Error("העמוד הבא נכשל"), "העמוד הבא נכשל"],
		["database unavailable", "חיפוש הערכים נכשל"],
	] as const)(
		"surfaces a failure while loading another reference page %#",
		async (failure, message) => {
			const searchReferences = vi.fn(
				async (_kind: string, _query: string, cursor = 0) => {
					if (cursor !== 0) throw failure;
					return {
						items: [{ id: "first", name: "ראשון" }],
						total: 2,
						nextCursor: 1,
					};
				},
			);
			render(
				<CatalogueReferenceSelect
					label="איש"
					kind="person"
					value=""
					searchReferences={searchReferences}
					onChange={() => {}}
				/>,
			);
			const button = await screen.findByRole("button", {
				name: "טעינת אפשרויות נוספות",
			});
			fireEvent.click(button);
			await waitFor(() =>
				expect(screen.getByRole("alert")).toHaveTextContent(message),
			);
			expect(screen.getByRole("option", { name: "ראשון" })).toBeInTheDocument();
		},
	);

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

	it("searches targets from the input and reports an empty selection as null", async () => {
		const searchTargets = vi.fn(async () => ({
			items: [{ kind: "parent_child", id: "found", label: "נמצא" }],
			total: 1,
			nextCursor: null,
		}));
		const selected = vi.fn();
		render(<TargetHarness searchTargets={searchTargets} onSelect={selected} />);
		fireEvent.change(screen.getByLabelText("קשר קיים - חיפוש"), {
			target: { value: "אב" },
		});
		await waitFor(() =>
			expect(searchTargets).toHaveBeenCalledWith("parent_child", "אב", 0),
		);
		fireEvent.change(screen.getByLabelText("קשר קיים"), {
			target: { value: "" },
		});
		expect(selected).toHaveBeenLastCalledWith(null);
		expect(screen.getByLabelText("קשר קיים")).toHaveValue("");
	});

	it.each([
		[new Error("היעד לא נמצא"), "היעד לא נמצא"],
		["database unavailable", "טעינת הערך נכשלה"],
	] as const)(
		"surfaces target exact-load failures %#",
		async (failure, message) => {
			const searchTargets = vi.fn(async () => ({
				items: [],
				total: 0,
				nextCursor: null,
			}));
			const loadTargets = vi.fn(async () => {
				throw failure;
			});
			render(
				<CatalogueTargetSelect
					label="קשר קיים"
					kind="parent_child"
					value="missing"
					emptyLabel="חדש"
					searchTargets={searchTargets}
					loadTargets={loadTargets}
					onSelect={() => {}}
				/>,
			);
			await waitFor(() =>
				expect(screen.getByRole("alert")).toHaveTextContent(message),
			);
			expect(loadTargets).toHaveBeenCalledWith("parent_child", ["missing"]);
		},
	);
});

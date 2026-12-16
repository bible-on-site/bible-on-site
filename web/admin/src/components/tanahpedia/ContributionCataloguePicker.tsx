import { useEffect, useRef, useState } from "react";
import type { ChangeState } from "~/lib/tanahpedia/contributions";

export interface CatalogueReferenceChoice {
	id: string | number;
	name: string;
	entityType?: string;
	hasEntry?: number;
}
export interface CatalogueTargetChoice {
	kind: string;
	id: string;
	label: string;
	after?: ChangeState;
}
export interface CatalogueChoicePage<T> {
	items: T[];
	total: number;
	nextCursor: number | null;
}
export type SearchCatalogueReferences = (
	kind: string,
	query: string,
	cursor?: number,
) => Promise<CatalogueChoicePage<CatalogueReferenceChoice>>;
export type LoadCatalogueReferences = (
	kind: string,
	ids: readonly (string | number)[],
) => Promise<CatalogueReferenceChoice[]>;
export type SearchCatalogueTargets = (
	kind: string,
	query: string,
	cursor?: number,
) => Promise<CatalogueChoicePage<CatalogueTargetChoice>>;
export type LoadCatalogueTargets = (
	kind: string,
	ids: readonly string[],
) => Promise<CatalogueTargetChoice[]>;

const DEBOUNCE_MS = 180;

type SearchState<T> = {
	items: T[];
	nextCursor: number | null;
	loading: boolean;
};

function useDebouncedSearch<T extends { id: string | number }>(
	search:
		| ((
				kind: string,
				query: string,
				cursor?: number,
		  ) => Promise<CatalogueChoicePage<T>>)
		| undefined,
	kind: string,
) {
	const [query, setQuery] = useState("");
	const [state, setState] = useState<SearchState<T>>({
		items: [],
		nextCursor: null,
		loading: false,
	});
	const [error, setError] = useState("");
	const request = useRef(0);
	useEffect(() => {
		if (kind) {
			setQuery("");
			setState({ items: [], nextCursor: null, loading: false });
			setError("");
		}
	}, [kind]);
	useEffect(() => {
		if (!search) return;
		const generation = ++request.current;
		const timer = setTimeout(() => {
			setState((current) => ({ ...current, loading: true }));
			search(kind, query, 0)
				.then((page) => {
					if (request.current === generation)
						setState({
							items: page.items,
							nextCursor: page.nextCursor,
							loading: false,
						});
				})
				.catch((failure: unknown) => {
					if (request.current === generation) {
						setState({ items: [], nextCursor: null, loading: false });
						setError(
							failure instanceof Error ? failure.message : "חיפוש הערכים נכשל",
						);
					}
				});
		}, DEBOUNCE_MS);
		return () => clearTimeout(timer);
	}, [search, kind, query]);
	const loadMore = () => {
		const generation = ++request.current;
		setState((current) => ({ ...current, loading: true }));
		// The picker renders this handler only while a search function and cursor exist.
		const searchPage = search as NonNullable<typeof search>;
		const cursor = state.nextCursor as number;
		searchPage(kind, query, cursor)
			.then((page) => {
				if (request.current !== generation) return;
				setState((current) => ({
					items: [
						...current.items,
						...page.items.filter(
							(item) =>
								!current.items.some(
									(existing) => String(existing.id) === String(item.id),
								),
						),
					],
					nextCursor: page.nextCursor,
					loading: false,
				}));
			})
			.catch((failure: unknown) => {
				if (request.current === generation) {
					setState((current) => ({ ...current, loading: false }));
					setError(
						failure instanceof Error ? failure.message : "חיפוש הערכים נכשל",
					);
				}
			});
	};
	return { query, setQuery, ...state, error, setError, loadMore };
}

function mergedChoices<T extends { id: string | number }>(
	items: readonly T[],
	selected: readonly T[],
) {
	const result = [...items];
	for (const item of selected)
		if (!result.some((choice) => String(choice.id) === String(item.id)))
			result.push(item);
	return result;
}

export function CatalogueReferenceSelect({
	label,
	kind,
	value,
	onChange,
	required = false,
	staticChoices = [],
	searchReferences,
	loadReferences,
	formatChoice,
}: {
	label: string;
	kind: string;
	value: string;
	onChange: (value: string) => void;
	required?: boolean;
	staticChoices?: readonly CatalogueReferenceChoice[];
	searchReferences?: SearchCatalogueReferences;
	loadReferences?: LoadCatalogueReferences;
	formatChoice?: (choice: CatalogueReferenceChoice) => string;
}) {
	const asyncEnabled = Boolean(searchReferences);
	const search = useDebouncedSearch(searchReferences, kind);
	const [selected, setSelected] = useState<CatalogueReferenceChoice[]>([]);
	const exactRequests = useRef(new Set<string>());
	useEffect(() => {
		if (!value || !loadReferences) return;
		if (
			staticChoices.some((choice) => String(choice.id) === value) ||
			search.items.some((choice) => String(choice.id) === value) ||
			selected.some((choice) => String(choice.id) === value) ||
			exactRequests.current.has(`${kind}:${value}`)
		)
			return;
		exactRequests.current.add(`${kind}:${value}`);
		loadReferences(kind, [value])
			.then((rows) => {
				setSelected((current) => mergedChoices(rows, current));
			})
			.catch((failure: unknown) => {
				search.setError(
					failure instanceof Error ? failure.message : "טעינת הערך נכשלה",
				);
			});
		return undefined;
	}, [
		value,
		kind,
		loadReferences,
		staticChoices,
		search.items,
		selected,
		search.setError,
	]);
	const choices = mergedChoices(
		asyncEnabled ? search.items : staticChoices,
		[...staticChoices, ...selected].filter(
			(choice) => String(choice.id) === value,
		),
	);
	const text = (choice: CatalogueReferenceChoice) =>
		formatChoice?.(choice) ?? choice.name;
	const choose = (next: string) => {
		const choice = choices.find((item) => String(item.id) === next);
		if (choice) setSelected((current) => mergedChoices([choice], current));
		onChange(next);
	};
	return (
		<>
			{asyncEnabled && (
				<input
					className="contribution-input"
					type="search"
					aria-label={`${label} - חיפוש`}
					value={search.query}
					maxLength={255}
					placeholder="חיפוש לפי שם או מזהה"
					onChange={(event) => search.setQuery(event.target.value)}
				/>
			)}
			<select
				className="contribution-input"
				aria-label={label}
				required={required}
				value={value}
				onChange={(event) => choose(event.target.value)}
			>
				<option value="">בחירה</option>
				{choices.map((choice) => (
					<option key={String(choice.id)} value={String(choice.id)}>
						{text(choice)}
					</option>
				))}
			</select>
			{search.error && (
				<div className="contribution-error" role="alert">
					{search.error}
				</div>
			)}
			{asyncEnabled && search.nextCursor !== null && (
				<button
					className="contribution-button"
					type="button"
					disabled={search.loading}
					onClick={search.loadMore}
				>
					טעינת אפשרויות נוספות
				</button>
			)}
		</>
	);
}

export function CatalogueTargetSelect({
	label,
	kind,
	value,
	onSelect,
	emptyLabel,
	staticTargets = [],
	searchTargets,
	loadTargets,
}: {
	label: string;
	kind: string;
	value: string;
	onSelect: (target: CatalogueTargetChoice | null) => void;
	emptyLabel: string;
	staticTargets?: readonly CatalogueTargetChoice[];
	searchTargets?: SearchCatalogueTargets;
	loadTargets?: LoadCatalogueTargets;
}) {
	const asyncEnabled = Boolean(searchTargets);
	const search = useDebouncedSearch(searchTargets, kind);
	const [selected, setSelected] = useState<CatalogueTargetChoice[]>([]);
	const exactRequests = useRef(new Set<string>());
	useEffect(() => {
		if (!value || !loadTargets) return;
		if (
			staticTargets.some((choice) => choice.id === value) ||
			search.items.some((choice) => choice.id === value) ||
			selected.some((choice) => choice.id === value) ||
			exactRequests.current.has(`${kind}:${value}`)
		)
			return;
		exactRequests.current.add(`${kind}:${value}`);
		loadTargets(kind, [value])
			.then((rows) => {
				setSelected((current) => mergedChoices(rows, current));
			})
			.catch((failure: unknown) => {
				search.setError(
					failure instanceof Error ? failure.message : "טעינת הערך נכשלה",
				);
			});
		return undefined;
	}, [
		value,
		kind,
		loadTargets,
		staticTargets,
		search.items,
		selected,
		search.setError,
	]);
	const targets = mergedChoices(
		asyncEnabled ? search.items : staticTargets,
		[...staticTargets, ...selected].filter((choice) => choice.id === value),
	);
	const choose = (next: string) => {
		const target = targets.find((item) => item.id === next) ?? null;
		if (target) setSelected((current) => mergedChoices([target], current));
		onSelect(target);
	};
	return (
		<>
			{asyncEnabled && (
				<input
					className="contribution-input"
					type="search"
					aria-label={`${label} - חיפוש`}
					value={search.query}
					maxLength={255}
					placeholder="חיפוש לפי שם או מזהה"
					onChange={(event) => search.setQuery(event.target.value)}
				/>
			)}
			<select
				className="contribution-input"
				aria-label={label}
				value={value}
				onChange={(event) => choose(event.target.value)}
			>
				<option value="">{emptyLabel}</option>
				{targets.map((target) => (
					<option key={target.id} value={target.id}>
						{target.label}
					</option>
				))}
			</select>
			{search.error && (
				<div className="contribution-error" role="alert">
					{search.error}
				</div>
			)}
			{asyncEnabled && search.nextCursor !== null && (
				<button
					className="contribution-button"
					type="button"
					disabled={search.loading}
					onClick={search.loadMore}
				>
					טעינת אפשרויות נוספות
				</button>
			)}
		</>
	);
}

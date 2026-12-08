import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
	CHANGE_LABELS,
	CONTRIBUTION_ISSUE_SCOPE_KINDS,
	type IssueScope,
} from "~/lib/tanahpedia/contributions";
import type { ContributionCatalogue } from "./ContributionComposer";

export function ContributionIssueScopeFields({
	value,
	onChange,
	catalogue,
	disabled,
}: {
	value: IssueScope | undefined;
	onChange: (scope: IssueScope | undefined) => void;
	catalogue: ContributionCatalogue;
	disabled: boolean;
}) {
	const id = useId();
	const [open, setOpen] = useState(Boolean(value));
	const staticTargets = useMemo(
		() => catalogue.targets.filter((target) => target.kind === value?.kind),
		[catalogue.targets, value?.kind],
	);
	const exactRequests = useRef(new Set<string>());
	const [searchedTargets, setSearchedTargets] = useState<
		{ kind: string; id: string; label: string }[]
	>([]);
	const searchedTargetsRef = useRef(searchedTargets);
	useEffect(() => {
		searchedTargetsRef.current = searchedTargets;
	}, [searchedTargets]);
	const [targetError, setTargetError] = useState("");
	useEffect(() => {
		if (!value?.kind || !catalogue.searchTargets) {
			setSearchedTargets([]);
			return;
		}
		let active = true;
		const timer = setTimeout(() => {
			void catalogue
				.searchTargets?.(value.kind, value.targetId ?? "")
				.then((page) => {
					if (active) {
						setSearchedTargets((current) => {
							const selected = current.find(
								(item) => item.id === value.targetId,
							);
							return selected &&
								!page.items.some((item) => item.id === selected.id)
								? [selected, ...page.items]
								: page.items;
						});
						setTargetError("");
					}
				})
				.catch((failure: unknown) => {
					if (active) {
						setSearchedTargets([]);
						setTargetError(
							failure instanceof Error ? failure.message : "חיפוש היעדים נכשל",
						);
					}
				});
		}, 180);
		return () => {
			active = false;
			clearTimeout(timer);
		};
	}, [value?.kind, value?.targetId, catalogue.searchTargets]);
	useEffect(() => {
		if (!value?.kind || !value.targetId || !catalogue.loadTargets) return;
		if (
			staticTargets.some((target) => target.id === value.targetId) ||
			searchedTargetsRef.current.some(
				(target) => target.id === value.targetId,
			) ||
			exactRequests.current.has(`${value.kind}:${value.targetId}`)
		)
			return;
		exactRequests.current.add(`${value.kind}:${value.targetId}`);
		let active = true;
		void catalogue
			.loadTargets(value.kind, [value.targetId])
			.then((items) => {
				if (active)
					setSearchedTargets((current) => [
						...items,
						...current.filter((item) => item.id !== value.targetId),
					]);
			})
			.catch((failure: unknown) => {
				if (active)
					setTargetError(
						failure instanceof Error ? failure.message : "טעינת היעד נכשלה",
					);
			});
		return () => {
			active = false;
		};
	}, [
		value?.kind,
		value?.targetId,
		catalogue.loadTargets,
		staticTargets,
	]);
	const targets = [
		...staticTargets,
		...searchedTargets.filter(
			(item) => !staticTargets.some((target) => target.id === item.id),
		),
	];
	const selected = targets.find((target) => target.id === value?.targetId);
	const articleScope =
		value?.kind === "article_links" || value?.kind === "article_mentions";
	return (
		<details
			className="contribution-card contribution-card-body"
			open={open}
			onToggle={(event) => setOpen(event.currentTarget.open)}
		>
			<summary>הכוונה לסוכן (רשות)</summary>
			<div className="contribution-source-fields">
				<p className="contribution-muted">
					אפשר לבחור סוג שינוי ויעד קיים. בעת מימוש הפנייה, הסוכן יוכל להציע
					שינויים רק בתחום שנבחר. אפשר גם להשאיר את הפנייה חופשית.
				</p>
				<div className="contribution-source-fields">
					<label htmlFor={`${id}-kind`}>סוג השינוי המבוקש</label>
					<select
						id={`${id}-kind`}
						className="contribution-input"
						value={value?.kind ?? ""}
						disabled={disabled}
						onChange={(event) =>
							onChange(
								event.target.value
									? { kind: event.target.value as IssueScope["kind"] }
									: undefined,
							)
						}
					>
						<option value="">ללא הגבלה</option>
						{Array.from(CONTRIBUTION_ISSUE_SCOPE_KINDS).map((kind) => (
							<option key={kind} value={kind}>
								{CHANGE_LABELS[kind]}
							</option>
						))}
					</select>
				</div>
				{value?.kind === "place_profile" && (
					<p className="contribution-muted">
						לכל מקום ייפתח PR נפרד עם המופעים המדויקים שלו במקרא.
					</p>
				)}
				{value && value.kind !== "entry" && value.kind !== "place_profile" && (
					<div className="contribution-source-fields">
						<label htmlFor={`${id}-target`}>
							{articleScope ? "מספר מאמר (רשות)" : "יעד השינוי (רשות)"}
						</label>
						<input
							id={`${id}-target`}
							className="contribution-input"
							list={`${id}-targets`}
							value={value.targetId ?? ""}
							inputMode={articleScope ? "numeric" : "text"}
							maxLength={200}
							disabled={disabled}
							placeholder={
								articleScope
									? "מספר המאמר"
									: "בחירת רשומה קיימת או הזנת המזהה שלה"
							}
							onChange={(event) =>
								onChange({
									kind: value.kind,
									...(event.target.value
										? { targetId: event.target.value }
										: {}),
								})
							}
						/>
						<datalist id={`${id}-targets`}>
							{targets.map((target) => (
								<option key={target.id} value={target.id}>
									{target.label}
								</option>
							))}
						</datalist>
						{selected && (
							<span className="contribution-muted">{selected.label}</span>
						)}
						{targetError && (
							<div className="contribution-error" role="alert">
								{targetError}
							</div>
						)}
					</div>
				)}
			</div>
		</details>
	);
}

export function ContributionIssueScopeSummary({
	scope,
}: {
	scope?: IssueScope;
}) {
	if (!scope) return null;
	return (
		<section aria-label="תחום הפנייה" className="contribution-source">
			<strong>סוג השינוי המבוקש: {CHANGE_LABELS[scope.kind]}</strong>
			{scope.targetId && (
				<p>
					{scope.kind === "article_links" || scope.kind === "article_mentions"
						? "מאמר"
						: "יעד"}{" "}
					<bdi>{scope.targetId}</bdi>
				</p>
			)}
		</section>
	);
}

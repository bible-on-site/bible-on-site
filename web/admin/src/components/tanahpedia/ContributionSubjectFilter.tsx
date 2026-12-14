import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Funnel, X } from "lucide-react";
import { useId, useState } from "react";
import {
	CONTRIBUTION_SUBJECT_KINDS,
	type ContributionSubjectKey,
	type ContributionSubjectKind,
} from "~/lib/tanahpedia/contribution-subjects";
import { useDebouncedValue } from "~/lib/use-debounced-value";
import { findContributionSubjects } from "~/server/tanahpedia/contributions";

const KIND_LABELS: Record<ContributionSubjectKind, string> = {
	article: "מאמר",
	entry: "ערך בתנכפדיה",
	entity: "ישות",
	address: "כתובת ערך",
};

function subjectLabelKey(subject: ContributionSubjectKey | undefined) {
	return ["contributions", "subject-label", subject] as const;
}

export function ContributionSubjectFilter({
	value,
	onChange,
}: {
	value?: ContributionSubjectKey;
	onChange: (subject: ContributionSubjectKey | undefined) => void;
}) {
	const panelId = useId();
	const queryClient = useQueryClient();
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [kind, setKind] = useState<ContributionSubjectKind | "">("");
	const term = query.trim();
	const debounced = useDebouncedValue(term, 250);
	const matching = open && term.length >= 2 && term === debounced;
	const selected = useQuery({
		queryKey: subjectLabelKey(value),
		queryFn: () =>
			findContributionSubjects({ data: { q: "", selected: value } }),
		enabled: Boolean(value),
	});
	const results = useQuery({
		queryKey: ["contributions", "subject-search", debounced, kind],
		queryFn: () =>
			findContributionSubjects({
				data: { q: debounced, kind: kind || undefined },
			}),
		enabled: matching,
	});
	const caption = value
		? `${KIND_LABELS[value.kind]} · ${selected.data?.[0]?.label ?? value.id}`
		: "סינון לפי יעד השינוי";

	function close() {
		setOpen(false);
		setQuery("");
	}

	return (
		<div className="contribution-subject-filter">
			<div className="contribution-subject-control">
				<button
					type="button"
					className="contribution-button"
					aria-expanded={open}
					aria-controls={open ? panelId : undefined}
					onClick={() => setOpen(!open)}
				>
					<Funnel size={15} aria-hidden="true" />
					<span className="contribution-subject-caption">{caption}</span>
				</button>
				{value && (
					<button
						type="button"
						className="contribution-button"
						aria-label="ניקוי סינון לפי יעד השינוי"
						onClick={() => {
							close();
							onChange(undefined);
						}}
					>
						<X size={15} aria-hidden="true" />
					</button>
				)}
			</div>
			{open && (
				<section
					id={panelId}
					aria-label="בחירת יעד השינוי"
					className="contribution-subject-panel"
				>
					<div className="contribution-subject-search">
						<input
							className="contribution-input"
							aria-label="חיפוש יעד שינוי"
							placeholder="שם יעד או מזהה"
							type="search"
							value={query}
							maxLength={120}
							onChange={(event) => setQuery(event.target.value)}
						/>
						<select
							className="contribution-input"
							aria-label="סוג יעד השינוי"
							value={kind}
							onChange={(event) => setKind(event.target.value as typeof kind)}
						>
							<option value="">כל סוגי היעדים</option>
							{CONTRIBUTION_SUBJECT_KINDS.map((key) => (
								<option key={key} value={key}>
									{KIND_LABELS[key]}
								</option>
							))}
						</select>
					</div>
					{term.length < 2 ? (
						<p className="contribution-muted">אפשר לחפש החל משני תווים.</p>
					) : !matching || results.isPending ? (
						<p role="status">מחפש יעדים...</p>
					) : results.isError ? (
						<p role="alert">חיפוש היעדים נכשל.</p>
					) : results.data.length === 0 ? (
						<p role="status">לא נמצאו יעדים מתאימים.</p>
					) : (
						<ul
							className="contribution-subject-results"
							aria-label="יעדי שינוי שנמצאו"
						>
							{results.data.map((subject) => (
								<li key={`${subject.kind}:${subject.id}`}>
									<button
										type="button"
										className="contribution-button"
										onClick={() => {
											const key = { kind: subject.kind, id: subject.id };
											queryClient.setQueryData(subjectLabelKey(key), [subject]);
											close();
											onChange(key);
										}}
									>
										<span className="contribution-subject-result-title">
											{subject.label}
										</span>
										<span className="contribution-muted contribution-subject-result-context">
											{KIND_LABELS[subject.kind]}
											{(subject.kind === "article" ||
												subject.kind === "address") && (
												<>
													{" · "}
													<bdi>{subject.id}</bdi>
												</>
											)}
										</span>
									</button>
								</li>
							))}
						</ul>
					)}
				</section>
			)}
		</div>
	);
}

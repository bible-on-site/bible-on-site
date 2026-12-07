import {
	useInfiniteQuery,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import {
	Link,
	useLocation,
	useNavigate,
	useSearch,
} from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { latestContributionAgentResponses as latestAgentResponses } from "~/lib/tanahpedia/contribution-agent-responses";
import { retryableContributionReview } from "~/lib/tanahpedia/contribution-agent-review";
import type { ContributionAgentSummary } from "~/lib/tanahpedia/contribution-agents";
import { WEBSITE_BASE } from "~/lib/website-base";
import {
	CONTRIBUTION_API_VERSION,
	contributionApiVersion,
	migrationBlocked,
} from "~/lib/tanahpedia/contribution-api";
import type { ContributionDismissal } from "~/lib/tanahpedia/contribution-dismissals";
import {
	type ContributionSubjectKey,
	contributionChangeSubjects,
	parseContributionSubjectKey,
} from "~/lib/tanahpedia/contribution-subjects";
import {
	type Assignee,
	type ChangeValue,
	agentForDefaultReviewAssignee,
	assigneeLabel,
	CHANGE_LABELS,
	CONTRIBUTION_UI,
	type Contribution,
	type ContributionDetail,
	type ContributionIssueLink,
	type ContributionListRequest,
	type ContributionRevisionSnapshot,
	type Contributor,
	contributionIssueLinks,
	reviewedContributionChanges,
	reviewStatus,
} from "~/lib/tanahpedia/contributions";
import { generateLinkProposals } from "~/server/article-link-proposals";
import {
	createContributionItem,
	editContributionItem,
	getContribution,
	getContributionAgents,
	getContributionArticleLinkPreview,
	getContributionArticleMentionOccurrences,
	getContributionCatalogue,
	getContributionSession,
	getContributions,
	loadContributionCatalogueReferences,
	loadContributionCatalogueTargets,
	mergeContributionItem,
	recoverContributionItem,
	resolveContributionId,
	searchContributionArticles,
	searchContributionCatalogueReferences,
	searchContributionCatalogueTargets,
	updateContributionItem,
} from "~/server/tanahpedia/contributions";
import { ConfirmDialog } from "../ConfirmDialog";
import {
	AgentCommentResponse,
	AgentResponseLinks,
	AgentWorkStatus,
	agentReviewHandoff,
	isAgentAssigned,
} from "./ContributionAgentWork";
import {
	AssigneePicker,
	type ComposeContribution,
	ContributionComposer,
} from "./ContributionComposer";
import {
	ContributionDiff,
	type RenderContributionDismissal,
} from "./ContributionDiff";
import { ContributionIssueScopeSummary } from "./ContributionIssueScope";
import { ContributionEvidenceList } from "./ContributionSourceLinks";
import { ContributionSubjectFilter } from "./ContributionSubjectFilter";

export interface ContributionSearch {
	id?: string;
	issueId?: string;
	q?: string;
	state?: "open" | "closed" | "all";
	assignee?: string;
	subject?: string;
	view?: "changes";
}
export interface ContributionHomeSearch extends ContributionSearch {
	tab?: "issues" | "prs";
}
function parseQueueSubject(value: unknown): ContributionSubjectKey | undefined {
	if (typeof value !== "string") return undefined;
	const separator = value.indexOf(":");
	if (separator < 1) return undefined;
	return parseContributionSubjectKey({
		kind: value.slice(0, separator),
		id: value.slice(separator + 1),
	});
}

function subjectSearchValue(subject: ContributionSubjectKey): string {
	return `${subject.kind}:${subject.id}`;
}

export function validateContributionHomeSearch(
	search: Record<string, unknown>,
): ContributionHomeSearch {
	const { subject, ...filters } = validateContributionSearch(search);
	const tab = search.tab === "prs" ? "prs" : "issues";
	return { ...filters, ...(tab === "prs" && subject ? { subject } : {}), tab };
}
export function validateContributionSearch(
	search: Record<string, unknown>,
): ContributionSearch {
	const id = (value: unknown) =>
		typeof value === "string" &&
		(value === "new" || /^[0-9a-f-]{36}$/i.test(value))
			? value
			: undefined;
	const subject = parseQueueSubject(search.subject);
	return {
		id: id(search.id),
		issueId: id(search.issueId),
		...(subject ? { subject: subjectSearchValue(subject) } : {}),
		view: search.view === "changes" ? "changes" : undefined,
		q: typeof search.q === "string" ? search.q.slice(0, 500) : undefined,
		state:
			search.state === "closed" || search.state === "all"
				? search.state
				: "open",
		assignee:
			typeof search.assignee === "string" &&
			["unassigned", "human", "aws_llm", "local_llm"].includes(search.assignee)
				? search.assignee
				: undefined,
	};
}

/** Queue context copied into canonical detail URLs so back restores the same filtered list. */
export function contributionQueueSearch(
	search: ContributionSearch,
): ContributionSearch {
	return {
		...(search.q ? { q: search.q } : {}),
		...(search.state && search.state !== "open"
			? { state: search.state }
			: {}),
		...(search.assignee ? { assignee: search.assignee } : {}),
		...(search.issueId ? { issueId: search.issueId } : {}),
		...(search.subject ? { subject: search.subject } : {}),
	};
}

export function WorkflowIcon({
	kind = "issue",
	state = "open",
}: {
	kind?: "issue" | "pr";
	state?: string;
}) {
	return (
		<svg
			width="20"
			height="20"
			viewBox="0 0 20 20"
			fill="none"
			aria-hidden="true"
			style={{
				color:
					state === "incompatible"
						? "#59636e"
						: state === "open"
							? "#1a7f37"
							: "#8250df",
				flexShrink: 0,
			}}
		>
			{kind === "issue" ? (
				<>
					<circle
						cx="10"
						cy="10"
						r="7"
						stroke="currentColor"
						strokeWidth="1.7"
					/>
					<circle cx="10" cy="10" r="2" fill="currentColor" />
				</>
			) : (
				<>
					<circle cx="5" cy="4" r="2" stroke="currentColor" strokeWidth="1.5" />
					<circle
						cx="5"
						cy="16"
						r="2"
						stroke="currentColor"
						strokeWidth="1.5"
					/>
					<circle
						cx="15"
						cy="16"
						r="2"
						stroke="currentColor"
						strokeWidth="1.5"
					/>
					<path
						d="M5 6v8m10 0V8a4 4 0 0 0-4-4H9m0 0 2-2M9 4l2 2"
						stroke="currentColor"
						strokeWidth="1.5"
					/>
				</>
			)}
		</svg>
	);
}

const EVENT_LABELS: Record<string, string> = {
	created: "פתח את הדיון",
	edited: "עדכן את ההצעה",
	comment: "הגיב",
	assigned: "שינה שיוך",
	approved: "אישר את השינויים",
	changes_requested: "ביקש שינויים",
	changes_dismissed: "הסיר שינויים מההצעה",
	closed: "סגר את הדיון",
	reopened: "פתח מחדש",
	merged: "מיזג את ההצעה",
	generated: "יצר הצעות שינוי",
	generation_queued: "שלח עבודה לסוכן",
	agent_response: "פרסם התייחסות הסוכן",
	rebased: "רענן את בסיס ההשוואה",
};
const REVIEW_LABELS = {
	exempt: "הגרסה נכתבה בידי doradsoft - אין צורך בסקירה נוספת",
	approved: "doradsoft אישר את הגרסה הנוכחית",
	required: "נדרש אישור מ-doradsoft",
	changes_requested: "doradsoft ביקש שינויים",
};

function date(value: string): string {
	return new Date(value).toLocaleString("he-IL", {
		timeZone: "Asia/Jerusalem",
		day: "numeric",
		month: "long",
		hour: "2-digit",
		minute: "2-digit",
	});
}

const SUBJECT_TYPE_LABELS: Record<string, string> = {
	article: "מאמר",
	entry: "ערך",
	entity: "ישות",
	address: "כתובת",
	person: "איש",
	place: "מקום",
	fact: "עובדה",
};

function mentionPositions(state: Contribution["changes"][number]["before"]) {
	const links = Array.isArray(state?.links)
		? state.links
		: Array.isArray(state?.existing)
			? state.existing
			: [];
	return new Map(
		links
			.filter(
				(link): link is { [key: string]: ChangeValue } =>
					typeof link === "object" && link !== null && !Array.isArray(link),
			)
			.map((link) => [
				`${String(link.spanStart)}:${String(link.spanEnd)}`,
				String(link.entryId ?? ""),
			]),
	);
}

function proposedChangeLabel(change: Contribution["changes"][number]): string {
	if (change.kind === "article_mentions") {
		const before = mentionPositions(change.before);
		const after = mentionPositions(change.after);
		const added = [...after].filter(
			([position, entry]) => before.get(position) !== entry,
		);
		const removed = [...before].filter(
			([position, entry]) => after.get(position) !== entry,
		);
		const names = [...after.values()]
			.map((id) => change.labels[id] ?? change.labels[`entryId:${id}`])
			.filter(Boolean)
			.slice(0, 3);
		const parts: string[] = [];
		if (added.length)
			parts.push(
				`הוספת ${added.length} קישורים לתנכפדיה${names.length ? ` (${names.join(", ")})` : ""}`,
			);
		if (removed.length) parts.push(`הסרת ${removed.length} קישורים לתנכפדיה`);
		if (parts.length) return parts.join(" ו");
		return "עדכון קישורים לתנכפדיה";
	}
	if (change.kind === "article_links") {
		const commands = Array.isArray(change.after?.commands)
			? change.after.commands.length
			: 0;
		return commands
			? `${commands} פעולות קישור במאמר`
			: "עדכון קישורי מאמר";
	}
	const action =
		change.before === null
			? "יצירת"
			: change.after === null
				? "מחיקת"
				: "עדכון";
	return `${action} ${CHANGE_LABELS[change.kind]}`;
}

function changeRecordGroups(
	changes: Contribution["changes"],
	merged: boolean,
	compact = false,
	articlePerekIds: Readonly<Record<string, number>> = {},
) {
	const groups = new Map<
		string,
		{
			type: string;
			label: string;
			id: string;
			articleId?: string;
			publicHref?: string;
			operations: string[];
		}
	>();
	for (const change of Array.isArray(changes) ? changes : []) {
		if (!change || typeof change !== "object") continue;
		const subject = contributionChangeSubjects(change, merged)[0];
		const type =
			SUBJECT_TYPE_LABELS[subject?.kind ?? ""] ?? CHANGE_LABELS[change.kind];
		const id = subject?.id ?? change.targetId;
		const label = subject?.label ?? `${type} ${id}`;
		const key = `${subject?.kind ?? change.kind}:${id}`;
		const articleId = subject?.kind === "article" ? id : undefined;
		const perekId = articleId ? articlePerekIds[articleId] : undefined;
		const group = groups.get(key) ?? {
			type,
			label,
			id,
			...(articleId ? { articleId } : {}),
			...(articleId && perekId
				? {
						publicHref: `${WEBSITE_BASE}/929/${perekId}/${encodeURIComponent(articleId)}#article-view`,
					}
				: {}),
			operations: [],
		};
		const operation = proposedChangeLabel(change);
		if (!group.operations.includes(operation)) group.operations.push(operation);
		groups.set(key, group);
	}
	const result = [...groups.values()];
	return compact ? result.slice(0, 2) : result;
}

function ContributionChangeMetadata({
	changes,
	merged = false,
	compact = false,
	articlePerekIds = {},
}: {
	changes: Contribution["changes"];
	merged?: boolean;
	compact?: boolean;
	articlePerekIds?: Readonly<Record<string, number>>;
}) {
	const groups = changeRecordGroups(changes, merged, compact, articlePerekIds);
	if (!groups.length) return null;
	return (
		<div
			className={
				compact ? "contribution-change-inline" : "contribution-change-metadata"
			}
		>
			{groups.map((group) => (
				<div
					className="contribution-change-record"
					key={`${group.type}:${group.id}`}
				>
					<span className="contribution-record-chip">
						רשומה: {group.type} · {group.label}{" "}
						<bdi className="contribution-record-id">{group.id}</bdi>
						{group.articleId && !compact && (
							<span className="contribution-record-links">
								{group.publicHref && (
									<a
										href={group.publicHref}
										target="_blank"
										rel="noopener"
										className="contribution-link"
									>
										באתר
									</a>
								)}
								<Link
									to="/articles/$id"
									params={{ id: group.articleId }}
									className="contribution-link"
								>
									בניהול
								</Link>
							</span>
						)}
					</span>
					{group.operations.map((operation) => (
						<span className="contribution-operation-chip" key={operation}>
							שינוי: {operation}
						</span>
					))}
				</div>
			))}
		</div>
	);
}

type RelatedIssue = Pick<Contribution, "id" | "kind" | "number" | "title">;

function ContributionNumberedLink({
	item,
	search,
	hash,
	className,
	children,
}: {
	item: Pick<Contribution, "kind" | "number">;
	search?: ContributionSearch;
	hash?: string;
	className?: string;
	children: ReactNode;
}) {
	const params = { number: String(item.number) };
	return item.kind === "pr" ? (
		<Link
			className={className}
			to="/pr/$number"
			params={params}
			search={search}
			hash={hash}
		>
			{children}
		</Link>
	) : (
		<Link
			className={className}
			to="/issue/$number"
			params={params}
			search={search}
			hash={hash}
		>
			{children}
		</Link>
	);
}

function LinkedIssueClosures({
	title,
	links,
	relatedIssues,
}: {
	title: string;
	links: readonly ContributionIssueLink[];
	relatedIssues: readonly RelatedIssue[];
}) {
	if (links.length === 0) return null;
	return (
		<section aria-label={title}>
			<h3 className="font-semibold">{title}</h3>
			<ul className="mt-2 grid gap-2">
				{links.map(({ issueId, closeOnMerge }) => {
					const issue = relatedIssues.find((item) => item.id === issueId);
					return (
						<li className="grid min-w-0 gap-0.5" key={issueId}>
							{issue ? (
								<ContributionNumberedLink
									className="contribution-link break-words"
									item={issue}
								>
									#{issue.number} {issue.title}
								</ContributionNumberedLink>
							) : (
								<Link
									className="contribution-link break-words"
									to="/"
									search={{ id: issueId, tab: "issues" }}
								>
									פנייה {issueId}
								</Link>
							)}
							<span className="contribution-muted">
								{closeOnMerge ? "סגירה במיזוג" : "מצב הפנייה נשמר במיזוג"}
							</span>
						</li>
					);
				})}
			</ul>
		</section>
	);
}

function RevisionSnapshot({
	snapshot,
	articlePerekIds,
	relatedIssues,
}: {
	snapshot: ContributionRevisionSnapshot;
	articlePerekIds?: ContributionDetail["articlePerekIds"];
	relatedIssues: readonly RelatedIssue[];
}) {
	return (
		<details className="contribution-card contribution-card-body">
			<summary>
				הצגת גרסה {snapshot.revision} - {snapshot.author.name}
			</summary>
			<h3>{snapshot.title}</h3>
			<p className="contribution-description">{snapshot.description}</p>
			<ContributionIssueScopeSummary scope={snapshot.scope} />
			<ContributionEvidenceList
				item={{
					...snapshot,
					changes: reviewedContributionChanges(snapshot),
					articlePerekIds,
				}}
			/>
			<LinkedIssueClosures
				title="פניות מקושרות בגרסה זו"
				links={contributionIssueLinks(snapshot)}
				relatedIssues={relatedIssues}
			/>
			<p>רצף הפעולות שנשמר בגרסה זו (API v{snapshot.apiVersion})</p>
			<pre className="contribution-raw-sequence" dir="ltr">
				{JSON.stringify(snapshot.reviewDraft ?? snapshot.changes, null, 2)}
			</pre>
		</details>
	);
}

function failedMigration(item: Contribution) {
	return item.apiMigration?.status === "failed" ? item.apiMigration : undefined;
}

function requiresApiReload(item: Contribution) {
	const version = failedMigration(item)?.to ?? contributionApiVersion(item);
	return item.state === "open" && version > CONTRIBUTION_API_VERSION;
}

function blockedSequenceLabel(item: Contribution) {
	const failure = failedMigration(item);
	if (failure)
		return failure.from === failure.to
			? "בדיקת רצף הפעולות נכשלה"
			: CONTRIBUTION_UI.migrationFailed;
	if (requiresApiReload(item)) return "נדרש רענון הדף";
	return item.state === "open"
		? "רצף הפעולות ממתין לשדרוג"
		: "רצף הפעולות נשמר בגרסת API שונה";
}

function BlockedSequenceNotice({
	item,
	canEditVisually,
}: {
	item: ContributionDetail;
	canEditVisually: boolean;
}) {
	const failure = failedMigration(item);
	const needsReload = requiresApiReload(item);
	const reason = failure?.error?.trim();
	return (
		<section className="contribution-migration-notice" role="status">
			<strong lang={failure && failure.from !== failure.to ? "en" : undefined}>
				{blockedSequenceLabel(item)}
			</strong>
			{needsReload && !failure ? (
				<p>
					הדף נטען עם גרסת API <bdi>v{CONTRIBUTION_API_VERSION}</bdi>. ההצעה כבר
					משתמשת בגרסה <bdi>v{contributionApiVersion(item)}</bdi>.
				</p>
			) : (
				<>
					<p dir="ltr">
						API v{failure?.from ?? contributionApiVersion(item)}
						{failure && failure.from !== failure.to && <> → v{failure.to}</>}
					</p>
					{failure && (
						<p dir={reason ? "ltr" : undefined}>
							{reason || "לא נשמר פירוט על הכשל."}
						</p>
					)}
					<p>
						{canEditVisually
							? "אפשר לתקן את ההצעה בעורך החזותי ולשמור אותה לסקירה מחדש."
							: item.state === "open"
								? "התצוגה החזותית והמיזוג זמינים לאחר שחזור הרצף."
								: "אפשר לעיין ברצף השמור בלשונית השינויים."}{" "}
						האישורים הקיימים נשמרו.
					</p>
				</>
			)}
			{needsReload && (
				<button
					type="button"
					className="contribution-button"
					onClick={() => window.location.reload()}
				>
					רענון הדף
				</button>
			)}
		</section>
	);
}

function SequenceRecovery({
	item,
	refresh,
}: {
	item: Contribution;
	refresh: () => void;
}) {
	const [editing, setEditing] = useState(false);
	const [baseVersion, setBaseVersion] = useState(item.version);
	const canRepair =
		item.state === "open" &&
		!item.reviewDraft &&
		failedMigration(item)?.to === CONTRIBUTION_API_VERSION;
	const [sequence, setSequence] = useState(() =>
		JSON.stringify(item.changes, null, 2),
	);
	const recovery = useMutation({
		mutationFn: () =>
			recoverContributionItem({
				data: {
					id: item.id,
					version: baseVersion,
					apiVersion: CONTRIBUTION_API_VERSION,
					sequence: JSON.parse(sequence),
				},
			}),
		onSuccess: refresh,
	});
	return (
		<section className="contribution-card contribution-card-body">
			<h3>רצף פעולות לשחזור ידני</h3>
			{!editing ? (
				<>
					<pre className="contribution-raw-sequence" dir="ltr">
						{JSON.stringify(item.changes, null, 2)}
					</pre>
					{canRepair && (
						<button
							type="button"
							className="contribution-button"
							onClick={() => {
								setBaseVersion(item.version);
								setSequence(JSON.stringify(item.changes, null, 2));
								setEditing(true);
							}}
						>
							תיקון הרצף
						</button>
					)}
				</>
			) : (
				<form
					className="contribution-form"
					onSubmit={(event) => {
						event.preventDefault();
						recovery.mutate();
					}}
				>
					<label>
						רצף פעולות לשחזור
						<textarea
							className="contribution-input contribution-raw-sequence"
							dir="ltr"
							rows={18}
							value={sequence}
							onChange={(event) => setSequence(event.target.value)}
							required
							maxLength={200000}
						/>
					</label>
					<p>
						השמירה תבדוק את הרצף מול API v{CONTRIBUTION_API_VERSION}, תרענן את
						בסיס ההשוואה ותיצור גרסה ערוכה לאישור. הרצף הקודם נשמר.
					</p>
					{recovery.error && (
						<p className="contribution-error" role="alert">
							{recovery.error.message}
						</p>
					)}
					<button
						className="contribution-button primary"
						type="submit"
						disabled={recovery.isPending}
					>
						שמירת רצף מתוקן
					</button>
				</form>
			)}
		</section>
	);
}

function AssignmentForm({
	item,
	busy,
	act,
	agents,
}: {
	item: Contribution;
	busy: boolean;
	agents: ContributionAgentSummary[];
	act: (action: string, extra?: Record<string, unknown>) => Promise<boolean>;
}) {
	const [draft, setDraft] = useState<{
		assignee: Assignee;
		version: number;
	} | null>(null);
	const assignee = draft?.assignee ?? item.assignee;
	const baseVersion = draft?.version ?? item.version;
	const stale = baseVersion !== item.version;
	return (
		<form
			onSubmit={async (event) => {
				event.preventDefault();
				if (stale || busy) return;
				if (await act("assign", { assignee, version: baseVersion }))
					setDraft(null);
			}}
		>
			<AssigneePicker
				agents={agents}
				value={assignee}
				onChange={(next) => setDraft({ assignee: next, version: baseVersion })}
				disabled={busy || item.state !== "open"}
			/>
			{stale && (
				<div role="status" className="contribution-agent-response needs_input">
					<p>
						הדיון עודכן מאז עריכת השיוך. הטיוטה שלך נשמרה; יש לטעון את השיוך
						העדכני לפני שמירה.
					</p>
					<button
						type="button"
						className="contribution-button"
						disabled={busy}
						onClick={() => setDraft(null)}
					>
						טעינת השיוך העדכני
					</button>
				</div>
			)}
			{(assignee.kind === "local_llm" || assignee.kind === "aws_llm") && (
				<p className="contribution-muted">
					שמירת השיוך מפעילה את הסוכן על הדיון והשינויים העדכניים.
				</p>
			)}
			{item.state === "open" && (
				<button
					className="contribution-button"
					disabled={busy || stale}
					type="submit"
				>
					{assignee.kind === "local_llm" || assignee.kind === "aws_llm"
						? "שמירת שיוך והפעלת סוכן"
						: "שמירת שיוך"}
				</button>
			)}
		</form>
	);
}

function LinkedPullRequests({
	issue,
	proposals,
}: {
	issue: Contribution;
	proposals: Contribution[];
}) {
	if (!proposals.length) return null;
	return (
		<section
			aria-labelledby="linked-proposals-title"
			className="contribution-list contribution-linked-list"
		>
			<div className="contribution-list-head contribution-linked-heading">
				<h2 id="linked-proposals-title">הצעות השינוי של הפנייה</h2>
				<Link
					className="contribution-link"
					to="/"
					search={{ tab: "prs", issueId: issue.id, state: "all" }}
				>
					לכל ההצעות
				</Link>
			</div>
			{proposals.slice(0, 8).map((pr) => (
				<div className="contribution-row" key={pr.id}>
					<WorkflowIcon
						kind="pr"
						state={migrationBlocked(pr) ? "incompatible" : pr.state}
					/>
					<div className="contribution-row-content">
						<ContributionNumberedLink
							className="contribution-row-title"
							item={pr}
							search={{ issueId: issue.id, state: "all", view: "changes" }}
						>
							<bdi className="contribution-muted">#{pr.number}</bdi> {pr.title}
						</ContributionNumberedLink>
						<div className="contribution-row-meta">
							{migrationBlocked(pr)
								? blockedSequenceLabel(pr)
								: pr.state === "merged"
									? "מוזג"
									: pr.state === "closed"
										? "סגור"
										: REVIEW_LABELS[reviewStatus(pr)]}
						</div>
					</div>
				</div>
			))}
		</section>
	);
}

function ReviewableContributionDiff({
	item,
	canDismiss,
	busy,
	selection,
	onSelectionChange,
	dismiss,
}: {
	item: ContributionDetail;
	canDismiss: boolean;
	busy: boolean;
	selection: ContributionDismissal[] | null;
	onSelectionChange: (selection: ContributionDismissal[] | null) => void;
	dismiss: (dismissals: ContributionDismissal[]) => Promise<boolean>;
}) {
	const selecting = selection !== null;
	const selected = selection ?? [];
	const selectionKey = (item: ContributionDismissal) => JSON.stringify(item);
	const includes = (
		parent: ContributionDismissal,
		child: ContributionDismissal,
	) =>
		parent.changeIndex === child.changeIndex &&
		((parent.kind === "change" && child.kind !== "change") ||
			(parent.kind === "place_identification" &&
				child.kind === "property" &&
				child.property.startsWith("identification.")) ||
			(parent.kind === "property" &&
				child.kind === "set_member" &&
				parent.property === child.property));
	const selections = new Set(selected.map(selectionKey));
	const toggle: RenderContributionDismissal = (item, label, visibleLabel) => {
		const key = selectionKey(item);
		return (
			<label className="contribution-dismissal-choice">
				<input
					type="checkbox"
					aria-label={label}
					checked={selections.has(key)}
					disabled={busy || selected.some((other) => includes(other, item))}
					onChange={(event) => {
						const checked = event.currentTarget.checked;
						onSelectionChange(
							checked
								? [...selected.filter((other) => !includes(item, other)), item]
								: selected.filter((other) => selectionKey(other) !== key),
						);
					}}
				/>
				{visibleLabel}
			</label>
		);
	};
	return (
		<>
			{canDismiss && (
				<div className="contribution-dismissal-toolbar">
					{selecting ? (
						<>
							<p className="contribution-muted">
								אפשר להסיר כל ערך או קישור בנפרד. ערך חובה שהוסר דורש ערך חלופי
								לפני אישור.
							</p>
							<div className="contribution-form-actions">
								<span aria-live="polite">{selected.length} נבחרו</span>
								<button
									className="contribution-button"
									disabled={busy}
									type="button"
									onClick={() => onSelectionChange(null)}
								>
									ביטול הבחירה
								</button>
								<button
									className="contribution-button danger"
									disabled={busy || selected.length === 0}
									type="button"
									onClick={async () => {
										if (await dismiss(selected)) onSelectionChange(null);
									}}
								>
									הסרת השינויים שנבחרו
								</button>
							</div>
						</>
					) : (
						<button
							className="contribution-button"
							disabled={busy}
							type="button"
							onClick={() => onSelectionChange([])}
						>
							בחירת שינויים להסרה
						</button>
					)}
				</div>
			)}
			<ContributionDiff
				changes={reviewedContributionChanges(item)}
				evidence={item.evidence}
				commentarySourceNames={item.commentarySourceNames}
				replacements={item.reviewDraft?.replacements}
				renderDismissal={canDismiss ? toggle : undefined}
			/>
		</>
	);
}

function Detail({
	item,
	all,
	view,
	onView,
	actor,
	busy,
	act,
	edit,
	refresh,
	agents,
	detailSearch,
}: {
	item: ContributionDetail;
	all: Contribution[];
	view?: ContributionSearch["view"];
	onView: (view: ContributionSearch["view"]) => void;
	agents: ContributionAgentSummary[];
	detailSearch: ContributionSearch;
	actor?: Contributor;
	busy: boolean;
	act: (
		action: string,
		extra?: Record<string, unknown>,
		reportError?: (message: string) => void,
	) => Promise<boolean>;
	edit: () => void;
	refresh: () => void;
}) {
	const [comment, setComment] = useState("");
	const [reviewNote, setReviewNote] = useState("");
	const [reviewDispatchError, setReviewDispatchError] = useState<{
		reviewEventId: string;
		message: string;
	}>();
	const [dismissalDraft, setDismissalDraft] = useState<{
		id: string;
		revision: number;
		version: number;
		items: ContributionDismissal[];
	} | null>(null);
	const tab =
		item.kind === "pr" && view === "changes" ? "changes" : "description";
	const hash = useLocation({ select: (location) => location.hash });
	useEffect(() => {
		// A directly opened link can render before the proposal query finishes.
		if (tab === "description" && hash.startsWith("contribution-event-"))
			document.getElementById(hash)?.scrollIntoView?.();
	}, [hash, tab]);
	const status = reviewStatus(item);
	const incompatible = migrationBlocked(item);
	const failure = failedMigration(item);
	const needsReload = incompatible && requiresApiReload(item);
	const canEditVisually =
		incompatible &&
		Boolean(item.canEditMigrationSequence) &&
		failure?.from === CONTRIBUTION_API_VERSION &&
		failure.to === CONTRIBUTION_API_VERSION;
	const storedChanges = reviewedContributionChanges(item);
	const visualChanges = incompatible ? [] : storedChanges;
	const changeCount = Array.isArray(storedChanges) ? storedChanges.length : 0;
	const articlePr = visualChanges.some(
		(change) => change.kind === "article_links",
	);
	const articleMentionConflict =
		Boolean(item.domainConflict) &&
		visualChanges.some((change) => change.kind === "article_mentions");
	const articleMergePending =
		item.state === "open" && Boolean(item.articleLinkMerge);
	const canDismiss =
		actor?.kind === "human" &&
		actor.isDoradsoft &&
		item.state === "open" &&
		!incompatible &&
		!item.rebasePending &&
		!articleMergePending;
	const dismissalSelection =
		canDismiss &&
		dismissalDraft?.id === item.id &&
		dismissalDraft.revision === item.revision &&
		dismissalDraft.version === item.version
			? dismissalDraft.items
			: null;
	const selectingDismissals = dismissalSelection !== null;
	const agentPending = Boolean(
		item.generation &&
			(item.generation.status === "queued" ||
				(item.generation.status === "running" &&
					Date.parse(item.generation.leaseExpiresAt ?? "") > Date.now())),
	);
	const agentMergePending =
		item.state === "open" &&
		isAgentAssigned(item) &&
		Boolean(
			item.generation && ["queued", "running"].includes(item.generation.status),
		);
	const linked = all.filter((other) =>
		contributionIssueLinks(other).some(({ issueId }) => issueId === item.id),
	);
	const relatedIssues = all.filter((other) => other.kind === "issue");
	const commentResponses = latestAgentResponses(item.events);
	const timeline = item.events.map((event, index) => ({
		event,
		handoff: agentReviewHandoff(item, event, item.events[index - 1], agents),
	}));
	const retryReview =
		actor?.kind === "human" && actor.isDoradsoft && !incompatible
			? retryableContributionReview(item)
			: undefined;
	const unsentReview =
		item.state === "open" &&
		status === "changes_requested" &&
		(agentForDefaultReviewAssignee(item) ||
			(item.reviewDraft && isAgentAssigned(item)))
			? [...item.events]
					.reverse()
					.find(
						(event) =>
							event.kind === "changes_requested" &&
							event.revision === item.revision,
					)
			: undefined;
	const submitReview = async (action: "approve" | "request_changes") => {
		if (await act(action, { body: reviewNote })) setReviewNote("");
	};
	return (
		<>
			<div className="contribution-heading">
				<div>
					<h1>
						{item.title}{" "}
						<span className="contribution-muted">#{item.number}</span>
					</h1>
					<div className="contribution-row-meta">
						<span
							className={`contribution-status ${incompatible ? "incompatible" : item.state}`}
						>
							{item.state === "merged"
								? "מוזג"
								: item.state === "closed"
									? "סגור"
									: "פתוח"}
						</span>
						<span>
							<bdi>{item.author.name}</bdi> פתח ב-{date(item.createdAt)}
						</span>
						{item.author.kind !== "human" && (
							<span className="contribution-type">
								{item.author.kind === "local_llm"
									? "Local LLM"
									: item.author.kind === "aws_llm"
										? "AWS LLM"
										: "כללים אוטומטיים"}
							</span>
						)}
						<span>גרסה {item.revision}</span>
						{incompatible && (
							<span className="contribution-muted">
								{blockedSequenceLabel(item)}
							</span>
						)}
					</div>
					{item.kind === "pr" && (
						<ContributionChangeMetadata
							changes={storedChanges}
							merged={item.state === "merged"}
							articlePerekIds={item.articlePerekIds}
						/>
					)}
				</div>
				{item.state === "open" && (
					<button
						className="contribution-button"
						type="button"
						onClick={edit}
						disabled={busy || (incompatible && !canEditVisually)}
					>
						{canEditVisually
							? "תיקון בעורך חזותי"
							: articleMergePending
								? "עריכה וסקירה מחדש"
								: "עריכה"}
					</button>
				)}
			</div>
			{incompatible && (
				<BlockedSequenceNotice item={item} canEditVisually={canEditVisually} />
			)}
			{item.domainConflict && (
				<section className="contribution-error" role="alert">
					<strong>נדרשת עריכת השינויים</strong>
					<p>
						{articleMentionConflict
							? "התצוגה בלשונית השינויים מציגה את ההקשר שנשמר בהצעה."
							: "לא ניתן לרענן את ההשוואה. ההצעה נשמרה וניתן לערוך אותה."}
					</p>
					<p>{item.domainConflict}</p>
					{articleMentionConflict && item.state === "open" && (
						<button
							className="contribution-button"
							type="button"
							disabled={busy}
							onClick={edit}
						>
							בחירה מחדש של מופעים
						</button>
					)}
				</section>
			)}
			{item.rebasePending && (
				<p role="status">
					ההצעה מוזגה. רענון ההשוואות של ההצעות הממתינות נמצא בתור.
				</p>
			)}
			<div className="contribution-tabs" role="tablist" aria-label="תוכן הדיון">
				<button
					role="tab"
					aria-selected={tab === "description"}
					aria-controls="contribution-description"
					id="description-tab"
					type="button"
					onClick={() => onView(undefined)}
				>
					תיאור ודיון{" "}
					<span className="contribution-count">
						{item.events.filter((event) => event.kind === "comment").length}
					</span>
				</button>
				{item.kind === "pr" && (
					<button
						role="tab"
						aria-selected={tab === "changes"}
						aria-controls="contribution-changes"
						id="changes-tab"
						type="button"
						onClick={() => onView("changes")}
					>
						שינויים <span className="contribution-count">{changeCount}</span>
					</button>
				)}
			</div>
			<div className="contribution-layout">
				<div>
					{tab === "changes" ? (
						<div
							id="contribution-changes"
							role="tabpanel"
							aria-labelledby="changes-tab"
						>
							{incompatible ? (
								!needsReload && (
									<SequenceRecovery item={item} refresh={refresh} />
								)
							) : visualChanges.length === 0 ? (
								<p className="contribution-card contribution-card-body">
									השדרוג הסיר פעולות שאינן נדרשות עוד. מיזוג יסגור את ההצעה ללא
									שינוי בתוכן.
								</p>
							) : (
								<ReviewableContributionDiff
									key={`${item.id}:${item.revision}`}
									item={item}
									canDismiss={canDismiss}
									busy={busy}
									selection={dismissalSelection}
									onSelectionChange={(items) =>
										setDismissalDraft(
											items
												? {
														id: item.id,
														revision: item.revision,
														version: item.version,
														items,
													}
												: null,
										)
									}
									dismiss={async (dismissals) => {
										const submitted = reviewNote;
										const saved = await act("dismiss_changes", {
											version: item.version,
											revision: item.revision,
											dismissals,
											...(submitted.trim() ? { body: submitted } : {}),
										});
										if (saved)
											setReviewNote((current) =>
												current === submitted ? "" : current,
											);
										return saved;
									}}
								/>
							)}
						</div>
					) : (
						<div
							id="contribution-description"
							role="tabpanel"
							aria-labelledby="description-tab"
						>
							<article className="contribution-card">
								<header className="contribution-card-header">
									<strong>
										<bdi>{item.author.name}</bdi>
									</strong>{" "}
									תיאר את {item.kind === "issue" ? "הפנייה" : "השינוי"}
								</header>
								<div className="contribution-card-body">
									<p>{item.description}</p>
									{item.kind === "issue" && (
										<ContributionIssueScopeSummary scope={item.scope} />
									)}
									<ContributionEvidenceList
										item={{ ...item, changes: storedChanges }}
									/>
								</div>
							</article>
							{item.kind === "issue" && (
								<LinkedPullRequests issue={item} proposals={linked} />
							)}
							{item.revisionHistory?.map((snapshot) => (
								<RevisionSnapshot
									key={`${snapshot.revision}:${snapshot.version}`}
									snapshot={snapshot}
									articlePerekIds={item.articlePerekIds}
									relatedIssues={relatedIssues}
								/>
							))}
							<section
								className="contribution-timeline"
								aria-label="היסטוריית הדיון"
							>
								{timeline.map(({ event, handoff }) => (
									<article
										className="contribution-event"
										key={event.id}
										id={`contribution-event-${event.id}`}
									>
										<div>
											{handoff ? (
												<>
													<strong>
														{handoff.enqueued
															? "שינויים נשלחו לסוכן"
															: "שינויים ממתינים לסוכן"}{" "}
														<bdi>{handoff.agentName}</bdi>
													</strong>{" "}
													<span className="contribution-type" role="status">
														{handoff.label}
													</span>
												</>
											) : (
												<>
													<strong>
														<bdi>{event.actor.name}</bdi>
													</strong>{" "}
													{EVENT_LABELS[event.kind]}
												</>
											)}
											<time dateTime={event.at}>{date(event.at)}</time>
											{["approved", "changes_requested"].includes(event.kind) &&
												event.revision !== item.revision && (
													<span className="contribution-muted">
														{" "}
														(אישור של גרסה קודמת)
													</span>
												)}
										</div>
										{event.body && !handoff?.enqueued && <p>{event.body}</p>}
										{unsentReview?.id === event.id && (
											<p className="contribution-muted">
												{item.reviewDraft
													? "שליחת השינויים ממתינה להשלמת הערכים הנדרשים בהצעה."
													: "השינויים טרם נשלחו לסוכן."}
											</p>
										)}
										{handoff?.failure && (
											<p className="contribution-error" role="alert">
												{handoff.failure}
											</p>
										)}
										{retryReview?.id === event.id && (
											<div className="contribution-event-retry">
												{reviewDispatchError?.reviewEventId === event.id && (
													<p className="contribution-error" role="alert">
														{reviewDispatchError.message}
													</p>
												)}
												<button
													className="contribution-button"
													type="button"
													disabled={busy}
													onClick={() => {
														setReviewDispatchError(undefined);
														void act(
															"redispatch_review",
															{ reviewEventId: event.id },
															(message) =>
																setReviewDispatchError({
																	reviewEventId: event.id,
																	message,
																}),
														);
													}}
												>
													שליחה חוזרת לסוכן
												</button>
											</div>
										)}
										{event.dismissal && (
											<p className="contribution-muted">
												{event.dismissal.dismissals.length} נבחרו להסרה מגרסה{" "}
												{event.dismissal.fromRevision}
											</p>
										)}
										{event.actor.kind === "human" &&
											["comment", "changes_requested"].includes(event.kind) && (
												<AgentCommentResponse
													response={commentResponses.get(event.id)}
													pending={
														item.kind === "pr" &&
														item.state === "open" &&
														event.kind === "comment" &&
														isAgentAssigned(item)
													}
												/>
											)}
										<AgentResponseLinks event={event} />
										{event.run && !handoff && (
											<p className="contribution-muted">
												הוראות וכלים <bdi>{event.run.bundleVersion}</bdi> ·{" "}
												<bdi>{event.run.model}</bdi>
											</p>
										)}
										{event.snapshot && (
											<RevisionSnapshot
												snapshot={event.snapshot}
												articlePerekIds={item.articlePerekIds}
												relatedIssues={relatedIssues}
											/>
										)}
									</article>
								))}
							</section>
							<form
								className="contribution-card"
								onSubmit={async (event) => {
									event.preventDefault();
									const submitted = comment;
									if (await act("comment", { body: submitted }))
										setComment((current) =>
											current === submitted ? "" : current,
										);
								}}
							>
								<div className="contribution-card-body contribution-form">
									<label>
										הוספת תגובה
										<textarea
											className="contribution-input"
											required
											value={comment}
											maxLength={10000}
											onChange={(event) => setComment(event.target.value)}
											placeholder="הוספת הקשר, שאלה או משוב"
										/>
									</label>
									{item.kind === "pr" &&
										isAgentAssigned(item) &&
										item.state === "open" && (
											<p className="contribution-muted">
												תגובה חדשה תפעיל אוטומטית מעבר נוסף של הסוכן המטפל.
											</p>
										)}
									<div className="contribution-form-actions">
										<button
											className="contribution-button primary"
											disabled={busy || !comment.trim()}
											type="submit"
										>
											שליחת תגובה
										</button>
									</div>
								</div>
							</form>
						</div>
					)}
					{item.kind === "pr" && (
						<section
							className={`contribution-merge ${!selectingDismissals && !agentMergePending && !incompatible && !item.domainConflict && ["approved", "exempt"].includes(status) ? "ready" : ""}`}
						>
							<h3>
								{item.state === "merged"
									? "ההצעה מוזגה בהצלחה"
									: selectingDismissals
										? "בחירה להסרה ממתינה בלשונית השינויים"
										: item.reviewDraft
											? "נדרשים ערכים חלופיים"
											: articleMergePending
												? "מיזוג קישורי המאמר ממתין להשלמה"
												: agentMergePending
													? "ממתין לסיום הטיפול של הסוכן"
													: articleMentionConflict
														? "נדרש תיקון של המופעים לפני הסקירה"
														: REVIEW_LABELS[status]}
							</h3>
							<p>
								{item.state === "merged"
									? "השינויים והיסטוריית המיזוג נשמרו במסד הנתונים."
									: articleMergePending
										? "ייתכן שחלק מהקישורים כבר נשמרו. אפשר להמשיך את אותו מיזוג, או לערוך את ההצעה לפי המצב הנוכחי ולסקור אותה מחדש."
										: agentMergePending
											? "המעבר שהתבקש מהסוכן עדיין פתוח. אפשר למזג לאחר סיומו או להסיר את השיוך לסוכן."
											: articlePr
												? "במיזוג ייבדק שהקישורים עדיין תואמים להשוואה. ההתקדמות נשמרת, ואם המיזוג נקטע אפשר להמשיך אותו בלי להחיל שוב קישורים שכבר נשמרו."
												: "במיזוג ייבדק שהנתונים עדיין תואמים להשוואה. כל השינויים יוחלו יחד, או שלא יוחל אף שינוי."}
							</p>
							{item.state === "open" &&
								actor?.isDoradsoft &&
								status !== "exempt" && (
									<label className="contribution-review-note">
										הערת סקירה (אופציונלית)
										<textarea
											className="contribution-input"
											rows={2}
											value={reviewNote}
											maxLength={10000}
											disabled={busy || articleMergePending}
											onChange={(event) => setReviewNote(event.target.value)}
										/>
									</label>
								)}
							{item.state === "open" && (
								<div className="contribution-form-actions">
									{actor?.isDoradsoft && status !== "exempt" && (
										<>
											<button
												className="contribution-button"
												disabled={
													busy || articleMergePending || selectingDismissals
												}
												type="button"
												onClick={() => void submitReview("request_changes")}
											>
												בקשת שינויים
											</button>
											<button
												className="contribution-button"
												disabled={
													busy ||
													articleMergePending ||
													selectingDismissals ||
													articleMentionConflict ||
													incompatible ||
													Boolean(item.reviewDraft) ||
													status === "approved"
												}
												type="button"
												onClick={() => void submitReview("approve")}
											>
												אישור השינויים
											</button>
										</>
									)}
									<button
										className="contribution-button primary"
										type="button"
										disabled={
											busy ||
											selectingDismissals ||
											agentMergePending ||
											incompatible ||
											Boolean(item.domainConflict) ||
											!["approved", "exempt"].includes(status)
										}
										onClick={() => void act("merge")}
									>
										{busy
											? "מעדכן..."
											: articleMergePending
												? "המשך מיזוג PR"
												: "מיזוג PR"}
									</button>
								</div>
							)}
						</section>
					)}
					{Boolean(item.apiMigrationHistory?.length) && (
						<details className="contribution-card contribution-card-body">
							<summary>היסטוריית בדיקות ושדרוגי API</summary>
							{item.apiMigrationHistory?.map((migration) => (
								<article key={migration.id}>
									<p dir="ltr">
										v{migration.from}
										{migration.from !== migration.to && <> → v{migration.to}</>}{" "}
										· {migration.status} · {date(migration.at)}
									</p>
									{migration.error && <p dir="ltr">{migration.error}</p>}
									<pre className="contribution-raw-sequence" dir="ltr">
										{migration.sequence}
									</pre>
								</article>
							))}
						</details>
					)}
					<AgentWorkStatus
						item={item}
						agents={agents}
						proposals={all}
						showProposals={linked.length === 0}
						showError={
							tab === "changes" ||
							!timeline.some(({ handoff }) => handoff?.failure)
						}
						detailSearch={{ ...detailSearch }}
					/>
				</div>
				<aside className="contribution-sidebar">
					<section>
						<h3>אחראי</h3>
						<AssignmentForm
							item={item}
							agents={agents}
							busy={busy || articleMergePending}
							act={act}
						/>
					</section>
					{item.kind === "pr" && (
						<section>
							<h3>סקירה נדרשת</h3>
							<p>
								<bdi>{CONTRIBUTION_UI.reviewer}</bdi>
							</p>
							<p className="contribution-muted">{REVIEW_LABELS[status]}</p>
							{item.provenance && (
								<p className="contribution-muted">
									נוצר על ידי {item.provenance.provider}:{" "}
									<bdi>{item.provenance.model}</bdi>
								</p>
							)}
						</section>
					)}
					{isAgentAssigned(item) && item.state === "open" && (
						<section>
							<h3>טיפול הסוכן</h3>
							<p className="contribution-muted">
								השיוך מפעיל עבודה אוטומטית. תגובות אנושיות חדשות ב-PR נשלחות
								לסוכן להמשך טיפול.
							</p>
							<button
								className="contribution-button"
								type="button"
								disabled={busy || agentPending || articleMergePending}
								onClick={() => void act("run_agent")}
							>
								הפעלה נוספת
							</button>
							<p>
								<Link className="contribution-link" to="/contribution-agents">
									ניהול סוכנים
								</Link>
							</p>
						</section>
					)}
					{item.kind === "issue" && item.state === "open" && (
						<section>
							<h3>פתרון הפנייה</h3>
							<Link
								to="/"
								search={{ id: "new", issueId: item.id, tab: "prs" }}
								className="contribution-button"
							>
								פתיחת PR ידנית
							</Link>
						</section>
					)}
					<LinkedIssueClosures
						title="פניות מקושרות"
						links={contributionIssueLinks(item)}
						relatedIssues={relatedIssues}
					/>
					{item.state !== "merged" && (
						<section>
							<button
								type="button"
								className="contribution-button"
								disabled={busy || articleMergePending}
								onClick={() =>
									void act(item.state === "open" ? "close" : "reopen")
								}
							>
								{item.state === "open" ? "סגירה ללא מיזוג" : "פתיחה מחדש"}
							</button>
						</section>
					)}
				</aside>
			</div>
		</>
	);
}

export function ContributionWorkspace({
	kind,
	detailIdOverride,
}: {
	kind: "issue" | "pr";
	detailIdOverride?: string;
}) {
	const search = useSearch({ strict: false }) as ContributionSearch;
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const [editingItem, setEditingItem] = useState<Contribution | null>(null);
	const [actionError, setActionError] = useState("");
	const path = "/";
	const scope = kind === "pr" ? search.issueId : undefined;
	const subject = kind === "pr" ? parseQueueSubject(search.subject) : undefined;
	const detailId =
		detailIdOverride ?? (search.id === "new" ? undefined : search.id);
	const editing = editingItem?.id === detailId ? editingItem : null;
	const detailOpen = Boolean(detailIdOverride || search.id);
	const queueSearch = (
		next: ContributionSearch = {},
	): ContributionHomeSearch => ({
		q: search.q,
		state: search.state,
		assignee: search.assignee,
		issueId: scope,
		...(subject ? { subject: subjectSearchValue(subject) } : {}),
		...next,
		tab: kind === "pr" ? "prs" : "issues",
	});
	const detailQueueSearch = (view?: "changes"): ContributionSearch => ({
		...contributionQueueSearch({
			...search,
			issueId: scope,
			subject: subject ? subjectSearchValue(subject) : undefined,
		}),
		...(view ? { view } : {}),
	});
	const navigateToDetail = (
		item: Pick<Contribution, "kind" | "number">,
		view?: "changes",
	) => {
		const params = { number: String(item.number) };
		const detailSearch = detailQueueSearch(view);
		return item.kind === "pr"
			? navigate({ to: "/pr/$number", params, search: detailSearch })
			: navigate({ to: "/issue/$number", params, search: detailSearch });
	};
	const detail = useQuery({
		queryKey: ["contribution", detailId],
		queryFn: () => getContribution({ data: detailId as string }),
		enabled: Boolean(detailId),
		staleTime: 0,
		refetchInterval: (query) =>
			query.state.data?.rebasePending ||
			(query.state.data?.state === "open" &&
				["queued", "running"].includes(
					query.state.data.generation?.status ?? "",
				))
				? 2000
				: false,
	});
	const item = detail.data;
	const filters: ContributionListRequest = detailId
		? { relatedTo: detailId }
		: {
				kind,
				state: search.state ?? "open",
				q: search.q,
				assignee: search.assignee as ContributionListRequest["assignee"],
				...(scope ? { relatedTo: scope } : {}),
				...(subject ? { subject } : {}),
			};
	const list = useInfiniteQuery({
		// The worker may finish on a different computer while the issue is open.
		// Its new proposal IDs change this key as soon as the detail poll sees them.
		queryKey: [
			"contributions",
			"list",
			filters,
			item?.kind === "issue" ? item.generation?.prIds : undefined,
		],
		enabled: !detailId || kind === "pr" || Boolean(item),
		queryFn: ({ pageParam }) =>
			getContributions({
				data: { ...filters, ...(pageParam ? { before: pageParam } : {}) },
			}),
		initialPageParam: null as number | null,
		getNextPageParam: (page) => page.nextCursor ?? undefined,
		staleTime: 0,
	});
	const session = useQuery({
		queryKey: ["contributions", "session"],
		queryFn: () => getContributionSession(),
		staleTime: 0,
	});
	const agents = useQuery({
		queryKey: ["contributions", "agents"],
		queryFn: () => getContributionAgents(),
	});
	const needsLinkedIssue = Boolean(scope) && !detailId;
	const issue = useQuery({
		queryKey: ["contribution", search.issueId],
		queryFn: () => getContribution({ data: search.issueId as string }),
		enabled: needsLinkedIssue,
	});
	const scopeIssue = issue.data?.kind === "issue" ? issue.data : undefined;
	const scopeCanCreate = !scope || scopeIssue?.state === "open";
	const catalogue = useQuery({
		queryKey: ["contributions", "catalogue"],
		queryFn: () => getContributionCatalogue(),
		enabled: search.id === "new" || Boolean(editing),
	});
	const catalogueAccess = useMemo(
		() =>
			catalogue.data
				? {
						...catalogue.data,
						searchReferences: (kind: string, q: string, cursor = 0) =>
							searchContributionCatalogueReferences({
								data: { kind, q, cursor, limit: 25 },
							}),
						loadReferences: (kind: string, ids: readonly (string | number)[]) =>
							loadContributionCatalogueReferences({
								data: { kind, ids: [...ids] },
							}),
						searchTargets: (kind: string, q: string, cursor = 0) =>
							searchContributionCatalogueTargets({
								data: { kind, q, cursor, limit: 25 },
							}),
						loadTargets: (kind: string, ids: readonly string[]) =>
							loadContributionCatalogueTargets({
								data: { kind, ids: [...ids] },
							}),
					}
				: undefined,
		[catalogue.data],
	);
	const refresh = async () => {
		await Promise.all([
			queryClient.invalidateQueries({ queryKey: ["contributions"] }),
			queryClient.invalidateQueries({ queryKey: ["contribution"] }),
		]);
	};
	const mutation = useMutation({
		mutationFn: async ({
			action,
			extra = {},
		}: {
			action: string;
			extra?: Record<string, unknown>;
		}) => {
			const item = detail.data;
			if (!item) throw new Error("Item not loaded");
			const data = { id: item.id, version: item.version, action, ...extra };
			return action === "merge"
				? mergeContributionItem({ data })
				: updateContributionItem({ data });
		},
		onSuccess: (updated) => {
			queryClient.setQueryData(["contribution", updated.id], updated);
			refresh();
		},
		onError: async () => {
			// A failed external merge can still have reserved a durable intent and
			// a newer version. Keep the mutation busy until its detail is reread.
			await queryClient.invalidateQueries({ queryKey: ["contribution"] });
			void queryClient.invalidateQueries({ queryKey: ["contributions"] });
		},
	});
	const act = async (
		action: string,
		extra?: Record<string, unknown>,
		reportError: (message: string) => void = setActionError,
	) => {
		setActionError("");
		try {
			await mutation.mutateAsync({ action, extra });
			return true;
		} catch (error) {
			reportError(error instanceof Error ? error.message : "העדכון נכשל");
			return false;
		}
	};
	const save = useMutation({
		mutationFn: async (data: ComposeContribution) =>
			editing
				? editContributionItem({
						data: { ...data, id: editing.id, version: editing.version },
					})
				: createContributionItem({ data }),
		onSuccess: async (item) => {
			setEditingItem(null);
			refresh();
			await navigateToDetail(item, search.view);
		},
	});
	const all = list.data?.pages.flatMap((page) => page.items) ?? [];
	const [selectedIds, setSelectedIds] = useState<string[]>([]);
	const [bulkAssignee, setBulkAssignee] = useState<Assignee>({
		kind: "unassigned",
	});
	type BulkFailure = { id: string; number: number; message: string };
	type BulkOperation = { action: "close" | "assign"; assignee?: Assignee };
	const [bulkOutcome, setBulkOutcome] = useState<
		(BulkOperation & {
			succeeded: number;
			failures: BulkFailure[];
		}) | null
	>(null);
	const [bulkCloseRequest, setBulkCloseRequest] = useState<{
		rows: Contribution[];
		opener: HTMLElement | null;
	} | null>(null);
	const filterScope = JSON.stringify([
		kind,
		search.q,
		search.state,
		search.assignee,
		search.subject,
		scope,
	]);
	const [selectionFilterScope, setSelectionFilterScope] =
		useState(filterScope);
	if (selectionFilterScope !== filterScope) {
		setSelectionFilterScope(filterScope);
		setSelectedIds([]);
		setBulkOutcome(null);
	}
	const openSelected = all.filter(
		(row) => selectedIds.includes(row.id) && row.state === "open",
	);
	const openShown = all.filter((row) => row.state === "open");
	const retryRows = all.filter(
		(row) =>
			row.state === "open" &&
			bulkOutcome?.failures.some((failure) => failure.id === row.id),
	);
	const bulk = useMutation({
		mutationFn: async ({
			action,
			assignee,
			rows,
		}: BulkOperation & { rows: Contribution[] }) => {
			const failures: BulkFailure[] = [];
			let succeeded = 0;
			for (const row of rows) {
				try {
					await updateContributionItem({
						data: {
							id: row.id,
							version: row.version,
							action,
							...(assignee ? { assignee } : {}),
						},
					});
					succeeded++;
				} catch (error) {
					failures.push({
						id: row.id,
						number: row.number,
						message:
							error instanceof Error ? error.message : "העדכון נכשל",
					});
				}
			}
			return { succeeded, failures, action, assignee };
		},
		onMutate: () => {
			setBulkOutcome(null);
		},
		onSuccess: async ({ succeeded, failures, action, assignee }) => {
			setBulkOutcome({ succeeded, failures, action, assignee });
			setSelectedIds(failures.map((failure) => failure.id));
			await refresh();
		},
	});
	const toggleSelected = (id: string, checked: boolean) =>
		setSelectedIds((current) =>
			checked ? [...new Set([...current, id])] : current.filter((x) => x !== id),
		);
	const filtered = all;
	const counts = list.data?.pages[0]?.counts ?? {
		issues: 0,
		prs: 0,
		open: 0,
		closed: 0,
		all: 0,
	};
	return (
		<div className="contributions">
			<div className="contribution-nav">
				<Link
					to="/"
					search={{ tab: "issues" }}
					aria-current={kind === "issue" ? "page" : undefined}
				>
					<WorkflowIcon /> Issues{" "}
					<span className="contribution-count">{counts.issues}</span>
				</Link>
				<Link
					to="/"
					search={{ tab: "prs" }}
					aria-current={kind === "pr" ? "page" : undefined}
				>
					<WorkflowIcon kind="pr" /> Pull requests{" "}
					<span className="contribution-count">{counts.prs}</span>
				</Link>
			</div>
			{(list.error ||
				detail.error ||
				catalogue.error ||
				(needsLinkedIssue && issue.error) ||
				session.error ||
				agents.error ||
				actionError) && (
				<div className="contribution-error" role="alert">
					{actionError ||
						(
							list.error ??
							detail.error ??
							catalogue.error ??
							(needsLinkedIssue ? issue.error : null) ??
							session.error ??
							agents.error
						)?.message}
					<button
						type="button"
						className="contribution-button"
						onClick={refresh}
					>
						ניסיון נוסף
					</button>
				</div>
			)}
			{detailOpen && (
				<Link
					className="contribution-link"
					to={path}
					search={queueSearch()}
					onClick={() => setEditingItem(null)}
				>
					<ArrowRight
						className="inline-block size-4 align-[-0.125em]"
						aria-hidden="true"
					/>{" "}
					חזרה לרשימה
				</Link>
			)}
			{search.id === "new" || editing ? (
				<>
					<div className="contribution-heading">
						<div>
							<h1>
								{editing
									? "עריכת הדיון"
									: kind === "issue"
										? "פנייה חדשה"
										: "הצעת שינוי חדשה"}
							</h1>
							<p>
								{kind === "issue"
									? "תיאור הבעיה, המקורות והאחראי לטיפול"
									: "שינוי מובנה עם ראיות, להשוואה ולסקירה לפני מיזוג"}
							</p>
						</div>
					</div>
					{needsLinkedIssue && issue.data && !scopeCanCreate ? (
						<p role="status">אפשר לפתוח PR מקושר רק לפנייה פתוחה.</p>
					) : catalogueAccess && (editing || scopeCanCreate) ? (
						<div className="contribution-card">
							<div className="contribution-card-body">
								<ContributionComposer
									key={
										editing ? editing.id : `new:${kind}:${search.issueId ?? ""}`
									}
									kind={kind}
									agents={agents.data ?? []}
									initial={editing ?? undefined}
									linkedIssue={scopeIssue}
									relatedIssues={all.filter(
										(related) => related.kind === "issue",
									)}
									catalogue={catalogueAccess}
									previewArticle={(id) =>
										getContributionArticleLinkPreview({ data: id })
									}
									findArticleMentionOccurrences={(
										articleId,
										quote,
										continuation,
									) =>
										getContributionArticleMentionOccurrences({
											data: { articleId, quote, ...continuation },
										})
									}
									searchArticles={(query) =>
										searchContributionArticles({ data: { q: query } })
									}
									discoverLinks={async (id) => {
										const result = await generateLinkProposals({
											data: {
												articleIds: [Number(id)],
												engine: "heuristic",
												force: false,
												dryRun: false,
											},
										});
										const failure = result.outcomes.find(
											(outcome) => outcome.outcome === "error",
										);
										if (failure)
											throw new Error(
												failure.error === "article not found"
													? "לא נמצא מאמר במספר הזה."
													: "איתור הקישורים למאמר נכשל. אפשר לנסות שוב.",
											);
										return result.prIds;
									}}
									openPr={async (id) => {
										setEditingItem(null);
										const resolved = await resolveContributionId({ data: id });
										if (resolved.kind !== "pr")
											throw new Error("Generated proposal not found");
										return navigate({
											to: "/pr/$number",
											params: { number: String(resolved.number) },
											search: {},
										});
									}}
									busy={save.isPending}
									onSubmit={async (value) => {
										await save.mutateAsync(value);
									}}
									onCancel={() => {
										setEditingItem(null);
										if (!editing)
											void navigate({ to: path, search: queueSearch() });
									}}
								/>
							</div>
						</div>
					) : !catalogue.error && !(needsLinkedIssue && issue.error) ? (
						<p role="status">טוען נתונים לטופס...</p>
					) : null}
				</>
			) : detailOpen ? (
				item ? (
					<Detail
						key={item.id}
						item={item}
						all={all}
						view={search.view}
						onView={(view) => {
							if (view !== search.view) void navigateToDetail(item, view);
						}}
						agents={agents.data ?? []}
						detailSearch={detailQueueSearch()}
						actor={session.data}
						busy={mutation.isPending}
						act={act}
						edit={() => setEditingItem(item)}
						refresh={refresh}
					/>
				) : (
					<p role="status">טוען דיון...</p>
				)
			) : (
				<>
					<div className="contribution-heading">
						<div>
							<h1>
								{scope
									? "הצעות השינוי של הפנייה"
									: kind === "issue"
										? "פניות"
										: "הצעות שינוי"}
							</h1>
							{scopeIssue && (
								<Link
									className="contribution-link"
									to="/issue/$number"
									params={{ number: String(scopeIssue.number) }}
								>
									<bdi>#{scopeIssue.number}</bdi> {scopeIssue.title}
								</Link>
							)}
							<p>
								{kind === "issue"
									? "מה צריך לחקור, לתקן או להוסיף"
									: "סקירה, ראיות ומיזוג של שינויים מובנים"}
							</p>
						</div>
						{scopeCanCreate && (
							<Link
								className="contribution-button primary"
								to={path}
								search={queueSearch({ id: "new" })}
							>
								{kind === "issue" ? "+ פנייה חדשה" : "+ PR חדש"}
							</Link>
						)}
					</div>
					<div className="contribution-filters">
						<input
							className="contribution-input"
							aria-label="חיפוש דיונים"
							placeholder="חיפוש לפי כותרת, מספר או אחראי..."
							value={search.q ?? ""}
							onChange={(event) =>
								void navigate({
									to: path,
									search: queueSearch({
										...search,
										q: event.target.value || undefined,
									}),
									replace: true,
								})
							}
						/>
						<select
							className="contribution-input"
							aria-label="סינון לפי אחראי"
							value={search.assignee ?? ""}
							onChange={(event) =>
								void navigate({
									to: path,
									search: queueSearch({
										...search,
										assignee: event.target.value || undefined,
									}),
								})
							}
						>
							<option value="">כל האחראים</option>
							<option value="unassigned">ללא שיוך</option>
							<option value="human">עורך אנושי</option>
							<option value="aws_llm">{CONTRIBUTION_UI.awsLlm}</option>
							<option value="local_llm">{CONTRIBUTION_UI.localLlm}</option>
						</select>
						{kind === "pr" && (
							<ContributionSubjectFilter
								value={subject}
								onChange={(next) =>
									void navigate({
										to: path,
										search: queueSearch({
											subject: next && subjectSearchValue(next),
										}),
									})
								}
							/>
						)}
					</div>
					<div className="contribution-list">
						<div className="contribution-list-head">
							{(
								[
									["open", "פתוחים"],
									["closed", "סגורים"],
									["all", "הכול"],
								] as const
							).map(([state, label]) => (
								<button
									type="button"
									key={state}
									aria-pressed={(search.state ?? "open") === state}
									onClick={() =>
										void navigate({
											to: path,
											search: queueSearch({ ...search, state }),
										})
									}
								>
									{label}{" "}
									<span className="contribution-count">{counts[state]}</span>
								</button>
							))}
						</div>
						{!detailOpen && all.length > 0 && (
							<section className="contribution-bulk" aria-label="פעולות מרובות">
								<label className="contribution-bulk-select">
									<input
										type="checkbox"
										aria-label="בחירת כל הדיונים הפתוחים המוצגים"
										checked={
											openShown.length > 0 &&
											openShown.every((row) => selectedIds.includes(row.id))
										}
										disabled={!openShown.length || bulk.isPending}
										onChange={(event) =>
											setSelectedIds(
												event.target.checked ? openShown.map((row) => row.id) : [],
											)
										}
									/>
									בחירת כל הפתוחים המוצגים
								</label>
								<span role="status">נבחרו {openSelected.length} דיונים פתוחים</span>
								<button
									type="button"
									className="contribution-button"
									disabled={!selectedIds.length || bulk.isPending}
									onClick={() => {
										setSelectedIds([]);
										setBulkOutcome(null);
									}}
								>
									ניקוי בחירה
								</button>
								<button
									type="button"
									className="contribution-button"
									disabled={!openSelected.length || bulk.isPending}
									onClick={(event) =>
										setBulkCloseRequest({
											rows: openSelected,
											opener: event.currentTarget,
										})
									}
								>
									{bulk.isPending ? "מעדכן..." : "סגירה מרובה"}
								</button>
								<div className="contribution-bulk-assign">
									<AssigneePicker
										agents={agents.data ?? []}
										value={bulkAssignee}
										onChange={setBulkAssignee}
										disabled={!openSelected.length || bulk.isPending}
									/>
									{(bulkAssignee.kind === "aws_llm" ||
										bulkAssignee.kind === "local_llm") && (
										<p className="contribution-muted">
											שיוך לסוכן מפעיל עבודה אוטומטית על כל דיון נבחר.
										</p>
									)}
									<button
										type="button"
										className="contribution-button"
										disabled={
											!openSelected.length ||
											bulk.isPending ||
											(bulkAssignee.kind === "human" && !bulkAssignee.name.trim())
										}
										onClick={() =>
											bulk.mutate({
												action: "assign",
												assignee: bulkAssignee,
												rows: openSelected,
											})
										}
									>
										שיוך מרובה
									</button>
								</div>
								{bulkOutcome && (
									<div className="contribution-bulk-results">
										<p role="status">
											{bulkOutcome.succeeded
												? `${bulkOutcome.succeeded} דיונים עודכנו בהצלחה.`
												: "לא עודכן אף דיון."}
										</p>
										{bulkOutcome.failures.length > 0 && (
											<>
												<ul>
													{bulkOutcome.failures.map((failure) => (
														<li key={failure.id}>
															נכשל: #{failure.number}: {failure.message}
														</li>
													))}
												</ul>
												<p className="contribution-muted">
													הרשימה רעוננה. נשארו מסומנות רק השורות שנכשלו, כדי
													לאפשר ניסיון חוזר עם הנתונים העדכניים.
												</p>
												<button
													type="button"
													className="contribution-button"
													disabled={!retryRows.length || bulk.isPending}
													onClick={() =>
														bulk.mutate({
															action: bulkOutcome.action,
															...(bulkOutcome.assignee
																? { assignee: bulkOutcome.assignee }
																: {}),
															rows: retryRows,
														})
													}
												>
													ניסיון חוזר לשורות שנכשלו
												</button>
											</>
										)}
									</div>
								)}
							</section>
						)}
						{list.isPending ? (
							<div className="contribution-empty" role="status">
								טוען דיונים...
							</div>
						) : filtered.length === 0 ? (
							<div className="contribution-empty">
								<WorkflowIcon kind={kind} />
								<h2>
									{search.q || search.assignee || subject
										? "לא נמצאו דיונים מתאימים"
										: kind === "issue"
											? "מקום לשאלות ולרעיונות הבאים"
											: "השינוי הבא מתחיל כאן"}
								</h2>
								<p>
									{kind === "issue"
										? "פתחו פנייה עם הקשר ומקורות, ושייכו אותה לעורך או למודל."
										: "הצעות עם מקורות והשוואה ברורה נבדקות כאן לפני החלה."}
								</p>
							</div>
						) : (
							filtered.map((row) => (
								<article
									className={`contribution-row ${migrationBlocked(row) ? "incompatible" : ""}`}
									key={row.id}
								>
									<input
										type="checkbox"
										className="contribution-row-select"
										aria-label={`בחירת דיון #${row.number}`}
										checked={selectedIds.includes(row.id)}
										disabled={row.state !== "open" || bulk.isPending}
										onChange={(event) =>
											toggleSelected(row.id, event.target.checked)
										}
									/>
									<WorkflowIcon
										kind={kind}
										state={migrationBlocked(row) ? "incompatible" : row.state}
									/>
									<div className="contribution-row-content">
										<ContributionNumberedLink
											className="contribution-row-title"
											item={row}
											search={detailQueueSearch(
												scope ? "changes" : undefined,
											)}
										>
											{row.title}
										</ContributionNumberedLink>
										<div className="contribution-row-meta">
											<span>#{row.number}</span>
											<span>
												נפתח על ידי <bdi>{row.author.name}</bdi>
											</span>
											<time dateTime={row.createdAt}>
												{date(row.createdAt)}
											</time>
											{migrationBlocked(row) ? (
												<span>{blockedSequenceLabel(row)}</span>
											) : (
												<ContributionChangeMetadata
													changes={row.changes}
													merged={row.state === "merged"}
													compact
												/>
											)}
											{row.kind === "pr" && (
												<span>{REVIEW_LABELS[reviewStatus(row)]}</span>
											)}
										</div>
									</div>
									<span className="contribution-muted">
										{assigneeLabel(row.assignee)}
									</span>
								</article>
							))
						)}
					</div>
				</>
			)}
			{list.hasNextPage && !detailOpen && !editing && (
				<button
					type="button"
					className="contribution-button"
					disabled={list.isFetchingNextPage}
					onClick={() => void list.fetchNextPage()}
				>
					{list.isFetchingNextPage
						? "טוען דיונים נוספים..."
						: "טעינת דיונים נוספים"}
				</button>
			)}
			{bulkCloseRequest && (
				<ConfirmDialog
					open
					title="אישור סגירה מרובה"
					message={
						kind === "pr"
							? `הפעולה תסגור ${bulkCloseRequest.rows.length} הצעות ללא מיזוג. השינויים לא יוחלו בנתונים, ואפשר יהיה לפתוח אותן מחדש.`
							: `הפעולה תסגור ${bulkCloseRequest.rows.length} פניות. אפשר יהיה לפתוח אותן מחדש.`
					}
					confirmLabel={`סגירת ${bulkCloseRequest.rows.length} דיונים`}
					opener={bulkCloseRequest.opener}
					onCancel={() => setBulkCloseRequest(null)}
					onConfirm={() => {
						const request = bulkCloseRequest;
						setBulkCloseRequest(null);
						bulk.mutate({ action: "close", rows: request.rows });
					}}
				/>
			)}
		</div>
	);
}

import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { searchEntriesForLink } from "~/components/editor/entryLinkSearch";
import type { ContributionAgentSummary } from "~/lib/tanahpedia/contribution-agents";
import type {
	ArticleMentionChange,
	ArticleMentionChangeInput,
} from "~/lib/tanahpedia/contribution-article-mentions";
import type { PlaceProfileChange } from "~/lib/tanahpedia/contribution-place-profile";
import {
	CONTRIBUTION_RECORDS,
	isContributionRecordKind,
} from "~/lib/tanahpedia/contribution-records";
import { matchesReplacement } from "~/lib/tanahpedia/contribution-review-properties";
import type { ChangeState } from "~/lib/tanahpedia/contributions";
import {
	type Assignee,
	CHANGE_LABELS,
	type ChangeInput,
	CONTRIBUTION_UI,
	type Contribution,
	type ContributionDetail,
	type ContributionIssueLink,
	type Evidence,
	FIELD_LABELS,
	type IssueScope,
	validateChange,
	validateChanges,
	validateIssueScope,
} from "~/lib/tanahpedia/contributions";
import { ENTITY_TYPE_LABELS } from "~/lib/tanahpedia/labels";
import { ADMIN_CREATABLE_ENTITY_TYPES } from "~/lib/tanahpedia/schema-registry";
import {
	FAMILY_PARENT_CHILD_RELATIONSHIP_TYPES,
	FAMILY_PARENT_ROLES,
	FAMILY_UNION_END_REASONS,
	FAMILY_UNION_TYPES,
} from "~/server/tanahpedia/family-api-spec";
import {
	ContributionArticleLinkFields,
	type DiscoverContributionArticleLinks,
	type PreviewContributionArticle,
	type SearchContributionArticles,
} from "./ContributionArticleLinks";
import {
	ContributionArticleMentionFields,
	type FindArticleMentionOccurrences,
} from "./ContributionArticleMentions";
import {
	CatalogueReferenceSelect,
	CatalogueTargetSelect,
	type LoadCatalogueReferences,
	type LoadCatalogueTargets,
	type SearchCatalogueReferences,
	type SearchCatalogueTargets,
} from "./ContributionCataloguePicker";
import { contributionReviewFieldLabel } from "./ContributionDiff";
import { ContributionIssueScopeFields } from "./ContributionIssueScope";
import {
	ContributionPlaceProfileFields,
	type PlaceProfileDraft,
	placeProfileDraft,
	placeProfileDraftValue,
	placeProfilePropertyLabel,
} from "./ContributionPlaceProfile";
import {
	ContributionRecordFields,
	draftField,
	HebrewDateField,
	recordFieldValue,
} from "./ContributionRecordFields";

export interface ContributionCatalogue {
	references?: Record<string, { id: string | number; name: string }[]>;
	people: { id: string; name: string }[];
	places: { id: string; name: string; hasEntry?: number }[];
	entities: { id: string; name: string; entityType: string }[];
	targets: {
		kind: string;
		id: string;
		label: string;
		after: ChangeState;
	}[];
	searchReferences?: SearchCatalogueReferences;
	loadReferences?: LoadCatalogueReferences;
	searchTargets?: SearchCatalogueTargets;
	loadTargets?: LoadCatalogueTargets;
}

export function AssigneePicker({
	value,
	onChange,
	disabled = false,
	agents = [],
}: {
	value: Assignee;
	onChange: (assignee: Assignee) => void;
	disabled?: boolean;
	agents?: ContributionAgentSummary[];
}) {
	return (
		<div className="contribution-source-fields">
			<label>
				אחראי
				<select
					className="contribution-input"
					aria-label="אחראי"
					value={value.kind}
					disabled={disabled}
					onChange={(event) => {
						const kind = event.target.value as Assignee["kind"];
						onChange(kind === "human" ? { kind, id: "", name: "" } : { kind });
					}}
				>
					<option value="unassigned">ללא שיוך</option>
					<option value="human">עורך אנושי</option>
					<option value="aws_llm">{CONTRIBUTION_UI.awsLlm}</option>
					<option value="local_llm">{CONTRIBUTION_UI.localLlm}</option>
				</select>
			</label>
			{value.kind === "human" && (
				<label>
					שם משתמש
					<input
						className="contribution-input"
						aria-label="שם משתמש אחראי"
						value={value.name}
						required
						maxLength={120}
						disabled={disabled}
						onChange={(event) =>
							onChange({
								kind: "human",
								id: event.target.value,
								name: event.target.value,
							})
						}
						placeholder="לדוגמה doradsoft"
					/>
				</label>
			)}
			{(value.kind === "local_llm" || value.kind === "aws_llm") && (
				<label>
					סוכן מטפל
					<select
						className="contribution-input"
						aria-label="סוכן מטפל"
						value={value.agentId ?? ""}
						disabled={disabled}
						onChange={(event) =>
							onChange({
								kind: value.kind,
								...(event.target.value ? { agentId: event.target.value } : {}),
							})
						}
					>
						<option value="">סוכן ברירת המחדל</option>
						{agents
							.filter((agent) => agent.provider === value.kind)
							.map((agent) => (
								<option
									key={agent.id}
									value={agent.id}
									disabled={!agent.enabled}
								>
									{agent.name}
									{agent.enabled ? "" : " (מושבת)"}
								</option>
							))}
					</select>
				</label>
			)}
		</div>
	);
}

type DraftChange = {
	key: string;
	kind: ChangeInput["kind"];
	targetId: string;
	deleting: boolean;
	fields: Record<string, string>;
	/** False only for a legacy place draft whose omitted polygon must stay omitted. */
	polygonTouched?: boolean;
	placeProfile?: PlaceProfileDraft;
	articleMentions?: ArticleMentionChangeInput["after"];
	articleMentionLabels?: Record<string, string>;
};
const NUMBERS = new Set([
	"latitude",
	"longitude",
	"birthOrder",
	"unionOrder",
	"startDate",
	"endDate",
]);
const DEFAULTS: Record<ChangeInput["kind"], Record<string, string>> = {
	article_links: { commands: "[]" },
	article_mentions: {},
	place_profile: {},
	...(Object.fromEntries(
		Object.entries(CONTRIBUTION_RECORDS).map(([kind, spec]) => [
			kind,
			Object.fromEntries(
				Object.entries(spec.fields).map(([key, f]) => [
					key,
					f.type === "boolean"
						? "true"
						: f.type === "enum"
							? (f.options?.[0] ?? "")
							: "",
				]),
			),
		]),
	) as Record<keyof typeof CONTRIBUTION_RECORDS, Record<string, string>>),
	alias_mapping: { name: "", targets: "[]" },
	source_reference: {
		targetKind: "entity",
		targetId: "",
		sourceType: "tanah",
		perekId: "",
		pasukNumber: "",
		perushId: "",
		sourceText: "",
	},
	parent_child: {
		parentId: "",
		childId: "",
		relationshipType: "BIOLOGICAL",
		parentRole: "FATHER",
		sourceCitation: "",
		birthOrder: "",
		altGroupId: "",
	},
	union: {
		person1Id: "",
		person2Id: "",
		unionType: "MARRIAGE",
		unionOrder: "",
		startDate: "",
		endDate: "",
		endReason: "",
		sourceCitation: "",
		personSourceCitation: "",
		altGroupId: "",
	},
	place: {
		placeId: "",
		modernName: "",
		latitude: "",
		longitude: "",
		polygon: "",
		altGroupId: "",
	},
	metadata: { displayName: "" },
	entry: { title: "", uniqueName: "", entityType: "PERSON", displayName: "" },
};
const OPTIONS: Record<string, readonly string[]> = {
	parentRole: FAMILY_PARENT_ROLES,
	endReason: ["", ...FAMILY_UNION_END_REASONS],
	entityType: ADMIN_CREATABLE_ENTITY_TYPES,
};
const OPTION_LABELS: Record<string, string> = {
	BIOLOGICAL: "ביולוגי",
	ADOPTIVE: "אימוץ",
	STEP: "חורג",
	FOSTER: "אומנה",
	FATHER: "אב",
	MOTHER: "אם",
	MARRIAGE: "נישואין",
	PILEGESH: "פילגש",
	FORBIDDEN_WITH_GENTILE: "קשר עם נכרי",
	BANNED_INCEST: "עריות",
	BETROTHAL: "אירוסין",
	DEATH: "פטירה",
	DIVORCE: "גירושין",
	...ENTITY_TYPE_LABELS,
};

function newChange(kind: ChangeInput["kind"] = "parent_child"): DraftChange {
	return {
		key: crypto.randomUUID(),
		kind,
		targetId: "",
		deleting: false,
		fields: { ...DEFAULTS[kind] },
		...(kind === "place_profile" ? { placeProfile: placeProfileDraft() } : {}),
		...(kind === "article_mentions"
			? { articleMentions: { contentHash: "", links: [] } }
			: {}),
	};
}

const singleOperationKinds = new Set([
	"article_links",
	"article_mentions",
	"place_profile",
]);

function draftAfter(change: DraftChange) {
	if (change.deleting) return null;
	if (change.articleMentions) return change.articleMentions;
	if (change.kind === "article_links")
		return { commands: JSON.parse(change.fields.commands) };
	if (change.placeProfile) return placeProfileDraftValue(change.placeProfile);
	const structuredFields =
		isContributionRecordKind(change.kind) ||
		change.kind === "alias_mapping" ||
		change.kind === "source_reference";
	return Object.fromEntries(
		Object.entries(change.fields)
			.filter(
				([key]) =>
					!(
						change.kind === "place" &&
						key === "polygon" &&
						change.polygonTouched === false
					),
			)
			.map(([key, value]) => [
				key,
				structuredFields || (change.kind === "place" && key === "polygon")
					? recordFieldValue(change.kind, key, value)
					: NUMBERS.has(key)
						? value === ""
							? null
							: Number(value)
						: value,
			]),
	);
}

function prepareVisualRepair(change: Contribution["changes"][number]) {
	const input = validateChange({
		kind: change.kind,
		targetId: change.targetId,
		after: change.after,
	});
	const labels =
		change.labels &&
		typeof change.labels === "object" &&
		!Array.isArray(change.labels)
			? Object.fromEntries(
					Object.entries(change.labels).filter(
						([, value]) => typeof value === "string",
					),
				)
			: {};
	return {
		...change,
		before: null,
		after: input.after,
		labels,
	};
}

function fromReviewed(change: Contribution["changes"][number]): DraftChange {
	if (change.kind === "article_mentions") {
		return {
			...newChange(change.kind),
			targetId: change.targetId,
			articleMentions: change.after as ArticleMentionChange,
			articleMentionLabels: change.labels,
		};
	}
	if (change.kind === "place_profile") {
		return {
			key: crypto.randomUUID(),
			kind: change.kind,
			targetId: change.targetId,
			deleting: false,
			fields: {},
			placeProfile: placeProfileDraft(
				change.after as PlaceProfileChange,
				change.labels,
			),
		};
	}
	const fields = Object.fromEntries(
		Object.entries(change.after ?? change.before ?? {}).map(([key, value]) => [
			key,
			draftField(value),
		]),
	);
	const legacyOmittedPolygon =
		change.kind === "place" &&
		change.after !== null &&
		change.after !== undefined &&
		!Object.hasOwn(change.after, "polygon");
	if (legacyOmittedPolygon) fields.polygon = draftField(change.before?.polygon);
	return {
		key: crypto.randomUUID(),
		kind: change.kind,
		targetId: change.targetId,
		deleting: change.after === null,
		fields,
		...(legacyOmittedPolygon ? { polygonTouched: false } : {}),
	};
}

function ChangeFields({
	value,
	onChange,
	catalogue,
	previewArticle,
	findArticleMentionOccurrences,
	searchArticles,
	discoverLinks,
	openPr,
	allowSingleChange,
	domainConflict,
	replacementProperties,
	replacementNoticeId,
}: {
	value: DraftChange;
	onChange: (value: DraftChange) => void;
	catalogue: ContributionCatalogue;
	previewArticle?: PreviewContributionArticle;
	findArticleMentionOccurrences?: FindArticleMentionOccurrences;
	searchArticles?: SearchContributionArticles;
	discoverLinks?: DiscoverContributionArticleLinks;
	openPr?: (id: string) => unknown;
	allowSingleChange: boolean;
	domainConflict?: string;
	replacementProperties: ReadonlySet<string>;
	replacementNoticeId?: string;
}) {
	const targets = catalogue.targets.filter(
		(target) => target.kind === value.kind,
	);
	const structured =
		isContributionRecordKind(value.kind) ||
		value.kind === "alias_mapping" ||
		value.kind === "source_reference";
	const updateOnly =
		isContributionRecordKind(value.kind) &&
		CONTRIBUTION_RECORDS[value.kind].updateOnly;
	const family = value.kind === "parent_child" || value.kind === "union";
	return (
		<div className="contribution-change-fields">
			<label>
				סוג שינוי
				<select
					className="contribution-input"
					value={family ? "family" : value.kind}
					onChange={(event) =>
						onChange(
							newChange(
								event.target.value === "family"
									? "parent_child"
									: (event.target.value as ChangeInput["kind"]),
							),
						)
					}
				>
					<option value="family">קשר משפחתי</option>
					{Object.entries(CHANGE_LABELS)
						.filter(
							([key]) =>
								key !== "parent_child" &&
								key !== "union" &&
								!isContributionRecordKind(key),
						)
						.map(([key, label]) => (
							<option
								key={key}
								value={key}
								disabled={singleOperationKinds.has(key) && !allowSingleChange}
							>
								{label}
							</option>
						))}
					{[
						...new Set(
							Object.values(CONTRIBUTION_RECORDS).map((spec) => spec.category),
						),
					].map((category) => (
						<optgroup key={category} label={category}>
							{Object.entries(CONTRIBUTION_RECORDS)
								.filter(([, spec]) => spec.category === category)
								.map(([key, spec]) => (
									<option key={key} value={key}>
										{spec.label}
									</option>
								))}
						</optgroup>
					))}
				</select>
			</label>
			{family && (
				<label>
					סוג קשר משפחתי
					<select
						className="contribution-input"
						disabled={value.deleting}
						value={`${value.kind}:${value.fields[value.kind === "parent_child" ? "relationshipType" : "unionType"]}`}
						onChange={(event) => {
							const [kind, type] = event.target.value.split(":") as [
								"parent_child" | "union",
								string,
							];
							const next = kind === value.kind ? value : newChange(kind);
							onChange({
								...next,
								fields: {
									...next.fields,
									[kind === "parent_child" ? "relationshipType" : "unionType"]:
										type,
								},
							});
						}}
					>
						<optgroup label="הורות">
							{FAMILY_PARENT_CHILD_RELATIONSHIP_TYPES.map((type) => (
								<option key={type} value={`parent_child:${type}`}>
									{OPTION_LABELS[type]}
								</option>
							))}
						</optgroup>
						<optgroup label="קשרי זוגיות">
							{FAMILY_UNION_TYPES.map((type) => (
								<option key={type} value={`union:${type}`}>
									{OPTION_LABELS[type]}
								</option>
							))}
						</optgroup>
					</select>
				</label>
			)}
			{value.kind === "article_links" && (
				<ContributionArticleLinkFields
					targetId={value.targetId}
					commands={value.fields.commands}
					references={catalogue.references}
					previewArticle={previewArticle}
					searchArticles={searchArticles}
					discoverLinks={discoverLinks}
					openPr={openPr}
					onTargetChange={(targetId) => onChange({ ...value, targetId })}
					onCommandsChange={(commands) =>
						onChange({ ...value, fields: { commands } })
					}
				/>
			)}
			{value.kind === "article_mentions" && value.articleMentions && (
				<ContributionArticleMentionFields
					articleId={value.targetId}
					draft={value.articleMentions}
					labels={value.articleMentionLabels}
					conflict={domainConflict}
					findOccurrences={findArticleMentionOccurrences}
					searchArticles={searchArticles}
					searchEntries={searchEntriesForLink}
					onChange={(articleMentions, targetId) =>
						onChange({
							...value,
							articleMentions,
							targetId,
							articleMentionLabels:
								targetId === value.targetId
									? value.articleMentionLabels
									: undefined,
						})
					}
				/>
			)}
			{value.kind === "place_profile" && value.placeProfile && (
				<ContributionPlaceProfileFields
					value={value.placeProfile}
					targetId={value.targetId}
					places={catalogue.places}
					replacementProperties={replacementProperties}
					replacementNoticeId={replacementNoticeId}
					searchReferences={catalogue.searchReferences}
					loadReferences={catalogue.loadReferences}
					onChange={(placeProfile, targetId) =>
						onChange({ ...value, placeProfile, targetId })
					}
				/>
			)}
			{![
				"metadata",
				"entry",
				"article_links",
				"article_mentions",
				"place_profile",
			].includes(value.kind) && (
				<>
					<div>
						<span>{structured ? "רשומה קיימת" : "קשר או זיהוי קיים"}</span>
						<CatalogueTargetSelect
							label={structured ? "רשומה קיימת" : "קשר או זיהוי קיים"}
							kind={value.kind}
							value={value.targetId}
							emptyLabel={
								updateOnly
									? "בחירת רשומה"
									: structured
										? "יצירת רשומה חדשה"
										: "יצירת קשר או זיהוי חדש"
							}
							staticTargets={targets}
							searchTargets={catalogue.searchTargets}
							loadTargets={catalogue.loadTargets}
							onSelect={(target) =>
								onChange(
									target?.after
										? {
												...value,
												targetId: target.id,
												polygonTouched: undefined,
												fields: Object.fromEntries(
													Object.entries(target.after).map(([key, item]) => [
														key,
														draftField(item),
													]),
												),
											}
										: { ...newChange(value.kind), key: value.key },
								)
							}
						/>
					</div>
					{value.targetId && !updateOnly && (
						<label>
							<span>
								<input
									type="checkbox"
									checked={value.deleting}
									onChange={(event) =>
										onChange({ ...value, deleting: event.target.checked })
									}
								/>{" "}
								מחיקת הקשר או הזיהוי
							</span>
						</label>
					)}
				</>
			)}
			{value.kind === "metadata" && (
				<div>
					<span>יישות</span>
					<CatalogueReferenceSelect
						label="יישות"
						kind="entity"
						value={value.targetId}
						required
						staticChoices={catalogue.entities}
						searchReferences={catalogue.searchReferences}
						loadReferences={catalogue.loadReferences}
						formatChoice={(entity) =>
							`${entity.name} (${ENTITY_TYPE_LABELS[entity.entityType as keyof typeof ENTITY_TYPE_LABELS] ?? entity.entityType ?? ""})`
						}
						onChange={(targetId) => onChange({ ...value, targetId })}
					/>
				</div>
			)}
			{!value.deleting && structured && (
				<ContributionRecordFields
					kind={value.kind}
					fields={value.fields}
					onChange={(fields) => onChange({ ...value, fields })}
					catalogue={catalogue}
				/>
			)}
			{!value.deleting &&
				!structured &&
				value.kind !== "article_links" &&
				value.kind !== "article_mentions" &&
				value.kind !== "place_profile" && (
					<div className="contribution-form-grid">
						{Object.entries(value.fields)
							.filter(
								([field]) =>
									field !== "relationshipType" && field !== "unionType",
							)
							.map(([field, current]) => {
								const choices = [
									"parentId",
									"childId",
									"person1Id",
									"person2Id",
								].includes(field)
									? catalogue.people
									: field === "placeId"
										? catalogue.places
										: null;
								const label = FIELD_LABELS[field] ?? field;
								const update = (next: string) =>
									onChange({
										...value,
										fields: { ...value.fields, [field]: next },
										...(field === "polygon" ? { polygonTouched: true } : {}),
									});
								const polygonControl =
									field === "polygon" ? (
										<textarea
											id={`${value.key}-${field}`}
											className="contribution-input font-mono text-xs"
											dir="ltr"
											rows={4}
											value={current}
											placeholder='{"type":"Polygon","coordinates":[[[35.2,31.7],[35.3,31.7],[35.3,31.8],[35.2,31.8],[35.2,31.7]]]}'
											onChange={(event) => update(event.target.value)}
										/>
									) : (
										<input
											id={`${value.key}-${field}`}
											className="contribution-input"
											value={current}
											type={NUMBERS.has(field) ? "number" : "text"}
											step={
												["latitude", "longitude"].includes(field) ? "any" : "1"
											}
											maxLength={
												field === "sourceCitation" ||
												field === "personSourceCitation"
													? 400
													: 255
											}
											required={["displayName", "title", "uniqueName"].includes(
												field,
											)}
											onChange={(event) => update(event.target.value)}
										/>
									);
								if (field === "startDate" || field === "endDate")
									return (
										<HebrewDateField
											key={field}
											label={FIELD_LABELS[field]}
											value={current}
											onChange={update}
										/>
									);
								return (
									<label key={field} htmlFor={`${value.key}-${field}`}>
										{label}
										{choices ? (
											<CatalogueReferenceSelect
												label={label}
												kind={field === "placeId" ? "place" : "person"}
												value={current}
												required
												staticChoices={choices}
												searchReferences={catalogue.searchReferences}
												loadReferences={catalogue.loadReferences}
												onChange={update}
											/>
										) : OPTIONS[field] ? (
											<select
												id={`${value.key}-${field}`}
												className="contribution-input"
												value={current}
												onChange={(event) => update(event.target.value)}
											>
												{OPTIONS[field].map((option) => (
													<option key={option} value={option}>
														{OPTION_LABELS[option] ?? (option || "ללא")}
													</option>
												))}
											</select>
										) : (
											polygonControl
										)}
									</label>
								);
							})}
					</div>
				)}
			{value.kind === "entry" && (
				<p className="contribution-muted">
					הערך ייווצר ללא טקסט חופשי, עם יישות מקושרת לפי הסוג שנבחר.
				</p>
			)}
		</div>
	);
}

export interface ComposeContribution {
	kind: "issue" | "pr";
	title: string;
	description: string;
	assignee: Assignee;
	evidence: Evidence[];
	changes: ChangeInput[];
	issueId: string | null;
	closeIssue: boolean;
	issueLinks?: ContributionIssueLink[];
	scope?: IssueScope | null;
}

export function ContributionComposer({
	kind,
	initial,
	linkedIssue,
	relatedIssues,
	catalogue,
	busy,
	onSubmit,
	onCancel,
	agents,
	previewArticle,
	findArticleMentionOccurrences,
	searchArticles,
	discoverLinks,
	openPr,
}: {
	kind: "issue" | "pr";
	initial?: ContributionDetail;
	linkedIssue?: Contribution;
	relatedIssues?: readonly Pick<Contribution, "id" | "number" | "title">[];
	catalogue: ContributionCatalogue;
	busy: boolean;
	onSubmit: (value: ComposeContribution) => Promise<void>;
	onCancel: () => void;
	agents?: ContributionAgentSummary[];
	previewArticle?: PreviewContributionArticle;
	findArticleMentionOccurrences?: FindArticleMentionOccurrences;
	searchArticles?: SearchContributionArticles;
	discoverLinks?: DiscoverContributionArticleLinks;
	openPr?: (id: string) => unknown;
}) {
	const formId = useId();
	const [title, setTitle] = useState(
		initial?.title ?? linkedIssue?.title ?? "",
	);
	const [description, setDescription] = useState(initial?.description ?? "");
	const [scope, setScope] = useState<IssueScope | undefined>(
		kind === "issue" ? initial?.scope : undefined,
	);
	const [assignee, setAssignee] = useState<Assignee>(
		initial?.assignee ?? { kind: "unassigned" },
	);
	const [evidence, setEvidence] = useState<(Evidence & { key: string })[]>(() =>
		(initial?.evidence ?? linkedIssue?.evidence ?? []).map((source) => ({
			...source,
			key: crypto.randomUUID(),
		})),
	);
	const [changes, setChanges] = useState<DraftChange[]>(
		() =>
			(initial?.reviewDraft?.changes ?? initial?.changes)?.map((change) =>
				fromReviewed(
					initial?.canEditMigrationSequence
						? prepareVisualRepair(change)
						: change,
				),
			) ?? [
				linkedIssue?.scope?.kind === "article_mentions"
					? {
							...newChange("article_mentions"),
							targetId: linkedIssue.scope.targetId ?? "",
						}
					: newChange(
							linkedIssue?.scope?.kind === "place_profile"
								? "place_profile"
								: undefined,
						),
			],
	);
	const [closeIssueChoice, setCloseIssueChoice] = useState(initial?.closeIssue);
	const [issueLinks, setIssueLinks] = useState(
		() => (kind === "pr" ? initial?.issueLinks : undefined) ?? [],
	);
	const closeIssue =
		closeIssueChoice ??
		(linkedIssue?.scope?.kind !== "place_profile" &&
			!changes.some((change) => change.kind === "place_profile"));
	const [error, setError] = useState("");
	return (
		<form
			className="contribution-form"
			aria-label={kind === "issue" ? "טופס פנייה" : "טופס הצעת שינוי"}
			onSubmit={async (event) => {
				event.preventDefault();
				setError("");
				try {
					const preserveMigratedEmptySequence =
						initial?.kind === "pr" &&
						initial.apiMigration?.status === "succeeded" &&
						initial.changes.length === 0 &&
						changes.length === 0;
					const inputs =
						kind === "pr" && !preserveMigratedEmptySequence
							? validateChanges(
									changes.map((change) => ({
										kind: change.kind,
										targetId: change.targetId || undefined,
										after: draftAfter(change),
									})),
								)
							: [];
					await onSubmit({
						kind,
						title,
						description,
						assignee,
						evidence: evidence.map(({ key: _key, ...source }) => source),
						changes: inputs,
						issueId: initial?.issueId ?? linkedIssue?.id ?? null,
						closeIssue,
						...(issueLinks.length ? { issueLinks } : {}),
						...(kind === "issue"
							? scope
								? { scope: validateIssueScope(scope) }
								: initial?.scope
									? { scope: null }
									: {}
							: {}),
					});
				} catch (failure) {
					setError(failure instanceof Error ? failure.message : "השמירה נכשלה");
				}
			}}
		>
			{error && (
				<div className="contribution-error" role="alert">
					{error}
				</div>
			)}
			<label htmlFor={`${formId}-title`}>
				כותרת
				<input
					id={`${formId}-title`}
					className="contribution-input"
					value={title}
					onChange={(event) => setTitle(event.target.value)}
					required
					maxLength={255}
					placeholder="תיאור קצר וממוקד"
				/>
			</label>
			<label htmlFor={`${formId}-description`}>
				תיאור
				<textarea
					id={`${formId}-description`}
					className="contribution-input"
					rows={6}
					value={description}
					onChange={(event) => setDescription(event.target.value)}
					required
					maxLength={20000}
					placeholder={
						kind === "issue"
							? "מה חסר או דורש תיקון? מה ידוע ומה עדיין לא ברור?"
							: "מה משתנה, מדוע, וכיצד המקורות תומכים בשינוי?"
					}
				/>
			</label>
			{kind === "issue" && (
				<ContributionIssueScopeFields
					value={scope}
					onChange={setScope}
					catalogue={catalogue}
					disabled={busy}
				/>
			)}
			<AssigneePicker
				value={assignee}
				onChange={setAssignee}
				disabled={busy}
				agents={agents}
			/>
			{(assignee.kind === "local_llm" || assignee.kind === "aws_llm") && (
				<p className="contribution-muted" role="note">
					שמירת השיוך מפעילה את הסוכן. הוא יקרא את{" "}
					{kind === "pr" ? "ההצעה, השינויים והדיון" : "הפנייה, המקורות והדיון"}{" "}
					ויכין שינויים לסקירה.
				</p>
			)}
			<fieldset className="contribution-fieldset">
				<legend>ראיות ומקורות</legend>
				<div className="contribution-source-fields">
					{evidence.map((source, index) => (
						<fieldset key={source.key} className="contribution-fieldset">
							<legend>מקור {index + 1}</legend>
							<div className="contribution-source-fields">
								{(
									[
										["citation", "הפניה למקור"],
										["url", "קישור למקור (אופציונלי)"],
										["quote", "ציטוט רלוונטי"],
										["note", "מה המקור מוכיח?"],
									] as const
								).map(([key, label]) => (
									<label key={key} htmlFor={`${source.key}-${key}`}>
										{label}
										{key === "quote" || key === "note" ? (
											<textarea
												id={`${source.key}-${key}`}
												className="contribution-input"
												value={source[key] ?? ""}
												onChange={(event) =>
													setEvidence(
														evidence.map((item) =>
															item.key === source.key
																? {
																		...item,
																		[key]: event.target.value,
																		...(key === "quote"
																			? { articleSource: undefined }
																			: {}),
																	}
																: item,
														),
													)
												}
											/>
										) : (
											<input
												id={`${source.key}-${key}`}
												className="contribution-input"
												type={key === "url" ? "url" : "text"}
												required={key === "citation"}
												value={source[key] ?? ""}
												onChange={(event) =>
													setEvidence(
														evidence.map((item) =>
															item.key === source.key
																? { ...item, [key]: event.target.value }
																: item,
														),
													)
												}
											/>
										)}
									</label>
								))}
								<button
									className="contribution-button danger"
									type="button"
									onClick={() =>
										setEvidence(
											evidence.filter((item) => item.key !== source.key),
										)
									}
								>
									הסרת מקור {index + 1}
								</button>
							</div>
						</fieldset>
					))}
					<button
						className="contribution-button"
						type="button"
						disabled={evidence.length >= 30}
						onClick={() =>
							setEvidence([
								...evidence,
								{
									key: crypto.randomUUID(),
									citation: "",
									quote: "",
									note: "",
									url: null,
								},
							])
						}
					>
						+ הוספת מקור
					</button>
					{kind === "pr" && (
						<p className="contribution-muted">
							לכל PR נדרש לפחות מקור אחד. הוספת מקור אינה מאמתת אותו אוטומטית.
						</p>
					)}
				</div>
			</fieldset>
			{kind === "pr" && (
				<fieldset className="contribution-fieldset">
					<legend>שינויים מוצעים</legend>
					<div className="contribution-change-fields">
						{changes.map((change, index) => {
							const replacementProperties = new Set(
								initial?.reviewDraft?.replacements
									.filter((replacement) =>
										matchesReplacement(change, replacement),
									)
									.map((replacement) => replacement.property),
							);
							const replacementNoticeId = replacementProperties.size
								? `${change.key}-replacement-fields`
								: undefined;
							return (
								<fieldset
									className="contribution-fieldset"
									key={change.key}
									aria-describedby={replacementNoticeId}
								>
									<legend>שינוי {index + 1}</legend>
									{replacementNoticeId && (
										<div
											className="contribution-error"
											id={replacementNoticeId}
										>
											<strong>השדות הבאים דורשים ערך חלופי</strong>
											<ul>
												{[...replacementProperties].map((property) => (
													<li key={property}>
														{change.kind === "place_profile"
															? placeProfilePropertyLabel(property)
															: contributionReviewFieldLabel(
																	change.kind,
																	property,
																)}
													</li>
												))}
											</ul>
										</div>
									)}
									<ChangeFields
										value={change}
										catalogue={catalogue}
										previewArticle={previewArticle}
										findArticleMentionOccurrences={
											findArticleMentionOccurrences
										}
										searchArticles={searchArticles}
										discoverLinks={discoverLinks}
										openPr={openPr}
										allowSingleChange={changes.length === 1}
										domainConflict={initial?.domainConflict}
										replacementProperties={replacementProperties}
										replacementNoticeId={replacementNoticeId}
										onChange={(next) =>
											setChanges(
												changes.map((item) =>
													item.key === change.key
														? { ...next, key: change.key }
														: item,
												),
											)
										}
									/>
									<button
										type="button"
										className="contribution-button danger"
										disabled={changes.length === 1}
										onClick={() =>
											setChanges(
												changes.filter((item) => item.key !== change.key),
											)
										}
									>
										הסרת שינוי
									</button>
								</fieldset>
							);
						})}
						<button
							className="contribution-button"
							type="button"
							disabled={
								changes.length >= 40 ||
								changes.some((change) => singleOperationKinds.has(change.kind))
							}
							onClick={() => setChanges([...changes, newChange()])}
						>
							+ הוספת שינוי
						</button>
					</div>
				</fieldset>
			)}
			{kind === "pr" && (linkedIssue || initial?.issueId) && (
				<label>
					<span>
						<input
							type="checkbox"
							checked={closeIssue}
							onChange={(event) => setCloseIssueChoice(event.target.checked)}
						/>{" "}
						סגירת הפנייה המקושרת לאחר מיזוג
					</span>
				</label>
			)}
			{issueLinks.length > 0 && (
				<fieldset className="contribution-fieldset">
					<legend>פניות מקושרות נוספות</legend>
					<div className="grid gap-2">
						{issueLinks.map(({ issueId, closeOnMerge }) => {
							const issue = relatedIssues?.find((item) => item.id === issueId);
							const label = issue
								? `#${issue.number} ${issue.title}`
								: `פנייה ${issueId}`;
							return (
								<div
									className="flex flex-wrap items-center gap-x-3 gap-y-1"
									key={issueId}
								>
									{issue ? (
										<Link
											className="contribution-link break-words"
											to="/issue/$number"
											params={{ number: String(issue.number) }}
											target="_blank"
											rel="noopener"
											title="פתיחה בלשונית חדשה"
										>
											{label}
										</Link>
									) : (
										<Link
											className="contribution-link break-words"
											to="/"
											search={{ id: issueId, tab: "issues" }}
											target="_blank"
											rel="noopener"
											title="פתיחה בלשונית חדשה"
										>
											{label}
										</Link>
									)}
									<label>
										<span>
											<input
												type="checkbox"
												aria-label={`סגירה לאחר מיזוג ${label}`}
												checked={closeOnMerge}
												onChange={(event) => {
													const closeOnMerge = event.target.checked;
													setIssueLinks((links) =>
														links.map((link) =>
															link.issueId === issueId
																? { ...link, closeOnMerge }
																: link,
														),
													);
												}}
											/>{" "}
											סגירה לאחר מיזוג
										</span>
									</label>
								</div>
							);
						})}
					</div>
				</fieldset>
			)}
			<div className="contribution-form-actions">
				<button
					type="button"
					className="contribution-button"
					disabled={busy}
					onClick={onCancel}
				>
					ביטול
				</button>
				<button
					type="submit"
					className="contribution-button primary"
					disabled={busy}
				>
					{busy
						? "שומר..."
						: initial
							? "שמירת עדכון"
							: kind === "issue"
								? "פתיחת פנייה"
								: "פתיחת PR"}
				</button>
			</div>
		</form>
	);
}

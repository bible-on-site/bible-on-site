import { ArrowDown, ArrowLeftRight, ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import type { ContributionDismissal } from "~/lib/tanahpedia/contribution-dismissals";
import {
	CONTRIBUTION_RECORDS,
	isContributionRecordKind,
} from "~/lib/tanahpedia/contribution-records";
import {
	aliasTargets,
	matchesReplacement,
	proposedAliasMember,
	proposedProperty,
	type RequiredReplacement,
} from "~/lib/tanahpedia/contribution-review-properties";
import { SOURCE_TARGET_LABELS } from "~/lib/tanahpedia/contribution-specials";
import {
	CHANGE_LABELS,
	type ChangeState,
	type ContributionDetail,
	changedFields,
	contributionCitation,
	contributionCommentaryLocation,
	contributionHasEffect,
	type Evidence,
	FIELD_LABELS,
	type ReviewedChange,
} from "~/lib/tanahpedia/contributions";
import { ENTITY_TYPE_LABELS } from "~/lib/tanahpedia/labels";
import { toHebrewLetters } from "~/utils/hebrew";
import { parseTrustedGeoJsonPolygon } from "../../../../shared/tanahpedia/geojson";
import { ContributionArticleLinkDiff } from "./ContributionArticleLinks";
import { ContributionArticleMentionDiff } from "./ContributionArticleMentions";
import { ContributionPlaceProfileDiff } from "./ContributionPlaceProfile";
import {
	HEBREW_MONTHS,
	RECORD_OPTION_LABELS,
} from "./ContributionRecordFields";
import {
	ContributionScriptureLink,
	ContributionSourceText,
} from "./ContributionSourceLinks";

const VALUE_LABELS: Record<string, Record<string, string>> = {
	entityType: ENTITY_TYPE_LABELS,
	relationshipType: {
		BIOLOGICAL: "ביולוגי",
		ADOPTIVE: "אימוץ",
		STEP: "חורג",
		FOSTER: "אומנה",
	},
	parentRole: { FATHER: "אב", MOTHER: "אם" },
	unionType: {
		MARRIAGE: "נישואין",
		PILEGESH: "פילגשות",
		FORBIDDEN_WITH_GENTILE: "קשר עם נוכרית",
		BANNED_INCEST: "גילוי עריות",
		BETROTHAL: "אירוסין",
	},
	endReason: { DEATH: "פטירה", DIVORCE: "גירושין" },
};

function shown(
	value: unknown,
	labels: Record<string, string>,
	field?: string,
): string {
	if (value == null || value === "") return "-";
	if (Array.isArray(value))
		return value
			.map(
				(t) =>
					`${labels[t.entryId] ?? t.entryId}${t.label ? ` (${t.label})` : ""}`,
			)
			.join("; ");
	if (typeof value === "boolean") return value ? "טובה" : "פורענות";
	if (field === "polygon" && typeof value === "object") return "גבול מוגדר";
	if (field?.endsWith("Date") && typeof value === "number") {
		if (value === -1) return "טרם נפטר";
		if (value === 0) return "לא ידוע";
		const year = Math.floor(value / 10000),
			month = Math.floor(value / 100) % 100,
			day = value % 100;
		return `${day || "?"} ${HEBREW_MONTHS[month] ?? "?"} ${year || "?"}`;
	}
	if (field === "pasukNumber" && typeof value === "number")
		return toHebrewLetters(value);
	if (field === "sourceType") return value === "tanah" ? "מקרא" : "מקור אחר";
	if (field === "targetKind")
		return SOURCE_TARGET_LABELS[String(value)] ?? String(value);
	if (
		field === "sourceCitation" ||
		field === "personSourceCitation" ||
		field === "sourceText"
	)
		return contributionCitation(String(value));
	const key = String(value);
	const values =
		field && Object.hasOwn(VALUE_LABELS, field)
			? VALUE_LABELS[field]
			: undefined;
	return (
		(field && Object.hasOwn(labels, `${field}:${key}`)
			? labels[`${field}:${key}`]
			: undefined) ??
		(Object.hasOwn(RECORD_OPTION_LABELS, key)
			? RECORD_OPTION_LABELS[key]
			: undefined) ??
		(Object.hasOwn(labels, key) ? labels[key] : undefined) ??
		(values && Object.hasOwn(values, key) ? values[key] : undefined) ??
		key
	);
}

function Relationship({
	state,
	change,
	removed,
}: {
	state: ChangeState;
	change: ReviewedChange;
	removed: boolean;
}) {
	const names =
		change.kind === "parent_child"
			? [state.parentId, state.childId]
			: [state.person1Id, state.person2Id];
	return (
		<figure
			className={`contribution-relationship ${removed ? "removed" : "added"}`}
			aria-label={removed ? "הקשר הקודם" : "הקשר המוצע"}
		>
			<span>{shown(names[0], change.labels)}</span>
			<span className="contribution-connector" aria-hidden="true">
				{change.kind === "parent_child" ? (
					<ArrowDown size={14} />
				) : (
					<ArrowLeftRight size={14} />
				)}
			</span>
			<span>{shown(names[1], change.labels)}</span>
			<small>
				{shown(
					state.relationshipType ?? state.unionType,
					change.labels,
					state.relationshipType ? "relationshipType" : "unionType",
				)}
			</small>
		</figure>
	);
}

function Coordinates({ change }: { change: ReviewedChange }) {
	const entries = [
		{ state: change.before, label: "לפני", color: "#cf222e" },
		{ state: change.after, label: "אחרי", color: "#1a7f37" },
	].map((entry) => {
		const state =
			entry.label === "אחרי" &&
			entry.state &&
			!Object.hasOwn(entry.state, "polygon") &&
			change.before &&
			Object.hasOwn(change.before, "polygon")
				? { ...entry.state, polygon: change.before.polygon }
				: entry.state;
		// Reviewed contribution states were strictly validated when written;
		// rendering their diff only needs cheap trusted canonicalization.
		const polygon = parseTrustedGeoJsonPolygon(state?.polygon);
		return {
			...entry,
			state,
			polygon,
			hasPin:
				typeof state?.latitude === "number" &&
				typeof state?.longitude === "number",
		};
	});
	const positions: [number, number][] = [];
	for (const entry of entries) {
		if (entry.hasPin)
			positions.push([
				Number(entry.state?.longitude),
				Number(entry.state?.latitude),
			]);
		for (const ring of entry.polygon?.coordinates ?? [])
			positions.push(...ring);
	}
	if (!positions.length) return null;
	// Fit the proposal, so a small coordinate correction remains visible rather
	// than overlapping two pins on a world-sized plot. Axes retain real values.
	const longitudes = positions.map((position) => position[0]);
	const latitudes = positions.map((position) => position[1]);
	const latSpan = Math.max(
		Math.max(...latitudes) - Math.min(...latitudes),
		0.002,
	);
	const lonSpan = Math.max(
		Math.max(...longitudes) - Math.min(...longitudes),
		0.002,
	);
	const south = Math.max(-90, Math.min(...latitudes) - latSpan / 4),
		north = Math.min(90, Math.max(...latitudes) + latSpan / 4);
	const west = Math.max(-180, Math.min(...longitudes) - lonSpan / 4),
		east = Math.min(180, Math.max(...longitudes) + lonSpan / 4);
	const x = (longitude: number) =>
		40 + ((longitude - west) / (east - west)) * 280;
	const y = (latitude: number) =>
		150 - ((latitude - south) / (north - south)) * 120;
	const polygonPath = (
		polygon: NonNullable<(typeof entries)[number]["polygon"]>,
	) =>
		polygon.coordinates
			.map(
				(ring) =>
					`${ring
						.map(
							(position, index) =>
								`${index === 0 ? "M" : "L"}${x(position[0]).toFixed(2)},${y(position[1]).toFixed(2)}`,
						)
						.join(" ")} Z`,
			)
			.join(" ");
	const pins = entries.filter((entry) => entry.hasPin);
	return (
		<figure className="contribution-coordinate-preview">
			<svg
				viewBox="0 0 360 180"
				role="img"
				aria-label="השוואת קואורדינטות וגבולות על מפת קווי רוחב ואורך"
			>
				<title>מיקום וגבול קודמים ומוצעים</title>
				<rect width="360" height="180" fill="#f0f6fc" rx="8" />
				{[60, 120, 180, 240, 300].map((x) => (
					<path key={`x${x}`} d={`M${x},0V180`} stroke="#d0d7de" />
				))}
				{[30, 60, 90, 120, 150].map((y) => (
					<path key={`y${y}`} d={`M0,${y}H360`} stroke="#d0d7de" />
				))}
				{entries.map(({ polygon, color, label }) =>
					polygon ? (
						<path
							key={`${label}-polygon`}
							d={polygonPath(polygon)}
							fill={color}
							fillOpacity={label === "אחרי" ? 0.14 : 0.05}
							fillRule="evenodd"
							stroke={color}
							strokeDasharray={label === "לפני" ? "4 3" : undefined}
							strokeWidth="2"
						/>
					) : null,
				)}
				{pins.map(({ state, color, label }) => (
					<g key={label}>
						<circle
							cx={x(Number(state?.longitude))}
							cy={y(Number(state?.latitude))}
							r={label === "לפני" ? 7 : 4}
							fill={color}
							stroke="white"
							strokeWidth="2"
						/>
						<text
							x={x(Number(state?.longitude))}
							y={y(Number(state?.latitude)) + (label === "לפני" ? -12 : 18)}
							textAnchor="middle"
							fontSize="10"
							fill={color}
						>
							{label}
						</text>
					</g>
				))}
				<text x="40" y="174" fontSize="9" fill="#59636e">
					{west.toFixed(4)}°E
				</text>
				<text x="320" y="174" textAnchor="end" fontSize="9" fill="#59636e">
					{east.toFixed(4)}°E
				</text>
				<text x="5" y="20" fontSize="9" fill="#59636e">
					{north.toFixed(4)}°N
				</text>
				<text x="5" y="158" fontSize="9" fill="#59636e">
					{south.toFixed(4)}°N
				</text>
			</svg>
			<figcaption>השוואת קואורדינטות וגבולות (קווי רוחב ואורך)</figcaption>
			{pins.map(({ state, label }) => (
				<a
					key={label}
					href={`https://www.openstreetmap.org/?mlat=${state?.latitude}&mlon=${state?.longitude}#map=13/${state?.latitude}/${state?.longitude}`}
					target="_blank"
					rel="noreferrer"
				>
					{label}:{" "}
					<bdi>
						{String(state?.latitude)}, {String(state?.longitude)}
					</bdi>{" "}
					<ArrowUpRight
						className="inline-block size-3.5 align-[-0.125em]"
						aria-hidden="true"
					/>
				</a>
			))}
		</figure>
	);
}

function SourceFact({
	target,
	labels,
}: {
	target: NonNullable<ReviewedChange["sourceTarget"]>;
	labels: Record<string, string>;
}) {
	return (
		<section
			className="contribution-diff-note contribution-source-fact"
			aria-label="הטענה המצוטטת"
		>
			<h4>הטענה שאליה מצורף המקור</h4>
			<dl>
				{Object.entries(target.state).map(([field, value]) => (
					<div key={field}>
						<dt>
							{(isContributionRecordKind(target.kind)
								? CONTRIBUTION_RECORDS[target.kind].fields[field]?.label
								: undefined) ??
								FIELD_LABELS[field] ??
								field}
						</dt>
						<dd>{shown(value, labels, field)}</dd>
					</div>
				))}
			</dl>
		</section>
	);
}

export type RenderContributionDismissal = (
	dismissal: ContributionDismissal,
	label: string,
	visibleLabel?: string,
) => ReactNode;

export function contributionReviewFieldLabel(
	kind: ReviewedChange["kind"],
	field: string,
) {
	return (
		(isContributionRecordKind(kind)
			? CONTRIBUTION_RECORDS[kind].fields[field]?.label
			: undefined) ??
		FIELD_LABELS[field] ??
		{
			targets: "יעדי הכינוי",
			name: "כינוי",
			targetKind: "סוג הטענה",
			targetId: "הטענה או היישות",
			sourceType: "סוג מקור",
			sourceText: "הפניה ביבליוגרפית",
			perekId: "פרק",
			pasukNumber: "פסוק",
			perushId: "פירוש",
		}[field] ??
		field
	);
}

function reviewValue(
	change: ReviewedChange,
	state: ChangeState | null,
	field: string,
	evidence: readonly Evidence[],
	commentarySourceNames: ContributionDetail["commentarySourceNames"],
) {
	const value = state?.[field];
	if (
		typeof value === "string" &&
		["sourceCitation", "personSourceCitation", "sourceText"].includes(field)
	)
		return (
			<ContributionSourceText
				citation={value}
				change={change}
				evidence={evidence}
			/>
		);
	const label = shown(value, change.labels, field);
	if (
		["perekId", "pasukNumber", "perushId"].includes(field) &&
		typeof state?.perekId === "number" &&
		value != null
	) {
		const location = contributionCommentaryLocation(state);
		const perushName = location
			? commentarySourceNames?.[location.key]
			: undefined;
		const pasukNumber =
			typeof state.pasukNumber === "number" ? state.pasukNumber : undefined;
		if (field === "perushId" && !perushName)
			return (
				<>
					{label}{" "}
					<ContributionScriptureLink
						perekId={state.perekId}
						pasukNumber={pasukNumber}
					>
						{pasukNumber === undefined ? "פתיחת הפרק" : "פתיחת הפסוק"}
					</ContributionScriptureLink>
				</>
			);
		return (
			<ContributionScriptureLink
				perekId={state.perekId}
				perushName={perushName}
				pasukNumber={pasukNumber}
			>
				{label}
			</ContributionScriptureLink>
		);
	}
	return label;
}

function AliasTargets({
	change,
	index,
	before,
	renderDismissal,
}: {
	change: ReviewedChange;
	index: number;
	before: boolean;
	renderDismissal?: RenderContributionDismissal;
}) {
	const previous = aliasTargets(change.before);
	const proposed = aliasTargets(change.after);
	const values = before ? previous : proposed;
	if (!values.size) return <span aria-hidden="true">—</span>;
	return (
		<ul className="grid gap-1">
			{[...values].map(([key, value]) => {
				const changed = proposedAliasMember(change, key);
				const label = shown([value], change.labels);
				return (
					<li
						key={key}
						className={changed ? (before ? "removed" : "added") : undefined}
					>
						<bdi>{label}</bdi>{" "}
						{changed &&
							change.after !== null &&
							(!before || !proposed.has(key)) &&
							renderDismissal?.(
								{
									kind: "set_member",
									changeIndex: index,
									property: "targets",
									memberKey: key,
								},
								`הסרת היעד ${label}`,
							)}
					</li>
				);
			})}
		</ul>
	);
}

function FieldComparison({
	change,
	index,
	field,
	evidence,
	commentarySourceNames,
	replacement,
	renderDismissal,
}: {
	change: ReviewedChange;
	index: number;
	field: string;
	evidence: readonly Evidence[];
	commentarySourceNames?: ContributionDetail["commentarySourceNames"];
	replacement: boolean;
	renderDismissal?: RenderContributionDismissal;
}) {
	const label = contributionReviewFieldLabel(change.kind, field);
	const targets = change.kind === "alias_mapping" && field === "targets";
	const before = change.before?.[field];
	const after = change.after?.[field];
	return (
		<tr>
			<th scope="row">
				{label}{" "}
				{!replacement &&
					proposedProperty(change, field) &&
					renderDismissal?.(
						{ kind: "property", changeIndex: index, property: field },
						`הסרת הערך המוצע עבור ${label}`,
					)}
			</th>
			<td className={!targets && before != null ? "removed" : undefined}>
				{targets ? (
					<AliasTargets
						change={change}
						index={index}
						before
						renderDismissal={replacement ? undefined : renderDismissal}
					/>
				) : (
					<>
						{before != null && <span aria-hidden="true">− </span>}
						<bdi>
							{reviewValue(
								change,
								change.before,
								field,
								evidence,
								commentarySourceNames,
							)}
						</bdi>
					</>
				)}
			</td>
			<td
				className={
					!targets && !replacement && after != null ? "added" : undefined
				}
			>
				{replacement ? (
					<span className="contribution-muted">נדרש ערך חלופי</span>
				) : targets ? (
					<AliasTargets
						change={change}
						index={index}
						before={false}
						renderDismissal={renderDismissal}
					/>
				) : (
					<>
						{after != null && <span aria-hidden="true">+ </span>}
						<bdi>
							{reviewValue(
								change,
								change.after,
								field,
								evidence,
								commentarySourceNames,
							)}
						</bdi>
					</>
				)}
			</td>
		</tr>
	);
}

export function ContributionDiff({
	changes,
	evidence = [],
	commentarySourceNames,
	replacements = [],
	renderDismissal,
}: {
	changes: ReviewedChange[];
	evidence?: readonly Evidence[];
	commentarySourceNames?: ContributionDetail["commentarySourceNames"];
	replacements?: readonly RequiredReplacement[];
	renderDismissal?: RenderContributionDismissal;
}) {
	return (
		<div className="contribution-diffs">
			{changes.map((change, index) => {
				const replacementProperties = new Set(
					replacements
						.filter((entry) => matchesReplacement(change, entry))
						.map((entry) => entry.property),
				);
				const personNames = change.personNames ?? [];
				const displayName = replacementProperties.has("displayName")
					? undefined
					: change.after?.displayName;
				return (
					<article
						className="contribution-diff"
						key={`${change.kind}:${change.targetId}`}
					>
						<header>
							<strong>
								{index + 1}. {CHANGE_LABELS[change.kind]}
							</strong>
							<span>
								{change.before === null
									? "יצירה"
									: change.after === null
										? "מחיקה"
										: "עדכון"}
							</span>
							{renderDismissal?.(
								{ kind: "change", changeIndex: index },
								`הסרת שינוי ${index + 1} - ${CHANGE_LABELS[change.kind]}`,
								"כל השינוי",
							)}
						</header>
						{["parent_child", "union"].includes(change.kind) && (
							<div className="contribution-relationship-comparison">
								{change.before && (
									<Relationship state={change.before} change={change} removed />
								)}
								{change.after && (
									<Relationship
										state={change.after}
										change={change}
										removed={false}
									/>
								)}
							</div>
						)}
						{change.kind === "place" && <Coordinates change={change} />}
						{personNames.length > 0 && typeof displayName === "string" && (
							<p className="contribution-diff-note">
								שם האיש הראשי יעודכן גם ברשימת האישים{" "}
								{personNames.map((name) => name.name).join(", ")} ←{" "}
								{displayName}
							</p>
						)}
						{change.sourceTarget && (
							<SourceFact target={change.sourceTarget} labels={change.labels} />
						)}
						{!contributionHasEffect(change) && (
							<p className="contribution-diff-note">
								מצב היעד כבר תואם להצעה. המיזוג ישמור את ההיסטוריה ללא כתיבה
								חוזרת של הנתון.
							</p>
						)}
						{change.kind === "article_links" ? (
							<ContributionArticleLinkDiff
								change={change}
								changeIndex={index}
								renderDismissal={renderDismissal}
							/>
						) : change.kind === "article_mentions" ? (
							<ContributionArticleMentionDiff
								change={change}
								changeIndex={index}
								renderDismissal={renderDismissal}
							/>
						) : change.kind === "place_profile" ? (
							<ContributionPlaceProfileDiff
								change={change}
								changeIndex={index}
								evidence={evidence}
								replacementProperties={replacementProperties}
								renderDismissal={renderDismissal}
							/>
						) : (
							<div className="contribution-diff-table-wrap">
								<table>
									<thead>
										<tr>
											<th scope="col">שדה</th>
											<th scope="col">לפני</th>
											<th scope="col">אחרי</th>
										</tr>
									</thead>
									<tbody>
										{changedFields(change).map((field) => (
											<FieldComparison
												key={field}
												change={change}
												index={index}
												field={field}
												evidence={evidence}
												commentarySourceNames={commentarySourceNames}
												replacement={replacementProperties.has(field)}
												renderDismissal={renderDismissal}
											/>
										))}
									</tbody>
								</table>
							</div>
						)}
						{change.kind === "entry" && (
							<p className="contribution-diff-note">
								הערך ייווצר עם מטא-נתונים וגוף ריק. טקסט הערך נכתב בנפרד על ידי
								עורך.
							</p>
						)}
					</article>
				);
			})}
		</div>
	);
}

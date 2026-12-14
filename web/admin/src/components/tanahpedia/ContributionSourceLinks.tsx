import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import {
	type ContributionDetail,
	contributionCitation,
	type Evidence,
	type ReviewedChange,
} from "~/lib/tanahpedia/contributions";
import { WEBSITE_BASE } from "~/lib/website-base";

function isPositiveInteger(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function scriptureHref(
	perekId: number,
	pasukNumber: number | undefined,
): string | undefined {
	if (!isPositiveInteger(perekId)) return undefined;
	const chapter = `${WEBSITE_BASE}/929/${perekId}`;
	if (pasukNumber === undefined) return chapter;
	return isPositiveInteger(pasukNumber)
		? `${chapter}#pasuk-${pasukNumber}`
		: undefined;
}

function sourceUrl(value: string | null): string | undefined {
	if (!value) return undefined;
	const parsed = URL.parse(value);
	return parsed?.protocol === "https:" || parsed?.protocol === "http:"
		? parsed.href
		: undefined;
}

function SourceLink({
	href,
	children,
	className = "contribution-link underline underline-offset-2",
}: {
	href?: string;
	children: ReactNode;
	className?: string;
}) {
	return href ? (
		<a
			href={href}
			target="_blank"
			rel="noopener noreferrer"
			className={className}
		>
			{children}
		</a>
	) : (
		children
	);
}

export function ContributionScriptureLink({
	perekId,
	pasukNumber,
	perushName,
	children,
	className,
}: {
	perekId: number;
	pasukNumber?: number;
	perushName?: string;
	children: ReactNode;
	className?: string;
}) {
	const chapter = scriptureHref(perekId, undefined);
	const href =
		perushName && chapter
			? `${chapter}/${encodeURIComponent(perushName)}${isPositiveInteger(pasukNumber) ? `?pasuk=${pasukNumber}` : ""}`
			: scriptureHref(perekId, pasukNumber);
	return (
		<SourceLink href={href} className={className}>
			{children}
		</SourceLink>
	);
}

function linkedScriptureCitation(
	citation: string,
	changes: readonly ReviewedChange[],
): string | undefined {
	const destinations = new Set<string>();
	for (const change of changes) {
		if (change?.kind !== "place_profile" || !change.labels) continue;
		for (const [key, label] of Object.entries(change.labels)) {
			if (label !== citation) continue;
			const match = /^(\d+):(\d+):\d+:\d+$/.exec(key);
			if (!match) continue;
			const href = scriptureHref(Number(match[1]), Number(match[2]));
			if (href) destinations.add(href);
		}
	}
	return destinations.size === 1
		? destinations.values().next().value
		: undefined;
}

export function ContributionSourceText({
	citation,
	evidence = [],
	change,
}: {
	citation: string;
	evidence?: readonly Evidence[];
	change?: ReviewedChange;
}) {
	const label = contributionCitation(citation);
	const destinations = new Set(
		evidence
			.filter((source) => contributionCitation(source.citation) === label)
			.map((source) => sourceUrl(source.url))
			.filter((url): url is string => url !== undefined),
	);
	const evidenceUrl =
		destinations.size === 1 ? destinations.values().next().value : undefined;
	const href =
		sourceUrl(citation) ??
		evidenceUrl ??
		(change && linkedScriptureCitation(label, [change]));
	return <SourceLink href={href}>{label}</SourceLink>;
}

function articleSourceHref(
	source: Evidence,
	articlePerekIds: ContributionDetail["articlePerekIds"],
): string | undefined {
	const articleId = source.articleSource?.articleId;
	if (!articleId) return undefined;
	const perekId = articlePerekIds?.[articleId];
	if (!isPositiveInteger(perekId)) return undefined;
	// The saved excerpt can include title or abstract text. Article search only
	// locates the first match in the body.
	return `${WEBSITE_BASE}/929/${perekId}/${articleId}#article-view`;
}

export function ContributionEvidenceList({
	item,
}: {
	item: Pick<
		ContributionDetail,
		"evidence" | "changes" | "revisionHistory" | "articlePerekIds"
	>;
}) {
	const changes = [
		...(Array.isArray(item.changes) ? item.changes : []),
		...(item.revisionHistory ?? []).flatMap((snapshot) => {
			const sequence = snapshot.reviewDraft?.changes ?? snapshot.changes;
			return Array.isArray(sequence) ? sequence : [];
		}),
	];
	return (
		<section className="contribution-evidence" aria-label="ראיות ומקורות">
			<h3>
				ראיות ומקורות{" "}
				<span className="contribution-count">{item.evidence.length}</span>
			</h3>
			{item.evidence.length === 0 ? (
				<p className="contribution-muted">
					טרם נוספו מקורות. יש לצרף ראיות לפני יצירת PR באמצעות LLM.
				</p>
			) : (
				item.evidence.map((source) => {
					const label = contributionCitation(source.citation);
					const href =
						sourceUrl(source.url) ??
						articleSourceHref(source, item.articlePerekIds) ??
						linkedScriptureCitation(label, changes);
					return (
						<article
							key={[source.citation, source.quote, source.url].join(":")}
						>
							<strong>{label}</strong>
							{source.quote && <blockquote>{source.quote}</blockquote>}
							{source.note && <p>{source.note}</p>}
							{href && (
								<SourceLink href={href}>
									פתיחת המקור{" "}
									<ArrowUpRight
										className="inline-block size-3.5 align-[-0.125em]"
										aria-hidden="true"
									/>
								</SourceLink>
							)}
						</article>
					);
				})
			)}
		</section>
	);
}

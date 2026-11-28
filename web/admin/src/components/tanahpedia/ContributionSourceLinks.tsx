import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import type { ArticleLinkChange } from "~/lib/tanahpedia/contribution-article-links";
import {
	type Contribution,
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
		if (change.kind !== "place_profile") continue;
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
	changes: readonly ReviewedChange[],
	state?: Contribution["state"],
): string | undefined {
	const articleId = source.articleSource?.articleId;
	if (!articleId || !/^[1-9]\d*$/.test(articleId)) return undefined;
	const article = changes.find(
		(change) =>
			change.kind === "article_links" && change.targetId === articleId,
	);
	const after = article?.after as unknown as ArticleLinkChange | null;
	const moved =
		state === "merged" && Array.isArray(after?.commands)
			? (after as ArticleLinkChange).commands.find(
					(command) => command.relationshipKey === "primaryPerek",
				)?.target.perekId
			: undefined;
	const perekId = moved ?? article?.before?.perekId;
	if (!isPositiveInteger(perekId)) return undefined;
	const path = `${WEBSITE_BASE}/929/${perekId}/${articleId}`;
	// Public article search already highlights and scrolls to a body match.
	const quote = source.quote.trim();
	return quote && quote.length <= 200
		? `${path}?${new URLSearchParams({ q: quote })}`
		: path;
}

export function ContributionEvidenceList({
	item,
}: {
	item: Pick<Contribution, "evidence" | "changes"> &
		Partial<Pick<Contribution, "state" | "revisionHistory">>;
}) {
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
						articleSourceHref(source, item.changes, item.state) ??
						linkedScriptureCitation(label, [
							...item.changes,
							...(item.revisionHistory ?? []).flatMap(
								(snapshot) => snapshot.reviewDraft?.changes ?? snapshot.changes,
							),
						]);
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

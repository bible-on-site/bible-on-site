import { ArrowUpRight } from "lucide-react";
import { useId, useRef, useState } from "react";
import {
	type EntryLinkOption,
	EntryLinkPicker,
	type EntrySearch,
} from "~/components/editor/EntryLinkPicker";
import { canonicalJson } from "~/lib/canonical-json";
import { contributionArticleId } from "~/lib/tanahpedia/contribution-article-links";
import {
	type ArticleMentionAnchor,
	type ArticleMentionBase,
	type ArticleMentionChange,
	type ArticleMentionChangeInput,
	articleMentionPositionKey,
	MAX_ARTICLE_MENTION_QUOTE,
} from "~/lib/tanahpedia/contribution-article-mentions";
import { contributionIdentifierKey } from "~/lib/tanahpedia/contribution-identifiers";
import type { ReviewedChange } from "~/lib/tanahpedia/contributions";
import { WEBSITE_BASE } from "~/lib/website-base";
import type {
	ContributionArticleTarget,
	SearchContributionArticles,
} from "./ContributionArticleLinks";
import type { RenderContributionDismissal } from "./ContributionDiff";
import { ContributionOccurrencePage } from "./ContributionOccurrencePage";

interface ArticleMentionOccurrences {
	articleId: string;
	title: string;
	perekId: number;
	contentHash: string;
	page: number;
	pageSize: number;
	total: number;
	occurrences: ArticleMentionAnchor[];
}

type ArticleMentionContinuation = { page: number; contentHash: string };

export type FindArticleMentionOccurrences = (
	articleId: string,
	quote: string,
	continuation?: ArticleMentionContinuation,
) => Promise<ArticleMentionOccurrences>;

function PublicLink({ href, children }: { href: string; children: string }) {
	return (
		<a
			className="contribution-link underline underline-offset-2"
			href={href}
			target="_blank"
			rel="noopener noreferrer"
		>
			{children}{" "}
			<ArrowUpRight className="inline-block size-3.5" aria-hidden="true" />
		</a>
	);
}

function MentionContext({
	anchor,
	added,
}: {
	anchor: ArticleMentionAnchor;
	added?: boolean;
}) {
	return (
		<span className="contribution-article-mention-context" dir="auto">
			{anchor.prefix}
			<mark className={added ? "added" : undefined}>{anchor.quote}</mark>
			{anchor.suffix}
		</span>
	);
}

function articleHref(articleId: string, perekId: number): string {
	return `${WEBSITE_BASE}/929/${perekId}/${encodeURIComponent(articleId)}#article-view`;
}

export function ContributionArticleMentionFields({
	articleId,
	draft,
	labels,
	conflict,
	onChange,
	findOccurrences,
	searchArticles,
	searchEntries,
}: {
	articleId: string;
	draft: ArticleMentionChangeInput["after"];
	labels?: Record<string, string>;
	conflict?: string;
	onChange: (
		value: ArticleMentionChangeInput["after"],
		articleId: string,
	) => void;
	findOccurrences?: FindArticleMentionOccurrences;
	searchArticles?: SearchContributionArticles;
	searchEntries: EntrySearch;
}) {
	const id = useId();
	const request = useRef(0);
	const [articleQuery, setArticleQuery] = useState("");
	const [articleResults, setArticleResults] = useState<
		ContributionArticleTarget[] | null
	>(null);
	const [result, setResult] = useState<
		| (ArticleMentionOccurrences & { phrase: string; sourceChanged: boolean })
		| null
	>(null);
	const [quote, setQuote] = useState("");
	const [entry, setEntry] = useState<EntryLinkOption | null>(null);
	const [selected, setSelected] = useState<ArticleMentionAnchor | null>(null);
	const [editing, setEditing] = useState<number | null>(null);
	const [entries, setEntries] = useState<Record<string, EntryLinkOption>>({});
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const current = result?.articleId === articleId ? result : null;
	const title = current?.title ?? labels?.articleTitle;
	const matching =
		quote.trim() && current?.phrase === quote.trim() ? current : null;

	async function search() {
		const query = articleQuery.trim();
		if (!query || !searchArticles) return;
		const sequence = ++request.current;
		setError("");
		setBusy(true);
		try {
			const articles = await searchArticles(query);
			if (sequence === request.current) setArticleResults(articles);
		} catch {
			if (sequence === request.current)
				setError("חיפוש המאמרים נכשל. אפשר לנסות שוב.");
		} finally {
			if (sequence === request.current) setBusy(false);
		}
	}

	function clearMatches() {
		setResult((previous) => previous && { ...previous, phrase: "" });
		setSelected(null);
	}

	async function find(
		phrase: string,
		target = articleId,
		continuation?: ArticleMentionContinuation,
	) {
		if (!findOccurrences) return;
		const sequence = ++request.current;
		if (continuation) setSelected(null);
		else clearMatches();
		setError("");
		setBusy(true);
		try {
			const response = await findOccurrences(
				contributionArticleId(target),
				phrase,
				continuation,
			);
			if (sequence === request.current)
				setResult({
					...response,
					phrase,
					sourceChanged:
						continuation !== undefined &&
						continuation.contentHash !== response.contentHash,
				});
		} catch (failure) {
			if (sequence === request.current)
				setError(
					failure instanceof Error ? failure.message : "קריאת המאמר נכשלה.",
				);
		} finally {
			if (sequence === request.current) setBusy(false);
		}
	}

	function changeArticle(target: string) {
		request.current++;
		setBusy(false);
		setError("");
		setResult(null);
		resetSelection();
		onChange({ contentHash: "", links: [] }, target);
	}

	function startEdit(index: number) {
		const link = draft.links[index];
		setEditing(index);
		setQuote(link.quote);
		setEntry(
			entries[link.entryId] ?? {
				id: link.entryId,
				title: labels?.[`entryTitle:${link.entryId}`] ?? link.quote,
				uniqueName: labels?.[`entryUniqueName:${link.entryId}`] ?? "",
			},
		);
		void find(link.quote);
	}

	function resetSelection() {
		setEditing(null);
		setQuote("");
		setEntry(null);
		clearMatches();
		setError("");
	}

	function stage() {
		if (busy || !matching || !selected || !entry) return;
		const next = {
			...selected,
			entryId: entry.id,
			selectedContentHash: matching.contentHash,
		};
		const links = [...draft.links];
		if (
			links.some(
				(link, index) =>
					index !== editing &&
					link.spanStart === next.spanStart &&
					link.spanEnd === next.spanEnd &&
					link.quote === next.quote &&
					link.prefix === next.prefix &&
					link.suffix === next.suffix,
			)
		) {
			setError("המופע הזה כבר כלול בהצעה.");
			return;
		}
		if (editing === null) links.push(next);
		else links[editing] = next;
		setEntries({ ...entries, [entry.id]: entry });
		onChange({ contentHash: matching.contentHash, links }, articleId);
		resetSelection();
	}

	return (
		<section
			className="contribution-source-fields"
			aria-label="קישורים בגוף המאמר"
		>
			{conflict && (
				<p className="contribution-error" role="status">
					{conflict}
				</p>
			)}
			{draft.links.length === 0 && (
				<>
					{searchArticles && (
						<>
							<div className="contribution-form-actions">
								<label htmlFor={`${id}-article-search`} className="grow">
									חיפוש מאמר לפי שם
									<input
										id={`${id}-article-search`}
										className="contribution-input"
										value={articleQuery}
										disabled={busy}
										onKeyDown={(event) => {
											if (event.key === "Enter") {
												event.preventDefault();
												void search();
											}
										}}
										onChange={(event) => {
											setArticleQuery(event.target.value);
											setArticleResults(null);
										}}
									/>
								</label>
								<button
									type="button"
									className="contribution-button"
									disabled={busy || !articleQuery.trim()}
									onClick={() => void search()}
								>
									חיפוש מאמר
								</button>
							</div>
							{articleResults?.length === 0 && (
								<p role="status">לא נמצאו מאמרים מתאימים.</p>
							)}
							{articleResults && articleResults.length > 0 && (
								<ul className="grid gap-1" aria-label="תוצאות חיפוש המאמרים">
									{articleResults.map((article) => (
										<li key={article.id}>
											<button
												type="button"
												className="contribution-button"
												onClick={() => {
													changeArticle(article.id);
													setArticleResults(null);
													void find("", article.id);
												}}
											>
												{article.title}
												{article.authorName && ` · ${article.authorName}`}
												{article.perekLabel && ` · ${article.perekLabel}`}
											</button>
										</li>
									))}
								</ul>
							)}
						</>
					)}
					<label htmlFor={`${id}-article-id`}>
						מספר מאמר
						<input
							id={`${id}-article-id`}
							className="contribution-input"
							inputMode="numeric"
							value={articleId}
							onChange={(event) => changeArticle(event.target.value)}
						/>
					</label>
				</>
			)}
			{articleId && (title || draft.links.length > 0) && (
				<a
					className="contribution-link underline underline-offset-2"
					href={`/articles/${encodeURIComponent(articleId)}`}
					target="_blank"
					rel="noopener noreferrer"
				>
					{title ?? `מאמר ${articleId}`}
				</a>
			)}
			{draft.links.length > 0 && (
				<ol
					className="contribution-article-mentions"
					aria-label="קישורים שהוכנו להצעה"
				>
					{draft.links.map((link, index) => (
						<li key={canonicalJson(link)}>
							<MentionContext anchor={link} />
							<div className="contribution-form-actions">
								<span>
									יעד הקישור{" "}
									<strong>
										{entries[link.entryId]?.title ??
											labels?.[`entryTitle:${link.entryId}`] ??
											link.entryId}
									</strong>
								</span>
								<button
									className="contribution-button"
									type="button"
									disabled={busy}
									onClick={() => startEdit(index)}
									aria-label={`בחירה מחדש של ${link.quote} (קישור ${index + 1})`}
								>
									בחירת מופע או יעד מחדש
								</button>
								<button
									className="contribution-button"
									type="button"
									disabled={busy}
									onClick={() => {
										resetSelection();
										onChange(
											{
												...draft,
												links: draft.links.filter((_, i) => i !== index),
											},
											articleId,
										);
									}}
									aria-label={`הסרת ${link.quote} (קישור ${index + 1})`}
								>
									הסרה
								</button>
							</div>
						</li>
					))}
				</ol>
			)}
			{articleId && findOccurrences && (
				<>
					<div className="contribution-form-actions">
						<label htmlFor={`${id}-article-quote`} className="grow">
							{editing === null
								? "ביטוי מדויק מגוף המאמר"
								: "ביטוי לבחירה מחדש"}
							<input
								id={`${id}-article-quote`}
								className="contribution-input"
								value={quote}
								maxLength={MAX_ARTICLE_MENTION_QUOTE}
								disabled={busy}
								onKeyDown={(event) => {
									if (event.key === "Enter") {
										event.preventDefault();
										if (quote.trim()) void find(quote.trim());
									}
								}}
								onChange={(event) => {
									setQuote(event.target.value);
									clearMatches();
								}}
							/>
						</label>
						<button
							className="contribution-button"
							type="button"
							onClick={() => void find(quote.trim())}
							disabled={busy || !quote.trim()}
						>
							חיפוש מופעים
						</button>
						{editing !== null && (
							<button
								className="contribution-button"
								type="button"
								onClick={resetSelection}
								disabled={busy}
							>
								ביטול בחירה מחדש
							</button>
						)}
					</div>
					{matching?.sourceChanged && (
						<p role="status">
							גוף המאמר השתנה. החיפוש חזר לעמוד הראשון בגרסה העדכנית.
						</p>
					)}
					{matching?.occurrences.length === 0 && (
						<p role="status">
							לא נמצא מופע זמין לקישור בגוף המאמר. אפשר לחפש ביטוי אחר.
						</p>
					)}
					{matching && matching.occurrences.length > 0 && (
						<fieldset className="contribution-source-fields" disabled={busy}>
							<legend>בחירת מופע לפי ההקשר</legend>
							<ContributionOccurrencePage
								count={matching.total}
								page={matching.page}
								pageSize={matching.pageSize}
								selectPage={(page) =>
									void find(matching.phrase, articleId, {
										page,
										contentHash: matching.contentHash,
									})
								}
							/>
							{matching.occurrences.map((anchor, index) => (
								<label
									key={articleMentionPositionKey(anchor)}
									className="contribution-article-mention-option"
								>
									<input
										type="radio"
										name={`${id}-article-occurrence`}
										aria-label={`מופע ${matching.page * matching.pageSize + index + 1} של ${anchor.quote}`}
										checked={selected === anchor}
										onChange={() => setSelected(anchor)}
									/>
									<MentionContext anchor={anchor} />
								</label>
							))}
						</fieldset>
					)}
					{selected && (
						<>
							{entry && (
								<p>
									יעד שנבחר <strong>{entry.title}</strong>
								</p>
							)}
							<EntryLinkPicker
								search={searchEntries}
								selectedUniqueName={entry?.uniqueName}
								onSelect={setEntry}
							/>
							<button
								type="button"
								className="contribution-button"
								disabled={busy || !entry}
								onClick={stage}
							>
								{editing === null ? "הוספת קישור להצעה" : "עדכון המופע בהצעה"}
							</button>
						</>
					)}
				</>
			)}
			{busy && <p role="status">טוען…</p>}
			{error && (
				<p role="alert" className="contribution-error">
					{error}
				</p>
			)}
		</section>
	);
}

export function ContributionArticleMentionDiff({
	change,
	changeIndex,
	renderDismissal,
}: {
	change: ReviewedChange;
	changeIndex: number;
	renderDismissal?: RenderContributionDismissal;
}) {
	const before = change.before as unknown as ArticleMentionBase | null;
	const after = change.after as unknown as ArticleMentionChange;
	const existing = new Map(
		before?.existing.map((link) => [
			articleMentionPositionKey(link),
			contributionIdentifierKey(link.entryId),
		]),
	);
	const additions = after.links.filter(
		(link) =>
			existing.get(articleMentionPositionKey(link)) !==
			contributionIdentifierKey(link.entryId),
	);
	const title = change.labels.articleTitle ?? `מאמר ${change.targetId}`;
	return (
		<section
			className="contribution-diff-note"
			aria-label="השוואת קישורים בגוף המאמר"
		>
			<p>
				{before?.perekId ? (
					<PublicLink href={articleHref(change.targetId, before.perekId)}>
						{title}
					</PublicLink>
				) : (
					<strong>{title}</strong>
				)}
				{" · "}
				{additions.length} להוספה · {after.links.length - additions.length} כבר
				קיימים
			</p>
			<ol className="contribution-article-mentions">
				{after.links.map((link, index) => {
					const added =
						existing.get(articleMentionPositionKey(link)) !==
						contributionIdentifierKey(link.entryId);
					const entry =
						change.labels[`entryTitle:${link.entryId}`] ?? link.entryId;
					const slug = change.labels[`entryUniqueName:${link.entryId}`];
					return (
						<li key={articleMentionPositionKey(link)}>
							<MentionContext anchor={link} added={added} />
							<div className="contribution-form-actions">
								<span>
									{added ? "קישור מוצע אל" : "קישור קיים אל"}{" "}
									{slug ? (
										<PublicLink
											href={`${WEBSITE_BASE}/pedia/${encodeURIComponent(slug)}`}
										>
											{entry}
										</PublicLink>
									) : (
										<strong>{entry}</strong>
									)}
								</span>
								{added &&
									renderDismissal?.(
										{
											kind: "article_mention",
											changeIndex,
											spanStart: link.spanStart,
											spanEnd: link.spanEnd,
										},
										`הסרת הקישור ${link.quote} (מופע ${index + 1})`,
									)}
							</div>
						</li>
					);
				})}
			</ol>
		</section>
	);
}

"use client";

import DOMPurify from "isomorphic-dompurify";
import Image from "next/image";
import Link from "next/link";
import { useId } from "react";
import { DedicationLines } from "@/app/components/dedications/DedicationLines";
import { ReadingProgress } from "@/app/components/ReadingProgress";
import { ReadingTime } from "@/app/components/ReadingTime";
import type { Article } from "@/lib/articles";
import { authorNameToSlug } from "@/lib/authors/url-utils";
import { demoteHeadings } from "@/lib/html-headings";
import type { ReadingProgressUnit } from "@/lib/reading-metrics/types";
import articleStyles from "../[slug]/page.module.css";
import { ArticleActions } from "./ArticleActions";
import styles from "./sefer.module.css";

interface ArticleFullViewProps {
	article: Article;
	/** The article's own scope dedication lines (#2731) — the standalone
	 * route renders the same set under its title. */
	dedicationLines?: string[];
	onBack: () => void;
	/** When true, layout fills container: header fixed, body scrolls (flipbook blank page). */
	fullPage?: boolean;
	/** Article-only fullscreen is active (the caller renders the overlay). */
	fullscreen?: boolean;
	/** Toggles the article's own fullscreen overlay (#2544 item 7). */
	onToggleFullscreen?: () => void;
	/**
	 * Stored readable-block units for scroll progress (#2607). Empty/omitted
	 * → no progress bar (unknown metrics must not fabricate one).
	 */
	progressUnits?: ReadingProgressUnit[];
}

/**
 * Renders a single article (title, author, content) under the unified
 * article command row (#2786): return to the articles grid, share and the
 * article-only fullscreen toggle all live in one top row.
 * Used on the flipbook blank page when user clicks an article from the grid.
 */
export function ArticleFullView({
	article,
	dedicationLines = [],
	onBack,
	fullPage = false,
	fullscreen = false,
	onToggleFullscreen,
	progressUnits = [],
}: ArticleFullViewProps) {
	// In-book mode must not inherit the standalone route's .expandedArticle
	// card (#2994): its margin band, border, radius and shadow are the
	// doubled container the leaf renders around the article. The article
	// body already fills the leaf through .articleFullViewInBook.
	const rootClass = fullPage
		? styles.articleFullViewInBook
		: articleStyles.expandedArticle;

	// Book-mode modifiers compact the metadata so the body gets more of the
	// limited page height (#2406); the standalone article route keeps its
	// spacious presentation.
	const compact = (bookClass: string) => (fullPage ? ` ${bookClass}` : "");

	const canonicalPath = `/929/${article.perekId}/${article.id}`;
	// Unique instance scope so a deep-linked article and the panel overlay
	// never read each other's geometry (#2607).
	const instanceId = useId();

	return (
		<div className={rootClass} data-article-view={instanceId}>
			<ArticleActions
				backLabel="חזרה למאמרים"
				onBack={onBack}
				canonicalPath={canonicalPath}
				shareTitle={`${article.name} - ${article.authorName}`}
				fullscreen={fullscreen}
				onToggleFullscreen={onToggleFullscreen}
			/>
			<header
				className={`${articleStyles.articleHeader}${compact(styles.articleHeaderInBook)}`}
			>
				<Link
					href={`/929/authors/${authorNameToSlug(article.authorName)}`}
					className={`${articleStyles.authorLink}${compact(styles.authorLinkInBook)}`}
				>
					<div
						className={`${articleStyles.authorImage}${compact(styles.authorImageInBook)}`}
					>
						<Image
							src={article.authorImageUrl}
							alt={article.authorName}
							width={80}
							height={80}
							className={articleStyles.authorImg}
						/>
					</div>
					<span className={articleStyles.authorName}>{article.authorName}</span>
				</Link>
				<ReadingTime
					estimatedSeconds={article.metric?.estimatedSeconds}
					className={articleStyles.readingTime}
				/>
				<h2
					className={`${articleStyles.articleTitle}${compact(styles.articleTitleInBook)}`}
				>
					{article.name}
				</h2>
			</header>

			{/* The article's own dedication scope under its title — same slot
			 * the standalone /929/{perek}/{article} route uses (#2731). */}
			<DedicationLines lines={dedicationLines} compact />

			{article.content && (
				<div
					className={fullPage ? styles.articleBodyWrapper : undefined}
					data-article-body
				>
					<ReadingProgress
						units={progressUnits}
						scroller={
							fullscreen
								? "[data-article-scroll-owner]"
								: fullPage
									? ".flipbook-page-scrollport"
									: undefined
						}
						scope={`[data-article-view="${instanceId}"]`}
						content={`.${articleStyles.articleBody}`}
						excludeFootnotes
					/>
					<div
						className={articleStyles.articleBody}
						data-tanahpedia-article-scope=""
						// nosemgrep -- DOMPurify-sanitized article HTML
						// biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized with DOMPurify
						dangerouslySetInnerHTML={{
							__html: DOMPurify.sanitize(demoteHeadings(article.content)),
						}}
					/>
				</div>
			)}
		</div>
	);
}

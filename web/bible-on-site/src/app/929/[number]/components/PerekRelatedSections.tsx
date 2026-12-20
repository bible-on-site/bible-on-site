import type { ArticleSummary } from "@/lib/articles";
import type { PerushSummary } from "@/lib/perushim";
import { ArticlesSection } from "./ArticlesSection";
import { DailyArticlesSection } from "./DailyArticlesSection";
import { PerushimSection } from "./PerushimSection";

interface PerekRelatedSectionsProps {
	perekId: number;
	perushim: PerushSummary[];
	articles: ArticleSummary[];
	furtherArticles: ArticleSummary[];
}

/** Perush, article and further-reading carousels shared by every canonical perek route. */
export function PerekRelatedSections({
	perekId,
	perushim,
	articles,
	furtherArticles,
}: PerekRelatedSectionsProps) {
	return (
		<>
			<PerushimSection
				perekId={perekId}
				perushim={perushim}
				scrollStorageKey={`perushim-perek-${perekId}`}
			/>
			<DailyArticlesSection
				perekId={perekId}
				articles={articles}
				scrollStorageKey={`articles-perek-${perekId}`}
			/>
			{furtherArticles.length > 0 && (
				<ArticlesSection
					articles={furtherArticles}
					title="לקריאה נוספת"
					scrollStorageKey={`further-reading-perek-${perekId}`}
				/>
			)}
		</>
	);
}

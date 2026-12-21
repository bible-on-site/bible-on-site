import { Suspense } from "react";
import type { PerekObj } from "@/data/perek-dto";
import type { ArticleSummary } from "@/lib/articles";
import type { PerushSummary } from "@/lib/perushim";
import type {
	ReadingMetric,
	ReadingProgressUnit,
} from "@/lib/reading-metrics/types";
import type { PerekIllustration } from "@/lib/seo/perek-illustrations";
import type { PerekEntityReference } from "@/lib/tanahpedia/service";
import { QaWidget } from "./QaWidget";
import SeferComposite from "./SeferComposite";

interface PerekSeferCompositeProps {
	perekObj: PerekObj;
	articles: ArticleSummary[];
	furtherArticles: ArticleSummary[];
	perushim: PerushSummary[];
	perekIds: number[];
	entityRefs: PerekEntityReference[];
	images: PerekIllustration[];
	perekPasukUnits: ReadingProgressUnit[];
	perekMetric: ReadingMetric | null;
	initialSlug?: string;
}

/** Canonical perek reader host shared by the flat and expanded content routes. */
export function PerekSeferComposite({
	perekObj,
	articles,
	furtherArticles,
	perushim,
	perekIds,
	entityRefs,
	images,
	perekPasukUnits,
	perekMetric,
	initialSlug,
}: PerekSeferCompositeProps) {
	const perekId = perekObj.perekId;
	// Until the Rust service has a production deployment, only environments
	// explicitly configured with its URL expose the interactive search entry.
	const qaEnabled = Boolean(process.env.QA_SERVICE_URL?.trim());
	return (
		<>
			<Suspense>
				<SeferComposite
					perekObj={perekObj}
					articles={articles}
					furtherArticles={furtherArticles}
					perushim={perushim}
					perekIds={perekIds}
					entityRefsByPerek={{ [perekId]: entityRefs }}
					imagesByPerek={{ [perekId]: images }}
					initialSlug={initialSlug}
					perekPasukUnits={perekPasukUnits}
					perekMetric={perekMetric}
					qaEnabled={qaEnabled}
				/>
			</Suspense>
			{qaEnabled ? <QaWidget perekId={perekId} seferPerekIds={perekIds} /> : null}
		</>
	);
}

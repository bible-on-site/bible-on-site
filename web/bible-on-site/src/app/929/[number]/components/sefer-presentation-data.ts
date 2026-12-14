import type { PerekIllustration } from "@/lib/seo/perek-illustrations";
import type { PerekEntityReference } from "@/lib/tanahpedia/service";

/** Book-only presentation data loaded after the reader is opened. */
export interface SeferPresentationData {
	entityRefsByPerek: Record<number, PerekEntityReference[]>;
	imagesByPerek: Record<number, PerekIllustration[]>;
	seferDedications: string[];
	perekDedications: Record<number, string[]>;
}

import type { PerekIllustration } from "@/lib/seo/perek-illustrations";
import { PerekIllustrationFigure } from "./PerekIllustrationFigure";

export function PerekIntro({
	images,
	priorityImageId,
}: {
	images: PerekIllustration[];
	priorityImageId?: number | null;
}) {
	if (images.length === 0) return null;

	const eagerImageId = priorityImageId ?? images[0].id;
	return images.map((illustration) => (
		<PerekIllustrationFigure
			key={illustration.id}
			illustration={illustration}
			eager={illustration.id === eagerImageId}
		/>
	));
}

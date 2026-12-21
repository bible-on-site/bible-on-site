import Image from "next/image";
import type { PerekIllustration } from "@/lib/seo/perek-illustrations";
import styles from "../page.module.css";
import { ImageCaption } from "./ImageCaption";

export function PerekIllustrationFigure({
	illustration,
	eager,
}: {
	illustration: PerekIllustration;
	eager: boolean;
}) {
	return (
		<figure className={styles.perekIllustrationFigure}>
			<picture>
				{illustration.avifSrcSet && (
					<source
						type="image/avif"
						srcSet={illustration.avifSrcSet}
						sizes="(max-width: 768px) 100vw, 960px"
					/>
				)}
				<Image
					src={illustration.src}
					alt={illustration.alt}
					width={illustration.width}
					height={illustration.height}
					sizes="(max-width: 768px) 100vw, 960px"
					loading={eager ? "eager" : "lazy"}
					fetchPriority={eager ? "high" : "auto"}
					unoptimized
					className={styles.perekIllustration}
				/>
			</picture>
			<figcaption>
				<ImageCaption image={illustration} />
			</figcaption>
		</figure>
	);
}

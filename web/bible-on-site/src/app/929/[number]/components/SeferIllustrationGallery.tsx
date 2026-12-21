import Image from "next/image";
import type { PerekIllustration } from "@/lib/seo/perek-illustrations";
import { Carousel } from "./Carousel";
import { ImageCaption } from "./ImageCaption";
import styles from "./sefer.module.css";

function SeferIllustrationFigure({
	illustration,
	gallerySlide = false,
}: {
	illustration: PerekIllustration;
	gallerySlide?: boolean;
}) {
	return (
		<figure
			className={`${styles.perekIllustrationFigure}${
				gallerySlide ? ` ${styles.gallerySlide}` : ""
			}`}
		>
			<picture>
				{illustration.avifSrcSet && (
					<source
						type="image/avif"
						srcSet={illustration.avifSrcSet}
						sizes="(max-width: 768px) 100vw, 420px"
					/>
				)}
				<Image
					src={illustration.src}
					alt={illustration.alt}
					width={illustration.width}
					height={illustration.height}
					sizes="(max-width: 768px) 100vw, 420px"
					loading="lazy"
					draggable={false}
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

/**
 * Perek illustrations inside the flipbook. Multiple images use the shared
 * horizontal carousel so touch, trackpad and keyboard-operated buttons stay
 * inside the figure instead of becoming a page-turn gesture.
 */
export function SeferIllustrationGallery({
	illustrations,
}: {
	illustrations: PerekIllustration[];
}) {
	if (illustrations.length === 0) return null;
	if (illustrations.length === 1)
		return <SeferIllustrationFigure illustration={illustrations[0]} />;

	return (
		<section
			className={styles.illustrationGallery}
			data-flipbook-no-flip
			aria-label="איורי הפרק"
			onKeyDown={(event) => {
				if (
					event.key === " " &&
					!event.ctrlKey &&
					!event.metaKey &&
					!event.altKey &&
					!event.shiftKey &&
					event.target instanceof HTMLButtonElement
				)
					event.stopPropagation();
			}}
		>
			<Carousel
				className={styles.illustrationCarousel}
				prevLabel="איור קודם"
				nextLabel="איור הבא"
			>
				{illustrations.map((illustration) => (
					<SeferIllustrationFigure
						key={illustration.id}
						illustration={illustration}
						gallerySlide
					/>
				))}
			</Carousel>
		</section>
	);
}

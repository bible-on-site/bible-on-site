import { toLetters } from "gematry";
import { Fragment, Suspense } from "react";
import type { PerekObj } from "@/data/perek-dto";
import type { PerekIllustration } from "@/lib/seo/perek-illustrations";
import { buildEntityRefLookup } from "@/lib/tanahpedia/entity-ref-lookup";
import type { PerekEntityReference } from "@/lib/tanahpedia/service";
import styles from "../page.module.css";
import { PerekIllustrationFigure } from "./PerekIllustrationFigure";
import { Ptuah } from "./Ptuha";
import { renderPasukWithEntityRefs } from "./pasuk-renderer";
import { ScrollToPasuk } from "./ScrollToPasuk";
import { Stuma } from "./Stuma";
import { TanahpediaLink } from "./TanahpediaLink";

export function PerekText({
	perekObj,
	entityRefs,
	imagesByPasuk = new Map<number, PerekIllustration[]>(),
	priorityImageId = null,
}: {
	perekObj: PerekObj;
	entityRefs: PerekEntityReference[];
	imagesByPasuk?: ReadonlyMap<number, PerekIllustration[]>;
	priorityImageId?: number | null;
}) {
	const entityRefLookup = buildEntityRefLookup(entityRefs);
	return (
		<article className={styles.perekText} data-tanahpedia-pesukim-scope="">
			<Suspense>
				<ScrollToPasuk perekId={perekObj.perekId} />
			</Suspense>
			{perekObj.pesukim.map((pasuk, pasukIdx) => {
				const pasukNumber = pasukIdx + 1;
				return (
					<Fragment key={pasukNumber}>
						{(imagesByPasuk.get(pasukNumber) ?? []).map((illustration) => (
							<PerekIllustrationFigure
								key={illustration.id}
								illustration={illustration}
								eager={illustration.id === priorityImageId}
							/>
						))}
						<span id={`pasuk-${pasukNumber}`}>
							<span className={styles.pasukNum}>{toLetters(pasukNumber)}</span>{" "}
							{renderPasukWithEntityRefs(
								pasuk.segments,
								pasukIdx,
								entityRefLookup,
								Ptuah,
								Stuma,
								styles.qri,
								(entryUniqueName, children, key) => (
									<TanahpediaLink
										key={key}
										entryUniqueName={entryUniqueName}
										className={styles.tanahpediaLink}
									>
										{children}
									</TanahpediaLink>
								),
								undefined,
								perekObj.perekId,
							)}{" "}
						</span>
					</Fragment>
				);
			})}
		</article>
	);
}

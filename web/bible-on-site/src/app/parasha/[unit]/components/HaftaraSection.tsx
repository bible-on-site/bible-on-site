import { SharedUnitText } from "@/app/components/reading/UnitText";
import {
	getParashaEntry,
	PARASHA_CUSTOM_DEFAULT_NOTE,
	PARASHA_JOINED_NOTE,
	PARASHA_JOINED_PAIRS,
	type ParashaHaftara,
	rangesRefSpans,
} from "@/data/parasha/parasha-units";
import type { ReadingUnit } from "@/lib/reading/contract";
import { canonicalPasukCount } from "@/lib/reading/queries";
import { haftaraVariantVisibility } from "@/lib/minhag-preferences";
import type { PerekEntityReference } from "@/lib/tanahpedia/service";
import styles from "../page.module.css";

/**
 * The הפטרה section of a reading. Every
 * variant the source table distinguishes is rendered with its own
 * label — nothing is flattened to a single "default" reading. Variant
 * ranges render through the shared range resolver, so chapter/book
 * jumps and repeated concluding verses show exactly as read. Notes
 * carry the source-table provenance (וי"א alternatives, joined-parasha
 * rules, occasion exceptions).
 */
export function HaftaraVariants({
	haftarot,
	notes,
	entityRefsByPerek,
}: {
	haftarot: ParashaHaftara[];
	notes: string[];
	entityRefsByPerek: Record<number, PerekEntityReference[]>;
}) {
	const visibility = haftaraVariantVisibility(haftarot);
	return (
		<section
			className={styles.haftaraSection}
			aria-labelledby="haftara-heading"
		>
			<h2 id="haftara-heading" className={styles.haftaraHeading}>
				הפטרה
			</h2>
			{haftarot.map((aux) => {
				return (
					<div
						key={aux.id}
						className={styles.haftaraVariant}
						data-haftara-variant=""
						data-haftara-show-sefaradi={
							visibility.sefaradi.has(aux.id) ? "" : undefined
						}
						data-haftara-show-ashkenazi={
							visibility.ashkenazi.has(aux.id) ? "" : undefined
						}
						data-haftara-show-temani={
							visibility.temani.has(aux.id) ? "" : undefined
						}
					>
						<h3 className={styles.haftaraVariantHeading}>
							הפטרה - {aux.label}
						</h3>
						<p className={styles.haftaraRef}>
							{rangesRefSpans(aux.ranges).join(" + ")}
						</p>
						<SharedUnitText
							ranges={aux.ranges}
							entityRefsByPerek={entityRefsByPerek}
							pasukCount={canonicalPasukCount}
							scrollScope={aux.id}
							anchorScope={aux.id}
							modestPerekLabels
						/>
						{aux.note && (
							<p className={styles.haftaraNote}>{aux.note}</p>
						)}
					</div>
				);
			})}
			{notes.length > 0 && (
				<ul className={styles.parashaNotes}>
					{notes.map((note) => (
						<li key={note}>{note}</li>
					))}
				</ul>
			)}
		</section>
	);
}

/** The haftarot of a parasha, with the notes that belong to all of them. */
export function haftarahOf(unit: ReadingUnit) {
	const entry = getParashaEntry(unit.unitId);
	const joinedPair = PARASHA_JOINED_PAIRS.find((pair) =>
		pair.includes(unit.heading),
	);
	return {
		haftarot: entry.haftarot.filter(({ id }) =>
			unit.auxiliaryReadings?.some((aux) => aux.id === id),
		),
		notes: [
			...entry.notes,
			...(joinedPair
				? [`פרשה מחוברת (${joinedPair.join("-")}) - ${PARASHA_JOINED_NOTE}`]
				: []),
			PARASHA_CUSTOM_DEFAULT_NOTE,
		],
	};
}

/** The הפטרה section appended after a parasha's Torah reading. */
export function HaftaraSection({
	unit,
	entityRefsByPerek,
}: {
	unit: ReadingUnit;
	entityRefsByPerek: Record<number, PerekEntityReference[]>;
}) {
	return (
		<HaftaraVariants
			{...haftarahOf(unit)}
			entityRefsByPerek={entityRefsByPerek}
		/>
	);
}

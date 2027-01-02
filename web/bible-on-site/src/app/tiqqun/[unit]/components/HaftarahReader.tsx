"use client";

import { type ReactNode, useState, useSyncExternalStore } from "react";
import { ALL_MINHAGIM } from "@/lib/minhag-preferences";
import { getStoredReaderSettings } from "@/lib/reader-settings";
import styles from "../tiqqun.module.css";
import { Stage, subscribeReaderSettings } from "./TiqqunReader";

export interface HaftarahVariant {
	id: string;
	label: string;
	refSpan: string;
	customs: readonly string[];
	note?: string;
	/** Its scroll columns, already rendered. */
	columns: ReactNode;
}

/** A haftarah is a whole scroll, open somewhere in its middle. */
const ROLLED = 0.3;

/** The haftarah of one custom at a time, the saved one first. */
export function HaftarahReader({
	variants,
	notes,
}: {
	variants: HaftarahVariant[];
	notes: string[];
}) {
	const custom = useSyncExternalStore(
		subscribeReaderSettings,
		() => getStoredReaderSettings().haftaraCustom,
		/* istanbul ignore next: server snapshot */ () => ALL_MINHAGIM,
	);
	const [chosen, setChosen] = useState<string | null>(null);
	const { id: shown } =
		variants.find(({ id }) => id === chosen) ??
		variants.find(({ customs }) => customs.includes(custom)) ??
		variants[0];
	const shownNotes = [
		...variants.flatMap(({ id, note }) => (id === shown && note ? note : [])),
		...notes,
	];
	return (
		<section
			id="haftarah"
			className={styles.haftarah}
			aria-labelledby="haftarah-heading"
		>
			<h2 id="haftarah-heading" className={styles.scrollTitle}>
				הפטרה
			</h2>
			<div className={styles.aliyot}>
				<ul className={styles.aliyahList}>
					{variants.map(({ id, label, refSpan }) => (
						<li key={id}>
							<button
								type="button"
								aria-pressed={id === shown}
								onClick={() => setChosen(id)}
							>
								<b>{label}</b> {refSpan}
							</button>
						</li>
					))}
				</ul>
			</div>
			{variants.map(({ id, label, columns }) => (
				<div key={id} hidden={id !== shown}>
					<Stage
						label={`עמודי ההפטרה - ${label}`}
						rolledBefore={ROLLED}
						rolledAfter={ROLLED}
					>
						{columns}
					</Stage>
				</div>
			))}
			{shownNotes.length > 0 && (
				<ul className={styles.notes}>
					{shownNotes.map((note) => (
						<li key={note}>{note}</li>
					))}
				</ul>
			)}
		</section>
	);
}

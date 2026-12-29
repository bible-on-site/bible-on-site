"use client";

import { type ReactNode, useSyncExternalStore } from "react";
import {
	parseTiqqunSettings,
	readTiqqunSettings,
	saveTiqqunSettings,
	subscribeTiqqunSettings,
	TIQQUN_VIEWS,
	UNIT_START_ANCHOR,
} from "@/lib/tiqqun";
import styles from "../tiqqun.module.css";

/**
 * The parchment: both sides of every column are prerendered, and the
 * reader's choice only shows or hides them, so rows never re-flow.
 */
export function TiqqunReader({ children }: { children: ReactNode }) {
	const settings = parseTiqqunSettings(
		useSyncExternalStore(
			subscribeTiqqunSettings,
			readTiqqunSettings,
			/* istanbul ignore next: server snapshot */ () => null,
		),
	);
	return (
		<>
			<div className={styles.toolbar}>
				<fieldset className={styles.choice}>
					<legend className={styles.visuallyHidden}>תצוגה</legend>
					{TIQQUN_VIEWS.map(({ id, label }) => (
						<label key={id}>
							<input
								type="radio"
								name="tiqqun-view"
								checked={settings.view === id}
								onChange={() => saveTiqqunSettings({ view: id })}
								// A press before hydration already checked the radio, so
								// pressing it again fires a click but no change.
								onClick={() => saveTiqqunSettings({ view: id })}
							/>
							<span>{label}</span>
						</label>
					))}
				</fieldset>
				<a
					className={styles.toStart}
					href={`#${settings.view === "scroll" ? "written" : "pointed"}-${UNIT_START_ANCHOR}`}
				>
					לתחילת הפרשה
				</a>
			</div>
			<section
				className={styles.scroll}
				aria-label="עמודי ספר התורה"
				// Keyboard users scroll the parchment with the arrow keys.
				// biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable region
				tabIndex={0}
				data-view={settings.view}
			>
				{children}
			</section>
		</>
	);
}

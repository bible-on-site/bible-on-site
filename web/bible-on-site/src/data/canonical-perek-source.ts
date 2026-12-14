import { toLetters } from "gematry";
import catalog from "./db/client-catalog.generated.json";

/**
 * Canonical source reference such as "שמואל ב ה" or "עזרא נ א", built from
 * the lightweight client catalog — no scripture bodies are loaded.
 */
export function getCanonicalPerekSource(perekId: number): string {
	const volume = catalog.volumes.find(
		(v) => v.perekFrom <= perekId && v.perekTo >= perekId,
	);
	/* istanbul ignore next: catalog covers 1..929 */
	if (!volume) {
		throw new Error(`No volume found for perekId: ${perekId}`);
	}
	return `${volume.sourceName} ${toLetters(perekId - volume.perekFrom + 1)}`;
}

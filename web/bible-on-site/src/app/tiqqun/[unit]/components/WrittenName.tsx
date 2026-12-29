"use client";

import { useSyncExternalStore } from "react";
import { maskDivineNameText } from "@/lib/divine-name-masking";
import {
	getDivineNameMaskingServerSnapshot,
	getDivineNameMaskingSnapshot,
	subscribeDivineNameMasking,
} from "@/lib/divine-name-settings";
import { writtenLetters } from "@/lib/tiqqun";

/**
 * A divine name on the scroll side, honouring הסתר שם השם. Matching runs on
 * the pointed word: without vowels אל "to" and אל the name look the same.
 */
export function WrittenName({
	pointed,
	written,
}: {
	pointed: string;
	written: string;
}) {
	const settings = useSyncExternalStore(
		subscribeDivineNameMasking,
		getDivineNameMaskingSnapshot,
		getDivineNameMaskingServerSnapshot,
	);
	const masked = maskDivineNameText(pointed, settings);
	return <>{masked === pointed ? written : writtenLetters(masked)}</>;
}

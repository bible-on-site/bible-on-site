import { containsDivineName } from "@/lib/divine-name-masking";
import type { TaamimMode } from "@/lib/reader-settings";
import { taamimSegmentVariants } from "@/lib/taamim";
import { DivineNameText } from "./DivineNameText";
import { niqqudText } from "./niqqud-text";

export function renderReadingText(value: string, flags = "") {
	if (containsDivineName(value))
		return <DivineNameText value={value} flags={flags} />;
	return niqqudText(value, flags);
}

/**
 * Display-only עשרת הדברות variants. All three forms are pre-rendered and
 * the pre-paint reader-settings bootstrap chooses one through data-taamim,
 * so text and maqaf-dependent spacing never flash or rewrite after hydration.
 * Keys and word coordinates stay canonical.
 */
export function TaamimVariantText({
	perekId,
	pasuk,
	segmentIndex,
	value,
	flags,
}: {
	perekId: number;
	pasuk: number;
	segmentIndex: number;
	value: string;
	flags?: string;
}) {
	const variants = taamimSegmentVariants(perekId, pasuk, segmentIndex, value);
	return (
		<>
			{(Object.keys(variants) as TaamimMode[]).map((mode) => (
				<span key={mode} data-taamim-variant={mode}>
					{renderReadingText(
						variants[mode],
						variants[mode] === value ? flags : "",
					)}
				</span>
			))}
		</>
	);
}

/** A mode-dependent inter-segment space; absent when the visible word ends in maqaf. */
export function TaamimVariantSpace({
	perekId,
	pasuk,
	segmentIndex,
	value,
}: {
	perekId: number;
	pasuk: number;
	segmentIndex: number;
	value: string;
}) {
	const variants = taamimSegmentVariants(perekId, pasuk, segmentIndex, value);
	const endsWithMaqaf = (text: string) => text.at(-1) === "־";
	if (
		endsWithMaqaf(variants.meshulav) === endsWithMaqaf(variants.tachton) &&
		endsWithMaqaf(variants.meshulav) === endsWithMaqaf(variants.elyon)
	)
		return endsWithMaqaf(variants.meshulav) ? null : " ";
	return (
		<>
			{(Object.keys(variants) as TaamimMode[]).map((mode) =>
				endsWithMaqaf(variants[mode]) ? null : (
					<span key={mode} data-taamim-variant={mode}>
						{" "}
					</span>
				),
			)}
		</>
	);
}

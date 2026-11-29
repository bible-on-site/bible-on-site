/**
 * Reader minhag preferences (issue #3883). The ids are the published
 * catalogue identifiers — Hebrew custom names in the aliyah boundary
 * catalogue and the source table's ASCII custom keys for Haftarot.
 * `all` is the reader-facing default, not a catalogue custom.
 */
export const ALL_MINHAGIM = "all" as const;

export const ALIYAH_MINHAG_OPTIONS = [
	{ id: 'חב"ד', label: 'חב"ד', attribute: "chabad" },
	{ id: "עדות המזרח", label: "עדות המזרח", attribute: "edot-hamizrah" },
	{ id: "אשכנז", label: "אשכנז", attribute: "ashkenaz" },
] as const;

export type AliyahMinhagId = (typeof ALIYAH_MINHAG_OPTIONS)[number]["id"];
export type AliyahMinhagPreference = typeof ALL_MINHAGIM | AliyahMinhagId;

export const HAFTARA_MINHAG_OPTIONS = [
	{ id: "sefaradi", label: "ספרדים" },
	{ id: "ashkenazi", label: "אשכנזים" },
	{ id: "temani", label: "תימנים" },
] as const;

export type HaftaraMinhagId = (typeof HAFTARA_MINHAG_OPTIONS)[number]["id"];
export type HaftaraMinhagPreference = typeof ALL_MINHAGIM | HaftaraMinhagId;

export function isAliyahMinhagPreference(
	value: unknown,
): value is AliyahMinhagPreference {
	return (
		value === ALL_MINHAGIM ||
		ALIYAH_MINHAG_OPTIONS.some((option) => option.id === value)
	);
}

export function isHaftaraMinhagPreference(
	value: unknown,
): value is HaftaraMinhagPreference {
	return (
		value === ALL_MINHAGIM ||
		HAFTARA_MINHAG_OPTIONS.some((option) => option.id === value)
	);
}

/** `data-aliyah-custom-*` attributes for the custom variants a marker represents. */
export function aliyahVariantDataAttributes(
	variantIds: readonly string[] | undefined,
): Record<string, string> {
	const ids = new Set(variantIds ?? []);
	return Object.fromEntries(
		ALIYAH_MINHAG_OPTIONS.filter((option) => ids.has(option.id)).map(
			(option) => [`data-aliyah-custom-${option.attribute}`, ""],
		),
	);
}

/**
 * Which Haftarah variant ids a selected custom renders. A variant shared
 * by several communities matches each of them. When a catalogue ever has
 * no explicit match, its published variants remain available together
 * rather than leaving the reader with an empty reading.
 */
export function haftaraVariantVisibility(
	variants: readonly { id: string; customs: readonly string[] }[],
): Record<HaftaraMinhagId, Set<string>> {
	const allIds = variants.map((variant) => variant.id);
	return Object.fromEntries(
		HAFTARA_MINHAG_OPTIONS.map((option) => {
			const matches = variants
				.filter((variant) => variant.customs.includes(option.id))
				.map((variant) => variant.id);
			return [option.id, new Set(matches.length > 0 ? matches : allIds)];
		}),
	) as Record<HaftaraMinhagId, Set<string>>;
}

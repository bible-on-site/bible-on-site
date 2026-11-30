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

/** The structured per-layer division detail carried inside a merged marker. */
export interface AliyahDetailLayer {
	/** `"{reading}:{scheme}[:{variant}]"` layer key. */
	key: string;
	includesBaseLayer?: boolean;
	variantIds?: readonly string[];
	fallbackCustomIds?: readonly string[];
}

/**
 * Whether one constituent division detail still describes a marker under
 * the saved aliyah custom. Base layers rely on their explicit fallback
 * list: an empty list means every published custom substitutes its own
 * division, while undefined belongs to legacy/unclassified fixtures and
 * stays visible rather than dropping information. An explicitly exempt
 * deep-linked or clicked layer stays described even when it differs from
 * the saved custom — the exemption intentionally reveals that layer.
 */
export function aliyahDetailLayerVisible(
	layer: AliyahDetailLayer,
	preference: AliyahMinhagPreference,
	exemptKey?: string | null,
): boolean {
	if (preference === ALL_MINHAGIM) return true;
	if (exemptKey != null && layer.key === exemptKey) return true;
	if (layer.variantIds != null) return layer.variantIds.includes(preference);
	if (layer.includesBaseLayer) {
		return (
			layer.fallbackCustomIds == null ||
			layer.fallbackCustomIds.includes(preference)
		);
	}
	return true;
}

/** Filter structured marker detail layers with `aliyahDetailLayerVisible`. */
export function filterAliyahDetailLayers<T extends AliyahDetailLayer>(
	layers: readonly T[],
	preference: AliyahMinhagPreference,
	exemptKey?: string | null,
): T[] {
	return layers.filter((layer) =>
		aliyahDetailLayerVisible(layer, preference, exemptKey),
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

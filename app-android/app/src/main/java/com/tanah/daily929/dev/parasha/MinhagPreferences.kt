package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore

/** One selectable minhag option pairing its persisted identifier with its Hebrew label. */
data class MinhagOption(
    /** Persisted preference identifier (migration-critical). */
    val id: String,
    /** User-facing Hebrew picker label. */
    val label: String,
)

/**
 * Shared validation and filtering for Torah aliyah and Haftarah minhag choices,
 * mirroring the normative specification in `preferences-and-sync.md` and
 * `division-readers.md`.
 */
object MinhagPreferences {
    /** Normative preference key for the selected aliyah division custom. */
    const val KEY_ALIYAH_CUSTOM = "aliyahCustom"

    /** Normative preference key for the selected Haftarah custom. */
    const val KEY_HAFTARA_CUSTOM = "haftaraCustom"

    /** Default identifier showing all published customs/variants. */
    const val ALL_CUSTOMS = "all"

    /** Aliyah custom identifier: Chabad. */
    const val ALIYAH_CHABAD = "חב\"ד"

    /** Aliyah custom identifier: Edot HaMizrah. */
    const val ALIYAH_EDOT_HAMIZRAH = "עדות המזרח"

    /** Aliyah custom identifier: Ashkenaz. */
    const val ALIYAH_ASHKENAZ = "אשכנז"

    /** Haftarah custom identifier: Sefaradi. */
    const val HAFTARA_SEFARADI = "sefaradi"

    /** Haftarah custom identifier: Ashkenazi. */
    const val HAFTARA_ASHKENAZI = "ashkenazi"

    /** Haftarah custom identifier: Temani. */
    const val HAFTARA_TEMANI = "temani"

    private const val LABEL_ALL_CUSTOMS = "כל המנהגים"
    private const val LABEL_SEFARADIM = "ספרדים"
    private const val LABEL_ASHKENAZIM = "אשכנזים"
    private const val LABEL_TEMANIM = "תימנים"
    private const val HAFTARA_PREFIX = "haftara-"

    /** Ordered aliyah custom options (`כל המנהגים` plus the three published customs). */
    val aliyahOptions: List<MinhagOption> = listOf(
        MinhagOption(ALL_CUSTOMS, LABEL_ALL_CUSTOMS),
        MinhagOption(ALIYAH_CHABAD, ALIYAH_CHABAD),
        MinhagOption(ALIYAH_EDOT_HAMIZRAH, ALIYAH_EDOT_HAMIZRAH),
        MinhagOption(ALIYAH_ASHKENAZ, ALIYAH_ASHKENAZ),
    )

    /** Ordered Haftarah custom options (`כל המנהגים`, `ספרדים`, `אשכנזים`, `תימנים`). */
    val haftaraOptions: List<MinhagOption> = listOf(
        MinhagOption(ALL_CUSTOMS, LABEL_ALL_CUSTOMS),
        MinhagOption(HAFTARA_SEFARADI, LABEL_SEFARADIM),
        MinhagOption(HAFTARA_ASHKENAZI, LABEL_ASHKENAZIM),
        MinhagOption(HAFTARA_TEMANI, LABEL_TEMANIM),
    )

    /** Published non-default aliyah custom identifiers in canonical order. */
    val specificAliyahCustomIds: List<String> = listOf(
        ALIYAH_CHABAD,
        ALIYAH_EDOT_HAMIZRAH,
        ALIYAH_ASHKENAZ,
    )

    private val acceptedAliyahIds: Set<String> = aliyahOptions.mapTo(mutableSetOf()) { it.id }
    private val acceptedHaftaraIds: Set<String> = haftaraOptions.mapTo(mutableSetOf()) { it.id }

    /** Normalizes any stored or user-supplied aliyah custom value; invalid values fall back to `all`. */
    fun normalizeAliyahCustom(value: String?): String =
        if (value != null && value in acceptedAliyahIds) value else ALL_CUSTOMS

    /** Normalizes any stored or user-supplied Haftarah custom value; invalid values fall back to `all`. */
    fun normalizeHaftaraCustom(value: String?): String =
        if (value != null && value in acceptedHaftaraIds) value else ALL_CUSTOMS

    /**
     * Returns the Haftarah readings visible for [custom]. Shared variants whose
     * id names multiple customs (for example `haftara-sefaradi-temani`) match
     * each named custom. When a parasha publishes no variant for [custom], all
     * published variants stay visible as the documented fallback.
     */
    fun visibleHaftarot(haftarot: List<AuxiliaryReading>, custom: String): List<AuxiliaryReading> {
        val normalized = normalizeHaftaraCustom(custom)
        if (normalized == ALL_CUSTOMS) {
            return haftarot
        }
        val matches = haftarot.filter { normalized in haftaraCustomsOf(it.id) }
        return matches.ifEmpty { haftarot }
    }

    /**
     * Chooses the single Haftarah scroll variant to open. An explicit in-session
     * choice wins while it still exists; otherwise the persisted custom picks the
     * first variant that names it, and `all` or an unmatched custom opens the
     * first published variant, matching the website reader.
     */
    fun selectedHaftarahScrollId(variantIds: List<String>, chosenId: String?, custom: String): String? {
        if (chosenId != null && chosenId in variantIds) return chosenId
        val normalized = normalizeHaftaraCustom(custom)
        val customMatch = if (normalized == ALL_CUSTOMS) {
            null
        } else {
            variantIds.firstOrNull { normalized in haftaraCustomsOf(it) }
        }
        return customMatch ?: variantIds.firstOrNull()
    }

    /**
     * Selects the aliyah division layers represented by [custom], independently
     * per `(readingId, schemeId)`: a matching custom substitute wins; otherwise
     * the common base layer renders when the catalogue lists [custom] in its
     * fallback set (or when `fallbackCustomIds` is null for legacy/unclassified data).
     */
    fun visibleAliyahLayers(layers: List<AliyahLayer>, custom: String): List<AliyahLayer> {
        val normalized = normalizeAliyahCustom(custom)
        if (normalized == ALL_CUSTOMS) {
            return layers
        }
        val visible = mutableListOf<AliyahLayer>()
        for ((_, group) in layers.groupBy { it.readingId to it.schemeId }) {
            val matches = group.filter { it.customId == normalized }
            if (matches.isNotEmpty()) {
                visible.addAll(matches)
            } else {
                val fallback = group.firstOrNull { layer ->
                    layer.customId == null &&
                        (layer.fallbackCustomIds == null || normalized in layer.fallbackCustomIds)
                }
                if (fallback != null) {
                    visible.add(fallback)
                }
            }
        }
        return visible
    }

    /** Extracts the custom tokens carried by a Haftarah auxiliary id. */
    internal fun haftaraCustomsOf(id: String): List<String> =
        if (id.startsWith(HAFTARA_PREFIX)) {
            id.removePrefix(HAFTARA_PREFIX).split('-').filter { it.isNotEmpty() }
        } else {
            emptyList()
        }
}

/**
 * Durable preference accessor for `aliyahCustom` and `haftaraCustom` backed by
 * the shared [PreferenceKeyValueStore] so values persist across launches and
 * stay compatible with upgraded MAUI installs.
 */
class ParashaCustomPreferences(
    private val store: PreferenceKeyValueStore,
) {
    /** Selected aliyah custom (`all`, `חב"ד`, `עדות המזרח`, or `אשכנז`). */
    var aliyahCustom: String
        get() = MinhagPreferences.normalizeAliyahCustom(
            store.getString(MinhagPreferences.KEY_ALIYAH_CUSTOM, MinhagPreferences.ALL_CUSTOMS),
        )
        set(value) {
            store.putString(MinhagPreferences.KEY_ALIYAH_CUSTOM, MinhagPreferences.normalizeAliyahCustom(value))
        }

    /** Selected Haftarah custom (`all`, `sefaradi`, `ashkenazi`, or `temani`). */
    var haftaraCustom: String
        get() = MinhagPreferences.normalizeHaftaraCustom(
            store.getString(MinhagPreferences.KEY_HAFTARA_CUSTOM, MinhagPreferences.ALL_CUSTOMS),
        )
        set(value) {
            store.putString(MinhagPreferences.KEY_HAFTARA_CUSTOM, MinhagPreferences.normalizeHaftaraCustom(value))
        }
}

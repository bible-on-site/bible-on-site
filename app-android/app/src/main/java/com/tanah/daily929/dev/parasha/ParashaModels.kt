package com.tanah.daily929.dev.parasha

/**
 * Inclusive canonical scripture bounds — the shared reading-unit contract's
 * `ScriptureRange` (version 1). Coordinates use the global canonical perek id
 * (1–929) plus a 1-based pasuk; segment indexes are optional 0-based
 * intra-pasuk bounds (used by Masoretic breaks, null for parasha/haftarah).
 */
data class ScriptureRange(
    /** Global canonical starting perek id (1–929). */
    val startPerekId: Int,
    /** 1-based starting pasuk number inside [startPerekId]. */
    val startPasuk: Int,
    /** Optional 0-based starting segment index, null for whole-pasuk bounds. */
    val startSegmentIndex: Int? = null,
    /** Global canonical ending perek id (1–929). */
    val endPerekId: Int,
    /** 1-based ending pasuk number inside [endPerekId]. */
    val endPasuk: Int,
    /** Optional 0-based ending segment index, null for whole-pasuk bounds. */
    val endSegmentIndex: Int? = null,
) {
    /** Whether the inclusive range contains the given canonical [perekId] and [pasuk]. */
    fun containsPasuk(perekId: Int, pasuk: Int): Boolean {
        val afterStart = perekId > startPerekId || (perekId == startPerekId && pasuk >= startPasuk)
        val beforeEnd = perekId < endPerekId || (perekId == endPerekId && pasuk <= endPasuk)
        return afterStart && beforeEnd
    }

    /**
     * Segment-aware point containment, mirroring the shared reading contract:
     * an unspecified start segment means segment 0 and an unspecified end
     * segment means the pasuk's last segment.
     */
    fun containsCoordinate(perekId: Int, pasuk: Int, segmentIndex: Int): Boolean {
        val afterStart = perekId > startPerekId ||
            (
                perekId == startPerekId &&
                    (pasuk > startPasuk || (pasuk == startPasuk && segmentIndex >= (startSegmentIndex ?: 0)))
                )
        val beforeEnd = perekId < endPerekId ||
            (
                perekId == endPerekId &&
                    (pasuk < endPasuk || (pasuk == endPasuk && segmentIndex <= (endSegmentIndex ?: Int.MAX_VALUE)))
                )
        return afterStart && beforeEnd
    }

    /**
     * Returns the inclusive `(startPasuk, endPasuk)` bounds this range contributes
     * inside [perekId], or null when [perekId] lies outside the range.
     */
    fun pasukBoundsForPerek(perekId: Int): IntRange? {
        if (perekId < startPerekId || perekId > endPerekId) {
            return null
        }
        val start = if (perekId == startPerekId) startPasuk else 1
        val end = if (perekId == endPerekId) endPasuk else Int.MAX_VALUE
        return start..end
    }

    /** Ordered global canonical perek ids covered by this range. */
    fun perekIds(): List<Int> =
        if (endPerekId >= startPerekId) (startPerekId..endPerekId).toList() else emptyList()
}

/**
 * An ordered auxiliary reading attached to a parasha unit — a Haftarah custom
 * variant. Variants (`ספרדים` / `אשכנזים` / `תימנים`) are never flattened: each
 * keeps its own id, conjunctive label, and ordered range list.
 */
data class AuxiliaryReading(
    /** Stable variant identifier, for example `haftara-sefaradi-temani`. */
    val id: String,
    /** Hebrew display label, for example `ספרדים ותימנים`. */
    val label: String,
    /** Ordered scripture ranges (may jump perakim/sefarim or repeat pesukim). */
    val ranges: List<ScriptureRange>,
    /** Variant-specific editorial note when the curated source carries one. */
    val note: String? = null,
)

/** One inclusive aliyah boundary in a parasha reading layer. */
data class AliyahBoundary(
    /** 1-based ordinal within the scheme. */
    val ordinal: Int,
    /** Role token (`aliyah` or `maftir`). */
    val role: String,
    /** Hebrew aliyah label (for example `ראשון`, `שני`, `מפטיר`). */
    val label: String,
    /** Canonical perek id where this aliyah starts. */
    val startPerekId: Int,
    /** 1-based pasuk number where this aliyah starts. */
    val startPasuk: Int,
)

/** One complete aliyah division layer: base scheme or a custom substitute. */
data class AliyahLayer(
    /** Reading identifier (`tanah_parasha_reading.id`). */
    val readingId: String,
    /** Reading kind (`standalone` or `joined`). */
    val readingKind: String,
    /** Hebrew context label — `פרשת …` standalone or the joined pair's names. */
    val readingLabel: String,
    /** Applicability note when a joined reading is restricted, null otherwise. */
    val applicability: String?,
    /** Scheme identifier (`tanah_parasha_aliyah_scheme.id`). */
    val schemeId: String,
    /** Hebrew scheme label (for example `שבת`, `חול`). */
    val schemeLabel: String,
    /** Custom identifier for substitute layers, null for the common base layer. */
    val customId: String?,
    /** Hebrew custom label for substitute layers, null for the common base layer. */
    val customLabel: String?,
    /**
     * Published customs the common base division represents; null marks
     * legacy/unclassified data that stays visible for every custom.
     */
    val fallbackCustomIds: List<String>?,
    /** Ordered inclusive aliyah start boundaries for this layer. */
    val boundaries: List<AliyahBoundary>,
)

/**
 * One weekly Torah parasha unit (`פרשה על הפרק`). Joined pairs keep separate
 * unit identities and carry their own joined aliyah layers.
 */
data class ParashaUnit(
    /** Stable contiguous id within the parasha division (1–54). */
    val unitId: Int,
    /** Canonical website slug — the hyphen-joined Hebrew parasha name. */
    val slug: String,
    /** Id of the owning Torah sefer (1–5). */
    val seferId: Int,
    /** Canonical Hebrew name of the owning Torah sefer. */
    val seferName: String,
    /** 1-based order inside the owning sefer. */
    val order: Int,
    /** Display parasha heading, for example `בראשית` or `לך לך`. */
    val heading: String,
    /** Single contiguous primary Torah reading range. */
    val torahRange: ScriptureRange,
    /** Ordered Haftarah custom variants (never merged). */
    val haftarot: List<AuxiliaryReading>,
    /** Published aliyah division layers (base schemes plus custom substitutes). */
    val aliyahLayers: List<AliyahLayer>,
)

/** One Torah sefer section grouping its weekly parashiyot in canonical order. */
data class ParashaSeferGroup(
    /** Torah sefer id (1–5). */
    val seferId: Int,
    /** Canonical Hebrew sefer name. */
    val seferName: String,
    /** Ordered parasha units belonging to this sefer. */
    val units: List<ParashaUnit>,
)

/**
 * Immutable in-memory catalog of the 54 weekly Torah parasha units loaded from
 * the bundled Tanah database.
 */
class ParashaCatalog(
    /** All loaded parasha units in canonical order. */
    val units: List<ParashaUnit>,
    /** Resolved special-day readings in curated order. */
    val specialDays: List<SpecialDayReading> = emptyList(),
) {
    private val indexById: Map<Int, Int> = units.withIndex().associate { (index, unit) -> unit.unitId to index }
    private val specialDayBySlug: Map<String, SpecialDayReading> = specialDays.associateBy { it.occasion.slug }
    private val unitsByPerekId: Map<Int, List<ParashaUnit>> = buildMap {
        for (unit in units) {
            for (perekId in unit.torahRange.perekIds()) {
                val bucket = getOrPut(perekId) { mutableListOf() } as MutableList<ParashaUnit>
                bucket.add(unit)
            }
        }
    }

    /** Whether the catalog contains at least one parasha unit. */
    val isAvailable: Boolean get() = units.isNotEmpty()

    /** Finds a parasha unit by its stable [unitId], or null when absent. */
    fun getParasha(unitId: Int): ParashaUnit? = indexById[unitId]?.let(units::get)

    /** Returns `(previous, next)` adjacent parashiyot in canonical order. */
    fun adjacentUnits(unitId: Int): Pair<ParashaUnit?, ParashaUnit?> {
        val index = indexById[unitId] ?: return null to null
        val prev = units.getOrNull(index - 1)
        val next = units.getOrNull(index + 1)
        return prev to next
    }

    /** Resolves the parasha whose primary Torah range contains ([perekId], [pasuk]). */
    fun parashaContainingPasuk(perekId: Int, pasuk: Int): ParashaUnit? =
        unitsByPerekId[perekId]?.firstOrNull { unit -> unit.torahRange.containsPasuk(perekId, pasuk) }

    /** Resolves the reader's resume unit from the first pasuk of the last learnt perek. */
    fun initialUnit(lastLearntPerek: Int?): ParashaUnit? {
        val perekId = lastLearntPerek ?: return units.firstOrNull()
        return parashaContainingPasuk(perekId, pasuk = 1) ?: units.firstOrNull()
    }

    /**
     * Resolves a reader target in the reference order: explicit unit id, then
     * the parasha containing [targetPerekId]'s first pasuk, then the
     * last-learnt resume unit.
     */
    fun resolveUnit(unitId: Int? = null, targetPerekId: Int? = null, lastLearntPerek: Int? = null): ParashaUnit? =
        unitId?.let(::getParasha)
            ?: targetPerekId?.let { parashaContainingPasuk(it, pasuk = 1) }
            ?: initialUnit(lastLearntPerek)

    /** Finds a special day by its canonical shared slug, or null when absent. */
    fun specialDay(slug: String): SpecialDayReading? = specialDayBySlug[slug]

    /** Groups special days by their curated landing-page group while preserving authored order. */
    fun specialDayGroups(): List<SpecialDayGroup> =
        specialDays.groupBy { it.occasion.group }.map { (group, readings) ->
            SpecialDayGroup(name = group, readings = readings)
        }

    /** Groups all units by their owning Torah sefer while preserving canonical order. */
    fun seferGroups(): List<ParashaSeferGroup> =
        units.groupBy { it.seferId }.map { (seferId, group) ->
            ParashaSeferGroup(
                seferId = seferId,
                seferName = group.first().seferName,
                units = group,
            )
        }
}

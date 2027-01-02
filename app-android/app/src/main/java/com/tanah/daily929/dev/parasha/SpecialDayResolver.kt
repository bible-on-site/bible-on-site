package com.tanah.daily929.dev.parasha

/** Raw aliyah row loaded from the special-day tables before cross-division scroll resolution. */
internal data class SpecialDayAliyahSource(
    val ordinal: Int,
    val role: String,
    val label: String,
    val rawScroll: Int,
    val range: ScriptureRange,
)

/** Raw division row loaded from the special-day tables before cross-division scroll resolution. */
internal data class SpecialDayDivisionSource(
    val id: String,
    val label: String,
    val customs: List<String>,
    val source: String,
    val aliyot: List<SpecialDayAliyahSource>,
)

/** Pure port of the website's special-day scroll-opening and range-merging algorithm. */
internal object SpecialDayResolver {
    /** Resolves authored 1-based openings to the displayed 0-based scroll set. */
    fun resolve(
        occasion: SpecialDayOccasion,
        divisions: List<SpecialDayDivisionSource>,
        pasukCountOf: (Int) -> Int?,
    ): SpecialDayReading {
        val openings = divisions
            .map { division ->
                division.aliyot.filterIndexed { index, aliyah ->
                    index == 0 || aliyah.rawScroll != division.aliyot[index - 1].rawScroll
                }
            }
            .fold(emptyList<SpecialDayAliyahSource>()) { mostScrolls, next ->
                if (next.size > mostScrolls.size) next else mostScrolls
            }
        val scrollRanges = List(openings.size) { mutableListOf<ScriptureRange>() }
        val resolvedDivisions = divisions.map { division ->
            TiqqunDivision(
                id = division.id,
                label = division.label,
                customs = division.customs,
                source = division.source,
                aliyot = division.aliyot.map { aliyah ->
                    val scroll = if (openings.isEmpty()) {
                        null
                    } else {
                        nearestScroll(aliyah.range, openings).also { index ->
                            scrollRanges[index].add(aliyah.range)
                        }
                    }
                    TiqqunAliyah(
                        ordinal = aliyah.ordinal,
                        role = aliyah.role,
                        label = aliyah.label,
                        range = aliyah.range,
                        scroll = scroll,
                    )
                },
            )
        }
        return SpecialDayReading(
            occasion = occasion,
            scrolls = scrollRanges.map { ranges -> mergeRanges(ranges, pasukCountOf) },
            divisions = resolvedDivisions,
        )
    }

    /** Chooses the scroll opening nearest to [range]; a tie keeps the earlier opening. */
    private fun nearestScroll(range: ScriptureRange, openings: List<SpecialDayAliyahSource>): Int {
        val distances = openings.map { opening ->
            kotlin.math.abs(range.startPerekId - opening.range.startPerekId)
        }
        val minimum = distances.min()
        return distances.indexOf(minimum)
    }

    /**
     * Merges overlapping or immediately adjacent canonical ranges. Adjacency across a perek
     * boundary uses the canonical pasuk count, preserving intentional repeats elsewhere.
     */
    fun mergeRanges(
        ranges: List<ScriptureRange>,
        pasukCountOf: (Int) -> Int?,
    ): List<ScriptureRange> {
        val sorted = ranges.sortedWith { left, right ->
            comparePositions(left.startPerekId, left.startPasuk, right.startPerekId, right.startPasuk)
        }
        val merged = mutableListOf<ScriptureRange>()
        for (range in sorted) {
            val last = merged.lastOrNull()
            if (
                last == null ||
                (
                    comparePositions(range.startPerekId, range.startPasuk, last.endPerekId, last.endPasuk) > 0 &&
                        !follows(range.startPerekId, range.startPasuk, last.endPerekId, last.endPasuk, pasukCountOf)
                    )
            ) {
                merged.add(range)
            } else if (comparePositions(range.endPerekId, range.endPasuk, last.endPerekId, last.endPasuk) > 0) {
                merged[merged.lastIndex] = last.copy(endPerekId = range.endPerekId, endPasuk = range.endPasuk)
            }
        }
        return merged
    }

    /** Whether the coordinate (perek, pasuk) follows (lastPerek, lastPasuk) with no gap. */
    private fun follows(
        perekId: Int,
        pasuk: Int,
        lastPerekId: Int,
        lastPasuk: Int,
        pasukCountOf: (Int) -> Int?,
    ): Boolean = when {
        perekId == lastPerekId -> pasuk == lastPasuk + 1
        perekId == lastPerekId + 1 -> {
            val lastCount = pasukCountOf(lastPerekId)
            lastCount != null && lastPasuk == lastCount && pasuk == 1
        }
        else -> false
    }

    /** Lexicographic canonical-position comparison matching the website comparator's whole-pasuk use. */
    internal fun comparePositions(leftPerek: Int, leftPasuk: Int, rightPerek: Int, rightPasuk: Int): Int =
        when {
            leftPerek != rightPerek -> leftPerek.compareTo(rightPerek)
            else -> leftPasuk.compareTo(rightPasuk)
        }
}

/** Exact website division choice: explicit choice, then the user's custom, then the first division. */
internal fun selectTiqqunDivision(
    divisions: List<TiqqunDivision>,
    chosenDivisionId: String?,
    custom: String,
): TiqqunDivision? = divisions.firstOrNull { it.id == chosenDivisionId }
    ?: divisions.firstOrNull { custom in it.customs }
    ?: divisions.firstOrNull()

/** 0-based displayed scroll number to the website's Hebrew ordinal title. */
internal fun tiqqunScrollTitle(scrollIndex: Int): String {
    val ordinals = listOf("ראשון", "שני", "שלישי")
    return "ספר ${ordinals[scrollIndex]}"
}

/**
 * Website title rule for one scroll actually used by the active division: its ordinal is the
 * scroll's place in the division's first-use order, shifted by the number of earlier synagogue
 * scrolls already used for the weekly parasha.
 */
internal fun specialDayScrollTitle(scrollIndex: Int, inUse: List<Int>, titleOffset: Int?): String? {
    if (titleOffset == null) return null
    val place = inUse.indexOf(scrollIndex)
    return if (place < 0) null else tiqqunScrollTitle(place + titleOffset)
}

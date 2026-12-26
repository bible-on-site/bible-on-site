package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.reader.data.Pasuk

/** One ordered display row inside the native Parasha reader. */
sealed interface ParashaDisplayRow {
    /** Stable key for Compose `LazyColumn` item identity. */
    val key: String

    /** Major section header (`תורה` or `הפטרה - <custom>`). */
    data class SectionHeader(
        override val key: String,
        /** Hebrew section heading. */
        val title: String,
        /** Whether this section starts a Haftarah reading. */
        val isHaftara: Boolean,
        /** Optional canonical range summary for this section. */
        val rangeSummary: String = "",
    ) : ParashaDisplayRow

    /** Canonical perek subheader inside a reading section. */
    data class PerekHeader(
        override val key: String,
        /** Canonical perek id (1–929). */
        val perekId: Int,
        /** Canonical Hebrew source label (for example `בראשית א`). */
        val label: String,
    ) : ParashaDisplayRow

    /** Aliyah boundary marker row placed immediately before its starting pasuk. */
    data class AliyahMarker(
        override val key: String,
        /** Formatted Hebrew marker text (`ראשון · שבת`, `שישי · מנהג חב"ד · שבת`, etc.). */
        val text: String,
    ) : ParashaDisplayRow

    /** One rendered pasuk clipped to the active reading range. */
    data class PasukRow(
        override val key: String,
        /** Canonical perek id (1–929). */
        val perekId: Int,
        /** The pasuk to render. */
        val pasuk: Pasuk,
        /** Null for the primary Torah reading; the Haftarah variant id for auxiliary readings. */
        val readingScope: String?,
    ) : ParashaDisplayRow
}

/**
 * Pure transform from a [ParashaUnit] and active minhag selections to ordered
 * [ParashaDisplayRow] items plus canonical Hebrew range labels, mirroring
 * `ParashaUnitText.cs`.
 */
object ParashaDisplayBuilder {

    private const val SECTION_TORAH = "תורה"
    private const val SECTION_HAFTARA_PREFIX = "הפטרה - "
    private const val READING_KIND_JOINED = "joined"
    private const val ALT_KEY_PREFIX = "alt-"
    private const val MINHAG_PREFIX = "מנהג "
    private const val DOT_SEPARATOR = " · "
    private const val PLUS_SEPARATOR = " + "

    /**
     * Builds the ordered display rows for [unit]: Torah section first with
     * merged aliyah boundary markers for [aliyahCustom], followed by each
     * visible Haftarah custom variant for [haftaraCustom].
     */
    fun buildRows(
        unit: ParashaUnit,
        catalog: PerekCatalog?,
        aliyahCustom: String,
        haftaraCustom: String,
        loadPasukim: (Int) -> List<Pasuk>,
    ): List<ParashaDisplayRow> {
        val rows = mutableListOf<ParashaDisplayRow>()
        val pasukimCache = mutableMapOf<Int, List<Pasuk>>()
        val aliyahMarkers = buildAliyahMarkers(unit.aliyahLayers, aliyahCustom)
        val torahSummary = rangeLabel(unit.torahRange, catalog)
        rows.add(
            ParashaDisplayRow.SectionHeader(
                key = "section-torah-${unit.unitId}",
                title = SECTION_TORAH,
                isHaftara = false,
                rangeSummary = torahSummary,
            ),
        )
        appendRangeRows(
            rows = rows,
            range = unit.torahRange,
            readingScope = null,
            sectionKey = "torah",
            catalog = catalog,
            aliyahMarkers = aliyahMarkers,
            pasukimCache = pasukimCache,
            loadPasukim = loadPasukim,
        )
        for ((haftaraIndex, haftara) in MinhagPreferences.visibleHaftarot(unit.haftarot, haftaraCustom).withIndex()) {
            val summary = haftara.ranges.joinToString(", ") { rangeLabel(it, catalog) }
            rows.add(
                ParashaDisplayRow.SectionHeader(
                    key = "section-haftara-${unit.unitId}-$haftaraIndex-${haftara.id}",
                    title = "$SECTION_HAFTARA_PREFIX${haftara.label}",
                    isHaftara = true,
                    rangeSummary = summary,
                ),
            )
            for ((rangeIndex, range) in haftara.ranges.withIndex()) {
                appendRangeRows(
                    rows = rows,
                    range = range,
                    readingScope = haftara.id,
                    sectionKey = "haftara-$haftaraIndex-$rangeIndex",
                    catalog = catalog,
                    aliyahMarkers = aliyahMarkers,
                    pasukimCache = pasukimCache,
                    loadPasukim = loadPasukim,
                )
            }
        }
        return rows
    }

    /**
     * Formats [range] in canonical Hebrew source references using plain Hebrew
     * letters and ASCII hyphen `-`: `בראשית א א`, `בראשית א א-ח`,
     * `בראשית א א - ו ח`, or `ישעיהו מב ה - ירמיהו ב ג`.
     */
    fun rangeLabel(range: ScriptureRange, catalog: PerekCatalog?): String {
        val startSource = if (catalog != null && range.startPerekId > 0 && range.endPerekId > 0) {
            catalog.perekSource(range.startPerekId).orEmpty()
        } else {
            ""
        }
        return if (startSource.isEmpty() || catalog == null) {
            ""
        } else if (range.startPerekId == range.endPerekId) {
            val startPasukText = Gematria.toLetters(range.startPasuk)
            if (range.startPasuk == range.endPasuk) {
                "$startSource $startPasukText"
            } else {
                "$startSource $startPasukText-${Gematria.toLetters(range.endPasuk)}"
            }
        } else {
            val start = "$startSource ${Gematria.toLetters(range.startPasuk)}"
            val startPerek = catalog.getPerek(range.startPerekId)
            val endPerek = catalog.getPerek(range.endPerekId)
            val sameSefer = startPerek != null &&
                endPerek != null &&
                startPerek.seferName == endPerek.seferName &&
                startPerek.additional == endPerek.additional
            val endRef = if (sameSefer) {
                Gematria.toLetters(endPerek.perekNumber)
            } else {
                catalog.perekSource(range.endPerekId).orEmpty()
            }
            "$start - $endRef ${Gematria.toLetters(range.endPasuk)}"
        }
    }

    /** Formats the visible tag for one [AliyahLayer] (custom, joined context, applicability, scheme). */
    internal fun aliyahLayerTag(layer: AliyahLayer): String {
        val parts = mutableListOf<String>()
        val customLabel = layer.customLabel
        if (customLabel != null) {
            parts.add(
                if (layer.customId?.startsWith(ALT_KEY_PREFIX) == true) {
                    customLabel
                } else {
                    "$MINHAG_PREFIX$customLabel"
                },
            )
        }
        if (layer.readingKind == READING_KIND_JOINED) {
            parts.add(
                if (layer.applicability.isNullOrEmpty()) {
                    layer.readingLabel
                } else {
                    "${layer.readingLabel} (${layer.applicability})"
                },
            )
        }
        parts.add(layer.schemeLabel)
        return parts.joinToString(DOT_SEPARATOR)
    }

    private fun buildAliyahMarkers(
        layers: List<AliyahLayer>,
        aliyahCustom: String,
    ): Map<Pair<Int, Int>, List<String>> {
        val markerParts = LinkedHashMap<Pair<Int, Int>, MutableList<AliyahMarkerPart>>()
        for (layer in MinhagPreferences.visibleAliyahLayers(layers, aliyahCustom)) {
            val tag = aliyahLayerTag(layer)
            val layerKey = "${layer.readingId}:${layer.schemeId}"
            val isVariant = layer.customId != null
            for (boundary in layer.boundaries) {
                val key = boundary.startPerekId to boundary.startPasuk
                val parts = markerParts.getOrPut(key) { mutableListOf() }
                val part = AliyahMarkerPart(boundary.label, boundary.role, tag, isVariant, layerKey)
                if (part !in parts) {
                    parts.add(part)
                }
            }
        }
        return markerParts.mapValues { (_, parts) -> mergeAliyahMarkerTexts(parts) }
    }

    private fun mergeAliyahMarkerTexts(parts: List<AliyahMarkerPart>): List<String> =
        parts.groupBy { it.label to it.role }
            .map { (labelAndRole, group) ->
                val tags = group.filter { part ->
                    !part.isVariant || group.none { other -> !other.isVariant && other.layerKey == part.layerKey }
                }.map { it.tag }.distinct()
                "${labelAndRole.first}$DOT_SEPARATOR${tags.joinToString(PLUS_SEPARATOR)}"
            }
            .distinct()

    private fun appendRangeRows(
        rows: MutableList<ParashaDisplayRow>,
        range: ScriptureRange,
        readingScope: String?,
        sectionKey: String,
        catalog: PerekCatalog?,
        aliyahMarkers: Map<Pair<Int, Int>, List<String>>,
        pasukimCache: MutableMap<Int, List<Pasuk>>,
        loadPasukim: (Int) -> List<Pasuk>,
    ) {
        for (perekId in range.perekIds()) {
            val bounds = range.pasukBoundsForPerek(perekId) ?: continue
            val allPasukim = pasukimCache.getOrPut(perekId) { loadPasukim(perekId) }
            val clipped = allPasukim.filter { it.pasukNum in bounds }
            val perekLabel = catalog?.perekSource(perekId).orEmpty()
            rows.add(
                ParashaDisplayRow.PerekHeader(
                    key = "perek-$sectionKey-$perekId",
                    perekId = perekId,
                    label = perekLabel,
                ),
            )
            for (pasuk in clipped) {
                if (readingScope == null) {
                    val markers = aliyahMarkers[perekId to pasuk.pasukNum].orEmpty()
                    for ((markerIndex, text) in markers.withIndex()) {
                        rows.add(
                            ParashaDisplayRow.AliyahMarker(
                                key = "aliyah-$perekId-${pasuk.pasukNum}-$markerIndex",
                                text = text,
                            ),
                        )
                    }
                }
                rows.add(
                    ParashaDisplayRow.PasukRow(
                        key = "pasuk-$sectionKey-$perekId-${pasuk.pasukNum}",
                        perekId = perekId,
                        pasuk = pasuk,
                        readingScope = readingScope,
                    ),
                )
            }
        }
    }

    private data class AliyahMarkerPart(
        val label: String,
        val role: String,
        val tag: String,
        val isVariant: Boolean,
        val layerKey: String,
    )
}

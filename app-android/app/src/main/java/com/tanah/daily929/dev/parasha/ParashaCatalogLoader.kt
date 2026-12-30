package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.content.SqliteDatabase

/**
 * Loads the 54 `פרשה על הפרק` reading units, their ordered Haftarah custom
 * variants, and their aliyah division layers (base schemes plus custom
 * substitutes) from the bundled `tanah_view.sqlite` database. Degrades
 * gracefully to an empty catalog when a database predates the reading-unit
 * tables, and degrades gracefully to units without aliyah markers when a
 * database predates the aliyah boundary tables.
 */
object ParashaCatalogLoader {

    private const val READING_KIND_JOINED = "joined"
    private const val DEFAULT_ALT_SOURCE = "recorded"
    private const val DEFAULT_ALT_LABEL = "חלוקה אחרת"
    private const val PREFIX_PARASHA = "פרשת "
    private const val PREFIX_ALT_KEY = "alt-"
    private const val COL_START_PEREK_ID = "start_perek_id"
    private const val COL_START_PASUK = "start_pasuk"

    private val UNITS_SQL = """
        SELECT u.unit_id AS unit_id, u.slug AS slug, u.sefer_id AS sefer_id,
               u.unit_order AS unit_order, u.heading AS heading,
               s.name AS sefer_name,
               r.range_index AS range_index, r.auxiliary_ordinal AS auxiliary_ordinal,
               r.auxiliary_id AS auxiliary_id, r.auxiliary_label AS auxiliary_label,
               r.start_perek_id AS start_perek_id, r.start_pasuk AS start_pasuk,
               r.start_segment_index AS start_segment_index,
               r.end_perek_id AS end_perek_id, r.end_pasuk AS end_pasuk,
               r.end_segment_index AS end_segment_index
        FROM tanah_reading_unit u
        LEFT JOIN tanah_reading_unit_range r
          ON r.division_id = u.division_id AND r.unit_id = u.unit_id
        LEFT JOIN tanah_sefer s ON s.id = u.sefer_id
        WHERE u.division_id = 'parasha'
        ORDER BY u.unit_id,
          CASE WHEN r.auxiliary_ordinal IS NULL THEN -1 ELSE r.auxiliary_ordinal END,
          r.range_index
    """.trimIndent()

    private val ALIYAH_BASE_SQL = """
        SELECT ru.unit_id AS unit_id, ru.unit_position AS unit_position,
               u.heading AS constituent_heading,
               r.id AS reading_id, r.kind AS reading_kind, r.applicability AS applicability,
               a.scheme_id AS scheme_id, s.label AS scheme_label, a.ordinal AS ordinal,
               a.role AS role, a.label AS label,
               a.start_perek_id AS start_perek_id, a.start_pasuk AS start_pasuk
        FROM tanah_parasha_reading_unit ru
        JOIN tanah_parasha_reading r ON r.id = ru.reading_id
        JOIN tanah_reading_unit u ON u.division_id = ru.division_id AND u.unit_id = ru.unit_id
        JOIN tanah_parasha_aliyah a ON a.reading_id = r.id
        JOIN tanah_parasha_aliyah_scheme s ON s.id = a.scheme_id
        ORDER BY ru.unit_id, r.rowid, s.scheme_order, a.ordinal
    """.trimIndent()

    private val ALIYAH_ALT_SQL = """
        SELECT reading_id, scheme_id, ordinal, start_perek_id, start_pasuk, custom, source
        FROM tanah_parasha_aliyah_alternative
        ORDER BY reading_id, scheme_id, ordinal, alternative
    """.trimIndent()

    /** Loads the complete [ParashaCatalog] from an open read-only [database]. */
    fun load(database: SqliteDatabase): ParashaCatalog {
        val rawUnits = queryUnitRows(database) ?: return ParashaCatalog(emptyList())
        val builders = assembleUnits(rawUnits)
        if (builders.isNotEmpty()) {
            attachAliyahLayers(database, builders)
        }
        return ParashaCatalog(builders.map { it.build() })
    }

    private fun queryUnitRows(database: SqliteDatabase): List<UnitRangeRow>? =
        try {
            database.query(UNITS_SQL) { row ->
                UnitRangeRow(
                    unitId = row.long("unit_id")?.toInt() ?: 0,
                    slug = row.string("slug").orEmpty(),
                    seferId = row.long("sefer_id")?.toInt() ?: 0,
                    unitOrder = row.long("unit_order")?.toInt() ?: 0,
                    heading = row.string("heading").orEmpty(),
                    seferName = row.string("sefer_name").orEmpty(),
                    rangeIndex = row.long("range_index")?.toInt() ?: 0,
                    auxiliaryOrdinal = row.long("auxiliary_ordinal")?.toInt(),
                    auxiliaryId = row.string("auxiliary_id"),
                    auxiliaryLabel = row.string("auxiliary_label"),
                    startPerekId = row.long(COL_START_PEREK_ID)?.toInt() ?: 0,
                    startPasuk = row.long(COL_START_PASUK)?.toInt() ?: 0,
                    startSegmentIndex = row.long("start_segment_index")?.toInt(),
                    endPerekId = row.long("end_perek_id")?.toInt() ?: 0,
                    endPasuk = row.long("end_pasuk")?.toInt() ?: 0,
                    endSegmentIndex = row.long("end_segment_index")?.toInt(),
                )
            }
        } catch (_: SqliteAccessException) {
            null
        }

    private fun assembleUnits(rows: List<UnitRangeRow>): List<MutableUnit> {
        val units = mutableListOf<MutableUnit>()
        for (row in rows) {
            if (units.isEmpty() || units.last().unitId != row.unitId) {
                units.add(
                    MutableUnit(
                        unitId = row.unitId,
                        slug = row.slug,
                        seferId = row.seferId,
                        seferName = row.seferName,
                        order = row.unitOrder,
                        heading = row.heading,
                    ),
                )
            }
            if (row.startPerekId == 0 && row.rangeIndex == 0 && row.auxiliaryId == null) {
                continue
            }
            val unit = units.last()
            val range = ScriptureRange(
                startPerekId = row.startPerekId,
                startPasuk = row.startPasuk,
                startSegmentIndex = row.startSegmentIndex,
                endPerekId = row.endPerekId,
                endPasuk = row.endPasuk,
                endSegmentIndex = row.endSegmentIndex,
            )
            val ordinal = row.auxiliaryOrdinal
            if (ordinal == null) {
                unit.torahRange = range
            } else {
                while (unit.haftarot.size <= ordinal) {
                    unit.haftarot.add(
                        MutableAuxiliary(
                            id = row.auxiliaryId.orEmpty(),
                            label = row.auxiliaryLabel.orEmpty(),
                        ),
                    )
                }
                unit.haftarot[ordinal].ranges.add(range)
            }
        }
        return units
    }

    private fun attachAliyahLayers(database: SqliteDatabase, units: List<MutableUnit>) {
        val baseRows = try {
            database.query(ALIYAH_BASE_SQL) { row ->
                AliyahBaseRow(
                    unitId = row.long("unit_id")?.toInt() ?: 0,
                    unitPosition = row.long("unit_position")?.toInt() ?: 0,
                    constituentHeading = row.string("constituent_heading").orEmpty(),
                    readingId = row.string("reading_id").orEmpty(),
                    readingKind = row.string("reading_kind").orEmpty(),
                    applicability = row.string("applicability"),
                    schemeId = row.string("scheme_id").orEmpty(),
                    schemeLabel = row.string("scheme_label").orEmpty(),
                    ordinal = row.long("ordinal")?.toInt() ?: 0,
                    role = row.string("role").orEmpty(),
                    label = row.string("label").orEmpty(),
                    startPerekId = row.long(COL_START_PEREK_ID)?.toInt() ?: 0,
                    startPasuk = row.long(COL_START_PASUK)?.toInt() ?: 0,
                )
            }
        } catch (_: SqliteAccessException) {
            return
        }
        val altRows = try {
            database.query(ALIYAH_ALT_SQL) { row ->
                AliyahAlternativeRow(
                    readingId = row.string("reading_id").orEmpty(),
                    schemeId = row.string("scheme_id").orEmpty(),
                    ordinal = row.long("ordinal")?.toInt() ?: 0,
                    startPerekId = row.long(COL_START_PEREK_ID)?.toInt() ?: 0,
                    startPasuk = row.long(COL_START_PASUK)?.toInt() ?: 0,
                    custom = row.string("custom"),
                    source = row.string("source"),
                )
            }
        } catch (_: SqliteAccessException) {
            return
        }
        populateAliyahLayers(units, baseRows, altRows)
    }

    private fun populateAliyahLayers(
        units: List<MutableUnit>,
        baseRows: List<AliyahBaseRow>,
        altRows: List<AliyahAlternativeRow>,
    ) {
        val unitById = units.associateBy { it.unitId }
        val readingLabels = computeReadingLabels(baseRows)
        val applicabilityByReading = baseRows.groupBy { it.readingId }
            .mapValues { (_, group) -> group.first().applicability }
        val altsByScheme = altRows.groupBy { it.readingId to it.schemeId }

        val groupedSchemes = baseRows.groupBy {
            SchemeGroupKey(it.unitId, it.readingId, it.readingKind, it.schemeId, it.schemeLabel)
        }
        for ((key, schemeRows) in groupedSchemes) {
            val unit = unitById[key.unitId] ?: continue
            val baseBoundaries = schemeRows.map { row ->
                AliyahBoundary(row.ordinal, row.role, row.label, row.startPerekId, row.startPasuk)
            }
            val readingLabel = readingLabels[key.readingId].orEmpty()
            val applicability = applicabilityByReading[key.readingId]
            val schemeAlts = altsByScheme[key.readingId to key.schemeId].orEmpty()
            val (variantCustoms, variants) = buildVariantLayers(
                key = key,
                readingLabel = readingLabel,
                applicability = applicability,
                baseBoundaries = baseBoundaries,
                schemeAlts = schemeAlts,
            )
            unit.aliyahLayers.add(
                AliyahLayer(
                    readingId = key.readingId,
                    readingKind = key.readingKind,
                    readingLabel = readingLabel,
                    applicability = applicability,
                    schemeId = key.schemeId,
                    schemeLabel = key.schemeLabel,
                    customId = null,
                    customLabel = null,
                    fallbackCustomIds = MinhagPreferences.specificAliyahCustomIds.filter { it !in variantCustoms },
                    boundaries = baseBoundaries,
                ),
            )
            unit.aliyahLayers.addAll(variants)
        }
    }

    private fun computeReadingLabels(baseRows: List<AliyahBaseRow>): Map<String, String> =
        baseRows.groupBy { it.readingId }.mapValues { (_, group) ->
            val constituents = group
                .map { it.unitPosition to it.constituentHeading }
                .distinct()
                .sortedBy { it.first }
                .map { it.second }
            if (group.first().readingKind == READING_KIND_JOINED) {
                constituents.joinToString("-")
            } else {
                "$PREFIX_PARASHA${constituents.firstOrNull().orEmpty()}"
            }
        }

    private fun buildVariantLayers(
        key: SchemeGroupKey,
        readingLabel: String,
        applicability: String?,
        baseBoundaries: List<AliyahBoundary>,
        schemeAlts: List<AliyahAlternativeRow>,
    ): Pair<Set<String>, List<AliyahLayer>> {
        val grouped = LinkedHashMap<String, Pair<String?, MutableList<AliyahAlternativeRow>>>()
        for (row in schemeAlts) {
            val altKey = row.custom ?: "$PREFIX_ALT_KEY${row.source ?: DEFAULT_ALT_SOURCE}"
            val entry = grouped.getOrPut(altKey) { row.custom to mutableListOf() }
            entry.second.add(row)
        }
        val variantCustoms = mutableSetOf<String>()
        val variants = mutableListOf<AliyahLayer>()
        for ((altKey, pair) in grouped) {
            val (custom, rows) = pair
            val replacementByOrdinal = mutableMapOf<Int, AliyahAlternativeRow>()
            for (row in rows) {
                replacementByOrdinal.putIfAbsent(row.ordinal, row)
            }
            val boundaries = baseBoundaries.map { boundary ->
                val replacement = replacementByOrdinal[boundary.ordinal]
                if (replacement != null) {
                    boundary.copy(startPerekId = replacement.startPerekId, startPasuk = replacement.startPasuk)
                } else {
                    boundary
                }
            }
            val movesMarker = boundaries.indices.any { index ->
                baseBoundaries[index].startPerekId != boundaries[index].startPerekId ||
                    baseBoundaries[index].startPasuk != boundaries[index].startPasuk
            }
            if (!movesMarker) {
                continue
            }
            if (custom != null) {
                variantCustoms.add(custom)
            }
            variants.add(
                AliyahLayer(
                    readingId = key.readingId,
                    readingKind = key.readingKind,
                    readingLabel = readingLabel,
                    applicability = applicability,
                    schemeId = key.schemeId,
                    schemeLabel = key.schemeLabel,
                    customId = altKey,
                    customLabel = custom ?: DEFAULT_ALT_LABEL,
                    fallbackCustomIds = null,
                    boundaries = boundaries,
                ),
            )
        }
        return variantCustoms to variants
    }

    private data class SchemeGroupKey(
        val unitId: Int,
        val readingId: String,
        val readingKind: String,
        val schemeId: String,
        val schemeLabel: String,
    )

    private class MutableAuxiliary(
        val id: String,
        val label: String,
        val ranges: MutableList<ScriptureRange> = mutableListOf(),
    )

    private class MutableUnit(
        val unitId: Int,
        val slug: String,
        val seferId: Int,
        val seferName: String,
        val order: Int,
        val heading: String,
        var torahRange: ScriptureRange = ScriptureRange(0, 0, null, 0, 0, null),
        val haftarot: MutableList<MutableAuxiliary> = mutableListOf(),
        val aliyahLayers: MutableList<AliyahLayer> = mutableListOf(),
    ) {
        fun build(): ParashaUnit = ParashaUnit(
            unitId = unitId,
            slug = slug,
            seferId = seferId,
            seferName = seferName,
            order = order,
            heading = heading,
            torahRange = torahRange,
            haftarot = haftarot.map { AuxiliaryReading(it.id, it.label, it.ranges.toList()) },
            aliyahLayers = aliyahLayers.toList(),
        )
    }

    private class UnitRangeRow(
        val unitId: Int,
        val slug: String,
        val seferId: Int,
        val unitOrder: Int,
        val heading: String,
        val seferName: String,
        val rangeIndex: Int,
        val auxiliaryOrdinal: Int?,
        val auxiliaryId: String?,
        val auxiliaryLabel: String?,
        val startPerekId: Int,
        val startPasuk: Int,
        val startSegmentIndex: Int?,
        val endPerekId: Int,
        val endPasuk: Int,
        val endSegmentIndex: Int?,
    )

    private class AliyahBaseRow(
        val unitId: Int,
        val unitPosition: Int,
        val constituentHeading: String,
        val readingId: String,
        val readingKind: String,
        val applicability: String?,
        val schemeId: String,
        val schemeLabel: String,
        val ordinal: Int,
        val role: String,
        val label: String,
        val startPerekId: Int,
        val startPasuk: Int,
    )

    private class AliyahAlternativeRow(
        val readingId: String,
        val schemeId: String,
        val ordinal: Int,
        val startPerekId: Int,
        val startPasuk: Int,
        val custom: String?,
        val source: String?,
    )
}

package com.tanah.daily929.dev.masora

import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.content.SqliteDatabase
import com.tanah.daily929.dev.content.SqliteRow

internal class MasoraCatalog(val units: List<MasoraUnit> = emptyList()) {
    val unitById: Map<Int, MasoraUnit> = units.associateBy(MasoraUnit::unitId)
    private val positionById = units.mapIndexed { index, unit -> unit.unitId to index }.toMap()
    private val unitsBySefer = units.groupBy(MasoraUnit::seferId)
    val sefarim: Map<Int, String> = unitsBySefer.mapValues { (_, units) -> units.first().seferName }

    fun previousUnit(unitId: Int): MasoraUnit? = positionById[unitId]?.let { units.getOrNull(it - 1) }

    fun nextUnit(unitId: Int): MasoraUnit? = positionById[unitId]?.let { units.getOrNull(it + 1) }

    fun unitsForSefer(seferId: Int): List<MasoraUnit> = unitsBySefer[seferId].orEmpty()

    fun initialUnit(lastLearntPerek: Int?): MasoraUnit? {
        val perekId = lastLearntPerek ?: return units.firstOrNull()
        return units.firstOrNull { unit ->
            unit.ranges.any { range ->
                val afterStart = perekId > range.startPerekId ||
                    (perekId == range.startPerekId && range.startPasuk == 1 && (range.startSegmentIndex ?: 0) == 0)
                val beforeEnd = perekId < range.endPerekId ||
                    (perekId == range.endPerekId && range.endPasuk >= 1)
                afterStart && beforeEnd
            }
        } ?: units.firstOrNull()
    }
}

internal object MasoraUnitLoader {
    fun load(database: SqliteDatabase): MasoraCatalog {
        val rows = try {
            database.query(
                """
                SELECT u.unit_id, u.sefer_id, s.name AS sefer_name, u.heading, u.closing_break,
                       r.start_perek_id, r.start_pasuk, r.start_segment_index,
                       r.end_perek_id, r.end_pasuk, r.end_segment_index
                FROM tanah_reading_unit u
                JOIN tanah_reading_unit_range r ON r.division_id = u.division_id AND r.unit_id = u.unit_id
                JOIN tanah_sefer s ON s.id = u.sefer_id
                WHERE u.division_id = 'masora' AND r.auxiliary_ordinal IS NULL
                ORDER BY u.unit_id, r.range_index
                """.trimIndent(),
            ) { row -> row }
        } catch (_: SqliteAccessException) {
            emptyList()
        }
        val units = rows.groupBy { it.int("unit_id") }.map { (unitId, unitRows) ->
            val unit = unitRows.first()
            MasoraUnit(
                unitId = unitId,
                seferId = unit.int("sefer_id"),
                seferName = checkNotNull(unit.string("sefer_name")),
                heading = checkNotNull(unit.string("heading")),
                closingBreak = unit.string("closing_break"),
                ranges = unitRows.map(::toRange),
            )
        }
        return MasoraCatalog(units)
    }

    private fun toRange(row: SqliteRow) = MasoraUnitRange(
        startPerekId = row.int("start_perek_id"),
        startPasuk = row.int("start_pasuk"),
        startSegmentIndex = row.long("start_segment_index")?.toInt(),
        endPerekId = row.int("end_perek_id"),
        endPasuk = row.int("end_pasuk"),
        endSegmentIndex = row.long("end_segment_index")?.toInt(),
    )

    private fun SqliteRow.int(column: String): Int = checkNotNull(long(column)).toInt()
}

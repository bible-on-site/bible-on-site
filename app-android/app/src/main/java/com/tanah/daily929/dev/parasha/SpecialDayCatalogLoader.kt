package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.content.SqliteDatabase
import com.tanah.daily929.dev.content.SqliteRow

/** Loads curated special-day tiqqun readings from the bundled Tanah database. */
internal object SpecialDayCatalogLoader {
    private val requiredTables = listOf(
        "tanah_parasha_occasion",
        "tanah_parasha_occasion_note",
        "tanah_parasha_occasion_haftarah",
        "tanah_parasha_occasion_division",
        "tanah_parasha_occasion_division_custom",
        "tanah_parasha_occasion_aliyah",
    )

    /** Loads all occasions resolved for rendering; missing optional tables mean no special-day feature. */
    fun load(database: SqliteDatabase): List<SpecialDayReading> {
        val occasions = if (hasRequiredTables(database)) loadOccasions(database) else emptyList()
        return if (occasions.isEmpty()) emptyList() else loadReadings(database, occasions)
    }

    private fun hasRequiredTables(database: SqliteDatabase): Boolean {
        val tableNames = requiredTables.joinToString(", ") { "'$it'" }
        val tableCount = database.query(
            """
            SELECT COUNT(*) AS table_count FROM sqlite_master
            WHERE type = 'table' AND name IN ($tableNames)
            """.trimIndent(),
        ) { row -> row.long("table_count")?.toInt() ?: 0 }.firstOrNull() ?: 0
        return tableCount == requiredTables.size
    }

    private fun loadOccasions(database: SqliteDatabase): List<OccasionRow> = database.query(
        """
        SELECT slug, name, group_name, with_weekly_parasha
        FROM tanah_parasha_occasion
        ORDER BY occasion_order
        """.trimIndent(),
    ) { row ->
        OccasionRow(
            slug = row.string(SLUG_COLUMN).orEmpty(),
            name = row.string("name").orEmpty(),
            group = row.string("group_name").orEmpty(),
            withWeeklyParasha = (row.long("with_weekly_parasha") ?: 0L) != 0L,
        )
    }

    private fun loadReadings(database: SqliteDatabase, occasions: List<OccasionRow>): List<SpecialDayReading> {
        val pasukCounts = loadPasukCounts(database)
        val notesBySlug = loadNotes(database)
        val haftarotBySlug = loadHaftarot(database)
        val divisionSourcesBySlug = SpecialDayDivisionLoader.loadDivisions(database)

        return occasions.map { row ->
            val occasion = SpecialDayOccasion(
                slug = row.slug,
                name = row.name,
                group = row.group,
                withWeeklyParasha = row.withWeeklyParasha,
                notes = notesBySlug[row.slug].orEmpty(),
                haftarot = haftarotBySlug[row.slug].orEmpty(),
            )
            SpecialDayResolver.resolve(
                occasion = occasion,
                divisions = divisionSourcesBySlug[row.slug].orEmpty(),
                pasukCountOf = pasukCounts::get,
            )
        }
    }

    private fun loadPasukCounts(database: SqliteDatabase): Map<Int, Int> = database.query(
        """
        SELECT perek_id, COUNT(DISTINCT pasuk_id) AS pasuk_count
        FROM tanah_pasuk_segment
        GROUP BY perek_id
        """.trimIndent(),
    ) { row ->
        (row.long("perek_id")?.toInt() ?: 0) to (row.long("pasuk_count")?.toInt() ?: 0)
    }.toMap()

    private fun loadNotes(database: SqliteDatabase): Map<String, List<String>> = database.query(
        """
        SELECT slug, note
        FROM tanah_parasha_occasion_note
        ORDER BY slug, note_index
        """.trimIndent(),
    ) { row -> row.string(SLUG_COLUMN).orEmpty() to row.string(NOTE_COLUMN).orEmpty() }
        .groupBy({ it.first }, { it.second })

    /** Groups flattened range rows back into ordered, unmerged Haftarah variants. */
    private fun loadHaftarot(database: SqliteDatabase): Map<String, List<AuxiliaryReading>> {
        val rows = database.query(
            """
            SELECT slug, auxiliary_ordinal, auxiliary_id, auxiliary_label,
                   start_perek_id, start_pasuk, end_perek_id, end_pasuk, note
            FROM tanah_parasha_occasion_haftarah
            ORDER BY slug, auxiliary_ordinal, range_index
            """.trimIndent(),
        ) { row ->
            HaftarahRangeRow(
                slug = row.string(SLUG_COLUMN).orEmpty(),
                ordinal = row.long("auxiliary_ordinal")?.toInt() ?: 0,
                id = row.string("auxiliary_id").orEmpty(),
                label = row.string("auxiliary_label").orEmpty(),
                range = scriptureRange(row),
                note = row.string(NOTE_COLUMN),
            )
        }
        val result = mutableMapOf<String, MutableList<AuxiliaryReading>>()
        rows.groupBy { row -> row.slug to row.ordinal }.values.forEach { variantRows ->
            val first = variantRows.first()
            result.getOrPut(first.slug) { mutableListOf() }.add(
                AuxiliaryReading(
                    id = first.id,
                    label = first.label,
                    ranges = variantRows.map { it.range },
                    note = first.note,
                ),
            )
        }
        return result
    }

    /** Loads divisions, their custom tags, and ordered authored aliyah rows. */
    private data class OccasionRow(
        val slug: String,
        val name: String,
        val group: String,
        val withWeeklyParasha: Boolean,
    )

    private data class HaftarahRangeRow(
        val slug: String,
        val ordinal: Int,
        val id: String,
        val label: String,
        val range: ScriptureRange,
        val note: String?,
    )


}

/** Loads special-day division rows with their customs and aliyot from the bundled tables. */
private object SpecialDayDivisionLoader {
    /** Reads every occasion division with its customs and aliyot, keyed by occasion slug. */
    fun loadDivisions(database: SqliteDatabase): Map<String, List<SpecialDayDivisionSource>> {
        val divisions = loadDivisionRows(database)
        val customs = loadDivisionCustoms(database)
        val aliyot = loadDivisionAliyot(database)

        return divisions.groupBy(
            keySelector = { it.slug },
            valueTransform = { row ->
                val key = row.slug to row.id
                SpecialDayDivisionSource(
                    id = row.id,
                    label = row.label,
                    customs = customs[key].orEmpty(),
                    source = row.source,
                    aliyot = aliyot[key].orEmpty(),
                )
            },
        )
    }

    private fun loadDivisionRows(database: SqliteDatabase): List<DivisionRow> = database.query(
        """
        SELECT slug, division_id, label, source
        FROM tanah_parasha_occasion_division
        ORDER BY slug, division_order
        """.trimIndent(),
    ) { row ->
        DivisionRow(
            slug = row.string(SLUG_COLUMN).orEmpty(),
            id = row.string(DIVISION_ID_COLUMN).orEmpty(),
            label = row.string(LABEL_COLUMN).orEmpty(),
            source = row.string(SOURCE_COLUMN).orEmpty(),
        )
    }

    private fun loadDivisionCustoms(database: SqliteDatabase): Map<Pair<String, String>, List<String>> = database.query(
        """
        SELECT slug, division_id, custom
        FROM tanah_parasha_occasion_division_custom
        ORDER BY slug, division_id, custom_order
        """.trimIndent(),
    ) { row ->
        val key = row.string(SLUG_COLUMN).orEmpty() to row.string(DIVISION_ID_COLUMN).orEmpty()
        key to row.string(CUSTOM_COLUMN).orEmpty()
    }.groupBy({ it.first }, { it.second })

    private fun loadDivisionAliyot(database: SqliteDatabase): Map<Pair<String, String>, List<SpecialDayAliyahSource>> =
        database.query(
            """
            SELECT a.slug, a.division_id, a.ordinal, a.role, a.label, a.scroll,
                   a.start_perek_id, a.start_pasuk, a.end_perek_id, a.end_pasuk
            FROM tanah_parasha_occasion_aliyah a
            JOIN tanah_parasha_occasion_division d
              ON d.slug = a.slug AND d.division_id = a.division_id
            ORDER BY a.slug, d.division_order, a.ordinal
            """.trimIndent(),
        ) { row ->
            val key = row.string(SLUG_COLUMN).orEmpty() to row.string(DIVISION_ID_COLUMN).orEmpty()
            key to SpecialDayAliyahSource(
                ordinal = row.long("ordinal")?.toInt() ?: 0,
                role = row.string("role").orEmpty(),
                label = row.string(LABEL_COLUMN).orEmpty(),
                rawScroll = row.long("scroll")?.toInt() ?: 0,
                range = scriptureRange(row),
            )
        }.groupBy({ it.first }, { it.second })


    private data class DivisionRow(
        val slug: String,
        val id: String,
        val label: String,
        val source: String,
    )
}

private const val SLUG_COLUMN = "slug"
private const val DIVISION_ID_COLUMN = "division_id"
private const val LABEL_COLUMN = "label"
private const val SOURCE_COLUMN = "source"
private const val CUSTOM_COLUMN = "custom"
private const val NOTE_COLUMN = "note"

private fun scriptureRange(row: SqliteRow) = ScriptureRange(
    startPerekId = row.long("start_perek_id")?.toInt() ?: 0,
    startPasuk = row.long("start_pasuk")?.toInt() ?: 0,
    endPerekId = row.long("end_perek_id")?.toInt() ?: 0,
    endPasuk = row.long("end_pasuk")?.toInt() ?: 0,
)

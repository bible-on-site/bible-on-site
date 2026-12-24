package com.tanah.daily929.dev.catalog

import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.content.SqliteDatabase

/**
 * Loads the perek catalog from an opened bundled tanah database through the
 * platform-neutral SQL edge. The query shape mirrors the reference catalog
 * load: perakim join their owning sefer by id range and their additional
 * split (when present) for the display ordinal.
 */
object PerekCatalogLoader {
    private const val PEREK_QUERY =
        "SELECT p.id AS perek_id, p.perek AS raw_perek, p.header AS header, " +
            "CASE " +
            "  WHEN a.id IS NOT NULL THEN p.id - a.perek_from + 1 " +
            "  ELSE p.id - s.perek_id_from + 1 " +
            "END AS perek_in_context, " +
            "s.id AS sefer_id, s.name AS sefer_name, a.letter AS additional_letter " +
            "FROM tanah_perek p " +
            "JOIN tanah_sefer s ON p.id BETWEEN s.perek_id_from AND s.perek_id_to " +
            "LEFT JOIN tanah_additional a ON a.sefer_id = s.id AND p.id BETWEEN a.perek_from AND a.perek_to " +
            "ORDER BY p.id"

    private const val PASUK_COUNT_QUERY =
        "SELECT perek_id, COUNT(DISTINCT pasuk_id) AS pasuk_count FROM tanah_pasuk_segment GROUP BY perek_id"


    /**
     * Loads the full catalog. Throws [SqliteAccessException] unchanged so the
     * caller decides the degradation — startup degrades to the unavailable
     * catalog rather than crashing, but the failure stays typed.
     */
    @Throws(SqliteAccessException::class)
    fun load(database: SqliteDatabase): PerekCatalog {
        val pasukCounts = database.query(PASUK_COUNT_QUERY) { row ->
            (row.long("perek_id") ?: 0L).toInt() to (row.long("pasuk_count") ?: 0L).toInt()
        }.toMap()
        val perakim = database.query(PEREK_QUERY) { row ->
            val perekId = (row.long("perek_id") ?: 0L).toInt()
            CatalogPerek(
                perekId = perekId,
                seferId = (row.long("sefer_id") ?: 0L).toInt(),
                seferName = row.string("sefer_name").orEmpty(),
                perekNumber = (row.long("perek_in_context") ?: 0L).toInt(),
                additional = parseAdditionalLetter(row.string("additional_letter")),
                header = row.string("header").orEmpty(),
                pasukCount = pasukCounts[perekId] ?: 0,
            )
        }
        return PerekCatalog(perakim.associateBy { it.perekId })
    }

    /**
     * Reference additional-letter mapping: the Hebrew letter text to its
     * ordinal in the alphabet — aleph is the first additional, bet the
     * second, and letters past yud carry no additional ordinal.
     */
    internal fun parseAdditionalLetter(letter: String?): Int? {
        val trimmed = letter?.trim()?.takeIf { it.length == 1 } ?: return null
        val ordinal = trimmed[0] - ALEPH + 1
        return ordinal.takeIf { it in FIRST_ADDITIONAL_ORDINAL..LAST_ADDITIONAL_ORDINAL }
    }

    private const val ALEPH = 'א'
    private const val FIRST_ADDITIONAL_ORDINAL = 1
    private const val LAST_ADDITIONAL_ORDINAL = 10
}

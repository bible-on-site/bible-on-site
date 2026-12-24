package com.tanah.daily929.dev.reader.data

import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.content.SqliteDatabase

/**
 * The reading-metric rows of one perek — the stored word-position units the
 * scripture progress hairline and the reading-time badge measure with.
 * Metrics semantics follow `docs/data/reading-metrics.md`: null word count
 * means no badge; zero means verified empty. Missing or unusable metric data
 * degrades to zero/no visible progress — reading never blocks on metrics.
 */
object ReadingMetricsLoader {

    /** The per-perek aggregate metric — word count drives the reading-time badge. */
    class PerekMetric(
        /** Total counted words of the perek, null when no metric exists. */
        val wordCount: Int?,

        /** The estimated reading seconds at the 220-wpm Hebrew baseline. */
        val estimatedSeconds: Int?,
    )

    /** One pasuk's word-position unit. */
    class PasukMetric(
        /** The 1-based pasuk number. */
        val pasuk: Int,

        /** The counted words of this pasuk. */
        val wordCount: Int,

        /** Words up to and including this pasuk. */
        val cumulativeWords: Int,
    )

    /** Reads the per-perek aggregate, or null when the perek carries no metric row. */
    @Throws(SqliteAccessException::class)
    fun loadPerekMetric(database: SqliteDatabase, perekId: Int): PerekMetric? {
        return database.query(
            "SELECT word_count AS word_count, estimated_seconds AS estimated_seconds " +
                "FROM tanah_perek_metric WHERE perek_id = ?",
            listOf(perekId.toString()),
        ) { row ->
            PerekMetric(
                wordCount = row.long("word_count")?.toInt(),
                estimatedSeconds = row.long("estimated_seconds")?.toInt(),
            )
        }.firstOrNull()
    }

    /** Reads the ordered per-pasuk word-position units of the perek. */
    @Throws(SqliteAccessException::class)
    fun loadPasukMetrics(database: SqliteDatabase, perekId: Int): List<PasukMetric> {
        return database.query(
            "SELECT pasuk AS pasuk, word_count AS word_count, cumulative_words AS cumulative_words " +
                "FROM tanah_perek_pasuk_metric WHERE perek_id = ? ORDER BY pasuk",
            listOf(perekId.toString()),
        ) { row ->
            PasukMetric(
                pasuk = row.long("pasuk")?.toInt() ?: 0,
                wordCount = row.long("word_count")?.toInt() ?: 0,
                cumulativeWords = row.long("cumulative_words")?.toInt() ?: 0,
            )
        }
    }
}

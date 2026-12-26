package com.tanah.daily929.dev.reader.perushim

/** Persisted reading metric of one commentary source or one aggregate note stream. */
data class ReadingMetric(
    /** Word count; null means unknown while zero means verified empty. */
    val wordCount: Int?,
    /** Estimated reading seconds, null when unknown. */
    val estimatedSeconds: Int?,
    /** Words-per-minute assumption used by the metric pipeline. */
    val wordsPerMinute: Int,
    /** Metric calculation version. */
    val calcVersion: Int,
    /** Source-content hash carried for diagnostics. */
    val sourceHash: String,
)

/** One stored reading-progress unit keyed by the metric pipeline's coordinate string. */
data class ReadingProgressUnit(
    /** `pasuk:noteIdx` coordinate for commentary notes. */
    val key: String,
    /** Nonnegative word count of the unit. */
    val wordCount: Int,
    /** Exact cumulative words through this unit. */
    val cumulativeWords: Int,
)

/** One commentary source row of the bundled catalog. */
data class Perush(
    /** Catalog identity — generation-local, never durable user state. */
    val id: Int,
    /** Hebrew display name. */
    val name: String,
    /** Ascending display priority of the catalog. */
    val priority: Int,
    /** Per-perek reading metric when the notes pack carries it. */
    val readingMetric: ReadingMetric? = null,
) {
    /** Hebrew badge text or null when no positive estimate exists. */
    val readingTimeBadge: String?
        get() = ReadingTimeFormatter.formatReadingTimeLabel(readingMetric?.estimatedSeconds)

    /** Returns a copy whose metric is [metric], preserving identity and display ordering. */
    fun withReadingMetric(metric: ReadingMetric?): Perush = copy(readingMetric = metric)
}

/** Perush name plus its lazily loaded note rows for one pasuk. */
data class PerushNoteDisplay(
    /** Hebrew display name of the commentary. */
    val perushName: String,
    /** Catalog id retained for exact block measurement and selection identity. */
    val perushId: Int,
    /** Already materialized note rows, or empty when [contentLoader] owns loading. */
    val noteRecords: List<PerushNoteRecord> = emptyList(),
    /** Blocking loader executed on the reader's background lane by the view layer. */
    val contentLoader: (() -> List<PerushNoteRecord>)? = null,
) {
    /** Materialized HTML note contents in stored note order. */
    val noteContents: List<String>
        get() = noteRecords.map { it.content }

    /** Combined HTML content exactly like the reference display model. */
    val displayContent: String
        get() = noteContents.joinToString(" ")
}

/** User-visible availability states of the notes extension pack. */
enum class PerushimNotesAvailability {
    /** The pack state has not yet been determined on this appearance. */
    NOT_DETERMINED,

    /** A compatible notes database is open and queryable. */
    AVAILABLE,

    /** A materialization/download operation owns the pack state. */
    PENDING_MATERIALIZATION,

    /** No compatible notes database is installed. */
    MISSING,

    /** The user deliberately removed the pack; initialization must not resurrect it. */
    REMOVED_BY_USER,
}

/** Shared Hebrew reading-time formatting exactly mirroring the reference badge policy. */
object ReadingTimeFormatter {
    /** Canonical Hebrew estimate label. */
    const val ESTIMATE_LABEL = "זמן קריאה משוער"

    private const val SECONDS_PER_MINUTE = 60

    /** Formats positive seconds; unknown and verified-empty values render nothing. */
    fun formatEstimatedReadingTime(estimatedSeconds: Int?): String? = when {
        estimatedSeconds == null || estimatedSeconds <= 0 -> null
        estimatedSeconds < SECONDS_PER_MINUTE -> "פחות מדקה"
        else -> {
            val minutes = (estimatedSeconds + SECONDS_PER_MINUTE - 1) / SECONDS_PER_MINUTE
            if (minutes == 1) "דקה" else "$minutes דקות"
        }
    }

    /** Full badge text (`זמן קריאה משוער: X`) or null when nothing should show. */
    fun formatReadingTimeLabel(estimatedSeconds: Int?): String? =
        formatEstimatedReadingTime(estimatedSeconds)?.let { "$ESTIMATE_LABEL: $it" }
}

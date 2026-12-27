package com.tanah.daily929.dev.reader.perushim

import com.tanah.daily929.dev.content.SqliteAccessException

/** Bounded SQLite queries of the validated notes pack. */
internal object PerushimNotesQueries {
    /**
     * Loads the raw compressed blobs of several perakim in one batched IN
     * query — the slim search-index hit-body resolution reads exactly the
     * perekim its candidate set touches, never decoding note text here.
     */
    fun loadNoteBlobs(store: PerushimNotesStore, perekIds: Set<Int>): Map<Int, ByteArray> = store.withLock {
        if (perekIds.isEmpty() || store.refreshAvailabilityLocked() != PerushimNotesAvailability.AVAILABLE) {
            return@withLock emptyMap()
        }
        val placeholders = perekIds.joinToString(",") { "?" }
        store.connection?.query(
            "SELECT perek_id, data FROM note_blob WHERE perek_id IN ($placeholders)",
            perekIds.map { it.toString() },
        ) { row ->
            (row.long("perek_id") ?: 0L).toInt() to (row.bytes("data") ?: ByteArray(0))
        }.orEmpty().toMap()
    }

    /** Loads the compressed chapter object without decoding note strings. */
    fun loadChapter(store: PerushimNotesStore, perekId: Int): PerushNoteChapter? =
        chapterBytes(store, perekId)?.let(::PerushNoteChapter)

    fun chapterBytes(store: PerushimNotesStore, perekId: Int): ByteArray? = store.withLock {
        if (store.refreshAvailabilityLocked() == PerushimNotesAvailability.AVAILABLE) {
            store.connection?.query(
                "SELECT data FROM note_blob WHERE perek_id = ?",
                listOf(perekId.toString()),
            ) { row -> row.bytes("data") }?.firstOrNull()
        } else {
            null
        }
    }

    /** All stored perush metrics of one perek; older packs degrade to an empty map. */
    fun perushMetrics(store: PerushimNotesStore, perekId: Int): Map<Int, ReadingMetric> = store.withLock {
        if (store.refreshAvailabilityLocked() == PerushimNotesAvailability.AVAILABLE) {
            queryMetrics(store, perekId)
        } else {
            emptyMap()
        }
    }

    /** Ordered stored note units for the requested perushim in one batched IN query. */
    fun noteUnits(
        store: PerushimNotesStore,
        perekId: Int,
        perushIds: Collection<Int>,
    ): Map<Int, List<ReadingProgressUnit>> = store.withLock {
        if (perushIds.isEmpty() || store.refreshAvailabilityLocked() != PerushimNotesAvailability.AVAILABLE) {
            emptyMap()
        } else {
            queryNoteUnits(store, perekId, perushIds.distinct())
        }
    }

    private fun queryMetrics(store: PerushimNotesStore, perekId: Int): Map<Int, ReadingMetric> = try {
        store.connection?.query(
            "SELECT perush_id, word_count, estimated_seconds, words_per_minute, calc_version, source_hash " +
                "FROM tanah_perush_metric WHERE perek_id = ?",
            listOf(perekId.toString()),
        ) { row ->
            val id = row.long("perush_id")?.toInt() ?: 0
            id to ReadingMetric(
                wordCount = row.long("word_count")?.toInt(),
                estimatedSeconds = row.long("estimated_seconds")?.toInt(),
                wordsPerMinute = row.long("words_per_minute")?.toInt() ?: 0,
                calcVersion = row.long("calc_version")?.toInt() ?: 0,
                sourceHash = row.string("source_hash").orEmpty(),
            )
        }.orEmpty().filter { it.first > 0 }.toMap()
    } catch (ex: SqliteAccessException) {
        store.validationStatus = "Perush metric query failed: ${ex.message ?: ex.javaClass.simpleName}"
        emptyMap()
    }

    private fun queryNoteUnits(
        store: PerushimNotesStore,
        perekId: Int,
        perushIds: List<Int>,
    ): Map<Int, List<ReadingProgressUnit>> = try {
        val placeholders = perushIds.joinToString(",") { "?" }
        val arguments = perushIds.map { it.toString() } + perekId.toString()
        store.connection?.query(
            "SELECT perush_id, pasuk, note_idx, word_count, cumulative_words " +
                "FROM tanah_note_metric WHERE perush_id IN ($placeholders) AND perek_id = ? " +
                "ORDER BY perush_id, pasuk, note_idx",
            arguments,
        ) { row ->
            val perushId = row.long("perush_id")?.toInt() ?: 0
            val pasuk = row.long("pasuk")?.toInt() ?: 0
            val noteIdx = row.long("note_idx")?.toInt() ?: -1
            perushId to ReadingProgressUnit(
                key = "$pasuk:$noteIdx",
                wordCount = row.long("word_count")?.toInt() ?: -1,
                cumulativeWords = row.long("cumulative_words")?.toInt() ?: -1,
            )
        }.orEmpty().groupBy({ it.first }, { it.second })
    } catch (ex: SqliteAccessException) {
        store.validationStatus = "Note metric query failed: ${ex.message ?: ex.javaClass.simpleName}"
        emptyMap()
    }
}

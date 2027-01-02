package com.tanah.daily929.dev.reader.data

import android.content.res.AssetManager
import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.content.SqliteDatabase

/**
 * Loads the pesukim of one perek from the validated bundled database —
 * the exact query shape and composition rules of the reference
 * `PerekDataService.LoadPasukimAsync`: segments ordered by pasuk then id,
 * plain text joined word-by-word with paragraph markers forcing line breaks.
 * A perek's read is a single bounded round-trip (the reference measures it
 * at ~5 ms), so carousel swipes never wait on anything else.
 */
object PesukimLoader {

    /**
     * Reads every segment row of [perekId] and composes the pasuk list.
     * Throws [SqliteAccessException] when the database read fails — the
     * reader's load lifecycle surfaces it through the retryable error panel.
     */
    @Throws(SqliteAccessException::class)
    fun load(database: SqliteDatabase, perekId: Int, assets: AssetManager? = null): List<Pasuk> {
        val rows = database.query(
            "SELECT s.id AS segment_id, s.perek_id AS perek_id, s.pasuk_id AS pasuk_id, " +
                "s.segment_type AS segment_type, " +
                "v.value AS value, o.qri_ktiv_offset AS qri_ktiv_offset " +
                "FROM tanah_pasuk_segment s " +
                "LEFT JOIN tanah_pasuk_segment_value v ON v.id = s.id " +
                "LEFT JOIN tanah_pasuk_segment_qri_ktiv_offset o ON o.id = s.id " +
                "WHERE s.perek_id = ? " +
                "ORDER BY s.pasuk_id, s.id",
            listOf(perekId.toString()),
        ) { row ->
            SegmentRow(
                pasukId = row.long("pasuk_id")?.toInt() ?: 0,
                type = PasukSegment.parseType(row.string("segment_type")),
                value = row.string("value") ?: "",
                pairedOffset = row.long("qri_ktiv_offset")?.toInt(),
            )
        }
        return buildPasukim(rows, perekId, assets?.let { NiqqudEdition.bundled(it) })
    }

    /** One raw segment row exactly as the join query materializes it. */
    internal class SegmentRow(
        val pasukId: Int,
        val type: PasukSegment.Type,
        val value: String,
        val pairedOffset: Int?,
    )

    /**
     * The pasuk composition — groups ordered segments into pesukim and
     * applies the shared text-join rules word by word. Pure and host-pinned
     * against golden database rows.
     */
    internal fun buildPasukim(
        rows: List<SegmentRow>,
        perekId: Int,
        edition: NiqqudEdition? = null,
    ): List<Pasuk> {
        val pasukim = mutableListOf<Pasuk>()
        var currentPasukId = -1
        val currentText = StringBuilder()
        val currentSegments = mutableListOf<PasukSegment>()
        var tokens: List<String> = emptyList()

        fun flush() {
            if (currentPasukId == -1) {
                return
            }
            pasukim.add(
                Pasuk(
                    perekId = perekId,
                    pasukNum = currentPasukId,
                    text = currentText.toString().trimEnd(),
                    segments = currentSegments.toList(),
                ),
            )
        }

        for (row in rows) {
            if (row.pasukId != currentPasukId) {
                flush()
                currentPasukId = row.pasukId
                tokens = edition?.tokens(perekId, currentPasukId).orEmpty()
                currentText.clear()
                currentSegments.clear()
            }
            val token = tokens.getOrNull(currentSegments.size)
            currentSegments.add(PasukSegment(row.type, row.value, row.pairedOffset, token))
            appendSegmentText(currentText, row.type, row.value)
        }
        flush()
        return pasukim
    }

    /**
     * The shared pasuk text-join rules, identical to the reference
     * `PerekDataServiceText.AppendSegmentText`: paragraph markers force a
     * newline; words space-join unless first, after a newline, or after a
     * maqaf (which already binds the pair).
     */
    internal fun appendSegmentText(text: StringBuilder, type: PasukSegment.Type, value: String) {
        when (type) {
            PasukSegment.Type.PTUHA, PasukSegment.Type.STUMA -> {
                if (text.isNotEmpty() && text.last() != '\n') {
                    text.append('\n')
                }
            }
            else -> {
                if (value.isNotEmpty()) {
                    if (text.isNotEmpty() && text.last() != '\n' && text.last() != '־') {
                        text.append(' ')
                    }
                    text.append(value)
                }
            }
        }
    }
}

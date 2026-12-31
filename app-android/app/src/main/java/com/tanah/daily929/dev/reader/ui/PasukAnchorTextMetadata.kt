package com.tanah.daily929.dev.reader.ui

import android.widget.TextView
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.text.PasukCanonicalSegmentRange
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.PasukDisplaySpans

/** Attaches canonical spoken-segment ranges to rendered pasuk rows for anchor geometry. */
internal object PasukAnchorTextMetadata {
    /** Stores the inputs needed to compute ranges lazily when a visible row is measured. */
    fun attach(scripture: TextView, pasuk: Pasuk, inputs: PasukDisplayInputs, showMarker: Boolean) {
        scripture.setTag(
            R.id.PasukCanonicalSegmentRanges,
            PendingRanges(pasuk, inputs, if (showMarker) Gematria.toLetters(pasuk.pasukNum).length + 1 else 0),
        )
    }

    /** Stores already-computed ranges; instrumentation fixtures use this seam for shaped rows. */
    fun attachRanges(scripture: TextView, ranges: List<PasukCanonicalSegmentRange>) {
        scripture.setTag(R.id.PasukCanonicalSegmentRanges, ranges)
    }

    /** Returns the canonical ranges attached to [scripture], computing one row's ranges on first use. */
    fun ranges(scripture: TextView): List<PasukCanonicalSegmentRange> =
        when (val stored = scripture.getTag(R.id.PasukCanonicalSegmentRanges)) {
            is PendingRanges -> PasukDisplaySpans.canonicalSegmentRanges(
                stored.pasuk,
                stored.inputs,
                scripture.text.toString(),
                from = stored.markerLength,
            ).also { computed -> attachRanges(scripture, computed) }
            is List<*> -> stored.filterIsInstance<PasukCanonicalSegmentRange>()
            else -> emptyList()
        }

    private data class PendingRanges(
        val pasuk: Pasuk,
        val inputs: PasukDisplayInputs,
        val markerLength: Int,
    )
}

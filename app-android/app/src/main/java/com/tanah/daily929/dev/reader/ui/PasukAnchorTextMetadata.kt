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
    /** Computes and stores the ranges of [pasuk] inside the row's current rendered text. */
    fun attach(scripture: TextView, pasuk: Pasuk, inputs: PasukDisplayInputs, showMarker: Boolean) {
        val rendered = scripture.text.toString()
        val markerLength = if (showMarker) Gematria.toLetters(pasuk.pasukNum).length + 1 else 0
        attachRanges(
            scripture,
            PasukDisplaySpans.canonicalSegmentRanges(pasuk, inputs, rendered, from = markerLength),
        )
    }

    /** Stores already-computed ranges; instrumentation fixtures use this seam for shaped rows. */
    fun attachRanges(scripture: TextView, ranges: List<PasukCanonicalSegmentRange>) {
        scripture.setTag(R.id.PasukCanonicalSegmentRanges, ranges)
    }

    /** Returns the canonical ranges attached to [scripture], or an empty list for a foreign/fixture row. */
    fun ranges(scripture: TextView): List<PasukCanonicalSegmentRange> {
        val stored = scripture.getTag(R.id.PasukCanonicalSegmentRanges) as? List<*>
        return stored?.filterIsInstance<PasukCanonicalSegmentRange>().orEmpty()
    }
}

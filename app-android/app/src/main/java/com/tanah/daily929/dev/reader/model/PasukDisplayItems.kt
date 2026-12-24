package com.tanah.daily929.dev.reader.model

import com.tanah.daily929.dev.reader.data.Pasuk

/**
 * One row of the pasukim display list — a logical pasuk plus the copy
 * identity שניים מקרא assigns it. Pure transform: the logical pasuk list is
 * never modified.
 */
class PasukDisplayItem(
    /** The logical pasuk backing this row. */
    val pasuk: Pasuk,

    /** Whether this row is the second rendering of its pasuk in שניים מקרא. */
    val isRepeatedCopy: Boolean,

    /** Whether this row is the pasuk's last copy — the perushim ride it (#2403). */
    val isLastCopy: Boolean,
)

/**
 * The display-item list transform of the reference `PasukDisplayItems`:
 * one row per pasuk, or two when שניים מקרא repeats each pasuk
 * consecutively (pasuk 1, pasuk 1, pasuk 2, pasuk 2…). Font sizes resolve
 * at render time in the Android port — the list carries identity only.
 */
object PasukDisplayItems {

    /** Base pasuk text size in sp, before the user's font factor. */
    const val PASUK_FONT_SIZE_BASE = 18f

    /** Base pasuk-number marker size in sp, before the user's font factor. */
    const val PASUK_MARKER_FONT_SIZE_BASE = 16f

    /** Creates the display rows of [pesukim]; [repeatEachPasuk] is the שניים מקרא doubling. */
    fun create(pesukim: List<Pasuk>, repeatEachPasuk: Boolean): List<PasukDisplayItem> {
        if (pesukim.isEmpty()) {
            return emptyList()
        }
        val items = ArrayList<PasukDisplayItem>(pesukim.size * if (repeatEachPasuk) 2 else 1)
        for (pasuk in pesukim) {
            items.add(PasukDisplayItem(pasuk, isRepeatedCopy = false, isLastCopy = !repeatEachPasuk))
            if (repeatEachPasuk) {
                items.add(PasukDisplayItem(pasuk, isRepeatedCopy = true, isLastCopy = true))
            }
        }
        return items
    }
}

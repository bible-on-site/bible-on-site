package com.tanah.daily929.dev.shell

/** Process-death restoration payload of the reader's transient perushim interaction. */
internal data class ReaderInteractionRestore(
    /** Whether the commentary sheet was open. */
    val sheetOpen: Boolean,
    /** Live sheet search query. */
    val sheetQuery: String,
    /** Sheet list scroll position in pixels. */
    val sheetScrollY: Int,
    /** Focused pasuk number, or null when the overlay was closed. */
    val focusedPasukNum: Int?,
    /** Session commentary checkbox ids in click order. */
    val checkedPerushim: List<Int>,
) {
    fun serialize(): String = listOf(
        VERSION,
        if (sheetOpen) "1" else "0",
        sheetScrollY.toString(),
        focusedPasukNum?.toString().orEmpty(),
        checkedPerushim.joinToString(","),
        sheetQuery,
    ).joinToString(";")

    companion object {
        fun deserialize(payload: String?): ReaderInteractionRestore? {
            val fields = payload?.split(';', limit = FIELD_COUNT)
                ?.takeIf { it.size == FIELD_COUNT && it.first() == VERSION }
                ?: return null
            val (_, open, scroll, focus, ids) = fields
            val scrollY = scroll.toIntOrNull()
            val focusedPasuk = focus.toIntOrNull()
            val checked = if (ids.isEmpty()) emptyList() else ids.split(',').map(String::toIntOrNull)
            val validFocus = focus.isEmpty() || focusedPasuk != null && focusedPasuk > 0
            val validScroll = scrollY != null && scrollY >= 0
            val validSelection = validFocus && checked.all { it != null && it > 0 }
            val validOpen = open == "0" || open == "1"
            return if (validOpen && validScroll && validSelection) {
                ReaderInteractionRestore(open == "1", fields.last(), scrollY, focusedPasuk, checked.filterNotNull())
            } else {
                null
            }
        }

        private const val VERSION = "readerv1"
        private const val FIELD_COUNT = 6
    }
}

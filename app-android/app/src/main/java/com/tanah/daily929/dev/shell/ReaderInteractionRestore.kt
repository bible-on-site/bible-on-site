package com.tanah.daily929.dev.shell

/** Process-death restoration payload of the reader's transient study interaction. */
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
    /** Logical selected pasuk numbers of the current perek in click order. */
    val selectedPasukNums: List<Int> = emptyList(),
) {
    fun serialize(): String = listOf(
        VERSION_V2,
        if (sheetOpen) "1" else "0",
        sheetScrollY.toString(),
        focusedPasukNum?.toString().orEmpty(),
        checkedPerushim.joinToString(","),
        selectedPasukNums.joinToString(","),
        sheetQuery,
    ).joinToString(";")

    companion object {
        /**
         * Restores one complete interaction payload. Schema v1 remains readable
         * for compatibility and carries no logical text selection; malformed
         * v2 selection fields discard the whole interaction rather than a subset.
         */
        fun deserialize(payload: String?): ReaderInteractionRestore? {
            val version = payload?.substringBefore(';') ?: return null
            return when (version) {
                VERSION_V1 -> deserializeVersioned(payload, VERSION_V1, V1_FIELD_COUNT, includesSelection = false)
                VERSION_V2 -> deserializeVersioned(payload, VERSION_V2, V2_FIELD_COUNT, includesSelection = true)
                else -> null
            }
        }

        private fun deserializeVersioned(
            payload: String,
            version: String,
            fieldCount: Int,
            includesSelection: Boolean,
        ): ReaderInteractionRestore? {
            val fields = payload.split(';', limit = fieldCount)
                .takeIf { it.size == fieldCount && it.first() == version }
                ?: return null
            val open = fields[OPEN_FIELD]
            val scrollY = fields[SCROLL_FIELD].toIntOrNull()
            val focusedPasuk = fields[FOCUS_FIELD].toIntOrNull()
            val checked = parsePositiveIds(fields[CHECKED_FIELD], requireDistinct = false)
            val selected = if (includesSelection) {
                parsePositiveIds(fields[SELECTED_FIELD], requireDistinct = true)
            } else {
                emptyList()
            }
            val validFocus = fields[FOCUS_FIELD].isEmpty() || focusedPasuk != null && focusedPasuk > 0
            val validScroll = scrollY != null && scrollY >= 0
            val validSelection = validFocus && checked != null && selected != null
            val validOpen = open == "0" || open == "1"
            return if (validOpen && validScroll && validSelection) {
                ReaderInteractionRestore(
                    sheetOpen = open == "1",
                    sheetQuery = fields.last(),
                    sheetScrollY = scrollY,
                    focusedPasukNum = focusedPasuk,
                    checkedPerushim = checked.orEmpty(),
                    selectedPasukNums = selected.orEmpty(),
                )
            } else {
                null
            }
        }

        private fun parsePositiveIds(encoded: String, requireDistinct: Boolean): List<Int>? {
            val values = encoded.takeIf { it.isNotEmpty() }
                ?.split(',')
                ?.map { it.toIntOrNull() }
                .orEmpty()
            val ids = values.filterNotNull()
            val malformed = encoded.isNotEmpty() && values.any { it == null || it <= 0 }
            val distinct = !requireDistinct || ids.toSet().size == ids.size
            return when {
                encoded.isEmpty() -> emptyList()
                malformed || !distinct -> null
                else -> ids
            }
        }

        private const val VERSION_V1 = "readerv1"
        private const val VERSION_V2 = "readerv2"
        private const val V1_FIELD_COUNT = 6
        private const val V2_FIELD_COUNT = 7
        private const val OPEN_FIELD = 1
        private const val SCROLL_FIELD = 2
        private const val FOCUS_FIELD = 3
        private const val CHECKED_FIELD = 4
        private const val SELECTED_FIELD = 5
    }
}

package com.tanah.daily929.dev.shell

import androidx.core.view.isVisible
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface

/** Captures the live reader interaction atomically before a recreation or native-surface handoff. */
internal fun PerekReaderSurface.interactionSnapshot(): ReaderInteractionRestore {
    val (sheetOpen, sheetQuery, sheetScrollY) = perushimChrome.sheetInteractionState()
    return ReaderInteractionRestore(
        sheetOpen = sheetOpen,
        sheetQuery = sheetQuery,
        sheetScrollY = sheetScrollY,
        focusedPasukNum = perushimChrome.focusedPasuk.overlay.focusedPasukNum.takeIf { it > 0 }
            ?: pendingFocusedPasuk,
        checkedPerushim = perushimFeature.currentSnapshot.checkedPerushim.toList(),
        selectedPasukNums = controller.selectedPasukNums.toList(),
        menuOpen = menuOverlayFrame.isVisible,
        searchOpen = searchOverlay?.isOpen == true,
        searchQuery = searchOverlay?.querySnapshot.orEmpty(),
    )
}

/** Recreation and native-surface handoff payload of the reader's transient study interaction. */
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
    /** Whether the reader menu overlay was open. */
    val menuOpen: Boolean = false,
    /** Whether the in-reader search overlay was open. */
    val searchOpen: Boolean = false,
    /** Live in-reader search query. */
    val searchQuery: String = "",
) {
    /**
     * Schema v3 appends the transient overlay fields before the two free-text
     * queries. `%` and `;` are escaped inside both queries so the payload stays
     * readable while user text cannot corrupt the field boundaries.
     */
    fun serialize(): String = listOf(
        VERSION_V3,
        if (sheetOpen) "1" else "0",
        sheetScrollY.toString(),
        focusedPasukNum?.toString().orEmpty(),
        checkedPerushim.joinToString(","),
        selectedPasukNums.joinToString(","),
        if (menuOpen) "1" else "0",
        if (searchOpen) "1" else "0",
        escapeQuery(searchQuery),
        escapeQuery(sheetQuery),
    ).joinToString(";")

    companion object {
        /**
         * Restores one complete interaction payload. Schemas v1/v2 remain readable
         * for compatibility and simply carry no transient overlay state; malformed
         * selection or overlay fields discard the whole interaction rather than a subset.
         */
        fun deserialize(payload: String?): ReaderInteractionRestore? {
            val version = payload?.substringBefore(';') ?: return null
            return when (version) {
                VERSION_V1 -> deserializeVersioned(payload, VERSION_V1, V1_FIELD_COUNT, includesSelection = false)
                VERSION_V2 -> deserializeVersioned(payload, VERSION_V2, V2_FIELD_COUNT, includesSelection = true)
                VERSION_V3 -> deserializeV3(payload)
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

        private fun deserializeV3(payload: String): ReaderInteractionRestore? {
            val fields = payload.split(';')
                .takeIf { it.size == V3_FIELD_COUNT && it.first() == VERSION_V3 }
                ?: return null
            return parseV3Core(fields)?.let { core ->
                parseV3Overlay(fields)?.let { overlay ->
                    ReaderInteractionRestore(
                        sheetOpen = core.sheetOpen,
                        sheetQuery = overlay.sheetQuery,
                        sheetScrollY = core.sheetScrollY,
                        focusedPasukNum = core.focusedPasukNum,
                        checkedPerushim = core.checkedPerushim,
                        selectedPasukNums = core.selectedPasukNums,
                        menuOpen = overlay.menuOpen,
                        searchOpen = overlay.searchOpen,
                        searchQuery = overlay.searchQuery,
                    )
                }
            }
        }

        private fun parseV3Core(fields: List<String>): V3CoreRestore? {
            val open = fields[OPEN_FIELD]
            val scrollY = fields[SCROLL_FIELD].toIntOrNull()
            val focusedPasuk = fields[FOCUS_FIELD].toIntOrNull()
            val checked = parsePositiveIds(fields[CHECKED_FIELD], requireDistinct = false)
            val selected = parsePositiveIds(fields[SELECTED_FIELD], requireDistinct = true)
            val validFocus = fields[FOCUS_FIELD].isEmpty() || focusedPasuk?.let { it > 0 } == true
            val validScroll = scrollY?.let { it >= 0 } == true
            val validSelection = validFocus && checked != null && selected != null
            val validCore = isBinaryFlag(open) && validScroll && validSelection
            if (!validCore) return null
            return V3CoreRestore(
                sheetOpen = open == OPEN_FLAG,
                sheetScrollY = checkNotNull(scrollY),
                focusedPasukNum = focusedPasuk,
                checkedPerushim = checked.orEmpty(),
                selectedPasukNums = selected.orEmpty(),
            )
        }

        private fun parseV3Overlay(fields: List<String>): V3OverlayRestore? {
            val menuOpen = fields[MENU_OPEN_FIELD]
            val searchOpen = fields[SEARCH_OPEN_FIELD]
            val searchQuery = decodeQuery(fields[SEARCH_QUERY_FIELD])
            val sheetQuery = decodeQuery(fields[SHEET_QUERY_FIELD])
            val validBits = isBinaryFlag(menuOpen) && isBinaryFlag(searchOpen)
            val overlapping = menuOpen == OPEN_FLAG && searchOpen == OPEN_FLAG
            val closedWithQuery = searchOpen == CLOSED_FLAG && searchQuery?.isNotEmpty() == true
            val validQueries = searchQuery != null && sheetQuery != null
            val validState = validBits && !overlapping && !closedWithQuery
            return if (validQueries && validState) {
                V3OverlayRestore(
                    menuOpen = menuOpen == OPEN_FLAG,
                    searchOpen = searchOpen == OPEN_FLAG,
                    searchQuery = searchQuery.orEmpty(),
                    sheetQuery = sheetQuery.orEmpty(),
                )
            } else {
                null
            }
        }

        private fun isBinaryFlag(encoded: String): Boolean = encoded == CLOSED_FLAG || encoded == OPEN_FLAG

        private data class V3CoreRestore(
            val sheetOpen: Boolean,
            val sheetScrollY: Int,
            val focusedPasukNum: Int?,
            val checkedPerushim: List<Int>,
            val selectedPasukNums: List<Int>,
        )

        private data class V3OverlayRestore(
            val menuOpen: Boolean,
            val searchOpen: Boolean,
            val searchQuery: String,
            val sheetQuery: String,
        )

        /** Escapes only the delimiter and escape introducer; Hebrew query text stays readable. */
        private fun escapeQuery(value: String): String = buildString(value.length) {
            for (char in value) {
                when (char) {
                    '%' -> append("%25")
                    ';' -> append("%3B")
                    else -> append(char)
                }
            }
        }

        private fun decodeQuery(encoded: String): String? {
            val decoded = StringBuilder(encoded.length)
            var index = 0
            while (index < encoded.length) {
                val char = encoded[index]
                if (char != '%') {
                    decoded.append(char)
                    index++
                    continue
                }
                when (encoded.substring(index, minOf(index + ESCAPE_LENGTH, encoded.length))) {
                    ESCAPED_PERCENT -> decoded.append('%')
                    ESCAPED_SEMICOLON -> decoded.append(';')
                    else -> return null
                }
                index += ESCAPE_LENGTH
            }
            return decoded.toString()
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
        private const val VERSION_V3 = "readerv3"
        private const val V1_FIELD_COUNT = 6
        private const val V2_FIELD_COUNT = 7
        private const val V3_FIELD_COUNT = 10
        private const val OPEN_FIELD = 1
        private const val SCROLL_FIELD = 2
        private const val FOCUS_FIELD = 3
        private const val CHECKED_FIELD = 4
        private const val SELECTED_FIELD = 5
        private const val MENU_OPEN_FIELD = 6
        private const val SEARCH_OPEN_FIELD = 7
        private const val SEARCH_QUERY_FIELD = 8
        private const val SHEET_QUERY_FIELD = 9
        private const val ESCAPED_PERCENT = "%25"
        private const val ESCAPED_SEMICOLON = "%3B"
        private const val ESCAPE_LENGTH = 3
        private const val CLOSED_FLAG = "0"
        private const val OPEN_FLAG = "1"
    }
}

package com.tanah.daily929.dev.reader.ui.perushim

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.reader.perushim.PerushNoteDisplay
import com.tanah.daily929.dev.reader.perushim.PerushimReaderSnapshot

/** Longest perek of Tanah (תהלים קיט). */
private const val MAX_PESUKIM_PER_PEREK = 176

/** What the docked perushim lane presents. */
internal enum class PerushimCompanionView { LOADING, SELECTOR, READING }

/** One commentary block of the docked reading list. */
internal data class CompanionPerushRow(
    val pasukNum: Int,
    val display: PerushNoteDisplay,
    val startsPasuk: Boolean,
)

/** Checked commentary of the loaded perek in pasuk then catalog order. */
internal fun companionRows(snapshot: PerushimReaderSnapshot): List<CompanionPerushRow> =
    (1..MAX_PESUKIM_PER_PEREK).flatMap { pasukNum ->
        snapshot.displaysForPasuk(pasukNum).mapIndexed { index, display ->
            CompanionPerushRow(pasukNum, display, startsPasuk = index == 0)
        }
    }

internal fun companionView(
    snapshot: PerushimReaderSnapshot,
    choosing: Boolean,
    hasRows: Boolean,
): PerushimCompanionView = when {
    !snapshot.chapterLoadSettled -> PerushimCompanionView.LOADING
    choosing || !hasRows -> PerushimCompanionView.SELECTOR
    else -> PerushimCompanionView.READING
}

/**
 * Lane state that outlives compaction: selector choice and the reading position of one perek.
 * Commentary HTML publishes after layout, so measured block heights are kept to hold each
 * block's place until its content is back.
 */
internal class PerushimCompanionMemory(
    perekId: Int = 0,
    choosing: Boolean = false,
    firstRow: Int = 0,
    firstRowOffset: Int = 0,
    /** Last measured height per commentary block, the placeholder of a block still loading. */
    val blockHeights: HashMap<String, Int> = HashMap(),
) {
    var choosing by mutableStateOf(choosing)
    var perekId = perekId
        private set
    var listState = LazyListState(firstRow, firstRowOffset)
        private set

    /** A new perek starts at its top; the same perek keeps its position. */
    fun readingListFor(shownPerekId: Int): LazyListState {
        if (shownPerekId != perekId) {
            perekId = shownPerekId
            listState = LazyListState()
            blockHeights.clear()
        }
        return listState
    }

    fun save(): HashMap<String, Any> = hashMapOf(
        PEREK to perekId,
        CHOOSING to choosing,
        ROW to listState.firstVisibleItemIndex,
        OFFSET to listState.firstVisibleItemScrollOffset,
        HEIGHTS to HashMap(blockHeights),
    )

    companion object {
        private const val PEREK = "perek"
        private const val CHOOSING = "choosing"
        private const val ROW = "row"
        private const val OFFSET = "offset"
        private const val HEIGHTS = "heights"

        /** The memory written by [save], or a fresh one when there is none. */
        fun restore(state: Map<*, *>?): PerushimCompanionMemory {
            val heights = (state?.get(HEIGHTS) as? Map<*, *>).orEmpty()
            return PerushimCompanionMemory(
                perekId = state?.get(PEREK) as? Int ?: 0,
                choosing = state?.get(CHOOSING) as? Boolean ?: false,
                firstRow = state?.get(ROW) as? Int ?: 0,
                firstRowOffset = state?.get(OFFSET) as? Int ?: 0,
                blockHeights = heights.entries.associateTo(HashMap()) { (key, height) ->
                    key.toString() to (height as? Int ?: 0)
                },
            )
        }
    }
}

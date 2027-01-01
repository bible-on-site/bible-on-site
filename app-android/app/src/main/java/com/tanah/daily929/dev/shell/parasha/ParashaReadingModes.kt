package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.parasha.ParashaDisplayRow
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.reader.text.TikkunKorimTextBuilder
import com.tanah.daily929.dev.reader.text.TikkunWord

internal class ParashaReadingModes {
    var shnayimMikraEnabled by mutableStateOf(false)
        private set
    var tikkunKorimEnabled by mutableStateOf(false)
        private set
    var tikkunMarksHidden by mutableStateOf(false)
        private set

    /** Whether the Torah reading is shown as an open Sefer Torah. */
    var scrollEnabled by mutableStateOf(false)
        private set

    fun toggleScroll() {
        scrollEnabled = !scrollEnabled
    }

    fun toggleShnayimMikra() {
        shnayimMikraEnabled = !shnayimMikraEnabled
    }

    fun toggleTikkunKorim() {
        tikkunKorimEnabled = !tikkunKorimEnabled
        tikkunMarksHidden = false
    }

    fun toggleTikkunMarks() {
        if (tikkunKorimEnabled) tikkunMarksHidden = !tikkunMarksHidden
    }

    fun applyTaamimMode(preferences: AppPreferences, mode: TaamimMode) {
        preferences.taamimMode = when (mode) {
            TaamimMode.MESHULAV -> AppPreferences.TAAMIM_MESHULAV
            TaamimMode.TACHTON -> AppPreferences.TAAMIM_TACHTON
            TaamimMode.ELYON -> AppPreferences.TAAMIM_ELYON
        }
    }
}

internal sealed interface ParashaReadingItem {
    val key: String
}

internal data class ParashaReadingRow(
    val row: ParashaDisplayRow,
    val repeatedCopy: Boolean = false,
) : ParashaReadingItem {
    override val key: String get() = if (repeatedCopy) "${row.key}-repeat" else row.key
    val showPasukNumber: Boolean get() = row is ParashaDisplayRow.PasukRow && !repeatedCopy
}

internal data class ParashaTikkunRun(
    val rows: List<ParashaDisplayRow.PasukRow>,
    val repeatPesukim: Boolean,
) : ParashaReadingItem {
    override val key: String get() = rows.first().key

    fun words(inputs: PasukDisplayInputs): List<TikkunWord> = TikkunKorimTextBuilder.buildWords(
        pesukim = rows.map { it.pasuk },
        repeatEachPasuk = repeatPesukim,
        inputs = inputs,
        pasukNumeral = Gematria::toLetters,
    )
}

internal fun parashaReadingRows(
    rows: List<ParashaDisplayRow>,
    repeatPesukim: Boolean,
    tikkunEnabled: Boolean = false,
): List<ParashaReadingItem> = if (tikkunEnabled) parashaTikkunRows(rows, repeatPesukim) else buildList {
    for (row in rows) {
        add(ParashaReadingRow(row))
        if (repeatPesukim && row is ParashaDisplayRow.PasukRow) add(ParashaReadingRow(row, repeatedCopy = true))
    }
}

private fun parashaTikkunRows(
    rows: List<ParashaDisplayRow>,
    repeatPesukim: Boolean,
): List<ParashaReadingItem> = buildList {
    val pending = mutableListOf<ParashaDisplayRow.PasukRow>()
    fun flushRun() {
        if (pending.isNotEmpty()) {
            add(ParashaTikkunRun(pending.toList(), repeatPesukim))
            pending.clear()
        }
    }

    for (row in rows) {
        if (row is ParashaDisplayRow.PasukRow) {
            pending.add(row)
        } else {
            flushRun()
            add(ParashaReadingRow(row))
        }
    }
    flushRun()
}

internal fun restoreParashaRepeatAnchor(
    listState: LazyListState,
    displayedRows: List<ParashaReadingItem>,
    baseRows: List<ParashaDisplayRow>,
) {
    val visibleRow = displayedRows.getOrNull(listState.firstVisibleItemIndex) as? ParashaReadingRow ?: return
    if (!visibleRow.repeatedCopy) return
    val target = baseRows.indexOfFirst { it.key == visibleRow.row.key }
    if (target >= 0) listState.requestScrollToItem(target, listState.firstVisibleItemScrollOffset)
}

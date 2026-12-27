package com.tanah.daily929.dev.shell.parasha

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.parasha.ParashaDisplayRow
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.text.TaamimMode

internal class ParashaReadingModes {
    var shnayimMikraEnabled by mutableStateOf(false)
        private set
    var tikkunKorimEnabled by mutableStateOf(false)
        private set
    var tikkunMarksHidden by mutableStateOf(false)
        private set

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

internal data class ParashaReadingRow(
    val row: ParashaDisplayRow,
    val repeatedCopy: Boolean = false,
) {
    val key: String get() = if (repeatedCopy) "${row.key}-repeat" else row.key
    val showPasukNumber: Boolean get() = row is ParashaDisplayRow.PasukRow && !repeatedCopy
}

internal fun parashaReadingRows(
    rows: List<ParashaDisplayRow>,
    repeatPesukim: Boolean,
): List<ParashaReadingRow> = buildList {
    for (row in rows) {
        add(ParashaReadingRow(row))
        if (repeatPesukim && row is ParashaDisplayRow.PasukRow) add(ParashaReadingRow(row, repeatedCopy = true))
    }
}

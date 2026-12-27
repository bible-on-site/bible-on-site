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

internal fun parashaReadingRows(
    rows: List<ParashaDisplayRow>,
    repeatPesukim: Boolean,
): List<ParashaDisplayRow> = if (!repeatPesukim) {
    rows
} else {
    buildList {
        for (row in rows) {
            add(row)
            if (row is ParashaDisplayRow.PasukRow) add(row.copy(key = "${row.key}-repeat"))
        }
    }
}

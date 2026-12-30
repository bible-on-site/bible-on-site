package com.tanah.daily929.dev.shell.preferences

import androidx.compose.runtime.Composable
import com.tanah.daily929.dev.catalog.PerekCatalog

/** The על הפרק family: the startup perek and the masora opt-in. */
@Composable
internal fun PerekPreferenceCards(state: ReadingPreferencesState) {
    PreferenceCard("הפרק שיוצג בעת הפעלת היישומון") {
        PreferenceRadioRow(
            automationId = "PerekTodaysOption",
            label = "הפרק של היום",
            hint = "הפרק המשויך לתאריך של היום",
            selected = state.perekToLoad == PerekCatalog.PEREK_TO_LOAD_TODAYS,
            onSelect = { state.perekToLoad = PerekCatalog.PEREK_TO_LOAD_TODAYS },
        )
        PreferenceRadioRow(
            automationId = "PerekLastLearntOption",
            label = "האחרון שלמדתי",
            hint = "ממשיכים מאיפה שעצרתם",
            selected = state.perekToLoad == PerekCatalog.PEREK_TO_LOAD_LAST_LEARNT,
            onSelect = { state.perekToLoad = PerekCatalog.PEREK_TO_LOAD_LAST_LEARNT },
        )
    }
    PreferenceCard("מסורה על הפרק") {
        PreferenceSwitchRow("MasoraMenuEnabledSwitch", "הצגת מסורה על הפרק", state.masoraEnabled) {
            state.masoraEnabled = it
        }
    }
}

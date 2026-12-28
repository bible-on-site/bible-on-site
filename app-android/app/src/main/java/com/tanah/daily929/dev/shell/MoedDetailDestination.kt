package com.tanah.daily929.dev.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.moadim.MoadimRepository
import com.tanah.daily929.dev.moadim.MoedDetailScreen
import com.tanah.daily929.dev.moadim.MoedReadingDisplay
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.divineNameMaskingOptions

/** The Moed detail destination — divine-name masking resolves from live preferences inside the animation lane. */
@Composable
internal fun MoedDetailDestination(
    moadim: MoadimRepository,
    slug: String,
    state: ShellState,
    capsuleVisible: Boolean,
) {
    val preferences = state.preferences
    val masking = remember(preferences, state.preferenceVersion) {
        preferences?.divineNameMaskingOptions() ?: DivineNameMaskingOptions.DISABLED
    }
    var selectedSlug by rememberSaveable(slug) { mutableStateOf(slug) }
    key(selectedSlug) {
        MoedDetailScreen(moadim, selectedSlug, capsuleVisible, MoedReadingDisplay(state.catalog, masking)) {
            selectedSlug = it
        }
    }
}

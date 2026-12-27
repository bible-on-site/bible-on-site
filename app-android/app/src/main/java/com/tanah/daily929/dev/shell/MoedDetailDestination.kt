package com.tanah.daily929.dev.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import com.tanah.daily929.dev.moadim.MoadimRepository
import com.tanah.daily929.dev.moadim.MoedDetailScreen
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
    MoedDetailScreen(moadim, slug, state.catalog, capsuleVisible, masking)
}

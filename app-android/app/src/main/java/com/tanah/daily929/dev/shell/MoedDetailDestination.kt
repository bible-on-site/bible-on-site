package com.tanah.daily929.dev.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.moadim.MoadimRepository
import com.tanah.daily929.dev.moadim.MoedArticlesDisplay
import com.tanah.daily929.dev.moadim.MoedArticleMode
import com.tanah.daily929.dev.moadim.MoedDetailContext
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
    var articlesOpen by rememberSaveable(slug) { mutableStateOf(false) }
    val dismissArticles = remember {
        {
            if (articlesOpen) {
                articlesOpen = false
                true
            } else {
                false
            }
        }
    }
    DisposableEffect(state, dismissArticles) {
        state.dismissMoedArticles = dismissArticles
        onDispose {
            if (state.dismissMoedArticles === dismissArticles) state.dismissMoedArticles = null
        }
    }
    val articles = state.articleFeature?.let { feature ->
        MoedArticlesDisplay(
            snapshot = state.starterSnapshot?.content,
            loading = state.articleStarterLoading,
            actions = feature.listActions(back = null),
        )
    }
    key(selectedSlug) {
        MoedDetailScreen(
            context = MoedDetailContext(moadim, selectedSlug) { selectedSlug = it },
            capsuleVisible = capsuleVisible,
            display = MoedReadingDisplay(
                catalog = state.catalog,
                masking = masking,
                recitationEnvironment = state.recitationEnvironment,
                preferences = preferences,
                preferenceVersion = state.preferenceVersion,
            ),
            articleMode = MoedArticleMode(
                display = articles,
                open = articlesOpen,
                onOpenChange = { articlesOpen = it },
            ),
        )
    }
}

package com.tanah.daily929.dev.search.ui

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.search.AndroidSearchEnvironment
import com.tanah.daily929.dev.shell.IndexPickerDialog
import com.tanah.daily929.dev.shell.ShellNavigator

/**
 * The shell-level host of the unified search surface — binds the environment
 * into the screen state, resolves result navigation through the shell
 * navigator, and hosts the perek picker the `@index` destination opens.
 */
@Composable
internal fun SearchScreenHost(
    environment: AndroidSearchEnvironment,
    catalog: PerekCatalog?,
    navigator: ShellNavigator,
    onOpenPerushimDownload: () -> Unit,
) {
    var pickerVisible by remember { mutableStateOf(false) }
    var sessionPayload by rememberSaveable { mutableStateOf("") }
    val restoredSession = remember { SearchSessionSnapshotCodec.deserialize(sessionPayload) }
    val state = remember {
        SearchScreenState(
            environment = environment,
            onNavigate = { result ->
                when (val resolution = SearchResultNavigator.resolve(result)) {
                    is SearchResultNavigator.Resolution.Push -> navigator.pushUser(
                        route = resolution.route,
                        searchReaderPerushLanding = resolution.perushLanding,
                    )
                    SearchResultNavigator.Resolution.OpenPerekPicker -> pickerVisible = true
                }
            },
            onOpenPerushimDownload = onOpenPerushimDownload,
            allowLoadMore = true,
        ).apply {
            restoredSession?.let(::restoreSession)
        }
    }
    val session = state.sessionSnapshot()
    SideEffect { sessionPayload = SearchSessionSnapshotCodec.serialize(session) }
    DisposableEffect(Unit) {
        state.seferNameLookup = { seferId ->
            catalog?.perakim?.values?.firstOrNull { it.seferId == seferId }?.seferName
        }
        state.open()
        onDispose { state.dispose() }
    }
    SearchScreen(
        state = state,
        modifier = Modifier.fillMaxSize(),
        onCloseSearch = { navigator.pop() },
    )

    if (pickerVisible && catalog != null) {
        IndexPickerDialog(
            catalog = catalog,
            onDismiss = { pickerVisible = false },
            onPerekChosen = { perekId ->
                pickerVisible = false
                navigator.pushUser(
                    ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, perekId = perekId),
                )
            },
        )
    }
}

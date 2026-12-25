package com.tanah.daily929.dev.search.ui

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.search.AndroidSearchEnvironment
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
    val state = remember {
        SearchScreenState(
            environment = environment,
            onNavigate = { result ->
                when (val resolution = SearchResultNavigator.resolve(result)) {
                    is SearchResultNavigator.Resolution.Push -> navigator.pushUser(resolution.route)
                    SearchResultNavigator.Resolution.OpenPerekPicker -> pickerVisible = true
                }
            },
            onOpenPerushimDownload = onOpenPerushimDownload,
        )
    }
    DisposableEffect(Unit) {
        state.seferNameLookup = { seferId ->
            catalog?.perakim?.values?.firstOrNull { it.seferId == seferId }?.seferName
        }
        state.open()
        onDispose { state.dispose() }
    }
    SearchScreen(state = state, modifier = Modifier.fillMaxSize())

    if (pickerVisible && catalog != null) {
        PerekPickerDialog(
            catalog = catalog,
            onDismiss = { pickerVisible = false },
            onSelected = { perekId ->
                pickerVisible = false
                navigator.pushUser(
                    ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, perekId = perekId),
                )
            },
        )
    }
}

/**
 * The perek picker the `@index` navigation destination opens — a compact
 * catalog list in canonical order. The reference's grid popup is richer; the
 * contractual core — pick any perek and land in the search reader — is exact.
 */
@Composable
private fun PerekPickerDialog(
    catalog: PerekCatalog,
    onDismiss: () -> Unit,
    onSelected: (Int) -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = {},
        dismissButton = {
            Text(
                "ביטול",
                modifier = androidx.compose.ui.Modifier
                    .clickable(onClick = onDismiss)
                    .padding(12.dp),
            )
        },
        title = { Text("ניווט בתנ\"ך") },
        text = {
            LazyColumn(modifier = Modifier.heightIn(max = 420.dp)) {
                items(catalog.perakim.values.sortedBy { it.perekId }) { perek ->
                    Text(
                        catalog.perekSource(perek.perekId) ?: "${perek.seferName} ${perek.perekNumber}",
                        fontSize = 15.sp,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { onSelected(perek.perekId) }
                            .padding(vertical = 10.dp, horizontal = 4.dp),
                    )
                }
            }
        },
    )
}

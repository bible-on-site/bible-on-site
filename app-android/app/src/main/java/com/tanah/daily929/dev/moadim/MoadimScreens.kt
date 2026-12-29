package com.tanah.daily929.dev.moadim

import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.shell.automationResourceId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun MoadimListScreen(
    repository: MoadimRepository,
    capsuleVisible: Boolean,
    catalogueScrollState: LazyListState,
    openMoed: (String) -> Unit,
) {
    var revision by remember { mutableIntStateOf(0) }
    val online = catalogueOnline()
    val state by produceState(MoadimState<MoadimCatalogue>(loading = true), repository, online, revision) {
        val cached = withContext(Dispatchers.IO) { repository.cachedCatalogue() }
        value = MoadimState(cached, loading = online)
        if (online) value = withContext(Dispatchers.IO) { repository.refreshCatalogue() }
    }
    val focused = LocalWindowInfo.current.isWindowFocused
    LaunchedEffect(focused) {
        if (focused && online && state.failed) revision++
    }
    val groups = remember(state.content) { state.content?.months().orEmpty() }
    val listState = if (state.loading && state.content == null) rememberLazyListState() else catalogueScrollState
    MoadimPage(capsuleVisible, listState = listState) {
        item {
            Heading("מועדים על הפרק")
            RefreshControls(state, "לא הצלחנו לעדכן את רשימת המועדים", online) { revision++ }
            if (groups.isEmpty() && !state.loading) {
                Text("אין מועדים להצגה", Modifier.automationResourceId("MoadimEmptyLabel"))
            }
        }
        groups.forEach { (month, occasions) ->
            item { Heading(month) }
            items(occasions) { moed ->
                OutlinedCard(
                    onClick = { openMoed(moed.slug) },
                    modifier = Modifier.fillMaxWidth().automationResourceId("MoedName"),
                ) {
                    Column(Modifier.padding(16.dp)) {
                        Text(moed.name, style = MaterialTheme.typography.titleMedium)
                        moed.dateLabel?.let { Text(it) }
                    }
                }
            }
        }
    }
}

@Composable
private fun catalogueOnline(): Boolean {
    val manager = LocalContext.current.getSystemService(ConnectivityManager::class.java)
    val initial = remember(manager) {
        manager?.getNetworkCapabilities(manager.activeNetwork).isCatalogueOnline
    }
    val connected by produceState(initial, manager) {
        if (manager == null) return@produceState
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                    value = manager.getNetworkCapabilities(network).isCatalogueOnline
                }
            }

            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
                value = capabilities.isCatalogueOnline
            }

            override fun onLost(network: Network) {
                value = false
            }
        }
        manager.registerDefaultNetworkCallback(callback)
        value = manager.getNetworkCapabilities(manager.activeNetwork).isCatalogueOnline
        awaitDispose { manager.unregisterNetworkCallback(callback) }
    }
    return connected
}

private val NetworkCapabilities?.isCatalogueOnline: Boolean
    get() = this?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true

package com.tanah.daily929.dev.moadim

import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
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
    MoadimPage(
        capsuleVisible,
        listState = listState,
        density = MoadimListDensity(horizontalPaddingDp = 8, itemSpacingDp = 6),
    ) {
        item {
            RefreshControls(state, "לא הצלחנו לעדכן את רשימת המועדים", online) { revision++ }
            if (groups.isEmpty() && !state.loading) {
                Text(
                    "הקטלוג אינו זמין - בדקו את החיבור ונסו שוב",
                    Modifier.automationResourceId("MoadimEmptyLabel"),
                )
            }
        }
        groups.forEach { (month, occasions) ->
            item { MoedMonthHeader(month) }
            items(occasions) { moed ->
                MoedListRow(moed) { openMoed(moed.slug) }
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

package com.tanah.daily929.dev.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import com.tanah.daily929.dev.navigation.ShellRoute

@Composable
internal fun rememberDiscoveryState(stack: List<ShellRoute>): SaveableStateHolder {
    val holder = rememberSaveableStateHolder()
    val retained = remember { mutableSetOf<String>() }
    val active = stack.mapIndexedNotNull { index, route -> route.discoveryStateKey(index + 1) }.toSet()
    SideEffect {
        (retained - active).forEach(holder::removeState)
        retained.clear()
        retained.addAll(active)
    }
    return holder
}

internal fun ShellRoute.discoveryStateKey(depth: Int): String? = when (this) {
    ShellRoute.HomeSearch -> "search:$depth"
    ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.AUTHORS) -> "authors:$depth"
    is ShellRoute.MoedDetail -> "moed:$slug:$depth"
    else -> null
}

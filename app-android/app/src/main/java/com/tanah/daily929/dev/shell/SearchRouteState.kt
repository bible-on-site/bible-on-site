package com.tanah.daily929.dev.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import com.tanah.daily929.dev.navigation.ShellRoute

/**
 * Saveable-state ownership of pushed search surfaces. A reader push must not
 * discard the search query beneath it, while a surface removed by Back releases
 * its restoration bucket exactly once. Extracted from the retired phase-one
 * search screen; the unified search host consumes the same shell contract.
 */
@Composable
internal fun rememberGlobalSearchState(stack: List<ShellRoute>): SaveableStateHolder {
    val holder = rememberSaveableStateHolder()
    val retainedDepths = remember { mutableSetOf<Int>() }
    val depths = stack.mapIndexedNotNull { index, route ->
        if (route == ShellRoute.HomeSearch) index + 1 else null
    }.toSet()
    SideEffect {
        (retainedDepths - depths).forEach(holder::removeState)
        retainedDepths.clear()
        retainedDepths.addAll(depths)
    }
    return holder
}

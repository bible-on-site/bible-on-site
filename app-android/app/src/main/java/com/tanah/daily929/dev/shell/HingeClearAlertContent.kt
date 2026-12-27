package com.tanah.daily929.dev.shell

import androidx.compose.runtime.Composable

/**
 * Material alert anatomy of a hinge-clear dialog — the slots mirror AlertDialog's
 * own, so call sites keep the familiar named-argument shape inside one holder.
 */
internal class HingeClearAlertContent(
    val confirmButton: @Composable () -> Unit,
    val dismissButton: @Composable (() -> Unit)? = null,
    val title: @Composable (() -> Unit)? = null,
    val text: @Composable (() -> Unit)? = null,
)

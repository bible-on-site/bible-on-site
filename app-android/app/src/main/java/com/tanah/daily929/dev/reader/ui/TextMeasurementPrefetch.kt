package com.tanah.daily929.dev.reader.ui

import androidx.compose.foundation.text.LocalBackgroundTextMeasurementExecutor
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import java.util.concurrent.Executors

/** Warms word-layout measurement off the main thread while lazy rows are precomposed. */
@Composable
internal fun TextMeasurementPrefetch(content: @Composable () -> Unit) {
    val executor = remember {
        Executors.newSingleThreadExecutor { runnable ->
            Thread(runnable, "text-measure-prefetch")
        }
    }
    DisposableEffect(executor) {
        onDispose { executor.shutdown() }
    }
    CompositionLocalProvider(LocalBackgroundTextMeasurementExecutor provides executor) {
        content()
    }
}

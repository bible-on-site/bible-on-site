package com.tanah.daily929.dev.shell

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.Density
import androidx.compose.material3.windowsizeclass.ExperimentalMaterial3WindowSizeClassApi
import androidx.compose.material3.windowsizeclass.WindowWidthSizeClass
import androidx.compose.material3.windowsizeclass.calculateWindowSizeClass
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker

/**
 * Observes the live window through Material's window-size classifier and
 * Jetpack WindowManager's foldable display-feature channel. Rotation,
 * split-screen resizing, folding, and unfolding all recompose the shell with
 * new metrics while process-death restoration stays in the existing shell
 * snapshot pipeline.
 */
@OptIn(ExperimentalMaterial3WindowSizeClassApi::class)
@Composable
internal fun rememberShellWindowMetrics(): ShellWindowMetrics {
    val context = LocalContext.current
    val configuration = LocalConfiguration.current
    val density = LocalDensity.current
    val activity = remember(context) { context.findActivity() }
    val materialWidthClass = activity?.let { calculateWindowSizeClass(it).widthSizeClass }
    val containerSize = LocalWindowInfo.current.containerSize
    val widthDp = with(density) { containerSize.width.toDp().value }
    val heightDp = with(density) { containerSize.height.toDp().value }
    var foldingFeature by remember { mutableStateOf<FoldingFeature?>(null) }
    LaunchedEffect(activity) {
        foldingFeature = null
        if (activity != null) {
            WindowInfoTracker.getOrCreate(context).windowLayoutInfo(activity).collect { layoutInfo ->
                foldingFeature = layoutInfo.displayFeatures
                    .filterIsInstance<FoldingFeature>()
                    .firstOrNull()
            }
        }
    }
    return ShellWindowMetrics(
        widthDp = widthDp,
        heightDp = heightDp,
        widthClass = materialWidthClass?.toShellWidthClass() ?: ShellAdaptive.widthClass(widthDp),
        hinge = foldingFeature?.toShellHingeMetrics(density),
        fontScale = configuration.fontScale,
    )
}

/** Converts Material's width-size class into the shell policy's testable enum. */
private fun WindowWidthSizeClass.toShellWidthClass(): ShellWindowWidthClass = when (this) {
    WindowWidthSizeClass.Compact -> ShellWindowWidthClass.COMPACT
    WindowWidthSizeClass.Medium -> ShellWindowWidthClass.MEDIUM
    else -> ShellWindowWidthClass.EXPANDED
}

/** Converts Jetpack WindowManager fold state into density-independent window geometry. */
private fun FoldingFeature.toShellHingeMetrics(density: Density): ShellHingeMetrics =
    with(density) {
        ShellHingeMetrics(
            leftDp = bounds.left.toDp().value,
            topDp = bounds.top.toDp().value,
            rightDp = bounds.right.toDp().value,
            bottomDp = bounds.bottom.toDp().value,
            orientation = if (orientation == FoldingFeature.Orientation.VERTICAL) {
                ShellHingeOrientation.VERTICAL
            } else {
                ShellHingeOrientation.HORIZONTAL
            },
            separating = isSeparating,
            occluding = occlusionType == FoldingFeature.OcclusionType.FULL,
        )
    }

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

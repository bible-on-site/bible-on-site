package com.tanah.daily929.dev.reader.ui

import android.view.View
import com.tanah.daily929.dev.reader.ui.perushim.InlinePerushimBlockView

/** Viewport inputs of one exact perush-match landing measurement frame. */
internal data class PerushLandingViewport(
    /** Current content scroll position in pixels. */
    val scrollY: Int,
    /** Scroll-view height in pixels. */
    val viewportHeight: Int,
    /** Top floating-chrome occlusion in pixels. */
    val topInset: Float,
    /** Bottom floating-chrome occlusion in pixels. */
    val bottomInset: Float,
    /** One density-independent pixel in device pixels — the reference alignment tolerance. */
    val density: Float,
    /** Preferred gap between readable viewport top and the landed match/name edge. */
    val margin: Float,
) {
    /** Readable viewport top in viewport coordinates. */
    val top: Float get() = topInset

    /** Readable viewport bottom in viewport coordinates, including the reference one-density floor. */
    val bottom: Float get() = viewportHeight - bottomInset - density
}

/** Derived measurement of one perush match/name frame. */
internal data class PerushLandingMeasurement(
    /** Whether the match line is readable in the viewport. */
    val matchReadable: Boolean,
    /** Whether the perush-name center is visible. */
    val nameVisible: Boolean,
    /** Whether name and match can share the viewport at the preferred margin. */
    val nameAndMatchFit: Boolean,
    /** Content scroll position that brings the name header into view at the margin. */
    val nameTargetScroll: Float,
    /** Content scroll position that makes the match itself readable. */
    val matchTargetScroll: Float,
)

/** One correction decision — stable frames carry no target. */
internal data class PerushLandingCorrection(
    /** Whether the frame satisfies the verified landing geometry. */
    val stable: Boolean,
    /** Desired unanimated content scroll position when correction is needed. */
    val targetScroll: Float?,
)

/** Pure measurement/decision math of the exact perush landing frame. */
internal object PerushLandingMeasurementMath {
    /** Measures the block's match and name geometry in both content and viewport coordinates. */
    fun measure(
        block: InlinePerushimBlockView,
        matchBounds: Pair<Int, Int>,
        contentTop: (View) -> Int,
        viewport: PerushLandingViewport,
    ): PerushLandingMeasurement {
        val contentViewTop = contentTop(block.matchMeasurementTarget).toFloat()
        val matchTopContent = contentViewTop + matchBounds.first
        val matchBottomContent = contentViewTop + matchBounds.second
        val matchTopViewport = matchTopContent - viewport.scrollY
        val matchBottomViewport = matchBottomContent - viewport.scrollY
        val matchReadable = SearchMatchLandingMath.matchIsReadable(
            matchTop = matchTopViewport,
            matchBottom = matchBottomViewport,
            top = viewport.top,
            bottom = viewport.bottom,
            alignmentTolerance = viewport.density,
        )
        val nameView = block.nameMeasurementTarget
        val nameTopContent = contentTop(nameView).toFloat()
        val nameCenterViewport = nameTopContent + nameView.height / 2f - viewport.scrollY
        val measuredMatchBottomContent = SearchMatchLandingMath.measuredMatchBottom(
            matchTop = matchTopContent,
            matchBottom = matchBottomContent,
            dockOverlaps = viewport.bottomInset > 0f,
            alignmentTolerance = viewport.density,
        )
        val fitGap = measuredMatchBottomContent - nameTopContent
        val measuredMatchBottomViewport = measuredMatchBottomContent - viewport.scrollY
        val matchHeight = (measuredMatchBottomViewport - matchTopViewport).coerceAtLeast(viewport.density)
        val matchTargetViewportTop = if (viewport.bottomInset > 0f) {
            SearchMatchLandingMath.matchTargetTop(
                matchHeight = matchHeight,
                top = viewport.top,
                bottom = viewport.bottom,
                margin = viewport.margin,
                alignmentTolerance = viewport.density,
            )
        } else {
            viewport.top + viewport.margin
        }
        return PerushLandingMeasurement(
            matchReadable = matchReadable,
            nameVisible = nameCenterViewport >= viewport.top && nameCenterViewport <= viewport.bottom,
            nameAndMatchFit = SearchMatchLandingMath.nameAndMatchFit(
                fitGap,
                viewport.top,
                viewport.bottom,
                viewport.margin,
            ),
            nameTargetScroll = nameTopContent - viewport.top - viewport.margin,
            matchTargetScroll = matchTopContent - matchTargetViewportTop,
        )
    }

    /** Decides whether the measured frame is stable or which exact target it must scroll toward. */
    fun correction(measurement: PerushLandingMeasurement): PerushLandingCorrection = when {
        measurement.matchReadable && (measurement.nameVisible || !measurement.nameAndMatchFit) ->
            PerushLandingCorrection(stable = true, targetScroll = null)
        measurement.matchReadable ->
            PerushLandingCorrection(stable = false, targetScroll = measurement.nameTargetScroll)
        else ->
            PerushLandingCorrection(stable = false, targetScroll = measurement.matchTargetScroll)
    }
}

package com.tanah.daily929.dev.reader.ui.perushim

import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.perushim.PerushProgressUnits
import com.tanah.daily929.dev.reader.perushim.PerushimReaderController
import com.tanah.daily929.dev.reader.ui.HairlineProgressBar
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import com.tanah.daily929.dev.reader.ui.PerekReaderController
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.reader.ui.ProductionAutomation
import com.tanah.daily929.dev.reader.ui.ReaderTheme
import com.tanah.daily929.dev.reader.ui.dp

/**
 * The second validated progress hairline tracking checked commentary beneath
 * the scripture axis. It owns the fill view and every measurement input —
 * the viewport anchor, content-end visibility, and realized-block shares —
 * so unrealized or still-loading blocks never fabricate interpolation.
 */
internal class PerushimProgressHairline(
    private val surface: PerekReaderSurface,
    private val feature: PerushimReaderController,
) {
    /** The full-width accessible hairline painting its traversed fraction. */
    val view = HairlineProgressBar(surface.context)

    private var pasukNums = emptyList<Int>()
    private var renderedPesukim: List<Pasuk>? = null
    private var anchorPasukNum = 1
    private var contentEndVisible = false

    init {
        view.id = R.id.PerushReadingProgressBar
        ProductionAutomation.apply(view, "PerushReadingProgressBar")
        view.contentDescription = "התקדמות קריאת הפירושים המוצגים"
        view.setFillColor(ReaderTheme.commentaryInk(ReaderTheme.isDark(surface.context)))
        view.visibility = View.GONE
        surface.progressTrack.addView(
            view,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                surface.dp(PERUSH_PROGRESS_HEIGHT_DP),
                Gravity.BOTTOM,
            ),
        )
    }

    /** Navigation resets the axis inputs before the next chapter measurement. */
    fun reset() {
        pasukNums = emptyList()
        renderedPesukim = null
        anchorPasukNum = 1
        contentEndVisible = false
        view.visibility = View.GONE
    }

    /** Rebuilds the pure commentary axis after a scripture payload renders. */
    fun payloadRendered(payload: PerekReaderController.PerekPayload) {
        if (payload.perekId != surface.displayedPerekId || renderedPesukim === payload.pesukim) {
            return
        }
        renderedPesukim = payload.pesukim
        pasukNums = payload.pesukim.map { it.pasukNum }
        rebuildProgress()
    }

    /** Rebuilds the validated axis after checkbox selection changes without re-rendering scripture. */
    fun rebuildProgress() {
        if (pasukNums.isNotEmpty()) {
            feature.rebuildProgress(pasukNums)
        }
        update()
    }

    /** Publishes a new viewport anchor into the commentary axis. */
    fun scrollAnchor(anchorPasuk: Int, endVisible: Boolean) {
        anchorPasukNum = anchorPasuk
        contentEndVisible = endVisible
        update()
    }

    /** Recomputes the measured fraction and republishes the fill width. */
    fun update() {
        val projection = feature.currentSnapshot.progressProjection
        if (!projection.visible || surface.controller.modes.tikkunKorimEnabled) {
            view.visibility = View.GONE
            return
        }
        val page = surface.carousel.currentPage() as? PerekPageContentView
        val blockFractions = page?.measureInlinePerushim(anchorPasukNum)
        val fraction = PerushProgressUnits.fraction(
            projection = projection,
            anchorPasukNum = anchorPasukNum,
            anchorBlockFractions = blockFractions,
            contentEndVisible = contentEndVisible,
        )
        view.visibility = View.VISIBLE
        view.setProgressFraction(fraction.toFloat())
    }

    private companion object {
        private const val PERUSH_PROGRESS_HEIGHT_DP = 2f
    }
}

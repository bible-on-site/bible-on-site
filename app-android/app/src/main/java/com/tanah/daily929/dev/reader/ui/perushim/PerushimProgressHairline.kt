package com.tanah.daily929.dev.reader.ui.perushim

import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.reader.perushim.PerushProgressUnits
import com.tanah.daily929.dev.reader.perushim.PerushimReaderController
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import com.tanah.daily929.dev.reader.ui.PerekReaderController
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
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
    /** The zero-width RTL-start fill attached beneath the scripture hairline. */
    val view = View(surface.context)

    private var anchorPasukNum = 1
    private var contentEndVisible = false

    init {
        view.id = R.id.PerushReadingProgressBar
        view.contentDescription = "התקדמות קריאת הפירושים המוצגים"
        view.setBackgroundColor(COMMENTARY_PROGRESS_INK)
        view.visibility = View.GONE
        surface.progressTrack.addView(
            view,
            FrameLayout.LayoutParams(0, surface.dp(PERUSH_PROGRESS_HEIGHT_DP), Gravity.BOTTOM or Gravity.START),
        )
    }

    /** Navigation resets the axis inputs before the next chapter measurement. */
    fun reset() {
        anchorPasukNum = 1
        contentEndVisible = false
    }

    /** Rebuilds the pure commentary axis after a scripture payload renders. */
    fun payloadRendered(payload: PerekReaderController.PerekPayload) {
        if (payload.perekId != surface.displayedPerekId) {
            return
        }
        feature.rebuildProgress(payload.pesukim.map { it.pasukNum })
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
        val projection = feature.snapshot().progressProjection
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
        surface.progressTrack.post {
            val width = (surface.progressTrack.width * fraction).toInt().coerceAtLeast(0)
            val params = view.layoutParams
            if (params.width != width) {
                params.width = width
                view.layoutParams = params
            }
        }
    }

    private companion object {
        private const val PERUSH_PROGRESS_HEIGHT_DP = 2f
        private const val COMMENTARY_PROGRESS_INK = 0xFF295D9D.toInt()
    }
}

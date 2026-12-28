package com.tanah.daily929.dev.reader.ui

import android.os.Handler
import androidx.core.view.isVisible

internal class ReaderChromeIdle(
    private val surface: PerekReaderSurface,
    private val handler: Handler,
) {
    private val hideWhenIdle = Runnable(::applyIdleVisibility)
    private val readingScroll: ReaderScrollView?
        get() = (surface.carousel.currentPage() as? PerekPageContentView)?.scrollView

    fun onReadingMovement() {
        if (!surface.fullscreen && !hasActiveReaderSurface()) {
            reveal()
            scheduleHide()
        }
    }

    fun onReadingLanding() {
        if (!surface.chromeVisible || !surface.bottomBar.isVisible) applyIdleVisibility()
    }

    fun reset() {
        cancel()
        reveal()
    }

    fun cancel() {
        handler.removeCallbacks(hideWhenIdle)
    }

    fun openPicker() {
        reset()
        surface.callbacks?.onOpenPicker()
    }

    fun revealForInteraction() {
        if (reveal()) scheduleHide()
    }

    private fun reveal(): Boolean {
        if (!surface.fullscreen && (!surface.chromeVisible || !surface.bottomBar.isVisible)) {
            surface.navigation.showChrome(true)
            return true
        }
        return false
    }

    private fun scheduleHide() {
        cancel()
        handler.postDelayed(hideWhenIdle, COOLDOWN_MS)
    }

    private fun applyIdleVisibility() {
        if (!surface.isShown || !surface.hasWindowFocus() || surface.fullscreen) return
        val scroll = readingScroll ?: return
        if (hasActiveReaderSurface() || scroll.isTouchDown) {
            handler.postDelayed(hideWhenIdle, COOLDOWN_MS)
        } else if (scroll.height > 0) {
            surface.navigation.showChrome(
                visible = !scroll.canScrollVertically(-1),
                dockVisible = !scroll.canScrollVertically(1),
            )
        }
    }

    private fun hasActiveReaderSurface(): Boolean =
        surface.controller.selectionActive || surface.recitation.ownsBar ||
            surface.perushimChrome.focusedPasuk.overlay.isShowing || surface.perushimChrome.sheetOpen ||
            surface.articleMode.open || surface.menuOverlayFrame.isVisible || surface.searchOverlay?.isOpen == true

    private companion object {
        const val COOLDOWN_MS = 1800L
    }
}

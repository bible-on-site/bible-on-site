package com.tanah.daily929.dev.reader.ui

import android.view.KeyEvent
import android.view.View
import com.tanah.daily929.dev.recitation.headerState

internal fun wheelStep(vertical: Float, horizontal: Float, modified: Boolean): Int = when {
    modified || horizontal != 0f || !vertical.isFinite() -> 0
    vertical >= 1f -> 1
    vertical <= -1f -> -1
    else -> 0
}

internal fun readerKeyCommand(keyCode: Int): ReaderKeyCommand? = when (keyCode) {
    KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT -> ReaderKeyCommand.TURN
    KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN,
    KeyEvent.KEYCODE_PAGE_UP, KeyEvent.KEYCODE_PAGE_DOWN,
    -> ReaderKeyCommand.SCROLL
    KeyEvent.KEYCODE_SPACE, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> ReaderKeyCommand.PLAYBACK
    else -> null
}

internal enum class ReaderKeyCommand { TURN, SCROLL, PLAYBACK }

internal fun readerKeyPreemptsFocusDispatch(
    keyCode: Int,
    focusedOnScripture: Boolean,
    initialUnmodifiedDown: Boolean,
): Boolean = focusedOnScripture && initialUnmodifiedDown &&
    (readerKeyCommand(keyCode) == ReaderKeyCommand.TURN || keyCode == KeyEvent.KEYCODE_SPACE)

/** Reader shortcuts are fallback actions, except turns and Space when scripture itself has focus. */
internal class ReaderInput(private val surface: PerekReaderSurface) {
    private var forwardingTurn = false

    val pagerMayTurnWithKey: Boolean get() = forwardingTurn

    private val scriptureVisible: Boolean
        get() = surface.carousel.isShown && surface.searchOverlay?.isOpen != true &&
            !surface.menuOverlayFrame.isShown && !surface.perushimChrome.focusedPasuk.overlay.isShowing &&
            (!surface.perushimChrome.sheetOpen || surface.perushimChrome.companionPaneActive)

    private val canTurn: Boolean
        get() = scriptureVisible && !surface.controller.selectionActive && !surface.recitation.ownsBar

    fun key(event: KeyEvent): Boolean = when (readerKeyCommand(event.keyCode)) {
        ReaderKeyCommand.TURN -> canTurn && forwardTurn(event)
        ReaderKeyCommand.SCROLL -> scriptureVisible && page()?.scrollView?.performKeyboardScroll(event.keyCode) == true
        ReaderKeyCommand.PLAYBACK -> scriptureVisible && !surface.controller.selectionActive &&
            surface.recitation.requests.controlInputs().headerState().enabled &&
            play()
        null -> false
    }

    fun overflow(delta: Int): Boolean {
        if (!canTurn || !canStepPerek(surface.carousel.pageRange, surface.displayedPerekId, delta)) return false
        surface.navigation.stepPerek(delta)
        return true
    }

    private fun forwardTurn(event: KeyEvent): Boolean {
        forwardingTurn = true
        return try {
            surface.carousel.handlePageTurnKey(event)
        } finally {
            forwardingTurn = false
        }
    }

    private fun page(): PerekPageContentView? = surface.carousel.currentPage() as? PerekPageContentView

    private fun play(): Boolean {
        surface.recitation.requests.playChapter(toggleActivePlayback = true)
        return true
    }
}

internal fun ReaderScrollView.performKeyboardScroll(keyCode: Int): Boolean = when (keyCode) {
    KeyEvent.KEYCODE_DPAD_UP -> arrowScroll(View.FOCUS_UP)
    KeyEvent.KEYCODE_DPAD_DOWN -> arrowScroll(View.FOCUS_DOWN)
    KeyEvent.KEYCODE_PAGE_UP -> pageScroll(View.FOCUS_UP)
    KeyEvent.KEYCODE_PAGE_DOWN -> pageScroll(View.FOCUS_DOWN)
    else -> false
}

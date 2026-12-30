package com.tanah.daily929.dev.reader.ui.perushim

import android.os.Handler
import android.view.View
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.perushim.PerushNoteDisplay
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import java.util.concurrent.ExecutorService

/**
 * Focused-pasuk overlay lifecycle: deep-reading opens above the preserved
 * sheet, Back closes the topmost surface first, navigation hides it, and live
 * typography inputs re-render the visible pasuk. תיקון קוראים never focuses —
 * its taps belong to the marks.
 */
internal class FocusedPasukPresenter(
    private val surface: PerekReaderSurface,
    private val preferences: AppPreferences,
    background: ExecutorService,
    handler: Handler,
    displaysProvider: (Int) -> List<PerushNoteDisplay>,
    onLink: (String) -> Unit,
) {
    /** The exact automation-identified focused-pasuk overlay instance. */
    val overlay = FocusedPasukOverlayView(
        surface.context,
        FocusedPasukRuntime(
            perushimProvider = displaysProvider,
            loadExecutor = background,
            mainHandler = handler,
            linkHandler = onLink,
            onPlayPasuk = { surface.recitation.requests.playPasuk(it, downloadIfMissing = true) },
            onPlayWord = { pasukNum, segment -> surface.recitation.requests.playWord(pasukNum, segment) },
        ),
    )

    /** Opens the focused reading surface of [pasuk] above the preserved sheet. */
    fun open(pasuk: Pasuk, playPreview: Boolean = true) {
        if (surface.controller.modes.tikkunKorimEnabled) {
            return
        }
        val perekSource = surface.controller.perekSource(surface.displayedPerekId)
        // INVISIBLE keeps carousel layout/scroll state while removing the hidden
        // scripture subtree from the accessibility focus of the modal surface.
        surface.carousel.visibility = View.INVISIBLE
        overlay.show(
            focusedPasuk = pasuk,
            pasukSource = "$perekSource ${Gematria.toLetters(pasuk.pasukNum)}",
            typography = currentTypography(),
        )
        recitationChanged()
        if (playPreview) surface.recitation.requests.focusOpened(pasuk)
    }

    /** Re-renders the recitation affordances of the open overlay. */
    fun recitationChanged() {
        val pasuk = overlay.pasuk ?: return
        overlay.renderRecitation(
            FocusedRecitation(
                canPlayPasuk = surface.recitation.requests.canPlayPasuk(pasuk),
                canPlayWords = surface.recitation.requests.canPlayWords,
                button = surface.recitation.requests.playState(pasuk),
            ),
        )
        recitingChanged()
    }

    /** Moves the highlight inside the open overlay. */
    fun recitingChanged() {
        val pasuk = overlay.pasuk ?: return
        overlay.showReciting(surface.recitation.recitingWord?.takeIf { it.pasuk == pasuk.pasukNum }?.segment)
    }

    /** Back consumption of the topmost focused surface. */
    fun close(): Boolean {
        if (!overlay.isShowing) {
            return false
        }
        overlay.hide()
        surface.carousel.visibility = View.VISIBLE
        surface.recitation.focusClosed()
        return true
    }

    /** Navigation hides the surface; sheet state beneath it remains untouched. */
    fun hide() {
        overlay.hide()
        surface.carousel.visibility = View.VISIBLE
    }

    /** Re-renders the visible focused pasuk after masking/taamim/font input changes. */
    fun displayInputsChanged() {
        if (overlay.isShowing) {
            overlay.refreshPresentation(currentTypography())
        }
    }

    private fun currentTypography(): FocusedPasukTypography = FocusedPasukTypography(
        displayInputs = surface.controller.modes.displayInputs(),
        pasukFontFactor = preferences.pasukFontFactor,
        commentaryFontFactor = preferences.perushFontFactor,
        readingLetterSpacing = preferences.readingLetterSpacing,
    )
}

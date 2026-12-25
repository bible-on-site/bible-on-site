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
        ),
    )

    /** Opens the focused reading surface of [pasuk] above the preserved sheet. */
    fun open(pasuk: Pasuk) {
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
    }

    /** Back consumption of the topmost focused surface. */
    fun close(): Boolean {
        if (!overlay.isShowing) {
            return false
        }
        overlay.hide()
        surface.carousel.visibility = View.VISIBLE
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

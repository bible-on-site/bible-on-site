package com.tanah.daily929.dev.reader.ui

import android.app.AlertDialog
import com.tanah.daily929.dev.recitation.AndroidRecitationEnvironment
import com.tanah.daily929.dev.recitation.RecitationEngine
import com.tanah.daily929.dev.recitation.RecitationFailure
import com.tanah.daily929.dev.recitation.RecitationWord

private const val TITLE = "הקראה"

/** Reader-side recitation session: playback highlight, chrome refresh and teardown. */
internal class RecitationSurfaceController(
    private val surface: PerekReaderSurface,
    environment: AndroidRecitationEnvironment,
) : RecitationEngine.Listener {
    private val preferences = surface.preferences
    private val engine = environment.createEngine(preferences)

    /** What each reader gesture plays. */
    val requests = RecitationRequests(surface, environment.library, engine) { chapterSelection }

    /** The play buttons of the toolbar and the selection bar. */
    val controls = RecitationControls(surface.context, requests::playChapter, requests::playFromBar)

    /** Header long press: the bar offers the whole chapter with nothing selected. */
    private var chapterSelection = false

    /** The sounding word of the displayed perek. */
    var recitingWord: RecitationWord? = null
        private set

    private var released = false
    private val preferenceListener: () -> Unit = {
        if (!preferences.qriynotEnabled) reset() else engine.applySettings()
        refresh()
    }

    /** Whether the selection bar must own the top edge for recitation. */
    val ownsBar: Boolean get() = chapterSelection || engine.cursor.playingKey != null

    init {
        engine.listener = this
        preferences.addChangeListener(preferenceListener)
        environment.whenVerified { if (!released) refresh() }
    }

    /** Enters chapter recitation selection, dropping any ordinary selection. */
    fun enterChapterSelection() {
        if (!requests.enabled) return
        surface.controller.clearSelection()
        engine.reset()
        chapterSelection = true
        refresh()
    }

    /** An ordinary selection replaces the chapter selection without stopping playback. */
    fun leaveChapterSelection() {
        chapterSelection = false
    }

    /** Clears the recitation session: playback, bookmark, download and chapter selection. */
    fun reset() {
        chapterSelection = false
        engine.reset()
    }

    /** Dismissing the focused pasuk cancels only the download it started. */
    fun focusClosed() {
        engine.cancelFocusDownload()
        refresh()
    }

    /** Permanent teardown with the surface. */
    fun release() {
        released = true
        preferences.removeChangeListener(preferenceListener)
        engine.release()
    }

    /** Re-renders every recitation control from the current state. */
    fun refresh() {
        controls.render(requests.controlInputs())
        surface.selectionChrome.refreshSelectionBar()
        surface.perushimChrome.focusedPasuk.recitationChanged()
    }

    override fun onRecitationChanged() {
        if (!released) refresh()
    }

    override fun onRecitingWord(perekId: Int, word: RecitationWord?) {
        if (released) return
        val previous = recitingWord?.pasuk
        recitingWord = word
        val page = surface.carousel.pageAt(perekId) as? PerekPageContentView ?: return
        surface.pageRenderer.showReciting(page, perekId, previous)
        surface.perushimChrome.focusedPasuk.recitingChanged()
        val follow = preferences.recitationAutoScroll && !page.touched
        if (follow && word != null && word.pasuk != previous) {
            page.scrollToPasuk(word.pasuk, onlyIfHidden = true)
        }
    }

    override fun onRecitationFailed(failure: RecitationFailure) {
        val (title, message) = when (failure) {
            RecitationFailure.AUDIO -> TITLE to "לא ניתן להשמיע את ההקלטה. בדקו את חבילת ההקראה בהעדפות."
            RecitationFailure.DEVICE -> TITLE to "לא ניתן להשמיע את ההקלטה במכשיר זה."
            RecitationFailure.DOWNLOAD -> "הורדת הקראה" to "לא ניתן להוריד את ההקלטה. בדקו את החיבור ונסו שוב."
        }
        AlertDialog.Builder(surface.context)
            .setTitle(title)
            .setMessage(message)
            .setPositiveButton("אישור", null)
            .show()
    }
}

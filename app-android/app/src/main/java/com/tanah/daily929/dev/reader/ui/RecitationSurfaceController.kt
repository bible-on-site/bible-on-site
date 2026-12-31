package com.tanah.daily929.dev.reader.ui

import android.app.AlertDialog
import android.view.KeyEvent
import com.tanah.daily929.dev.recitation.AndroidRecitationEnvironment
import com.tanah.daily929.dev.recitation.RecitationEngine
import com.tanah.daily929.dev.recitation.RecitationFailure
import com.tanah.daily929.dev.recitation.RecitationSessionSnapshot
import com.tanah.daily929.dev.recitation.RecitationState
import com.tanah.daily929.dev.recitation.RecitationWord
import com.tanah.daily929.dev.recitation.applyAudio
import com.tanah.daily929.dev.preferences.AppPreferences

private const val TITLE = "הקראה"

/** Preference values that can change playback or recitation chrome. */
private data class RecitationPreferenceSnapshot(
    val enabled: Boolean,
    val speed: Double,
    val volume: Double,
    val versePauseMs: Int,
) {
    companion object {
        /** Reads every preference that can change playback or recitation chrome. */
        fun of(preferences: AppPreferences) = RecitationPreferenceSnapshot(
            enabled = preferences.qriynotEnabled,
            speed = preferences.recitationSpeed,
            volume = preferences.recitationVolume,
            versePauseMs = preferences.recitationVersePauseMs,
        )
    }
}

/** Reader-side recitation session: playback highlight, chrome refresh and teardown. */
internal class RecitationSurfaceController(
    private val surface: PerekReaderSurface,
    environment: AndroidRecitationEnvironment,
) : RecitationEngine.Listener {
    private val preferences = surface.preferences
    private val library = environment.library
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
    private var verified = false
    var pendingSnapshot: RecitationSessionSnapshot? = null

    val sessionSnapshot: RecitationSessionSnapshot?
        get() {
            pendingSnapshot?.let { return it }
            val perekId = surface.displayedPerekId
            val playback = engine.resumePoint
            val bookmark = engine.cursor.bookmark?.takeIf { it.first == perekId }?.second
            val hasAudio = playback != null || bookmark != null
            val sha = if (hasAudio) library.track(perekId)?.playbackSha256 ?: return null else null
            if (!chapterSelection && !hasAudio) return null
            return RecitationSessionSnapshot(perekId, chapterSelection, bookmark, playback, sha)
        }

    private val releasePreferences: () -> Unit

    private var appliedPreferences = RecitationPreferenceSnapshot.of(preferences)
    private val preferenceListener: () -> Unit = {
        val current = RecitationPreferenceSnapshot.of(preferences)
        if (current != appliedPreferences) {
            appliedPreferences = current
            if (!current.enabled) reset() else engine.applySettings()
            refresh()
        }
    }

    /** Whether the selection bar must own the top edge for recitation. */
    val ownsBar: Boolean get() = chapterSelection || engine.cursor.playingKey != null

    init {
        engine.listener = this
        releasePreferences = preferences.addChangeListener(preferenceListener)
        environment.whenVerified {
            verified = true
            if (!released) refresh()
        }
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

    /** Clears the recitation session; true when doing so already refreshed the chrome. */
    fun reset(): Boolean {
        val hadChapterSelection = chapterSelection
        pendingSnapshot = null
        chapterSelection = false
        val engineChanged = engine.reset()
        if (hadChapterSelection && !engineChanged) {
            refresh()
        }
        return engineChanged || hadChapterSelection
    }

    /** Dismissing the focused pasuk cancels only the download it started. */
    fun focusClosed() {
        engine.cancelFocusDownload()
        refresh()
    }

    /** Permanent teardown with the surface. */
    fun release() {
        released = true
        releasePreferences()
        engine.release()
    }

    /** Re-renders every recitation control from the current state. */
    fun refresh() {
        restoreIfReady()
        controls.render(requests.controlInputs())
        surface.selectionChrome.refreshSelectionBar()
        surface.perushimChrome.focusedPasuk.recitationChanged()
    }

    private fun restoreIfReady() {
        val snapshot = pendingSnapshot ?: return
        val state = surface.controller.loads.loadState(surface.displayedPerekId)
        if (snapshot.perekId != surface.displayedPerekId || state is PerekReaderController.LoadState.Failed) {
            pendingSnapshot = null
        } else if (verified && state is PerekReaderController.LoadState.Loaded) {
            pendingSnapshot = null
            val unclaimed = engine.cursor.playingKey == null && !chapterSelection
            if (unclaimed && requests.enabled && snapshot.applyAudio(library, engine, state.payload.pesukim)) {
                chapterSelection = snapshot.chapterSelection && !surface.controller.selectionActive
            }
        }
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
        val follow = engine.state == RecitationState.PLAYING && preferences.recitationAutoScroll && !page.touched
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
            .setOnKeyListener { dialog, keyCode, event ->
                val escape = keyCode == KeyEvent.KEYCODE_ESCAPE && event.hasNoModifiers()
                if (escape && event.action == KeyEvent.ACTION_UP && !event.isCanceled) dialog.cancel()
                escape
            }
            .show()
    }
}

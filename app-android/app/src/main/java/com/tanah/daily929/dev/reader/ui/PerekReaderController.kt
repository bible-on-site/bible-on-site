package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.os.Handler
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.progress.ReadingProgressUnit
import java.util.concurrent.ExecutorService

/** Highest valid perek id — the complete 929-perek inventory. */
internal const val LAST_PEREK_ID = 929

/**
 * The perek reader's runtime coordinator — a thin coordination layer over
 * three single-responsibility collaborators: [PerekLoadPipeline] owns the
 * per-perek load memoization, [ReaderDisplayState] owns the display inputs and
 * reading modes, and the controller itself owns navigation position and the
 * selection set. Threading follows the shell's existing pattern: blocking
 * reads run on the shared background executor, results post to the main
 * handler.
 */
class PerekReaderController(
    context: Context,
    private val handler: Handler,
    background: ExecutorService,
    private val preferences: AppPreferences,
    private val catalog: PerekCatalog,
) {
    /** One loaded perek payload — pesukim plus the reading-measurement rows. */
    class PerekPayload(
        /** The perek identity. */
        val perekId: Int,

        /** The ordered pesukim. */
        val pesukim: List<Pasuk>,

        /** Word-position units for the progress projection. */
        val progressUnits: List<ReadingProgressUnit>,

        /** Total counted words, null when no metric exists. */
        val totalWords: Int?,

        /** Estimated reading seconds for the badge, null when no metric exists. */
        val estimatedSeconds: Int?,

        /** The formatted Hebrew date of the perek's nearest scheduled occurrence — empty when unscheduled. */
        val hebrewDateText: String,
    )

    /** The load lifecycle state of one perek. */
    sealed interface LoadState {
        /** Never requested or superseded before completion. */
        data object Idle : LoadState

        /** A load is in flight. */
        data object Loading : LoadState

        /** The payload is ready. */
        data class Loaded(val payload: PerekPayload) : LoadState

        /** The load failed — retryable. */
        data class Failed(val message: String) : LoadState
    }

    /** Listener surface the view layer implements; always invoked on the main thread. */
    interface Listener {
        /** A perek's load state changed. */
        fun onLoadState(perekId: Int, state: LoadState)

        /** Any display input changed — every realized surface re-renders. */
        fun onDisplayInputsChanged()

        /** The selection set changed. */
        fun onSelectionChanged()
    }

    /** The view-layer listener, wired once by the surface. */
    var listener: Listener? = null

    /** Shell-side callback for user-driven perek changes, wired after the initial open. */
    var onUserPerekNavigation: ((Int) -> Unit)? = null

    /** The loading pipeline — load states, retries, and adjacent preload. */
    val loads = PerekLoadPipeline(context, handler, background) { perekId, state ->
        listener?.onLoadState(perekId, state)
    }

    /** The display-input and reading-mode state — masking, taamim, shnayim, tikkun. */
    val modes = ReaderDisplayState(context, handler, background, preferences) {
        listener?.onDisplayInputsChanged()
    }

    // --- Selection ------------------------------------------------------------

    /** The selected pasuk numbers of the current perek. */
    val selectedPasukNums = linkedSetOf<Int>()

    /** Whether selection mode is active. */
    val selectionActive: Boolean get() = selectedPasukNums.isNotEmpty()

    /** Toggles one pasuk's selection. */
    fun toggleSelection(pasukNum: Int) {
        if (!selectedPasukNums.remove(pasukNum)) {
            selectedPasukNums.add(pasukNum)
        }
        listener?.onSelectionChanged()
    }

    /** Clears the selection — the selection-bar Back arrow and perek changes. */
    fun clearSelection() {
        if (selectedPasukNums.isNotEmpty()) {
            selectedPasukNums.clear()
            listener?.onSelectionChanged()
        }
    }

    /** Replaces the selection with a validated recreation payload. */
    internal fun restoreSelection(pasukNums: List<Int>) {
        if (pasukNums.isEmpty() && selectedPasukNums.isEmpty()) {
            return
        }
        selectedPasukNums.clear()
        selectedPasukNums.addAll(pasukNums)
        listener?.onSelectionChanged()
    }

    // --- Navigation and loading --------------------------------------------------

    /** The currently displayed perek — the navigation-owned target. */
    var currentPerekId: Int = 0
        private set

    /**
     * Navigates the reader to [perekId] — stamps the target, starts the load,
     * and clears the selection exactly like the reference swipe behavior.
     * Programmatic deep-link retargets pass [userInitiated] false so their
     * route-carried pasuk/article anchor survives surface reconstruction.
     */
    fun navigateTo(perekId: Int, userInitiated: Boolean = true) {
        if (perekId !in 1..LAST_PEREK_ID) {
            return
        }
        val changed = currentPerekId != perekId
        currentPerekId = perekId
        if (changed) {
            clearSelection()
            handler.post { preferences.lastLearntPerek = perekId }
            if (userInitiated) {
                onUserPerekNavigation?.invoke(perekId)
            }
        }
        loads.startLoad(perekId)
    }

    /** The canonical perek source label for toolbar/header rendering. */
    fun perekSource(perekId: Int): String = catalog.perekSource(perekId) ?: ""

    /** Releases the database connection. */
    fun close() = loads.close()
}

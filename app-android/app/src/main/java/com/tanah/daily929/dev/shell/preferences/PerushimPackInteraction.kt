package com.tanah.daily929.dev.shell.preferences

import android.os.Handler
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.reader.perushim.AndroidPerushimEnvironment
import com.tanah.daily929.dev.reader.perushim.PerushimNotesAvailability
import java.io.IOException
import java.util.concurrent.ExecutorService

/**
 * The preferences pack row's interaction owner — serial-guarded availability
 * refresh, explicit download/cancel/removal orchestration, and the dialog
 * state the Compose screen renders. Blocking service work always travels the
 * shell's background executor so a navigation event never cancels a running
 * materialization; the service remains the single source of truth and this
 * controller only mirrors it into Compose-observable state.
 */
internal class PerushimPackInteraction(
    private val environment: AndroidPerushimEnvironment,
    private val handler: Handler,
    private val background: ExecutorService,
) {
    /** Latest mirrored availability — refreshed on appearance and after every service event. */
    var availability by mutableStateOf(environment.notesService.currentAvailability)
        private set

    /** Whether a materialization is running — drives the indeterminate progress column. */
    var downloading by mutableStateOf(environment.notesService.downloadState.isDownloading)
        private set

    /** The removal confirmation dialog's visibility. */
    var removalConfirmationVisible by mutableStateOf(false)
        private set

    /** A transient failure message while the error dialog is visible, null otherwise. */
    var errorMessage by mutableStateOf<String?>(null)
        private set

    private var refreshSerial = 0

    private val serviceEventListener: () -> Unit = {
        handler.post { mirrorServiceState() }
    }

    init {
        environment.notesService.events.addDownloadStateListener(serviceEventListener)
        environment.notesService.events.addOperationCompletedListener(serviceEventListener)
    }

    /** Re-probes the pack files off the main lane; stale publications retire by serial. */
    fun refresh() {
        val serial = ++refreshSerial
        background.execute {
            val probed = environment.notesService.refreshAvailability()
            handler.post {
                if (serial == refreshSerial) {
                    availability = probed
                    downloading = environment.notesService.downloadState.isDownloading ||
                        probed == PerushimNotesAvailability.PENDING_MATERIALIZATION
                }
            }
        }
    }

    /** Starts the explicit materialization; a running operation absorbs repeats. */
    fun startDownload() {
        if (environment.notesService.downloadState.isDownloading) {
            return
        }
        availability = PerushimNotesAvailability.PENDING_MATERIALIZATION
        downloading = true
        background.execute {
            val success = environment.notesService.downloadNotes()
            handler.post {
                mirrorServiceState()
                if (!success && !environment.notesService.downloadState.cancellationRequested) {
                    errorMessage = COPY_DOWNLOAD_ERROR
                }
            }
        }
    }

    /** Cancels the running materialization; the idle install affordance returns. */
    fun cancelDownload() {
        environment.notesService.cancelDownload()
    }

    /** Opens the removal confirmation dialog. */
    fun requestRemoval() {
        removalConfirmationVisible = true
    }

    /** Dismisses the removal confirmation dialog without removing. */
    fun dismissRemoval() {
        removalConfirmationVisible = false
    }

    /** Removes the pack after confirmation; tombstone write failures surface as an error dialog. */
    fun confirmRemoval() {
        removalConfirmationVisible = false
        background.execute {
            try {
                environment.notesService.removeNotes()
                handler.post { mirrorServiceState() }
            } catch (ex: IOException) {
                System.err.println("Perushim removal failed: ${ex.message}")
                handler.post {
                    mirrorServiceState()
                    errorMessage = COPY_REMOVE_ERROR
                }
            }
        }
    }

    /** Dismisses the error dialog. */
    fun dismissError() {
        errorMessage = null
    }

    private fun mirrorServiceState() {
        val current = environment.notesService.currentAvailability
        availability = current
        downloading = environment.notesService.downloadState.isDownloading ||
            current == PerushimNotesAvailability.PENDING_MATERIALIZATION
    }

    internal companion object {
        internal const val COPY_DOWNLOAD_ERROR = "לא ניתן להוריד את חבילת הפירושים. נסו שוב מאוחר יותר."
        internal const val COPY_REMOVE_ERROR = "לא ניתן להסיר את חבילת הפירושים. נסו שוב."
    }
}

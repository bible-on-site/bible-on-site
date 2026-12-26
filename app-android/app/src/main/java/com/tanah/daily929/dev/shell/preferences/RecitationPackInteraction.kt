package com.tanah.daily929.dev.shell.preferences

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.recitation.AndroidRecitationEnvironment
import com.tanah.daily929.dev.recitation.RecitationInstallState
import java.util.concurrent.atomic.AtomicBoolean

/** The install lifecycle of every sefer pack as the preferences screen observes it. */
internal class RecitationPackInteraction(
    private val environment: AndroidRecitationEnvironment,
) {
    private val library = environment.library
    private var cancelled: AtomicBoolean? = null

    /** Bumps whenever the installed state on disk may have changed. */
    var revision by mutableIntStateOf(0)
        private set

    /** Completed and total packs while downloading. */
    var progress by mutableStateOf<Pair<Int, Int>?>(null)
        private set

    /** Whether the last download failed. */
    var failed by mutableStateOf(false)
        private set

    /** Whether this build knows any recording. */
    val available: Boolean get() = library.available

    /** Reads the installed state once it is verified. */
    fun refresh() = environment.whenVerified { revision++ }

    /** Install summary. */
    fun status(): String = when {
        !library.available -> "אין הקלטות זמינות"
        library.installState == RecitationInstallState.INSTALLED -> "ההקלטות מותקנות ✓"
        library.installState == RecitationInstallState.PARTIAL ->
            "מותקנות ${library.installedCount} מתוך ${library.trackCount} הקלטות"
        else -> "ההקלטות לא הותקנו"
    }

    /** Installs every sefer pack. */
    fun downloadAll() {
        if (progress != null) return
        val cancel = AtomicBoolean()
        cancelled = cancel
        failed = false
        progress = 0 to 0
        environment.background.execute {
            val installed = runCatching {
                library.downloadAll(cancel::get) { done, total ->
                    environment.main.execute { if (!cancel.get()) progress = done to total }
                }
            }.isSuccess
            environment.main.execute {
                progress = null
                failed = !installed && !cancel.get()
                revision++
            }
        }
    }

    /** Cancels the running download. */
    fun cancel() {
        cancelled?.set(true)
    }

    /** Deletes every installed recording. */
    fun removeAll() {
        environment.background.execute {
            library.removeAll()
            environment.main.execute { revision++ }
        }
    }
}

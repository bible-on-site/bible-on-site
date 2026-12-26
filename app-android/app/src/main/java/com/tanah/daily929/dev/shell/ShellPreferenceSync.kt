package com.tanah.daily929.dev.shell

import com.tanah.daily929.dev.sync.ReconnectSyncCoordinator
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

internal class ShellPreferenceSync(
    private val scope: CoroutineScope,
    private val coordinator: ReconnectSyncCoordinator,
    private val onFailure: (Throwable) -> Unit,
    private val workerContext: CoroutineContext = Dispatchers.IO,
    private val waitForEditQuiet: suspend () -> Unit = { delay(EDIT_DEBOUNCE_MS) },
) {
    private var pendingEdit: Job? = null

    fun onStartupComplete() {
        scope.launch { attempt(coordinator::syncNow) }
    }

    fun onReconnect() {
        scope.launch { attempt(coordinator::syncOnReconnect) }
    }

    fun onForegroundResumed() = onReconnect()

    fun onLocalEdit() {
        pendingEdit?.cancel()
        pendingEdit = scope.launch {
            waitForEditQuiet()
            pendingEdit = null
            attempt(coordinator::syncNow)
        }
    }

    private suspend fun attempt(sync: suspend () -> Unit) {
        runCatching { withContext(workerContext) { sync() } }.onFailure {
            if (it is CancellationException || it is Error) throw it
            onFailure(it)
        }
    }

    private companion object {
        const val EDIT_DEBOUNCE_MS = 500L
    }
}

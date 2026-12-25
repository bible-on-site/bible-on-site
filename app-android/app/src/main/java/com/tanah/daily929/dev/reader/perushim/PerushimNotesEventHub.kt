package com.tanah.daily929.dev.reader.perushim

/** Listener registry for notes-pack lifecycle observations. */
class PerushimNotesEventHub internal constructor() {
    private val operationCompletedListeners = mutableListOf<() -> Unit>()
    private val downloadStateListeners = mutableListOf<() -> Unit>()

    /** Registers an operation-completion listener; callers own removal. */
    fun addOperationCompletedListener(listener: () -> Unit) {
        synchronized(operationCompletedListeners) { operationCompletedListeners.add(listener) }
    }

    /** Removes a previously registered operation-completion listener. */
    fun removeOperationCompletedListener(listener: () -> Unit) {
        synchronized(operationCompletedListeners) { operationCompletedListeners.remove(listener) }
    }

    /** Registers a download-state listener; callers own removal. */
    fun addDownloadStateListener(listener: () -> Unit) {
        synchronized(downloadStateListeners) { downloadStateListeners.add(listener) }
    }

    /** Removes a previously registered download-state listener. */
    fun removeDownloadStateListener(listener: () -> Unit) {
        synchronized(downloadStateListeners) { downloadStateListeners.remove(listener) }
    }

    /** Publishes completion of a lifecycle-changing operation. */
    internal fun notifyOperationCompleted() {
        for (listener in synchronized(operationCompletedListeners) { operationCompletedListeners.toList() }) {
            listener()
        }
    }

    /** Publishes a download-state transition. */
    internal fun notifyDownloadStateChanged() {
        for (listener in synchronized(downloadStateListeners) { downloadStateListeners.toList() }) {
            listener()
        }
    }
}

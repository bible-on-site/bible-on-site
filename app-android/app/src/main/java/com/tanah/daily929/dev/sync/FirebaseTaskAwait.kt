package com.tanah.daily929.dev.sync

import com.google.android.gms.tasks.Task
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine

/** Awaits a Firebase/Play services task without turning caller cancellation into operation cancellation. */
internal suspend fun <T> Task<T>.awaitConfirmation(): T = suspendCancellableCoroutine { continuation ->
    addOnCompleteListener { task ->
        when {
            task.isCanceled -> continuation.cancel()
            task.isSuccessful -> continuation.resume(task.result)
            else -> continuation.resumeWithException(checkNotNull(task.exception))
        }
    }
}

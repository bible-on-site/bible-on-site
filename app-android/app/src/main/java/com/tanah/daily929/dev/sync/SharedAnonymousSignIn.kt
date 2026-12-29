package com.tanah.daily929.dev.sync

/** One platform sign-in operation whose waiters may share its completion. */
internal interface AnonymousSignInOperation {
    /** Whether the platform operation completed, successfully or not. */
    val complete: Boolean

    /** Returns after the operation completes, or throws its failure. */
    suspend fun awaitCompletion()
}

/**
 * Shares one in-flight anonymous sign-in across concurrent sync triggers. A
 * completed operation is never reused, so the next trigger after a failure
 * retries exactly once while concurrent waiters still observe the same attempt.
 */
internal class SharedAnonymousSignIn(
    private val signedInUid: () -> String?,
    private val startSignIn: () -> AnonymousSignInOperation,
) {
    private val gate = Any()
    private var operation: AnonymousSignInOperation? = null

    /** Returns the signed-in uid, waiting for the shared sign-in when needed. */
    suspend fun ensureSignedIn(): String? {
        val immediate = signedInUid()
        if (immediate != null) return immediate
        val signIn = synchronized(gate) {
            if (signedInUid() != null) {
                null
            } else {
                operation?.takeUnless { it.complete } ?: startSignIn().also { operation = it }
            }
        }
        signIn?.awaitCompletion()
        return signedInUid()
    }
}

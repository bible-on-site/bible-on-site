package com.tanah.daily929.dev.sync

import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Concurrency contract of the shared anonymous sign-in attempt. */
class SharedAnonymousSignInTest {
    /** An existing session never starts a redundant anonymous sign-in. */
    @Test
    fun existingSessionDoesNotStartSignIn() = runBlocking {
        var starts = 0
        val signIn = SharedAnonymousSignIn(
            signedInUid = { AUTHENTICATED_UID },
            startSignIn = {
                starts++
                unusedOperation()
            },
        )

        assertEquals(AUTHENTICATED_UID, signIn.ensureSignedIn())
        assertEquals(0, starts)
    }

    /** Concurrent sync triggers await one in-flight operation rather than racing duplicate users. */
    @Test
    fun concurrentTriggersShareOneInFlightSignIn() = runBlocking {
        var uid: String? = null
        var starts = 0
        var waiters = 0
        val operationStarted = CompletableDeferred<Unit>()
        val bothWaiting = CompletableDeferred<Unit>()
        val completion = CompletableDeferred<Unit>()
        val operation = object : AnonymousSignInOperation {
            override val complete: Boolean get() = completion.isCompleted

            override suspend fun awaitCompletion() {
                if (++waiters == 2) bothWaiting.complete(Unit)
                completion.await()
                uid = AUTHENTICATED_UID
            }
        }
        val signIn = SharedAnonymousSignIn(
            signedInUid = { uid },
            startSignIn = {
                starts++
                operationStarted.complete(Unit)
                operation
            },
        )

        val first = async { signIn.ensureSignedIn() }
        operationStarted.await()
        val second = async { signIn.ensureSignedIn() }
        bothWaiting.await()

        assertEquals(1, starts)
        completion.complete(Unit)
        assertEquals(AUTHENTICATED_UID, first.await())
        assertEquals(AUTHENTICATED_UID, second.await())
    }

    /** Cancelling one waiter leaves the platform attempt alive for the next waiter. */
    @Test
    fun callerCancellationDoesNotCancelSharedAttempt() = runBlocking {
        var uid: String? = null
        var starts = 0
        var waiters = 0
        val firstWaiting = CompletableDeferred<Unit>()
        val secondWaiting = CompletableDeferred<Unit>()
        val completion = CompletableDeferred<Unit>()
        val operation = object : AnonymousSignInOperation {
            override val complete: Boolean get() = completion.isCompleted

            override suspend fun awaitCompletion() {
                if (++waiters == 1) firstWaiting.complete(Unit) else secondWaiting.complete(Unit)
                completion.await()
                uid = AUTHENTICATED_UID
            }
        }
        val signIn = SharedAnonymousSignIn(
            signedInUid = { uid },
            startSignIn = {
                starts++
                operation
            },
        )

        val cancelledWaiter = async { signIn.ensureSignedIn() }
        firstWaiting.await()
        cancelledWaiter.cancel()

        val survivingWaiter = async { signIn.ensureSignedIn() }
        secondWaiting.await()
        completion.complete(Unit)

        assertEquals(AUTHENTICATED_UID, survivingWaiter.await())
        assertEquals(1, starts)
    }

    /** A failed completed operation is not reused, so the next trigger retries sign-in. */
    @Test
    fun completedFailureIsRetriedByTheNextTrigger() = runBlocking {
        var uid: String? = null
        val operations = mutableListOf<FakeSignInOperation>()
        val firstStarted = CompletableDeferred<Unit>()
        val secondStarted = CompletableDeferred<Unit>()
        val signIn = SharedAnonymousSignIn(
            signedInUid = { uid },
            startSignIn = {
                val operation = FakeSignInOperation { uid = AUTHENTICATED_UID }
                operations += operation
                if (operations.size == 1) firstStarted.complete(Unit) else secondStarted.complete(Unit)
                operation
            },
        )

        val first = async { runCatching { signIn.ensureSignedIn() } }
        firstStarted.await()
        operations[0].completion.completeExceptionally(IOException("offline"))
        assertTrue(first.await().exceptionOrNull() is IOException)
        assertEquals(1, operations.size)

        val second = async { signIn.ensureSignedIn() }
        secondStarted.await()
        assertEquals(2, operations.size)
        operations[1].completion.complete(Unit)
        assertEquals(AUTHENTICATED_UID, second.await())
    }

    private fun unusedOperation() = object : AnonymousSignInOperation {
        override val complete: Boolean get() = false
        override suspend fun awaitCompletion() = Unit
    }

    private class FakeSignInOperation(
        private val onSuccess: () -> Unit,
    ) : AnonymousSignInOperation {
        val completion = CompletableDeferred<Unit>()
        override val complete: Boolean get() = completion.isCompleted

        override suspend fun awaitCompletion() {
            completion.await()
            onSuccess()
        }
    }
}

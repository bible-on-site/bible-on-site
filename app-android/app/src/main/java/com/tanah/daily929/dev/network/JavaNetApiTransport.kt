package com.tanah.daily929.dev.network

import java.io.IOException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.util.concurrent.Callable
import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean

/** Caller cancellation of an in-flight HTTP exchange. */
class HttpRequestCancelledException : IOException("HTTP request cancelled")

private fun throwCancelled(): Nothing = throw HttpRequestCancelledException()

private fun throwTotalTimeout(): Nothing = throw SocketTimeoutException("HTTP request total timeout exceeded")

private fun throwInterruptedWait(error: InterruptedException): Nothing {
    Thread.currentThread().interrupt()
    throw IOException("HTTP transport wait interrupted", error)
}

private fun throwExecutionFailure(error: ExecutionException): Nothing = throw unwrapExecutionFailure(error)

private fun unwrapExecutionFailure(error: ExecutionException): Throwable = when (val cause = error.cause) {
    is IOException -> cause
    is RuntimeException -> cause
    is Error -> cause
    else -> IOException("HTTP exchange failed", cause)
}

/**
 * Android-compatible HTTP transport backed by [HttpURLConnection].
 *
 * This intentionally uses the platform HTTP stack instead of introducing a
 * third-party client before the broader application architecture is chosen.
 * The transport is blocking; feature services must schedule it off the main
 * thread.
 *
 * `HttpURLConnection` connect/read timeouts are inactivity deadlines, not the
 * GraphQL contract's total budget. The cancellable overload therefore
 * supervises the exchange on one worker and aborts the connection at the
 * total deadline or when the caller is cancelled. Even when a platform
 * implementation cannot make every blocking native read return immediately,
 * the caller observes the exact bounded contract instead of waiting for two
 * independent connect/read budgets to add up.
 */
class JavaNetApiTransport : ApiTransport {
    /** Executes the request and returns the response status plus exact body bytes. */
    override fun execute(request: ApiHttpRequest): ApiHttpResponse =
        if (request.totalTimeoutMillis > 0) {
            executeSupervised(request) { false }
        } else {
            executeDirect(request, OngoingExchange())
        }

    /** Executes the request under caller cancellation and its optional end-to-end budget. */
    override fun execute(request: ApiHttpRequest, isCancelled: () -> Boolean): ApiHttpResponse =
        executeSupervised(request, isCancelled)

    private fun executeSupervised(request: ApiHttpRequest, isCancelled: () -> Boolean): ApiHttpResponse {
        val ongoing = OngoingExchange()
        val task = FutureTask(Callable { executeDirect(request, ongoing) })
        val worker = Thread(task, "api-http-exchange").apply { isDaemon = true }
        worker.start()
        val timeoutNanos = TimeUnit.MILLISECONDS.toNanos(request.totalTimeoutMillis.toLong())
        val deadlineNanos = if (request.totalTimeoutMillis > 0) System.nanoTime() + timeoutNanos else null
        while (true) {
            if (isCancelled()) {
                abort(ongoing, worker)
                throwCancelled()
            }
            val waitNanos = waitSliceNanos(deadlineNanos)
            if (waitNanos <= 0) {
                abort(ongoing, worker)
                throwTotalTimeout()
            }
            try {
                return task.get(waitNanos, TimeUnit.NANOSECONDS)
            } catch (_: TimeoutException) {
                continue // Poll cancellation without imposing a latency cost on the total deadline.
            } catch (error: InterruptedException) {
                abort(ongoing, worker)
                throwInterruptedWait(error)
            } catch (error: ExecutionException) {
                throwExecutionFailure(error)
            }
        }
    }

    private fun waitSliceNanos(deadlineNanos: Long?): Long {
        if (deadlineNanos == null) {
            return POLL_NANOS
        }
        val remaining = deadlineNanos - System.nanoTime()
        return minOf(POLL_NANOS, remaining)
    }

    private fun abort(ongoing: OngoingExchange, worker: Thread) {
        ongoing.abort()
        worker.interrupt()
    }

    private fun executeDirect(request: ApiHttpRequest, ongoing: OngoingExchange): ApiHttpResponse {
        val connection = request.uri.toURL().openConnection() as HttpURLConnection
        ongoing.attach(connection)
        return try {
            connection.connectTimeout = boundedPhaseTimeout(request.connectTimeoutMillis, request.totalTimeoutMillis)
            connection.readTimeout = boundedPhaseTimeout(request.readTimeoutMillis, request.totalTimeoutMillis)
            connection.useCaches = false
            connection.requestMethod = request.method
            for ((name, value) in request.headers) {
                connection.setRequestProperty(name, value)
            }

            val body = request.body
            if (body.isNotEmpty()) {
                connection.doOutput = true
                connection.setFixedLengthStreamingMode(body.size)
                connection.outputStream.use { output -> output.write(body) }
            }

            val statusCode = connection.responseCode
            val responseStream = if (statusCode >= HTTP_ERROR_STATUS) {
                connection.errorStream
            } else {
                connection.inputStream
            }
            val responseBody = responseStream?.use { input -> input.readBytes() } ?: ByteArray(0)
            ApiHttpResponse(statusCode, responseBody)
        } finally {
            ongoing.detach(connection)
            connection.disconnect()
        }
    }

    /** Keeps a phase timeout from exceeding the total budget when both are configured. */
    private fun boundedPhaseTimeout(phaseTimeoutMillis: Int, totalTimeoutMillis: Int): Int = when {
        phaseTimeoutMillis == 0 || totalTimeoutMillis == 0 -> phaseTimeoutMillis
        else -> minOf(phaseTimeoutMillis, totalTimeoutMillis)
    }

    /** Cross-thread connection identity the supervisor can abort safely. */
    private class OngoingExchange {
        private val aborted = AtomicBoolean(false)

        @Volatile
        private var connection: HttpURLConnection? = null

        fun attach(created: HttpURLConnection) {
            connection = created
            if (aborted.get()) {
                created.disconnect()
            }
        }

        fun detach(created: HttpURLConnection) {
            if (connection === created) {
                connection = null
            }
        }

        fun abort() {
            aborted.set(true)
            connection?.disconnect()
        }
    }

    private companion object {
        private const val HTTP_ERROR_STATUS = 400
        private val POLL_NANOS: Long = TimeUnit.MILLISECONDS.toNanos(20)
    }
}

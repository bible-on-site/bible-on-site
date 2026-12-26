package com.tanah.daily929.dev.reader.ui

/**
 * Per-perek load arbitration mirroring the reference reader's memoization:
 * each perek owns its own lifecycle, a load already in flight is joined rather
 * than restarted, a loaded payload is reused, and a failure remains retryable.
 * No unrelated perek can invalidate another perek's in-flight result.
 */
internal class PerekLoadStateMachine {

    /** The outcome of one start request. */
    internal sealed interface StartResult {
        /** A new load attempt must run with this per-perek token. */
        data class Started(val token: Int) : StartResult

        /** A load is already in flight; a foreground request has joined it. */
        data object Joined : StartResult

        /** The payload is already memoized. */
        data object AlreadyLoaded : StartResult
    }

    private class InFlight(
        val token: Int,
        var foreground: Boolean,
    )

    private val states = mutableMapOf<Int, PerekReaderController.LoadState>()
    private val inFlight = mutableMapOf<Int, InFlight>()
    private val tokens = mutableMapOf<Int, Int>()

    /** The current lifecycle state of [perekId]. */
    fun state(perekId: Int): PerekReaderController.LoadState =
        states[perekId] ?: PerekReaderController.LoadState.Idle

    /** Whether the in-flight load of [perekId] has a foreground consumer. */
    fun isForeground(perekId: Int): Boolean = inFlight[perekId]?.foreground == true

    /**
     * Starts or joins the load of [perekId]. A foreground request joining a
     * background preload promotes that same attempt so its failure becomes a
     * retryable reader error instead of disappearing silently.
     */
    fun start(perekId: Int, foreground: Boolean): StartResult = when (state(perekId)) {
        is PerekReaderController.LoadState.Loaded -> StartResult.AlreadyLoaded
        PerekReaderController.LoadState.Loading -> {
            if (foreground) {
                inFlight[perekId]?.foreground = true
            }
            StartResult.Joined
        }
        else -> {
            val token = (tokens[perekId] ?: 0) + 1
            tokens[perekId] = token
            inFlight[perekId] = InFlight(token, foreground)
            states[perekId] = PerekReaderController.LoadState.Loading
            StartResult.Started(token)
        }
    }

    /**
     * Completes [token] of [perekId] with [terminalState]. Returns false when
     * the token is stale, leaving the newer attempt and state untouched.
     */
    fun finish(
        perekId: Int,
        token: Int,
        terminalState: PerekReaderController.LoadState,
    ): Boolean {
        val attempt = inFlight[perekId]
        val accepted = attempt != null && attempt.token == token
        if (accepted) {
            inFlight.remove(perekId)
            states[perekId] = terminalState
        }
        return accepted
    }
}

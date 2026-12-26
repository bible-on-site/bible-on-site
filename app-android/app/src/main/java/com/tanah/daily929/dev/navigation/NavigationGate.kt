package com.tanah.daily929.dev.navigation

/**
 * Serializes navigation input exactly like the reference `NavigationGate`:
 * while a transition is in flight a second user-triggered navigation is
 * absorbed (dropped) so repeated taps can never stack duplicate pages, while
 * dependent/programmatic navigation (an app link retargeting the reader)
 * queues behind the in-flight transition because the request must reach its
 * destination. The gate is thread-confined to the shell's main thread — there
 * is no locking because reentrancy is impossible by construction.
 */
class NavigationGate {
    private var inFlight = false
    private val queued = ArrayDeque<() -> Unit>()

    /** Whether a transition is currently in flight. */
    fun isInFlight(): Boolean = inFlight

    /**
     * Runs [action] unless a transition is in flight, in which case the
     * request is absorbed. Returns true when the action ran.
     */
    fun runUserNavigation(action: () -> Unit): Boolean {
        if (inFlight) {
            return false
        }
        inFlight = true
        action()
        return true
    }

    /**
     * Queues [action] behind any in-flight transition instead of dropping it.
     * When nothing is in flight the action runs immediately.
     */
    fun runQueuedNavigation(action: () -> Unit) {
        if (inFlight) {
            queued.addLast(action)
            return
        }
        inFlight = true
        action()
    }

    /**
     * Releases the gate when the current transition settles and drains the
     * dependent queue in order — each drained action re-arms the gate.
     */
    fun completeTransition() {
        inFlight = false
        while (queued.isNotEmpty()) {
            val next = queued.removeFirst()
            inFlight = true
            next()
            if (inFlight) {
                // The drained action started its own transition; later queued
                // work waits for its completion.
                return
            }
        }
    }

    /**
     * Releases the gate without completing queued work — the bounded-liveness
     * escape when a transition never settles. Queued dependent navigation
     * still runs: the requests must reach their destination.
     */
    fun releaseTransition() {
        completeTransition()
    }
}

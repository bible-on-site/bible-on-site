package com.tanah.daily929.dev.analytics

/**
 * Exactly-once state for one visible logical visit. A null descriptor never
 * consumes the visit: retry-driven resolution can still emit its canonical
 * screen once. Visibility/generation guards stale asynchronous continuations.
 */
internal class AnalyticsVisit<T : Any>(
    private val emit: (AnalyticsScreen) -> Unit = AndroidAnalytics::report,
) {
    private var visible = false
    private var generation = 0L
    private var key: T? = null
    private var reported = false

    /** Starts a visible visit and returns the generation async completion must still match. */
    fun begin(): Long {
        visible = true
        reported = false
        return ++generation
    }

    /** Ends visibility; late continuations can no longer report. */
    fun end() {
        visible = false
    }

    /** Whether [generation] is still the live visible visit. */
    fun isCurrent(generation: Long): Boolean = visible && generation == this.generation

    /** Consumes [key] without emitting when a self-reporting child screen owns that visible state. */
    fun consumeVisibleState(key: T) {
        if (!visible) return
        reported = true
        this.key = key
    }

    /**
     * Reports [key]'s descriptor unless this visit is hidden or the same key
     * already emitted. A key that changes away and back is a new visible state
     * and therefore reports again.
     */
    fun report(key: T, describe: () -> AnalyticsScreen?) {
        if (!visible || reported && this.key == key) {
            return
        }
        val screen = describe() ?: return
        reported = true
        this.key = key
        emit(screen)
    }
}

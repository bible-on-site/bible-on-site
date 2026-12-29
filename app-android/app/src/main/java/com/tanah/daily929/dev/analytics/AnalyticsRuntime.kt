package com.tanah.daily929.dev.analytics

/** Edge that delivers one fully merged GA4 screen_view parameter map. */
internal fun interface ScreenViewEmitter {
    fun logScreenView(parameters: Map<String, Any>)
}

/**
 * Analytics delivery boundary. Emitter construction and emission failures are
 * contained here so analytics can never affect app function.
 */
internal class AnalyticsRuntime(
    private val onFailure: (Exception) -> Unit = {},
) {
    @Volatile
    private var emitter: ScreenViewEmitter? = null

    /** Installs [factory]'s emitter only when the current lane is allowed to emit. */
    fun configure(active: Boolean, factory: () -> ScreenViewEmitter) {
        if (!active) {
            emitter = null
            return
        }
        var constructed: ScreenViewEmitter? = null
        val succeeded = isolated { constructed = factory() }
        emitter = if (succeeded) constructed else null
    }

    /** Emits one logical screen if an active emitter exists; delivery failure is never rethrown. */
    fun report(screen: AnalyticsScreen) {
        val current = emitter ?: return
        isolated { current.logScreenView(buildScreenViewParams(screen)) }
    }

    /** Isolates ordinary emitter failures while preserving fatal JVM errors. */
    private inline fun isolated(operation: () -> Unit): Boolean =
        when (val failure = runCatching(operation).exceptionOrNull()) {
            null -> true
            is Exception -> {
                onFailure(failure)
                false
            }
            else -> throw failure
        }

    companion object {
        private val RESERVED_KEYS = setOf("screen_name", "screen_class", "screen_type")

        /**
         * Merges the reserved identity with public content parameters. Content
         * can never overwrite `screen_name`, `screen_class` or `screen_type`.
         */
        fun buildScreenViewParams(screen: AnalyticsScreen): Map<String, Any> {
            val merged = linkedMapOf<String, Any>(
                "screen_name" to screen.name,
                "screen_class" to screen.screenClass,
                "screen_type" to (screen.screenType ?: screen.screenClass),
            )
            screen.parameters.orEmpty().forEach { (key, value) ->
                if (key !in RESERVED_KEYS) {
                    merged[key] = if (value is String) AnalyticsDescriptorSupport.clamp(value) else value
                }
            }
            return merged
        }
    }
}

package com.tanah.daily929.dev.config

/**
 * Explicit Android delivery lane exposed by the Gradle build-type contract.
 *
 * The lane controls endpoint defaults through the MAUI debug/release signal.
 * Product flavors are deliberately outside this surface because the scaffold
 * has no independent product axis.
 */
enum class AppBuildLane(
    /** Exact Gradle build-type name producing this lane. */
    val gradleBuildType: String,
    /** MAUI-compatible endpoint configuration used by the lane. */
    val configuration: AppBuildConfiguration,
) {
    /** Local development lane; virtual devices may use host loopback endpoints. */
    DEBUG("debug", AppBuildConfiguration.DEBUG),

    /** Release-like internal validation lane with a non-production scaffold identity. */
    INTERNAL("internal", AppBuildConfiguration.RELEASE),

    /** Release-like production-shape lane; its identity remains owner-gated scaffolding. */
    PRODUCTION("production", AppBuildConfiguration.RELEASE);

    /** Build-lane lookup operations. */
    companion object {
        /**
         * Resolves the exact Gradle build type to its lane. Unknown or implicit
         * release types fail closed instead of silently inheriting release behavior.
         */
        fun forBuildType(buildType: String): AppBuildLane = requireNotNull(
            entries.firstOrNull { lane -> lane.gradleBuildType == buildType },
        ) {
            "Unsupported Android build lane: $buildType"
        }
    }
}

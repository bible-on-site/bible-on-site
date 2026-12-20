package com.tanah.daily929.dev.contract

/** Store build-number contract shared with the MAUI release sequence. */
object Versioning {
    private const val MINOR_COMPONENT_LIMIT = 100
    private const val PATCH_COMPONENT_LIMIT = 100_000
    private const val MAJOR_COMPONENT_MULTIPLIER = 10_000_000L
    private const val MINOR_COMPONENT_MULTIPLIER = 100_000L
    private val VERSION_NAME_PATTERN = Regex("""\d+\.\d+\.\d+""")

    /**
     * Computes the platform integer build number:
     * `major * 10^7 + minor * 10^5 + patch`. The minor and patch ceilings match
     * the MAUI release validator and keep adjacent version components from
     * collapsing onto the same integer.
     */
    fun versionCode(major: Int, minor: Int, patch: Int): Int {
        require(major >= 0) { "major must be non-negative" }
        require(minor >= 0) { "minor must be non-negative" }
        require(patch >= 0) { "patch must be non-negative" }
        require(minor < MINOR_COMPONENT_LIMIT) { "minor must be below 100" }
        require(patch < PATCH_COMPONENT_LIMIT) { "patch must be below 100000" }
        val code = major.toLong() * MAJOR_COMPONENT_MULTIPLIER +
            minor.toLong() * MINOR_COMPONENT_MULTIPLIER +
            patch.toLong()
        require(code <= Int.MAX_VALUE) { "versionCode exceeds the Android integer range" }
        return code.toInt()
    }

    /** Parses a numeric `major.minor.patch` display version and applies [versionCode]. */
    fun versionCode(versionName: String): Int {
        require(VERSION_NAME_PATTERN.matches(versionName)) {
            "versionName must have numeric major.minor.patch components"
        }
        val (major, minor, patch) = versionName.split('.').map(String::toInt)
        return versionCode(major, minor, patch)
    }
}

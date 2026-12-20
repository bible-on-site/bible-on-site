package com.tanah.daily929.dev.contract

/** Store build-number contract shared with the MAUI release sequence. */
object Versioning {
    private val VERSION_NAME_PATTERN = Regex("""\d+\.\d+\.\d+""")

    /**
     * Computes the platform integer build number:
     * `major * 10^7 + minor * 10^5 + patch`.
     */
    fun versionCode(major: Int, minor: Int, patch: Int): Int {
        require(major >= 0) { "major must be non-negative" }
        require(minor >= 0) { "minor must be non-negative" }
        require(patch >= 0) { "patch must be non-negative" }
        val code = major.toLong() * 10_000_000L + minor.toLong() * 100_000L + patch.toLong()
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

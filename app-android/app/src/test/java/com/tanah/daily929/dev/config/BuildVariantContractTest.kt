package com.tanah.daily929.dev.config

import com.tanah.daily929.dev.BuildConfig
import com.tanah.daily929.dev.contract.Versioning
import org.junit.Assert.assertEquals
import org.junit.Test

private const val SCAFFOLD_BASE_APPLICATION_ID = "com.tanah.daily929.dev"
private const val DEVELOPMENT_VERSION_NAME = "0.1.0"

private fun generatedLane(): AppBuildLane = AppBuildLane.forBuildType(BuildConfig.BUILD_TYPE)

private fun expectedApplicationId(lane: AppBuildLane): String = when (lane) {
    AppBuildLane.DEBUG -> SCAFFOLD_BASE_APPLICATION_ID
    AppBuildLane.INTERNAL -> "$SCAFFOLD_BASE_APPLICATION_ID.internal"
    AppBuildLane.PRODUCTION -> "$SCAFFOLD_BASE_APPLICATION_ID.production"
}

/** Variant-generated coverage for the Gradle build-type identity and posture contract. */
class BuildVariantContractTest {
    /** Verifies the artifact's generated build type is one of the explicit lanes. */
    @Test
    fun `generated build type resolves to an explicit lane`() {
        assertEquals(BuildConfig.BUILD_TYPE, generatedLane().gradleBuildType)
    }

    /** Verifies each lane keeps its distinct non-production scaffold application identity. */
    @Test
    fun `generated application id matches the lane scaffold identity`() {
        assertEquals(expectedApplicationId(generatedLane()), BuildConfig.APPLICATION_ID)
    }

    /** Verifies only the debug lane carries the debuggable compile-time signal. */
    @Test
    fun `generated debug signal matches the lane posture`() {
        assertEquals(generatedLane() == AppBuildLane.DEBUG, BuildConfig.DEBUG)
    }

    /** Verifies the generated lane maps to the expected MAUI endpoint configuration. */
    @Test
    fun `generated lane keeps the endpoint configuration boundary`() {
        val expected = if (BuildConfig.BUILD_TYPE == "debug") {
            AppBuildConfiguration.DEBUG
        } else {
            AppBuildConfiguration.RELEASE
        }

        assertEquals(expected, generatedLane().configuration)
    }

    /** Verifies every lane keeps the shared development version and integer continuity formula. */
    @Test
    fun `generated version keeps the shared development contract`() {
        assertEquals(DEVELOPMENT_VERSION_NAME, BuildConfig.VERSION_NAME)
        assertEquals(Versioning.versionCode(BuildConfig.VERSION_NAME), BuildConfig.VERSION_CODE)
    }

    /** Verifies the three scaffold lane identities remain pairwise distinct. */
    @Test
    fun `scaffold lane identities are pairwise distinct`() {
        val identities = AppBuildLane.entries.map(::expectedApplicationId)

        assertEquals(identities.size, identities.toSet().size)
    }
}

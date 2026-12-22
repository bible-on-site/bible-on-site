package com.tanah.daily929.dev.config

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/** Coverage for the explicit Gradle build-lane contract. */
class AppBuildLaneTest {
    /** Verifies the complete lane inventory in Gradle build-type order. */
    @Test
    fun `lane inventory is exactly debug internal production`() {
        assertEquals(
            listOf("debug", "internal", "production"),
            AppBuildLane.entries.map(AppBuildLane::gradleBuildType),
        )
    }

    /** Verifies every declared Gradle build type resolves to its lane. */
    @Test
    fun `forBuildType resolves exact lane names`() {
        for (lane in AppBuildLane.entries) {
            assertEquals(lane, AppBuildLane.forBuildType(lane.gradleBuildType))
        }
    }

    /** Verifies internal and production stay release-like while debug keeps local development defaults. */
    @Test
    fun `lanes map to the MAUI endpoint configuration boundary`() {
        assertEquals(AppBuildConfiguration.DEBUG, AppBuildLane.DEBUG.configuration)
        assertEquals(AppBuildConfiguration.RELEASE, AppBuildLane.INTERNAL.configuration)
        assertEquals(AppBuildConfiguration.RELEASE, AppBuildLane.PRODUCTION.configuration)
    }

    /** Verifies implicit release and unknown types fail closed rather than becoming production-shaped. */
    @Test
    fun `forBuildType rejects implicit release and unknown types`() {
        for (buildType in listOf("release", "staging", "", "DEBUG")) {
            assertThrows(buildType, IllegalArgumentException::class.java) {
                AppBuildLane.forBuildType(buildType)
            }
        }
    }
}

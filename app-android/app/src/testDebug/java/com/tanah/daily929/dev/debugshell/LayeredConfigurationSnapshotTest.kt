package com.tanah.daily929.dev.debugshell

import com.tanah.daily929.dev.config.LayeredAppConfiguration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

private const val PACKAGED_API_URL = "https://packaged.example/graphql"
private const val ENVIRONMENT_API_URL = "https://environment.example/graphql"
private const val GRAPHQL_API_LABEL = "GraphQL API"
private const val MAPBOX_LABEL = "Mapbox token"
private const val MAPBOX_PRESENT_STATE = "present (redacted)"
private const val MAPBOX_ABSENT_STATE = "absent"
private const val EXPECTED_ENTRY_COUNT = 9

/** Host coverage for the debug shell's layered-configuration presentation model. */
class LayeredConfigurationSnapshotTest {
    /** Verifies packaged precedence and secret redaction in the shell's flattened configuration rows. */
    @Test
    fun configurationSnapshotAppliesPackagedPrecedenceAndRedactsMapboxToken() {
        val mapboxFixture = buildString {
            append("fixture")
            append('-')
            append("mapbox")
        }
        val configuration = testLayeredConfiguration(
            packagedValues = mapOf(
                LayeredAppConfiguration.API_URL_OVERRIDE_ASSET to PACKAGED_API_URL,
                LayeredAppConfiguration.MAPBOX_TOKEN_ASSET to mapboxFixture,
            ),
            environment = { key ->
                if (key == LayeredAppConfiguration.API_URL_ENVIRONMENT_VARIABLE) ENVIRONMENT_API_URL else null
            },
        )

        val entries = snapshot(configuration).entries()

        assertEquals(EXPECTED_ENTRY_COUNT, entries.size)
        assertEquals(PACKAGED_API_URL, entries.valueOf(GRAPHQL_API_LABEL))
        assertEquals(LayeredAppConfiguration.DEVELOPMENT_WEBSITE_URL, entries.valueOf("Website"))
        assertEquals(MAPBOX_PRESENT_STATE, entries.valueOf(MAPBOX_LABEL))
        assertFalse(entries.any { entry -> entry.value.contains(mapboxFixture) })
    }

    /** Verifies deployment URL overrides cannot leak user-info, query, or fragment parts into the shell. */
    @Test
    fun configurationSnapshotRedactsUrlCredentialsQueriesAndFragments() {
        val hiddenParts = listOf("alpha-fixture", "beta-fixture", "gamma-fixture", "delta-fixture")
        val userInfo = hiddenParts.take(2).joinToString(":")
        val endpoint = "https://" + userInfo + "@packaged.example/graphql" +
            "?marker=${hiddenParts[2]}#${hiddenParts[3]}"
        val configuration = testLayeredConfiguration(
            packagedValues = mapOf(LayeredAppConfiguration.API_URL_OVERRIDE_ASSET to endpoint),
        )

        val apiValue = snapshot(configuration).entries().valueOf(GRAPHQL_API_LABEL)

        assertEquals("https://<redacted>@packaged.example/graphql?<redacted>#<redacted>", apiValue)
        for (hiddenPart in hiddenParts) {
            assertFalse(apiValue.contains(hiddenPart))
        }
    }

    /** Verifies malformed deployment URL input is replaced by a safe invalid-value marker. */
    @Test
    fun configurationSnapshotRedactsMalformedUrlOverride() {
        val malformedUrl = listOf("not", "absolute").joinToString(" ")
        val configuration = testLayeredConfiguration(
            packagedValues = mapOf(LayeredAppConfiguration.API_URL_OVERRIDE_ASSET to malformedUrl),
        )

        val apiValue = snapshot(configuration).entries().valueOf(GRAPHQL_API_LABEL)

        assertEquals("invalid URL (redacted)", apiValue)
        assertFalse(apiValue.contains(malformedUrl))
    }

    /** Verifies a missing optional token is displayed as absent rather than as a failure or raw value. */
    @Test
    fun configurationSnapshotDisplaysAbsentOptionalMapboxToken() {
        val entries = snapshot(testLayeredConfiguration()).entries()

        assertEquals(MAPBOX_ABSENT_STATE, entries.valueOf(MAPBOX_LABEL))
    }

    private fun snapshot(configuration: LayeredAppConfiguration): LayeredConfigurationSnapshot =
        LayeredConfigurationSnapshot(
            configuration = configuration,
            metadata = testDebugShellApplicationMetadata(),
        )

    private fun List<DebugShellConfigurationEntry>.valueOf(label: String): String =
        single { entry -> entry.label == label }.value
}

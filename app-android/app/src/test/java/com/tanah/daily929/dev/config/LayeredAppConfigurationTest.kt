package com.tanah.daily929.dev.config

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

private const val PACKAGED_API_URL = "https://packaged.example.test/graphql"
private const val ENVIRONMENT_API_URL = "http://127.0.0.1:9999"
private const val ENVIRONMENT_CDN_URL = "https://cdn.example.test"
private const val CUSTOM_ENDPOINT = "http://192.0.2.9:9000"
private const val CUSTOM_BUCKET = "bucket-x"
private const val PACKAGED_MAPBOX_TOKEN = "pk.packaged-token"
private const val ENVIRONMENT_MAPBOX_TOKEN = "pk.environment-token"
private const val EXPECTED_DEBUG_ASSETS_URL = "http://10.0.2.2:4566/bible-on-site-assets-dev"

/** Packaged-value probe recording per-file read counts for cache verification. */
private class PackagedConfigurationProbe(
    private val values: Map<String, String> = emptyMap(),
) {
    private val readCounts = HashMap<String, Int>()

    fun read(fileName: String): String? {
        readCounts[fileName] = (readCounts[fileName] ?: 0) + 1
        return values[fileName]
    }

    fun readCount(fileName: String): Int = readCounts[fileName] ?: 0
}

private fun configuration(
    probe: PackagedConfigurationProbe,
    buildConfiguration: AppBuildConfiguration = AppBuildConfiguration.DEBUG,
    deviceKind: AppDeviceKind = AppDeviceKind.VIRTUAL,
    environment: Map<String, String> = emptyMap(),
): LayeredAppConfiguration = LayeredAppConfiguration(
    buildConfiguration = buildConfiguration,
    deviceKind = deviceKind,
    packagedValueReader = probe::read,
    environment = environment::get,
)

/** Endpoint coverage for the layered configuration contract. */
class LayeredAppConfigurationEndpointTest {
    /** Verifies the exact shared data-contract endpoint constants. */
    @Test
    fun `endpoint constants match the shared data contract`() {
        assertEquals("https://api.xn--febl3a.com", LayeredAppConfiguration.PRODUCTION_API_URL)
        assertEquals("https://xn--febl3a.com", LayeredAppConfiguration.PRODUCTION_WEBSITE_URL)
        assertEquals("http://10.0.2.2:3003", LayeredAppConfiguration.DEVELOPMENT_API_URL)
        assertEquals("http://10.0.2.2:3001", LayeredAppConfiguration.DEVELOPMENT_WEBSITE_URL)
        assertEquals(
            "https://bible-on-site-assets.s3.il-central-1.amazonaws.com",
            LayeredAppConfiguration.PRODUCTION_ASSETS_BASE_URL,
        )
    }

    /** Verifies the debug API lane uses the host loopback only on virtual devices. */
    @Test
    fun `debug api url uses the emulator loopback only on virtual devices`() {
        val virtual = configuration(PackagedConfigurationProbe(), deviceKind = AppDeviceKind.VIRTUAL)
        val physical = configuration(PackagedConfigurationProbe(), deviceKind = AppDeviceKind.PHYSICAL)

        assertEquals(LayeredAppConfiguration.DEVELOPMENT_API_URL, virtual.apiUrl())
        assertEquals(LayeredAppConfiguration.PRODUCTION_API_URL, physical.apiUrl())
    }

    /** Verifies release builds resolve production on both device kinds. */
    @Test
    fun `release api url ignores the device kind`() {
        val virtual = configuration(
            PackagedConfigurationProbe(),
            buildConfiguration = AppBuildConfiguration.RELEASE,
            deviceKind = AppDeviceKind.VIRTUAL,
        )
        val physical = configuration(
            PackagedConfigurationProbe(),
            buildConfiguration = AppBuildConfiguration.RELEASE,
            deviceKind = AppDeviceKind.PHYSICAL,
        )

        assertEquals(LayeredAppConfiguration.PRODUCTION_API_URL, virtual.apiUrl())
        assertEquals(LayeredAppConfiguration.PRODUCTION_API_URL, physical.apiUrl())
    }

    /** Verifies a trimmed packaged override wins over the environment value. */
    @Test
    fun `packaged api override is trimmed and wins over the environment`() {
        val probe = PackagedConfigurationProbe(
            mapOf(LayeredAppConfiguration.API_URL_OVERRIDE_ASSET to "  $PACKAGED_API_URL\n"),
        )
        val subject = configuration(
            probe,
            environment = mapOf(LayeredAppConfiguration.API_URL_ENVIRONMENT_VARIABLE to ENVIRONMENT_API_URL),
        )

        assertEquals(PACKAGED_API_URL, subject.apiUrl())
    }

    /** Verifies the environment override applies only when the packaged override is absent or blank. */
    @Test
    fun `environment api override is used when the packaged override is missing or blank`() {
        for (packagedValue in listOf(null, " \n")) {
            val values = packagedValue?.let { mapOf(LayeredAppConfiguration.API_URL_OVERRIDE_ASSET to it) }
                ?: emptyMap()
            val subject = configuration(
                PackagedConfigurationProbe(values),
                environment = mapOf(LayeredAppConfiguration.API_URL_ENVIRONMENT_VARIABLE to ENVIRONMENT_API_URL),
            )

            assertEquals(packagedValue ?: "absent", ENVIRONMENT_API_URL, subject.apiUrl())
        }
    }

    /** Verifies empty environment values are absent while whitespace survives verbatim. */
    @Test
    fun `empty environment overrides are absent and whitespace is verbatim`() {
        val empty = configuration(
            PackagedConfigurationProbe(),
            environment = mapOf(LayeredAppConfiguration.API_URL_ENVIRONMENT_VARIABLE to ""),
        )
        val whitespace = configuration(
            PackagedConfigurationProbe(),
            environment = mapOf(LayeredAppConfiguration.API_URL_ENVIRONMENT_VARIABLE to "  "),
        )

        assertEquals(LayeredAppConfiguration.DEVELOPMENT_API_URL, empty.apiUrl())
        assertEquals("  ", whitespace.apiUrl())
    }

    /** Verifies packaged probes run at most once per file, including absence. */
    @Test
    fun `packaged probes are cached once per file including absence`() {
        val probe = PackagedConfigurationProbe(
            mapOf(LayeredAppConfiguration.MAPBOX_TOKEN_ASSET to PACKAGED_MAPBOX_TOKEN),
        )
        val subject = configuration(probe)

        subject.apiUrl()
        subject.apiUrl()
        subject.mapboxAccessToken()
        subject.mapboxAccessToken()

        assertEquals(1, probe.readCount(LayeredAppConfiguration.API_URL_OVERRIDE_ASSET))
        assertEquals(1, probe.readCount(LayeredAppConfiguration.MAPBOX_TOKEN_ASSET))
    }

    /** Verifies website, terms, and accessibility URLs follow only the build lane. */
    @Test
    fun `website urls follow the build lane`() {
        val debug = configuration(PackagedConfigurationProbe())
        val release = configuration(
            PackagedConfigurationProbe(),
            buildConfiguration = AppBuildConfiguration.RELEASE,
        )

        assertEquals(LayeredAppConfiguration.DEVELOPMENT_WEBSITE_URL, debug.websiteUrl())
        assertEquals("${LayeredAppConfiguration.DEVELOPMENT_WEBSITE_URL}/tos", debug.termsOfServiceUrl())
        assertEquals("${LayeredAppConfiguration.DEVELOPMENT_WEBSITE_URL}/accessibility", debug.accessibilityUrl())
        assertEquals(LayeredAppConfiguration.PRODUCTION_WEBSITE_URL, release.websiteUrl())
        assertEquals("${LayeredAppConfiguration.PRODUCTION_WEBSITE_URL}/tos", release.termsOfServiceUrl())
        assertEquals("${LayeredAppConfiguration.PRODUCTION_WEBSITE_URL}/accessibility", release.accessibilityUrl())
    }
}

/** Shared-assets origin coverage for the layered configuration contract. */
class LayeredAppConfigurationAssetsTest {
    /** Verifies the environment origin wins and loses its trailing slashes. */
    @Test
    fun `assets base url environment value wins and trims trailing slashes`() {
        val subject = configuration(
            PackagedConfigurationProbe(),
            environment = mapOf(
                LayeredAppConfiguration.ASSETS_BASE_URL_ENVIRONMENT_VARIABLE to "$ENVIRONMENT_CDN_URL//",
            ),
        )

        assertEquals(ENVIRONMENT_CDN_URL, subject.assetsBaseUrl())
    }

    /** Verifies debug builds compose the local-stack path-style URL from defaults and overrides. */
    @Test
    fun `debug assets base url uses local-stack defaults and overrides`() {
        val defaults = configuration(PackagedConfigurationProbe())
        assertEquals(EXPECTED_DEBUG_ASSETS_URL, defaults.assetsBaseUrl())

        val overridden = configuration(
            PackagedConfigurationProbe(),
            environment = mapOf(
                LayeredAppConfiguration.ASSETS_ENDPOINT_ENVIRONMENT_VARIABLE to "$CUSTOM_ENDPOINT/",
                LayeredAppConfiguration.ASSETS_BUCKET_ENVIRONMENT_VARIABLE to CUSTOM_BUCKET,
            ),
        )
        assertEquals("$CUSTOM_ENDPOINT/$CUSTOM_BUCKET", overridden.assetsBaseUrl())
    }

    /** Verifies release builds never consult local-stack variables. */
    @Test
    fun `release assets base url ignores local-stack variables`() {
        val subject = configuration(
            PackagedConfigurationProbe(),
            buildConfiguration = AppBuildConfiguration.RELEASE,
            environment = mapOf(
                LayeredAppConfiguration.ASSETS_ENDPOINT_ENVIRONMENT_VARIABLE to CUSTOM_ENDPOINT,
                LayeredAppConfiguration.ASSETS_BUCKET_ENVIRONMENT_VARIABLE to CUSTOM_BUCKET,
            ),
        )

        assertEquals(LayeredAppConfiguration.PRODUCTION_ASSETS_BASE_URL, subject.assetsBaseUrl())
    }
}

/** Packaged-value channel coverage for the layered configuration contract. */
class LayeredAppConfigurationValueTest {
    /** Verifies the environment token wins without ever probing the packaged asset. */
    @Test
    fun `mapbox environment token wins without reading the package`() {
        val probe = PackagedConfigurationProbe(
            mapOf(LayeredAppConfiguration.MAPBOX_TOKEN_ASSET to PACKAGED_MAPBOX_TOKEN),
        )
        val subject = configuration(
            probe,
            environment = mapOf(LayeredAppConfiguration.MAPBOX_TOKEN_ENVIRONMENT_VARIABLE to ENVIRONMENT_MAPBOX_TOKEN),
        )

        assertEquals(ENVIRONMENT_MAPBOX_TOKEN, subject.mapboxAccessToken())
        assertEquals(0, probe.readCount(LayeredAppConfiguration.MAPBOX_TOKEN_ASSET))
    }

    /** Verifies the packaged token is trimmed, cached, and may be absent. */
    @Test
    fun `mapbox packaged token is trimmed cached and can be absent`() {
        val probe = PackagedConfigurationProbe(
            mapOf(LayeredAppConfiguration.MAPBOX_TOKEN_ASSET to "  $PACKAGED_MAPBOX_TOKEN\n"),
        )
        val subject = configuration(probe)

        assertEquals(PACKAGED_MAPBOX_TOKEN, subject.mapboxAccessToken())
        assertEquals(PACKAGED_MAPBOX_TOKEN, subject.mapboxAccessToken())
        assertEquals(1, probe.readCount(LayeredAppConfiguration.MAPBOX_TOKEN_ASSET))

        val missing = configuration(PackagedConfigurationProbe())
        assertNull(missing.mapboxAccessToken())
    }
}

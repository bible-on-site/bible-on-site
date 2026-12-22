package com.tanah.daily929.dev.config

/** Build lane whose endpoint defaults differ in the MAUI configuration contract. */
enum class AppBuildConfiguration {
    /** Debug builds resolve local-stack endpoints through the contract lanes. */
    DEBUG,

    /** Release builds always resolve production endpoints. */
    RELEASE,
}

/** Device lane whose debug API endpoint differs in the MAUI configuration contract. */
enum class AppDeviceKind {
    /** Physical devices cannot reach the emulator host loopback, so debug builds use production. */
    PHYSICAL,

    /** Virtual devices reach the host local stack through the emulator loopback alias. */
    VIRTUAL,
}

/**
 * Layered application configuration boundary matching the MAUI endpoint contract.
 *
 * Resolution is deterministic for the process lifetime: packaged raw assets are
 * probed at most once per file, including absence, because a packaged asset
 * cannot appear mid-run. Environment variables are read live on each call,
 * exactly like the MAUI client. The API-signing credential channel is not part
 * of this surface; it remains with the network contract's credential provider.
 */
class LayeredAppConfiguration(
    private val buildConfiguration: AppBuildConfiguration,
    private val deviceKind: AppDeviceKind,
    private val packagedValueReader: (String) -> String?,
    private val environment: (String) -> String? = { name -> System.getenv(name) },
) {
    private val packagedValueCache = HashMap<String, String?>()

    /**
     * Resolves the GraphQL endpoint in the MAUI precedence order: a packaged
     * `api-config.txt` override first, then the `API_URL` environment value,
     * then the build/device default. Debug builds use the emulator host
     * loopback only on virtual devices; physical devices and every release
     * build resolve production.
     */
    fun apiUrl(): String =
        packagedValue(API_URL_OVERRIDE_ASSET)
            ?: environmentValue(API_URL_ENVIRONMENT_VARIABLE)
            ?: defaultApiUrl()

    /** Resolves the public website origin; only the build lane applies, never the device kind. */
    fun websiteUrl(): String = when (buildConfiguration) {
        AppBuildConfiguration.DEBUG -> DEVELOPMENT_WEBSITE_URL
        AppBuildConfiguration.RELEASE -> PRODUCTION_WEBSITE_URL
    }

    /** Resolves the website-hosted terms of service URL. */
    fun termsOfServiceUrl(): String = "${websiteUrl()}/tos"

    /** Resolves the website-hosted accessibility statement URL. */
    fun accessibilityUrl(): String = "${websiteUrl()}/accessibility"

    /**
     * Resolves the shared public-assets origin in the MAUI precedence order:
     * the `ASSETS_BASE_URL` environment value with trailing slashes trimmed,
     * then — in debug builds only — the local-stack `S3_ENDPOINT`/`S3_BUCKET`
     * path-style URL, and finally the production bucket. Release builds never
     * consult local-stack variables.
     */
    fun assetsBaseUrl(): String =
        environmentValue(ASSETS_BASE_URL_ENVIRONMENT_VARIABLE)?.trimEnd(TRAILING_SLASH)
            ?: defaultAssetsBaseUrl()

    /**
     * Resolves the public Mapbox token for the places map: the environment
     * token wins over the packaged `mapbox-token.txt` asset. Without either
     * source the caller keeps the OpenStreetMap fallback, same as the website.
     */
    fun mapboxAccessToken(): String? =
        environmentValue(MAPBOX_TOKEN_ENVIRONMENT_VARIABLE)
            ?: packagedValue(MAPBOX_TOKEN_ASSET)

    private fun defaultApiUrl(): String =
        if (buildConfiguration == AppBuildConfiguration.DEBUG && deviceKind == AppDeviceKind.VIRTUAL) {
            DEVELOPMENT_API_URL
        } else {
            PRODUCTION_API_URL
        }

    private fun defaultAssetsBaseUrl(): String = when (buildConfiguration) {
        AppBuildConfiguration.RELEASE -> PRODUCTION_ASSETS_BASE_URL
        AppBuildConfiguration.DEBUG -> {
            val endpoint = environmentValue(ASSETS_ENDPOINT_ENVIRONMENT_VARIABLE)?.trimEnd(TRAILING_SLASH)
                ?: DEVELOPMENT_ASSETS_ENDPOINT
            val bucket = environmentValue(ASSETS_BUCKET_ENVIRONMENT_VARIABLE) ?: DEVELOPMENT_ASSETS_BUCKET
            "$endpoint/$bucket"
        }
    }

    private fun environmentValue(name: String): String? = environment(name)?.takeUnless { it.isEmpty() }

    private fun packagedValue(assetName: String): String? = synchronized(packagedValueCache) {
        if (packagedValueCache.containsKey(assetName)) {
            packagedValueCache[assetName]
        } else {
            val value = packagedValueReader(assetName)?.trim()?.takeUnless { it.isEmpty() }
            packagedValueCache[assetName] = value
            value
        }
    }

    /** Endpoint, channel, and environment constants shared with the MAUI configuration contract. */
    companion object {
        /** Production GraphQL API origin. */
        const val PRODUCTION_API_URL = "https://api.xn--febl3a.com"

        /** Production public website origin. */
        const val PRODUCTION_WEBSITE_URL = "https://xn--febl3a.com"

        /** Debug API origin; the Android emulator loopback alias reaches the host local stack. */
        const val DEVELOPMENT_API_URL = "http://10.0.2.2:3003"

        /** Debug website origin; the Android emulator loopback alias reaches the host local stack. */
        const val DEVELOPMENT_WEBSITE_URL = "http://10.0.2.2:3001"

        /** Production shared public-assets bucket origin. */
        const val PRODUCTION_ASSETS_BASE_URL = "https://bible-on-site-assets.s3.il-central-1.amazonaws.com"

        /** Debug local-stack S3-compatible endpoint behind the emulator loopback alias. */
        const val DEVELOPMENT_ASSETS_ENDPOINT = "http://10.0.2.2:4566"

        /** Debug local-stack bucket used when `S3_BUCKET` is absent. */
        const val DEVELOPMENT_ASSETS_BUCKET = "bible-on-site-assets-dev"

        /** Packaged raw asset overriding the API endpoint at build time. */
        const val API_URL_OVERRIDE_ASSET = "api-config.txt"

        /** Packaged raw asset carrying the public Mapbox token. */
        const val MAPBOX_TOKEN_ASSET = "mapbox-token.txt"

        /** Environment override for the API endpoint. */
        const val API_URL_ENVIRONMENT_VARIABLE = "API_URL"

        /** Environment override for the shared public-assets origin. */
        const val ASSETS_BASE_URL_ENVIRONMENT_VARIABLE = "ASSETS_BASE_URL"

        /** Environment override for the debug local-stack S3 endpoint. */
        const val ASSETS_ENDPOINT_ENVIRONMENT_VARIABLE = "S3_ENDPOINT"

        /** Environment override for the debug local-stack bucket name. */
        const val ASSETS_BUCKET_ENVIRONMENT_VARIABLE = "S3_BUCKET"

        /** Environment override for the public Mapbox token. */
        const val MAPBOX_TOKEN_ENVIRONMENT_VARIABLE = "MAPBOX_ACCESS_TOKEN"

        private const val TRAILING_SLASH = '/'
    }
}

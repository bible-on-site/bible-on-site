package com.tanah.daily929.dev.debugshell

import com.tanah.daily929.dev.config.LayeredAppConfiguration
import java.net.URI
import java.net.URISyntaxException

private const val INVALID_URL_DISPLAY = "invalid URL (redacted)"
private const val REDACTED_URL_PART = "<redacted>"

internal class LayeredConfigurationSnapshot(
    private val configuration: LayeredAppConfiguration,
    private val metadata: DebugShellApplicationMetadata,
) {
    fun apiEndpoint(): String = configuration.apiUrl()

    fun entries(): List<DebugShellConfigurationEntry> = listOf(
        DebugShellConfigurationEntry("Build lane", metadata.buildType),
        DebugShellConfigurationEntry("Application id", metadata.applicationId),
        DebugShellConfigurationEntry("Version", "${metadata.versionName} (${metadata.versionCode})"),
        DebugShellConfigurationEntry("GraphQL API", urlForDisplay(configuration.apiUrl())),
        DebugShellConfigurationEntry("Website", urlForDisplay(configuration.websiteUrl())),
        DebugShellConfigurationEntry("Assets origin", urlForDisplay(configuration.assetsBaseUrl())),
        DebugShellConfigurationEntry("Terms of service", urlForDisplay(configuration.termsOfServiceUrl())),
        DebugShellConfigurationEntry("Accessibility", urlForDisplay(configuration.accessibilityUrl())),
        DebugShellConfigurationEntry("Mapbox token", mapboxTokenState()),
    )

    private fun mapboxTokenState(): String =
        if (configuration.mapboxAccessToken() == null) "absent" else "present (redacted)"

    private fun urlForDisplay(rawValue: String): String = parseUri(rawValue)
        ?.takeIf(::isDisplayableUrl)
        ?.let(::renderUrlForDisplay)
        ?: INVALID_URL_DISPLAY

    private fun parseUri(rawValue: String): URI? = try {
        URI(rawValue)
    } catch (_: URISyntaxException) {
        null
    }

    private fun isDisplayableUrl(uri: URI): Boolean =
        uri.isAbsolute &&
            !uri.scheme.isNullOrBlank() &&
            !uri.rawAuthority.isNullOrBlank() &&
            !uri.host.isNullOrBlank()

    private fun renderUrlForDisplay(uri: URI): String = buildString {
        append(uri.scheme.orEmpty().lowercase())
        append("://")
        if (uri.userInfo != null) {
            append(REDACTED_URL_PART)
            append('@')
        }
        append(uri.rawAuthority.orEmpty().substringAfterLast('@'))
        append(uri.rawPath.orEmpty())
        if (uri.rawQuery != null) {
            append('?')
            append(REDACTED_URL_PART)
        }
        if (uri.rawFragment != null) {
            append('#')
            append(REDACTED_URL_PART)
        }
    }
}

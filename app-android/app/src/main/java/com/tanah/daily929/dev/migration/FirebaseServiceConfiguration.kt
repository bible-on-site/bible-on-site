package com.tanah.daily929.dev.migration

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Read-only parser for the `google-services.json` document shape.
 *
 * The continuity verification and product preference-sync lane wire Firebase
 * programmatically, so the values the Gradle google-services plugin would
 * normally bake into resources must be read out of the checked-in document
 * itself. Only the fields those wirings consume are exposed; unrelated client
 * entries and OAuth client rows are deliberately not represented.
 */
object FirebaseServiceConfiguration {
    private const val PROJECT_INFO_KEY = "project_info"
    private const val PROJECT_NUMBER_KEY = "project_number"
    private const val PROJECT_ID_KEY = "project_id"
    private const val CLIENT_KEY = "client"
    private const val CLIENT_INFO_KEY = "client_info"
    private const val MOBILESDK_APP_ID_KEY = "mobilesdk_app_id"
    private const val API_KEY_KEY = "api_key"
    private const val CURRENT_KEY_KEY = "current_key"

    /** The identity values required to reproduce the production Firebase app wiring. */
    data class Configuration(
        val projectNumber: String,
        val projectId: String,
        val mobileSdkAppId: String,
        val apiKey: String,
    )

    /**
     * Parses one decoded `google-services.json` object into the wiring values, or
     * returns null when any required value is absent or blank. The parser is
     * shape-tolerant on purpose: extra keys, multiple client rows, and missing
     * optional sections do not fail the read.
     */
    fun parse(root: JsonObject?): Configuration? {
        val projectInfo = root?.get(PROJECT_INFO_KEY) as? JsonObject
        val projectNumber = projectInfo?.stringValue(PROJECT_NUMBER_KEY)
        val projectId = projectInfo?.stringValue(PROJECT_ID_KEY)
        val clientIdentity = firstCompleteClientIdentity(root)
        return if (projectNumber != null && projectId != null && clientIdentity != null) {
            Configuration(
                projectNumber = projectNumber,
                projectId = projectId,
                mobileSdkAppId = clientIdentity.first,
                apiKey = clientIdentity.second,
            )
        } else {
            null
        }
    }

    private fun firstCompleteClientIdentity(root: JsonObject?): Pair<String, String>? =
        (root?.get(CLIENT_KEY) as? JsonArray)
            ?.mapNotNull(::decodeClientIdentity)
            ?.firstOrNull()

    private fun decodeClientIdentity(entry: JsonElement): Pair<String, String>? {
        val clientEntry = entry as? JsonObject
        val clientInfo = clientEntry?.get(CLIENT_INFO_KEY) as? JsonObject
        val mobileSdkAppId = clientInfo?.stringValue(MOBILESDK_APP_ID_KEY)
        val apiKey = (clientEntry?.get(API_KEY_KEY) as? JsonArray)
            ?.mapNotNull { item -> (item as? JsonObject)?.stringValue(CURRENT_KEY_KEY) }
            ?.firstOrNull()
        return if (mobileSdkAppId != null && apiKey != null) mobileSdkAppId to apiKey else null
    }

    private fun JsonObject.stringValue(key: String): String? = (this[key] as? JsonPrimitive)
        ?.takeIf { it.isString }
        ?.content
        ?.takeUnless(String::isBlank)
}

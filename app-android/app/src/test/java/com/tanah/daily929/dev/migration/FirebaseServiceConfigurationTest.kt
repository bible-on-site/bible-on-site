package com.tanah.daily929.dev.migration

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

private const val PROJECT_NUMBER = "264471534749"
private const val PROJECT_ID = "tanah-al-haperek"
private const val MOBILESDK_APP_ID = "1:264471534749:android:da523d4d03a6201a"
private const val PLACEHOLDER_API_KEY = "placeholder-not-a-real-key"
private const val OTHER_APP_ID = "1:264471534749:android:0000000000000000"
private const val CLIENT_ARRAY_KEY = "client"
private const val PROJECT_INFO_KEY = "project_info"

/** Boundary coverage for the read-only `google-services.json` wiring parser. */
class FirebaseServiceConfigurationTest {
    /** Verifies a realistic document decodes the four continuity wiring values. */
    @Test
    fun `parse decodes project and client wiring values`() {
        val configuration = FirebaseServiceConfiguration.parse(
            googleServicesJson(
                clientEntry(appId = MOBILESDK_APP_ID, apiKey = PLACEHOLDER_API_KEY),
            ),
        )

        assertEquals(
            FirebaseServiceConfiguration.Configuration(
                projectNumber = PROJECT_NUMBER,
                projectId = PROJECT_ID,
                mobileSdkAppId = MOBILESDK_APP_ID,
                apiKey = PLACEHOLDER_API_KEY,
            ),
            configuration,
        )
    }

    /** Verifies the first complete client row wins when unrelated rows are present. */
    @Test
    fun `parse skips incomplete client rows and tolerates extra keys`() {
        val configuration = FirebaseServiceConfiguration.parse(
            googleServicesJson(
                buildJsonObject {
                    put("client_info", buildJsonObject { put("mobilesdk_app_id", OTHER_APP_ID) })
                },
                clientEntry(appId = MOBILESDK_APP_ID, apiKey = PLACEHOLDER_API_KEY),
            ),
        )

        assertEquals(MOBILESDK_APP_ID, configuration?.mobileSdkAppId)
        assertEquals(PLACEHOLDER_API_KEY, configuration?.apiKey)
    }

    /** Verifies absent roots, sections, and blank values all fail the parse. */
    @Test
    fun `parse returns null when required values are absent or blank`() {
        val missingProjectInfo = buildJsonObject {
            put(CLIENT_ARRAY_KEY, kotlinx.serialization.json.JsonArray(emptyList()))
        }
        val blankProjectId = buildJsonObject {
            put(
                PROJECT_INFO_KEY,
                buildJsonObject {
                    put("project_number", PROJECT_NUMBER)
                    put("project_id", "")
                },
            )
            putJsonArray(CLIENT_ARRAY_KEY) {}
        }

        assertNull(FirebaseServiceConfiguration.parse(null))
        assertNull(FirebaseServiceConfiguration.parse(buildJsonObject { }))
        assertNull(FirebaseServiceConfiguration.parse(missingProjectInfo))
        assertNull(FirebaseServiceConfiguration.parse(blankProjectId))
        assertNull(
            FirebaseServiceConfiguration.parse(
                googleServicesJson(
                    clientEntry(appId = MOBILESDK_APP_ID, apiKey = ""),
                ),
            ),
        )
    }

    private fun googleServicesJson(vararg clients: kotlinx.serialization.json.JsonObject) = buildJsonObject {
        put(
            PROJECT_INFO_KEY,
            buildJsonObject {
                put("project_number", PROJECT_NUMBER)
                put("project_id", PROJECT_ID)
            },
        )
        putJsonArray(CLIENT_ARRAY_KEY) {
            clients.forEach(::add)
        }
    }

    private fun clientEntry(appId: String, apiKey: String) = buildJsonObject {
        put(
            "client_info",
            buildJsonObject {
                put("mobilesdk_app_id", appId)
            },
        )
        putJsonArray("api_key") {
            add(buildJsonObject { put("current_key", apiKey) })
        }
    }
}

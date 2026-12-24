package com.tanah.daily929.dev.migration

import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import org.junit.Assert.assertEquals
import org.junit.Test

private const val UID = "uid-123"
private const val FALLBACK_UID = "fallback-uid"
private const val APPLICATION_NAME = "[DEFAULT]"
private const val FIREBASE_PROVIDER = "firebase"

/** Boundary coverage for the read-only plaintext Firebase Auth persistence decoder. */
class LegacyFirebaseAuthStoreTest {
    /** Verifies that a realistic firebase-auth 23.0.0 value exposes only non-secret identity metadata. */
    @Test
    fun `readStoreXml decodes a plaintext default user without token material`() {
        val state = LegacyFirebaseAuthStore.readStoreXml(storeXml(serializedUser()))

        assertEquals(
            LegacyFirebaseAuthStoreState.PlaintextUser(
                uid = UID,
                applicationName = APPLICATION_NAME,
                anonymous = true,
            ),
            state,
        )
    }

    /** Verifies the SDK's canonical-provider selection and first-provider fallback. */
    @Test
    fun `readPlaintextUserJson selects the firebase provider or first fallback like the sdk`() {
        val firebaseState = LegacyFirebaseAuthStore.readPlaintextUserJson(
            serializedUser(
                listOf(
                    providerJson(providerId = "password", uid = FALLBACK_UID),
                    providerJson(providerId = FIREBASE_PROVIDER, uid = UID),
                ),
            ),
        )
        val fallbackState = LegacyFirebaseAuthStore.readPlaintextUserJson(
            serializedUser(listOf(providerJson(providerId = "password", uid = FALLBACK_UID))),
        )

        assertEquals(
            UID,
            (firebaseState as LegacyFirebaseAuthStoreState.PlaintextUser).uid,
        )
        assertEquals(
            FALLBACK_UID,
            (fallbackState as LegacyFirebaseAuthStoreState.PlaintextUser).uid,
        )
    }

    /** Verifies missing, malformed, wrong-root, and keyless stores are absence rather than user state. */
    @Test
    fun `readStoreXml treats missing or unreadable values as absent`() {
        val inputs = listOf(
            null,
            "",
            "<map>",
            "<not-map />",
            "<map><string name=\"other\">value</string></map>",
        )

        for (input in inputs) {
            assertEquals(
                input ?: "null",
                LegacyFirebaseAuthStoreState.Absent,
                LegacyFirebaseAuthStore.readStoreXml(input),
            )
        }
    }

    /** Verifies encrypted envelopes are classified without attempting plaintext migration access. */
    @Test
    fun `readStoreXml classifies the encrypted envelope without inspecting it`() {
        val state = LegacyFirebaseAuthStore.readStoreXml(storeXml("ENCRYPTED:not-plaintext"))

        assertEquals(LegacyFirebaseAuthStoreState.Encrypted, state)
    }

    /** Verifies every mandatory firebase-auth 23.0.0 user-document boundary is required. */
    @Test
    fun `readPlaintextUserJson rejects malformed plaintext contracts`() {
        val malformedInputs = listOf(
            "not-json",
            "[]",
            serializedUser(metadata = UserMetadata(type = "other")),
            serializedUser(metadata = UserMetadata(cachedTokenState = null)),
            serializedUser(metadata = UserMetadata(applicationName = null)),
            serializedUser(metadata = UserMetadata(anonymous = null)),
            serializedUser(metadata = UserMetadata(version = null)),
            serializedUser(userInfos = emptyList()),
            serializedUser(userInfos = listOf("{not-json}")),
            serializedUser(listOf(providerJson(providerId = FIREBASE_PROVIDER, uid = null))),
        )

        for (input in malformedInputs) {
            assertEquals(
                input,
                LegacyFirebaseAuthStoreState.Malformed,
                LegacyFirebaseAuthStore.readPlaintextUserJson(input),
            )
        }
    }

    /** Pins the encryption marker spelling used by firebase-auth 23.2.1 and newer. */
    @Test
    fun `encrypted marker keeps the upstream spelling`() {
        assertEquals("ENCRYPTED:", LegacyFirebaseAuthStore.ENCRYPTED_VALUE_PREFIX)
    }

    private fun storeXml(serializedUser: String): String =
        """
        <map><string name="com.google.firebase.auth.FIREBASE_USER">$serializedUser</string></map>
        """.trimIndent()

    private data class UserMetadata(
        val type: String? = "com.google.firebase.auth.internal.DefaultFirebaseUser",
        val cachedTokenState: String? = "token-json-not-inspected",
        val applicationName: String? = APPLICATION_NAME,
        val anonymous: Boolean? = true,
        val version: String? = "2",
    )

    private fun serializedUser(
        userInfos: List<String> = listOf(providerJson(providerId = FIREBASE_PROVIDER, uid = UID)),
        metadata: UserMetadata = UserMetadata(),
    ): String = buildJsonObject {
        metadata.type?.let { put("type", it) }
        metadata.cachedTokenState?.let { put("cachedTokenState", it) }
        metadata.applicationName?.let { put("applicationName", it) }
        metadata.anonymous?.let { put("anonymous", it) }
        metadata.version?.let { put("version", it) }
        putJsonArray("userInfos") {
            for (userInfo in userInfos) {
                add(JsonPrimitive(userInfo))
            }
        }
    }.toString()

    private fun providerJson(providerId: String, uid: String?): String = buildJsonObject {
        uid?.let { put("userId", it) }
        put("providerId", providerId)
        put("isEmailVerified", false)
    }.toString()
}

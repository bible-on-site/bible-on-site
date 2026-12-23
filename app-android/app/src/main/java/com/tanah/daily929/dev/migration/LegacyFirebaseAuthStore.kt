package com.tanah.daily929.dev.migration

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/** Classification of the SDK-owned Firebase Auth persistence value. */
sealed interface LegacyFirebaseAuthStoreState {
    /** No current-user value is present in the supplied store. */
    data object Absent : LegacyFirebaseAuthStoreState

    /** The value uses the post-23.2.0 `ENCRYPTED:` envelope; plaintext migration code must not inspect it. */
    data object Encrypted : LegacyFirebaseAuthStoreState

    /** A plaintext-looking value does not satisfy the firebase-auth 23.x user JSON contract. */
    data object Malformed : LegacyFirebaseAuthStoreState

    /**
     * Non-secret identity metadata decoded from a plaintext firebase-auth 23.x user value.
     * The serialized refresh-token fields are deliberately not represented here.
     */
    data class PlaintextUser(
        val uid: String,
        val applicationName: String,
        val anonymous: Boolean,
    ) : LegacyFirebaseAuthStoreState
}

/**
 * Read-only decoder for the plaintext Firebase Auth user JSON contract.
 *
 * This exists for upgrade-harness verification and migration diagnostics. It is
 * not a credential copier and must never become the app's authentication source:
 * in an in-place upgrade the same private sandbox already contains the SDK-owned
 * store, and Firebase Auth itself remains the only writer and operational reader.
 */
object LegacyFirebaseAuthStore {
    /** Prefix firebase-auth 23.2.1 and newer add after encrypting a persisted value. */
    const val ENCRYPTED_VALUE_PREFIX = "ENCRYPTED:"

    private const val DEFAULT_USER_TYPE = "com.google.firebase.auth.internal.DefaultFirebaseUser"
    private const val TYPE_KEY = "type"
    private const val CACHED_TOKEN_STATE_KEY = "cachedTokenState"
    private const val APPLICATION_NAME_KEY = "applicationName"
    private const val ANONYMOUS_KEY = "anonymous"
    private const val VERSION_KEY = "version"
    private const val USER_INFOS_KEY = "userInfos"
    private const val PROVIDER_ID_KEY = "providerId"
    private const val USER_ID_KEY = "userId"
    private const val FIREBASE_PROVIDER_ID = "firebase"

    /** Reads the current-user value from a Firebase Auth SharedPreferences XML document. */
    fun readStoreXml(xml: String?): LegacyFirebaseAuthStoreState {
        val preferences = LegacyAndroidSharedPreferences.parse(xml)
        val serializedUser = preferences.getString(FirebasePersistenceContract.FIREBASE_USER_KEY)
        return when {
            serializedUser == null -> LegacyFirebaseAuthStoreState.Absent
            serializedUser.startsWith(ENCRYPTED_VALUE_PREFIX) -> LegacyFirebaseAuthStoreState.Encrypted
            else -> readPlaintextUserJson(serializedUser)
        }
    }

    /** Decodes one plaintext serialized user value without exposing its token material. */
    fun readPlaintextUserJson(serializedUser: String): LegacyFirebaseAuthStoreState = try {
        val root = Json.parseToJsonElement(serializedUser) as? JsonObject
            ?: return LegacyFirebaseAuthStoreState.Malformed
        decodePlaintextUser(root)
    } catch (_: IllegalArgumentException) {
        LegacyFirebaseAuthStoreState.Malformed
    }

    private fun decodePlaintextUser(root: JsonObject): LegacyFirebaseAuthStoreState {
        val user = if (isDefaultUserDocument(root)) decodeUserIdentity(root) else null
        return user ?: LegacyFirebaseAuthStoreState.Malformed
    }

    /** Validates the fixed document-level keys that carry no user identity. */
    private fun isDefaultUserDocument(root: JsonObject): Boolean {
        val typeMatches = root.stringValue(TYPE_KEY).equals(DEFAULT_USER_TYPE, ignoreCase = true)
        return typeMatches && hasTokenDocumentKeys(root)
    }

    private fun hasTokenDocumentKeys(root: JsonObject): Boolean =
        root.stringValue(CACHED_TOKEN_STATE_KEY) != null && root.stringValue(VERSION_KEY) != null

    private fun decodeUserIdentity(root: JsonObject): LegacyFirebaseAuthStoreState.PlaintextUser? {
        val providers = decodeProviders(root[USER_INFOS_KEY] as? JsonArray)
        // firebase-auth selects the Firebase provider entry as the canonical user
        // and falls back to the first entry when it is absent. Multiple Firebase
        // entries are not a valid production shape; the last one matches the
        // overwrite behavior of the SDK loop.
        val canonicalProvider = providers.lastOrNull { provider ->
            provider.stringValue(PROVIDER_ID_KEY) == FIREBASE_PROVIDER_ID
        } ?: providers.firstOrNull()
        val uid = canonicalProvider?.stringValue(USER_ID_KEY)?.takeUnless(String::isEmpty)
        val applicationName = root.stringValue(APPLICATION_NAME_KEY)?.takeUnless(String::isEmpty)
        val anonymous = (root[ANONYMOUS_KEY] as? JsonPrimitive)?.booleanOrNull
        return uid?.let { validUid ->
            applicationName?.let { validName ->
                anonymous?.let { validAnonymous ->
                    LegacyFirebaseAuthStoreState.PlaintextUser(validUid, validName, validAnonymous)
                }
            }
        }
    }

    private fun decodeProviders(userInfos: JsonArray?): List<JsonObject> {
        val decoded = userInfos.orEmpty().map(::decodeProviderEntry)
        return decoded.filterNotNull().takeIf { providers -> providers.size == decoded.size }.orEmpty()
    }

    private fun decodeProviderEntry(item: JsonElement): JsonObject? =
        (item as? JsonPrimitive)
            ?.takeIf { it.isString }
            ?.content
            ?.let { serialized ->
                runCatching { Json.parseToJsonElement(serialized) as? JsonObject }.getOrNull()
            }

    private fun JsonObject.stringValue(key: String): String? = (this[key] as? JsonPrimitive)
        ?.takeIf { it.isString }
        ?.content
}

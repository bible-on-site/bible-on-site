package com.tanah.daily929.dev.migration

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.longOrNull

/** Classification of the SDK-owned Firebase Installations persistence document. */
sealed interface LegacyPersistedInstallationState {
    /** No document is present at the installations path. */
    data object Absent : LegacyPersistedInstallationState

    /** A document exists but does not satisfy the observed installations schema. */
    data object Malformed : LegacyPersistedInstallationState

    /**
     * Non-secret identity metadata decoded from a persisted installation.
     * The auth and refresh token fields are deliberately not represented here.
     */
    data class PersistedInstallation(
        val fid: String,
        val registered: Boolean,
        val tokenCreationEpochInSecs: Long,
        val expiresInSecs: Long,
    ) : LegacyPersistedInstallationState
}

/**
 * Read-only decoder for the Firebase Installations `PersistedInstallation.<key>.json`
 * document contract.
 *
 * The schema was pinned against a file written by the shipping production closure
 * (firebase-installations 18.0.0 through the MAUI Xamarin bindings): capitalized
 * keys `Fid`, `Status`, `AuthToken`, `RefreshToken`, `TokenCreationEpochInSecs`,
 * `ExpiresInSecs`, where `Status` value 3 is the registered state. This decoder
 * exists for upgrade-harness verification only; it is not a credential copier
 * and never exposes token material.
 */
object LegacyPersistedInstallation {
    /** Observed `Status` value for an installation whose fid registration completed. */
    const val STATUS_REGISTERED = 3L

    private const val FID_KEY = "Fid"
    private const val STATUS_KEY = "Status"
    private const val TOKEN_CREATION_KEY = "TokenCreationEpochInSecs"
    private const val EXPIRES_KEY = "ExpiresInSecs"

    /** Reads one persisted-installation JSON document, tolerating absent content. */
    fun read(json: String?): LegacyPersistedInstallationState = when {
        json == null -> LegacyPersistedInstallationState.Absent
        else -> decodeDocument(json)
    }

    private fun decodeDocument(json: String): LegacyPersistedInstallationState {
        val root = try {
            Json.parseToJsonElement(json) as? JsonObject
        } catch (_: IllegalArgumentException) {
            null
        }
        return when {
            root == null -> LegacyPersistedInstallationState.Malformed
            else -> decode(root)
        }
    }

    private fun decode(root: JsonObject): LegacyPersistedInstallationState {
        val fid = root.stringValue(FID_KEY)?.takeUnless(String::isEmpty)
        val status = root.longValue(STATUS_KEY)
        val tokenTimes = decodeTokenTimes(root)
        val decoded = if (fid != null && status != null && tokenTimes != null) {
            LegacyPersistedInstallationState.PersistedInstallation(
                fid = fid,
                registered = status == STATUS_REGISTERED,
                tokenCreationEpochInSecs = tokenTimes.first,
                expiresInSecs = tokenTimes.second,
            )
        } else {
            null
        }
        return decoded ?: LegacyPersistedInstallationState.Malformed
    }

    private fun decodeTokenTimes(root: JsonObject): Pair<Long, Long>? {
        val tokenCreation = root.longValue(TOKEN_CREATION_KEY)
        val expires = root.longValue(EXPIRES_KEY)
        return if (tokenCreation != null && expires != null) tokenCreation to expires else null
    }

    private fun JsonObject.stringValue(key: String): String? = (this[key] as? JsonPrimitive)
        ?.takeIf { it.isString }
        ?.content

    private fun JsonObject.longValue(key: String): Long? = (this[key] as? JsonPrimitive)?.longOrNull
}

package com.tanah.daily929.dev.migration

/**
 * Stable Firebase Android persistence names used by the production app.
 *
 * The persistence key is not Android-package or signing-cert dependent: it is
 * the URL-safe no-padding Base64 encoding of the Firebase app name and the
 * Firebase `mobilesdk_app_id`, joined by `+`. Keeping the default Firebase app
 * and the same `google-services.json` therefore makes the native rewrite look
 * at the same SDK-owned files as the shipping MAUI app after an in-place
 * upgrade. These names are migration and verification inputs only; the
 * Firebase SDK remains the owner of the files.
 */
object FirebasePersistenceContract {
    /** Firebase's default app name. */
    const val DEFAULT_FIREBASE_APP_NAME = "[DEFAULT]"

    /** Public Firebase app id from the checked-in production `google-services.json`. */
    const val PRODUCTION_MOBILESDK_APP_ID = "1:264471534749:android:da523d4d03a6201a"

    /** SharedPreferences key holding the serialized current Firebase user. */
    const val FIREBASE_USER_KEY = "com.google.firebase.auth.FIREBASE_USER"

    /** SharedPreferences key prefix holding that user's token response. */
    const val GET_TOKEN_RESPONSE_KEY_PREFIX = "com.google.firebase.auth.GET_TOKEN_RESPONSE."

    /** Logical SharedPreferences store name used by Firebase Messaging token state. */
    const val FCM_TOKEN_PREFERENCES_NAME = "com.google.android.gms.appid"

    /** Marker Firebase Messaging creates in `noBackupFilesDir` to detect restored token state. */
    const val FCM_NO_BACKUP_MARKER_FILE_NAME = "com.google.android.gms.appid-no-backup"

    /** Firebase project number of the checked-in production `google-services.json`, used as the FCM sender id. */
    const val PRODUCTION_FCM_SENDER_ID = "264471534749"

    private const val AUTH_STORE_PREFIX = "com.google.firebase.auth.api.Store."
    private const val AUTH_CRYPTO_STORE_PREFIX = "com.google.firebase.auth.api.crypto."
    private const val INSTALLATION_PREFIX = "PersistedInstallation."
    private const val INSTALLATION_SUFFIX = ".json"
    private const val SHARED_PREFERENCES_FILE_SUFFIX = ".xml"
    private const val BASE64_URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
    private const val BYTE_MASK = 0xff
    private const val FIRST_INPUT_BYTE_SHIFT = 16
    private const val SECOND_INPUT_BYTE_SHIFT = 8
    private const val BITS_PER_BASE64_GROUP = 6
    private const val FIRST_GROUP_SHIFT = 18
    private const val SECOND_GROUP_SHIFT = 12
    private const val THIRD_GROUP_SHIFT = 6
    private const val GROUP_MASK = 0x3f
    private const val BYTES_PER_BASE64_GROUP = 3
    private const val OUTPUT_CHARS_PER_BASE64_GROUP = 4

    /**
     * Derives the exact `FirebaseApp.getPersistenceKey()` value for a Firebase app.
     * The production inputs are ASCII, so the upstream default-charset detail is
     * invariant for this contract.
     */
    fun persistenceKey(firebaseAppName: String, mobileSdkAppId: String): String =
        base64UrlNoPadding(firebaseAppName.encodeToByteArray()) + "+" +
            base64UrlNoPadding(mobileSdkAppId.encodeToByteArray())

    /** Returns the logical SharedPreferences name of the Firebase Auth store. */
    fun authStorePreferencesName(persistenceKey: String): String = AUTH_STORE_PREFIX + persistenceKey

    /** Returns the on-disk SharedPreferences XML filename of the Firebase Auth store. */
    fun authStoreFileName(persistenceKey: String): String =
        authStorePreferencesName(persistenceKey) + SHARED_PREFERENCES_FILE_SUFFIX

    /** Returns the logical SharedPreferences name of the encryption-era Auth keyset store. */
    fun authCryptoPreferencesName(persistenceKey: String): String = AUTH_CRYPTO_STORE_PREFIX + persistenceKey

    /** Returns the on-disk SharedPreferences XML filename of the encryption-era Auth keyset store. */
    fun authCryptoFileName(persistenceKey: String): String =
        authCryptoPreferencesName(persistenceKey) + SHARED_PREFERENCES_FILE_SUFFIX

    /** Returns the Firebase Installations JSON filename for a persistence key. */
    fun installationFileName(persistenceKey: String): String =
        INSTALLATION_PREFIX + persistenceKey + INSTALLATION_SUFFIX

    /** Returns the per-user token-response SharedPreferences key. */
    fun tokenResponseKey(uid: String): String = GET_TOKEN_RESPONSE_KEY_PREFIX + uid

    /** Returns the FCM registration-token SharedPreferences key for the default app's empty subtype. */
    fun fcmTokenKey(senderId: String): String = "|T|$senderId|*"

    private fun base64UrlNoPadding(bytes: ByteArray): String {
        val result = StringBuilder((bytes.size + 2) / BYTES_PER_BASE64_GROUP * OUTPUT_CHARS_PER_BASE64_GROUP)
        var index = 0
        while (index + BYTES_PER_BASE64_GROUP <= bytes.size) {
            val chunk = ((bytes[index].toInt() and BYTE_MASK) shl FIRST_INPUT_BYTE_SHIFT) or
                ((bytes[index + 1].toInt() and BYTE_MASK) shl SECOND_INPUT_BYTE_SHIFT) or
                (bytes[index + 2].toInt() and BYTE_MASK)
            result.append(BASE64_URL_ALPHABET[chunk ushr FIRST_GROUP_SHIFT])
            result.append(BASE64_URL_ALPHABET[(chunk ushr SECOND_GROUP_SHIFT) and GROUP_MASK])
            result.append(BASE64_URL_ALPHABET[(chunk ushr THIRD_GROUP_SHIFT) and GROUP_MASK])
            result.append(BASE64_URL_ALPHABET[chunk and GROUP_MASK])
            index += BYTES_PER_BASE64_GROUP
        }
        when (bytes.size - index) {
            1 -> appendOneRemainingByte(result, bytes[index].toInt() and BYTE_MASK)
            2 -> appendTwoRemainingBytes(
                result,
                bytes[index].toInt() and BYTE_MASK,
                bytes[index + 1].toInt() and BYTE_MASK,
            )
        }
        return result.toString()
    }

    private fun appendOneRemainingByte(result: StringBuilder, first: Int) {
        val chunk = first shl FIRST_INPUT_BYTE_SHIFT
        result.append(BASE64_URL_ALPHABET[chunk ushr FIRST_GROUP_SHIFT])
        result.append(BASE64_URL_ALPHABET[(chunk ushr SECOND_GROUP_SHIFT) and GROUP_MASK])
    }

    private fun appendTwoRemainingBytes(result: StringBuilder, first: Int, second: Int) {
        val chunk = (first shl FIRST_INPUT_BYTE_SHIFT) or (second shl SECOND_INPUT_BYTE_SHIFT)
        result.append(BASE64_URL_ALPHABET[chunk ushr FIRST_GROUP_SHIFT])
        result.append(BASE64_URL_ALPHABET[(chunk ushr SECOND_GROUP_SHIFT) and GROUP_MASK])
        result.append(BASE64_URL_ALPHABET[(chunk ushr THIRD_GROUP_SHIFT) and GROUP_MASK])
    }
}

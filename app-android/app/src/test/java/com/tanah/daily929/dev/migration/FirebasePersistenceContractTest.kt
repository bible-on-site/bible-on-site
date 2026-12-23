package com.tanah.daily929.dev.migration

import org.junit.Assert.assertEquals
import org.junit.Test

private const val PRODUCTION_PERSISTENCE_KEY =
    "W0RFRkFVTFRd+MToyNjQ0NzE1MzQ3NDk6YW5kcm9pZDpkYTUyM2Q0ZDAzYTYyMDFh"

/** Contract coverage for Firebase SDK-owned persistence names. */
class FirebasePersistenceContractTest {
    /** Pins the production Firebase identity inputs read from the checked-in google-services.json. */
    @Test
    fun `production firebase identity inputs remain stable`() {
        assertEquals("[DEFAULT]", FirebasePersistenceContract.DEFAULT_FIREBASE_APP_NAME)
        assertEquals(
            "1:264471534749:android:da523d4d03a6201a",
            FirebasePersistenceContract.PRODUCTION_MOBILESDK_APP_ID,
        )
    }

    /** Pins the exact upstream persistence-key derivation for the production default app. */
    @Test
    fun `persistence key matches the production firebase app storage identity`() {
        assertEquals(
            PRODUCTION_PERSISTENCE_KEY,
            FirebasePersistenceContract.persistenceKey(
                FirebasePersistenceContract.DEFAULT_FIREBASE_APP_NAME,
                FirebasePersistenceContract.PRODUCTION_MOBILESDK_APP_ID,
            ),
        )
    }

    /** Verifies URL-safe no-padding Base64 at every input-length remainder. */
    @Test
    fun `persistence key derivation uses url safe base64 without padding`() {
        val vectors = mapOf(
            "" to "+",
            "f" to "Zg+",
            "fo" to "Zm8+",
            "foo" to "Zm9v+",
            "foob" to "Zm9vYg+",
            "fooba" to "Zm9vYmE+",
            "foobar" to "Zm9vYmFy+",
        )

        for ((input, expectedPrefix) in vectors) {
            assertEquals(expectedPrefix, FirebasePersistenceContract.persistenceKey(input, ""))
        }
    }

    /** Verifies the non-alphanumeric Base64URL alphabet characters used by upstream. */
    @Test
    fun `persistence key derivation uses the url safe alphabet`() {
        assertEquals("ICA-+", FirebasePersistenceContract.persistenceKey("  >", ""))
        assertEquals("ICA_+", FirebasePersistenceContract.persistenceKey("  ?", ""))
    }

    /** Pins exact SDK-owned filenames used by the migration verification plan. */
    @Test
    fun `production storage names match the firebase auth and installations contracts`() {
        assertEquals(
            "com.google.firebase.auth.api.Store.$PRODUCTION_PERSISTENCE_KEY",
            FirebasePersistenceContract.authStorePreferencesName(PRODUCTION_PERSISTENCE_KEY),
        )
        assertEquals(
            "com.google.firebase.auth.api.Store.$PRODUCTION_PERSISTENCE_KEY.xml",
            FirebasePersistenceContract.authStoreFileName(PRODUCTION_PERSISTENCE_KEY),
        )
        assertEquals(
            "com.google.firebase.auth.api.crypto.$PRODUCTION_PERSISTENCE_KEY",
            FirebasePersistenceContract.authCryptoPreferencesName(PRODUCTION_PERSISTENCE_KEY),
        )
        assertEquals(
            "com.google.firebase.auth.api.crypto.$PRODUCTION_PERSISTENCE_KEY.xml",
            FirebasePersistenceContract.authCryptoFileName(PRODUCTION_PERSISTENCE_KEY),
        )
        assertEquals(
            "PersistedInstallation.$PRODUCTION_PERSISTENCE_KEY.json",
            FirebasePersistenceContract.installationFileName(PRODUCTION_PERSISTENCE_KEY),
        )
    }

    /** Pins the Firebase Auth value-key spellings without exposing token contents. */
    @Test
    fun `auth value keys keep the upstream spelling`() {
        assertEquals(
            "com.google.firebase.auth.FIREBASE_USER",
            FirebasePersistenceContract.FIREBASE_USER_KEY,
        )
        assertEquals(
            "com.google.firebase.auth.GET_TOKEN_RESPONSE.",
            FirebasePersistenceContract.GET_TOKEN_RESPONSE_KEY_PREFIX,
        )
        assertEquals(
            "com.google.firebase.auth.GET_TOKEN_RESPONSE.uid-123",
            FirebasePersistenceContract.tokenResponseKey("uid-123"),
        )
    }

    /** Pins Firebase Messaging's restore-detection names used in continuity analysis. */
    @Test
    fun `fcm token persistence names keep the upstream spelling`() {
        assertEquals(
            "com.google.android.gms.appid",
            FirebasePersistenceContract.FCM_TOKEN_PREFERENCES_NAME,
        )
        assertEquals(
            "com.google.android.gms.appid-no-backup",
            FirebasePersistenceContract.FCM_NO_BACKUP_MARKER_FILE_NAME,
        )
    }

    /** Pins the production sender id and the exact default-app FCM token key shape. */
    @Test
    fun `fcm token key matches the production sender id registration shape`() {
        assertEquals("264471534749", FirebasePersistenceContract.PRODUCTION_FCM_SENDER_ID)
        assertEquals(
            "|T|264471534749|*",
            FirebasePersistenceContract.fcmTokenKey(FirebasePersistenceContract.PRODUCTION_FCM_SENDER_ID),
        )
    }
}

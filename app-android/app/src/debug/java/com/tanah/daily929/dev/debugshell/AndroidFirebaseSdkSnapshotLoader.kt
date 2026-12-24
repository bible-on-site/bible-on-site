package com.tanah.daily929.dev.debugshell

import android.content.Context
import com.google.android.gms.tasks.Tasks
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.installations.FirebaseInstallations
import com.tanah.daily929.dev.migration.FirebasePersistenceContract
import com.tanah.daily929.dev.migration.FirebaseServiceConfiguration
import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

private const val SDK_READ_TIMEOUT_SECONDS = 30L
private const val USERS_COLLECTION = "users"
private const val FIRESTORE_OUTCOME_SUCCESS = "success"
private const val FIRESTORE_OUTCOME_PERMISSION_DENIED = "permission-denied"

/**
 * Android-only continuity seam: initializes the default Firebase app from the
 * bundled `google-services.json` asset with the exact production wiring values
 * and reads back whatever identity the SDKs restore from the already-present
 * persistence files. This object never signs in and never writes to SDK-owned
 * state; restoration is the SDKs' own behavior.
 */
internal object AndroidFirebaseSdkSnapshotLoader {
    private const val GOOGLE_SERVICES_ASSET_NAME = "google-services.json"

    /** Parses the bundled asset into the continuity wiring configuration. */
    fun loadConfiguration(context: Context): FirebaseServiceConfiguration.Configuration? {
        val document = runCatching {
            context.assets.open(GOOGLE_SERVICES_ASSET_NAME).use { input ->
                Json.parseToJsonElement(input.readBytes().decodeToString()) as? JsonObject
            }
        }.getOrNull() ?: return null
        return FirebaseServiceConfiguration.parse(document)
    }

    /** Derives the default-app persistence key for one wiring configuration. */
    fun persistenceKey(configuration: FirebaseServiceConfiguration.Configuration): String =
        FirebasePersistenceContract.persistenceKey(
            FirebasePersistenceContract.DEFAULT_FIREBASE_APP_NAME,
            configuration.mobileSdkAppId,
        )

    /**
     * Initializes the default Firebase app when absent and reads the restored
     * auth user and installations fid. Blocking up to [SDK_READ_TIMEOUT_SECONDS]
     * for the installations read; intended for the probe's background executor.
     */
    fun loadSnapshot(
        context: Context,
        configuration: FirebaseServiceConfiguration.Configuration,
    ): FirebaseSdkSnapshot = try {
        ensureDefaultApp(context, configuration)
        val auth = FirebaseAuth.getInstance()
        val currentUser = auth.currentUser
        val fidRead = runCatching {
            Tasks.await(
                FirebaseInstallations.getInstance().id,
                SDK_READ_TIMEOUT_SECONDS,
                TimeUnit.SECONDS,
            )
        }
        val firestoreRead = currentUser?.uid?.let(::readUserDocument)
        FirebaseSdkSnapshot(
            authUserUid = currentUser?.uid,
            authUserAnonymous = currentUser?.isAnonymous,
            installationsFid = fidRead.getOrNull(),
            sdkError = fidRead.exceptionOrNull()?.let { error ->
                "installations read: ${error.message ?: error::class.simpleName}"
            },
            firestoreUserReadOutcome = firestoreRead?.first,
            firestoreUserDocumentExists = firestoreRead?.second,
        )
    } catch (error: IllegalStateException) {
        FirebaseSdkSnapshot(
            authUserUid = null,
            authUserAnonymous = null,
            installationsFid = null,
            sdkError = "init: ${error.message ?: error::class.simpleName}",
        )
    }

    /**
     * Reads `users/{uid}` — the exact document the security rules gate on
     * `request.auth.uid == userId`. A completed read (even of a missing document)
     * proves the restored session is operational against the production ruleset;
     * a permission-denied outcome would mean the identity does not actually work.
     * The probe never writes: convergence evidence is read-only by design.
     */
    private fun readUserDocument(uid: String): Pair<String, Boolean?> {
        val read = runCatching {
            Tasks.await(
                FirebaseFirestore.getInstance().collection(USERS_COLLECTION).document(uid).get(),
                SDK_READ_TIMEOUT_SECONDS,
                TimeUnit.SECONDS,
            )
        }
        val failure = read.exceptionOrNull()
        val outcome = when {
            failure == null -> FIRESTORE_OUTCOME_SUCCESS
            failure is FirebaseFirestoreException &&
                failure.code == FirebaseFirestoreException.Code.PERMISSION_DENIED ->
                FIRESTORE_OUTCOME_PERMISSION_DENIED
            else -> "error:${failure.message ?: failure::class.simpleName}"
        }
        return outcome to read.getOrNull()?.exists()
    }

    private fun ensureDefaultApp(
        context: Context,
        configuration: FirebaseServiceConfiguration.Configuration,
    ) {
        val existing = FirebaseApp.getApps(context).any { app ->
            app.name == FirebasePersistenceContract.DEFAULT_FIREBASE_APP_NAME
        }
        if (existing) {
            return
        }
        val options = FirebaseOptions.Builder()
            .setApplicationId(configuration.mobileSdkAppId)
            .setApiKey(configuration.apiKey)
            .setProjectId(configuration.projectId)
            .setGcmSenderId(configuration.projectNumber)
            .build()
        FirebaseApp.initializeApp(context, options)
    }
}

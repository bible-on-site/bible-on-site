package com.tanah.daily929.dev.debugshell

import android.content.Context
import com.google.android.gms.tasks.Tasks
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.firestore.Source
import com.google.firebase.installations.FirebaseInstallations
import com.tanah.daily929.dev.migration.FirebasePersistenceContract
import com.tanah.daily929.dev.migration.FirebaseServiceConfiguration
import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

private const val NANOS_PER_MILLISECOND = 1_000_000L
private const val MINIMUM_READ_ALLOWANCE_MS = 1L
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
    /**
     * End-to-end budget covering every SDK read the seam performs. Each read is
     * bounded by the time remaining rather than its own independent timeout, so
     * the worst case is one budget — not a sum of per-read timeouts. The upgrade
     * harness passes its own budget through an intent extra so host and device
     * share one deadline structure; this default covers manual debug-shell
     * launches and matches the harness sizing, whose measurement basis lives in
     * docs/app/android-firebase-continuity.md section 7.
     */
    const val DEFAULT_SEAM_BUDGET_MS = 12_000L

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
     * auth user and installations fid. Every blocking read is bounded by the
     * time remaining in [seamBudgetMs]; intended for the probe's background
     * executor.
     */
    fun loadSnapshot(
        context: Context,
        configuration: FirebaseServiceConfiguration.Configuration,
        seamBudgetMs: Long = DEFAULT_SEAM_BUDGET_MS,
    ): FirebaseSdkSnapshot = try {
        ensureDefaultApp(context, configuration)
        val deadlineNanos = System.nanoTime() + seamBudgetMs * NANOS_PER_MILLISECOND
        val auth = FirebaseAuth.getInstance()
        val currentUser = auth.currentUser
        val fidRead = runCatching {
            Tasks.await(
                FirebaseInstallations.getInstance().id,
                remainingBudgetMs(deadlineNanos),
                TimeUnit.MILLISECONDS,
            )
        }
        val firestoreRead = currentUser?.uid?.let { uid ->
            readUserDocument(uid, remainingBudgetMs(deadlineNanos))
        }
        FirebaseSdkSnapshot(
            authUserUid = currentUser?.uid,
            authUserAnonymous = currentUser?.isAnonymous,
            installationsFid = fidRead.getOrNull(),
            sdkError = fidRead.exceptionOrNull()?.let { error ->
                "installations read: ${error.message ?: error::class.simpleName}"
            },
            firestoreUserServerReadOutcome = firestoreRead?.first,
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

    /** Milliseconds left in the seam budget, never below the minimum awaiting allowance. */
    private fun remainingBudgetMs(deadlineNanos: Long): Long =
        TimeUnit.NANOSECONDS.toMillis(deadlineNanos - System.nanoTime()).coerceAtLeast(MINIMUM_READ_ALLOWANCE_MS)

    /**
     * Reads `users/{uid}` from the server — the exact document the security
     * rules gate on `request.auth.uid == userId`. `Source.SERVER` is load-bearing:
     * the default source can answer from the donor-era cache, which would certify
     * a session the server never accepted. A completed server read (even of a
     * missing document) proves the restored session is operational against the
     * production ruleset; a permission-denied outcome would mean the identity
     * does not actually work. The probe never writes: convergence evidence is
     * read-only by design.
     */
    private fun readUserDocument(uid: String, timeoutMs: Long): Pair<String, Boolean?> {
        val read = runCatching {
            Tasks.await(
                FirebaseFirestore.getInstance().collection(USERS_COLLECTION).document(uid).get(Source.SERVER),
                timeoutMs,
                TimeUnit.MILLISECONDS,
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

    /** Initializes the default Firebase app from the bundled configuration. */
    @Synchronized
    fun ensureDefaultApp(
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

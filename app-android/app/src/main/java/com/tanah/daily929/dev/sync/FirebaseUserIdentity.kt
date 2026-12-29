package com.tanah.daily929.dev.sync

import android.content.Context
import android.util.Log
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.tasks.Task
import com.google.firebase.FirebaseException
import com.google.firebase.auth.AuthResult
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.tanah.daily929.dev.BuildConfig
import kotlinx.coroutines.CancellationException

private const val TAG = "PreferencesSync"
private const val ANONYMOUS_SIGN_IN_UNAVAILABLE = "Anonymous Firebase sign-in unavailable; staying local"
private const val FIREBASE_AUTH_UNAVAILABLE = "Firebase Auth unavailable; staying local"
private const val FIREBASE_EMULATOR_HOST = "10.0.2.2"
private const val FIREBASE_AUTH_EMULATOR_PORT = 9099
private const val FIRESTORE_EMULATOR_PORT = 8080
private val emulatorGate = Any()
private var emulatorRedirectConfigured = false

/**
 * Firebase Auth identity for preference sync. An existing signed-in user wins;
 * otherwise anonymous sign-in gives the install a stable per-user document while
 * every failure leaves the app local-only, matching the MAUI identity contract.
 */
internal class FirebaseUserIdentity(context: Context) {
    private val applicationContext = context.applicationContext

    /** The currently restored or established uid, or null while local-only. */
    val currentUid: String? get() = auth()?.currentUser?.uid

    /** Establishes anonymous auth once per install; sign-in failure is not an app failure. */
    suspend fun ensureSignedIn() {
        if (auth() == null) return
        try {
            sharedSignIn.ensureSignedIn()
        } catch (error: CancellationException) {
            throw error
        } catch (error: FirebaseException) {
            Log.w(TAG, ANONYMOUS_SIGN_IN_UNAVAILABLE, error)
        } catch (error: ApiException) {
            Log.w(TAG, ANONYMOUS_SIGN_IN_UNAVAILABLE, error)
        } catch (error: IllegalStateException) {
            Log.w(TAG, ANONYMOUS_SIGN_IN_UNAVAILABLE, error)
        }
    }

    /** Lazily initializes the process-wide SDK because a missing/invalid configuration must stay local-only. */
    private fun auth(): FirebaseAuth? = synchronized(authGate) {
        if (sharedAuth == null && !authInitAttempted) {
            authInitAttempted = true
            sharedAuth = try {
                val configuration = FirebaseRuntime.loadConfiguration(applicationContext)
                if (configuration == null) {
                    Log.w(TAG, "Firebase configuration unavailable; staying local")
                    null
                } else {
                    FirebaseRuntime.ensureDefaultApp(applicationContext, configuration)
                    FirebaseAuth.getInstance().also(::configureEmulatorIfRequested)
                }
            } catch (error: FirebaseException) {
                Log.w(TAG, FIREBASE_AUTH_UNAVAILABLE, error)
                null
            } catch (error: IllegalStateException) {
                Log.w(TAG, FIREBASE_AUTH_UNAVAILABLE, error)
                null
            }
        }
        sharedAuth
    }

    /** Applies the explicitly compiled emulator redirect once per process. */
    private fun configureEmulatorIfRequested(auth: FirebaseAuth) {
        if (!BuildConfig.FIREBASE_EMULATOR_ENABLED) return
        synchronized(emulatorGate) {
            if (!emulatorRedirectConfigured) {
                auth.useEmulator(FIREBASE_EMULATOR_HOST, FIREBASE_AUTH_EMULATOR_PORT)
                FirebaseFirestore.getInstance().useEmulator(FIREBASE_EMULATOR_HOST, FIRESTORE_EMULATOR_PORT)
                emulatorRedirectConfigured = true
            }
        }
    }

    private class FirebaseSignInOperation(
        private val task: Task<AuthResult>,
    ) : AnonymousSignInOperation {
        override val complete: Boolean get() = task.isComplete

        override suspend fun awaitCompletion() {
            task.awaitConfirmation()
        }
    }

    private companion object {
        val authGate = Any()

        @Volatile
        var sharedAuth: FirebaseAuth? = null
        var authInitAttempted = false

        /** Process-wide like the Firebase session itself: shell recreation shares one in-flight sign-in. */
        val sharedSignIn = SharedAnonymousSignIn(
            signedInUid = { sharedAuth?.currentUser?.uid },
            startSignIn = {
                FirebaseSignInOperation(checkNotNull(sharedAuth).signInAnonymously())
            },
        )
    }
}

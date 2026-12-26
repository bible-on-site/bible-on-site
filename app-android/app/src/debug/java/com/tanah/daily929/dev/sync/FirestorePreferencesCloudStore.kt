package com.tanah.daily929.dev.sync

import com.google.android.gms.tasks.Task
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.SetOptions
import com.google.firebase.firestore.Source
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine

internal class FirestorePreferencesCloudStore(
    private val deviceId: () -> String,
) : PreferencesCloudStore {
    override suspend fun fetch(uid: String): PreferencesCloudDocument? {
        val snapshot = document(uid).get(Source.SERVER).awaitConfirmation()
        check(!snapshot.metadata.hasPendingWrites()) { "Server snapshot contains unconfirmed local writes" }
        return FirestorePreferencesCodec.decode(snapshot.data)
    }

    override suspend fun write(uid: String, document: PreferencesCloudDocument) {
        // A nested merge must explicitly clear the previous value or tombstone field.
        val fields = FirestorePreferencesCodec.encode(document, deviceId(), deletedField = FieldValue.delete())
        // The set task succeeds only after the backend acknowledges the write.
        document(uid).set(fields, SetOptions.merge()).awaitConfirmation()
    }

    private fun document(uid: String) = FirebaseFirestore.getInstance().collection("users").document(uid)
}

private suspend fun <T> Task<T>.awaitConfirmation(): T = suspendCancellableCoroutine { continuation ->
    addOnCompleteListener { task ->
        when {
            task.isCanceled -> continuation.cancel()
            task.isSuccessful -> continuation.resume(task.result)
            else -> continuation.resumeWithException(checkNotNull(task.exception))
        }
    }
}

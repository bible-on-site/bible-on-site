package com.tanah.daily929.dev.debugshell

import kotlinx.serialization.Serializable

/**
 * Post-initialization SDK readout, captured through the Android-only Firebase seam
 * so the probe's comparison logic stays host-testable. A null field means the SDK
 * reported absence (no current user, no fid); [sdkError] carries seam failures.
 */
internal data class FirebaseSdkSnapshot(
    val authUserUid: String?,
    val authUserAnonymous: Boolean?,
    val installationsFid: String?,
    val sdkError: String?,
    val firestoreUserServerReadOutcome: String? = null,
    val firestoreUserDocumentExists: Boolean? = null,
)

/** Machine-readable continuity verdicts derived purely from pre- and post-upgrade observations. */
@Serializable
internal data class FirebaseContinuityVerdicts(
    val authStoreClassified: String,
    val plaintextUidSurvivedInSdk: Boolean,
    val fidSurvivedInSdk: Boolean,
    val preUpgradeUserPresent: Boolean,
    val sdkUserPresentPostUpgrade: Boolean,
) {
    companion object {
        /** Computes the continuity verdicts from the pre-upgrade reads and the post-init SDK snapshot. */
        fun derive(
            preUpgradeUid: String?,
            preUpgradeClassification: String,
            preUpgradeFid: String?,
            snapshot: FirebaseSdkSnapshot,
        ): FirebaseContinuityVerdicts = FirebaseContinuityVerdicts(
            authStoreClassified = preUpgradeClassification,
            plaintextUidSurvivedInSdk = preUpgradeUid != null && preUpgradeUid == snapshot.authUserUid,
            fidSurvivedInSdk = preUpgradeFid != null && preUpgradeFid == snapshot.installationsFid,
            preUpgradeUserPresent = preUpgradeUid != null,
            sdkUserPresentPostUpgrade = snapshot.authUserUid != null,
        )
    }
}

package com.tanah.daily929.dev.shell.preferences

import com.tanah.daily929.dev.recitation.RecitationInstallState

// Install-state copy derived purely from the verified library snapshot.

/** The three-state install word shown by the MAUI overview. */
internal fun RecitationPackInteraction.stateSummary(): String = when (library.installState) {
    RecitationInstallState.INSTALLED -> "מותקנת"
    RecitationInstallState.PARTIAL -> "מותקנת חלקית"
    else -> "לא מותקנת"
}

/** Detailed installation state for the management surface. */
internal fun RecitationPackInteraction.installSummary(): String = when {
    !library.available -> "אין הקלטות זמינות"
    library.installedCount == 0 -> stateSummary()
    else -> "${stateSummary()} - ${library.installedCount} מתוך ${library.trackCount} הקלטות מותקנות"
}

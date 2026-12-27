package com.tanah.daily929.dev.reader.perushim

import java.util.Date

/** Support-diagnostics report construction of the offline commentary pack. */
internal object PerushimNotesDiagnostics {
    /** Builds the support diagnostics exported from the sheet's download/empty state. */
    fun report(service: PerushimNotesService): String {
        val state = service.refreshAvailability()
        return listOf(
            "=== Perushim notes diagnostics ===",
            "Time: ${Date()}",
            "Platform: Android",
            "IsAvailable: ${state == PerushimNotesAvailability.AVAILABLE}",
            "Availability: $state",
            "RemovedByUser: ${service.isRemovedByUser}",
            "Notes validation: ${service.validationStatus}",
            "Installer failure: ${service.installerFailureDetail ?: "none"}",
            "Local DB path: ${service.notesFilePath}",
            "Local DB exists: ${service.hasLocalNotesFile}",
            "Rejected generation marker exists: ${service.hasRejectedGenerationMarker}",
            "Catalog diagnostics: ${service.catalogDiagnosticsDetail ?: "available"}",
        ).joinToString("\n")
    }
}

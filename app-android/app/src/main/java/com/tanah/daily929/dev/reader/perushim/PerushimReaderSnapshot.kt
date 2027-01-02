package com.tanah.daily929.dev.reader.perushim

/** Immutable reader-facing snapshot of the perushim feature state. */
data class PerushimReaderSnapshot(
    /** Whether the bundled catalog opened successfully. */
    val catalogAvailable: Boolean = false,
    /** Current notes-pack availability. */
    val notesAvailability: PerushimNotesAvailability = PerushimNotesAvailability.NOT_DETERMINED,
    /** Perushim having notes in the current chapter, in catalog priority order. */
    val perushim: List<Perush> = emptyList(),
    /** Session checked ids, cap-validated immediately and reconciled when chapter availability publishes. */
    val checkedPerushim: List<Int> = emptyList(),
    /** Compressed/lazily decoded current chapter, null whenever navigation or unavailability retires it. */
    val chapter: PerushNoteChapter? = null,
    /** Stored note progress units keyed by perush id. */
    val noteProgressUnitsByPerush: Map<Int, List<ReadingProgressUnit>> = emptyMap(),
    /** Validated commentary progress axis, hidden unless every selected perush is exact. */
    val progressProjection: PerushProgressProjection = PerushProgressProjection.HIDDEN,
    /** Whether the current perek's commentary load reached a final available/unavailable state. */
    val chapterLoadSettled: Boolean = false,
) {
    /** Whether the sheet should present the download affordance for definitively unavailable notes. */
    val showDownloadState: Boolean
        get() {
            val definitivelyUnavailable = notesAvailability == PerushimNotesAvailability.MISSING ||
                notesAvailability == PerushimNotesAvailability.REMOVED_BY_USER
            return catalogAvailable && definitivelyUnavailable
        }

    /** Selected perushim in catalog/display order rather than click order. */
    val selectedPerushim: List<Perush>
        get() = perushim.filter { it.id in checkedPerushim }

    /** Checked inline displays of one pasuk in catalog order. */
    fun displaysForPasuk(pasukNum: Int): List<PerushNoteDisplay> =
        chapter?.displaysForPasuk(pasukNum, perushim, checkedPerushim.toSet()).orEmpty()

    /** All displays of one pasuk for the focused overlay, independent of checked state. */
    fun allDisplaysForPasuk(pasukNum: Int): List<PerushNoteDisplay> =
        chapter?.displaysForPasuk(pasukNum, perushim, selectedIds = null).orEmpty()
}

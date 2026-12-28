package com.tanah.daily929.dev.masora

import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.reader.perushim.AndroidPerushimEnvironment
import com.tanah.daily929.dev.reader.perushim.InvalidPerushNoteBlobException
import com.tanah.daily929.dev.reader.perushim.Perush
import com.tanah.daily929.dev.reader.perushim.PerushNoteChapter
import com.tanah.daily929.dev.reader.perushim.PerushNoteDisplay
import com.tanah.daily929.dev.reader.perushim.PerushimNotesAvailability

internal sealed interface MasoraCommentaryResult {
    data object Empty : MasoraCommentaryResult
    data object Unavailable : MasoraCommentaryResult
    data class Notes(val displays: List<PerushNoteDisplay>) : MasoraCommentaryResult
}

internal class MasoraCommentary(
    private val availableCatalog: () -> List<Perush>?,
    private val loadChapter: (Int) -> PerushNoteChapter?,
) {
    constructor(environment: AndroidPerushimEnvironment?) : this(
        availableCatalog = {
            environment?.takeIf {
                it.catalogService.initialize() &&
                    it.notesService.refreshAvailability() == PerushimNotesAvailability.AVAILABLE
            }?.catalogService?.allPerushim()
        },
        loadChapter = { environment?.notesService?.loadChapter(it) },
    )

    fun load(row: MasoraPasukRow): MasoraCommentaryResult = try {
        val perushim = availableCatalog()
        if (perushim == null) MasoraCommentaryResult.Unavailable else loadNotes(row, perushim)
    } catch (_: SqliteAccessException) {
        MasoraCommentaryResult.Unavailable
    } catch (_: InvalidPerushNoteBlobException) {
        MasoraCommentaryResult.Unavailable
    }

    private fun loadNotes(row: MasoraPasukRow, perushim: List<Perush>): MasoraCommentaryResult {
        val pasuk = row.pasuk
        val displays = loadChapter(pasuk.perekId)
            ?.displaysForPasuk(pasuk.pasukNum, perushim, selectedIds = null)
            .orEmpty()
            .map { it.copy(noteRecords = it.contentLoader?.invoke() ?: it.noteRecords, contentLoader = null) }
        return if (displays.isEmpty()) MasoraCommentaryResult.Empty else MasoraCommentaryResult.Notes(displays)
    }
}

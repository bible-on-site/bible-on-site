package com.tanah.daily929.dev.masora

import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.perushim.Perush
import com.tanah.daily929.dev.reader.perushim.PerushNoteBlobCodec
import com.tanah.daily929.dev.reader.perushim.PerushNoteChapter
import com.tanah.daily929.dev.reader.perushim.PerushNoteRecord
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

/** Verifies canonical lookup, content ordering, and the Masora commentary result states. */
class MasoraCommentaryTest {
    /** Segment offsets do not change the perek/pasuk lookup or the catalog order of notes. */
    @Test
    fun loadsOnlyCanonicalPasukInCatalogOrder() {
        val commentary = MasoraCommentary({ catalog }) { perek ->
            assertEquals(BOUNDARY_PEREK, perek)
            chapter(
                PerushNoteRecord(1, 1, 0, "other pasuk"),
                PerushNoteRecord(1, BOUNDARY_PASUK, 0, "second source"),
                PerushNoteRecord(2, BOUNDARY_PASUK, 1, "second note"),
                PerushNoteRecord(2, BOUNDARY_PASUK, 0, "first note"),
            )
        }

        val result = commentary.load(boundary) as MasoraCommentaryResult.Notes
        assertEquals(listOf(2, 1), result.displays.map { it.perushId })
        assertEquals(listOf("first note", "second note"), result.displays.first().noteContents)
        assertEquals(listOf("second source"), result.displays.last().noteContents)
    }

    /** A usable pack without notes for the given pasuk is empty, not unavailable. */
    @Test
    fun distinguishesMissingNotesFromMissingPack() {
        assertSame(MasoraCommentaryResult.Empty, MasoraCommentary({ catalog }) { null }.load(boundary))
        val otherPasuk = chapter(PerushNoteRecord(1, 1, 0, "other pasuk"))
        assertSame(MasoraCommentaryResult.Empty, MasoraCommentary({ catalog }) { otherPasuk }.load(boundary))
        val unavailable = MasoraCommentary({ null }) { error("Unavailable pack should not be queried") }
        assertSame(MasoraCommentaryResult.Unavailable, unavailable.load(boundary))
    }

    /** Corrupt notes and failed queries return an unavailable state rather than crashing the reader. */
    @Test
    fun reportsCorruptAndUnreadableNotesAsUnavailable() {
        val corrupt = MasoraCommentary({ catalog }) { PerushNoteChapter(byteArrayOf(1)) }
        val unreadable = MasoraCommentary({ catalog }) { throw SqliteAccessException("fixture", IOException()) }
        assertSame(MasoraCommentaryResult.Unavailable, corrupt.load(boundary))
        assertSame(MasoraCommentaryResult.Unavailable, unreadable.load(boundary))
    }
}

private const val BOUNDARY_PEREK = 35
private const val BOUNDARY_PASUK = 22
private const val BOUNDARY_SEGMENT = 15
private val boundary = MasoraPasukRow(Pasuk(BOUNDARY_PEREK, BOUNDARY_PASUK, "", emptyList(), BOUNDARY_SEGMENT))
private val catalog = listOf(Perush(2, "first", 1), Perush(1, "second", 2))

private fun chapter(vararg notes: PerushNoteRecord): PerushNoteChapter =
    PerushNoteChapter(PerushNoteBlobCodec.encode(notes.toList()))

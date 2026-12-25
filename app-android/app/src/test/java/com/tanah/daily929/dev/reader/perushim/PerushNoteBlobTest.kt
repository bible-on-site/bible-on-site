package com.tanah.daily929.dev.reader.perushim

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** PNB1 codec and compressed chapter behavior. */
class PerushNoteBlobTest {

    /** Encoded records round-trip exactly, including Hebrew HTML and duplicate coordinates. */
    @Test
    fun `encoded records round trip exactly`() {
        val records = listOf(
            PerushNoteRecord(100, 1, 0, "<b>א</b> פירוש"),
            PerushNoteRecord(20, 1, 1, "שני"),
            PerushNoteRecord(100, 2, 0, "פסוק ב"),
        )
        assertEquals(records, PerushNoteBlobCodec.decode(PerushNoteBlobCodec.encode(records)))
    }

    /** Malformed magic and truncated content are rejected before any row can be trusted. */
    @Test
    fun `malformed blobs are rejected`() {
        assertThrows(InvalidPerushNoteBlobException::class.java) {
            PerushNoteBlobCodec.decode(byteArrayOf(1, 2, 3))
        }
        val valid = PerushNoteBlobCodec.encode(listOf(PerushNoteRecord(1, 1, 0, "x")))
        val truncated = valid.copyOf(valid.size - 2)
        assertThrows(InvalidPerushNoteBlobException::class.java) {
            PerushNoteBlobCodec.decode(truncated)
        }
    }

    /** Chapter construction exposes lightweight availability and decodes note-index order lazily. */
    @Test
    fun `chapter indexes availability and aggregates notes in note index order`() {
        val first = "ראשון"
        val blob = PerushNoteBlobCodec.encode(
            listOf(
                PerushNoteRecord(100, 1, 1, "שני"),
                PerushNoteRecord(20, 1, 0, first),
                PerushNoteRecord(100, 1, 0, first),
                PerushNoteRecord(100, 2, 0, "ב"),
            ),
        )
        val chapter = PerushNoteChapter(blob)
        assertEquals(listOf(20, 100), chapter.perushIds)
        assertTrue(chapter.hasNotes(1, 20))
        assertFalse(chapter.hasNotes(2, 20))
        assertEquals(listOf(first, "שני"), chapter.notesFor(1, 100))
    }

    /** Display rows follow catalog order and the focused query ignores checked-state filtering. */
    @Test
    fun `display rows follow catalog order and focused query ignores selection`() {
        val blob = PerushNoteBlobCodec.encode(
            listOf(
                PerushNoteRecord(100, 1, 0, "רשי"),
                PerushNoteRecord(20, 1, 0, "אונקלוס"),
            ),
        )
        val chapter = PerushNoteChapter(blob)
        val perushim = listOf(Perush(20, "אונקלוס", 1), Perush(100, "רש\"י", 2))
        assertEquals(listOf(20, 100), chapter.displaysForPasuk(1, perushim, null).map { it.perushId })
        assertEquals(listOf(100), chapter.displaysForPasuk(1, perushim, setOf(100)).map { it.perushId })
        assertEquals("רשי", chapter.displaysForPasuk(1, perushim, null)[1].contentLoader?.invoke()?.single())
    }

    /** Whole-blob scans are bounded and each pasuk chunk inflates independently. */
    @Test
    fun `chapter bounds whole blob scans and pasuk chunk inflation`() {
        val blob = PerushNoteBlobCodec.encode(
            listOf(
                PerushNoteRecord(100, 1, 0, "א"),
                PerushNoteRecord(100, 2, 0, "ב"),
                PerushNoteRecord(100, 3, 0, "ג"),
            ),
        )
        val chapter = PerushNoteChapter(blob)
        assertEquals(1, chapter.fullScans)
        assertEquals(0, chapter.decodeScans)
        assertEquals(listOf("א"), chapter.notesFor(1, 100))
        assertEquals(2, chapter.fullScans)
        assertEquals(1, chapter.decodeScans)
        assertEquals(listOf("א"), chapter.notesFor(1, 100))
        assertEquals(1, chapter.decodeScans)
        assertEquals(listOf("ב"), chapter.notesFor(2, 100))
        assertEquals(2, chapter.decodeScans)
    }
}

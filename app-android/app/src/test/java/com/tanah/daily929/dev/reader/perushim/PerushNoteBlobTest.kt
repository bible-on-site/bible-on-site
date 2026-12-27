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
        val blob = PerushNoteBlobCodec.encode(
            listOf(
                PerushNoteRecord(100, 1, 1, "שני"),
                PerushNoteRecord(20, 1, 0, FIRST_NOTE),
                PerushNoteRecord(100, 1, 0, FIRST_NOTE),
                PerushNoteRecord(100, 2, 0, "ב"),
            ),
        )
        val chapter = PerushNoteChapter(blob)
        assertEquals(listOf(20, 100), chapter.perushIds)
        assertTrue(chapter.hasNotes(1, 20))
        assertFalse(chapter.hasNotes(2, 20))
        assertEquals(listOf("ראשון", "שני"), chapter.notesFor(1, 100))
    }

    /** Per-pasuk chunks are self-contained and reproduce exactly their own records. */
    @Test
    fun `split pasuk chunks decode independently and exactly`() {
        val records = listOf(
            PerushNoteRecord(100, 1, 0, "א"),
            PerushNoteRecord(20, 1, 1, "ב"),
            PerushNoteRecord(100, 2, 0, "ג"),
        )
        val chunks = PerushNoteBlobCodec.splitByPasuk(PerushNoteBlobCodec.encode(records))
        assertEquals(setOf(1, 2), chunks.keys)
        assertEquals(records.take(2), PerushNoteBlobCodec.decode(requireNotNull(chunks[1])))
        assertEquals(records.drop(2), PerushNoteBlobCodec.decode(requireNotNull(chunks[2])))
    }

    /** Decoded pasuk text is LRU-bounded while whole-blob splitting happens once per chapter. */
    @Test
    fun `chapter decodes pasuk chunks once and evicts least recently used text`() {
        val records = (1..30).map { pasuk -> PerushNoteRecord(100, pasuk, 0, "פירוש $pasuk") }
        val chapter = PerushNoteChapter(PerushNoteBlobCodec.encode(records))

        assertEquals(listOf("פירוש 1"), chapter.notesFor(1, 100))
        assertEquals(1, chapter.decodeScans)
        assertEquals(2, chapter.fullScans)
        chapter.notesFor(1, 100)
        assertEquals(1, chapter.decodeScans)

        for (pasuk in 2..25) {
            chapter.notesFor(pasuk, 100)
        }
        assertEquals(25, chapter.decodeScans)
        assertEquals(2, chapter.fullScans)

        // The 24-pasuk cache held 2..25 before pasuk 1 returned; inserting 1
        // evicts 2, so both boundary rows prove LRU behavior through new chunk inflations.
        chapter.notesFor(1, 100)
        assertEquals(26, chapter.decodeScans)
        chapter.notesFor(2, 100)
        assertEquals(27, chapter.decodeScans)
        assertEquals(2, chapter.fullScans)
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
        assertEquals("רשי", chapter.displaysForPasuk(1, perushim, null)[1].contentLoader?.invoke()?.single()?.content)
    }

    /** Sparse canonical note indexes survive lazy decoding; they are storage identity, not list positions. */
    @Test
    fun `sparse note indexes survive beside their contents`() {
        val chapter = PerushNoteChapter(
            PerushNoteBlobCodec.encode(
                listOf(
                    PerushNoteRecord(100, 1, 5, "חמישי"),
                    PerushNoteRecord(100, 1, 42, "ארבעים ושניים"),
                ),
            ),
        )

        assertEquals(listOf(5, 42), chapter.noteRecordsFor(1, 100).map { it.noteIdx })
        assertEquals(listOf("חמישי", "ארבעים ושניים"), chapter.notesFor(1, 100))
    }

    private companion object {
        private const val FIRST_NOTE = "ראשון"
    }
}

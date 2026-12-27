package com.tanah.daily929.dev.reader.ui.perushim

import androidx.compose.runtime.saveable.SaverScope
import com.tanah.daily929.dev.reader.perushim.Perush
import com.tanah.daily929.dev.reader.perushim.PerushNoteBlobCodec
import com.tanah.daily929.dev.reader.perushim.PerushNoteChapter
import com.tanah.daily929.dev.reader.perushim.PerushNoteRecord
import com.tanah.daily929.dev.reader.perushim.PerushimReaderSnapshot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** Docked companion lane content selection and reading-position retention. */
class PerushimCompanionModelTest {

    private companion object {
        const val BLOCK = "1:100:1.0"
    }

    private val snapshot = PerushimReaderSnapshot(
        perushim = listOf(Perush(20, "אונקלוס", 1), Perush(100, "רש\"י", 2)),
        checkedPerushim = listOf(100, 20),
        chapter = PerushNoteChapter(
            PerushNoteBlobCodec.encode(
                listOf(
                    PerushNoteRecord(100, 1, 0, "א"),
                    PerushNoteRecord(20, 1, 0, "ב"),
                    PerushNoteRecord(100, 176, 0, "ג"),
                ),
            ),
        ),
        chapterLoadSettled = true,
    )

    /** Rows cover the longest perek in pasuk then catalog order and mark each pasuk's first block. */
    @Test
    fun `rows follow pasuk then catalog order`() {
        val rows = companionRows(snapshot)

        assertEquals(listOf(1 to 20, 1 to 100, 176 to 100), rows.map { it.pasukNum to it.display.perushId })
        assertEquals(listOf(true, false, true), rows.map { it.startsPasuk })
    }

    /** Only checked commentary is read in the lane. */
    @Test
    fun `unchecked commentary is omitted`() {
        assertTrue(companionRows(snapshot.copy(checkedPerushim = emptyList())).isEmpty())
    }

    /** Loading wins over choice; the selector covers explicit choice and nothing to read. */
    @Test
    fun `lane view follows load state choice and rows`() {
        val loading = snapshot.copy(chapterLoadSettled = false)

        assertEquals(PerushimCompanionView.LOADING, companionView(loading, choosing = true, hasRows = false))
        assertEquals(PerushimCompanionView.SELECTOR, companionView(snapshot, choosing = true, hasRows = true))
        assertEquals(PerushimCompanionView.SELECTOR, companionView(snapshot, choosing = false, hasRows = false))
        assertEquals(PerushimCompanionView.READING, companionView(snapshot, choosing = false, hasRows = true))
    }

    /** The same perek keeps its list; a completed turn starts the new perek at its top. */
    @Test
    fun `reading position is scoped to the perek`() {
        val memory = PerushimCompanionMemory(perekId = 3, firstRow = 7)
        val kept = memory.readingListFor(3)

        assertEquals(7, kept.firstVisibleItemIndex)
        assertSame(kept, memory.readingListFor(3))
        val turned = memory.readingListFor(4)
        assertNotSame(kept, turned)
        assertEquals(0, turned.firstVisibleItemIndex)
    }

    /** Placeholder heights belong to the perek they were measured in. */
    @Test
    fun `block heights are dropped with the perek`() {
        val memory = PerushimCompanionMemory(perekId = 3)
        memory.blockHeights[BLOCK] = 420

        memory.readingListFor(3)
        assertEquals(mapOf(BLOCK to 420), memory.blockHeights)
        memory.readingListFor(4)
        assertTrue(memory.blockHeights.isEmpty())
    }

    /** Recreation restores the perek, the selector choice and the scroll position. */
    @Test
    fun `memory survives save and restore`() {
        val memory = PerushimCompanionMemory(perekId = 3, choosing = true, firstRow = 7, firstRowOffset = 90)
        memory.blockHeights[BLOCK] = 420
        val scope = SaverScope { true }
        val saved = with(PerushimCompanionMemory.Saver) { scope.save(memory) }

        val restored = requireNotNull(PerushimCompanionMemory.Saver.restore(requireNotNull(saved)))

        assertEquals(3, restored.perekId)
        assertTrue(restored.choosing)
        assertEquals(7, restored.readingListFor(3).firstVisibleItemIndex)
        assertEquals(90, restored.readingListFor(3).firstVisibleItemScrollOffset)
        assertEquals(mapOf(BLOCK to 420), restored.blockHeights)
    }
}

package com.tanah.daily929.dev.shell.search

import com.tanah.daily929.dev.reader.perushim.PerushNoteRecord
import com.tanah.daily929.dev.reader.perushim.PerushimNotesAvailability
import kotlin.coroutines.EmptyCoroutineContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

internal class NoteBodyCacheTest {
    @Test
    fun `retains frequently read notes within the entry limit and invalidates on generation changes`() {
        val cache = NoteBodyCache()
        val fixture = Notes({ "perush $it" })
        for (index in 0..255) fixture.read(cache, index)
        fixture.read(cache, 0)
        fixture.read(cache, 256)
        fixture.read(cache, 0)
        assertEquals(257, fixture.reads)
        fixture.read(cache, 1)
        fixture.read(cache, 0, "next generation")
        assertEquals(259, fixture.reads)
    }

    @Test
    fun `evicts notes by bytes and ignores missing blob identities`() {
        val cache = NoteBodyCache()
        val body = "א".repeat(1024 * 1024 * 3)
        val fixture = Notes({ body }, missing = 3)
        fixture.read(cache, 0)
        fixture.read(cache, 1)
        fixture.read(cache, 1)
        fixture.read(cache, 0)
        assertEquals(3, fixture.reads)
        assertTrue(fixture.read(cache, 3).isEmpty())
    }

    private class Notes(body: (Int) -> String, private val missing: Int = -1) {
        var reads = 0
            private set
        private val notes = CommentarySearchSource(
            { PerushimNotesAvailability.AVAILABLE }, { "generation" }, { null }, { emptyList() },
            { perek, visit ->
                reads++
                if (perek != missing) visit(PerushNoteRecord(1, 1, 0, body(perek)))
            },
            { it },
        )

        fun read(cache: NoteBodyCache, index: Int, generation: String = "generation"): Map<Long, String> {
            val row = FtsHit(index.toLong(), index, 1, 1, 0, null)
            return cache.resolve(generation, listOf(row), notes, EmptyCoroutineContext)
        }
    }
}

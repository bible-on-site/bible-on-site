package com.tanah.daily929.dev.shell

import com.tanah.daily929.dev.shell.parasha.TiqqunWordBatching
import com.tanah.daily929.dev.shell.parasha.groupTiqqunWords
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Groups of scroll words drawn as one shaped text run. */
class TiqqunWordGroupingTest {
    /** Ordinary adjacent words share one shaped run, while special ink and unit changes split it. */
    @Test
    fun ordinaryWordsShareOneTextRun() {
        val groups = groupTiqqunWords(
            listOf(
                TiqqunWordBatching(inUnit = true, mergeable = true),
                TiqqunWordBatching(inUnit = true, mergeable = true),
                TiqqunWordBatching(inUnit = true, mergeable = false),
                TiqqunWordBatching(inUnit = false, mergeable = true),
                TiqqunWordBatching(inUnit = false, mergeable = true),
            ),
            widenedSpaces = false,
        )

        assertEquals(3, groups.size)
        assertEquals(0, groups[0].start)
        assertEquals(2, groups[0].end)
        assertEquals(2, groups[1].start)
        assertEquals(3, groups[1].end)
        assertEquals(3, groups[2].start)
        assertEquals(5, groups[2].end)
    }

    /** Spaces widened by justification stay positional, so their words are not joined. */
    @Test
    fun widenedWordSpacesKeepSingleTextRuns() {
        val groups = groupTiqqunWords(
            List(3) { TiqqunWordBatching(inUnit = true, mergeable = true) },
            widenedSpaces = true,
        )

        assertEquals(3, groups.size)
        assertTrue(groups.all { it.end - it.start == 1 })
    }
}

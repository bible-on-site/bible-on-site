package com.tanah.daily929.dev.reader.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Article state written by one activity and read by its replacement. */
class ArticleContentStateTest {
    /** The same perek gets its saved values back. */
    @Test
    fun `article state of the shown perek survives recreation`() {
        val previous = ArticleContentState()
        previous.open(PEREK).registerProvider(KEY) { listOf(3, 40) }

        val restored = ArticleContentState().apply { restore(previous.save()) }

        assertEquals(listOf(3, 40), restored.open(PEREK).consumeRestored(KEY))
    }

    /** A different perek starts fresh. */
    @Test
    fun `article state is not carried to another perek`() {
        val previous = ArticleContentState()
        previous.open(PEREK).registerProvider(KEY) { 3 }

        val restored = ArticleContentState().apply { restore(previous.save()) }

        assertNull(restored.open(PEREK + 1).consumeRestored(KEY))
    }

    private companion object {
        const val PEREK = 5
        const val KEY = "scroll"
    }
}

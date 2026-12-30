package com.tanah.daily929.dev.articles.ui

import org.junit.Assert.assertEquals
import org.junit.Test

/** Authors grid column policy for phone and larger window sizes. */
class AuthorsGridTest {
    /** Two portrait cards fit at the normal-width threshold and on larger windows. */
    @Test
    fun usesTwoColumnsAtRegularWidth() {
        assertEquals(2, authorGridColumns(360f, 1f))
        assertEquals(2, authorGridColumns(760f, 1f))
    }

    /** A narrow window or enlarged type gets a full-width card. */
    @Test
    fun stacksForNarrowWidthOrEnlargedFonts() {
        assertEquals(1, authorGridColumns(359f, 1f))
        assertEquals(1, authorGridColumns(760f, 1.15f))
        assertEquals(1, authorGridColumns(0f, 1f))
    }
}

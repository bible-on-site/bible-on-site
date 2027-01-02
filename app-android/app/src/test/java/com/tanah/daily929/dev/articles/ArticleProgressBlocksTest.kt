package com.tanah.daily929.dev.articles

import org.junit.Assert.assertEquals
import org.junit.Test

/** Covers mapping rendered line and paragraph boundaries to reading progress offsets. */
class ArticleProgressBlocksTest {
    /** Single newlines from HTML breaks and blank paragraph separators retain distinct blocks. */
    @Test
    fun `single and double breaks preserve all readable blocks`() {
        val rendered = listOf("א ב", "ג דה", "", "וז", "").joinToString("\n")
        assertEquals(listOf(3, 8, 12), readableBlockEnds(rendered))
    }

    /** Whitespace and punctuation-only blocks do not consume progress units. */
    @Test
    fun `empty or punctuation lines do not become units`() {
        assertEquals(emptyList<Int>(), readableBlockEnds(""))
        val rendered = listOf("—", "  אב  ", "", "גד", "").joinToString("\n")
        assertEquals(listOf(6, 12), readableBlockEnds(rendered))
    }

    /** Split fragments keep their independent trailing blocks instead of merging across media. */
    @Test
    fun `segmented counting preserves trailing partial blocks at fragment boundaries`() {
        assertEquals(listOf(2, 4), segmentedReadableBlockEnds(listOf("אב", "גד")))
    }
}

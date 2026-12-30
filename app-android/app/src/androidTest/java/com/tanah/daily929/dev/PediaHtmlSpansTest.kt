package com.tanah.daily929.dev

import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.em
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.tanah.daily929.dev.tanahpedia.pediaHtmlText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Checks the Android HTML span bridge with real platform spans. */
@RunWith(AndroidJUnit4::class)
class PediaHtmlSpansTest {
    /** Every heading level contributes bold and size spans over its own text only. */
    @Test
    fun preservesAllHeadingLevels() {
        val sizes = (1..6).map { level ->
            val parsed = pediaHtmlText("<h$level>כותרת</h$level><p>תוכן</p>", TextLinkStyles()) {}
            assertTrue(parsed.text.contains("כותרת\nתוכן"))
            val headingSpans = parsed.spanStyles.filter { it.start == 0 && it.end == "כותרת".length }
            assertTrue(headingSpans.any { it.item.fontWeight == FontWeight.Bold })
            headingSpans.single { it.item.fontSize.isEm }.item.fontSize
        }
        assertTrue(sizes.zipWithNext().all { (first, second) -> first.value > second.value })
        assertEquals(1.em, sizes.last())
    }

    /** Underline is preserved without extending it to neighboring text or dropping links. */
    @Test
    fun preservesUnderlineAlongsideLinks() {
        val parsed = pediaHtmlText(
            """<p><u>קו</u> <a href="https://example.com">קישור</a></p>""",
            TextLinkStyles(),
        ) {}
        val underline = parsed.spanStyles.single { it.item.textDecoration == TextDecoration.Underline }
        assertEquals("קו", parsed.text.substring(underline.start, underline.end))
        val link = parsed.getLinkAnnotations(0, parsed.length).single()
        assertEquals("קישור", parsed.text.substring(link.start, link.end))
    }

    /** Empty HTML produces no visible text or styles. */
    @Test
    fun leavesEmptyHtmlEmpty() {
        val parsed = pediaHtmlText("", TextLinkStyles()) {}
        assertEquals("", parsed.text)
        assertTrue(parsed.spanStyles.isEmpty())
    }
}

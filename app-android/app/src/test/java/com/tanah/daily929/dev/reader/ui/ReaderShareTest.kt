package com.tanah.daily929.dev.reader.ui

import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.model.ShareCopyComposition
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.TaamimMode
import org.junit.Assert.assertEquals
import org.junit.Test

/** Plain-text payloads passed from the reader to the Android share sheet. */
class ReaderShareTest {
    private val inputs = PasukDisplayInputs(DivineNameMaskingOptions.DISABLED, null, TaamimMode.MESHULAV)
    private val url = ShareCopyComposition.forPerek(1)

    /** Input order does not affect the canonical order or whole-perek link. */
    @Test
    fun `chapter share includes every pasuk in order and one unanchored URL`() {
        val pesukim = listOf(pasuk(2, "שני"), pasuk(1, "ראשון"))
        val expected = """
            בראשית א

            א. ראשון
            ב. שני
            $url
        """.trimIndent()
        assertEquals(expected, readerShareText("בראשית א", pesukim, inputs, url))
    }

    /** An unloaded or empty text body never opens a URL-only share. */
    @Test
    fun `an empty chapter does not share a bare URL`() {
        assertEquals("", readerShareText("בראשית א", emptyList(), inputs, url))
    }

    private fun pasuk(number: Int, text: String) =
        Pasuk(1, number, text, listOf(PasukSegment(PasukSegment.Type.KTIV, text, 1)))
}

package com.tanah.daily929.dev.reader.ui

import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.model.ShareCopyComposition
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.TaamimMode
import org.junit.Assert.assertEquals
import org.junit.Test

/** Plain-text payloads passed from the reader to the Android share sheet and clipboard. */
class ReaderShareTest {
    private val inputs = PasukDisplayInputs(DivineNameMaskingOptions.DISABLED, null, TaamimMode.MESHULAV)
    private val source = "בראשית א"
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
        assertEquals(expected, readerShareText(source, pesukim, inputs, url))
    }

    /** An unloaded or empty text body never opens a URL-only share. */
    @Test
    fun `an empty chapter does not share a bare URL`() {
        assertEquals("", readerShareText(source, emptyList(), inputs, url))
    }

    /** The clipboard carries the plain text format; only shares append a URL. */
    @Test
    fun `copied text carries no URL`() {
        val expected = """
            בראשית א

            ב. שני
        """.trimIndent()
        assertEquals(expected, readerCopyText(source, listOf(pasuk(2, "שני")), inputs))
    }

    /** A partial selection lands on its lowest pasuk, whatever order it was selected in. */
    @Test
    fun `a partial selection anchors at its first pasuk in ascending order`() {
        assertEquals("$url#pasuk-2", ShareCopyComposition.forPerekSelection(1, listOf(4, 2, 3), 31))
    }

    /** Covering every pasuk is the whole-perek share. */
    @Test
    fun `selecting every pasuk drops the anchor`() {
        assertEquals(url, ShareCopyComposition.forPerekSelection(1, listOf(2, 1), 2))
    }

    private fun pasuk(number: Int, text: String) =
        Pasuk(1, number, text, listOf(PasukSegment(PasukSegment.Type.KTIV, text, 1)))
}

package com.tanah.daily929.dev.reader.text

import com.tanah.daily929.dev.reader.text.MaskingTestSupport.assertMasked
import com.tanah.daily929.dev.reader.text.MaskingTestSupport.assertUnchanged
import com.tanah.daily929.dev.reader.text.MaskingTestSupport.enabled
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * יהוה masking parity with the website's divine-name transform. The pointed
 * canonical form input is shared by several cases.
 */
class MaskingYhwhTest {

    /** Masking disabled returns every name form unchanged. */
    @Test
    fun `returns every name form unchanged when disabled`() {
        for (value in listOf(POINTED_YHWH, POINTED_ELOHIM, POINTED_EL, POINTED_SHADDAI)) {
            assertUnchanged(value, DivineNameMaskingOptions.DISABLED)
        }
    }

    /** יהוה masks as ה' under the default, with clitic prefixes preserved. */
    @Test
    fun `masks yhwh as heh`() {
        val cases = listOf(
            POINTED_YHWH to "ה֑'",
            "יהוה" to "ה'",
            "בַּֽיהוָ֔ה" to "בַּֽה֔'",
            "וַֽיהוָ֖ה" to "וַֽה֖'",
            "לַ֭יהוָה" to "לַ֭ה'",
            "וּבַֽיהוָ֔ה" to "וּבַֽה֔'",
        )
        for ((value, expected) in cases) {
            assertMasked(expected, value, enabled())
        }
    }

    /** יהוה masks as ד' when chosen. */
    @Test
    fun `masks yhwh as dalet when chosen`() {
        assertMasked("ד֑'", POINTED_YHWH, enabled(yhwh = NameReplacement(DivineNameMaskOption.DALET)))
    }

    /** יהוה custom replacement keeps the clitic prefix. */
    @Test
    fun `masks yhwh with the custom text when chosen`() {
        assertMasked(
            "וַֽהשם֖", "וַֽיהוָ֖ה",
            enabled(yhwh = NameReplacement(DivineNameMaskOption.CUSTOM, "השם")),
        )
    }

    /** A blank custom text is no replacement at all — the canonical form stays. */
    @Test
    fun `keeps yhwh untouched when custom text is blank`() {
        assertMasked(
            POINTED_YHWH, POINTED_YHWH,
            enabled(yhwh = NameReplacement(DivineNameMaskOption.CUSTOM, "  ")),
        )
    }

    /** Trailing paseq and maqaf re-append untouched after a match. */
    @Test
    fun `reappends trailing paseq and maqaf`() {
        val options = enabled()
        assertMasked("ה֣' ׀", "יְהוָ֣ה ׀", options)
        assertMasked("ה'־", "יְהוָה־", options)
    }

    /** יהוה-lookalike names never mask. */
    @Test
    fun `leaves other yhwh-like words alone`() {
        for (value in listOf("יְהוֹשֻׁ֑עַ", "יְהוֹרָ֥ם")) {
            assertUnchanged(value, enabled())
        }
    }

    /** Kept letters carry their own combining marks; whole-stem replacements carry only taamim. */
    @Test
    fun `keeps combining marks attached to their letters`() {
        val options = enabled()
        val cases = listOf(
            "יְהוָ֣ה ׀" to "ה֣' ׀",
            "מֵהָאֱלֹהִים֙" to "מֵהָאֱ-לֹהִים֙",
            "וְהָאֵ֤ל" to "וְהָאֵ֤-ל",
            "לְשַׁדַּ֥י" to "לְשַׁדַּ֥-י",
        )
        for ((value, expected) in cases) {
            assertMasked(expected, value, options)
        }
    }

    /** Distinct taamim move once each onto replacements, while replacements without Hebrew letters stay as they are. */
    @Test
    fun `applies taam-only chanting to whole-stem replacements`() {
        val options = enabled()
        assertMasked("ה֨֙'", "יְהוָ֨ה֙", options)
        assertMasked("ה֙'", "יְהוָ֙ה֙", options)
        assertMasked(
            "***", POINTED_YHWH,
            enabled(yhwh = NameReplacement(DivineNameMaskOption.CUSTOM, "***")),
        )
    }

    /** MaskText splits on spaces and maqaf, masking divine-name words inside compounds. */
    @Test
    fun `mask text handles multi-word strings and maqaf compounds`() {
        val options = enabled()
        assertEquals(
            MaskingTestSupport.nfc("ה֑' בָּרָ֣א אֱ-לֹהִ֑ים"),
            MaskingTestSupport.nfc(DivineNameMasking.maskText("$POINTED_YHWH בָּרָ֣א $POINTED_ELOHIM", options)),
        )
        assertEquals(
            MaskingTestSupport.nfc("ה'־אֱ-לֹהֵינוּ֙"),
            MaskingTestSupport.nfc(DivineNameMasking.maskText("יְהוָה־אֱלֹהֵינוּ֙", options)),
        )
        assertEquals(
            MaskingTestSupport.nfc("בְּרֵאשִׁ֖ית־בָּרָ֣א"),
            MaskingTestSupport.nfc(DivineNameMasking.maskText("בְּרֵאשִׁ֖ית־בָּרָ֣א", options)),
        )
    }
}

internal const val POINTED_YHWH = "יְהוָ֑ה"
internal const val POINTED_ELOHIM = "אֱלֹהִ֑ים"
internal const val POINTED_EL = "אֵ֑ל"
internal const val POINTED_SHADDAI = "שַׁדַּ֥י"

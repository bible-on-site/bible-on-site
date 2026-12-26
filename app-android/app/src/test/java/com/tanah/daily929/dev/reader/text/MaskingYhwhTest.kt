package com.tanah.daily929.dev.reader.text

import com.tanah.daily929.dev.reader.text.MaskingTestSupport.assertMasked
import com.tanah.daily929.dev.reader.text.MaskingTestSupport.assertUnchanged
import com.tanah.daily929.dev.reader.text.MaskingTestSupport.enabled
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * יהוה masking parity — ported case-for-case from the reference
 * `DivineNameMaskingTests`. The pointed canonical form input shared by
 * several cases.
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
            POINTED_YHWH to "ה'",
            "יהוה" to "ה'",
            "בַּֽיהוָ֔ה" to "בה'",
            "וַֽיהוָ֖ה" to "וה'",
            "לַ֭יהוָה" to "לה'",
            "וּבַֽיהוָ֔ה" to "ובה'",
        )
        for ((value, expected) in cases) {
            assertMasked(expected, value, enabled())
        }
    }

    /** יהוה masks as ד' when chosen. */
    @Test
    fun `masks yhwh as dalet when chosen`() {
        assertMasked("ד'", POINTED_YHWH, enabled(yhwh = NameReplacement(DivineNameMaskOption.DALET)))
    }

    /** יהוה custom replacement keeps the clitic prefix. */
    @Test
    fun `masks yhwh with the custom text when chosen`() {
        assertMasked(
            "והשם", "וַֽיהוָ֖ה",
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
        assertMasked("ה' ׀", "יְהוָ֣ה ׀", options)
        assertMasked("ה'־", "יְהוָה־", options)
    }

    /** יהוה-lookalike names never mask. */
    @Test
    fun `leaves other yhwh-like words alone`() {
        for (value in listOf("יְהוֹשֻׁ֑עַ", "יְהוֹרָ֥ם")) {
            assertUnchanged(value, enabled())
        }
    }

    /** Masked output never carries orphaned combining marks. */
    @Test
    fun `never leaves orphaned combining marks`() {
        val options = enabled()
        for (value in listOf("יְהוָ֣ה ׀", "מֵהָאֱלֹהִים֙", "וְהָאֵ֤ל", "לְשַׁדַּ֥י")) {
            val masked = DivineNameMasking.maskValue(value, options)
            val decomposed = java.text.Normalizer.normalize(masked, java.text.Normalizer.Form.NFD)
            org.junit.Assert.assertFalse(
                "masked form of '$value' carries marks: $masked",
                decomposed.any {
                    val type = Character.getType(it).toByte()
                    type == Character.NON_SPACING_MARK || type == Character.COMBINING_SPACING_MARK
                },
            )
        }
    }

    /** MaskText splits on spaces and maqaf, masking divine-name words inside compounds. */
    @Test
    fun `mask text handles multi-word strings and maqaf compounds`() {
        val options = enabled()
        assertEquals(
            MaskingTestSupport.nfc("ה' בָּרָ֣א א-להים"),
            MaskingTestSupport.nfc(DivineNameMasking.maskText("$POINTED_YHWH בָּרָ֣א $POINTED_ELOHIM", options)),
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

package com.tanah.daily929.dev.reader.text

import com.tanah.daily929.dev.reader.text.MaskingTestSupport.assertMasked
import com.tanah.daily929.dev.reader.text.MaskingTestSupport.assertUnchanged
import com.tanah.daily929.dev.reader.text.MaskingTestSupport.enabled
import org.junit.Test

/** שדי masking parity — the sin-dot/dagesh gates — plus pass-through edges. */
class MaskingShaddaiTest {

    /** שדי hyphenates when pointed with dagesh or unpointed. */
    @Test
    fun `masks shaddai with a hyphen`() {
        val cases = listOf(
            POINTED_SHADDAI to "שַׁדַּ֥-י",
            "וְשַׁדַּ֖י" to "וְשַׁדַּ֖-י",
            "שדי" to "שד-י",
        )
        for ((value, expected) in cases) {
            assertMasked(expected, value, enabled())
        }
    }

    /** שדי with a sin dot or a pointed dalet-less form never masks. */
    @Test
    fun `leaves sin field forms alone`() {
        for (value in listOf("שְׂדֵ֖י", "שָׂדַ֖י", "בִּשְׂדֵ֖י", "שָׁדַ֖י")) {
            assertUnchanged(value, enabled())
        }
    }

    /** שדי custom replacement keeps the clitic prefix. */
    @Test
    fun `masks shaddai with custom text when chosen`() {
        assertMasked(
            "לְאל שדי֥", "לְשַׁדַּ֥י",
            enabled(shaddai = NameReplacement(DivineNameMaskOption.CUSTOM, "אל שדי")),
        )
    }

    /** שדי as-is leaves the canonical form. */
    @Test
    fun `keeps shaddai as is when chosen`() {
        assertUnchanged(POINTED_SHADDAI, enabled(shaddai = NameReplacement(DivineNameMaskOption.AS_IS)))
    }

    /** Blank custom texts are never a replacement. */
    @Test
    fun `keeps shaddai untouched when the custom text is blank`() {
        assertUnchanged(
            POINTED_SHADDAI,
            enabled(shaddai = NameReplacement(DivineNameMaskOption.CUSTOM, " ")),
        )
    }

    /** Punctuation-only values never mask. */
    @Test
    fun `leaves punctuation-only values alone`() {
        for (value in listOf("־", "׀", "׃")) {
            assertUnchanged(value, enabled())
        }
    }

    /** Parsha markers and non-Hebrew text pass through untouched. */
    @Test
    fun `does not touch parsha markers or non-hebrew text`() {
        for (value in listOf("פ", "ס", "׀", "12:34", "")) {
            assertUnchanged(value, enabled())
        }
    }

    /** Words whose body contains non-Hebrew non-mark characters never mask. */
    @Test
    fun `leaves words with non-hebrew body characters alone`() {
        for (value in listOf("אcב", "א1ב")) {
            assertUnchanged(value, enabled())
        }
    }
}

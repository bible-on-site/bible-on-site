package com.tanah.daily929.dev.reader.text

import com.tanah.daily929.dev.reader.text.MaskingTestSupport.assertMasked
import com.tanah.daily929.dev.reader.text.MaskingTestSupport.assertUnchanged
import com.tanah.daily929.dev.reader.text.MaskingTestSupport.enabled
import org.junit.Assert.assertEquals
import org.junit.Test

/** אל masking parity — the tzeire/unpointed gate and the restricted clitic inventory. */
class MaskingElTest {

    /** אל hyphenates with its restricted clitic inventory. */
    @Test
    fun `masks el with a hyphen`() {
        val cases = listOf(
            POINTED_EL to "אֵ֑-ל",
            "לְאֵ֖ל" to "לְאֵ֖-ל",
            "מֵאֵ֣ל" to "מֵאֵ֣-ל",
            "הָאֵ֤ל" to "הָאֵ֤-ל",
            "וְהָאֵל֙" to "וְהָאֵ-ל֙",
            "בְּאֵ֣ל" to "בְּאֵ֣-ל",
            "אֵל־" to "אֵ-ל־",
        )
        for ((value, expected) in cases) {
            assertMasked(expected, value, enabled())
        }
    }

    /** Unpointed אל masks — the documented ambiguity the policy accepts. */
    @Test
    fun `masks unpointed el documented ambiguity`() {
        assertMasked("א-ל", "אל", enabled())
    }

    /** Presentation-form letters decompose before matching. */
    @Test
    fun `masks el written with presentation form letters`() {
        // U+FB31 is בּ (BET WITH DAGESH) — decomposes under NFD, so the word
        // parses as prefix ב + אל just like the pointed form.
        assertMasked("בּא-ל", "בּאל", enabled())
    }

    /** A word longer than any name form never masks. */
    @Test
    fun `leaves a word longer than any name form alone`() {
        assertUnchanged("אָבָגָדָהָוָזָחָטָיָכָ", enabled())
    }

    /** Pointed non-name words whose letters end in אל never mask. */
    @Test
    fun `leaves pointed non-name words alone`() {
        val cases = listOf(
            "אֶ֖ל", "אַ֣ל", "אֲלֵהֶ֗ם", "וְאֶל־", "הֹאֶ֖ל", "שְׁאֵ֔ל",
            "שְׁמוּאֵ֑ל", "דָּנִיֵּ֔אל", "יִשְׂרָאֵֽל", "יִשָּׂאֵ֥ל", "דָּנָאֵ֖ל",
        )
        for (value in cases) {
            assertUnchanged(value, enabled())
        }
    }

    /** אל as-is leaves the canonical form. */
    @Test
    fun `leaves el as is when chosen`() {
        assertUnchanged(POINTED_EL, enabled(el = NameReplacement(DivineNameMaskOption.AS_IS)))
    }

    /** A non-niqqud-only mark still counts as unpointed for the אל gate. */
    @Test
    fun `masks el when its only mark is not niqqud`() {
        // רפה (U+05BF) is not a vowel point — like unpointed אל it still reads as the name.
        assertMasked("אֿ-ל", "אֿל", enabled())
    }

    /** אל whose aleph carries qamats qatan is not the name. */
    @Test
    fun `leaves el whose aleph carries qamats qatan alone`() {
        assertUnchanged("אׇל", enabled())
    }

    /** MarksAt of a missing letter index is empty; words starting with a mark never mask. */
    @Test
    fun `marks-at edge cases hold`() {
        assertEquals("", DivineNameMasking.marksAt("אבג", 7))
        assertUnchanged("ְאל", enabled())
    }
}

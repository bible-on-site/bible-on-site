package com.tanah.daily929.dev.reader.text

import com.tanah.daily929.dev.reader.text.MaskingTestSupport.assertMasked
import com.tanah.daily929.dev.reader.text.MaskingTestSupport.assertUnchanged
import com.tanah.daily929.dev.reader.text.MaskingTestSupport.enabled
import org.junit.Test

/** אלהים-family masking parity with the website's divine-name transform. */
class MaskingElohimTest {

    /** The אלהים family hyphenates with prefixes, stems, suffixes and tails. */
    @Test
    fun `masks the elohim family with a hyphen`() {
        // The bundled niqqud edition writes a zero-width joiner inside some meteg clusters.
        val cases = listOf(
            POINTED_ELOHIM to "אֱ-לֹהִ֑ים",
            "אֱ\u200Dֽלֹהִ֗ים" to "אֱ\u200Dֽ-לֹהִ֗ים",
            "אֱלֹהֵ֗ינוּ" to "אֱ-לֹהֵ֗ינוּ",
            "אֱלֹהֶֽיךָ" to "אֱ-לֹהֶֽיךָ",
            "אֱלֹהַ֔י" to "אֱ-לֹהַ֔י",
            "וְאֱלֹהִ֖ים" to "וְאֱ-לֹהִ֖ים",
            "לֵֽאלֹהִ֑ים" to "לֵֽא-לֹהִ֑ים",
            "מֵהָאֱלֹהִים֙" to "מֵהָאֱ-לֹהִים֙",
            "אֱלָהָ֔א" to "אֱ-לָהָ֔א",
            "אֱלָהֲה֔וֹן" to "אֱ-לָהֲה֔וֹן",
            "אֱלָהֲךְ֙" to "אֱ-לָהֲךְ֙",
            "אֱלֹהִים־" to "אֱ-לֹהִים־",
        )
        for ((value, expected) in cases) {
            assertMasked(expected, value, enabled())
        }
    }

    /** The אלקים replacement hides ה→ק inside the stem, final ה restored. */
    @Test
    fun `masks the elohim family as elokim`() {
        val cases = listOf(
            POINTED_ELOHIM to "אֱלֹקִ֑ים",
            "אֱלֹהֵ֗ינוּ" to "אֱלֹקֵ֗ינוּ",
            "אֱלֹהַ֔י" to "אֱלֹקַ֔י",
            "אֱלוֹהַ֥" to "אֱלוֹקַ֥ה",
            "אֱלֹהֵיהֶ֑ם" to "אֱלֹקֵיהֶ֑ם",
            "בֵּאלֹהִ֖ים" to "בֵּאלֹקִ֖ים",
        )
        for ((value, expected) in cases) {
            assertMasked(expected, value, enabled(elohim = NameReplacement(DivineNameMaskOption.ELOKIM)))
        }
    }

    /** A stem-final ה returns after the ק with its mappiq while the ק takes the vowel. */
    @Test
    fun `gives the restored heh its mappiq and the kof the vowel`() {
        assertMasked(
            "אֱל֥וֹקַהּ", "אֱל֥וֹהַּ",
            enabled(elohim = NameReplacement(DivineNameMaskOption.ELOKIM)),
        )
    }

    /** אלהים as-is leaves the canonical form. */
    @Test
    fun `keeps elohim as is when chosen`() {
        assertUnchanged(POINTED_ELOHIM, enabled(elohim = NameReplacement(DivineNameMaskOption.AS_IS)))
    }

    /** Custom אלהים replacement substitutes the stem, keeping prefix and suffix. */
    @Test
    fun `applies elohim custom text to the stem keeping prefix and suffix`() {
        assertMasked(
            "וְאלופונוּ֙", "וְאֱלֹהֵינוּ֙",
            enabled(elohim = NameReplacement(DivineNameMaskOption.CUSTOM, "אלופו")),
        )
    }

    /** אל-lookalikes never mask. */
    @Test
    fun `leaves ele lookalikes alone`() {
        for (value in listOf("אֵ֣לֶּה", "אֲלֵהֶ֗ם", "אֲלֵהֶ֜ן", "אֵ֥לּוּ")) {
            assertUnchanged(value, enabled())
        }
    }

    /** Blank custom texts are never a replacement. */
    @Test
    fun `keeps elohim untouched when the custom text is blank`() {
        assertUnchanged(
            POINTED_ELOHIM,
            enabled(elohim = NameReplacement(DivineNameMaskOption.CUSTOM, "  ")),
        )
    }
}

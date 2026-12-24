package com.tanah.daily929.dev.reader.text

import com.tanah.daily929.dev.reader.text.MaskingTestSupport.assertMasked
import com.tanah.daily929.dev.reader.text.MaskingTestSupport.assertUnchanged
import com.tanah.daily929.dev.reader.text.MaskingTestSupport.enabled
import org.junit.Test

/** אלהים-family masking parity — ported case-for-case from the reference `DivineNameMaskingTests`. */
class MaskingElohimTest {

    /** The אלהים family hyphenates with prefixes, stems, suffixes and tails. */
    @Test
    fun `masks the elohim family with a hyphen`() {
        val cases = listOf(
            POINTED_ELOHIM to "א-להים",
            "אֱלֹהֵ֗ינוּ" to "א-להינו",
            "אֱלֹהֶֽיךָ" to "א-להיך",
            "אֱלֹהַ֔י" to "א-להי",
            "וְאֱלֹהִ֖ים" to "וא-להים",
            "לֵֽאלֹהִ֑ים" to "לא-להים",
            "מֵהָאֱלֹהִים֙" to "מהא-להים",
            "אֱלָהָ֔א" to "א-להא",
            "אֱלָהֲה֔וֹן" to "א-לההון",
            "אֱלָהֲךְ֙" to "א-להך",
            "אֱלֹהִים־" to "א-להים־",
        )
        for ((value, expected) in cases) {
            assertMasked(expected, value, enabled())
        }
    }

    /** The אלקים replacement hides ה→ק inside the stem, final ה restored. */
    @Test
    fun `masks the elohim family as elokim`() {
        val cases = listOf(
            POINTED_ELOHIM to "אלקים",
            "אֱלֹהֵ֗ינוּ" to "אלקינו",
            "אֱלֹהַ֔י" to "אלקי",
            "אֱלוֹהַ֥" to "אלוקה",
            "אֱלֹהֵיהֶ֑ם" to "אלקיהם",
            "בֵּאלֹהִ֖ים" to "באלקים",
        )
        for ((value, expected) in cases) {
            assertMasked(expected, value, enabled(elohim = NameReplacement(DivineNameMaskOption.ELOKIM)))
        }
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
            "ואלופונו", "וְאֱלֹהֵינוּ֙",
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

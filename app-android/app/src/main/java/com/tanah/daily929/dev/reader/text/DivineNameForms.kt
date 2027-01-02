package com.tanah.daily929.dev.reader.text

/**
 * The closed letter-form matching machinery of הסתר שם השם — split from
 * [DivineNameMasking] so each unit stays small and single-purpose. Internal:
 * the public contract surface is the masking object itself.
 */
internal object DivineNameForms {

    const val MAQAF = '\u05BE'
    const val TZEIRE = '\u05B5'
    const val DAGESH = '\u05BC'
    const val SIN_DOT = '\u05C2'

    /** Longest divine-name letter form: 2 clitics + 4 stem + 3 suffix letters. */
    const val MAX_FORM_LETTERS = 9

    /** Hebrew vocalization points — the reference range sheva (U+05B0) through meteg (U+05BD) plus qamats qatan. */
    fun isNiqqud(c: Char) = c in '\u05B0'..'\u05BD' || c == '\u05C7'

    /** Cantillation accents, plus meteg because silluq is written with it. */
    fun isTaam(c: Char) = c in '\u0591'..'\u05AE' || c == '\u05BD'

    fun isHebrewLetter(c: Char) = c in '\u05D0'..'\u05EA'

    /**
     * Combining marks by Unicode category — NonSpacingMark or SpacingCombiningMark —
     * plus the zero-width joiner controls the bundled niqqud edition writes inside
     * mark clusters. A joiner is not a vowel or taam, but it belongs to the letter's
     * rendering cluster: matching must skip it, and a kept letter must keep it.
     */
    fun isMark(c: Char): Boolean {
        val type = Character.getType(c).toByte()
        return type == Character.NON_SPACING_MARK || type == Character.COMBINING_SPACING_MARK ||
            c == ZERO_WIDTH_NON_JOINER || c == ZERO_WIDTH_JOINER
    }

    private const val ZERO_WIDTH_NON_JOINER = '\u200C'
    private const val ZERO_WIDTH_JOINER = '\u200D'

    /** Hebrew presentation forms (U+FB1D–FB4F) that must decompose before matching. */
    fun isPresentationForm(c: Char) = c in '\uFB1D'..'\uFB4F'

    /** Where a matched letter form splits into clitic prefix / stem / suffix. */
    class NameForm(val kind: DivineNameKind, val prefixLength: Int, val stemLength: Int)

    enum class DivineNameKind { YHWH, ELOHIM, EL, SHADDAI }

    /** The corpus-verified stem/suffix inventory of the אלהים family. */
    val ELOHIM_STEM_SUFFIXES: Map<String, List<String>> = mapOf(
        "אלהי" to listOf("", "ם", "ו", "ך", "יך", "כם", "כן", "נו", "ה", "הו", "הם", "הן", "מו"),
        "אלוה" to listOf("", "י", "יך", "יו", "יכם", "יכן", "ינו", "ה", "הו", "הם", "הן"),
        "אלה" to listOf("א", "יא", "ה", "הם", "הון", "ין", "ך", "כם", "כון", "ו", "הו", "נא"),
    )

    /** Every letter sequence that can be a divine name, built once — matching is one hash lookup. */
    val FORMS: Map<String, NameForm> = buildForms()

    private fun buildForms(): Map<String, NameForm> {
        val forms = HashMap<String, NameForm>(FORM_TABLE_INITIAL_CAPACITY)
        for (prefix in cliticPrefixes(forEl = false)) {
            forms.putIfAbsent(prefix + "יהוה", NameForm(DivineNameKind.YHWH, prefix.length, YHWH_STEM_LETTERS))
        }
        for (prefix in cliticPrefixes(forEl = false)) {
            for (stem in ELOHIM_STEM_SUFFIXES.keys.sortedByDescending { it.length }) {
                for (suffix in ELOHIM_STEM_SUFFIXES.getValue(stem)) {
                    forms.putIfAbsent(
                        prefix + stem + suffix,
                        NameForm(DivineNameKind.ELOHIM, prefix.length, stem.length),
                    )
                }
            }
        }
        for (prefix in cliticPrefixes(forEl = true)) {
            forms.putIfAbsent(prefix + "אל", NameForm(DivineNameKind.EL, prefix.length, EL_STEM_LETTERS))
        }
        for (prefix in cliticPrefixes(forEl = false)) {
            forms.putIfAbsent(prefix + "שדי", NameForm(DivineNameKind.SHADDAI, prefix.length, SHADDAI_STEM_LETTERS))
        }
        return forms
    }

    private const val FORM_TABLE_INITIAL_CAPACITY = 2300
    private const val YHWH_STEM_LETTERS = 4
    private const val EL_STEM_LETTERS = 2
    private const val SHADDAI_STEM_LETTERS = 3
    private const val CLITICS = "ובכלמהש"
    private const val EL_CLITICS = "ובכלמה"

    private fun cliticPrefixes(forEl: Boolean): Sequence<String> = sequence {
        yield("")
        val singles = if (forEl) EL_CLITICS else CLITICS
        for (c in singles) {
            yield(c.toString())
        }
        if (forEl) {
            for (second in "בכלמה") {
                yield("ו$second")
            }
        } else {
            for (first in CLITICS) {
                for (second in CLITICS) {
                    yield("$first$second")
                }
            }
        }
    }
}

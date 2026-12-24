package com.tanah.daily929.dev.reader.text

/**
 * Divine-name display masking (הסתר שם השם) — a faithful port of the
 * reference `DivineNameMasking` matching and transform, which the website's
 * `divine-name-masking.ts` mirrors. Presentation-layer only: canonical
 * segment values are never mutated.
 *
 * Matching policy (verbatim from the reference contract):
 *
 * - A candidate is a single whitespace-delimited word. Trailing punctuation
 *   (paseq ׀, maqaf ־, sof pasuk ׃, spaces) is stripped for matching and
 *   re-appended untouched. Words containing any non-Hebrew,
 *   non-combining-mark character in their body are never matched.
 * - Matching compares base Hebrew letters only; niqqud, taamim and other
 *   combining marks are ignored for letter comparison and dropped from the
 *   output so no orphaned marks are left behind.
 * - Attached clitic prefixes are preserved (as bare letters) ahead of the
 *   replacement:
 *     יהוה / אלהים-family / שדי: one or two letters from ו ב כ ל מ ה ש;
 *     אל: one letter from ו ב כ ל מ ה, or ו followed by one of ב כ ל מ ה
 *       (deliberately excludes ש and non-ו double prefixes).
 * - יהוה matches when the remaining letters are exactly יהוה.
 * - אלהים-family matches three stems with closed, corpus-verified suffix
 *   inventories — see [DivineNameForms.ELOHIM_STEM_SUFFIXES].
 * - אל matches only the exact letters אל after the prefix, and only when
 *   the aleph carries tzeire or is unpointed.
 * - שדי matches exact letters only without a sin dot on ש and either a
 *   dagesh on ד or a fully unpointed word.
 *
 * The closed letter-form table and character classification live in
 * [DivineNameForms]; this object carries the match-and-replace pipeline.
 */
object DivineNameMasking {

    /** Trailing non-letter non-mark punctuation split — re-appended untouched after a match. */
    private fun splitTail(value: String): Pair<String, String> {
        var cut = value.length
        while (cut > 0 && !DivineNameForms.isHebrewLetter(value[cut - 1]) && !DivineNameForms.isMark(value[cut - 1])) {
            cut--
        }
        return value.substring(0, cut) to value.substring(cut)
    }

    /**
     * The base Hebrew letters of [body], or null when the body can never be
     * a divine name (leading mark, non-letter non-mark characters, or too
     * long). Combining marks are skipped — letter comparison is mark-blind.
     */
    private fun extractLetters(body: String): String? {
        val letters = StringBuilder(DivineNameForms.MAX_FORM_LETTERS + 1)
        for (ch in body) {
            when {
                DivineNameForms.isHebrewLetter(ch) -> {
                    if (letters.length == DivineNameForms.MAX_FORM_LETTERS) {
                        return null
                    }
                    letters.append(ch)
                }
                DivineNameForms.isMark(ch) -> {
                    if (letters.isEmpty()) {
                        return null
                    }
                }
                else -> return null
            }
        }
        return if (letters.isEmpty()) null else letters.toString()
    }

    /** The combining marks attached to the letter at [letterIndex] in [body]. */
    internal fun marksAt(body: String, letterIndex: Int): String {
        var letter = -1
        for (i in body.indices) {
            if (!DivineNameForms.isHebrewLetter(body[i])) {
                continue
            }
            letter++
            if (letter != letterIndex) {
                continue
            }
            var j = i + 1
            while (j < body.length && DivineNameForms.isMark(body[j])) {
                j++
            }
            return body.substring(i + 1, j)
        }
        return ""
    }

    private fun matchesEl(body: String, stemStart: Int): Boolean {
        val aleph = marksAt(body, stemStart)
        if (aleph.contains(DivineNameForms.TZEIRE)) {
            return true
        }
        // Unpointed אל is treated as the name; any other vowel point is a different word.
        return aleph.none(DivineNameForms::isNiqqud)
    }

    private fun matchesShaddai(body: String, stemStart: Int): Boolean {
        val shin = marksAt(body, stemStart)
        val dalet = marksAt(body, stemStart + 1)
        val yod = marksAt(body, stemStart + 2)
        if (shin.contains(DivineNameForms.SIN_DOT)) {
            return false
        }
        if (dalet.contains(DivineNameForms.DAGESH)) {
            return true
        }
        // Unpointed שדי is masked; a pointed שדי whose ד lacks dagesh is not.
        return !(shin + dalet + yod).any(DivineNameForms::isNiqqud)
    }

    /**
     * The masked form of a single word, or null when it is not a masked
     * divine name under [options]. One hash lookup over the closed
     * letter-form table; mark gates apply only on the rare gated hits.
     */
    private fun maskWord(value: String, options: DivineNameMaskingOptions): String? {
        val (rawBody, tail) = splitTail(value)
        if (rawBody.isEmpty()) {
            return null
        }
        // Rare presentation forms — normalize once so the letters and the mark
        // checks both see the decomposed text, exactly like the reference.
        val body = if (rawBody.any(DivineNameForms::isPresentationForm)) {
            java.text.Normalizer.normalize(rawBody, java.text.Normalizer.Form.NFD)
        } else {
            rawBody
        }
        val letters = extractLetters(body) ?: return null
        val form = DivineNameForms.FORMS[letters] ?: return null
        val gated = when (form.kind) {
            DivineNameForms.DivineNameKind.EL -> matchesEl(body, form.prefixLength)
            DivineNameForms.DivineNameKind.SHADDAI -> matchesShaddai(body, form.prefixLength)
            else -> true
        }
        if (!gated) {
            return null
        }
        val stemLetters = letters.substring(form.prefixLength, form.prefixLength + form.stemLength)
        val stem = maskStem(form.kind, stemLetters, options) ?: return null
        return buildString {
            append(letters.substring(0, form.prefixLength))
            append(stem)
            append(letters.substring(form.prefixLength + form.stemLength))
            append(tail)
        }
    }

    /** אלוהים→אלוקים convention: first ה→ק; a stem-final ה is restored after it. */
    private fun elokimStem(stem: String): String {
        val heh = stem.indexOf('\u05D4')
        val replaced = stem.substring(0, heh) + '\u05E7' + stem.substring(heh + 1)
        return if (heh == stem.length - 1) "${replaced}ה" else replaced
    }

    private fun maskStem(
        kind: DivineNameForms.DivineNameKind,
        stem: String,
        options: DivineNameMaskingOptions,
    ): String? = when (kind) {
        DivineNameForms.DivineNameKind.YHWH -> when (options.yhwh.option) {
            DivineNameMaskOption.HEH -> "ה'"
            DivineNameMaskOption.DALET -> "ד'"
            else -> options.yhwh.custom.trim().takeIf { it.isNotEmpty() }
        }
        DivineNameForms.DivineNameKind.ELOHIM -> when (options.elohim.option) {
            DivineNameMaskOption.AS_IS -> null
            DivineNameMaskOption.ELOKIM -> elokimStem(stem)
            DivineNameMaskOption.HYPHEN -> "${stem[0]}-${stem.substring(1)}"
            else -> options.elohim.custom.trim().takeIf { it.isNotEmpty() }
        }
        DivineNameForms.DivineNameKind.EL ->
            if (options.el.option == DivineNameMaskOption.HYPHEN) "א-ל" else null
        DivineNameForms.DivineNameKind.SHADDAI -> when (options.shaddai.option) {
            DivineNameMaskOption.AS_IS -> null
            DivineNameMaskOption.HYPHEN -> "שד-י"
            else -> options.shaddai.custom.trim().takeIf { it.isNotEmpty() }
        }
    }

    /**
     * Masks a single segment value when it is a divine name and masking is
     * enabled under [options]; otherwise returns the value unchanged.
     */
    fun maskValue(value: String?, options: DivineNameMaskingOptions): String {
        if (!options.enabled || value.isNullOrEmpty()) {
            return value ?: ""
        }
        return maskWord(value, options) ?: value
    }

    /**
     * Masks every divine-name word in a multi-word string under [options].
     * Splits on spaces and maqaf so maqaf-joined compounds are handled
     * word-by-word; non-matching pieces pass through untouched.
     */
    fun maskText(text: String?, options: DivineNameMaskingOptions): String {
        if (!options.enabled || text.isNullOrEmpty()) {
            return text ?: ""
        }
        val builder = StringBuilder(text.length)
        var start = 0
        for (i in 0..text.length) {
            if (i < text.length && text[i] != ' ' && text[i] != DivineNameForms.MAQAF) {
                continue
            }
            if (i > start) {
                val piece = text.substring(start, i)
                builder.append(maskWord(piece, options) ?: piece)
            }
            if (i < text.length) {
                builder.append(text[i])
            }
            start = i + 1
        }
        return builder.toString()
    }
}

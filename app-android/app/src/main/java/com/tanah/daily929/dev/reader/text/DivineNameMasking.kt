package com.tanah.daily929.dev.reader.text

/**
 * Divine-name display masking (הסתר שם השם) — a faithful port of the
 * website's `divine-name-masking.ts` matching and transform. Presentation-layer
 * only: canonical segment values are never mutated.
 *
 * Matching policy (the reference contract, plus the Android bundled-edition
 * joiner rule documented in [DivineNameForms.isMark]):
 *
 * - A candidate is a single whitespace-delimited word. Trailing punctuation
 *   (paseq ׀, maqaf ־, sof pasuk ׃, spaces) is stripped for matching and
 *   re-appended untouched. Words containing any non-Hebrew,
 *   non-combining-mark character in their body are never matched.
 * - Matching compares base Hebrew letters only; niqqud, taamim and other
 *   combining marks are ignored for letter comparison. Every letter that is
 *   kept keeps all its marks, so a hidden name can still be read and chanted.
 *   A replacement for the whole stem (ה', ד', custom text) has other letters:
 *   the stem's vowels do not fit it, and its taamim go on the replacement's
 *   last Hebrew letter. Meteg counts as a taam because silluq is written with it.
 * - Attached clitic prefixes are preserved with their marks ahead of the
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
        var index = 0
        var valid = true
        while (valid && index < body.length) {
            val ch = body[index]
            when {
                DivineNameForms.isHebrewLetter(ch) -> {
                    if (letters.length == DivineNameForms.MAX_FORM_LETTERS) {
                        valid = false
                    } else {
                        letters.append(ch)
                    }
                }
                else -> {
                    if (!DivineNameForms.isMark(ch) || letters.isEmpty()) {
                        valid = false
                    }
                }
            }
            index++
        }
        return if (valid && letters.isNotEmpty()) letters.toString() else null
    }

    /** The combining marks attached to the letter at [letterIndex] in [body]. */
    internal fun marksAt(body: String, letterIndex: Int): String {
        val letterPosition = body.indices.asSequence()
            .filter { DivineNameForms.isHebrewLetter(body[it]) }
            .elementAtOrNull(letterIndex) ?: return ""
        var end = letterPosition + 1
        while (end < body.length && DivineNameForms.isMark(body[end])) {
            end++
        }
        return body.substring(letterPosition + 1, end)
    }

    private fun matchesEl(body: String, stemStart: Int): Boolean {
        val aleph = marksAt(body, stemStart)
        // Unpointed אל is treated as the name; any other vowel point is a different word.
        return aleph.contains(DivineNameForms.TZEIRE) || aleph.none(DivineNameForms::isNiqqud)
    }

    private fun matchesShaddai(body: String, stemStart: Int): Boolean {
        val shin = marksAt(body, stemStart)
        val dalet = marksAt(body, stemStart + 1)
        val yod = marksAt(body, stemStart + 2)
        // Unpointed שדי is masked; a pointed שדי whose ד lacks dagesh is not.
        return !shin.contains(DivineNameForms.SIN_DOT) &&
            (dalet.contains(DivineNameForms.DAGESH) || !(shin + dalet + yod).any(DivineNameForms::isNiqqud))
    }

    private fun matchName(body: String): MatchedNameForm? =
        extractLetters(body)?.let { letters ->
            DivineNameForms.FORMS[letters]
                ?.takeIf { form -> passesMarkGate(body, form) }
                ?.let { form -> MatchedNameForm(letters, form) }
        }

    private fun passesMarkGate(body: String, form: DivineNameForms.NameForm): Boolean = when (form.kind) {
        DivineNameForms.DivineNameKind.EL -> matchesEl(body, form.prefixLength)
        DivineNameForms.DivineNameKind.SHADDAI -> matchesShaddai(body, form.prefixLength)
        else -> true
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
        return matchName(body)?.let { match ->
            val form = match.form
            val markedLetters = match.letters.mapIndexed { index, letter ->
                letter.toString() + marksAt(body, index)
            }
            val stemEnd = form.prefixLength + form.stemLength
            val stemLetters = markedLetters.subList(form.prefixLength, stemEnd)
            StemMasking.mask(form.kind, stemLetters, options)?.let { stem ->
                buildString {
                    append(markedLetters.subList(0, form.prefixLength).joinToString(""))
                    append(stem)
                    append(markedLetters.subList(stemEnd, markedLetters.size).joinToString(""))
                    append(tail)
                }
            }
        }
    }

    private data class MatchedNameForm(
        val letters: String,
        val form: DivineNameForms.NameForm,
    )

    private object StemMasking {
        fun mask(
            kind: DivineNameForms.DivineNameKind,
            stem: List<String>,
            options: DivineNameMaskingOptions,
        ): String? = when (kind) {
            DivineNameForms.DivineNameKind.YHWH -> maskYhwh(stem, options.yhwh)
            DivineNameForms.DivineNameKind.ELOHIM -> maskElohim(stem, options.elohim)
            DivineNameForms.DivineNameKind.EL -> maskEl(stem, options.el)
            DivineNameForms.DivineNameKind.SHADDAI -> maskShaddai(stem, options.shaddai)
        }

        private fun maskYhwh(stem: List<String>, replacement: NameReplacement): String? = when (replacement.option) {
            DivineNameMaskOption.HEH -> chantedReplacement("ה'", stem)
            DivineNameMaskOption.DALET -> chantedReplacement("ד'", stem)
            else -> customReplacement(replacement, stem)
        }

        private fun maskElohim(stem: List<String>, replacement: NameReplacement): String? = when (replacement.option) {
            DivineNameMaskOption.AS_IS -> null
            DivineNameMaskOption.ELOKIM -> elokimStem(stem)
            DivineNameMaskOption.HYPHEN -> hyphenated(stem, 1)
            else -> customReplacement(replacement, stem)
        }

        private fun maskEl(stem: List<String>, replacement: NameReplacement): String? =
            if (replacement.option == DivineNameMaskOption.HYPHEN) hyphenated(stem, 1) else null

        private fun maskShaddai(stem: List<String>, replacement: NameReplacement): String? = when (replacement.option) {
            DivineNameMaskOption.AS_IS -> null
            DivineNameMaskOption.HYPHEN -> hyphenated(stem, 2)
            else -> customReplacement(replacement, stem)
        }

        private fun customReplacement(replacement: NameReplacement, stem: List<String>): String? =
            replacement.custom.trim().takeIf { it.isNotEmpty() }?.let { chantedReplacement(it, stem) }

        /** Inserts the ASCII hyphen inside the stem without detaching any letter's marks. */
        private fun hyphenated(stem: List<String>, at: Int): String =
            stem.subList(0, at).joinToString("") + "-" + stem.subList(at, stem.size).joinToString("")

        /** Puts every distinct stem taam on the last Hebrew letter of its replacement. */
        private fun chantedReplacement(replacement: String, stem: List<String>): String {
            val taamim = LinkedHashSet<Char>()
            for (letter in stem) {
                for (mark in letter.substring(1)) {
                    if (DivineNameForms.isTaam(mark)) {
                        taamim.add(mark)
                    }
                }
            }
            var end = replacement.length
            while (end > 0 && !DivineNameForms.isHebrewLetter(replacement[end - 1])) {
                end--
            }
            if (end == 0) {
                return replacement
            }
            return replacement.substring(0, end) + taamim.joinToString("") + replacement.substring(end)
        }

        /**
         * אלוהים→אלוקים convention: first ה→ק. A stem-final ה is restored after
         * it and takes back its mappiq; the vowel is read with the ק.
         */
        private fun elokimStem(stem: List<String>): String {
            val heh = stem.indexOfFirst { it[0] == '\u05D4' }
            val marks = stem[heh].substring(1)
            val kof = if (heh == stem.size - 1) {
                val vowelMarks = marks.replaceFirst(DivineNameForms.DAGESH.toString(), "")
                val restoredMappiq = if (marks.contains(DivineNameForms.DAGESH)) {
                    DivineNameForms.DAGESH.toString()
                } else {
                    ""
                }
                "ק${vowelMarks}ה$restoredMappiq"
            } else {
                "ק$marks"
            }
            return buildString {
                stem.forEachIndexed { index, letter ->
                    append(if (index == heh) kof else letter)
                }
            }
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

package com.tanah.daily929.dev.reader.model

import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.PasukDisplaySpans
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.reader.text.TaamimVariantsTable

/**
 * The share/copy composition contract of the perek reader (spec §7) —
 * the port of the reference `ScriptureShareLinkBuilder` plus the
 * spec-governed display-text rule: copies carry what the reader renders,
 * masked when הסתר שם השם is active and variant-resolved in Tachton/Elyon
 * modes. Links use the Hebrew-spelled public origin exactly as the reference.
 */
object ShareCopyComposition {

    /** The public canonical site origin, in the user-facing Hebrew spelling. */
    const val SITE_ORIGIN = "https://תנך.co.il"

    /** Builds a canonical whole-perek URL. */
    fun forPerek(perekId: Int): String = "$SITE_ORIGIN/929/$perekId"

    /** Builds a canonical perek URL at one pasuk anchor. */
    fun forPerek(perekId: Int, pasukNumber: Int): String =
        if (pasukNumber > 0) "${forPerek(perekId)}#pasuk-$pasukNumber" else forPerek(perekId)

    /**
     * Builds a perek selection URL. A selection covering every pasuk in the
     * perek is the whole-perek share and intentionally carries no anchor.
     */
    fun forPerekSelection(perekId: Int, selectedPasukNumbers: Collection<Int>, perekPasukCount: Int): String {
        if (selectedPasukNumbers.isEmpty()) {
            return forPerek(perekId)
        }
        val sorted = selectedPasukNumbers.sorted()
        val coversWholePerek = perekPasukCount > 0 &&
            selectedPasukNumbers.size == perekPasukCount &&
            sorted.first() == 1 &&
            sorted.last() == perekPasukCount
        return if (coversWholePerek) forPerek(perekId) else forPerek(perekId, sorted.first())
    }

    /**
     * The copy/share body of a pesukim set — source line, blank line, then
     * `numeral. text` lines in pasuk order. The text of each pasuk is its
     * display composition: masking and variants resolve exactly as rendered.
     */
    fun formatPerekText(
        source: String,
        pasukim: List<Pasuk>,
        masking: DivineNameMaskingOptions,
        taamim: TaamimVariantsTable?,
        taamimMode: TaamimMode,
    ): String {
        val lines = pasukim.sortedBy { it.pasukNum }
            .map { pasuk ->
                val display = PasukDisplaySpans.build(pasuk, PasukDisplayInputs(masking, taamim, taamimMode))
                    .joinToString("") { it.text }
                "${Gematria.toLetters(pasuk.pasukNum)}. $display"
            }
        return if (lines.isEmpty()) {
            ""
        } else {
            source + LINE_BREAK + LINE_BREAK + lines.joinToString(LINE_BREAK.toString())
        }
    }

    /** Appends exactly one URL copy on its own line without altering copy-text behavior. */
    fun appendToSharedText(text: String, url: String): String =
        if (url.isEmpty()) text else text + LINE_BREAK + url

    private const val LINE_BREAK = '\n'
}

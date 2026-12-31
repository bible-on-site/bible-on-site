package com.tanah.daily929.dev.moadim

import android.content.Context
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.buildAnnotatedString
import com.tanah.daily929.dev.BuildConfig
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.content.AndroidContentDatabaseFactory
import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.content.ContentDatabaseOpenResult
import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PesukimLoader
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.PasukDisplaySpans
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.reader.ui.appendScripture
import java.io.IOException

/** Display rows plus the complete canonical perakim needed for bounds-checked playback. */
internal data class MoedScripture(
    val rows: List<MoedReadingRow>,
    val pasukim: Map<Int, List<Pasuk>>,
)

internal sealed interface MoedReadingRow {
    data class Section(val sectionId: Int, val label: String, val references: String) : MoedReadingRow
    data class Perek(val source: String) : MoedReadingRow
    data class Verse(val pasuk: Pasuk) : MoedReadingRow {
        fun displayText(masking: DivineNameMaskingOptions): AnnotatedString = buildAnnotatedString {
            val inputs = PasukDisplayInputs(masking, null, TaamimMode.MESHULAV)
            append("${Gematria.toLetters(pasuk.pasukNum)}  ")
            for (span in PasukDisplaySpans.build(pasuk, inputs)) appendScripture(span)
        }
    }
}

internal fun Moed.readingRows(
    source: (Int) -> String?,
    loadPesukim: (Int) -> List<Pasuk>,
): List<MoedReadingRow> = readingScripture(source, loadPesukim).rows

internal fun Moed.readingScripture(
    source: (Int) -> String?,
    loadPesukim: (Int) -> List<Pasuk>,
): MoedScripture {
    val byPerek = mutableMapOf<Int, List<Pasuk>>()
    val rows = buildList {
        for (section in sections.orEmpty().sortedBy { it.position }) {
            val ranges = section.ranges.orEmpty().filter(MoedRange::isValid).sortedBy { it.position }
            add(
                MoedReadingRow.Section(
                    section.id,
                    section.label,
                    ranges.mapNotNull { it.reference(source) }.joinToString(" · "),
                ),
            )
            for (range in ranges) {
                for (perek in range.perekIdStart..range.perekIdEnd) {
                    val first = if (perek == range.perekIdStart) range.pasukStart else 1
                    val last = if (perek == range.perekIdEnd) range.pasukEnd else Int.MAX_VALUE
                    source(perek)?.let { add(MoedReadingRow.Perek(it)) }
                    byPerek.getOrPut(perek) { loadPesukim(perek) }
                        .filter { it.pasukNum in first..last }
                        .forEach { add(MoedReadingRow.Verse(it)) }
                }
            }
        }
    }
    return MoedScripture(rows, byPerek.toMap())
}

internal fun MoedRange.isValid(): Boolean =
    perekIdStart in 1..AppLink.LAST_PEREK_ID && perekIdEnd in perekIdStart..AppLink.LAST_PEREK_ID &&
        pasukStart > 0 && pasukEnd > 0 && (perekIdStart != perekIdEnd || pasukStart <= pasukEnd)

private fun MoedRange.reference(source: (Int) -> String?): String? {
    val start = source(perekIdStart)
    val end = source(perekIdEnd)
    if (start == null || end == null) return null
    val startPasuk = Gematria.toLetters(pasukStart)
    val endPasuk = Gematria.toLetters(pasukEnd)
    return when {
        perekIdStart != perekIdEnd -> "$start $startPasuk-$end $endPasuk"
        pasukStart != pasukEnd -> "$start $startPasuk-$endPasuk"
        else -> "$start $startPasuk"
    }
}

internal fun Moed.loadScripture(context: Context, source: (Int) -> String?): MoedScripture {
    if (sections.isNullOrEmpty()) return MoedScripture(emptyList(), emptyMap())
    val database = AndroidContentDatabaseFactory.create(
        context,
        BundledContentDatabaseContracts.TANAH_VIEW,
        "${BuildConfig.VERSION_NAME}+${BuildConfig.VERSION_CODE}",
    )
    return when (val opened = database.open()) {
        is ContentDatabaseOpenResult.Unavailable -> throw IOException("Bundled scripture is unavailable")
        is ContentDatabaseOpenResult.Ready -> opened.database.use { db ->
            readingScripture(source) { PesukimLoader.load(db, it, context.assets) }
        }
    }
}

package com.tanah.daily929.dev.shell.parasha

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.parasha.ParashaDisplayRow
import com.tanah.daily929.dev.reader.model.ShareCopyComposition
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.PasukDisplaySpans
import java.net.URLEncoder

internal data class ParashaPasukKey(val perekId: Int, val pasukNum: Int)

private val ParashaDisplayRow.PasukRow.selectionKey get() = ParashaPasukKey(perekId, pasuk.pasukNum)

/** What the selection bar copies or shares for the open parasha. */
internal class ParashaShareContent(
    val title: String,
    val text: String,
    val url: String,
)

/**
 * The pesukim selected in one parasha reading. A pasuk is selected by its
 * canonical coordinates, remembering the reading occurrence that was pressed.
 */
internal class ParashaSelection {
    private var reading: Pair<Int, String>? = null
    private var scopes by mutableStateOf(emptyMap<ParashaPasukKey, String?>())

    val count: Int get() = scopes.size
    val isActive: Boolean get() = scopes.isNotEmpty()

    /** Drops the selection when the unit or its Haftarah custom changes. */
    fun bind(unitId: Int, haftaraCustom: String) {
        val next = unitId to haftaraCustom
        if (reading != next) {
            reading = next
            clear()
        }
    }

    operator fun contains(row: ParashaDisplayRow.PasukRow): Boolean = row.selectionKey in scopes

    fun toggle(row: ParashaDisplayRow.PasukRow) {
        val key = row.selectionKey
        scopes = if (key in scopes) scopes - key else scopes + (key to row.readingScope)
    }

    fun clear() {
        scopes = emptyMap()
    }

    /** Selected pesukim once each, in rendered reading order. */
    fun selectedRows(rows: List<ParashaDisplayRow>): List<ParashaDisplayRow.PasukRow> =
        rows.filterIsInstance<ParashaDisplayRow.PasukRow>()
            .filter { it in this }
            .distinctBy { it.selectionKey }

    /** The first pressed occurrence in rendered reading order, which anchors the shared link. */
    fun anchorRow(rows: List<ParashaDisplayRow>): ParashaDisplayRow.PasukRow? =
        rows.filterIsInstance<ParashaDisplayRow.PasukRow>()
            .firstOrNull { it in this && scopes[it.selectionKey] == it.readingScope }
}

/** The copy body: the parasha title, then each selected pasuk with its source, as rendered. */
internal fun parashaSelectionText(
    title: String,
    selected: List<ParashaDisplayRow.PasukRow>,
    inputs: PasukDisplayInputs,
    perekSource: (Int) -> String,
): String {
    if (selected.isEmpty()) return ""
    val lines = selected.joinToString("\n") { row ->
        val text = PasukDisplaySpans.build(row.pasuk, inputs).joinToString("") { it.text }
        "${perekSource(row.perekId)} ${Gematria.toLetters(row.pasuk.pasukNum)}. $text"
    }
    return "$title\n\n$lines"
}

/**
 * The `/פרשה/{slug}#pasuk-{perekId}-{pasuk}[-{scope}]` website link, falling
 * back to the canonical perek link when the unit has no slug.
 */
internal fun parashaSelectionUrl(slug: String, anchor: ParashaDisplayRow.PasukRow?): String = when {
    anchor == null -> ""
    slug.isBlank() -> ShareCopyComposition.forPerek(anchor.perekId, anchor.pasuk.pasukNum)
    else -> {
        val path = URLEncoder.encode(slug, Charsets.UTF_8.name()).replace("+", "%20")
        val scope = anchor.readingScope?.let { "-$it" }.orEmpty()
        "${ShareCopyComposition.SITE_ORIGIN}/פרשה/$path#pasuk-${anchor.perekId}-${anchor.pasuk.pasukNum}$scope"
    }
}

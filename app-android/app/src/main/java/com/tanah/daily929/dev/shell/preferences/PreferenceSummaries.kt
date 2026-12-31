package com.tanah.daily929.dev.shell.preferences

import com.tanah.daily929.dev.catalog.PerekCatalog
import kotlin.math.roundToInt

// One-line Hebrew summaries shown under each settings category row.

internal fun packsSummary(perushimInstalled: Boolean, recitationState: String): String =
    "פירושים: ${if (perushimInstalled) "מותקנת" else "לא מותקנת"} · " +
        "קריינות: $recitationState"

internal fun perekSummary(perekToLoad: Int): String =
    if (perekToLoad == PerekCatalog.PEREK_TO_LOAD_LAST_LEARNT) "האחרון שלמדתי" else "הפרק של היום"

internal fun displaySummary(fontFactor: Double) = "גודל גופן ${percent(fontFactor)}"

internal fun recitationSummary(speed: Double, volume: Double) =
    "מהירות ${recitationSpeedLabel(speed)}× · עוצמה ${percent(volume)}"

internal fun soundSummary(recitationVolume: Double, lessonsVolume: Double) =
    "קריינות ${percent(recitationVolume)} · שיעורים ${percent(lessonsVolume)}"

internal fun bookmarksSummary(count: Int): String = when (count) {
    0 -> "אין סימניות"
    1 -> "סימניה אחת"
    else -> "$count סימניות"
}

private const val PERCENT = 100

private fun percent(factor: Double) = "${(factor * PERCENT).roundToInt()}%"

internal fun recitationSpeedLabel(speed: Double): String {
    val hundredths = (speed * PERCENT).roundToInt()
    return if (hundredths % PERCENT == 0) {
        (hundredths / PERCENT).toString()
    } else {
        (hundredths / PERCENT.toDouble()).toString().trimEnd('0').trimEnd('.')
    }
}

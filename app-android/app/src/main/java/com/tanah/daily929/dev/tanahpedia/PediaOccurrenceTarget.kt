package com.tanah.daily929.dev.tanahpedia

import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.navigation.ShellRoute

internal data class PediaOccurrenceTarget(
    val readerRoute: ShellRoute.PerekReader,
    val segmentStart: Int?,
    val segmentEnd: Int?,
) {
    fun toReaderRoute(): ShellRoute.PerekReader = readerRoute.copy(segmentStart = segmentStart, segmentEnd = segmentEnd)
}

internal fun PediaOccurrence.toTarget(): PediaOccurrenceTarget? =
    if (perekId in 1..AppLink.LAST_PEREK_ID && pasukNumber > 0) {
        PediaOccurrenceTarget(
            ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, perekId, pasukNumber), segmentStart, segmentEnd,
        )
    } else {
        null
    }

package com.tanah.daily929.dev.tanahpedia

/** User-action callbacks of the Tanahpedia entry screen, grouped so the screen signature stays readable. */
internal class PediaEntryActions(
    val back: () -> Unit,
    val openEntry: (String) -> Unit,
    val openLink: (String) -> Unit,
    val source: (Int) -> String?,
    val openOccurrence: (PediaOccurrenceTarget) -> Unit,
)

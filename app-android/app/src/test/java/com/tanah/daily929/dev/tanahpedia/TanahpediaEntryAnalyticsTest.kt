package com.tanah.daily929.dev.tanahpedia

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Analytics identity resolution for Tanahpedia entries. */
class TanahpediaEntryAnalyticsTest {
    /** Only a resolved canonical entry may claim its public path; aliases and absence keep the stable family. */
    @Test
    fun `aliases and missing entries keep the stable family`() {
        val detail = PediaDetail(
            id = "1",
            uniqueName = ENTRY_NAME,
            title = ENTRY_NAME,
            content = null,
            entities = emptyList(),
            occurrences = emptyList(),
            readingMetric = null,
            progressUnits = emptyList(),
            images = emptyList(),
            entityImages = emptyList(),
        )
        val canonical = pediaEntryAnalyticsScreen(PediaEntryResult.Found(detail))
        val ambiguous = pediaEntryAnalyticsScreen(
            PediaEntryResult.Ambiguous(listOf(PediaSynonym("1", ENTRY_NAME, ENTRY_NAME, null))),
        )
        val missing = pediaEntryAnalyticsScreen(PediaEntryResult.NotFound)

        assertEquals("/pedia/%D7%90%D7%91%D7%A8%D7%94%D7%9D", canonical?.screenClass)
        assertEquals("TanahpediaEntryPage", ambiguous?.screenClass)
        assertEquals("TanahpediaEntryPage", missing?.screenClass)
        assertNull(pediaEntryAnalyticsScreen(null))
    }

    private companion object {
        const val ENTRY_NAME = "אברהם"
    }
}

package com.tanah.daily929.dev.shell.search

import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.navigation.ShellRoute.ScaffoldDestination
import org.junit.Assert.assertEquals
import org.junit.Test

internal class GlobalSearchScreenTitleTest {
    @Test
    fun `scaffold screens can be found by the title displayed on the destination`() {
        val index = GlobalSearchIndex(null)
        val displayedTitles = mapOf(
            ScaffoldDestination.AUTHORS to "הרבנים הכותבים",
            ScaffoldDestination.MASORA to "מסורה על הפרק",
            ScaffoldDestination.PARASHA_LIST to "פרשה על הפרק",
            ScaffoldDestination.MOADIM_LIST to "מועדים על הפרק",
        )

        val hits = displayedTitles.values.map { title -> index.find(title).firstOrNull() }

        assertEquals(displayedTitles.keys.map { ShellRoute.Scaffold(it) }, hits.map { it?.route })
        assertEquals(displayedTitles.values.toList(), hits.map { it?.title })
    }
}

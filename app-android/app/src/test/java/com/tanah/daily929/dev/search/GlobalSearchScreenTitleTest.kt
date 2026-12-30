package com.tanah.daily929.dev.search

import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.navigation.ShellRoute.ScaffoldDestination
import org.junit.Assert.assertEquals
import org.junit.Test

internal class GlobalSearchScreenTitleTest {
    @Test
    fun `scaffold screens can be found by displayed titles while result titles stay reference exact`() {
        val index = GlobalSearchIndex(null)
        val displayedToReferenceTitle = linkedMapOf(
            ScaffoldDestination.AUTHORS to ("הרבנים הכותבים" to "רבנים וכותבים"),
            ScaffoldDestination.MASORA to ("מסורה על הפרק" to "מסורה"),
            ScaffoldDestination.PARASHA_LIST to ("פרשה על הפרק" to "פרשת השבוע"),
            ScaffoldDestination.MOADIM_LIST to ("מועדים על הפרק" to "מועדים"),
            ScaffoldDestination.CONTACT to ("יצירת קשר" to "צור קשר"),
            ScaffoldDestination.TERMS to ("תנאי שימוש ופרטיות" to "תנאי שימוש"),
        )

        val hits = displayedToReferenceTitle.values.map { (displayed, _) -> index.find(displayed).firstOrNull() }

        assertEquals(displayedToReferenceTitle.keys.map { ShellRoute.Scaffold(it) }, hits.map { it?.route })
        assertEquals(displayedToReferenceTitle.values.map { (_, reference) -> reference }, hits.map { it?.title })
    }
}

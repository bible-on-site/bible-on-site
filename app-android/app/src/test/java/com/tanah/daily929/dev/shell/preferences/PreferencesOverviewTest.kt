package com.tanah.daily929.dev.shell.preferences

import com.tanah.daily929.dev.catalog.PerekCatalog
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Category navigation and overview summaries. */
class PreferencesOverviewTest {
    /** Enabled reminders display the actual scheduler time. */
    @Test
    fun `reminder summary shows enabled state and configured morning time`() {
        assertEquals("פעילה בשעה 10:00 בימי לימוד", reminderSummary(true))
        assertEquals("כבויה", reminderSummary(false))
    }

    /** Pack status changes as the install progresses. */
    @Test
    fun `pack summary distinguishes ongoing installs and missing packs`() {
        assertEquals("פירושים לא מותקנים · אין הקלטות זמינות", packsSummary(false, false, null))
        assertEquals("פירושים מותקנים · ההקלטות מותקנות", packsSummary(true, false, "ההקלטות מותקנות"))
        assertEquals("פירושים בהורדה · הקלטות בהורדה", packsSummary(true, true, "הקלטות בהורדה"))
    }

    /** Summary copy follows the reading, display, and audio settings. */
    @Test
    fun `reading display and sound summaries reflect preferences`() {
        assertEquals("הפרק של היום", perekSummary(PerekCatalog.PEREK_TO_LOAD_TODAYS))
        assertEquals("האחרון שלמדתי", perekSummary(PerekCatalog.PEREK_TO_LOAD_LAST_LEARNT))
        assertEquals("גודל גופן 125%", displaySummary(1.25))
        assertEquals("קריינות פעילה · עוצמה 46%", soundSummary(true, 0.456))
        assertEquals("קריינות כבויה", soundSummary(false, 0.456))
    }

    /** Back consumes a category only, and bookmarks use normal shell navigation. */
    @Test
    fun `category views return to overview and bookmarks go to their own destination`() {
        val navigation = PreferencesCategoryNavigation()
        var bookmarkOpens = 0
        assertNull(navigation.selectedCategory)
        assertFalse(navigation.back())
        PreferencesCategory.entries.filter { it != PreferencesCategory.BOOKMARKS }.forEach { category ->
            navigation.open(category) { bookmarkOpens++ }
            assertEquals(category, navigation.selectedCategory)
            assertTrue(navigation.back())
            assertNull(navigation.selectedCategory)
        }
        navigation.open(PreferencesCategory.BOOKMARKS) { bookmarkOpens++ }
        assertEquals(1, bookmarkOpens)
        assertNull(navigation.selectedCategory)
    }

    /** The reader download entry selects Packs before invoking the download. */
    @Test
    fun `download request opens packs before starting while ordinary entry does not download`() {
        val navigation = PreferencesCategoryNavigation()
        var starts = 0
        navigation.openRequestedDownload(false) { starts++ }
        assertEquals(0, starts)
        assertNull(navigation.selectedCategory)
        navigation.openRequestedDownload(true) {
            assertEquals(PreferencesCategory.PACKS, navigation.selectedCategory)
            starts++
        }
        assertEquals(1, starts)
        navigation.back()
        assertNull(navigation.selectedCategory)
    }
}

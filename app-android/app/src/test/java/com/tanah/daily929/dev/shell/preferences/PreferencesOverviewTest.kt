package com.tanah.daily929.dev.shell.preferences

import androidx.compose.ui.graphics.Color
import com.tanah.daily929.dev.catalog.PerekCatalog
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Category navigation and overview summaries. */
class PreferencesOverviewTest {
    /** The overview order and migration-critical row identifiers follow the reference inventory. */
    @Test
    fun `overview categories use the reference order and row identifiers`() {
        assertEquals(
            listOf(
                PreferencesCategory.DISPLAY,
                PreferencesCategory.PEREK,
                PreferencesCategory.BOOKMARKS,
                PreferencesCategory.PACKS,
                PreferencesCategory.QRIYNOT,
                PreferencesCategory.SOUND,
                PreferencesCategory.SUPPORT,
            ),
            PreferencesCategory.entries,
        )
        assertEquals("SettingsDisplayRow", PreferencesCategory.DISPLAY.rowId)
        assertEquals("SettingsPerekRow", PreferencesCategory.PEREK.rowId)
        assertEquals("SettingsBookmarksRow", PreferencesCategory.BOOKMARKS.rowId)
        assertEquals("SettingsPacksRow", PreferencesCategory.PACKS.rowId)
        assertEquals("RecitationSettingsRow", PreferencesCategory.QRIYNOT.rowId)
        assertEquals("SettingsSoundRow", PreferencesCategory.SOUND.rowId)
        assertEquals("SettingsSupportRow", PreferencesCategory.SUPPORT.rowId)
        assertEquals("חבילות הרחבה", PreferencesCategory.PACKS.title)
        assertEquals("DisplayPreferencesContentColumn", PreferencesCategory.DISPLAY.contentAutomationId)
        assertEquals("PerekPreferencesContentColumn", PreferencesCategory.PEREK.contentAutomationId)
        assertEquals("ExtensionPacksContentColumn", PreferencesCategory.PACKS.contentAutomationId)
        assertEquals("RecitationPreferencesContentColumn", PreferencesCategory.QRIYNOT.contentAutomationId)
        assertEquals("SoundPreferencesContentColumn", PreferencesCategory.SOUND.contentAutomationId)
        assertEquals("SupportPreferencesContentColumn", PreferencesCategory.SUPPORT.contentAutomationId)
    }

    /** The grouped overview uses the neutral MAUI palette in both themes. */
    @Test
    fun `overview palette follows the neutral reference colors in both themes`() {
        assertEquals(Color.White, preferencesOverviewPalette(dark = false).surface)
        assertEquals(Color(0xFFC8C8C8), preferencesOverviewPalette(dark = false).outline)
        assertEquals(Color(0xFF212121), preferencesOverviewPalette(dark = true).surface)
        assertEquals(Color(0xFF333333), preferencesOverviewPalette(dark = true).outline)
    }

    /** The combined pack summary uses the two install-state words of the reference. */
    @Test
    fun `pack summary combines perushim and recitation install states`() {
        assertEquals("פירושים: לא מותקנת · קריינות: לא מותקנת", packsSummary(false, "לא מותקנת"))
        assertEquals("פירושים: מותקנת · קריינות: מותקנת חלקית", packsSummary(true, "מותקנת חלקית"))
        assertEquals("פירושים: מותקנת · קריינות: מותקנת", packsSummary(true, "מותקנת"))
    }

    /** Summary copy follows the reading, display, playback, sound, and bookmark settings. */
    @Test
    fun `reading display playback sound and bookmark summaries reflect preferences`() {
        assertEquals("הפרק של היום", perekSummary(PerekCatalog.PEREK_TO_LOAD_TODAYS))
        assertEquals("האחרון שלמדתי", perekSummary(PerekCatalog.PEREK_TO_LOAD_LAST_LEARNT))
        assertEquals("גודל גופן 125%", displaySummary(1.25))
        assertEquals("מהירות 1× · עוצמה 100%", recitationSummary(1.0, 1.0))
        assertEquals("מהירות 1.25× · עוצמה 46%", recitationSummary(1.25, 0.456))
        assertEquals("קריינות 100% · שיעורים 35%", soundSummary(1.0, 0.35))
        assertEquals("אין סימניות", bookmarksSummary(0))
        assertEquals("סימניה אחת", bookmarksSummary(1))
        assertEquals("7 סימניות", bookmarksSummary(7))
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

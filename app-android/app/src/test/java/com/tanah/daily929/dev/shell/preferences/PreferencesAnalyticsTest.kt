package com.tanah.daily929.dev.shell.preferences

import org.junit.Assert.assertEquals
import org.junit.Test

/** Stable app-only analytics identities for preference overview and category screens. */
class PreferencesAnalyticsTest {
    /** Every full-screen preference state has a distinct stable family and a readable public label. */
    @Test
    fun `preference overview and categories use distinct stable families`() {
        val expected = linkedMapOf<PreferencesCategory?, String>(
            null to "PreferencesPage",
            PreferencesCategory.QRIYNOT to "RecitationPreferencesPage",
            PreferencesCategory.PACKS to "ExtensionPacksPage",
            PreferencesCategory.PEREK to "PerekPreferencesPage",
            PreferencesCategory.DISPLAY to "DisplayPreferencesPage",
            PreferencesCategory.SOUND to "SoundPreferencesPage",
            PreferencesCategory.BOOKMARKS to "BookmarksPreferencesPage",
            PreferencesCategory.SUPPORT to "SupportPreferencesPage",
        )

        expected.forEach { (category, family) ->
            val screen = analyticsScreenForPreferenceCategory(category)
            assertEquals(family, screen.screenClass)
            assertEquals(family, screen.screenType)
            assertEquals(category?.title ?: PREFERENCES_SCREEN_TITLE, screen.name)
        }
    }
}

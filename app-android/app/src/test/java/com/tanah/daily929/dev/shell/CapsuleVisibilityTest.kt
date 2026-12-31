package com.tanah.daily929.dev.shell

import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Home-navigation capsule visibility policy. */
class CapsuleVisibilityTest {
    /** Platform default and Show keep Back; only explicit Hide removes that segment. */
    @Test
    fun `only explicit hide removes the back segment while home remains`() {
        val store = InMemoryPreferenceStore()
        val state = ShellState(store)
        assertTrue(
            "unloaded preferences resolve to the home-navigation default",
            isCapsuleBackVisible(state.preferences?.inAppBackButton),
        )

        val preferences = AppPreferences(store)
        state.preferences = preferences
        assertTrue(isCapsuleBackVisible(state.preferences?.inAppBackButton))

        preferences.inAppBackButton = AppPreferences.IN_APP_BACK_SHOW
        assertTrue(isCapsuleBackVisible(state.preferences?.inAppBackButton))

        preferences.inAppBackButton = AppPreferences.IN_APP_BACK_HIDE
        assertFalse(isCapsuleBackVisible(state.preferences?.inAppBackButton))
    }

    /** Static native destinations expose the same center-pill titles as their MAUI pages. */
    @Test
    fun `native scaffold routes expose MAUI capsule titles`() {
        assertEquals(
            "לוח לימוד יומי",
            capsuleRouteTitle(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.LEARNING_CALENDAR)),
        )
        assertEquals(
            "פרשה על הפרק",
            capsuleRouteTitle(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PARASHA_LIST)),
        )
        assertEquals(
            "העדפות",
            capsuleRouteTitle(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PREFERENCES)),
        )
        assertEquals(
            "סימניות",
            capsuleRouteTitle(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.BOOKMARKS)),
        )
        assertEquals(
            "מועדים על הפרק",
            capsuleRouteTitle(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.MOADIM_LIST)),
        )
        assertEquals(
            "יצירת קשר",
            capsuleRouteTitle(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.CONTACT)),
        )
        assertNull(capsuleRouteTitle(ShellRoute.Home))
        assertNull(capsuleRouteTitle(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.MASORA)))
        assertNull(capsuleRouteTitle(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.AUTHORS)))
        assertNull(capsuleRouteTitle(ShellRoute.MoedDetail("example")))
    }
}

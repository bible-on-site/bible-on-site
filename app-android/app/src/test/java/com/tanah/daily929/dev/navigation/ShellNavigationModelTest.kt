package com.tanah.daily929.dev.navigation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Behavioral contract of the shell navigation model — root, stack, home, deep-link routing. */
class ShellNavigationModelTest {

    /** The root is always home. */
    @Test
    fun `the root is always home`() {
        val model = ShellNavigationModel()
        assertEquals(ShellRoute.Home, model.currentRoute())
        assertFalse(model.canPop())
    }

    /** Push and pop maintain the section stack. */
    @Test
    fun `push and pop maintain the section stack`() {
        val model = ShellNavigationModel()
        model.push(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.TERMS))
        model.push(ShellRoute.HomeSearch)
        assertEquals(ShellRoute.HomeSearch, model.currentRoute())
        assertTrue(model.canPop())
        assertTrue(model.pop())
        assertEquals(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.TERMS), model.currentRoute())
        assertTrue(model.pop())
        assertEquals(ShellRoute.Home, model.currentRoute())
        assertFalse("pop at the root declines — exit confirmation owns that press", model.pop())
    }

    /** NavigateHome pops the entire stack in one action. */
    @Test
    fun `navigateHome pops the entire stack in one action`() {
        val model = ShellNavigationModel()
        model.push(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.CONTACT))
        model.push(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = 5))
        assertTrue(model.navigateHome())
        assertEquals(ShellRoute.Home, model.currentRoute())
        assertFalse("at the root the home action is a no-op and reports it", model.navigateHome())
    }

    /** App links push a calendar reader while no reader exists. */
    @Test
    fun `app links push a calendar reader while no reader exists`() {
        val model = ShellNavigationModel()
        assertEquals(ShellNavigationModel.AppLinkRouting.PUSH_CALENDAR_READER, model.appLinkRouting())
    }

    /** App links retarget the live reader when one exists in the stack. */
    @Test
    fun `app links retarget the live reader when one exists in the stack`() {
        val model = ShellNavigationModel()
        model.push(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = 3))
        model.push(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.AUTHORS))
        assertEquals(
            "a reader anywhere in the stack owns the link — even beneath later entries",
            ShellNavigationModel.AppLinkRouting.RETARGET_EXISTING_READER,
            model.appLinkRouting(),
        )
    }

    /** ReplaceAt retargets a live reader entry in place. */
    @Test
    fun `replaceAt retargets a live reader entry in place`() {
        val model = ShellNavigationModel()
        model.push(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = 3))
        model.replaceAt(1, ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = 9, pasukNumber = 4))
        val reader = model.currentRoute() as ShellRoute.PerekReader
        assertEquals(9, reader.perekId)
        assertEquals(4, reader.pasukNumber)
    }

    /** DeepestReader finds the first reader from the root. */
    @Test
    fun `deepestReader finds the first reader from the root`() {
        val model = ShellNavigationModel()
        assertNull(model.deepestReader())
        model.push(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.TERMS))
        model.push(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, perekId = 7))
        assertEquals(7, model.deepestReader()?.perekId)
    }

    /** Links retarget the reader nearest the visible top when multiple readers are live. */
    @Test
    fun `topmostReaderIndex finds the reader nearest the visible top`() {
        val model = ShellNavigationModel()
        assertEquals(-1, model.topmostReaderIndex())
        model.push(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = 3))
        model.push(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.TERMS))
        model.push(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, perekId = 7))
        assertEquals(3, model.topmostReaderIndex())
    }

    /** Alternating rail destinations replace the visible destination instead of growing the stack. */
    @Test
    fun `rail destination switches replace the visible rail destination`() {
        val model = ShellNavigationModel()
        val preferences = ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PREFERENCES)
        model.push(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = 3))
        assertTrue(model.navigateRailDestination(ShellRoute.HomeSearch))
        assertTrue(model.navigateRailDestination(preferences))
        assertTrue(model.navigateRailDestination(ShellRoute.HomeSearch))
        assertEquals(ShellRoute.HomeSearch, model.currentRoute())
        assertEquals(3, model.stackSnapshot().size)
        assertTrue(model.pop())
        assertEquals(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = 3), model.currentRoute())
    }

    /** Re-selecting the visible rail destination is a navigation no-op. */
    @Test
    fun `rail destination reselection is a no-op`() {
        val model = ShellNavigationModel()
        assertTrue(model.navigateRailDestination(ShellRoute.HomeSearch))
        assertFalse(model.navigateRailDestination(ShellRoute.HomeSearch))
        assertEquals(2, model.stackSnapshot().size)
    }
}

package com.tanah.daily929.dev.moadim

import com.tanah.daily929.dev.navigation.ShellNavigationModel
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.restoration.ShellStateSnapshot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Pins catalogue and detail routes to the shell's stack and snapshot contracts. */
class MoadimNavigationTest {
    /** A canonical slug survives restoration and Back unwinds the original stack. */
    @Test
    fun opensDetailBySlugAndBackReturnsToCatalogueThenHome() {
        val model = ShellNavigationModel()
        val list = ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.MOADIM_LIST)
        val detail = ShellRoute.MoedDetail("תשעה-באב")
        model.push(list)
        model.push(detail)

        assertEquals(detail, model.currentRoute())
        val restored = ShellStateSnapshot.deserialize(ShellStateSnapshot.serialize(model.stackSnapshot()))
        assertEquals(listOf(list, detail), restored?.routes)
        assertTrue(model.pop())
        assertEquals(list, model.currentRoute())
        assertTrue(model.pop())
        assertEquals(ShellRoute.Home, model.currentRoute())
        assertFalse(model.pop())
    }

    /** Invalid detail targets invalidate the snapshot rather than opening the wrong moed. */
    @Test
    fun refusesToRestoreMissingOrMalformedDetailSlugs() {
        val root = ShellStateSnapshot.serialize(listOf(ShellRoute.Home))
        assertNull(ShellStateSnapshot.deserialize("$root;moadimDetail"))
        assertNull(ShellStateSnapshot.deserialize("$root;moadimDetail,תשעה--באב"))
        assertNull(ShellStateSnapshot.deserialize("$root;moadimDetail,תשעה,באב"))
    }
}

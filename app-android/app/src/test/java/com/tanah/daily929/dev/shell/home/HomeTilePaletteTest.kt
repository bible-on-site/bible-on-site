package com.tanah.daily929.dev.shell.home

import androidx.compose.ui.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Brand treatment of the home destination tiles. */
class HomeTilePaletteTest {
    /** Bright small tiles are exactly the inventory highlighted in the MAUI grid. */
    @Test
    fun `bright tile inventory matches the reference`() {
        val brightIds = HomeTiles.all.filter { it.bright }.map { it.automationId }

        assertEquals(
            listOf("HomeCalendar", "HomeTanahpedia", "HomeBulletin", "HomeContact"),
            brightIds,
        )
    }

    /** Neutral light tiles use white surfaces, navy copy, and bright-blue icons. */
    @Test
    fun `neutral light tile uses the reference colors`() {
        val tile = HomeTiles.all.first { it.automationId == "HomeIndex" }
        val palette = homeTilePalette(tile, dark = false)

        assertEquals(Color.White, palette.background)
        assertEquals(Color(0xFF102648), palette.foreground)
        assertEquals(Color(0xFF2866E7), palette.icon)
    }

    /** Neutral dark tiles use the deep navy surface with white copy and icons. */
    @Test
    fun `neutral dark tile uses the reference colors`() {
        val tile = HomeTiles.all.first { it.automationId == "HomeAuthors" }
        val palette = homeTilePalette(tile, dark = true)

        assertEquals(Color(0xFF102648), palette.background)
        assertEquals(Color.White, palette.foreground)
        assertEquals(Color.White, palette.icon)
    }

    /** Bright tiles and both hero families keep their distinct action treatments. */
    @Test
    fun `bright and hero tiles keep distinct reference actions`() {
        val calendar = HomeTiles.all.first { it.automationId == "HomeCalendar" }
        val parasha = HomeTiles.all.first { it.automationId == "HomeParasha" }
        val moadim = HomeTiles.all.first { it.automationId == "HomeMoadim" }

        assertEquals(Color(0xFF2866E7), homeTilePalette(calendar, dark = false).background)
        assertEquals(Color(0xFF102648), homeTilePalette(parasha, dark = false).background)
        assertEquals(Color(0xFF2866E7), homeTilePalette(parasha, dark = false).actionBackground)
        assertEquals(Color(0xFF2866E7), homeTilePalette(moadim, dark = false).background)
        assertEquals(Color.White, homeTilePalette(moadim, dark = false).actionBackground)
        assertEquals(Color(0xFF102648), homeTilePalette(moadim, dark = false).actionForeground)
    }

    /** Hero metadata retains the specified eyebrows. */
    @Test
    fun `hero metadata retains the specified eyebrows`() {
        val parasha = HomeTiles.all.first { it.automationId == "HomeParasha" }
        val moadim = HomeTiles.all.first { it.automationId == "HomeMoadim" }

        assertEquals("לכל הפרשות", parasha.hero?.cta)
        assertEquals(null, parasha.hero?.badge)
        assertEquals("לחגים ולמועדים", moadim.hero?.cta)
        assertEquals("לימוד התנ\"ך במעגל השנה", moadim.hero?.badge)
        assertFalse(HomeTiles.all.first { it.automationId == "HomeMasora" }.bright)
        assertTrue(HomeTiles.all.first { it.automationId == "HomeMasora" }.isMasora)
    }
}

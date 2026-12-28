package com.tanah.daily929.dev.tanahpedia

import com.tanah.daily929.dev.navigation.ShellRoute
import java.io.IOException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Test

internal class PediaCategoryBrowsingTest {
    private companion object {
        const val PERSON_TYPE = "PERSON"
    }

    @Test
    fun `Back restores later pages but leaving the category discards them`() = runBlocking {
        val trails = PediaCategoryTrails()
        val category = ShellRoute.TanahpediaCategory(PERSON_TYPE)
        val stack = listOf(ShellRoute.Home, category)
        val listing = trails.at(2, category).forFilter(null)
        val firstPage = (1..TanahpediaRepository.PAGE_SIZE).map { PediaEntity("$it", PERSON_TYPE, "$it") }
        listing.fetch { firstPage }
        listing.fetch { offset ->
            assertEquals(firstPage.size, offset)
            listOf(firstPage.last().copy(entityId = "next"))
        }
        trails.retain(stack + ShellRoute.TanahpediaEntry("next"))
        trails.retain(stack)
        assertSame(listing, trails.at(2, category).forFilter(null))
        assertEquals("next", listing.pagination.rows.last().entityId)
        trails.retain(listOf(ShellRoute.Home))
        assertEquals(PediaPagination(), trails.at(2, category).forFilter(null).pagination)
    }

    @Test
    fun `filter changes reset the listing and a failed page leaves the offset unchanged`() = runBlocking {
        val browsing = PediaCategoryBrowsing(ShellRoute.TanahpediaCategory(PERSON_TYPE))
        val all = browsing.forFilter(null)
        all.fetch { throw IOException("offline") }
        assertEquals(PediaLoad.Failed, all.load)
        assertEquals(0, all.pagination.offset)
        assertNotSame(all, browsing.forFilter("KING"))
        assertNotSame(all, browsing.forFilter(null))
    }
}

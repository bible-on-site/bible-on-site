package com.tanah.daily929.dev.shell

import com.tanah.daily929.dev.navigation.ShellRoute
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Route-level coverage for central shell reporting and self-report suppression. */
class ShellRouteAnalyticsTest {
    /** Shared shell destinations report their public website paths once at the shell edge. */
    @Test
    fun `shared shell destinations report public paths`() {
        val home = analyticsScreenFor(ShellRoute.Home)
        val search = analyticsScreenFor(ShellRoute.HomeSearch)
        val authors = analyticsScreenFor(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.AUTHORS))

        assertEquals("/", home?.screenClass)
        assertEquals("HomePage", home?.screenType)
        assertEquals("/search", search?.screenClass)
        assertEquals("HomeSearchPage", search?.screenType)
        assertEquals("/929/authors", authors?.screenClass)
        assertEquals("AuthorsPage", authors?.screenType)
    }

    /** App-only shell destinations keep their stable app family instead of inventing a web path. */
    @Test
    fun `app only destinations keep stable app families`() {
        val bookmarks = analyticsScreenFor(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.BOOKMARKS))

        assertEquals("BookmarksPage", bookmarks?.screenClass)
        assertEquals("BookmarksPage", bookmarks?.screenType)
    }

    /** Reader, detail, list, division-unit and Tanahpedia resolutions own their own exactly-once events. */
    @Test
    fun `self reporting destinations suppress the shell event`() {
        val suppressed = listOf(
            ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = 330),
            ShellRoute.ArticleList(perekId = 330),
            ShellRoute.ArticleDetail(articleId = 42, perekId = 1),
            ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.MASORA),
            ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PREFERENCES),
            ShellRoute.ParashaReader(unitId = 3),
            ShellRoute.TiqqunOccasionReader("שבת-שקלים"),
            ShellRoute.MoedDetail("תשעה-באב"),
            ShellRoute.TanahpediaCategory("PERSON"),
            ShellRoute.TanahpediaEntry("משה-רבנו"),
        )

        suppressed.forEach { route -> assertNull("$route must self-report", analyticsScreenFor(route)) }
    }
}

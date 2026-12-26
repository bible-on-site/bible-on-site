package com.tanah.daily929.dev.navigation

import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.restoration.ShellStateSnapshot
import com.tanah.daily929.dev.shell.deliverScriptureLink
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

/** Regression coverage for article link routing. */
class ArticleLinkRoutingTest {
    /** Verifies the open article panel is dismissed before moving to the linked pasuk. */
    @Test
    fun `scripture link leaves articles before opening the perek and pasuk`() {
        val target = checkNotNull(AppLink.parse("https://xn--febl3a.co.il/929/9?pasuk=3"))
        var articlesOpen = true
        deliverScriptureLink(target, leaveArticles = { articlesOpen = false }) { perek, pasuk ->
            assertFalse(articlesOpen)
            assertEquals(9 to 3, perek to pasuk)
        }
    }

    /** Verifies cold article link places its reader under detail and drops the pasuk. */
    @Test
    fun `cold article link places its reader under detail and drops the pasuk`() {
        val target = checkNotNull(AppLink.parse("https://xn--febl3a.co.il/929/9/54?pasuk=3"))
        assertNull(target.pasukNumber)
        val model = ShellNavigationModel()
        model.openLinkedTarget(target)
        assertEquals(ShellRoute.ArticleDetail(54, 9), model.currentRoute())
        model.pop()
        assertEquals(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, 9), model.currentRoute())
    }

    /** Verifies warm article link replaces prior detail and retargets reader back destination. */
    @Test
    fun `warm article link replaces prior detail and retargets reader back destination`() {
        val model = ShellNavigationModel()
        model.push(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, 9, 3))
        model.push(ShellRoute.ArticleDetail(54, 9))
        model.openLinkedTarget(AppLink.Target(perekId = 15, articleId = 63, pasukNumber = null))
        assertEquals(
            listOf(
                ShellRoute.Home, ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, 15),
                ShellRoute.ArticleDetail(63, 15),
            ),
            model.stackSnapshot(),
        )
    }

    /** Verifies restoration round trips scoped lists and search landing punctuation. */
    @Test
    fun `restoration round trips scoped lists and search landing punctuation`() {
        val routes = listOf(
            ShellRoute.Home, ShellRoute.ArticleList(authorId = 1),
            ShellRoute.ArticleDetail(1, 2, "א, ב; ג", "א + ב"),
        )
        assertEquals(routes.drop(1), ShellStateSnapshot.deserialize(ShellStateSnapshot.serialize(routes))?.routes)
        assertNull(ShellStateSnapshot.deserialize("v2;transient,0,0;articles,0,"))
    }
}

package com.tanah.daily929.dev.articles.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Public-title fallback coverage for article analytics. */
class ArticleAnalyticsTitleTest {
    /** The editorial article name wins whenever it is present. */
    @Test
    fun `article name wins over abstract`() {
        assertEquals("כותרת המאמר", articleAnalyticsTitle("כותרת המאמר", "<H1>כותרת אחרת</H1><p>תוכן</p>"))
    }

    /** A blank name falls back to the H1 heading with markup removed. */
    @Test
    fun `blank name falls back to plain heading text`() {
        assertEquals("כותרת אמיתית", articleAnalyticsTitle(" ", "<p>פתיח</p><H1>כותרת <b>אמיתית</b></H1><p>תוכן</p>"))
    }

    /** Without a heading the plain abstract is the public fallback, and blank input has no title. */
    @Test
    fun `plain abstract is fallback and blank input has no title`() {
        assertEquals("תקציר המאמר", articleAnalyticsTitle(null, "<p>תקציר <em>המאמר</em></p>"))
        assertNull(articleAnalyticsTitle(null, "<p>   </p>"))
        assertNull(articleAnalyticsTitle(null, null))
    }
}

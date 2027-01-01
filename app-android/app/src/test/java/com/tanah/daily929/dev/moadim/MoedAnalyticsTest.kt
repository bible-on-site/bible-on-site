package com.tanah.daily929.dev.moadim

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Exactly-once input coverage for moed detail analytics. */
class MoedAnalyticsTest {
    /** Loading and recoverable failures do not consume the visit before canonical metadata can resolve. */
    @Test
    fun `loading and failure states stay unconsumed`() {
        assertNull(moedAnalyticsReport(MOED_SLUG, moed = null, loading = true, failed = false))
        assertNull(moedAnalyticsReport(MOED_SLUG, moed = null, loading = false, failed = true))
    }

    /** A terminal missing moed reports the stable app family under a slug-distinct logical key. */
    @Test
    fun `terminal missing moed falls back to the stable family`() {
        val report = moedAnalyticsReport(MOED_SLUG, moed = null, loading = false, failed = false)

        assertEquals("missing:תשעה-באב", report?.first)
        assertEquals(MOED_PAGE_TYPE, report?.second?.screenClass)
        assertEquals(MOED_PAGE_TYPE, report?.second?.screenType)
    }

    /** Resolved metadata reports the encoded public moed path and its stable family separately. */
    @Test
    fun `resolved moed reports its canonical path`() {
        val moed = Moed(
            id = 9,
            slug = MOED_SLUG,
            name = MOED_NAME,
            annualOrder = 9,
            published = true,
        )
        val report = moedAnalyticsReport(moed.slug, moed, loading = false, failed = false)

        assertEquals("moed:9", report?.first)
        assertEquals(
            "/%D7%9E%D7%95%D7%A2%D7%93%D7%99%D7%9D/%D7%AA%D7%A9%D7%A2%D7%94-%D7%91%D7%90%D7%91",
            report?.second?.screenClass,
        )
        assertEquals(MOED_PAGE_TYPE, report?.second?.screenType)
    }

    /** An open moed article mode reports the division-scoped reader panel rather than the scripture unit. */
    @Test
    fun `open article mode reports the moed scoped reader panel`() {
        val moed = Moed(
            id = 9,
            slug = MOED_SLUG,
            name = MOED_NAME,
            annualOrder = 9,
            published = true,
        )

        val report = moedAnalyticsReport(moed.slug, moed, loading = false, failed = false, articlesOpen = true)

        assertEquals("moed-articles:9", report?.first)
        assertEquals("ReaderArticles", report?.second?.screenClass)
        assertEquals("ReaderArticles", report?.second?.screenType)
        assertEquals("moed", report?.second?.parameters?.get("list_scope"))
        assertEquals(9, report?.second?.parameters?.get("moed_id"))
        assertEquals(MOED_NAME, report?.second?.parameters?.get("moed_name"))
    }

    private companion object {
        const val MOED_SLUG = "תשעה-באב"
        const val MOED_NAME = "תשעה באב"
        const val MOED_PAGE_TYPE = "MoedPage"
    }
}

package com.tanah.daily929.dev.analytics

import com.tanah.daily929.dev.content.repositoryFile
import org.junit.Assert.assertTrue
import org.junit.Test

/** Repository-level proof that shared analytics paths resolve to real public website destinations. */
class AnalyticsWebsiteContractTest {
    /** Every shared analytics path is backed by a real website route, dynamic section, or canonical Hebrew rewrite. */
    @Test
    fun `shared analytics paths are backed by website routes and rewrites`() {
        val routeFiles = listOf(
            "app/page.tsx",
            "app/search/page.tsx",
            "app/929/page.tsx",
            "app/929/[number]/page.tsx",
            "app/929/[number]/[slug]/page.tsx",
            "app/929/authors/page.tsx",
            "app/929/authors/[authorParam]/page.tsx",
            "app/pedia/page.tsx",
            "app/pedia/[slug]/page.tsx",
            "app/parasha/page.tsx",
            "app/parasha/[unit]/page.tsx",
            "app/masora/page.tsx",
            "app/masora/[unit]/page.tsx",
            "app/moadim/page.tsx",
            "app/moadim/[slug]/page.tsx",
            "app/calendar/page.tsx",
            "app/[section]/page.tsx",
        )
        routeFiles.forEach { routeFile ->
            assertTrue("$routeFile must exist", repositoryFile("web/bible-on-site/src/$routeFile").isFile)
        }

        val sections = repositoryFile("web/bible-on-site/src/app/[section]/page.tsx").readText()
        listOf("dailyBulletin", "contact", "donation", "tos").forEach { section ->
            assertTrue("$section must be a generated website section", sections.contains("$section:"))
        }
        val nextConfig = repositoryFile("web/bible-on-site/next.config.mjs").readText()
        assertTrue(nextConfig.contains("""{ source: "/לוח", destination: "/calendar" }"""))
        assertTrue(nextConfig.contains("source: \"/מסורה/:path*\""))
        assertTrue(nextConfig.contains("source: \"/מועדים/:path*\""))
        assertTrue(nextConfig.contains("source: \"/פרשה/:path*\""))
    }
}

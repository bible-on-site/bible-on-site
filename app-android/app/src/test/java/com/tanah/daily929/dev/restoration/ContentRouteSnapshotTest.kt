package com.tanah.daily929.dev.restoration

import com.tanah.daily929.dev.navigation.ShellRoute
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Mixed content routes must survive process death as one ordered stack. */
class ContentRouteSnapshotTest {
    /** A delimiter in article search text cannot split another route. */
    @Test
    fun `parasha reader and article routes restore together`() {
        val stack = listOf(
            ShellRoute.ParashaReader(unitId = 2),
            ShellRoute.ArticleList(perekId = 7),
            ShellRoute.ArticleDetail(articleId = 9, perekId = 7, searchExcerpt = "א,ב;ג", searchPhrase = "א+ב"),
            ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.TERMS),
        )
        val payload = ShellStateSnapshot.serialize(stack)
        assertEquals(stack, ShellStateSnapshot.deserialize(payload)?.routes)
    }

    /** A malformed parasha entry invalidates the entire stack, including valid article routes. */
    @Test
    fun `invalid parasha does not partially restore an article`() {
        val stack = listOf(ShellRoute.ArticleList(), ShellRoute.ParashaReader(unitId = 0))
        assertNull(ShellStateSnapshot.deserialize(ShellStateSnapshot.serialize(stack)))
    }
}
